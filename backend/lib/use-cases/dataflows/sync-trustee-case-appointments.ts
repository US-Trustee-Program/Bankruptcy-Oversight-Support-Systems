import { ApplicationContext } from '../../adapters/types/basic';
import {
  TrusteeAppointmentSyncError,
  TrusteeAppointmentSyncEvent,
  SoftCloseWriteFailed,
} from '@common/cams/dataflow-events';
import { IdentityMismatchReason } from '@common/cams/trustee-match-verification';
import { createAuditRecord, SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import factory from '../../factory';
import { getCamsError } from '../../common-errors/error-utilities';
import { CamsError } from '../../common-errors/cams-error';
import { isTransientInfraError } from '../../common-errors/transient-infra-error';
import {
  regionBookmarkPath,
  toRegionId,
  TrusteeAppointmentRegionSyncState,
  TrusteeCaseAppointmentsRepository,
} from '../gateways.types';
import { parseSourceCityStateZip, normalizeName } from './trustee-match.helpers';
import { runTrusteeMatchPipeline } from './trustee-match-pipeline-orchestrator';
import { serializeState } from './trustee-match-pipeline';
import { deriveDisposition } from './trustee-professional-ids.types';
import { buildVariant, computeFingerprint } from './trustee-variant.helpers';
import { findByVariant, upsertIdentityTask } from './identity-task';
import { TRUSTEE_VARIATION_DOCUMENT_TYPE } from '@common/cams/trustee-variation';
import {
  CaseAppointment,
  CaseAppointmentChecks,
  CaseAppointmentDocumentType,
  CaseAppointmentInput,
  isAppointmentMatch,
} from '@common/cams/trustee-appointments';
import { CaseChapter, SyncedCase, VALID_CASE_CHAPTERS } from '@common/cams/cases';
import { BadRequestError } from '../../common-errors/bad-request';
import DateHelper from '@common/date-helper';
import { isNotFoundError } from '../../common-errors/not-found-error';
import { openOrJoinAppointmentTask } from '../trustee-appointment-verification/trustee-appointment-verification.use-case';
import { CourtFieldUpdate, reconcileCaseAppointments } from './reconcile-case-appointments';

const MODULE_NAME = 'SYNC-TRUSTEE-CASE-APPOINTMENTS-USE-CASE';

type ScenarioDistribution = {
  autoMatchCount: number;
  /**
   * Subset of autoMatchCount where checks.matchedTrusteeAppointment was false — decision 1a
   * (2026-10-27) still writes the case appointment, but the matched trustee has no active
   * appointment covering this case's court/division/chapter. Tracked separately so an
   * unexpectedly high rate is visible rather than buried inside autoMatchCount.
   */
  autoMatchUncoveredCount: number;
  /** The trustee-match pipeline settled on 'no match' — fewer than two genuinely name-matching candidates. */
  noMatchCount: number;
  /** The trustee-match pipeline settled on 'ambiguous' — two or more genuinely name-matching candidates. */
  multipleMatchCount: number;
  reVerificationCount: number;
  verificationBucketHitCount: number;
  fingerprintHitCount: number;
  fingerprintMissCount: number;
  retryableCount: number;
  /**
   * The trustee-match pipeline's own skipAdministrativePlaceholder stage fired during identity
   * resolution — a record that already passed this file's own DXTR skip checks (unappointable
   * chapter, empty demographics, sentinel/bogus name) but still reads as an administrative
   * placeholder (a disavowal phrase, "U.S. Trustee"/"(UST)", or no-person wording) to the
   * pipeline's ACMS-shaped gate. Treated as a no-op, the same as the other skip counters below;
   * counted separately so an unexpectedly high rate (e.g. a real "United States Trustee"
   * DXTR appointee) is visible rather than silently dropped.
   */
  pipelineSkippedCount: number;
  /**
   * The case's chapter (9 or 15) can never have a CAMS trustee appointment, so no candidate
   * could ever pass isAppointmentMatch for it — routing it to trustee-match-verification would
   * create a permanently-pending, permanently-unapprovable task. Never routed to matching or
   * verification; logged loudly instead (see isUnappointableChapter).
   */
  unappointableChapterSkippedCount: number;
  /**
   * sourceTrustee had NO usable demographics at all (blank name AND no other legacy/contact
   * fields) — an event this sparse cannot be safely attributed to any trustee, since absent
   * demographics could describe any of them. Never routed to matching or verification; logged
   * loudly instead, so this genuine data-quality condition is visible without polluting a real
   * trustee's review queue.
   */
  emptyDemographicsSkippedCount: number;
  /**
   * event.profCode was a known sentinel value AND the record's name was itself a
   * bogus/administrative placeholder (isBogusTrusteeName) with no usable contact info either.
   * Distinct from emptyDemographicsSkippedCount: this path can fire even though sourceTrustee HAS a
   * populated name — the name is present but not a real identity.
   */
  sentinelBogusNameSkippedCount: number;
  /**
   * The record's name is a bogus/administrative placeholder (isBogusTrusteeName) with no separate
   * firstName field, regardless of profCode or contact info (see isUnattributableBogusName).
   * Distinct from sentinelBogusNameSkippedCount: this path catches administrative/court-office
   * records (e.g. "US Trustee 11", "CHAPTER 11 - LV") that carry the court's own real
   * address/phone/email and a non-sentinel profCode.
   */
  unattributableBogusNameSkippedCount: number;
  /**
   * Rows written as CASE_APPOINTMENT_UNATTACHED because their case is not in CAMS yet: parked
   * appointments (resolved trustee) and parked placeholders (unresolved). They stay parked until
   * their case loads into CAMS. Also counted in the identification counter that applied.
   */
  parkedCount: number;
};

type MatchAuditEntry = {
  caseId: string;
  sourceTrusteeName: string;
  matchOutcome:
    | 'auto-matched'
    | 'no-match'
    | 'ambiguous'
    | 'skipped-administrative-placeholder'
    | 'verification-bucket-hit'
    | 'retryable-error'
    | 'error';
  matchedTrusteeId: string | null;
  /** 'uncovered' means a case appointment was still written (decision 1a) but
   * checks.matchedTrusteeAppointment was false — the matched trustee has no active appointment
   * covering this case's court/division/chapter. */
  appointmentStatus: 'active' | 'uncovered' | null;
};

type ProcessAppointmentsResult = {
  successCount: number;
  dlqMessages: (TrusteeAppointmentSyncError | TrusteeAppointmentSyncEvent)[];
  scenarioDistribution: ScenarioDistribution;
  /**
   * Events that failed on a transient infrastructure error (Cosmos RU throttling, a read/write
   * timeout) rather than a genuine match outcome. Not a failure of the matching logic itself —
   * the function-app layer requeues these with an exponential backoff delay (same policy as
   * handleRateLimitRetry) instead of routing them to the DLQ on the first occurrence. Routing
   * transient errors straight to the DLQ would permanently drop a case
   * appointment that a retry could have synced successfully, and re-running the whole sync from
   * the last cursor position does not recover it, since the date cursor has already advanced.
   */
  retryableEvents: TrusteeAppointmentSyncEvent[];
};

// isTransientInfraError (shared, see ../../common-errors/transient-infra-error.ts) is the check
// that decides whether processOneEvent's one catch block reports 'retryable' instead of routing
// to the DLQ - the trustee-match pipeline returns (rather than throws) for business outcomes, so
// that catch is the only place in the per-event pipeline a transient error can surface.
// throwIfTransientSoftCloseFailure below calls it directly.

/**
 * Throws softCloseError when it is transient (Cosmos RU throttling or a read/write timeout),
 * logging a warning first. Aborts BEFORE any replacement appointment is created so the caller's
 * event propagates to the per-event catch in processAppointments, which already routes
 * isTooManyRequestsError/isGatewayTimeoutError to retryableEvents. Nothing has been written for
 * this event, so nothing is corrupt; a later retry re-reads state and closes (and, for the
 * replace flow, creates) cleanly. Returns (does not throw) when softCloseError is a permanent
 * failure — the caller is responsible for logging and for any follow-up (creating a replacement,
 * for the replace flow; nothing further, for the close-only flow).
 *
 * trusteeId is null when called from the close-only path (bogus/placeholder trustee — there is no
 * replacement trustee to log); the replace flow always passes the real incoming trusteeId.
 *
 * Exported for testing only — no production importer outside this module.
 */
export function throwIfTransientSoftCloseFailure(
  context: ApplicationContext,
  event: TrusteeAppointmentSyncEvent,
  existingAppointment: { trusteeId: string; assignedOn: string },
  trusteeId: string | null,
  softCloseError: CamsError,
): void {
  if (!isTransientInfraError(softCloseError)) {
    return;
  }
  context.logger.warn(
    MODULE_NAME,
    `Transient soft-close failure for case ${event.caseId} — old trustee ${existingAppointment.trusteeId} appointment not closed. Aborting before create; event will be retried.`,
    {
      caseId: event.caseId,
      oldTrusteeId: existingAppointment.trusteeId,
      newTrusteeId: trusteeId,
      assignedOn: existingAppointment.assignedOn,
      error: softCloseError.message,
    },
  );
  throw softCloseError;
}

/**
 * Upserts a new active case appointment and logs the outcome. Shared by both call sites in
 * applyResolvedTrustee (the soft-close-failed path and the normal create path), which write an
 * identical payload and log line — extracted so a future field addition to the payload cannot
 * drift between the two copies.
 *
 * Exported for testing only — no production importer outside this module.
 */
export async function createNewAppointment(
  context: ApplicationContext,
  appointmentsRepo: TrusteeCaseAppointmentsRepository,
  event: TrusteeAppointmentSyncEvent,
  trusteeId: string,
  assignedOn: string,
  checks: CaseAppointmentChecks,
  // The source's own disposition (DISP_DATE), recorded as given.
  unassignedOn?: string,
): Promise<void> {
  const appointment = {
    caseId: event.caseId,
    trusteeId,
    assignedOn,
    appointedDate: event.appointedDate,
    ...(unassignedOn ? { unassignedOn } : {}),
    ...courtFieldsFromEvent(event),
    checks,
  };
  await appointmentsRepo.upsert(appointment);
  context.logger.info(
    MODULE_NAME,
    `Created case appointment for case ${event.caseId}, trustee ${trusteeId}`,
  );
}

/**
 * One day before referenceDate (itself a stable, DXTR-sourced date — see applyResolvedTrustee's
 * assignedOn docblock), so a soft-closed appointment's unassignedOn never overlaps the event that
 * caused the close. referenceDate is always a plain YYYY-MM-DD string (DXTR's appointedDate is
 * parsed from a fixed-width YYMMDD source field with no time component — see parseDxtrDate in
 * cases.dxtr.gateway.ts), so calendar-day subtraction is correct and unambiguous; unlike the old
 * `new Date().toISOString()` wall-clock stamp, this is deterministic across retries.
 *
 * Clamped to existingAssignedOn: out-of-order event delivery (DLQ redelivery, backfill, retry) can
 * hand us a referenceDate at or before the existing appointment's own assignedOn, which would
 * otherwise back-date unassignedOn to before (or at) the appointment's open date — a row marked
 * closed before it was ever opened. Clamping never overlaps the event that caused the close in the
 * normal, in-order case, and degrades to a zero-duration appointment (rather than a negative one)
 * in the out-of-order case.
 */
export function deriveUnassignedOn(referenceDate: string, existingAssignedOn: string): string {
  const candidate = DateHelper.subtractDays(referenceDate, 1);
  // existingAssignedOn may carry a full ISO timestamp (see CaseAppointment.assignedOn); truncate
  // to a plain date the same way DateHelper.subtractDays does internally, so the comparison below
  // isn't a false positive from comparing a 10-char date string against a longer timestamp string.
  const existingAssignedOnDate = existingAssignedOn.slice(0, 10);
  return candidate < existingAssignedOnDate ? existingAssignedOnDate : candidate;
}

/**
 * The source's disposition for an appointment (DXTR/ACMS DISP_DATE), recorded exactly as given.
 * The court record is ground truth, so it is never clamped or replaced. A disposition that
 * predates the appointment's own assignedOn is logged as a warning and still written. Undefined
 * when the source gives no disposition, so the caller's payload omits the key entirely.
 */
function sourceDisposition(
  context: ApplicationContext,
  event: TrusteeAppointmentSyncEvent,
  assignedOn: string,
): string | undefined {
  if (!event.unassignedOn) return undefined;
  const assignedOnDate = assignedOn.slice(0, 10);
  if (event.unassignedOn < assignedOnDate) {
    context.logger.warn(
      MODULE_NAME,
      `DISP_DATE ${event.unassignedOn} precedes APPT_DATE ${assignedOnDate} for case ${event.caseId}; recording it as given.`,
    );
  }
  return event.unassignedOn;
}

/**
 * Closes existingAppointment in Cosmos (unassignedOn = one day before referenceDate, clamped to
 * never precede existingAppointment.assignedOn — see deriveUnassignedOn).
 *
 * Pure close primitive shared by softCloseExistingAppointment (replace flow, which additionally
 * creates a new appointment) and the bogus-trustee close-only path in processOneEvent (which must
 * NOT create a replacement) — kept free of any create-on-failure or new-appointment logic so both
 * callers can rely on it doing exactly one thing.
 *
 * Exported for testing only — no production importer outside this module.
 */
export async function closeExistingAppointment(
  context: ApplicationContext,
  event: TrusteeAppointmentSyncEvent,
  existingAppointment: CaseAppointment,
  referenceDate: string,
  appointmentsRepo: TrusteeCaseAppointmentsRepository,
  // The source's own disposition for the appointment, when it carries one; otherwise the close
  // date is derived from referenceDate.
  sourceUnassignedOn?: string,
): Promise<{ closed: boolean; softCloseError: CamsError | null; unassignedOn: string }> {
  const unassignedOn =
    sourceUnassignedOn ?? deriveUnassignedOn(referenceDate, existingAppointment.assignedOn);
  let softCloseError: CamsError | null = null;
  try {
    await appointmentsRepo.updateCaseAppointment({ ...existingAppointment, unassignedOn });
  } catch (error) {
    softCloseError = getCamsError(error, MODULE_NAME);
  }

  if (!softCloseError) {
    context.logger.info(
      MODULE_NAME,
      `Soft-closed case appointment for case ${event.caseId}, old trustee ${existingAppointment.trusteeId}`,
    );
  }

  return { closed: !softCloseError, softCloseError, unassignedOn };
}

/**
 * Soft-closes the case's existing active appointment (a different trustee than the one being
 * newly assigned) and creates the new appointment, handling the soft-close outcome:
 *  - Transient soft-close failure (Cosmos RU throttling, a read/write timeout) throws, aborting
 *    BEFORE the new appointment is created, so the caller's event is retried from a clean state.
 *  - Permanent soft-close failure still creates the new appointment (manual replay required for
 *    the stale old appointment) and reports it via the returned dlqFailure.
 *  - On success, reports closed:true.
 *
 * Exported for testing only — no production importer outside this module.
 */
export async function softCloseExistingAppointment(
  context: ApplicationContext,
  event: TrusteeAppointmentSyncEvent,
  existingAppointment: CaseAppointment,
  trusteeId: string,
  assignedOn: string,
  appointmentsRepo: TrusteeCaseAppointmentsRepository,
  checks: CaseAppointmentChecks,
): Promise<{ closed: boolean; dlqFailure: TrusteeAppointmentSyncError | null }> {
  const { closed, softCloseError } = await closeExistingAppointment(
    context,
    event,
    existingAppointment,
    assignedOn,
    appointmentsRepo,
  );

  if (softCloseError) {
    // Aborts BEFORE creating the new appointment when the failure is transient (Cosmos RU
    // throttling, a read/write timeout), letting it propagate to the per-event catch in
    // processAppointments, which already routes isTooManyRequestsError/isGatewayTimeoutError
    // to retryableEvents (see that catch block for the exact mechanism this mirrors). Nothing
    // has been written for this event, so nothing is corrupt; a later retry re-reads state and
    // does close-then-create cleanly. Creating the new appointment regardless of the close
    // outcome would leave two simultaneously active appointments when the close failed — a real
    // data-integrity defect, not just a missed optimization.
    throwIfTransientSoftCloseFailure(
      context,
      event,
      existingAppointment,
      trusteeId,
      softCloseError,
    );
    context.logger.error(
      MODULE_NAME,
      `Soft-close failed for case ${event.caseId} — old trustee ${existingAppointment.trusteeId} appointment not closed. New appointment will still be created. Manual replay required.`,
      {
        caseId: event.caseId,
        oldTrusteeId: existingAppointment.trusteeId,
        newTrusteeId: trusteeId,
        assignedOn: existingAppointment.assignedOn,
        error: softCloseError.message,
      },
    );

    const dlqFailure: TrusteeAppointmentSyncError = {
      ...event,
      mismatchReason: SoftCloseWriteFailed,
    };
    await createNewAppointment(
      context,
      appointmentsRepo,
      event,
      trusteeId,
      assignedOn,
      checks,
      sourceDisposition(context, event, assignedOn),
    );
    return { closed: false, dlqFailure };
  }

  return { closed, dlqFailure: null };
}

/**
 * Throws a CamsError when event.appointedDate is missing/unparseable, logging a TRUSTEE
 * APPOINTMENT DATA INTEGRITY ERROR first. Shared by the three call sites that each derive a
 * date field (assignedOn, a surrogate's assignedOn, unassignedOn) from event.appointedDate and
 * must refuse to fall back to wall-clock time — a wall-clock fallback would differ on every
 * retry/replay of the same event and break upsert()'s natural-key idempotency (or, for the
 * close-only path, corrupt appointment history). subjectDescription names what couldn't be
 * derived (e.g. "trustee tr-1 — event.appointedDate", "fingerprint fp-1 — event.appointedDate")
 * for both the log line and the thrown error's message.
 */
function assertAppointedDate(
  context: ApplicationContext,
  event: TrusteeAppointmentSyncEvent,
  subjectDescription: string,
  reasonDescription: string,
): asserts event is TrusteeAppointmentSyncEvent & { appointedDate: string } {
  if (event.appointedDate) {
    return;
  }
  context.logger.error(
    MODULE_NAME,
    `TRUSTEE APPOINTMENT DATA INTEGRITY ERROR: case ${event.caseId}, ${subjectDescription} is ` +
      `missing/unparseable. Refusing to fall back to wall-clock time for ${reasonDescription}. ` +
      `This event cannot be safely processed until its source DXTR appointment date is corrected.`,
  );
  throw new CamsError(MODULE_NAME, {
    message: `Case ${event.caseId}, ${subjectDescription}: missing/unparseable, cannot safely derive ${reasonDescription}.`,
  });
}

/**
 * What applyResolvedTrustee wrote. dlqFailure is non-null when the previous trustee's appointment
 * could not be closed (SOFT_CLOSE_WRITE_FAILED); the resolved trustee's appointment IS still
 * written in that case (see softCloseExistingAppointment). unassignedOn is set when that
 * appointment is closed as written: a source disposition (DISP_DATE), or an out-of-order row closed
 * behind the case's later active appointment. Callers use it to skip opening an appointment task
 * for a historical appointment.
 */
type AppliedTrustee = {
  dlqFailure: TrusteeAppointmentSyncError | null;
  unassignedOn?: string;
};

/**
 * Applies the resolved trustee to the case and manages appointment history.
 * Shared logic for both normal matching and fuzzy matching success paths.
 *
 * assignedOn is part of upsert()'s natural key (documentType + caseId + trusteeId + assignedOn —
 * see trustee-case-appointments.mongo.repository.ts). It must be stable across repeated
 * processing of the same logical event, or a retry/replay produces a different assignedOn and
 * the natural-key upsert inserts a second, duplicate-active row instead of replacing the first.
 * event.appointedDate is derived from a fixed field in the source DXTR transaction record (see
 * cases.dxtr.gateway.ts), so it is stable across retries, unlike wall-clock time — there is no
 * safe fallback to wall-clock, since that would differ on every retry/replay of the same event
 * and defeat the natural key. parseDxtrDate (cases.dxtr.gateway.ts) returns undefined for a
 * blank/'000000'/malformed source date, which is a genuine, if rare, DXTR data-quality condition,
 * not something to silently paper over — this throws instead, loudly and unambiguously, so it
 * surfaces rather than risk a duplicate active appointment.
 *
 * Returns the soft-close DLQ failure (if any) and the resolved trustee's appointment close date as
 * written (see AppliedTrustee).
 */
async function applyResolvedTrustee(
  context: ApplicationContext,
  event: TrusteeAppointmentSyncEvent,
  trusteeId: string,
  appointmentsRepo: TrusteeCaseAppointmentsRepository,
  checks: CaseAppointmentChecks,
): Promise<AppliedTrustee> {
  assertAppointedDate(context, event, `trustee ${trusteeId} — event.appointedDate`, 'assignedOn');
  const assignedOnDate = event.appointedDate.slice(0, 10);
  const applied = await writeResolvedTrustee(context, event, trusteeId, appointmentsRepo, checks);
  const reconciled = await reconcileCaseAppointments(
    appointmentsRepo,
    event.caseId,
    courtFieldUpdateFrom(event),
  );
  const written = reconciled.find(
    (row) => row.trusteeId === trusteeId && row.assignedOn.slice(0, 10) === assignedOnDate,
  );
  return {
    dlqFailure: applied.dlqFailure,
    unassignedOn: written?.unassignedOn ?? applied.unassignedOn,
  };
}

/**
 * Writes the resolved trustee's appointment under the active-trustee rule (see
 * applyResolvedTrustee, which then reconciles the whole case).
 */
async function writeResolvedTrustee(
  context: ApplicationContext,
  event: TrusteeAppointmentSyncEvent,
  trusteeId: string,
  appointmentsRepo: TrusteeCaseAppointmentsRepository,
  checks: CaseAppointmentChecks,
): Promise<AppliedTrustee> {
  assertAppointedDate(context, event, `trustee ${trusteeId} — event.appointedDate`, 'assignedOn');
  const assignedOn = event.appointedDate;
  // createNewAppointment validates again when it writes; checking here first means an invalid
  // chapter is dead-lettered before a reassignment soft-closes the case's current appointment.
  courtFieldsFromEvent(event);

  const existingAppointment = await appointmentsRepo.getActiveByCaseId(event.caseId);

  // The same trustee on the same court date is the same appointment; a different date is a new
  // court appointment, handled below by the same ordering rules as a reassignment.
  if (
    existingAppointment?.trusteeId === trusteeId &&
    existingAppointment.assignedOn.slice(0, 10) === assignedOn.slice(0, 10)
  ) {
    // getActiveByCaseId only reads casePartition. upsert() writes casePartition then
    // trusteePartition sequentially and non-transactionally — a transient failure on the
    // trusteePartition write after casePartition already succeeded gets this event requeued as
    // retryable, and without this check the retry would land here and silently treat the case
    // as already handled, permanently diverging trusteePartition (which backs a trustee's case
    // list) with no telemetry or DLQ trace. (updateCaseAppointment() writes trusteePartition
    // first, so its failures leave casePartition unchanged for the retry; rows it diverged
    // before that order changed are still repaired here.) Repair it directly via the idempotent
    // replaceOneInTrusteePartition primitive, rather than re-running the full soft-close/create
    // sequence, which casePartition already proves is unnecessary here.
    const inSync = await appointmentsRepo.existsInTrusteePartition(
      event.caseId,
      trusteeId,
      existingAppointment.assignedOn,
    );
    if (!inSync) {
      context.logger.error(
        MODULE_NAME,
        `TRUSTEE PARTITION DIVERGENCE: case ${event.caseId}, trustee ${trusteeId} is active in ` +
          `casePartition but missing from trusteePartition — a prior dual-write must have failed ` +
          `partway through. Repairing trusteePartition now.`,
      );
      await appointmentsRepo.replaceOneInTrusteePartition(
        { caseId: event.caseId, trusteeId, assignedOn: existingAppointment.assignedOn },
        { ...existingAppointment, documentType: 'CASE_APPOINTMENT' },
      );
    }

    // ACMS DISP_DATE closes this same trustee's active appointment with no replacement. The
    // disposition is the court's closure date itself, recorded as given.
    // getActiveByCaseId returns only open appointments, so an already-disposed row is never
    // re-closed here.
    const disposition = sourceDisposition(context, event, existingAppointment.assignedOn);
    if (disposition) {
      await appointmentsRepo.updateCaseAppointment({
        ...existingAppointment,
        unassignedOn: disposition,
      });
    }
    return { dlqFailure: null, unassignedOn: disposition }; // Same trustee already active
  }

  if (existingAppointment) {
    if (assignedOn < existingAppointment.assignedOn.slice(0, 10)) {
      // Out-of-order: this row is older than the case's currently-active appointment. The active
      // appointment is still current and must not be displaced. The court's own disposition for
      // this row is recorded as given; without one, the reconcile that follows closes the row the
      // day before the next appointment starts.
      const disposition = sourceDisposition(context, event, assignedOn);
      await createNewAppointment(
        context,
        appointmentsRepo,
        event,
        trusteeId,
        assignedOn,
        checks,
        disposition,
      );
      return { dlqFailure: null, unassignedOn: disposition };
    }

    const { closed, dlqFailure } = await softCloseExistingAppointment(
      context,
      event,
      existingAppointment,
      trusteeId,
      assignedOn,
      appointmentsRepo,
      checks,
    );
    if (!closed) {
      // softCloseExistingAppointment still wrote the resolved trustee's appointment, closed only
      // when the source carries a disposition.
      return { dlqFailure, unassignedOn: event.unassignedOn };
    }
  }

  // Mirror-direction check to the same-trustee branch's existsInTrusteePartition repair above.
  // A prior attempt for this case may have soft-closed a row in casePartition (so
  // getActiveByCaseId above now sees nothing active, existingAppointment is null) but then failed
  // transiently on that same row's trusteePartition write — leaving a stranded active
  // trusteePartition row behind. updateCaseAppointment now writes trusteePartition first, so a
  // new close cannot strand a row this way; rows stranded under the earlier case-first order,
  // and rows left by upsert's case-first writes, still are. The row can belong to the old trustee of a reassignment or to
  // the incoming trustee (a same-trustee event on a different assignedOn, or A→B→A). Checked
  // unconditionally here (not just inside the reassignment branch above) since that is exactly
  // the retry state this repairs: this event's own attempt already ran once and casePartition no
  // longer shows it. Every stranded row is repaired, since a later retry would not rescan.
  const strandedRows = await appointmentsRepo.findStrandedActiveInTrusteePartition(event.caseId);
  if (strandedRows.length > 0) {
    const caseHistory = await appointmentsRepo.getByCaseId(event.caseId);
    for (const strandedRow of strandedRows) {
      context.logger.error(
        MODULE_NAME,
        `TRUSTEE PARTITION DIVERGENCE: case ${event.caseId}, trustee ${strandedRow.trusteeId} ` +
          `is stranded active in trusteePartition after being closed in casePartition while ` +
          `resolving trustee ${trusteeId} — a prior dual-write must have failed partway through ` +
          `soft-closing the row. Repairing trusteePartition now.`,
      );
      // casePartition already has this row's authoritative unassignedOn from the original
      // (partially-failed) soft-close attempt — copy it as-is, the same convention the
      // same-trustee branch above uses, rather than fabricating a new close timestamp here.
      const closedCaseRow = caseHistory.find(
        (a) => a.trusteeId === strandedRow.trusteeId && a.assignedOn === strandedRow.assignedOn,
      );
      await appointmentsRepo.replaceOneInTrusteePartition(
        {
          caseId: event.caseId,
          trusteeId: strandedRow.trusteeId,
          assignedOn: strandedRow.assignedOn,
        },
        { ...(closedCaseRow ?? strandedRow), documentType: 'CASE_APPOINTMENT' },
      );
    }
  }

  // An ACMS row carrying DISP_DATE is already disposed on arrival, so the new
  // appointment is written closed rather than left open where nothing downstream would close it.
  const unassignedOn = sourceDisposition(context, event, assignedOn);
  await createNewAppointment(
    context,
    appointmentsRepo,
    event,
    trusteeId,
    assignedOn,
    checks,
    unassignedOn,
  );

  return { dlqFailure: null, unassignedOn };
}

const PARKED: CaseAppointmentDocumentType = 'CASE_APPOINTMENT_UNATTACHED';

/**
 * Every parked row records its case's filed date. ACMS rows without one are already source row
 * failures (rawToTrusteeAppointmentSyncEvent); this guards any other source. Throws so processOneEvent
 * routes the event to the DLQ, the same rule as assertAppointedDate.
 */
function assertDateFiledForParking(
  event: TrusteeAppointmentSyncEvent,
): asserts event is TrusteeAppointmentSyncEvent & { dateFiled: string } {
  if (!event.dateFiled) {
    throw new CamsError(MODULE_NAME, {
      message: `Case ${event.caseId} is not in CAMS and the event has no dateFiled; cannot park it.`,
    });
  }
}

/**
 * Writes the resolved trustee's appointment for a case not yet in CAMS as a parked row
 * (CASE_APPOINTMENT_UNATTACHED). No active-trustee rule here: there is no CAMS case to settle
 * against. Case sync attaches it once the case loads (attachParkedCaseAppointments). A later row
 * for the same court appointment (e.g. one carrying DISP_DATE) upserts the same natural key in
 * place.
 */
async function parkAppointment(
  ctx: MatchContext,
  trusteeId: string,
  checks: CaseAppointmentChecks,
): Promise<null> {
  const { deps, event, scenarioDistribution } = ctx;
  assertAppointedDate(
    deps.context,
    event,
    `trustee ${trusteeId} — event.appointedDate`,
    'assignedOn',
  );
  assertDateFiledForParking(event);
  const unassignedOn = sourceDisposition(deps.context, event, event.appointedDate);
  await deps.caseAppointmentsRepo.upsert(
    {
      caseId: event.caseId,
      trusteeId,
      assignedOn: event.appointedDate,
      appointedDate: event.appointedDate,
      ...(unassignedOn ? { unassignedOn } : {}),
      ...courtFieldsFromEvent(event),
      checks,
    },
    PARKED,
  );
  scenarioDistribution.parkedCount++;
  deps.context.logger.info(
    MODULE_NAME,
    `Parked case appointment for case ${event.caseId} (not yet in CAMS), trustee ${trusteeId}`,
  );
  return null;
}

/**
 * Shared auto-link sequence for the perfect-match auto-match path: apply the resolved trustee,
 * persist a new variation (when this trusteeId wasn't already known from identification step 1
 * (professional-id) or step 2 (variation bucket) — only a pipeline match seeds a new variation),
 * log the outcome, and update the audit entry. Does NOT write a TrusteeMatchVerification document
 * — an auto-matched case was never reviewed by a human, so there is nothing to record in the
 * human-review queue; a document here would label these "Verified" in the Data Verification UI
 * even though no one had looked at them. Callers remain responsible for successCount and any
 * control-flow (e.g. continue) since those are not part of this shared side-effect sequence.
 *
 * Returns what applyResolvedTrustee wrote (AppliedTrustee), including the soft-close DLQ failure,
 * if any, rather than mutating a shared dlqMessages array. A permanent soft-close failure still
 * writes the resolved trustee's appointment (see softCloseExistingAppointment), but the previous
 * trustee's appointment stays open, so the event is dead-lettered for manual replay. Returning the
 * failure lets processAppointments' aggregation loop be the one place that decides what to do with
 * it, instead of a side channel a reader could miss when scanning that loop. A parked write
 * reports no failure and no close date.
 *
 * Takes MatchContext (absorbing context/event/fingerprint/variant/audit/scenarioDistribution, plus
 * caseAppointmentsRepo/variationRepo via ctx.deps) and only the values genuinely specific to this
 * call site: trusteeId, knownTrusteeId, logMessage, checks.
 */
async function autoLinkTrustee(
  ctx: MatchContext,
  trusteeId: string,
  knownTrusteeId: string | null,
  logMessage: string,
  checks: CaseAppointmentChecks,
): Promise<AppliedTrustee> {
  const { deps, event, fingerprint, variant, audit, scenarioDistribution } = ctx;
  const { context } = deps;

  const applied: AppliedTrustee =
    ctx.documentType === PARKED
      ? { dlqFailure: await parkAppointment(ctx, trusteeId, checks) }
      : await applyResolvedTrustee(context, event, trusteeId, deps.caseAppointmentsRepo, checks);
  if (!knownTrusteeId) {
    await deps.variationRepo.createVariation(
      createAuditRecord(
        {
          documentType: TRUSTEE_VARIATION_DOCUMENT_TYPE,
          fingerprint,
          variant,
          trusteeId,
        },
        SYSTEM_USER_REFERENCE,
      ),
    );
  }
  context.logger.info(MODULE_NAME, logMessage);
  scenarioDistribution.autoMatchCount++;
  if (!checks.matchedTrusteeAppointment) {
    scenarioDistribution.autoMatchUncoveredCount++;
  }
  audit.matchOutcome = 'auto-matched';
  audit.matchedTrusteeId = trusteeId;
  audit.appointmentStatus = checks.matchedTrusteeAppointment ? 'active' : 'uncovered';
  return applied;
}

/**
 * Guards the "syncedCase is always assigned before a classified mismatch outcome is reached"
 * invariant relied on by processAppointments' surrogate writes for an unresolved identity
 * match, so a future code path that breaks the ordering fails loudly here instead of as an opaque TypeError
 * inside writeSurrogateAppointment.
 *
 * Exported for testing only — no production importer outside this module; called internally
 * from handleClassifiedMismatch below.
 */
export function assertSyncedCase(syncedCase: SyncedCase | undefined): SyncedCase {
  if (!syncedCase) {
    throw new BadRequestError(MODULE_NAME, {
      message: 'Expected syncedCase to be assigned before a classified match error is thrown.',
    });
  }
  return syncedCase;
}

/**
 * Builds the shared repo/gateway bundle threaded through every function below as its first
 * argument. Plain object, no behavior — just the factory.get*(context) calls.
 */
function createDeps(context: ApplicationContext) {
  return {
    context,
    casesRepo: factory.getCasesRepository(context),
    appointmentsRepo: factory.getTrusteeAppointmentsRepository(context),
    caseAppointmentsRepo: factory.getTrusteeCaseAppointmentsRepository(context),
    trusteesRepo: factory.getTrusteesRepository(context),
    verificationRepo: factory.getTrusteeMatchVerificationRepository(context),
    variationRepo: factory.getTrusteeVariationRepository(context),
    professionalIdsRepo: factory.getTrusteeProfessionalIdsRepository(context),
    regionStateRepo: factory.getRuntimeStateRepository<TrusteeAppointmentRegionSyncState>(context),
    officesGateway: factory.getOfficesGateway(context),
  };
}

type SyncTrusteeCaseAppointmentsDeps = ReturnType<typeof createDeps>;

/**
 * Looks up a fingerprint's TRUSTEE_VARIATION bucket and verifies by variant (see
 * findByVariant). Returns the resolved trusteeId on a hit, or null on a miss (never
 * encountered before, or only a hash-bucket collision with a genuinely different variant).
 */
async function matchTrusteeByVariation(
  deps: SyncTrusteeCaseAppointmentsDeps,
  fingerprint: string,
  variant: string,
): Promise<string | null> {
  const bucket = await deps.variationRepo.findByFingerprint(fingerprint);
  return findByVariant(bucket, variant)?.trusteeId ?? null;
}

/**
 * Identification step 1 (see the .feature's identification-order header comment): an ACMS event
 * whose acmsProfessionalId is linked (verified, disposition 'linked') to exactly one CAMS
 * trustee resolves directly from that link. Returns null for a DXTR event (no acmsProfessionalId),
 * no link, or an ambiguous link (2+ distinct trustees) -- an ambiguous link is deliberately not
 * used here, falling through to variation/pipeline matching exactly like any other unresolved
 * event (see the .feature's "An ambiguous professional-id link is not used").
 */
async function matchTrusteeByProfessionalId(
  deps: SyncTrusteeCaseAppointmentsDeps,
  acmsProfessionalId: string | undefined,
): Promise<string | null> {
  if (!acmsProfessionalId) return null;
  const links = await deps.professionalIdsRepo.findByAcmsProfessionalId(acmsProfessionalId);
  const distinctTrusteeIds = new Set(links.map((link) => link.camsTrusteeId));
  return distinctTrusteeIds.size === 1 ? links[0].camsTrusteeId : null;
}

/**
 * Looks up a fingerprint's TrusteeMatchVerification bucket and verifies by variant (see
 * findByVariant, same shape as matchTrusteeByVariation above). Returns true when a bucket
 * entry exists with a matching variant AND status 'pending' — i.e. this case is a new member
 * of an already-known, still-unresolved mismatch, so the caller can short-circuit full
 * re-matching.
 */
async function hasPendingVerificationForVariation(
  deps: SyncTrusteeCaseAppointmentsDeps,
  fingerprint: string,
  variant: string,
): Promise<boolean> {
  const bucket = await deps.verificationRepo.findByFingerprint(fingerprint);
  return findByVariant(bucket, variant)?.status === 'pending';
}

// Guards against malformed CS_CHAPTER values reaching a CASE_APPOINTMENT write (this is the
// same class of dirty upstream data this slice hardens against elsewhere -- see the
// address-parsing rewrite). Shared by processAppointments' per-event hot path (invoked for
// every mismatched/imperfect/no-match event, routing a thrown BadRequestError to the DLQ) and
// TrusteeVerificationRemapUseCase's per-surrogate remap (whose own per-surrogate try/catch
// leaves a failing surrogate in place for the next attempt instead); either way, an invalid
// chapter never reaches a CASE_APPOINTMENT write as an unvalidated string.
export function assertValidChapter(caseId: string, chapter: string): CaseChapter {
  if (!VALID_CASE_CHAPTERS.includes(chapter as CaseChapter)) {
    throw new BadRequestError(MODULE_NAME, {
      message: `Invalid chapter value "${chapter}" for case ${caseId}.`,
      data: { caseId, chapter },
    });
  }
  return chapter as CaseChapter;
}

/**
 * The court fields every appointment row records at write time, taken from the source event (ACMS
 * source data is ground truth). Read from the row by identity-task approval and remap, and needed
 * for rows whose case is not in CAMS yet, so they never come from the CAMS case. chapter is
 * validated so an invalid value never reaches a write.
 */
function courtFieldsFromEvent(
  event: TrusteeAppointmentSyncEvent,
): Pick<
  CaseAppointmentInput,
  'courtId' | 'courtDivisionCode' | 'chapter' | 'dateFiled' | 'closedDate' | 'reopenedDate'
> {
  return {
    courtId: event.courtId,
    ...(event.courtDivisionCode ? { courtDivisionCode: event.courtDivisionCode } : {}),
    ...(event.chapter ? { chapter: assertValidChapter(event.caseId, event.chapter) } : {}),
    ...(event.dateFiled ? { dateFiled: event.dateFiled } : {}),
    // The repository derives caseStatus from these.
    ...(event.closedDate ? { closedDate: event.closedDate } : {}),
    ...(event.reopenedDate ? { reopenedDate: event.reopenedDate } : {}),
  };
}

/**
 * The case-level court fields an event gives every row of its case. ACMS court dates are
 * authoritative (a court date of 0 clears the stored one); DXTR sync events carry no closedDate
 * or reopenedDate, so the stored ones are kept.
 */
function courtFieldUpdateFrom(event: TrusteeAppointmentSyncEvent): CourtFieldUpdate {
  return {
    fields: courtFieldsFromEvent(event),
    courtDatesAuthoritative: event.source === 'ACMS',
  };
}

/**
 * Writes a surrogate CaseAppointment (trusteeId = fingerprint, isSurrogate: true) so that
 * "which cases are affected by this pending mismatch" is a native single-partition query.
 * A surrogate is a membership marker for a pending mismatch, NOT the case's appointment — a
 * case may have a real active appointment (a previously verified trustee) AND a surrogate
 * active at the same time, e.g. when a new, unmatched DXTR event arrives for a case that
 * already has a good trustee. getActiveByCaseId excludes surrogates (and sentinel rows) from
 * its query, so the real appointment is unaffected by this write. The write is therefore
 * unconditional with respect to any existing real appointment.
 *
 * Each court appointment gets its own placeholder. upsert's natural key (caseId, trusteeId =
 * fingerprint, assignedOn = appointedDate, see trustee-case-appointments.mongo.repository.ts) makes
 * a re-delivered row upsert the same record, carrying whatever disposition the source row has now,
 * rather than creating a duplicate. assignedOn comes from the event's stable appointedDate, never
 * wall-clock time, which would mint a new row on every retry. Refuses the same way
 * applyResolvedTrustee does when appointedDate is missing/unparseable, so the event surfaces via
 * the DLQ instead of silently proceeding.
 */
async function writeSurrogateAppointment(ctx: MatchContext): Promise<void> {
  const { deps, event, fingerprint, variant, documentType, scenarioDistribution } = ctx;
  assertAppointedDate(
    deps.context,
    event,
    `fingerprint ${fingerprint} — event.appointedDate`,
    "the surrogate's assignedOn",
  );

  if (documentType === PARKED) assertDateFiledForParking(event);

  const unassignedOn = sourceDisposition(deps.context, event, event.appointedDate);
  const placeholder: CaseAppointmentInput = {
    caseId: event.caseId,
    trusteeId: fingerprint,
    assignedOn: event.appointedDate,
    appointedDate: event.appointedDate,
    ...(unassignedOn ? { unassignedOn } : {}),
    isSurrogate: true,
    variant,
    ...courtFieldsFromEvent(event),
  };
  if (documentType === PARKED) {
    await deps.caseAppointmentsRepo.upsert(placeholder, PARKED);
    scenarioDistribution.parkedCount++;
  } else {
    await deps.caseAppointmentsRepo.upsert(placeholder);
    await reconcileCaseAppointments(
      deps.caseAppointmentsRepo,
      event.caseId,
      courtFieldUpdateFrom(event),
    );
  }
}

/**
 * Per-event state shared by the name/scoring resolution steps below. Built once per event, after
 * fingerprint/variant/audit/scenarioDistribution already exist. Holds no CAMS case: every write
 * takes its court fields from the event (see courtFieldsFromEvent). documentType is
 * CASE_APPOINTMENT_UNATTACHED when the case is not in CAMS yet: identification runs unchanged and
 * only the write parks the row.
 */
type MatchContext = {
  deps: SyncTrusteeCaseAppointmentsDeps;
  event: TrusteeAppointmentSyncEvent;
  fingerprint: string;
  variant: string;
  documentType: CaseAppointmentDocumentType;
  audit: MatchAuditEntry;
  scenarioDistribution: ScenarioDistribution;
};

/**
 * Outcome of resolveTrusteeViaPipeline: either a trusteeId to proceed with (plus matchedBy, the
 * name of whatever resolved it — a pipeline RESOLVE stage, or 'variation' for a fingerprint-bucket
 * hit — carried through for checks.matchedBy), or a signal that the step already fully handled the
 * event (wrote its audit/identity-task/surrogate, or determined the record names no one) and the
 * caller should treat this event as done for this pass.
 */
type IdentityResolution =
  { outcome: 'resolved'; trusteeId: string; matchedBy: string } | { outcome: 'handled' };

/**
 * True when this case already holds a placeholder (open or closed) for the fingerprint. Consulted
 * only for disposed rows, to keep their match counters and identity-task writes skipped.
 */
async function hasPlaceholderOnCase(
  deps: SyncTrusteeCaseAppointmentsDeps,
  caseId: string,
  fingerprint: string,
): Promise<boolean> {
  const surrogates = await deps.caseAppointmentsRepo.getSurrogatesByFingerprint(fingerprint);
  return surrogates.some((appointment) => appointment.caseId === caseId);
}

/**
 * Resolves a trusteeId via the trustee-match pipeline when no fingerprint pre-match exists. Runs
 * the same pipeline orchestrator the ACMS professional-id sync uses (runTrusteeMatchPipeline) —
 * DxtrTrusteeParty and AcmsTrusteeProfessional are both CanonicalTrusteeSource, so no DXTR-specific
 * orchestrator is needed.
 *
 * NEVER catches anything except to immediately rethrow state.error (see below), and never calls
 * isTransientInfraError/isTooManyRequestsError/isGatewayTimeoutError. Transient-error
 * classification happens exactly once, at processAppointments' own outer catch.
 */
async function resolveTrusteeViaPipeline(ctx: MatchContext): Promise<IdentityResolution> {
  const { deps, event, fingerprint, variant, audit, scenarioDistribution } = ctx;
  const state = await runTrusteeMatchPipeline(deps.context, event.sourceTrustee);

  // Rethrown unconditionally (not gated on isTransientInfraError) so it reaches
  // processOneEvent's one existing catch, which already classifies retryable vs DLQ — "error:
  // transient retries, otherwise DLQ, as today."
  if (state.error) {
    throw state.error;
  }

  // The pipeline's own skipAdministrativePlaceholder stage (disavowal phrases, "U.S.
  // Trustee"/"(UST)", no-person wording) can fire on a record that already passed this file's
  // own DXTR skip checks (resolvePreMatchShortCircuit/handleBogusTrusteeCloseOnly), because the
  // pipeline's placeholder rules are not identical to this file's. Treated as a plain no-op, the
  // same as those DXTR-specific skip reasons; counted and logged separately so an unexpectedly
  // high rate (e.g. a real "United States Trustee" DXTR appointee) is visible rather than silent.
  if (state.skip) {
    scenarioDistribution.pipelineSkippedCount++;
    audit.matchOutcome = 'skipped-administrative-placeholder';
    deps.context.logger.warn(
      MODULE_NAME,
      `Trustee match pipeline skipped case ${event.caseId} as an administrative placeholder.`,
    );
    return { outcome: 'handled' };
  }

  if (state.match) {
    return {
      outcome: 'resolved',
      trusteeId: state.match.trusteeId,
      matchedBy: state.match.resolvedBy,
    };
  }

  // A disposed row for a fingerprint already placeholdered on this case writes its (closed)
  // placeholder and nothing else: no identity task, no match counters. The identity task
  // is left in place for a later, still-unresolved row for the same contact details.
  if (event.unassignedOn && (await hasPlaceholderOnCase(deps, event.caseId, fingerprint))) {
    await writeSurrogateAppointment(ctx);
    return { outcome: 'handled' };
  }

  // Unresolved: the same rule the ACMS professional-id sync uses (deriveDisposition) — 2+
  // candidates that pass doesNameMatch with genuine evidence is ambiguous, otherwise no match.
  const findings = serializeState(state);
  const reason: IdentityMismatchReason =
    deriveDisposition(findings) === 'ambiguous' ? 'ambiguous' : 'no match';
  if (reason === 'ambiguous') {
    scenarioDistribution.multipleMatchCount++;
    audit.matchOutcome = 'ambiguous';
  } else {
    scenarioDistribution.noMatchCount++;
    audit.matchOutcome = 'no-match';
  }
  const isReVerification = await upsertIdentityTask(deps.verificationRepo, {
    source: event.source,
    sourceTrustee: event.sourceTrustee,
    mismatchReason: reason,
    findings,
    fingerprint,
    variant,
    acmsProfessionalId: resolveAcmsProfessionalIdForVerification(event),
    caseId: event.caseId,
    courtId: event.courtId,
    appointedDate: event.appointedDate,
  });
  if (isReVerification) scenarioDistribution.reVerificationCount++;
  await writeSurrogateAppointment(ctx);
  return { outcome: 'handled' };
}

/**
 * Applies any resolved trusteeId — from a pipeline match or a fingerprint/variation-bucket hit —
 * by always writing the real case appointment, recording what was checked (checks.matchedBy,
 * checks.matchedTrusteeAppointment) rather than gating the write on coverage. An uncovered or
 * inactive-appointment match still auto-links and never becomes an identity task (decision 1a,
 * 2026-10-27). An uncovered attached write then opens or joins the trustee appointment task for
 * its court, division and chapter (openOrJoinAppointmentTask, which skips parked, closed, covered
 * and ACMS-sourced writes, the latter flagged checks.acceptTrusteeAppointmentFromAcms). This
 * includes a write whose previous trustee's soft-close permanently failed: the resolved trustee's
 * appointment is written all the same, so its task opens in this same call, and the event is
 * still dead-lettered for the soft-close replay.
 *
 * Same never-catch rule as resolveTrusteeViaPipeline above.
 */
async function applyResolvedMatch(
  ctx: MatchContext,
  trusteeId: string,
  matchedBy: string,
  knownTrusteeId: string | null,
): Promise<MatchOutcomeResolution> {
  const { deps, event } = ctx;
  const trusteeAppointments = await deps.appointmentsRepo.getTrusteeAppointments(trusteeId);
  const checks: CaseAppointmentChecks = {
    matchedCase: true,
    matchedTrustee: true,
    matchedTrusteeAppointment: isAppointmentMatch(
      trusteeAppointments,
      event.courtId,
      event.courtDivisionCode,
      event.chapter,
    ),
    matchedBy,
    ...(event.source === 'ACMS' ? { acceptTrusteeAppointmentFromAcms: true as const } : {}),
  };
  const { dlqFailure, unassignedOn } = await autoLinkTrustee(
    ctx,
    trusteeId,
    knownTrusteeId,
    `Match: case ${event.caseId} auto-linked to trustee ${trusteeId} (matchedBy: ${matchedBy}, matchedTrusteeAppointment: ${checks.matchedTrusteeAppointment})`,
    checks,
  );
  await openOrJoinAppointmentTask(
    deps.context,
    {
      caseId: event.caseId,
      trusteeId,
      courtId: event.courtId,
      courtDivisionCode: event.courtDivisionCode,
      chapter: event.chapter,
      unassignedOn,
      documentType: ctx.documentType,
      checks,
    },
    trusteeAppointments,
  );
  return { outcome: 'auto-linked', dlqFailure };
}

/**
 * Outcome of applyResolvedMatch. Kept as its own type rather than folded into IdentityResolution —
 * this stage never reports a trusteeId back upward, so its vocabulary shouldn't carry a case that
 * can't occur here.
 * 'auto-linked' carries an optional dlqFailure: on a permanent soft-close failure the resolved
 * trustee's appointment IS written (see softCloseExistingAppointment), but the previous trustee's
 * appointment is still open, so the event needs a manual replay. This stage still reports
 * 'auto-linked' for successCount purposes; the caller (processOneEvent/processAppointments) is
 * responsible for also routing dlqFailure to the DLQ, keeping that routing visible in the one
 * aggregation loop rather than a side mutation.
 */
type MatchOutcomeResolution = {
  outcome: 'auto-linked';
  dlqFailure: TrusteeAppointmentSyncError | TrusteeAppointmentSyncEvent | null;
};

/**
 * Outcome of processOneEvent, reported back to processAppointments' thin aggregation loop:
 *  - 'success': count toward successCount (an auto-linked match). May also
 *    carry a non-null dlqFailure — an auto-linked match whose soft-close permanently failed still
 *    reports 'success' (the name/scoring resolution itself succeeded), but processAppointments
 *    must also route dlqFailure to dlqMessages, in the same aggregation loop as every other DLQ
 *    write, rather than that write happening invisibly inside autoLinkTrustee.
 *  - 'retryable': push to retryableEvents (transient infra error — not a genuine match failure).
 *  - 'dlq': push the given message to dlqMessages (a genuinely unclassified error).
 *  - 'none': the event was fully handled by some other terminal path (moved-case,
 *    verification-bucket-hit, a classified mismatch/inactive-match, or imperfect-match) that
 *    already performed its own side effects and needs no loop-level bookkeeping.
 * scenarioDistribution and audit logging are NOT part of this type: both are updated by
 * reference/side effect throughout processOneEvent and its callees (the same convention already
 * used by MatchContext), so the loop does not need this outcome to carry them.
 */
type EventOutcome =
  | {
      kind: 'success';
      dlqFailure: TrusteeAppointmentSyncError | TrusteeAppointmentSyncEvent | null;
    }
  | { kind: 'retryable' }
  | { kind: 'dlq'; message: TrusteeAppointmentSyncError | TrusteeAppointmentSyncEvent }
  | { kind: 'none' };

const DXTR_PROF_CODE_NO_TRUSTEE_APPOINTED = '00000';
const DXTR_PROF_CODE_ID_UNAVAILABLE = '99999';

/**
 * Constructs the acmsProfessionalId to persist on a TrusteeMatchVerification doc, formatted
 * "{GROUP_DESIGNATOR}-{PROF_CODE}" (e.g. "NY-00123") per the CAMS<->ACMS professional-ID mapping
 * convention (GROUP_DESIGNATOR + PROF_CODE form ACMS's compound professional key, never
 * PROF_CODE alone). This is a CAMS-specific construct, not a native DXTR/ACMS field —
 * event.groupDesignator and event.profCode are raw legacy facts crossed from the gateway; the
 * formatting decision (and the sentinel-suppression rule below) belongs here in the use-case
 * layer, not the gateway.
 * Returns undefined when either half is missing/blank (a partial ID would be actively misleading,
 * not just incomplete), or when profCode is a known sentinel value — a formatted sentinel ID
 * (e.g. "NY-00000") would read to a reviewer as a real professional ID rather than the "no
 * trustee appointed"/"ID unavailable" placeholder it actually is — better to omit it than
 * mislead.
 * Returns undefined for any non-ACMS event: approving the identity task writes this id as a
 * verified professional-id link, and DXTR's copy of the ACMS professional code can be wrong, so
 * it must never become a link.
 */
function resolveAcmsProfessionalIdForVerification(
  event: TrusteeAppointmentSyncEvent,
): string | undefined {
  if (event.source !== 'ACMS') return undefined;

  const isSentinel =
    event.profCode === DXTR_PROF_CODE_NO_TRUSTEE_APPOINTED ||
    event.profCode === DXTR_PROF_CODE_ID_UNAVAILABLE;
  if (isSentinel) return undefined;

  const groupDesignator = event.groupDesignator?.trim();
  const profCode = event.profCode?.trim();
  if (!groupDesignator || !profCode) return undefined;

  return `${groupDesignator}-${profCode}`;
}

// Substrings observed in real DXTR data standing in for "no trustee"/"placeholder" on
// sentinel-coded records — e.g. "No Trustee", "TRUSTEE NOT APPOINTED", "Awaiting Trustee
// Assignment", "Not Assigned - XX", "For Internal Use Only", "CHAPTER 11 - XX". Scoped strictly
// to what's been evidenced; do not add speculative variants without direct evidence.
const BOGUS_TRUSTEE_NAME_KEYWORDS = [
  'trustee',
  'assign',
  'chapter',
  'internal use',
  'not appointed',
];

/**
 * True when the case's chapter can never have a CAMS trustee appointment at all, regardless of
 * identity: AppointmentChapterType (common/src/cams/trustees.ts) has no '9' or '15' member, so
 * isAppointmentMatch can never return true for a chapter 9 or chapter 15 case -- no trustee,
 * present or future, could ever satisfy it. Routing these to trustee-match-verification anyway
 * would create a permanently-pending, permanently-unapprovable reviewer task (and, if bundled
 * with other cases under the same fingerprint, permanently block the whole bundle from ever
 * fully approving too, since approval is all-or-nothing). This is a simple stopgap that only
 * excludes by chapter.
 */
function isUnappointableChapter(event: TrusteeAppointmentSyncEvent): boolean {
  return event.chapter === '9' || event.chapter === '15';
}

/**
 * True when a record's name is itself a bogus/administrative placeholder rather than a genuine
 * trustee name (e.g. "No Trustee", "CHAPTER 11 - XX") — checked against lastName, falling back to
 * fullName (both via normalizeName, so a whitespace-only lastName correctly falls back to fullName
 * rather than being treated as present). A genuine trustee's name or firm name can plausibly
 * contain one of these substrings, so this check alone is never disqualifying on its own; callers
 * (isSentinelWithNoIdentity, isUnattributableBogusName) combine it with other evidence.
 */
function isBogusTrusteeName(event: TrusteeAppointmentSyncEvent): boolean {
  const { sourceTrustee } = event;
  const name = (
    normalizeName(sourceTrustee.lastName ?? '') || normalizeName(sourceTrustee.fullName ?? '')
  ).toLowerCase();
  return BOGUS_TRUSTEE_NAME_KEYWORDS.some((keyword) => name.includes(keyword));
}

/**
 * True when the record's name is a bogus/administrative placeholder (isBogusTrusteeName) with no
 * separate firstName field and a non-sentinel profCode, or the case is chapter 11 (regardless of
 * firstName/profCode/contact info — see isSentinelWithNoIdentity for the sentinel-profCode case).
 */
function isUnattributableBogusName(event: TrusteeAppointmentSyncEvent): boolean {
  const hasBogusName = isBogusTrusteeName(event);
  const hasFirstName = Boolean(normalizeName(event.sourceTrustee.firstName ?? ''));
  const isChapter11 = event.chapter === '11';
  const isSentinelProfCode =
    event.profCode === DXTR_PROF_CODE_NO_TRUSTEE_APPOINTED ||
    event.profCode === DXTR_PROF_CODE_ID_UNAVAILABLE;

  if (!hasBogusName) return false;
  if (isChapter11) return true;
  if (isSentinelProfCode) return false;
  return !hasFirstName;
}

/**
 * True when sourceTrustee.legacy carries any usable contact info — address, phone, or email.
 * Shared by resolveSkipReason and isSentinelWithNoIdentity so what counts as "usable contact"
 * can't diverge between the two.
 */
function hasUsableContact(legacy: TrusteeAppointmentSyncEvent['sourceTrustee']['legacy']): boolean {
  return Boolean(
    legacy?.address1 ||
    legacy?.address2 ||
    legacy?.address3 ||
    legacy?.cityStateZipCountry ||
    legacy?.phone ||
    legacy?.email,
  );
}

/**
 * Which pre-match short-circuit rule, if any, disqualifies this event from matching.
 * 'unappointable-chapter' is a chapter (9 or 15) no CAMS trustee appointment can ever cover,
 * regardless of identity; 'empty-demographics' is a totally blank record; 'sentinel-bogus-name'
 * is a sentinel-coded record whose populated name is itself a bogus/administrative placeholder;
 * 'unattributable-bogus-name' is a non-sentinel record whose name is an administrative
 * placeholder with no firstName (see isUnattributableBogusName).
 */
type SkipReason =
  | 'unappointable-chapter'
  | 'empty-demographics'
  | 'sentinel-bogus-name'
  | 'unattributable-bogus-name'
  | null;

/**
 * Determines whether the case's chapter can never have a trustee appointment (see
 * isUnappointableChapter), sourceTrustee carries no usable demographics at all, is a sentinel-coded
 * record whose name is itself a bogus placeholder, or is a bogus administrative-office name with
 * no firstName (see isUnattributableBogusName). Checked before matchTrusteeByName in
 * processOneEvent: any condition means the event cannot be safely attributed to a trustee and
 * must never reach matching or verification.
 */
function resolveSkipReason(event: TrusteeAppointmentSyncEvent): SkipReason {
  if (isUnappointableChapter(event)) {
    return 'unappointable-chapter';
  }

  const { sourceTrustee } = event;
  const hasName = Boolean(normalizeName(sourceTrustee.fullName ?? ''));
  const hasContact = hasUsableContact(sourceTrustee.legacy);
  if (!hasName && !hasContact) {
    return 'empty-demographics';
  }

  if (
    isSentinelWithNoIdentity(event, DXTR_PROF_CODE_NO_TRUSTEE_APPOINTED) ||
    isSentinelWithNoIdentity(event, DXTR_PROF_CODE_ID_UNAVAILABLE)
  ) {
    return hasName ? 'sentinel-bogus-name' : 'empty-demographics';
  }

  if (isUnattributableBogusName(event)) {
    return 'unattributable-bogus-name';
  }

  return null;
}

/**
 * True when event.profCode equals the given sentinel value AND the record's name/contact don't
 * establish a real identity: no usable fullName and no usable contact info, or a bogus/
 * administrative-placeholder name (isBogusTrusteeName) with no usable contact info. A bogus-looking
 * name alone does not disqualify a record that also carries a real address/phone/email.
 */
function isSentinelWithNoIdentity(
  event: TrusteeAppointmentSyncEvent,
  sentinelProfCode: string,
): boolean {
  if (event.profCode !== sentinelProfCode) {
    return false;
  }
  const { sourceTrustee } = event;
  const hasNoContact = !hasUsableContact(sourceTrustee.legacy);
  const hasNoName = !normalizeName(sourceTrustee.fullName ?? '');
  return hasNoContact && (hasNoName || isBogusTrusteeName(event));
}

/**
 * Short-circuits processOneEvent before any repo call is made when the case's chapter can never
 * have a trustee appointment ('unappointable-chapter'), sourceTrustee has no usable demographics at
 * all ('empty-demographics'), or is a non-sentinel record whose name is an administrative
 * placeholder with no firstName ('unattributable-bogus-name'). Returns null when none applies, so
 * the caller proceeds normally.
 *
 * A sentinel-coded record with a bogus placeholder name ('sentinel-bogus-name') is deliberately
 * NOT handled here, even though resolveSkipReason can return it — that case still needs to close
 * any real active appointment on the case (see the close-only handling in processOneEvent), which
 * requires a SyncedCase and I/O this pre-match, no-repo-call short-circuit doesn't have access to.
 * 'unappointable-chapter' is handled here rather than given the same close-only treatment: no
 * trustee appointment can legitimately exist for a chapter 9/15 case in the first place (the
 * closed AppointmentChapterType union structurally prevents creating one), so there is nothing
 * for a stray real appointment on such a case to represent other than a pre-existing data error —
 * out of scope for this simple stopgap (see isUnappointableChapter).
 */
function resolvePreMatchShortCircuit(
  deps: SyncTrusteeCaseAppointmentsDeps,
  event: TrusteeAppointmentSyncEvent,
  scenarioDistribution: ScenarioDistribution,
): EventOutcome | null {
  const skipReason = resolveSkipReason(event);
  if (skipReason === 'unappointable-chapter') {
    deps.context.logger.warn(
      MODULE_NAME,
      `Trustee appointment event for case ${event.caseId} is chapter ${event.chapter}, which ` +
        `can never have a CAMS trustee appointment — no candidate could ever satisfy a ` +
        `verification for this case. Skipping rather than creating an unresolvable mismatch.`,
    );
    scenarioDistribution.unappointableChapterSkippedCount++;
    return { kind: 'none' };
  }
  if (skipReason === 'empty-demographics') {
    deps.context.logger.warn(
      MODULE_NAME,
      `Trustee appointment event for case ${event.caseId} has no usable demographics ` +
        `(blank name, no address/phone/email) — cannot be safely attributed to any trustee. Skipping.`,
    );
    scenarioDistribution.emptyDemographicsSkippedCount++;
    return { kind: 'none' };
  }
  if (skipReason === 'unattributable-bogus-name') {
    deps.context.logger.warn(
      MODULE_NAME,
      `Trustee appointment event for case ${event.caseId} has a bogus/administrative ` +
        `placeholder name with no firstName — cannot be safely attributed to any trustee. Skipping.`,
    );
    scenarioDistribution.unattributableBogusNameSkippedCount++;
    return { kind: 'none' };
  }

  return null;
}

/**
 * Handles the 'sentinel-bogus-name' skip reason: the event cannot be safely attributed to any
 * trustee, but unlike 'empty-demographics' it still requires closing any real active appointment
 * on the case, so the "Past Trustees" history doesn't leave a stale trustee open indefinitely.
 * Uses the same close primitive (closeExistingAppointment) as the replace flow, but deliberately
 * never creates a new appointment — there is no real trustee to assign.
 *
 * Returns null when resolveSkipReason(event) is not 'sentinel-bogus-name', so the caller proceeds
 * normally. Must run after syncedCase is resolved (closeExistingAppointment needs it) and inside
 * processOneEvent's try block (a transient close failure must route to 'retryable', not escape and
 * abort the whole batch).
 */
async function handleBogusTrusteeCloseOnly(
  deps: SyncTrusteeCaseAppointmentsDeps,
  event: TrusteeAppointmentSyncEvent,
  scenarioDistribution: ScenarioDistribution,
  inCams: boolean,
): Promise<EventOutcome | null> {
  if (resolveSkipReason(event) !== 'sentinel-bogus-name') {
    return null;
  }

  // A case not in CAMS has no appointment to close.
  if (!inCams) {
    scenarioDistribution.sentinelBogusNameSkippedCount++;
    return { kind: 'none' };
  }

  const { context } = deps;
  context.logger.warn(
    MODULE_NAME,
    `Trustee appointment event for case ${event.caseId} has a sentinel professional code and ` +
      `a bogus/administrative placeholder name — cannot be safely attributed to any trustee. ` +
      `Closing any existing active appointment; not creating a replacement.`,
  );

  const existingAppointment = await deps.caseAppointmentsRepo.getActiveByCaseId(event.caseId);
  if (!existingAppointment) {
    scenarioDistribution.sentinelBogusNameSkippedCount++;
    return { kind: 'none' };
  }

  // Not counted in sentinelBogusNameSkippedCount on failure — this event is going to the DLQ
  // (via processOneEvent's catch), not being cleanly skipped, so it shouldn't inflate that
  // counter.
  assertAppointedDate(context, event, 'event.appointedDate', 'unassignedOn');

  // An older bogus record is an earlier court order than the active appointment: the newer
  // appointment is the court's current answer and must not be closed by it.
  if (event.appointedDate.slice(0, 10) < existingAppointment.assignedOn.slice(0, 10)) {
    context.logger.warn(
      MODULE_NAME,
      `Bogus-trustee record for case ${event.caseId} (appointed ${event.appointedDate}) predates the active appointment starting ${existingAppointment.assignedOn.slice(0, 10)}; leaving the newer appointment untouched.`,
    );
    scenarioDistribution.sentinelBogusNameSkippedCount++;
    return { kind: 'none' };
  }

  const { closed, softCloseError } = await closeExistingAppointment(
    context,
    event,
    existingAppointment,
    event.appointedDate,
    deps.caseAppointmentsRepo,
    sourceDisposition(context, event, existingAppointment.assignedOn),
  );

  if (!closed && softCloseError) {
    // Mirrors softCloseExistingAppointment's transient-vs-permanent split: a transient failure
    // must abort and retry rather than silently leaving the bogus event "handled" while the old
    // appointment is still open. Not counted in sentinelBogusNameSkippedCount — this event is
    // being retried (throwIfTransientSoftCloseFailure throws), not cleanly skipped.
    throwIfTransientSoftCloseFailure(context, event, existingAppointment, null, softCloseError);

    // A permanent failure has no createNewAppointment fallback to run here (there is nothing to
    // create), so it's logged loudly for manual replay. The event is still reported as handled —
    // the alternative (DLQ) would misrepresent this as a genuine match failure when it is a
    // placeholder-trustee skip that partially succeeded — so it IS counted below.
    context.logger.error(
      MODULE_NAME,
      `Close-only soft-close failed for case ${event.caseId} — old trustee ${existingAppointment.trusteeId} appointment not closed. Manual replay required.`,
      {
        caseId: event.caseId,
        oldTrusteeId: existingAppointment.trusteeId,
        error: softCloseError.message,
      },
    );
  }

  scenarioDistribution.sentinelBogusNameSkippedCount++;
  return { kind: 'none' };
}

/**
 * True when this fingerprint/variant is already a known, pending mismatch — meaning this case
 * simply becomes a member of it via its own surrogate row, with no need to re-run matching or
 * write a second verification document. Performs that surrogate write and bookkeeping itself when
 * true, since there is nothing further for the caller to do in that case beyond returning.
 */
async function handleVerificationBucketHit(
  ctx: MatchContext,
  // "Known" per the .feature's identification-order header: resolved by step 1
  // (professional-id) or step 2 (variation) -- either already identifies the trustee, so a
  // pending-verification bucket is irrelevant and must not short-circuit this event.
  knownTrusteeId: string | null,
): Promise<boolean> {
  const { deps, event, fingerprint, variant, audit, scenarioDistribution } = ctx;
  if (knownTrusteeId || !(await hasPendingVerificationForVariation(deps, fingerprint, variant))) {
    return false;
  }

  // The row's own placeholder is upserted on its natural key, carrying any disposition, so a
  // disposed row closes its matching open placeholder in place. The identity task and its
  // 'pending' verification bucket entry are left untouched.
  await writeSurrogateAppointment(ctx);
  scenarioDistribution.verificationBucketHitCount++;
  audit.matchOutcome = 'verification-bucket-hit';
  deps.context.logger.info(
    MODULE_NAME,
    `Case ${event.caseId} joins an existing pending trustee match verification (fingerprint bucket hit)`,
  );
  return true;
}

/**
 * Resolves whether this event's case is in CAMS. A case sync-cases has not loaded yet is not a
 * terminal outcome: identification runs and the write parks the row (CASE_APPOINTMENT_UNATTACHED).
 * A case moved to a different caseId is terminal: skipped, no match attempted (epic decision 12).
 */
async function resolveCaseInCams(
  deps: SyncTrusteeCaseAppointmentsDeps,
  event: TrusteeAppointmentSyncEvent,
): Promise<
  { outcome: 'resolved'; inCams: boolean } | { outcome: 'terminal'; result: EventOutcome }
> {
  const { context } = deps;
  const caseOrMovedCase = await deps.casesRepo.getCaseOrMovedCase(event.caseId);

  if (caseOrMovedCase === null) {
    context.logger.info(MODULE_NAME, `Case ${event.caseId} not yet in CAMS — parking.`);
    return { outcome: 'resolved', inCams: false };
  }

  if (caseOrMovedCase.movedToCaseId) {
    context.logger.info(
      MODULE_NAME,
      `Case ${event.caseId} was transferred to ${caseOrMovedCase.movedToCaseId} — skipping match.`,
    );
    return { outcome: 'terminal', result: { kind: 'none' } };
  }

  return { outcome: 'resolved', inCams: true };
}

/**
 * Parses event.sourceTrustee.legacy.cityStateZipCountry (when both the legacy record and the field
 * itself are present) and attaches the result as parsedCityStateZip, mutating event in place.
 * Pulled out of processOneEvent as a single-purpose step alongside that function's other
 * whole-procedure extractions, removing this branch's nesting/branching cost from the measured
 * function.
 *
 * Uses the lenient parseSourceCityStateZip (not the stricter parseCityStateZip) so a zipless
 * "CITY ST" address - common in ACMS - is captured here too; without it, any caller that reads
 * this stored field directly (rather than the pipeline's own re-parse of the same string) saw a
 * blank city/state/zip for a record the pipeline itself could recover.
 */
function parseAndAttachCityStateZip(event: TrusteeAppointmentSyncEvent): void {
  const cityStateZipCountry = event.sourceTrustee.legacy?.cityStateZipCountry;
  if (!event.sourceTrustee.legacy || !cityStateZipCountry) {
    return;
  }
  event.sourceTrustee.legacy.parsedCityStateZip = parseSourceCityStateZip(cityStateZipCountry);
}

/**
 * Processes a single trustee appointment event end to end: fingerprint lookup, case-sync/
 * moved-case resolution (resolveCaseInCams), verification-bucket-hit short-circuit
 * (handleVerificationBucketHit), trustee resolution (matchTrusteeByProfessionalId,
 * matchTrusteeByVariation, then resolveTrusteeViaPipeline), and match-outcome application
 * (applyResolvedMatch). Each of those is its own function so the decision's branching and nesting
 * cost is measured on that function rather than on this one; see MatchContext's doc comment for
 * the shared per-event state they take.
 *
 * This function OWNS the one transient-error catch boundary for this event. None of the helpers
 * above ever catch anything themselves; every repo call's thrown error propagates up to the one
 * catch below. The pre-match steps before the try are outside it; processOneEventOrDlq routes
 * anything they throw to the DLQ.
 */
async function processOneEvent(
  deps: SyncTrusteeCaseAppointmentsDeps,
  event: TrusteeAppointmentSyncEvent,
  scenarioDistribution: ScenarioDistribution,
): Promise<EventOutcome> {
  const { context } = deps;

  const preMatchOutcome = resolvePreMatchShortCircuit(deps, event, scenarioDistribution);
  if (preMatchOutcome) return preMatchOutcome;

  parseAndAttachCityStateZip(event);

  const variant = buildVariant(event.sourceTrustee);
  const fingerprint = computeFingerprint(variant);

  const audit: MatchAuditEntry = {
    caseId: event.caseId,
    sourceTrusteeName: event.sourceTrustee.fullName,
    matchOutcome: 'error',
    matchedTrusteeId: null,
    appointmentStatus: null,
  };

  try {
    const professionalIdTrusteeId = await matchTrusteeByProfessionalId(
      deps,
      event.acmsProfessionalId,
    );
    const variationTrusteeId = await matchTrusteeByVariation(deps, fingerprint, variant);
    if (variationTrusteeId) {
      scenarioDistribution.fingerprintHitCount++;
    } else {
      scenarioDistribution.fingerprintMissCount++;
    }
    const knownTrusteeId = professionalIdTrusteeId || variationTrusteeId;

    const caseResolution = await resolveCaseInCams(deps, event);
    if (caseResolution.outcome === 'terminal') return caseResolution.result;
    const { inCams } = caseResolution;

    const bogusTrusteeOutcome = await handleBogusTrusteeCloseOnly(
      deps,
      event,
      scenarioDistribution,
      inCams,
    );
    if (bogusTrusteeOutcome) return bogusTrusteeOutcome;

    const ctx: MatchContext = {
      deps,
      event,
      fingerprint,
      variant,
      documentType: inCams ? 'CASE_APPOINTMENT' : PARKED,
      audit,
      scenarioDistribution,
    };
    if (await handleVerificationBucketHit(ctx, knownTrusteeId)) {
      return { kind: 'none' };
    }

    let trusteeId: string;
    let matchedBy: string;
    if (professionalIdTrusteeId) {
      // A verified ACMS professional-id link involved no pipeline run and no fingerprint bucket
      // at all — checks.matchedBy names the link itself (identification step 1).
      trusteeId = professionalIdTrusteeId;
      matchedBy = 'professional-id';
    } else if (variationTrusteeId) {
      // A fingerprint-bucket hit involved no pipeline run at all — checks.matchedBy names the
      // bucket, not a RESOLVE stage.
      trusteeId = variationTrusteeId;
      matchedBy = 'variation';
    } else {
      const resolution = await resolveTrusteeViaPipeline(ctx);
      if (resolution.outcome === 'handled') return { kind: 'none' };
      trusteeId = resolution.trusteeId;
      matchedBy = resolution.matchedBy;
    }

    // A trusteeId already known from step 1 or 2 must not seed a new TrusteeVariation.
    const matchOutcome = await applyResolvedMatch(ctx, trusteeId, matchedBy, knownTrusteeId);
    return { kind: 'success', dlqFailure: matchOutcome.dlqFailure };
  } catch (originalError) {
    const camsError = getCamsError(
      originalError,
      MODULE_NAME,
      `Failed to process trustee appointment for case ${event.caseId}.`,
    );

    // Transient infrastructure error (Cosmos RU throttling, a read/write timeout) — not a
    // genuine match outcome. Report 'retryable' instead of 'dlq': this event was never actually
    // resolved (matched, mismatched, or ambiguous), so sending it to the DLQ on the first
    // occurrence would permanently drop a case appointment that a retry could sync successfully,
    // and the next scheduled run does not recover it since the date cursor has already advanced
    // past this event. This is the ONLY transient-error check for this event: every repo call in
    // this pipeline — the fingerprint lookup, case sync, and the trustee-match pipeline itself
    // (whose own non-transient errors are rethrown by resolveTrusteeViaPipeline, landing here too)
    // — runs inside the try block above at the same nesting depth, so any transient error from any
    // of them surfaces here, in this one enclosing catch. A catch nested deeper would need its own
    // transient check, which is why none exists.
    if (isTransientInfraError(originalError)) {
      context.logger.warn(
        MODULE_NAME,
        `Transient error processing case ${event.caseId} — queuing for retry: ${camsError.message}`,
      );
      scenarioDistribution.retryableCount++;
      audit.matchOutcome = 'retryable-error';
      return { kind: 'retryable' };
    }

    // Unexpected/unclassified error — route to DLQ. Known business outcomes (no-match, ambiguous,
    // an administrative-placeholder skip) are dispatched directly from
    // resolveTrusteeViaPipeline's returned IdentityResolution rather than reaching this catch via
    // a thrown+caught error — so anything still reaching here is, by construction, a genuinely
    // unclassified error (or a non-transient pipeline processing failure).
    context.logger.warn(MODULE_NAME, `${camsError}`);
    return { kind: 'dlq', message: { ...event, error: camsError } };
  } finally {
    context.logger.info(MODULE_NAME, 'TRUSTEE_MATCH_AUDIT', audit);
  }
}

/**
 * Runs processOneEvent with a last-resort per-event boundary. processOneEvent's own catch covers
 * matching and writes but not its pre-match steps (skip-reason checks, variant/fingerprint), and
 * an error escaping here would fail the whole page: handlePage rethrows anything that is not a
 * rate-limit or timeout, so every event in it is retried and then sent to the native poison
 * queue. Routing the one event to the DLQ keeps the rest of the page.
 */
async function processOneEventOrDlq(
  deps: SyncTrusteeCaseAppointmentsDeps,
  event: TrusteeAppointmentSyncEvent,
  scenarioDistribution: ScenarioDistribution,
): Promise<EventOutcome> {
  try {
    return await processOneEvent(deps, event, scenarioDistribution);
  } catch (originalError) {
    const camsError = getCamsError(
      originalError,
      MODULE_NAME,
      `Failed to process trustee appointment for case ${event.caseId}.`,
    );
    deps.context.logger.warn(MODULE_NAME, `${camsError}`);
    return { kind: 'dlq', message: { ...event, error: camsError } };
  }
}

/**
 * Process trustee appointment events by:
 * 1. Resolving each DXTR trustee to a CAMS trustee via the trustee-match pipeline (or a
 *    fingerprint/TRUSTEE_VARIATION bucket hit, bypassing the pipeline entirely)
 * 2. Always writing the case appointment once a trusteeId is resolved, recording what was
 *    checked (checks.matchedTrusteeAppointment, checks.matchedBy) rather than gating the write
 *    on appointment coverage
 * 3. Creating a pending identity task (source 'DXTR', with the pipeline's serialized findings)
 *    only when the pipeline could not resolve a trusteeId at all
 *
 * A thin loop over processOneEvent above, which owns the entire per-event pipeline —
 * fingerprint/case-sync/verification-bucket checks, identity resolution, match-outcome
 * application, and the one transient-error catch boundary. This function only aggregates each
 * event's EventOutcome into the four result buckets below; scenarioDistribution is updated by
 * reference inside processOneEvent and its callees, so nothing here re-derives it.
 *
 * Ground truth for the outcome taxonomy this pipeline produces (see
 * test/integration/trustee-match-scenarios for the integration harness that exercises each of
 * these against a real DXTR/Cosmos round trip — that harness's header comment cross-references
 * this list rather than restating the rules):
 *
 * Identity resolution (resolveTrusteeViaPipeline), once there is no fingerprint/variation hit:
 * - The trustee-match pipeline resolves a single trusteeId (state.match set, by any RESOLVE
 *   stage): resolved, matchedBy = the stage's name.
 * - The pipeline's own skipAdministrativePlaceholder stage fires (state.skip): no-op,
 *   pipelineSkippedCount — see that function's doc comment for why this is a new edge case.
 * - The pipeline does not resolve a trusteeId (state.match null): deriveDisposition, the rule the
 *   ACMS professional-id sync shares, decides the identity task's mismatchReason — 2 or more
 *   candidates passing doesNameMatch with genuine evidence is 'ambiguous', anything else is
 *   'no match'. findings is the pipeline's serialized state, unchanged.
 * - A non-transient pipeline processing failure (state.error): rethrown, landing in
 *   processOneEvent's one catch exactly like any other unclassified error (retry if transient,
 *   otherwise DLQ).
 *
 * Match-outcome application (applyResolvedMatch), once a trusteeId is known (from either the
 * pipeline or a fingerprint/variation-bucket hit): always auto-links, with no appointment-coverage
 * gate and no human-review identity task for an uncovered or inactive-only match (decision 1a,
 * 2026-10-27). checks.matchedTrusteeAppointment records isAppointmentMatch's result (a SINGLE
 * active appointment covering court+division+chapter together), not as a gate on whether to
 * write; an uncovered attached write then opens or joins a trustee appointment task.
 *
 * Case not in CAMS yet (no SYNCED_CASE document): identification runs as usual and the write
 * parks the row as CASE_APPOINTMENT_UNATTACHED (parkedCount) until its case loads.
 *
 * Pre-matching short-circuits (processOneEvent / resolveCaseInCams):
 * - The case was moved to a different caseId (movedToCaseId set): skipped entirely, no match
 *   attempted.
 * - The case's chapter is 9 or 15, which can never have a CAMS trustee appointment (see
 *   isUnappointableChapter): unappointable-chapter, skipped before matching
 *   (unappointableChapterSkippedCount) rather than creating a permanently-unapprovable
 *   verification task.
 * - sourceTrustee has no usable demographics at all (blank name and no other legacy/contact
 *   fields), OR profCode is a sentinel value AND the record's name/contact don't establish a
 *   real identity (see resolveSkipReason/isSentinelWithNoIdentity): empty-demographics or
 *   sentinel-bogus-name, skipped before matching (emptyDemographicsSkippedCount /
 *   sentinelBogusNameSkippedCount).
 * - A fingerprint/TRUSTEE_VARIATION hit already resolved this exact DXTR record to a trusteeId on
 *   a prior pass: short-circuits straight to that trusteeId, bypassing the trustee-match pipeline.
 * - A prior pass already wrote a pending or approved verification doc for this event
 *   (handleVerificationBucketHit): re-verification — an approved verification is never
 *   overwritten by a later pass; a pending one is refreshed.
 */
async function processAppointments(
  deps: SyncTrusteeCaseAppointmentsDeps,
  events: TrusteeAppointmentSyncEvent[],
): Promise<ProcessAppointmentsResult> {
  const dlqMessages: (TrusteeAppointmentSyncError | TrusteeAppointmentSyncEvent)[] = [];
  const retryableEvents: TrusteeAppointmentSyncEvent[] = [];
  let successCount = 0;
  const scenarioDistribution: ScenarioDistribution = {
    autoMatchCount: 0,
    autoMatchUncoveredCount: 0,
    noMatchCount: 0,
    multipleMatchCount: 0,
    reVerificationCount: 0,
    verificationBucketHitCount: 0,
    fingerprintHitCount: 0,
    fingerprintMissCount: 0,
    retryableCount: 0,
    pipelineSkippedCount: 0,
    unappointableChapterSkippedCount: 0,
    emptyDemographicsSkippedCount: 0,
    sentinelBogusNameSkippedCount: 0,
    unattributableBogusNameSkippedCount: 0,
    parkedCount: 0,
  };

  for (const event of events) {
    const outcome = await processOneEventOrDlq(deps, event, scenarioDistribution);
    switch (outcome.kind) {
      case 'success':
        successCount++;
        if (outcome.dlqFailure) {
          dlqMessages.push(outcome.dlqFailure);
        }
        break;
      case 'retryable':
        retryableEvents.push(event);
        break;
      case 'dlq':
        dlqMessages.push(outcome.message);
        break;
      case 'none':
        break;
      default: {
        const _exhaustive: never = outcome;
        throw new Error(`Unhandled EventOutcome kind: ${JSON.stringify(_exhaustive)}`);
      }
    }
  }

  return {
    successCount,
    dlqMessages,
    scenarioDistribution,
    retryableEvents,
  };
}

type DeleteAppointmentsOptions = {
  /** Regions whose appointments are deleted; every region when absent. */
  regions?: string[];
  /** Only appointments assigned on or after this ISO date. */
  from?: string;
  /** Only appointments assigned on or before this ISO date. */
  to?: string;
};

/** Division codes (a caseId's leading code) of the given regions, from CAMS office data. */
async function divisionCodesForRegions(
  deps: SyncTrusteeCaseAppointmentsDeps,
  regions: string[],
): Promise<string[]> {
  const offices = await deps.officesGateway.getOffices(deps.context);
  const codes = offices
    .filter((office) => regions.includes(toRegionId(office.regionId)))
    .flatMap((office) => office.groups.flatMap((group) => group.divisions))
    .map((division) => division.divisionCode);
  return [...new Set(codes)];
}

/**
 * Rewinds each affected region's bookmark to the day before `from` (or clears it with no `from`)
 * so the next run re-reads the source from there and replaces what was deleted. A bookmark that
 * is already earlier is left alone.
 */
async function rewindRegionBookmarks(
  deps: SyncTrusteeCaseAppointmentsDeps,
  options: DeleteAppointmentsOptions,
): Promise<void> {
  let state: TrusteeAppointmentRegionSyncState;
  try {
    state = await deps.regionStateRepo.read('TRUSTEE_APPOINTMENT_REGION_SYNC_STATE');
  } catch (error) {
    if (isNotFoundError(error)) return;
    throw error;
  }
  const rewindTo = options.from ? DateHelper.subtractDays(options.from, 1) : null;
  for (const regionId of options.regions ?? Object.keys(state.region)) {
    const bookmark = state.region[regionId]?.lastSyncDate;
    if (bookmark && (rewindTo === null || bookmark > rewindTo)) {
      await deps.regionStateRepo.setField(
        'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE',
        regionBookmarkPath(regionId),
        rewindTo,
      );
    }
  }
}

/**
 * Deletes the appointments an operator names -- by region and by assignedOn date range, both
 * optional -- regardless of how each row was first loaded, and rewinds the regions' bookmarks so
 * the sync replaces them. Bookmarks are rewound first: if the delete then fails, the next run
 * re-reads and rewrites the rows, which is harmless.
 */
async function deleteAppointments(
  deps: SyncTrusteeCaseAppointmentsDeps,
  options: DeleteAppointmentsOptions,
): Promise<{ data: { deleted: number }; error?: Error }> {
  const { context } = deps;
  try {
    await rewindRegionBookmarks(deps, options);
    const deleted = await deps.caseAppointmentsRepo.deleteCaseAppointments({
      ...(options.regions
        ? { divisionCodes: await divisionCodesForRegions(deps, options.regions) }
        : {}),
      ...(options.from ? { from: options.from } : {}),
      ...(options.to ? { to: options.to } : {}),
    });
    context.logger.info(
      MODULE_NAME,
      `deleteAppointments: removed ${deleted} case appointment records (regions ${options.regions?.join(',') ?? 'all'}, assigned ${options.from ?? 'any'} to ${options.to ?? 'any'}) and rewound region bookmarks.`,
    );
    return { data: { deleted } };
  } catch (originalError) {
    const error = getCamsError(originalError, MODULE_NAME, 'Failed to delete case appointments.');
    context.logger.camsError(error);
    return { data: { deleted: 0 }, error };
  }
}

const SyncTrusteeCaseAppointments = {
  createDeps,
  processAppointments,
  deleteAppointments,
};

export default SyncTrusteeCaseAppointments;

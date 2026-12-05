import { ApplicationContext } from '../../adapters/types/basic';
import { getCamsError } from '../../common-errors/error-utilities';
import { NotFoundError } from '../../common-errors/not-found-error';
import factory from '../../factory';
import { getCamsUserReference } from '@common/cams/session';
import { CamsUserReference } from '@common/cams/users';
import {
  AppointmentTaskPreviewGroup,
  EnrichedTrusteeMatchVerification,
  TrusteeMatchVerification,
  TrusteeMatchVerificationListItem,
  TrusteeMatchVerificationSearchResult,
} from '@common/cams/trustee-match-verification';
import { TrusteeVerificationRemapMessage } from '@common/cams/dataflow-events';
import { OrderStatus } from '@common/cams/orders';
import { rankCandidates } from '@common/cams/trustee-match-pipeline';
import {
  createCandidate,
  projectTrustee,
  serializeCandidate,
} from '../dataflows/trustee-match-pipeline';
import { scoreCandidate } from '../dataflows/trustee-match-pipeline-stages';
import { CourtsUseCase } from '../courts/courts';
import { getCaseIdParts } from '@common/cams/cases';
import { CourtDivisionDetails } from '@common/cams/courts';
import { createAuditRecord } from '@common/cams/auditable';
import { Creatable } from '@common/cams/creatable';
import { TRUSTEE_VARIATION_DOCUMENT_TYPE, TrusteeVariation } from '@common/cams/trustee-variation';
import {
  CaseAppointment,
  IDENTITY_TASK_MATCHED_BY,
  isAppointmentMatch,
  TrusteeAppointment,
} from '@common/cams/trustee-appointments';
import { deriveNameMatchCount } from '../dataflows/trustee-professional-ids.types';
import { SurrogateAppointment } from '../gateways.types';
import {
  AppointmentTaskWrite,
  isAppointmentTaskCandidate,
  openOrJoinAppointmentTask,
  resolveTaskCourtNames,
} from '../trustee-appointment-verification/trustee-appointment-verification.use-case';

const MODULE_NAME = 'TRUSTEE-MATCH-VERIFICATION-USE-CASE';
const VALID_STATUSES: OrderStatus[] = ['pending', 'approved'];

// Defensive sanity cap only — the fingerprint-keyed model expects a handful of cases per
// variant (see this slice's ~2.2% fragmentation figure), not the hundreds a case-keyed model
// used to produce. This is not real pagination; exceeding it just logs a warning.
const AFFECTED_CASE_COUNT_SANITY_CAP = 50;

type VerificationListParams = {
  statusParam?: string;
};

function pendingVerificationNotFound(id: string): NotFoundError {
  return new NotFoundError(MODULE_NAME, {
    message: `Pending verification ${id} not found.`,
  });
}

export class TrusteeMatchVerificationUseCase {
  async getVerifications(
    context: ApplicationContext,
    params: VerificationListParams,
  ): Promise<TrusteeMatchVerificationListItem[]> {
    try {
      const parsedStatuses = (params.statusParam ?? '')
        .split(',')
        .map((s) => s.trim() as OrderStatus)
        .filter((s) => VALID_STATUSES.includes(s));

      // A statusParam was given but none of it survived validation (e.g. the shared
      // Data Verification "Rejected" filter, which trustee-match no longer supports) —
      // that's a request for statuses that can't exist here, not "no filter given". Return
      // no results rather than falling through to the no-filter default below, which would
      // otherwise silently substitute pending verifications for the (always-empty) requested set.
      if (params.statusParam && parsedStatuses.length === 0) {
        return [];
      }

      const status: OrderStatus[] = parsedStatuses.length > 0 ? parsedStatuses : ['pending'];

      const repo = factory.getTrusteeMatchVerificationRepository(context);
      const results = await repo.search({ status });

      const courts = await new CourtsUseCase().getCourts(context);
      const resultsWithoutSnapshot = results.filter(
        (verification) => !verification.affectedCaseIds,
      );
      const affectedCaseIdsByFingerprint = await this.getAffectedCaseIdsByFingerprint(
        context,
        resultsWithoutSnapshot.map((v) => v.fingerprint),
      );
      return results.map((verification) => {
        const affectedCaseIds =
          verification.affectedCaseIds ??
          affectedCaseIdsByFingerprint.get(verification.fingerprint) ??
          [];
        return {
          ...verification,
          courtName: this.resolveCourtName(verification, courts) ?? verification.courtName,
          affectedCaseIds,
          affectedCaseCount: affectedCaseIds.length,
        };
      });
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    }
  }

  /**
   * Case membership for a fingerprint is derived, never stored: it is answered by querying
   * trustee-case-appointments for the surrogate rows written while a mismatch is pending (see
   * trustee-match.helpers.ts/sync-trustee-case-appointments.ts).
   *
   * Batched across every fingerprint in one query (getSurrogatesByFingerprints) rather than one
   * query per fingerprint — the list endpoint calls this once for its whole page instead of once
   * per row, avoiding an N+1 query pattern on an endpoint reviewers hit repeatedly to work
   * through the backlog.
   */
  private async getAffectedCaseIdsByFingerprint(
    context: ApplicationContext,
    fingerprints: string[],
  ): Promise<Map<string, string[]>> {
    if (fingerprints.length === 0) return new Map();

    const appointmentsRepo = factory.getTrusteeCaseAppointmentsRepository(context);
    const uniqueFingerprints = [...new Set(fingerprints)];
    const surrogates = await appointmentsRepo.getSurrogatesByFingerprints(uniqueFingerprints);
    return this.groupAffectedCaseIdsByFingerprint(context, surrogates);
  }

  private groupAffectedCaseIdsByFingerprint(
    context: ApplicationContext,
    surrogates: CaseAppointment[],
  ): Map<string, string[]> {
    const affectedCaseIdsByFingerprint = new Map<string, string[]>();
    for (const surrogate of surrogates) {
      // A case can hold several placeholders for one fingerprint (one per court appointment), but
      // it is one affected case.
      const caseIds = affectedCaseIdsByFingerprint.get(surrogate.trusteeId) ?? [];
      if (!caseIds.includes(surrogate.caseId)) {
        caseIds.push(surrogate.caseId);
      }
      affectedCaseIdsByFingerprint.set(surrogate.trusteeId, caseIds);
    }

    for (const [fingerprint, caseIds] of affectedCaseIdsByFingerprint) {
      if (caseIds.length > AFFECTED_CASE_COUNT_SANITY_CAP) {
        context.logger.warn(
          MODULE_NAME,
          `Fingerprint ${fingerprint} affects ${caseIds.length} cases, exceeding the sanity cap of ${AFFECTED_CASE_COUNT_SANITY_CAP}.`,
        );
      }
    }

    return affectedCaseIdsByFingerprint;
  }

  /**
   * The case-appointment write approval would make for a placeholder row, with coverage judged
   * against the resolved trustee's appointments. Approval and the approval preview both build it
   * here, so isAppointmentTaskCandidate decides the same rows in both places.
   */
  private toAppointmentTaskWrite(
    row: SurrogateAppointment,
    resolvedTrusteeId: string,
    trusteeAppointments: TrusteeAppointment[],
  ): AppointmentTaskWrite {
    const { caseId, courtId, courtDivisionCode, chapter, unassignedOn } = row;
    return {
      caseId,
      trusteeId: resolvedTrusteeId,
      courtId,
      courtDivisionCode,
      chapter,
      unassignedOn,
      documentType:
        row.documentType === 'CASE_APPOINTMENT_UNATTACHED'
          ? 'CASE_APPOINTMENT_UNATTACHED'
          : 'CASE_APPOINTMENT',
      checks: {
        matchedCase: true,
        matchedTrustee: true,
        matchedTrusteeAppointment:
          !!courtId &&
          !!courtDivisionCode &&
          !!chapter &&
          isAppointmentMatch(trusteeAppointments, courtId, courtDivisionCode, chapter),
        matchedBy: IDENTITY_TASK_MATCHED_BY,
      },
    };
  }

  /**
   * Opens or joins a trustee appointment task (CAMS-956) for each placeholder row the resolved
   * trustee's appointments do not cover. Coverage is judged from the court fields stored on each
   * row at write time (epic decision 14) -- never a DXTR lookup, which fails for a case not yet in
   * CAMS. openOrJoinAppointmentTask skips parked rows, closed rows (unassignedOn set), covered rows
   * and rows missing a court field.
   * A case with several placeholder rows may be joined more than once; the task upsert makes the
   * repeat a no-op.
   *
   * Runs after the approval is recorded, so a failed approval leaves no task. A failed task write
   * is logged rather than failing the approval: the remap enqueued for this approval writes each
   * real appointment and opens or joins the same task again.
   */
  private async openAppointmentTasks(
    context: ApplicationContext,
    surrogates: SurrogateAppointment[],
    resolvedTrusteeId: string,
    trusteeAppointments: TrusteeAppointment[],
    userRef: CamsUserReference,
  ): Promise<void> {
    for (const row of surrogates) {
      const { caseId } = row;
      try {
        await openOrJoinAppointmentTask(
          context,
          this.toAppointmentTaskWrite(row, resolvedTrusteeId, trusteeAppointments),
          trusteeAppointments,
          userRef,
        );
      } catch (originalError) {
        context.logger.error(
          MODULE_NAME,
          `Failed to open or join the trustee appointment task for case ${caseId} and trustee ${resolvedTrusteeId} after approving the identity task; the remap retries it.`,
          originalError,
        );
      }
    }
  }

  private resolveCourtName(
    verification: TrusteeMatchVerificationSearchResult,
    courts: CourtDivisionDetails[],
  ): string | undefined {
    const findByCourtIdOnly = () => courts.find((c) => c.courtId === verification.courtId);

    let court: CourtDivisionDetails | undefined;
    if (verification.caseId) {
      try {
        const { divisionCode } = getCaseIdParts(verification.caseId);
        court = courts.find(
          (c) => c.courtDivisionCode === divisionCode || c.courtId === verification.courtId,
        );
      } catch {
        court = findByCourtIdOnly();
      }
    } else {
      court = findByCourtIdOnly();
    }

    if (!court) return undefined;
    return court.courtDivisionName
      ? `${court.courtName} - ${court.courtDivisionName}`
      : court.courtName;
  }

  /**
   * Links acmsProfessionalId to resolvedTrusteeId with linkMethod 'manual', then heals the other
   * ACMS ids whose source record is identical (same fingerprint and variant). camsTrusteeId is the
   * shard key and part of the unique index, so moving a link is always upsert-new + delete-old:
   * - A link on a different trustee is deleted first; a failure there fails the approval, since
   *   writing the new link anyway would leave the ACMS id linked to two trustees.
   * - This ACMS id's fingerprint-keyed unresolved record is deleted after the new link is written,
   *   best effort: a leftover record is inert, and the upsert-first order never loses the link.
   * - Every other ACMS id with an unresolved record under this fingerprint and variant is linked
   *   to the same trustee (see linkSharedFingerprintProfessionalIds). A write failure there fails
   *   the approval; it stays pending and a retry repeats the idempotent upserts.
   */
  private async linkAcmsProfessionalId(
    context: ApplicationContext,
    verification: TrusteeMatchVerification,
    acmsProfessionalId: string,
    resolvedTrusteeId: string,
    userRef: CamsUserReference,
  ): Promise<void> {
    const professionalIdsRepo = factory.getTrusteeProfessionalIdsRepository(context);

    const existingLinks = await professionalIdsRepo.findByAcmsProfessionalId(acmsProfessionalId);
    for (const link of existingLinks) {
      if (link.camsTrusteeId !== resolvedTrusteeId) {
        await professionalIdsRepo.deleteLink(link.camsTrusteeId, acmsProfessionalId);
      }
    }

    await professionalIdsRepo.upsertProfessionalId(
      {
        documentType: 'TRUSTEE_PROFESSIONAL_ID',
        camsTrusteeId: resolvedTrusteeId,
        acmsProfessionalId,
        disposition: 'linked',
        linkMethod: 'manual',
        nameMatchCount: deriveNameMatchCount(verification.findings),
        evidence: {
          ...verification.findings,
          match: { trusteeId: resolvedTrusteeId, score: {}, resolvedBy: 'manualApproval' },
          variant: verification.variant,
        },
      },
      userRef,
    );

    await this.deleteUnresolvedProfessionalId(
      context,
      verification.fingerprint,
      acmsProfessionalId,
      resolvedTrusteeId,
    );

    await this.linkSharedFingerprintProfessionalIds(
      context,
      verification,
      acmsProfessionalId,
      resolvedTrusteeId,
      userRef,
    );
  }

  /**
   * Links every other ACMS id that has a no-match or ambiguous record under the task's fingerprint
   * with an identical stored variant, as 'manual' like the approved id. Their source records are
   * identical, so the verifier's choice applies to them, and the sync's bookmark would never
   * revisit them. An ACMS id that already has a link keeps it: only unresolved ids are healed.
   */
  private async linkSharedFingerprintProfessionalIds(
    context: ApplicationContext,
    verification: TrusteeMatchVerification,
    approvedAcmsProfessionalId: string,
    resolvedTrusteeId: string,
    userRef: CamsUserReference,
  ): Promise<void> {
    const professionalIdsRepo = factory.getTrusteeProfessionalIdsRepository(context);

    const unresolved = await professionalIdsRepo.findUnresolvedByFingerprint(
      verification.fingerprint,
    );
    for (const record of unresolved) {
      if (record.acmsProfessionalId === approvedAcmsProfessionalId) continue;
      if (record.evidence.variant !== verification.variant) continue;

      const existingLinks = await professionalIdsRepo.findByAcmsProfessionalId(
        record.acmsProfessionalId,
      );
      if (existingLinks.length > 0) continue;

      await professionalIdsRepo.upsertProfessionalId(
        {
          documentType: 'TRUSTEE_PROFESSIONAL_ID',
          camsTrusteeId: resolvedTrusteeId,
          acmsProfessionalId: record.acmsProfessionalId,
          disposition: 'linked',
          linkMethod: 'manual',
          nameMatchCount: deriveNameMatchCount(record.evidence),
          evidence: {
            ...record.evidence,
            match: { trusteeId: resolvedTrusteeId, score: {}, resolvedBy: 'manualApproval' },
          },
        },
        userRef,
      );

      await this.deleteUnresolvedProfessionalId(
        context,
        verification.fingerprint,
        record.acmsProfessionalId,
        resolvedTrusteeId,
      );
    }
  }

  /** Best effort: a leftover fingerprint-keyed record is inert once the ACMS id is linked. */
  private async deleteUnresolvedProfessionalId(
    context: ApplicationContext,
    fingerprint: string,
    acmsProfessionalId: string,
    resolvedTrusteeId: string,
  ): Promise<void> {
    const professionalIdsRepo = factory.getTrusteeProfessionalIdsRepository(context);
    try {
      await professionalIdsRepo.deleteLink(fingerprint, acmsProfessionalId);
    } catch (originalError) {
      context.logger.warn(
        MODULE_NAME,
        `Failed to delete the fingerprint-keyed professional-id record for fingerprint ${fingerprint} and ACMS ID ${acmsProfessionalId} after manually linking it to trustee ${resolvedTrusteeId}.`,
        originalError,
      );
    }
  }

  async approveVerification(
    context: ApplicationContext,
    id: string,
    resolvedTrusteeId: string,
    resolvedTrusteeName?: string,
  ): Promise<void> {
    const trace = context.observability.startTrace(context.invocationId);
    try {
      const repo = factory.getTrusteeMatchVerificationRepository(context);

      // 1. Find the pending verification
      const verification = await repo.findById(id);
      if (verification.status !== 'pending') {
        throw pendingVerificationNotFound(id);
      }

      const resolutionMs = verification.createdOn
        ? Date.now() - new Date(verification.createdOn).getTime()
        : 0;
      // Telemetry reads the candidates in the same pipeline rank order the verifier saw them in:
      // the top-ranked candidate is the preselected one, and rank is 1-based.
      const rankedTrusteeIds = rankCandidates(verification.findings.candidates).map(
        (candidate) => candidate.camsRaw.trusteeId,
      );
      const wasPreselectedConfirmed = rankedTrusteeIds[0] === resolvedTrusteeId;
      const resolutionPath = wasPreselectedConfirmed ? 'accepted' : 'manual-search';
      const candidateIdx = rankedTrusteeIds.indexOf(resolvedTrusteeId);
      const selectedCandidateRank = candidateIdx >= 0 ? candidateIdx + 1 : undefined;

      const now = new Date().toISOString();
      const userRef = getCamsUserReference(context.session.user);

      // 2. Snapshot affected case IDs while surrogates are still live — the remap job
      // enqueued later deletes them, and this is the only remaining chance to read them.
      const surrogates = await factory
        .getTrusteeCaseAppointmentsRepository(context)
        .getSurrogatesByFingerprints([verification.fingerprint]);
      const affectedCaseIds =
        this.groupAffectedCaseIdsByFingerprint(context, surrogates).get(verification.fingerprint) ??
        [];

      // 3. Fetch the resolved trustee's appointments for the coverage check in step 5b. An
      // uncovered case never blocks the approval (CAMS-956, replacing CAMS-905's rejection); it
      // opens or joins a trustee appointment task instead. A single fingerprint can affect
      // several cases across divisions, so every placeholder row is checked, not just
      // verification.caseId.
      const trusteeAppointments =
        affectedCaseIds.length > 0
          ? await factory
              .getTrusteeAppointmentsRepository(context)
              .getTrusteeAppointments(resolvedTrusteeId)
          : [];

      // 4. Record the resolved fingerprint/variant mapping so future auto-matching
      // short-circuits on it — mirrors autoLinkTrustee's TRUSTEE_VARIATION write on the
      // sync path. Bucket+verify: fetch the fingerprint's bucket, compare variant exactly.
      const variationRepo = factory.getTrusteeVariationRepository(context);
      const variationBucket = await variationRepo.findByFingerprint(verification.fingerprint);
      const existingVariation = variationBucket.find((v) => v.variant === verification.variant);
      if (!existingVariation) {
        await variationRepo.createVariation(
          createAuditRecord<Creatable<TrusteeVariation>>(
            {
              documentType: TRUSTEE_VARIATION_DOCUMENT_TYPE,
              fingerprint: verification.fingerprint,
              variant: verification.variant,
              trusteeId: resolvedTrusteeId,
            },
            userRef,
          ),
        );
      }

      // 4b. When the task carries an ACMS professional id, record the verifier's link so future
      // ACMS syncs recognize it.
      if (verification.acmsProfessionalId) {
        await this.linkAcmsProfessionalId(
          context,
          verification,
          verification.acmsProfessionalId,
          resolvedTrusteeId,
          userRef,
        );
      }

      // 5. Persist the approval and its affectedCaseIds snapshot BEFORE enqueueing the
      // remap. The snapshot is the durable record we most need to protect: if this write
      // throws, the verification stays 'pending' and retryable, and no remap message has
      // gone out yet, so nothing downstream has acted on stale data.
      // The write is a compare-and-set from 'pending': if a concurrent approval already won, no
      // document matches, the remap below is never enqueued, and this approval is rejected.
      const approvedNow = await repo.updateIfPending(id, {
        status: 'approved',
        resolvedTrusteeId,
        resolvedTrusteeName,
        affectedCaseIds,
        remap: { status: 'pending' },
        updatedBy: userRef,
        updatedOn: now,
      });
      if (!approvedNow) {
        throw pendingVerificationNotFound(id);
      }

      // 5b. Open or join an appointment task for each uncovered case, now that the approval is
      // recorded, so the task is visible as soon as approval returns.
      await this.openAppointmentTasks(
        context,
        surrogates,
        resolvedTrusteeId,
        trusteeAppointments,
        userRef,
      );

      // 6. Enqueue the async batch remap now that the approval is durably recorded. Every
      // surrogate CaseAppointment sharing this fingerprint (not just verification.caseId)
      // gets remapped to resolvedTrusteeId by the queue-triggered trustee-verification-remap
      // handler. handleRemap is idempotent, so a redelivered or duplicate message just finds
      // no surrogates left and no-ops. If this enqueue throws, the approval above already
      // succeeded and will not be retried through this endpoint (status is no longer
      // 'pending') — the error is rethrown as-is so it surfaces loudly rather than being
      // swallowed, since surrogates for this fingerprint will remain unmapped until the
      // remap is retriggered by other means.
      const apiToDataflows = factory.getApiToDataflowsGateway(context);
      const remapMessage: TrusteeVerificationRemapMessage = {
        fingerprint: verification.fingerprint,
        resolvedTrusteeId,
        resolvedTrusteeName,
        verificationId: id,
      };
      await apiToDataflows.queueTrusteeVerificationRemap(remapMessage);

      context.observability.completeTrace(
        trace,
        'TrusteeMatchVerificationResolved',
        {
          success: true,
          properties: {
            action: 'approve',
            ...(verification.caseId !== undefined ? { caseId: verification.caseId } : {}),
            mismatchReason: verification.mismatchReason,
            wasPreselectedConfirmed: String(wasPreselectedConfirmed),
            resolutionPath,
            ...(selectedCandidateRank !== undefined
              ? { selectedCandidateRank: String(selectedCandidateRank) }
              : {}),
          },
          measurements: {
            resolutionMs,
            candidateCount: rankedTrusteeIds.length,
          },
        },
        [{ name: 'TrusteeVerificationResolutionMs', value: resolutionMs }],
        context.logger,
      );
    } catch (originalError) {
      context.observability.completeTrace(
        trace,
        'TrusteeMatchVerificationResolved',
        {
          success: false,
          properties: { action: 'approve' },
          measurements: {},
        },
        undefined,
        context.logger,
      );
      throw getCamsError(originalError, MODULE_NAME);
    }
  }

  /**
   * The appointment tasks approving this verification for the given trustee would open or join
   * (CAMS-956), computed read-only. A row counts when isAppointmentTaskCandidate accepts the same
   * write approval would make for it, so parked, closed, covered and incomplete rows are left out
   * exactly as they are at approval. Cases are counted once per group.
   */
  private buildAppointmentTaskPreview(
    surrogates: SurrogateAppointment[],
    trusteeId: string,
    trusteeAppointments: TrusteeAppointment[],
    courts: CourtDivisionDetails[],
  ): AppointmentTaskPreviewGroup[] {
    const groups = new Map<
      string,
      { courtId: string; courtDivisionCode: string; chapter: string; caseIds: Set<string> }
    >();
    for (const row of surrogates) {
      const write = this.toAppointmentTaskWrite(row, trusteeId, trusteeAppointments);
      if (!isAppointmentTaskCandidate(write)) continue;

      const { caseId, courtId, courtDivisionCode, chapter } = write;
      const key = `${courtId}|${courtDivisionCode}|${chapter}`;
      const group = groups.get(key) ?? {
        courtId,
        courtDivisionCode,
        chapter,
        caseIds: new Set<string>(),
      };
      group.caseIds.add(caseId);
      groups.set(key, group);
    }

    return [...groups.values()].map(({ caseIds, ...tuple }) => ({
      ...tuple,
      ...resolveTaskCourtNames(
        { courtId: tuple.courtId, divisionCode: tuple.courtDivisionCode },
        courts,
      ),
      caseCount: caseIds.size,
    }));
  }

  async getEnrichedVerification(
    context: ApplicationContext,
    id: string,
    trusteeId?: string,
  ): Promise<EnrichedTrusteeMatchVerification> {
    try {
      const repo = factory.getTrusteeMatchVerificationRepository(context);
      const verification = await repo.findById(id);
      return await this.enrichVerification(context, verification, trusteeId);
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    }
  }

  /**
   * The enrichment getEnrichedVerification applies after its own read, split out so
   * scoreManualCandidate can enrich the verification it just wrote without a redundant
   * read-after-write (updateIfPending already hands back no document of its own to enrich from).
   *
   * @param context - The application context.
   * @param verification - The verification to enrich; already read or written by the caller.
   * @param trusteeId - The trustee to enrich around, when the caller already has one in hand.
   * @returns The verification enriched with its resolved name, affected cases, and preview.
   */
  private async enrichVerification(
    context: ApplicationContext,
    verification: TrusteeMatchVerification,
    trusteeId?: string,
  ): Promise<EnrichedTrusteeMatchVerification> {
    const trusteesRepo = factory.getTrusteesRepository(context);
    let affectedCaseIds: string[];
    let appointmentTaskPreview: AppointmentTaskPreviewGroup[] | undefined;
    if (verification.status === 'approved') {
      // Only approveVerification writes a snapshot, so read it for approved verifications.
      affectedCaseIds = verification.affectedCaseIds ?? [];
    } else {
      // Pending and (legacy, read-only) rejected verifications have no snapshot — rejection
      // never touched surrogates, and pending hasn't been resolved yet — so derive live in
      // both cases.
      // The surrogates, the trustee's appointments and the courts are independent reads; the
      // last two are only needed for the preview of a pending verification.
      const wantsPreview = !!trusteeId && verification.status === 'pending';
      const [surrogates, trusteeAppointments, courts] = await Promise.all([
        factory
          .getTrusteeCaseAppointmentsRepository(context)
          .getSurrogatesByFingerprints([verification.fingerprint]),
        wantsPreview
          ? factory.getTrusteeAppointmentsRepository(context).getTrusteeAppointments(trusteeId)
          : undefined,
        wantsPreview ? new CourtsUseCase().getCourts(context) : undefined,
      ]);
      affectedCaseIds =
        this.groupAffectedCaseIdsByFingerprint(context, surrogates).get(verification.fingerprint) ??
        [];
      if (wantsPreview && trusteeAppointments && courts) {
        appointmentTaskPreview = this.buildAppointmentTaskPreview(
          surrogates,
          trusteeId,
          trusteeAppointments,
          courts,
        );
      }
    }

    // Approval stores resolvedTrusteeName; read the trustee only when it is missing.
    let resolvedTrusteeName = verification.resolvedTrusteeName;
    if (
      verification.status === 'approved' &&
      verification.resolvedTrusteeId &&
      !resolvedTrusteeName
    ) {
      try {
        const resolved = await trusteesRepo.read(verification.resolvedTrusteeId);
        resolvedTrusteeName = resolved.name;
      } catch {
        // name unavailable — UI falls back to trustee ID
      }
    }

    return {
      ...verification,
      resolvedTrusteeName,
      affectedCaseIds,
      ...(appointmentTaskPreview ? { appointmentTaskPreview } : {}),
    };
  }

  /**
   * Scores a trustee a verifier picked by hand, rather than one the async pipeline already
   * ranked, using the same scorer the pipeline uses for a ranked candidate (scoreCandidate) -
   * never a frontend-only approximation. Pure preview, never persisted: Cancel couldn't undo a
   * save, so only approveVerification may change a verification's stored state, and only once
   * the verifier actually confirms.
   *
   * Skips shouldEvictFromDiscovery (the recall-time eviction addAndScoreCandidate applies to a
   * freshly-discovered candidate): the verifier's explicit choice is never silently dropped for
   * a coarse state/name mismatch the way an auto-discovered one can be.
   *
   * Scores against a clone of the stored sourceNormalized, never the stored object itself:
   * scoreCandidate's scorers cache derived values (parsed address, normalized name) on whatever
   * object they are given, and this preview is never written back, so cloning keeps that
   * computation from touching the stored document even transiently.
   *
   * @param context - The application context.
   * @param id - The trustee match verification's id.
   * @param trusteeId - The trustee the verifier picked by hand.
   * @returns The verification's enriched findings, including the newly scored pick - unpersisted.
   */
  async scoreManualCandidate(
    context: ApplicationContext,
    id: string,
    trusteeId: string,
  ): Promise<EnrichedTrusteeMatchVerification> {
    try {
      const repo = factory.getTrusteeMatchVerificationRepository(context);
      // The trustee read depends only on `trusteeId`, not on the verification - run both reads
      // concurrently rather than gating the (independent) trustee read behind the verification's
      // own read and status check, at the cost of a harmless extra trustee read on the rare path
      // where the verification turns out not to be pending.
      const [verification, trustee] = await Promise.all([
        repo.findById(id),
        factory.getTrusteesRepository(context).read(trusteeId),
      ]);
      if (verification.status !== 'pending') {
        throw pendingVerificationNotFound(id);
      }

      const camsRaw = projectTrustee(trustee);
      const scored = scoreCandidate(
        structuredClone(verification.findings.sourceNormalized),
        createCandidate(camsRaw, 'manual-search'),
      );
      const serializedCandidate = serializeCandidate(scored);

      const candidates = [
        ...verification.findings.candidates.filter((c) => c.camsRaw.trusteeId !== trusteeId),
        serializedCandidate,
      ];
      const findings = { ...verification.findings, candidates };

      return await this.enrichVerification(context, { ...verification, findings });
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    }
  }
}

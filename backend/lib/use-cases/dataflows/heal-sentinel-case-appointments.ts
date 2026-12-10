import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { isTooManyRequestsError } from '../../common-errors/too-many-requests-error';
import { isGatewayTimeoutError } from '../../common-errors/gateway-timeout';
import { CaseAppointment } from '@common/cams/trustee-appointments';
import {
  TrusteeCaseAppointmentsRepository,
  TrusteeProfessionalIdsRepository,
} from '../gateways.types';
import { TrusteeProfessionalIdSummary } from './trustee-professional-ids.types';

const MODULE_NAME = 'HEAL-SENTINEL-CASE-APPOINTMENTS-USE-CASE';

type HealPageResult = {
  documentsWritten: number;
  documentsFailed: number;
  pageSize: number;
  nextLastId: string | null;
};

// _id (cursor bookkeeping) and reason/acmsProfessionalId (sentinel-only markers written by
// migrate-case-appointments) are never valid on a real, resolved appointment and must not survive
// into the healed upsert payload.
type SentinelAppointment = CaseAppointment & {
  _id: string;
  reason?: string;
  acmsProfessionalId?: string;
};

class HealSentinelCaseAppointmentsUseCase {
  private readonly context: ApplicationContext;
  private readonly appointmentsRepo: TrusteeCaseAppointmentsRepository;
  private readonly professionalIdsRepo: TrusteeProfessionalIdsRepository;
  // Real links grouped by ACMS professional ID, loaded on the first non-empty page and reused for
  // the life of this instance, so a run reads the whole mapping once instead of once per sentinel.
  // A mapping that changes mid-run is picked up by the next run (heal is re-runnable).
  private linksByAcmsId: Map<string, TrusteeProfessionalIdSummary[]> | null = null;
  // Conflict lookups already made this run, so each ACMS ID is checked and logged once.
  private readonly conflictByAcmsId = new Map<string, boolean>();

  constructor(context: ApplicationContext) {
    this.context = context;
    this.appointmentsRepo = factory.getTrusteeCaseAppointmentsRepository(context);
    this.professionalIdsRepo = factory.getTrusteeProfessionalIdsRepository(context);
  }

  /**
   * Resolves a single sentinel appointment (trusteeId === SENTINEL_TRUSTEE_ID) to its real
   * trustee via trustee-professional-ids, upserts the resolved appointment, then deletes the
   * sentinel. Order is upsert -> delete: a failed upsert leaves the sentinel untouched and
   * self-healing on retry, whereas deleting first would risk losing the case's only appointment
   * record if the upsert then failed. upsert()'s natural key (caseId, trusteeId, assignedOn) is
   * always used rather than an in-place update — trusteeId is the trustee partition's shard key,
   * so healing a sentinel (whose trusteeId is the shared SENTINEL_TRUSTEE_ID) into its resolved
   * trusteeId is a genuinely new partition key and cannot be an in-place update.
   *
   * When an appointment with that natural key already exists (the sync wrote it), the sentinel is
   * deleted without writing: upsert() is a full replace, so writing would overwrite the sync's
   * checks, court fields and disposition with the sentinel's July migration data. The sentinel
   * no longer needs healing, so it still counts as healed.
   *
   * The upsert payload spreads the full sentinel rather than naming an allow-list of fields.
   * migrate-case-appointments populated unassignedOn/closedDate/reopenedDate straight off ACMS's
   * own historical record, uncorrelated with why a row became a sentinel in the first place (that
   * only depends on whether the professional ID resolved) — so a sentinel can genuinely represent
   * an already-closed or -reopened case. upsert() is a full replaceOne with no merge against the
   * existing document, so naming only some fields would silently discard whichever of those the
   * sentinel actually carried, and — since caseStatus is derived from closedDate inside upsert()
   * — would misreport a closed case as 'OPEN' after healing. Only the sentinel-only markers
   * (_id, reason, acmsProfessionalId) and the field actually being resolved (trusteeId) are
   * excluded/overridden; everything else survives unchanged.
   *
   * Returns false when no CAMS trustee mapping exists yet for this sentinel's acmsProfessionalId
   * — the sentinel is left in place for a future run once trustee-professional-ids improves.
   *
   * findAll only ever returns linked, non-conflicting dispositions (see isRealLink) - a
   * 'conflict'-disposition record for this ACMS ID is invisible to it, so matches.length !== 1
   * alone cannot distinguish "never linked" from "flagged as a data-integrity conflict." Both
   * currently leave the sentinel in place either way, but the conflict case is logged distinctly
   * (once per ACMS ID, via hasConflictByAcmsProfessionalId) so an operator scanning logs can tell
   * a genuinely stuck case (needs manual conflict resolution, will never self-heal) from an
   * ordinary not-yet-linked one (will self-heal once trustee-professional-ids catches up).
   */
  private async healSentinelAppointment(
    sentinel: SentinelAppointment,
  ): Promise<{ healed: boolean }> {
    if (!sentinel.acmsProfessionalId) {
      return { healed: false };
    }

    const matches = (await this.getLinksByAcmsId()).get(sentinel.acmsProfessionalId) ?? [];
    if (matches.length !== 1) {
      if (matches.length === 0) {
        await this.warnIfConflict(sentinel);
      }
      return { healed: false };
    }

    const trusteeId = matches[0].camsTrusteeId;
    if (!(await this.hasAppointmentWithNaturalKey(sentinel, trusteeId))) {
      const {
        _id: _mongoId,
        id: _id,
        reason: _reason,
        acmsProfessionalId: _acmsId,
        ...rest
      } = sentinel;
      await this.appointmentsRepo.upsert({ ...rest, trusteeId });
    }

    await this.appointmentsRepo.delete(sentinel);

    return { healed: true };
  }

  private async getLinksByAcmsId(): Promise<Map<string, TrusteeProfessionalIdSummary[]>> {
    if (!this.linksByAcmsId) {
      const links = new Map<string, TrusteeProfessionalIdSummary[]>();
      for (const link of await this.professionalIdsRepo.findAll()) {
        const existing = links.get(link.acmsProfessionalId);
        if (existing) {
          existing.push(link);
        } else {
          links.set(link.acmsProfessionalId, [link]);
        }
      }
      this.linksByAcmsId = links;
    }
    return this.linksByAcmsId;
  }

  private async warnIfConflict(sentinel: SentinelAppointment): Promise<void> {
    const acmsProfessionalId = sentinel.acmsProfessionalId!;
    if (this.conflictByAcmsId.has(acmsProfessionalId)) return;
    const hasConflict =
      await this.professionalIdsRepo.hasConflictByAcmsProfessionalId(acmsProfessionalId);
    this.conflictByAcmsId.set(acmsProfessionalId, hasConflict);
    if (hasConflict) {
      this.context.logger.warn(
        MODULE_NAME,
        `Sentinel appointments for ACMS professional ID ${acmsProfessionalId} (first seen on case ${sentinel.caseId}) are left in place: the ID is flagged as a data-integrity conflict and will not self-heal without manual resolution.`,
      );
    }
  }

  /**
   * Reads the case partition, which the dual-write writes first, so a sync-written row is seen
   * even if its trustee-partition copy failed to write. assignedOn is compared by calendar day,
   * the sync's own same-appointment rule (applyResolvedTrustee): sentinels carry a full timestamp,
   * the sync writes a plain date, and the two are the same court appointment.
   */
  private async hasAppointmentWithNaturalKey(
    sentinel: SentinelAppointment,
    trusteeId: string,
  ): Promise<boolean> {
    const appointments = await this.appointmentsRepo.getByCaseId(sentinel.caseId);
    return appointments.some(
      (a) =>
        a.trusteeId === trusteeId && a.assignedOn.slice(0, 10) === sentinel.assignedOn.slice(0, 10),
    );
  }

  /**
   * Heals up to pageSize sentinel appointments starting after lastId. Cursor-paged (unlike
   * TrusteeVerificationRemapUseCase.remapPage's no-cursor re-query): a sentinel that can't be
   * resolved this run (no mapping, ambiguous mapping, missing acmsProfessionalId, or a permanent
   * per-record failure) is left in place rather than deleted, so a no-cursor query would keep
   * re-fetching the same unresolvable leading page forever and never reach resolvable sentinels
   * further back in the collection. The cursor guarantees forward progress through the whole
   * population every run regardless of how many rows any single page manages to heal.
   * nextLastId is the greatest _id seen this page, or null if the page was empty (the caller's
   * termination signal) — advances past both healed and left-in-place rows alike.
   */
  async healPage(lastId: string | null, pageSize: number): Promise<HealPageResult> {
    const page = await this.appointmentsRepo.findSentinelAppointments(lastId, pageSize);

    // Loaded before the per-record loop: a failure here is the page's failure, not one failure per
    // sentinel each repeating the same failing read.
    if (page.length > 0) {
      await this.getLinksByAcmsId();
    }

    let documentsWritten = 0;
    let documentsFailed = 0;

    for (const sentinel of page) {
      try {
        const { healed } = await this.healSentinelAppointment(sentinel as SentinelAppointment);
        if (healed) {
          documentsWritten++;
        }
      } catch (perRecordError) {
        if (isTooManyRequestsError(perRecordError) || isGatewayTimeoutError(perRecordError)) {
          throw perRecordError;
        }
        documentsFailed++;
        this.context.logger.error(
          MODULE_NAME,
          `Failed to heal sentinel appointment for case ${sentinel.caseId} — its sentinel row is left in place for the next attempt to rediscover.`,
          perRecordError,
        );
      }
    }

    const nextLastId = page.length > 0 ? page[page.length - 1]._id : null;

    return {
      documentsWritten,
      documentsFailed,
      pageSize: page.length,
      nextLastId,
    };
  }
}

export default HealSentinelCaseAppointmentsUseCase;

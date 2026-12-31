import { createAuditRecord } from '@common/cams/auditable';
import {
  CaseChapter,
  DxtrCase,
  SyncedCase,
  isCaseClosed,
  VALID_CASE_CHAPTERS,
} from '@common/cams/cases';
import { CaseDenormalizedFields } from '@common/cams/trustee-appointments';
import { ApplicationContext } from '../../adapters/types/basic';
import { CamsError } from '../../common-errors/cams-error';
import { getCamsError, getCamsErrorWithStack } from '../../common-errors/error-utilities';
import { isNotFoundError } from '../../common-errors/not-found-error';
import { UnknownError } from '../../common-errors/unknown-error';
import { isTransientInfraError } from '../../common-errors/transient-infra-error';
import { BadRequestError } from '../../common-errors/bad-request';
import factory from '../../factory';
import { CaseSyncEvent, OrphanedCaseMessage } from '@common/cams/dataflow-events';
import { generateSearchTokens } from '../../adapters/utils/phonetic-helper';
import { CasesRepository, TrusteeCaseAppointmentsRepository } from '../gateways.types';
import { attachParkedCaseAppointments } from './attach-parked-case-appointments';

const MODULE_NAME = 'EXPORT-AND-LOAD';

function addPhoneticTokens(bCase: DxtrCase): DxtrCase {
  const result: DxtrCase = { ...bCase };

  if (bCase.debtor?.name) {
    result.debtor = { ...bCase.debtor, phoneticTokens: generateSearchTokens(bCase.debtor.name) };
  }

  if (bCase.jointDebtor?.name) {
    result.jointDebtor = {
      ...bCase.jointDebtor,
      phoneticTokens: generateSearchTokens(bCase.jointDebtor.name),
    };
  }

  return result;
}

async function detectDivisionChange(
  repo: CasesRepository,
  syncedCase: DxtrCase,
): Promise<OrphanedCaseMessage | null> {
  const existing = await repo.findSyncedCaseByDxtrId(
    syncedCase.dxtrId,
    syncedCase.courtId,
    syncedCase.caseId,
  );

  if (!existing || existing.caseId === syncedCase.caseId) {
    return null;
  }

  return {
    orphanedCaseId: existing.caseId,
    currentCaseId: syncedCase.caseId,
  };
}

function detectDenormalizedFieldChanges(
  existingCase: DxtrCase | undefined,
  newCase: DxtrCase,
): CaseDenormalizedFields | null {
  if (!existingCase) return null;

  const fieldsToCheck: (keyof DxtrCase)[] = [
    'dateFiled',
    'chapter',
    'courtDivisionCode',
    'closedDate',
    'reopenedDate',
  ];
  const hasRelevantChange = fieldsToCheck.some((field) => existingCase[field] !== newCase[field]);

  if (!hasRelevantChange) return null;

  if (!VALID_CASE_CHAPTERS.includes(newCase.chapter as CaseChapter)) {
    throw new BadRequestError(MODULE_NAME, {
      message: `Invalid DXTR chapter value for case ${newCase.caseId}: ${newCase.chapter}`,
      data: { caseId: newCase.caseId, chapter: newCase.chapter },
    });
  }

  const newCaseStatus = isCaseClosed(newCase) ? 'CLOSED' : 'OPEN';
  return {
    dateFiled: newCase.dateFiled,
    caseStatus: newCaseStatus,
    chapter: newCase.chapter as CaseChapter,
    courtDivisionCode: newCase.courtDivisionCode,
    ...(newCase.closedDate ? { closedDate: newCase.closedDate } : {}),
    ...(newCase.reopenedDate ? { reopenedDate: newCase.reopenedDate } : {}),
  };
}

async function updateAppointmentFieldsWithRetry(
  context: ApplicationContext,
  appointmentsRepo: TrusteeCaseAppointmentsRepository,
  caseId: string,
  fields: CaseDenormalizedFields,
): Promise<void> {
  try {
    await appointmentsRepo.updateCaseFields(caseId, fields);
  } catch (firstError) {
    context.logger.warn(
      MODULE_NAME,
      `updateCaseFields transient failure for ${caseId}, retrying once`,
      { error: firstError },
    );
    try {
      await appointmentsRepo.updateCaseFields(caseId, fields);
    } catch (secondError) {
      context.logger.warn(MODULE_NAME, `updateCaseFields failed for caseId: ${caseId}`, {
        error: secondError,
      });
      throw secondError;
    }
  }
}

function recordAppointmentPatchFailure(event: CaseSyncEvent, originalError?: Error) {
  event.appointmentPatchFailed = true;
  // Not getCamsError: it returns a CamsError input (such as NotFoundError) unchanged, which would
  // drop this message.
  event.error ??= new UnknownError(MODULE_NAME, {
    message: `Case ${event.caseId} was synced, but its appointment case fields were not updated.`,
    originalError,
  });
}

/**
 * Attaches the case's parked appointments now that the case is in CAMS (see
 * attachParkedCaseAppointments). A transient failure is rethrown so the event is retried; any
 * other failure is recorded as the event's error, and the rows stay parked until the case loads
 * again. It does not set appointmentPatchFailed: that flag marks a field update a retry cannot
 * detect, while attach runs again on every load, so a successful retry leaves no error.
 */
async function attachParkedAppointments(
  context: ApplicationContext,
  appointmentsRepo: TrusteeCaseAppointmentsRepository,
  event: CaseSyncEvent,
  caseDetail: DxtrCase,
): Promise<void> {
  try {
    const attached = await attachParkedCaseAppointments(appointmentsRepo, caseDetail);
    if (attached > 0) {
      context.logger.info(
        MODULE_NAME,
        `Attached ${attached} parked appointments to case ${event.caseId}.`,
      );
    }
  } catch (attachError) {
    if (isTransientInfraError(attachError)) {
      throw attachError;
    }
    context.logger.error(
      MODULE_NAME,
      `Failed to attach parked appointments to case ${event.caseId}.`,
      { error: attachError },
    );
    // Not getCamsError: it returns a CamsError input unchanged, which would drop this message.
    event.error ??= new UnknownError(MODULE_NAME, {
      message: `Case ${event.caseId} was synced, but its parked appointments were not attached.`,
      originalError: attachError,
    });
  }
}

async function exportAndLoad(
  context: ApplicationContext,
  events: CaseSyncEvent[],
): Promise<CaseSyncEvent[]> {
  const casesGateway = factory.getCasesGateway(context);
  const casesRepo = factory.getCasesRepository(context);
  const appointmentsRepo = factory.getTrusteeCaseAppointmentsRepository(context);

  for (const event of events) {
    const appointmentPatchFailedEarlier = event.appointmentPatchFailed === true;
    delete event.error;
    delete event.skipped;
    try {
      const caseDetail = await casesGateway.getCaseDetail(context, event.caseId);
      const caseWithPhoneticTokens = addPhoneticTokens(caseDetail);
      const syncedCase = { ...caseWithPhoneticTokens, documentType: 'SYNCED_CASE' as const };

      try {
        const divisionChange = await detectDivisionChange(casesRepo, syncedCase);
        if (divisionChange) {
          event.divisionChange = divisionChange;
          context.logger.info(
            MODULE_NAME,
            `Division change detected: dxtrId=${syncedCase.dxtrId} courtId=${syncedCase.courtId} orphaned=${divisionChange.orphanedCaseId} current=${divisionChange.currentCaseId}`,
          );
        }
      } catch (detectionError) {
        if (isTransientInfraError(detectionError)) {
          throw detectionError;
        }
        context.logger.error(
          MODULE_NAME,
          `Division change detection failed for case ${event.caseId} dxtrId=${syncedCase.dxtrId}: ${detectionError}`,
        );
      }

      // Get existing case before sync to detect field changes
      let existingCase: DxtrCase | undefined;
      try {
        const existing = await casesRepo.getSyncedCase(event.caseId);
        existingCase = existing;
      } catch (getSyncedCaseError) {
        if (isTransientInfraError(getSyncedCaseError)) {
          throw getSyncedCaseError;
        }
        // Case doesn't exist yet, that's ok
      }

      // Patch runs before sync so a replay after a transient error below still sees the real
      // pre-sync diff: existingCase reflects pre-sync state until syncDxtrCase actually succeeds.
      // This detection is synchronous and has no I/O, so its own catch cannot see a transient
      // infra error — only a non-transient failure (e.g. an unrecognized DXTR chapter), which
      // should skip the patch rather than aborting the sync itself. The skipped patch leaves the
      // appointment fields stale, so the event is flagged as a failed patch; otherwise a retry
      // would report success while those fields are still wrong.
      let fieldsToUpdate: CaseDenormalizedFields | null = null;
      try {
        fieldsToUpdate = detectDenormalizedFieldChanges(existingCase, caseDetail);
      } catch (fieldsError) {
        event.error = getCamsError(
          fieldsError,
          MODULE_NAME,
          `Failed to detect denormalized field changes for case ${event.caseId}.`,
        );
        event.appointmentPatchFailed = true;
      }
      if (fieldsToUpdate) {
        try {
          await updateAppointmentFieldsWithRetry(
            context,
            appointmentsRepo,
            event.caseId,
            fieldsToUpdate,
          );
          delete event.appointmentPatchFailed;
        } catch (apptError) {
          if (isTransientInfraError(apptError)) {
            throw apptError;
          }
          context.logger.error(
            MODULE_NAME,
            `Failed to update appointment case fields for case ${event.caseId}.`,
            { error: apptError },
          );
          recordAppointmentPatchFailure(event, apptError);
        }
      } else if (appointmentPatchFailedEarlier) {
        // An earlier attempt synced the case after its patch failed, so this attempt sees no
        // field difference and the appointments are still stale.
        context.logger.warn(
          MODULE_NAME,
          `Appointment case fields from an earlier attempt are still not updated for case ${event.caseId}.`,
        );
        recordAppointmentPatchFailure(event);
      }

      await casesRepo.syncDxtrCase(createAuditRecord<SyncedCase>(syncedCase));
      await attachParkedAppointments(context, appointmentsRepo, event, caseDetail);
    } catch (originalError) {
      if (isTransientInfraError(originalError)) {
        throw originalError;
      }
      if (isNotFoundError(originalError)) {
        try {
          // Includes a case division-change cleanup already marked as moved, so a replay of its
          // old ID is skipped instead of reported as a failure.
          const existing = await casesRepo.getCaseOrMovedCase(event.caseId);
          if (existing?.movedToCaseId) {
            context.logger.info(
              MODULE_NAME,
              `Case ${event.caseId} already moved to ${existing.movedToCaseId}; skipping its orphaned sync event.`,
            );
            // A change left by an earlier attempt would point cleanup at the moved case.
            delete event.divisionChange;
            event.skipped = true;
            continue;
          }
          if (!existing) {
            context.logger.info(MODULE_NAME, `Case ${event.caseId} was not found in CAMS.`);
          } else {
            const results = await casesGateway.searchCases(context, {
              dxtrId: existing.dxtrId,
              courtId: existing.courtId,
            });
            if (results.length > 1) {
              context.logger.warn(
                MODULE_NAME,
                `Ambiguous DXTR results for orphaned case ${event.caseId}: ${results.length} candidates`,
              );
            }
            if (results.length > 0 && results[0].caseId !== event.caseId) {
              event.divisionChange = {
                orphanedCaseId: event.caseId,
                currentCaseId: results[0].caseId,
              };
              continue;
            }
          }
        } catch (lookupError) {
          if (isTransientInfraError(lookupError)) {
            throw lookupError;
          }
          context.logger.warn(
            MODULE_NAME,
            `Division-change lookup failed for orphaned case ${event.caseId}: ${lookupError}`,
          );
        }
      }
      event.error = getCamsError(
        originalError,
        MODULE_NAME,
        `Failed to sync case ${event.caseId}.`,
      );
    }
  }
  return events;
}

/**
 * Fetches the DXTR case for an event and returns it to the caller. The event is not modified:
 * it is a queue message, and DXTR case detail (debtor names, tax IDs) must not be written back
 * onto it, where it would reach every later DLQ, RETRY, and HARD_STOP write.
 */
async function exportCase(
  context: ApplicationContext,
  event: CaseSyncEvent,
): Promise<
  { caseDetail: DxtrCase; error?: undefined } | { caseDetail?: undefined; error: CamsError }
> {
  try {
    const gateway = factory.getCasesGateway(context);
    const caseDetail = await gateway.getCaseDetail(context, event.caseId);
    return { caseDetail };
  } catch (originalError) {
    const error = getCamsError(
      originalError,
      MODULE_NAME,
      `Failed while exporting case ${event.caseId}.`,
    );
    context.logger.camsError(error);
    return { error };
  }
}

async function loadCase(
  context: ApplicationContext,
  event: CaseSyncEvent,
  caseDetail: DxtrCase,
): Promise<{ error?: CamsError }> {
  try {
    const casesRepo = factory.getCasesRepository(context);
    const caseWithPhoneticTokens = addPhoneticTokens(caseDetail);
    const synced = createAuditRecord<SyncedCase>({
      ...caseWithPhoneticTokens,
      documentType: 'SYNCED_CASE',
    });
    await casesRepo.syncDxtrCase(synced);
    await attachParkedCaseAppointments(
      factory.getTrusteeCaseAppointmentsRepository(context),
      caseDetail,
    );
    return {};
  } catch (originalError) {
    const error = getCamsErrorWithStack(originalError, MODULE_NAME, {
      camsStackInfo: {
        message: `Failed to sync DXTR case ${event.caseId}.`,
        module: MODULE_NAME,
      },
    });
    return { error };
  }
}

const ExportAndLoadCase = {
  exportAndLoad,
  exportCase,
  loadCase,
};

export default ExportAndLoadCase;

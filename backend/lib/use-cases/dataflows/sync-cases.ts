import { ApplicationContext } from '../../adapters/types/basic';
import { CaseSyncEvent } from '@common/cams/dataflow-events';
import factory from '../../factory';
import { CasesSyncState, LegacyCasesSyncState } from '../gateways.types';

function isLegacySyncState(
  state: CasesSyncState | LegacyCasesSyncState,
): state is LegacyCasesSyncState {
  return 'lastSyncDate' in state && !('lastCasesSyncDate' in state);
}

const MS_PER_HOUR = 60 * 60 * 1000;

// DXTR court loads still committing during a run can add rows stamped before the newest row read.
const REREAD_MARGIN_MS = 3 * MS_PER_HOUR;

/**
 * Moves an ISO date back by the given milliseconds. Both the stored watermarks and the
 * gateway's dates are parsed as UTC; a string without a zone designator would be read in the
 * host's time zone and shift the window by the host's offset.
 */
function shiftBack(isoDate: string, marginMs: number): string {
  return new Date(Date.parse(isoDate) - marginMs).toISOString();
}

/**
 * The gateway echoes its start date when no rows match, so its date can sit before the stored
 * watermark. The watermark must never move backward.
 */
function laterOf(storedDate: string, gatewayDate: string): string {
  return Date.parse(gatewayDate) > Date.parse(storedDate) ? gatewayDate : storedDate;
}

async function getCaseIds(context: ApplicationContext, lastSyncDate?: string) {
  const casesGateway = factory.getCasesGateway(context);

  if (lastSyncDate) {
    const { caseIds, latestCasesSyncDate, latestTransactionsSyncDate } =
      await casesGateway.getUpdatedCaseIds(context, lastSyncDate, lastSyncDate);
    return {
      events: toCaseChangedEvents(caseIds),
      lastCasesSyncDate: latestCasesSyncDate,
      lastTransactionsSyncDate: latestTransactionsSyncDate,
    };
  }

  const runtimeStateRepo = factory.getCasesSyncStateRepo(context);
  const rawState = await runtimeStateRepo.read('CASES_SYNC_STATE');

  const storedState = isLegacySyncState(rawState)
    ? {
        lastCasesSyncDate: rawState.lastSyncDate,
        lastTransactionsSyncDate: rawState.lastSyncDate,
      }
    : rawState;

  const { caseIds, latestCasesSyncDate, latestTransactionsSyncDate } =
    await casesGateway.getUpdatedCaseIds(
      context,
      shiftBack(storedState.lastCasesSyncDate, REREAD_MARGIN_MS),
      shiftBack(storedState.lastTransactionsSyncDate, REREAD_MARGIN_MS),
    );

  return {
    events: toCaseChangedEvents(caseIds),
    lastCasesSyncDate: laterOf(storedState.lastCasesSyncDate, latestCasesSyncDate),
    lastTransactionsSyncDate: laterOf(
      storedState.lastTransactionsSyncDate,
      latestTransactionsSyncDate,
    ),
  };
}

function toCaseChangedEvents(caseIds: string[]): CaseSyncEvent[] {
  return caseIds.map((caseId) => {
    return { type: 'CASE_CHANGED', caseId };
  });
}

async function getCaseIdsInWindow(
  context: ApplicationContext,
  fromDate: string,
  endDate: string,
): Promise<{ events: CaseSyncEvent[] }> {
  const casesGateway = factory.getCasesGateway(context);
  const { caseIds } = await casesGateway.getUpdatedCaseIds(context, fromDate, fromDate, endDate);

  return {
    events: caseIds.map((caseId) => {
      return { type: 'CASE_CHANGED', caseId };
    }),
  };
}

const SyncCases = {
  getCaseIds,
  getCaseIdsInWindow,
};

export default SyncCases;

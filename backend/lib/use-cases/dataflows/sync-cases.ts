import { ApplicationContext } from '../../adapters/types/basic';
import { CaseSyncEvent } from '@common/cams/dataflow-events';
import factory from '../../factory';
import { CasesSyncState, LegacyCasesSyncState } from '../gateways.types';
import { randomUUID } from 'node:crypto';

function isLegacySyncState(
  state: CasesSyncState | LegacyCasesSyncState,
): state is LegacyCasesSyncState {
  return 'lastSyncDate' in state && !('lastCasesSyncDate' in state);
}

async function getCaseIds(context: ApplicationContext, lastSyncDate?: string) {
  let syncState: CasesSyncState;
  if (lastSyncDate) {
    syncState = {
      id: randomUUID(),
      documentType: 'CASES_SYNC_STATE',
      lastCasesSyncDate: lastSyncDate,
      lastTransactionsSyncDate: lastSyncDate,
    };
  } else {
    const runtimeStateRepo = factory.getCasesSyncStateRepo(context);
    const rawState = await runtimeStateRepo.read('CASES_SYNC_STATE');

    if (isLegacySyncState(rawState)) {
      syncState = {
        id: rawState.id,
        documentType: rawState.documentType,
        lastCasesSyncDate: rawState.lastSyncDate,
        lastTransactionsSyncDate: rawState.lastSyncDate,
      };
    } else {
      syncState = rawState;
    }
  }

  const casesGateway = factory.getCasesGateway(context);
  const { caseIds, latestCasesSyncDate, latestTransactionsSyncDate } =
    await casesGateway.getUpdatedCaseIds(
      context,
      syncState.lastCasesSyncDate,
      syncState.lastTransactionsSyncDate,
    );

  const events: CaseSyncEvent[] = caseIds.map((caseId) => {
    return { type: 'CASE_CHANGED', caseId };
  });

  return {
    events,
    lastCasesSyncDate: latestCasesSyncDate,
    lastTransactionsSyncDate: latestTransactionsSyncDate,
  };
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

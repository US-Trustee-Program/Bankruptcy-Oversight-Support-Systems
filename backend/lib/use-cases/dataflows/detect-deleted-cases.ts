import { ApplicationContext } from '../../adapters/types/basic';
import { DeletedCasesSyncState } from '../gateways.types';
import factory from '../../factory';
import { isNotFoundError } from '../../common-errors/not-found-error';

const MODULE_NAME = 'DETECT-DELETED-CASES';

export type CaseDeletedEvent = {
  type: 'CASE_DELETED';
  caseId: string;
  deletedDate: string;
};

async function getDeletedCaseEvents(
  context: ApplicationContext,
): Promise<{ events: CaseDeletedEvent[]; latestDeletedCaseDate: string }> {
  const runtimeStateRepo = factory.getRuntimeStateRepository<DeletedCasesSyncState>(context);
  let syncState: DeletedCasesSyncState | null = null;

  try {
    syncState = await runtimeStateRepo.read('DELETED_CASES_SYNC_STATE');
  } catch (originalError) {
    // Only a missing document means a first run. Any other read failure must propagate, or a
    // transient error would restart the ACMS cursor from the 2018 default.
    if (!isNotFoundError(originalError)) {
      throw originalError;
    }
  }

  const lastChangeDate = syncState?.lastChangeDate ?? '2018-01-01';
  context.logger.debug(
    MODULE_NAME,
    `Starting deleted cases detection from date: ${lastChangeDate}`,
  );

  const acmsGateway = factory.getAcmsGateway(context);
  const { caseIds, latestDeletedCaseDate } = await acmsGateway.getDeletedCaseIds(
    context,
    lastChangeDate,
  );

  context.logger.info(
    MODULE_NAME,
    `Found ${caseIds.length} deleted cases with latest change date: ${latestDeletedCaseDate}`,
  );
  context.logger.debug(MODULE_NAME, `Deleted case IDs: ${JSON.stringify(caseIds)}`);

  const events: CaseDeletedEvent[] = caseIds.map((caseId) => ({
    type: 'CASE_DELETED',
    caseId,
    deletedDate: latestDeletedCaseDate,
  }));

  return { events, latestDeletedCaseDate };
}

async function storeDeletedCasesSyncState(
  context: ApplicationContext,
  latestDeletedCaseDate: string,
): Promise<void> {
  const runtimeStateRepo = factory.getRuntimeStateRepository<DeletedCasesSyncState>(context);
  await runtimeStateRepo.upsert({
    documentType: 'DELETED_CASES_SYNC_STATE',
    lastChangeDate: latestDeletedCaseDate,
  });

  context.logger.debug(
    MODULE_NAME,
    `Updated sync state with latest change date: ${latestDeletedCaseDate}`,
  );
}

const DetectDeletedCases = {
  getDeletedCaseEvents,
  storeDeletedCasesSyncState,
};

export default DetectDeletedCases;

import { vi } from 'vitest';
import DetectDeletedCases from './detect-deleted-cases';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { DeletedCasesSyncState } from '../gateways.types';
import { AcmsGatewayImpl } from '../../adapters/gateways/acms/acms.gateway';
import { ApplicationContext } from '../../adapters/types/basic';
import { NotFoundError } from '../../common-errors/not-found-error';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';

const DEFAULT_START_DATE = '2018-01-01';

function givenPriorSyncState(syncState: DeletedCasesSyncState) {
  vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(syncState);
}

function givenNoPriorSyncState() {
  vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValue(
    new NotFoundError('DETECT-DELETED-CASES', { message: 'No matching item found.' }),
  );
}

function givenAcmsFindsDeletedCases(caseIds: string[], latestDeletedCaseDate: string) {
  return vi.spyOn(AcmsGatewayImpl.prototype, 'getDeletedCaseIds').mockResolvedValue({
    caseIds,
    latestDeletedCaseDate,
  });
}

describe('getDeletedCaseEvents tests', () => {
  let context: ApplicationContext;

  beforeEach(async () => {
    context = await createMockApplicationContext();
  });

  test('should query ACMS with lastChangeDate from runtime state', async () => {
    const lastChangeDate = '2025-01-15';
    givenPriorSyncState({ documentType: 'DELETED_CASES_SYNC_STATE', lastChangeDate });
    const getDeletedCaseIdsSpy = givenAcmsFindsDeletedCases([], '2025-02-11');

    await DetectDeletedCases.getDeletedCaseEvents(context);

    expect(getDeletedCaseIdsSpy).toHaveBeenCalledWith(expect.anything(), lastChangeDate);
  });

  test('should query ACMS from the default start date when no state exists', async () => {
    givenNoPriorSyncState();
    const getDeletedCaseIdsSpy = givenAcmsFindsDeletedCases(['001-25-00001'], '2025-02-11');

    await DetectDeletedCases.getDeletedCaseEvents(context);

    expect(getDeletedCaseIdsSpy).toHaveBeenCalledWith(expect.anything(), DEFAULT_START_DATE);
  });

  test.each([
    { description: 'a plain error', error: new Error('Connection reset') },
    { description: 'a rate-limit error', error: new TooManyRequestsError('DETECT-DELETED-CASES') },
  ])(
    'should reject and not query ACMS when the sync state read fails with $description',
    async ({ error }) => {
      vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValue(error);
      const getDeletedCaseIdsSpy = givenAcmsFindsDeletedCases(['001-25-00001'], '2025-02-11');

      await expect(DetectDeletedCases.getDeletedCaseEvents(context)).rejects.toThrow(error.message);

      expect(getDeletedCaseIdsSpy).not.toHaveBeenCalled();
    },
  );

  test('should create CaseDeletedEvent for each deleted case', async () => {
    const latestDeletedCaseDate = '2025-02-11';
    givenPriorSyncState({ documentType: 'DELETED_CASES_SYNC_STATE', lastChangeDate: '2025-01-15' });
    givenAcmsFindsDeletedCases(
      ['001-25-00001', '002-25-00002', '003-25-00003'],
      latestDeletedCaseDate,
    );

    const { events } = await DetectDeletedCases.getDeletedCaseEvents(context);

    expect(events).toEqual([
      { type: 'CASE_DELETED', caseId: '001-25-00001', deletedDate: latestDeletedCaseDate },
      { type: 'CASE_DELETED', caseId: '002-25-00002', deletedDate: latestDeletedCaseDate },
      { type: 'CASE_DELETED', caseId: '003-25-00003', deletedDate: latestDeletedCaseDate },
    ]);
  });

  test('should return the latest deleted case date from ACMS', async () => {
    givenPriorSyncState({ documentType: 'DELETED_CASES_SYNC_STATE', lastChangeDate: '2025-01-15' });
    givenAcmsFindsDeletedCases(['001-25-00001'], '2025-02-11');

    const { latestDeletedCaseDate } = await DetectDeletedCases.getDeletedCaseEvents(context);

    expect(latestDeletedCaseDate).toBe('2025-02-11');
  });

  test('should not write sync state while detecting deleted cases', async () => {
    givenPriorSyncState({ documentType: 'DELETED_CASES_SYNC_STATE', lastChangeDate: '2025-01-15' });
    givenAcmsFindsDeletedCases(['001-25-00001'], '2025-02-11');
    const upsertSpy = vi
      .spyOn(MockMongoRepository.prototype, 'upsert')
      .mockResolvedValue(undefined as never);

    await DetectDeletedCases.getDeletedCaseEvents(context);

    expect(upsertSpy).not.toHaveBeenCalled();
  });
});

describe('storeDeletedCasesSyncState tests', () => {
  test('should upsert the sync state record with the given date and no id', async () => {
    const context = await createMockApplicationContext();
    const upsertSpy = vi
      .spyOn(MockMongoRepository.prototype, 'upsert')
      .mockResolvedValue(undefined as never);

    await DetectDeletedCases.storeDeletedCasesSyncState(context, '2025-02-11');

    expect(upsertSpy).toHaveBeenCalledWith({
      documentType: 'DELETED_CASES_SYNC_STATE',
      lastChangeDate: '2025-02-11',
    });
    expect(upsertSpy.mock.calls[0][0]).not.toHaveProperty('id');
  });
});

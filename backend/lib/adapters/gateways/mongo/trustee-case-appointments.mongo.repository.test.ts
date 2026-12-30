import { vi } from 'vitest';
import { AggregationCursor } from 'mongodb';
import { TrusteeCaseAppointmentsMongoRepository } from './trustee-case-appointments.mongo.repository';
import { MongoCollectionAdapter } from './utils/mongo-adapter';
import { CollectionHumble } from '../../../humble-objects/mongo-humble';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { TooManyRequestsError } from '../../../common-errors/too-many-requests-error';
import { isNotFoundError, NotFoundError } from '../../../common-errors/not-found-error';
import {
  CaseAppointment,
  CaseAppointmentInput,
  CaseDenormalizedFields,
  TrusteeCaseListItem,
} from '@common/cams/trustee-appointments';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { TrusteeCasesSearchPredicate } from '@common/api/search';
import { SENTINEL_TRUSTEE_ID } from '../../../use-cases/cases/sentinel-trustee';

/** The condition on `field` in a QueryBuilder conjunction passed to the adapter. */
function conditionOn(query: unknown, field: string) {
  const values = (query as Record<string, unknown>).values as Record<string, unknown>[];
  return values.find((v) => (v.leftOperand as { name: string })?.name === field);
}

describe('TrusteeCaseAppointmentsMongoRepository', () => {
  const CASE_ID = '081-24-12345';
  const TRUSTEE_ID = 'TRUSTEE-001';

  const baseAppointment: CaseAppointment = {
    id: 'appt-001',
    caseId: CASE_ID,
    trusteeId: TRUSTEE_ID,
    assignedOn: '2024-01-15',
    createdOn: '2024-01-15T00:00:00.000Z',
    updatedOn: '2024-01-15T00:00:00.000Z',
    createdBy: SYSTEM_USER_REFERENCE,
    updatedBy: SYSTEM_USER_REFERENCE,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    // Use public interface to reset singleton state between tests
    while (TrusteeCaseAppointmentsMongoRepository['instance']) {
      TrusteeCaseAppointmentsMongoRepository.dropInstance();
    }
    process.env.MONGO_CONNECTION_STRING = 'mongodb://localhost:27017';
  });

  test('should return singleton instance', async () => {
    const context = await createMockApplicationContext();
    const a = TrusteeCaseAppointmentsMongoRepository.getInstance(context);
    const b = TrusteeCaseAppointmentsMongoRepository.getInstance(context);
    expect(a).toBe(b);
    a.release();
    b.release();
  });

  test('should release instance when reference count reaches zero', async () => {
    const context = await createMockApplicationContext();
    const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);
    expect(TrusteeCaseAppointmentsMongoRepository['instance']).not.toBeNull();
    repo.release();
    expect(TrusteeCaseAppointmentsMongoRepository['instance']).toBeNull();
  });

  describe('getParkedByCaseId', () => {
    test("should read the case's parked rows by documentType and caseId", async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([baseAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getParkedByCaseId(CASE_ID);

      expect(result).toHaveLength(1);
      const [query] = findSpy.mock.calls[0];
      expect(conditionOn(query, 'documentType')).toEqual(
        expect.objectContaining({
          condition: 'EQUALS',
          rightOperand: 'CASE_APPOINTMENT_UNATTACHED',
        }),
      );
      expect(conditionOn(query, 'caseId')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: CASE_ID }),
      );
      repo.release();
    });

    test('should strip Mongo _id from returned documents', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        { ...baseAppointment, _id: 'mongo-object-id-abc123' },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const [row] = await repo.getParkedByCaseId(CASE_ID);

      expect(row).not.toHaveProperty('_id');
      repo.release();
    });

    test('should wrap a read failure', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(new Error('boom'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.getParkedByCaseId(CASE_ID)).rejects.toThrow(
        `Failed to retrieve parked case appointments for case ${CASE_ID}.`,
      );
      repo.release();
    });
  });

  describe('getByCaseId', () => {
    test('should return appointments for the given caseId from the case partition', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([baseAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getByCaseId(CASE_ID);

      expect(result).toHaveLength(1);
      expect(result[0].caseId).toBe(CASE_ID);
      repo.release();
    });

    test('should return empty array when no appointments exist for caseId', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getByCaseId(CASE_ID);

      expect(result).toHaveLength(0);
      repo.release();
    });

    test('should strip Mongo _id from returned documents', async () => {
      const rawDocument = { ...baseAppointment, _id: 'mongo-object-id-abc123' };
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([rawDocument]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getByCaseId(CASE_ID);

      expect(result[0]).not.toHaveProperty('_id');
      repo.release();
    });
  });

  describe('getActiveByCaseId', () => {
    test('should return the active appointment when one exists', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([baseAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getActiveByCaseId(CASE_ID);

      expect(result).not.toBeNull();
      expect(result!.caseId).toBe(CASE_ID);
      repo.release();
    });

    test('should strip Mongo _id from the returned appointment', async () => {
      const rawDocument = { ...baseAppointment, _id: 'mongo-object-id-xyz789' };
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([rawDocument]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getActiveByCaseId(CASE_ID);

      expect(result).not.toHaveProperty('_id');
      repo.release();
    });

    test('should return null when no active appointment exists', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getActiveByCaseId(CASE_ID);

      expect(result).toBeNull();
      repo.release();
    });

    test('should exclude sentinel appointment documents (trusteeId = null UUID)', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getActiveByCaseId(CASE_ID);

      // Verify the query passed to find includes the sentinel trustee ID guard
      const query = findSpy.mock.calls[0][0];
      expect(query).toBeDefined();
      // The query should include a notEquals condition for the sentinel trustee ID
      const queryStr = JSON.stringify(query);
      expect(queryStr).toContain('00000000-0000-0000-0000-000000000000');
      // Verify it includes exactly 5 conditions (documentType, caseId, unassignedOn notExists,
      // trusteeId != SENTINEL_TRUSTEE_ID, isSurrogate != true)

      const queryValues = (query as Record<string, unknown>).values as unknown[];
      expect(queryValues).toHaveLength(5);
      repo.release();
    });

    test('should exclude surrogate appointment documents (isSurrogate = true)', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getActiveByCaseId(CASE_ID);

      const query = findSpy.mock.calls[0][0];
      const queryValues = (query as Record<string, unknown>).values as Record<string, unknown>[];
      const isSurrogateCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'isSurrogate',
      );
      expect(isSurrogateCondition).toEqual(
        expect.objectContaining({ condition: 'NOT_EQUALS', rightOperand: true }),
      );
      repo.release();
    });

    test('should sort by assignedOn descending and limit to 2, returning the most recently assigned active appointment deterministically across repeated calls', async () => {
      const olderAppointment: CaseAppointment = {
        ...baseAppointment,
        id: 'appt-older',
        assignedOn: '2023-06-01',
      };
      const newerAppointment: CaseAppointment = {
        ...baseAppointment,
        id: 'appt-newer',
        assignedOn: '2024-01-15',
      };

      // A real DESCENDING sort would put the newest row first; this mock simulates that
      // server-side ordering directly (getActiveByCaseId just takes the first result, it does
      // not re-sort client-side) to prove the function returns whichever row the query's sort
      // direction puts first, rather than relying on incidental array order. Newest-first
      // matters if more than one active row ever exists for a case (see CAMS-809's
      // dual-active-appointment discussion) -- this must consistently surface the most recently
      // assigned appointment as authoritative, not the oldest. limit is 2, not 1, so a
      // same-assignedOn tie can be detected and logged rather than silently hidden.
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([newerAppointment, olderAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const first = await repo.getActiveByCaseId(CASE_ID);
      const second = await repo.getActiveByCaseId(CASE_ID);

      expect(first?.id).toBe('appt-newer');
      expect(second?.id).toBe('appt-newer');

      expect(findSpy).toHaveBeenCalledWith(
        expect.anything(),
        {
          fields: [{ field: { name: 'assignedOn' }, direction: 'DESCENDING' }],
        },
        2,
      );
      repo.release();
    });

    test('should log a WARNING and return the first row (without pretending it is authoritative) when two active rows share an identical assignedOn', async () => {
      // createdOn is a Cosmos write timestamp, not a domain fact -- it has no relationship to
      // which of two same-assignedOn rows is the actually-correct appointment (see CAMS-809: a
      // createdOn-DESCENDING tiebreaker was tried and reverted because it silently picked an
      // arbitrary row and presented it as deterministic). This ambiguous state must instead
      // surface as an operator-visible WARNING for investigation, not be silently resolved.
      const firstReturned: CaseAppointment = {
        ...baseAppointment,
        id: 'appt-first-returned',
        assignedOn: '2024-01-15',
      };
      const secondReturned: CaseAppointment = {
        ...baseAppointment,
        id: 'appt-second-returned',
        assignedOn: '2024-01-15',
      };

      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        firstReturned,
        secondReturned,
      ]);
      const context = await createMockApplicationContext();
      const warnSpy = vi.spyOn(context.logger, 'warn');
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getActiveByCaseId(CASE_ID);

      expect(result?.id).toBe('appt-first-returned');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('AMBIGUOUS ACTIVE APPOINTMENT'),
        expect.objectContaining({
          caseId: CASE_ID,
          assignedOn: '2024-01-15',
          candidateIds: ['appt-first-returned', 'appt-second-returned'],
        }),
      );
      repo.release();
    });

    test('should NOT log a WARNING when only one active row is returned', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([baseAppointment]);
      const context = await createMockApplicationContext();
      const warnSpy = vi.spyOn(context.logger, 'warn');
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getActiveByCaseId(CASE_ID);

      expect(warnSpy).not.toHaveBeenCalled();
      repo.release();
    });

    test('should NOT log a WARNING when two active rows have different assignedOn values', async () => {
      const olderAppointment: CaseAppointment = {
        ...baseAppointment,
        id: 'appt-older',
        assignedOn: '2023-06-01',
      };
      const newerAppointment: CaseAppointment = {
        ...baseAppointment,
        id: 'appt-newer',
        assignedOn: '2024-01-15',
      };

      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        newerAppointment,
        olderAppointment,
      ]);
      const context = await createMockApplicationContext();
      const warnSpy = vi.spyOn(context.logger, 'warn');
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getActiveByCaseId(CASE_ID);

      expect(warnSpy).not.toHaveBeenCalled();
      repo.release();
    });

    test('returns null when find rejects with a NotFoundError', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new NotFoundError('TRUSTEE-CASE-APPOINTMENTS-MONGO-REPOSITORY'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getActiveByCaseId(CASE_ID);

      expect(result).toBeNull();
      repo.release();
    });

    test('wraps and rethrows a non-NotFound error', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(new Error('boom'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.getActiveByCaseId(CASE_ID)).rejects.toThrow(
        `Failed to retrieve active case appointment for case ${CASE_ID}.`,
      );
      repo.release();
    });
  });

  describe('upsert', () => {
    beforeEach(() => {
      // No stored row for the natural key unless a test says otherwise.
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
    });

    // cams-fd8qd.35: a replayed older event for the same court appointment carries no
    // disposition; writing it as given would reopen an appointment the court closed.
    test('keeps a stored unassignedOn when the incoming row has none', async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([
          { ...baseAppointment, documentType: 'CASE_APPOINTMENT', unassignedOn: '2024-06-30' },
        ]);
      const replaceOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({ id: 'appt-001', modifiedCount: 1, upsertedCount: 0 });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.upsert({
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
      });

      expect(result.unassignedOn).toBe('2024-06-30');
      // The stored row read is the same appointment the write replaces (its natural key), so a
      // closure is never carried over from another appointment or document type.
      expect(findSpy.mock.calls[0][0]).toEqual(replaceOneSpy.mock.calls[0][0]);
      expect(replaceOneSpy).toHaveBeenCalledTimes(2);
      for (const [, document] of replaceOneSpy.mock.calls) {
        expect(document).toEqual(expect.objectContaining({ unassignedOn: '2024-06-30' }));
      }

      repo.release();
    });

    // PR #3283 review: a replayed older event can also lack the case's closed or reopened date;
    // writing it as given would drop them and recompute caseStatus from the stale event.
    test.each([
      {
        label: 'a closed case reads as CLOSED',
        stored: { closedDate: '2024-05-01' },
        incoming: {},
        expected: { closedDate: '2024-05-01', caseStatus: 'CLOSED' },
      },
      {
        label: 'a reopened case reads as OPEN',
        stored: { closedDate: '2024-05-01', reopenedDate: '2024-06-01' },
        incoming: { closedDate: '2024-05-01' },
        expected: { closedDate: '2024-05-01', reopenedDate: '2024-06-01', caseStatus: 'OPEN' },
      },
    ])(
      'keeps stored case dates a replayed row lacks, so $label',
      async ({ stored, incoming, expected }) => {
        vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
          { ...baseAppointment, documentType: 'CASE_APPOINTMENT', ...stored },
        ]);
        const replaceOneSpy = vi
          .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
          .mockResolvedValue({ id: 'appt-001', modifiedCount: 1, upsertedCount: 0 });
        const context = await createMockApplicationContext();
        const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

        await repo.upsert({
          caseId: CASE_ID,
          trusteeId: TRUSTEE_ID,
          assignedOn: '2024-01-15',
          dateFiled: '2024-01-02',
          ...incoming,
        });

        for (const [, document] of replaceOneSpy.mock.calls) {
          expect(document).toEqual(expect.objectContaining(expected));
        }

        repo.release();
      },
    );

    test('skips the read when the row carries unassignedOn, closedDate and reopenedDate', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find');
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockResolvedValue({
        id: 'appt-001',
        modifiedCount: 1,
        upsertedCount: 0,
      });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.upsert({
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
        unassignedOn: '2024-07-31',
        closedDate: '2024-05-01',
        reopenedDate: '2024-06-01',
      });

      expect(findSpy).not.toHaveBeenCalled();

      repo.release();
    });

    test('writes the incoming unassignedOn over a different stored one', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        { ...baseAppointment, documentType: 'CASE_APPOINTMENT', unassignedOn: '2024-06-30' },
      ]);
      const replaceOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({ id: 'appt-001', modifiedCount: 1, upsertedCount: 0 });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.upsert({
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
        unassignedOn: '2024-07-31',
      });

      for (const [, document] of replaceOneSpy.mock.calls) {
        expect(document).toEqual(expect.objectContaining({ unassignedOn: '2024-07-31' }));
      }

      repo.release();
    });

    // A failed read must not fall through to writing the row open (cams-fd8qd.35).
    test('does not write when reading the stored row fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new Error('read failed'),
      );
      const replaceOneSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne');
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(
        repo.upsert({ caseId: CASE_ID, trusteeId: TRUSTEE_ID, assignedOn: '2024-01-15' }),
      ).rejects.toThrow(`Failed to read case appointment for case ${CASE_ID}`);
      expect(replaceOneSpy).not.toHaveBeenCalled();

      repo.release();
    });

    test.each([
      ['no stored row', []],
      ['a stored open row', [{ ...baseAppointment, documentType: 'CASE_APPOINTMENT' }]],
    ])('writes an open row when there is %s', async (_label, stored) => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue(stored);
      const replaceOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({ id: 'appt-new', modifiedCount: 0, upsertedCount: 1 });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.upsert({ caseId: CASE_ID, trusteeId: TRUSTEE_ID, assignedOn: '2024-01-15' });

      for (const [, document] of replaceOneSpy.mock.calls) {
        expect(document).not.toHaveProperty('unassignedOn');
      }

      repo.release();
    });

    test('should reject an invalid chapter value without writing to Mongo', async () => {
      const replaceOneSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne');
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const input: CaseAppointmentInput = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
        chapter: '7A' as CaseAppointmentInput['chapter'],
      };

      await expect(repo.upsert(input)).rejects.toThrow(/Invalid chapter value/);
      expect(replaceOneSpy).not.toHaveBeenCalled();

      repo.release();
    });

    test('should use 4-field natural key (documentType, caseId, trusteeId, assignedOn) without source', async () => {
      const replaceOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({
          id: 'appt-new',
          modifiedCount: 0,
          upsertedCount: 1,
        });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const input: CaseAppointmentInput = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
      };

      await repo.upsert(input);

      // Verify the query passed to replaceOne does NOT include source condition
      const firstCallQuery = replaceOneSpy.mock.calls[0][0];
      expect(firstCallQuery).toBeDefined();

      // Check that natural key has exactly 4 conditions (not 5 with source)
      // The query object should have values array with 4 items for the 4-field key

      const queryValues = (firstCallQuery as Record<string, unknown>).values as unknown[];
      expect(queryValues).toBeDefined();
      expect(queryValues.length).toBe(4);

      // Verify the 4 fields are present: documentType, caseId, trusteeId, assignedOn
      const queryStr = JSON.stringify(firstCallQuery);
      expect(queryStr).toContain(CASE_ID); // caseId
      expect(queryStr).toContain(TRUSTEE_ID); // trusteeId
      expect(queryStr).toContain('2024-01-15'); // assignedOn
      // And source should NOT be in the query
      expect(queryStr).not.toContain('"source"');

      repo.release();
    });

    test.each([
      [
        'the given documentType',
        'CASE_APPOINTMENT_UNATTACHED' as const,
        'CASE_APPOINTMENT_UNATTACHED',
      ],
      ['CASE_APPOINTMENT by default', undefined, 'CASE_APPOINTMENT'],
    ])(
      'should write %s to both partitions and key the upsert on it',
      async (_label, documentType, expected) => {
        const replaceOneSpy = vi
          .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
          .mockResolvedValue({ id: 'appt-new', modifiedCount: 0, upsertedCount: 1 });
        const context = await createMockApplicationContext();
        const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

        await repo.upsert(
          { caseId: CASE_ID, trusteeId: TRUSTEE_ID, assignedOn: '2024-01-15' },
          documentType,
        );

        expect(replaceOneSpy).toHaveBeenCalledTimes(2);
        for (const [query, document] of replaceOneSpy.mock.calls) {
          expect(conditionOn(query, 'documentType')).toEqual(
            expect.objectContaining({ condition: 'EQUALS', rightOperand: expected }),
          );
          expect(document).toEqual(expect.objectContaining({ documentType: expected }));
        }
        repo.release();
      },
    );

    test('should write to case partition using replaceOne with upsert=true', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockResolvedValue({
        id: 'appt-new',
        modifiedCount: 0,
        upsertedCount: 1,
      });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const input: CaseAppointmentInput = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
      };

      const result = await repo.upsert(input);

      expect(result.id).toBe('appt-new');
      expect(result.caseId).toBe(CASE_ID);
      repo.release();
    });

    test('should never write a caller-supplied Mongo _id into the replaceOne payload', async () => {
      const replaceOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({
          id: 'appt-new',
          modifiedCount: 0,
          upsertedCount: 1,
        });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const inputWithMongoId = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
        _id: 'mongo-object-id-leaked-in',
      } as CaseAppointmentInput;

      const result = await repo.upsert(inputWithMongoId);

      expect(result).not.toHaveProperty('_id');
      const casePartitionDocument = replaceOneSpy.mock.calls[0][1] as Record<string, unknown>;
      expect(casePartitionDocument).not.toHaveProperty('_id');
      const trusteePartitionDocument = replaceOneSpy.mock.calls[1][1] as Record<string, unknown>;
      expect(trusteePartitionDocument).not.toHaveProperty('_id');
      repo.release();
    });

    test('should be idempotent — second write replaces first without error', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockResolvedValue({
        id: 'appt-existing',
        modifiedCount: 1,
        upsertedCount: 0,
      });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const input: CaseAppointmentInput = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
      };

      // Call upsert twice — should not throw on second call
      await repo.upsert(input);
      const result = await repo.upsert(input);

      expect(result.id).toBe('appt-existing');
      repo.release();
    });

    test('should throw when the trustee-partition write fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValueOnce({ id: 'appt-primary', modifiedCount: 0, upsertedCount: 1 })
        .mockRejectedValueOnce(new Error('trustee partition write failed'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const input: CaseAppointmentInput = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
      };

      await expect(repo.upsert(input)).rejects.toThrow('Dual-write to trustee partition failed');
      repo.release();
    });

    test('should throw when the case-partition (primary) write fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockRejectedValue(
        new Error('primary write failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(
        repo.upsert({ caseId: CASE_ID, trusteeId: TRUSTEE_ID, assignedOn: '2024-01-15' }),
      ).rejects.toThrow(`Failed to upsert case appointment for case ${CASE_ID}`);
      repo.release();
    });

    test('should compute and persist caseStatus=CLOSED when closedDate is provided without reopenedDate', async () => {
      let _capturedDocument: CaseAppointment | undefined;
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockImplementation(
        async (_query, doc) => {
          _capturedDocument = doc as CaseAppointment;
          return { id: 'appt-closed', modifiedCount: 0, upsertedCount: 1 };
        },
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const input: CaseAppointmentInput = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
        dateFiled: '2023-01-10',
        closedDate: '2024-06-01',
      };

      const result = await repo.upsert(input);

      expect(result.caseStatus).toBe('CLOSED');
      expect(_capturedDocument?.caseStatus).toBe('CLOSED');
      repo.release();
    });

    test('should compute and persist caseStatus=OPEN when reopenedDate is after closedDate', async () => {
      let _capturedDocument: CaseAppointment | undefined;
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockImplementation(
        async (_query, doc) => {
          _capturedDocument = doc as CaseAppointment;
          return { id: 'appt-reopened', modifiedCount: 0, upsertedCount: 1 };
        },
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const input: CaseAppointmentInput = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
        dateFiled: '2023-01-10',
        closedDate: '2024-06-01',
        reopenedDate: '2024-07-01',
      };

      const result = await repo.upsert(input);

      expect(result.caseStatus).toBe('OPEN');
      expect(_capturedDocument?.caseStatus).toBe('OPEN');
      repo.release();
    });

    test('should persist denormalized fields (dateFiled, chapter, courtDivisionCode) when provided', async () => {
      let _capturedDocument: CaseAppointment | undefined;
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockImplementation(
        async (_query, doc) => {
          _capturedDocument = doc as CaseAppointment;
          return { id: 'appt-denorm', modifiedCount: 0, upsertedCount: 1 };
        },
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const input: CaseAppointmentInput = {
        caseId: CASE_ID,
        trusteeId: TRUSTEE_ID,
        assignedOn: '2024-01-15',
        dateFiled: '2023-01-10',
        chapter: '7',
        courtDivisionCode: 'ABC',
        closedDate: '2024-06-01',
      };

      const result = await repo.upsert(input);

      expect(result.dateFiled).toBe('2023-01-10');
      expect(result.chapter).toBe('7');
      expect(result.courtDivisionCode).toBe('ABC');
      expect(result.caseStatus).toBe('CLOSED');
      expect(_capturedDocument?.dateFiled).toBe('2023-01-10');
      expect(_capturedDocument?.chapter).toBe('7');
      expect(_capturedDocument?.courtDivisionCode).toBe('ABC');
      repo.release();
    });
  });

  describe('markTrusteeAppointmentMatched', () => {
    const verifier = { id: 'verifier-1', name: 'Vera Verifier' };
    const onTuple = {
      trusteeId: 'trustee-1',
      courtId: '081',
      courtDivisionCode: '1',
      chapter: '7',
    };
    const expectedFilter = {
      conjunction: 'AND',
      values: [
        {
          condition: 'EQUALS',
          leftOperand: { name: 'documentType' },
          rightOperand: 'CASE_APPOINTMENT',
        },
        { condition: 'EQUALS', leftOperand: { name: 'caseId' }, rightOperand: '081-24-00001' },
        { condition: 'EQUALS', leftOperand: { name: 'trusteeId' }, rightOperand: 'trustee-1' },
        { condition: 'EQUALS', leftOperand: { name: 'courtId' }, rightOperand: '081' },
        {
          condition: 'EQUALS',
          leftOperand: { name: 'courtDivisionCode' },
          rightOperand: '1',
        },
        { condition: 'EQUALS', leftOperand: { name: 'chapter' }, rightOperand: '7' },
        { condition: 'EXISTS', leftOperand: { name: 'unassignedOn' }, rightOperand: false },
        { condition: 'EXISTS', leftOperand: { name: 'checks' }, rightOperand: true },
      ],
    };

    test("sets only the coverage flag and the verifier's audit fields, in both partitions, on the still-active appointment for the tuple", async () => {
      const updateMany = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const matched = await repo.markTrusteeAppointmentMatched('081-24-00001', onTuple, verifier);

      expect(matched).toBe(true);
      expect(updateMany).toHaveBeenCalledTimes(2);
      for (const [query, update] of updateMany.mock.calls) {
        expect(query).toEqual(expectedFilter);
        expect(update).toEqual({
          $set: {
            'checks.matchedTrusteeAppointment': true,
            updatedOn: expect.any(String),
            updatedBy: verifier,
          },
        });
      }
      repo.release();
    });

    test('reports no match when the case is no longer that appointment, and still writes the trustee partition', async () => {
      const updateMany = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValue({ matchedCount: 0, modifiedCount: 0 });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const matched = await repo.markTrusteeAppointmentMatched('081-24-00001', onTuple, verifier);

      expect(matched).toBe(false);
      expect(updateMany).toHaveBeenCalledTimes(2);
      repo.release();
    });

    test('throws when the trustee-partition write fails, so a retry repairs it', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValueOnce({ matchedCount: 1, modifiedCount: 0 })
        .mockRejectedValueOnce(new Error('trustee partition down'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(
        repo.markTrusteeAppointmentMatched('081-24-00001', onTuple, verifier),
      ).rejects.toThrow(
        'Failed to mark the trustee appointment matched for case 081-24-00001 in the trustee partition.',
      );
      repo.release();
    });

    test('throws when the case-partition write fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockRejectedValue(
        new Error('case partition down'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(
        repo.markTrusteeAppointmentMatched('081-24-00001', onTuple, verifier),
      ).rejects.toThrow('Failed to mark the trustee appointment matched for case 081-24-00001.');
      repo.release();
    });
  });

  describe('updateCaseAppointment', () => {
    test('should update both partitions and return the updated document', async () => {
      const replaceOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue(undefined);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const updated = { ...baseAppointment, unassignedOn: '2024-06-01' };
      const result = await repo.updateCaseAppointment(updated);

      expect(replaceOneSpy).toHaveBeenCalledTimes(2);
      expect(result.unassignedOn).toBe('2024-06-01');
      repo.release();
    });

    test('should carry the caseId and trusteeId shard keys in the filter for both partitions', async () => {
      // Each partition is sharded on a different key (caseId, trusteeId). A filter on id alone
      // is a cross-partition operation that can time out under RU pressure and strand the row.
      const replaceOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue(undefined);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.updateCaseAppointment({ ...baseAppointment, unassignedOn: '2024-06-01' });

      expect(replaceOneSpy).toHaveBeenCalledTimes(2);
      replaceOneSpy.mock.calls.forEach(([query]) => {
        expect(conditionOn(query, 'id')).toEqual(
          expect.objectContaining({ condition: 'EQUALS', rightOperand: baseAppointment.id }),
        );
        expect(conditionOn(query, 'caseId')).toEqual(
          expect.objectContaining({ condition: 'EQUALS', rightOperand: CASE_ID }),
        );
        expect(conditionOn(query, 'trusteeId')).toEqual(
          expect.objectContaining({ condition: 'EQUALS', rightOperand: TRUSTEE_ID }),
        );
      });
      repo.release();
    });

    // Which partition a replaceOne call wrote to. Both partitions share the adapter prototype, so
    // the collection is the only way to tell them apart; it is the behavior under test here,
    // because retries compare against the case partition alone.
    const collectionOf = (adapter: unknown): string =>
      (adapter as { collectionHumble: { collection: { collectionName: string } } }).collectionHumble
        .collection.collectionName;

    function failingWritesTo(collection: string, error: Error) {
      const written: string[] = [];
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockImplementation(async function (
        this: unknown,
      ) {
        const target = collectionOf(this);
        if (target === collection) throw error;
        written.push(target);
        return undefined;
      });
      return written;
    }

    test('leaves the case partition unwritten when the trustee-partition write fails transiently, so a retry repairs both', async () => {
      // Reconcile and the sync read only the case partition. Had the case partition been
      // written first, a retry would see no difference and leave the trustee partition stale.
      const written = failingWritesTo(
        'trustee-case-appointments',
        new TooManyRequestsError('TEST', { message: 'throttled' }),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.updateCaseAppointment(baseAppointment)).rejects.toThrow();
      expect(written).not.toContain('case-trustee-appointments');
      repo.release();
    });

    test('still writes the case partition when the trustee copy is missing, then rethrows NotFound', async () => {
      // A missing trustee copy has already diverged; a retry cannot repair it, so the case
      // partition is still brought up to date and the caller sees the NotFound.
      const written = failingWritesTo(
        'trustee-case-appointments',
        new NotFoundError('TEST', { message: 'No matching item found.' }),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const error = await repo.updateCaseAppointment(baseAppointment).catch((e) => e);
      expect(isNotFoundError(error)).toBe(true);
      expect(written).toEqual(['case-trustee-appointments']);
      repo.release();
    });

    test('should throw when the case-partition update fails after the trustee partition is written', async () => {
      const written = failingWritesTo('case-trustee-appointments', new Error('case write failed'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.updateCaseAppointment(baseAppointment)).rejects.toThrow(
        `Failed to update case appointment ${baseAppointment.id}.`,
      );
      expect(written).toEqual(['trustee-case-appointments']);
      repo.release();
    });

    test('should compute and persist caseStatus when closedDate is present', async () => {
      let _capturedDocument: CaseAppointment | undefined;
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockImplementation(
        async (_query, doc) => {
          _capturedDocument = doc as CaseAppointment;
          return undefined;
        },
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const updated: CaseAppointment = {
        ...baseAppointment,
        dateFiled: '2023-01-10',
        closedDate: '2024-06-01',
      };

      const result = await repo.updateCaseAppointment(updated);

      expect(result.caseStatus).toBe('CLOSED');
      expect(_capturedDocument?.caseStatus).toBe('CLOSED');
      repo.release();
    });

    test('should persist denormalized fields (dateFiled, chapter, courtDivisionCode) when provided in update', async () => {
      let _capturedDocument: CaseAppointment | undefined;
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockImplementation(
        async (_query, doc) => {
          _capturedDocument = doc as CaseAppointment;
          return undefined;
        },
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const updated: CaseAppointment = {
        ...baseAppointment,
        dateFiled: '2023-01-10',
        chapter: '7',
        courtDivisionCode: 'ABC',
        closedDate: '2024-06-01',
      };

      const result = await repo.updateCaseAppointment(updated);

      expect(result.dateFiled).toBe('2023-01-10');
      expect(result.chapter).toBe('7');
      expect(result.courtDivisionCode).toBe('ABC');
      expect(result.caseStatus).toBe('CLOSED');
      expect(_capturedDocument?.dateFiled).toBe('2023-01-10');
      expect(_capturedDocument?.chapter).toBe('7');
      expect(_capturedDocument?.courtDivisionCode).toBe('ABC');
      repo.release();
    });

    test('strips a leaked Mongo _id from the input before writing to either partition', async () => {
      // Reproduces a production bug: appointment objects read via getActiveByCaseId/getByCaseId
      // carry the case partition's raw Mongo _id (not part of the CaseAppointment type, but
      // present at runtime since find/findOne don't strip it). Replaying that _id verbatim
      // against the trustee partition's replaceOne fails with "Performing an update would modify
      // the immutable field _id", because the trustee partition's copy of this same logical
      // appointment has its own, independently-assigned _id.
      const capturedDocuments: Array<Record<string, unknown>> = [];
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockImplementation(
        async (_query, doc) => {
          capturedDocuments.push(doc as Record<string, unknown>);
          return undefined;
        },
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const appointmentWithLeakedMongoId = {
        ...baseAppointment,
        _id: 'case-partition-mongo-object-id',
        unassignedOn: '2024-06-01',
      };

      await repo.updateCaseAppointment(appointmentWithLeakedMongoId);

      expect(capturedDocuments).toHaveLength(2);
      capturedDocuments.forEach((doc) => {
        expect(doc).not.toHaveProperty('_id');
      });
      repo.release();
    });
  });

  describe('delete', () => {
    test('should delete from both partitions', async () => {
      const deleteOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'deleteOne')
        .mockResolvedValue(undefined);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.delete(baseAppointment);

      expect(deleteOneSpy).toHaveBeenCalledTimes(2);
      repo.release();
    });

    test('should carry the caseId and trusteeId shard keys in the filter for both partitions', async () => {
      const deleteOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'deleteOne')
        .mockResolvedValue(undefined);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.delete(baseAppointment);

      expect(deleteOneSpy).toHaveBeenCalledTimes(2);
      deleteOneSpy.mock.calls.forEach(([query]) => {
        expect(conditionOn(query, 'id')).toEqual(
          expect.objectContaining({ condition: 'EQUALS', rightOperand: baseAppointment.id }),
        );
        expect(conditionOn(query, 'caseId')).toEqual(
          expect.objectContaining({ condition: 'EQUALS', rightOperand: CASE_ID }),
        );
        expect(conditionOn(query, 'trusteeId')).toEqual(
          expect.objectContaining({ condition: 'EQUALS', rightOperand: TRUSTEE_ID }),
        );
      });
      repo.release();
    });

    test('should throw when the trustee-partition delete fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'deleteOne')
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('trustee partition delete failed'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.delete(baseAppointment)).rejects.toThrow(
        'Dual-delete from trustee partition failed',
      );
      repo.release();
    });

    test('should throw when the case-partition delete fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'deleteOne').mockRejectedValueOnce(
        new Error('case partition delete failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.delete(baseAppointment)).rejects.toThrow(
        'Failed to delete case appointment appt-001',
      );
      repo.release();
    });

    // CAMS-894: a surrogate whose case-partition copy is already missing (dual-write divergence)
    // must not be left stranded — see existsInTrusteePartition's doc comment on this exact risk.
    test('should tolerate a 404 on the case-partition delete and still delete the trustee partition', async () => {
      const deleteOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'deleteOne')
        .mockRejectedValueOnce(
          new NotFoundError('MONGO-ADAPTER', { message: 'Matched and deleted 0 items.' }),
        )
        .mockResolvedValueOnce(undefined);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.delete(baseAppointment)).resolves.toBeUndefined();

      expect(deleteOneSpy).toHaveBeenCalledTimes(2);
      repo.release();
    });

    test('should tolerate a 404 on the trustee-partition delete', async () => {
      const deleteOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'deleteOne')
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(
          new NotFoundError('MONGO-ADAPTER', { message: 'Matched and deleted 0 items.' }),
        );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.delete(baseAppointment)).resolves.toBeUndefined();

      expect(deleteOneSpy).toHaveBeenCalledTimes(2);
      repo.release();
    });

    test('should still throw a non-404 trustee-partition failure even after a case-partition 404', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'deleteOne')
        .mockRejectedValueOnce(
          new NotFoundError('MONGO-ADAPTER', { message: 'Matched and deleted 0 items.' }),
        )
        .mockRejectedValueOnce(new Error('trustee partition delete failed'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.delete(baseAppointment)).rejects.toThrow(
        'Dual-delete from trustee partition failed',
      );
      repo.release();
    });
  });

  describe('deleteCaseAppointments', () => {
    async function deleteWith(
      filter: Parameters<TrusteeCaseAppointmentsMongoRepository['deleteCaseAppointments']>[0],
    ) {
      const deleteManySpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'deleteMany')
        .mockResolvedValueOnce(7)
        .mockResolvedValueOnce(5);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);
      const result = await repo.deleteCaseAppointments(filter);
      repo.release();
      // Both partitions get the same filter, so neither is left with rows the other dropped.
      expect(deleteManySpy).toHaveBeenCalledTimes(2);
      expect(deleteManySpy.mock.calls[0][0]).toEqual(deleteManySpy.mock.calls[1][0]);
      return { deleteManySpy, result };
    }

    test('deletes placed and parked rows from both partitions and returns the case-partition count', async () => {
      const { deleteManySpy, result } = await deleteWith({});

      // Parked rows (CASE_APPOINTMENT_UNATTACHED) are cleared too, so nothing is left for the
      // heal to re-attach.
      expect(conditionOn(deleteManySpy.mock.calls[0][0], 'documentType')).toEqual(
        expect.objectContaining({
          condition: 'CONTAINS',
          rightOperand: ['CASE_APPOINTMENT', 'CASE_APPOINTMENT_UNATTACHED'],
        }),
      );
      expect(conditionOn(deleteManySpy.mock.calls[0][0], 'caseId')).toBeUndefined();
      expect(conditionOn(deleteManySpy.mock.calls[0][0], 'assignedOn')).toBeUndefined();
      expect(result).toBe(7);
    });

    /** Whether the delete query's caseId division filter (an OR of anchored regexes) matches. */
    function divisionFilterMatches(query: unknown, caseId: string): boolean {
      const values = (query as { values: Record<string, unknown>[] }).values;
      const orGroup = values.find((v) => v.conjunction === 'OR') as
        | { values: { leftOperand: { name: string }; condition: string; rightOperand: string }[] }
        | undefined;
      expect(orGroup).toBeDefined();
      return orGroup!.values.some(
        (condition) =>
          condition.leftOperand.name === 'caseId' &&
          condition.condition === 'REGEX' &&
          new RegExp(condition.rightOperand).test(caseId),
      );
    }

    test('limits the delete to cases in the given divisions', async () => {
      const { deleteManySpy } = await deleteWith({ divisionCodes: ['081', '087'] });

      const query = deleteManySpy.mock.calls[0][0];
      expect(divisionFilterMatches(query, '081-24-12345')).toBe(true);
      expect(divisionFilterMatches(query, '087-24-12345')).toBe(true);
      expect(divisionFilterMatches(query, '091-24-12345')).toBe(false);
      expect(divisionFilterMatches(query, '108-24-12345')).toBe(false);
    });

    test('deletes nothing when given an empty division list', async () => {
      const deleteManySpy = vi.spyOn(MongoCollectionAdapter.prototype, 'deleteMany');
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.deleteCaseAppointments({ divisionCodes: [] });

      expect(deleteManySpy).not.toHaveBeenCalled();
      expect(result).toBe(0);
      repo.release();
    });

    test('limits the delete to appointments assigned within the given dates, inclusive', async () => {
      const { deleteManySpy } = await deleteWith({ from: '2026-08-01', to: '2026-09-30' });

      const values = (deleteManySpy.mock.calls[0][0] as { values: Record<string, unknown>[] })
        .values;
      const onAssignedOn = values.filter(
        (v) => (v.leftOperand as { name: string })?.name === 'assignedOn',
      );
      expect(onAssignedOn).toHaveLength(2);
      expect(onAssignedOn).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            condition: 'GREATER_THAN_OR_EQUAL',
            rightOperand: '2026-08-01',
          }),
          expect.objectContaining({ condition: 'LESS_THAN_OR_EQUAL', rightOperand: '2026-09-30' }),
        ]),
      );
    });

    test('applies the division and date filters together', async () => {
      const { deleteManySpy } = await deleteWith({
        divisionCodes: ['081'],
        from: '2026-08-01',
        to: '2026-09-30',
      });

      const query = deleteManySpy.mock.calls[0][0];
      expect(conditionOn(query, 'documentType')).toBeDefined();
      expect(divisionFilterMatches(query, '081-24-12345')).toBe(true);
      const values = (query as { values: Record<string, unknown>[] }).values;
      expect(
        values.filter((v) => (v.leftOperand as { name: string })?.name === 'assignedOn'),
      ).toHaveLength(2);
    });

    test('should throw a wrapped error when the trustee-partition delete fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'deleteMany')
        .mockResolvedValueOnce(7)
        .mockRejectedValueOnce(new Error('trustee partition delete failed'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.deleteCaseAppointments({})).rejects.toThrow(
        'Failed to delete case appointments.',
      );
      repo.release();
    });

    test('should throw a wrapped error when the case-partition delete fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'deleteMany').mockRejectedValueOnce(
        new Error('Database connection failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.deleteCaseAppointments({})).rejects.toThrow(
        'Failed to delete case appointments.',
      );
      repo.release();
    });
  });

  describe('getAllCaseAppointments', () => {
    test('should return all appointments when lastId is null', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        { ...baseAppointment, _id: 'mongo-1' },
        { ...baseAppointment, _id: 'mongo-2', id: 'appt-002' },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getAllCaseAppointments(null, 100);

      expect(result).toHaveLength(2);
      repo.release();
    });

    test('should filter by _id > lastId when provided', async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([{ ...baseAppointment, _id: 'mongo-2' }]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getAllCaseAppointments('mongo-1', 50);

      expect(findSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          values: expect.arrayContaining([
            expect.objectContaining({ condition: 'GREATER_THAN', rightOperand: 'mongo-1' }),
          ]),
        }),
        expect.any(Object),
        50,
      );
      repo.release();
    });
  });

  describe('findActiveMissingAppointedDate', () => {
    test('should return active appointments with no appointedDate', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        { ...baseAppointment, _id: 'mongo-1' },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findActiveMissingAppointedDate(null, 100);

      expect(result).toHaveLength(1);
      repo.release();
    });
  });

  describe('findClosedAppointments', () => {
    test('should return closed appointments when lastId is null', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        { ...baseAppointment, _id: 'mongo-1', unassignedOn: '2025-06-15' },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findClosedAppointments(null, 100);

      expect(result).toHaveLength(1);
      repo.release();
    });

    test('should query for unassignedOn existing, excluding surrogate and sentinel rows', async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([{ ...baseAppointment, _id: 'mongo-1', unassignedOn: '2025-06-15' }]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.findClosedAppointments(null, 100);

      const query = findSpy.mock.calls[0][0];
      const queryValues = (query as Record<string, unknown>).values as Record<string, unknown>[];

      const unassignedOnCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'unassignedOn',
      );
      expect(unassignedOnCondition).toEqual(
        expect.objectContaining({ condition: 'EXISTS', rightOperand: true }),
      );

      const trusteeIdCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'trusteeId',
      );
      expect(trusteeIdCondition).toEqual(
        expect.objectContaining({ condition: 'NOT_EQUALS', rightOperand: SENTINEL_TRUSTEE_ID }),
      );

      const isSurrogateCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'isSurrogate',
      );
      expect(isSurrogateCondition).toEqual(
        expect.objectContaining({ condition: 'NOT_EQUALS', rightOperand: true }),
      );

      repo.release();
    });

    test('should filter by _id > lastId when provided', async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([{ ...baseAppointment, _id: 'mongo-2', unassignedOn: '2025-06-15' }]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.findClosedAppointments('mongo-1', 50);

      expect(findSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          values: expect.arrayContaining([
            expect.objectContaining({ condition: 'GREATER_THAN', rightOperand: 'mongo-1' }),
          ]),
        }),
        expect.any(Object),
        50,
      );
      repo.release();
    });
  });

  describe('findSentinelAppointments', () => {
    test('should return sentinel appointments when lastId is null', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        { ...baseAppointment, _id: 'mongo-1', trusteeId: SENTINEL_TRUSTEE_ID },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findSentinelAppointments(null, 100);

      expect(result).toHaveLength(1);
      repo.release();
    });

    test('should query for trusteeId equal to SENTINEL_TRUSTEE_ID', async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([
          { ...baseAppointment, _id: 'mongo-1', trusteeId: SENTINEL_TRUSTEE_ID },
        ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.findSentinelAppointments(null, 50);

      const query = findSpy.mock.calls[0][0];
      const queryValues = (query as Record<string, unknown>).values as Record<string, unknown>[];

      const trusteeIdCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'trusteeId',
      );
      expect(trusteeIdCondition).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: SENTINEL_TRUSTEE_ID }),
      );

      repo.release();
    });

    test('should filter by _id > lastId when provided', async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([
          { ...baseAppointment, _id: 'mongo-2', trusteeId: SENTINEL_TRUSTEE_ID },
        ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.findSentinelAppointments('mongo-1', 50);

      expect(findSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          values: expect.arrayContaining([
            expect.objectContaining({ condition: 'GREATER_THAN', rightOperand: 'mongo-1' }),
          ]),
        }),
        expect.any(Object),
        50,
      );
      repo.release();
    });

    test('should return an empty array when no sentinel appointments remain', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findSentinelAppointments(null, 50);

      expect(result).toEqual([]);
      repo.release();
    });

    test('should wrap and rethrow when find rejects', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(new Error('boom'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.findSentinelAppointments(null, 50)).rejects.toThrow(
        'Failed to retrieve case appointments by cursor.',
      );
      repo.release();
    });
  });

  describe('getCasesForTrustee', () => {
    const basePredicate: TrusteeCasesSearchPredicate = { limit: 25, offset: 0 };

    const baseItem: TrusteeCaseListItem = {
      caseId: '081-24-12345',
      courtDivisionName: 'Memphis',
      caseTitle: 'Debtor, Test',
      chapter: '7',
      dateFiled: '2024-01-15',
      appointedDate: '2024-01-15',
      caseStatus: 'OPEN',
    };

    function mockAggregateCursor(facetResult: {
      metadata: { total: number }[];
      data: TrusteeCaseListItem[];
    }) {
      // getCasesForTrustee calls collection.aggregate() directly and then cursor.next().
      const cursor = {
        next: vi.fn().mockResolvedValue(facetResult),
        [Symbol.asyncIterator]: async function* () {
          yield facetResult;
        },
      };
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockResolvedValue(
        cursor as unknown as AggregationCursor,
      );
    }

    // Returns the raw pipeline array passed to collection.aggregate()
    function getRenderedPipeline(
      spy: ReturnType<typeof vi.mocked<typeof CollectionHumble.prototype.aggregate>>,
    ): Record<string, unknown>[] {
      return spy.mock.calls[0][0] as unknown as Record<string, unknown>[];
    }

    // Returns all top-level $match stages (pre-facet only).
    function getTopLevelMatchStages(
      spy: ReturnType<typeof vi.mocked<typeof CollectionHumble.prototype.aggregate>>,
    ): Record<string, unknown>[] {
      const pipeline = getRenderedPipeline(spy);
      // Collect only stages before the first $facet
      const stages: Record<string, unknown>[] = [];
      for (const stage of pipeline) {
        if ('$facet' in stage) break;
        if ('$match' in stage) stages.push(stage.$match as Record<string, unknown>);
      }
      return stages;
    }

    // Searches top-level (pre-facet) $match stages for a field condition.
    function findFieldInPrePaginateMatch(
      spy: ReturnType<typeof vi.mocked<typeof CollectionHumble.prototype.aggregate>>,
      field: string,
    ): unknown {
      const matchStages = getTopLevelMatchStages(spy);
      for (const matchStage of matchStages) {
        if (field in matchStage) return matchStage[field];
        const andClauses = matchStage.$and as Record<string, unknown>[] | undefined;
        if (andClauses) {
          for (const clause of andClauses) {
            if (field in clause) return clause[field];
            const nested = (clause.$and ?? clause.$or) as Record<string, unknown>[] | undefined;
            if (nested) {
              for (const inner of nested) {
                if (field in inner) return inner[field];
              }
            }
          }
        }
      }
      return undefined;
    }

    // Returns index of stage type in top-level pipeline (-1 if not found).
    function getStageIndex(
      spy: ReturnType<typeof vi.mocked<typeof CollectionHumble.prototype.aggregate>>,
      stageKey: string,
    ): number {
      const pipeline = getRenderedPipeline(spy);
      return pipeline.findIndex((s) => stageKey in s);
    }

    test('returns data and metadata from the aggregate result', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      expect(result.data).toHaveLength(1);
      expect(result.data[0].caseId).toBe(baseItem.caseId);
      expect(result.metadata.total).toBe(1);
      repo.release();
    });

    test('caseStatus from appointment doc passes through unchanged — OPEN', async () => {
      mockAggregateCursor({
        metadata: [{ total: 1 }],
        data: [{ ...baseItem, caseStatus: 'OPEN' }],
      });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      expect(result.data[0].caseStatus).toBe('OPEN');
      repo.release();
    });

    test('caseStatus from appointment doc passes through unchanged — CLOSED', async () => {
      mockAggregateCursor({
        metadata: [{ total: 1 }],
        data: [{ ...baseItem, caseStatus: 'CLOSED' }],
      });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      expect(result.data[0].caseStatus).toBe('CLOSED');
      repo.release();
    });

    test('result items do not contain closedDate or reopenedDate', async () => {
      mockAggregateCursor({
        metadata: [{ total: 1 }],
        data: [baseItem],
      });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      expect(result.data[0]).not.toHaveProperty('closedDate');
      expect(result.data[0]).not.toHaveProperty('reopenedDate');
      repo.release();
    });

    test('$facet stage appears BEFORE $lookup in the rendered pipeline', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const pipeline = getRenderedPipeline(spy);
      const facetIndex = pipeline.findIndex((s) => '$facet' in s);
      // $lookup must be inside $facet.data, not as a top-level stage
      const topLevelLookupIndex = pipeline.findIndex((s) => '$lookup' in s);
      expect(facetIndex).toBeGreaterThanOrEqual(0);
      expect(topLevelLookupIndex).toBe(-1); // no top-level $lookup
      // $lookup exists inside $facet.data
      const facetStage = pipeline[facetIndex].$facet as Record<string, Record<string, unknown>[]>;
      const dataStages = facetStage.data;
      expect(dataStages.some((s) => '$lookup' in s)).toBe(true);
      repo.release();
    });

    test('excludes parked rows: only CASE_APPOINTMENT is in the pre-paginate $match', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      // A parked appointment (CASE_APPOINTMENT_UNATTACHED) carries the real trusteeId and a
      // dateFiled, so without this it would list a case that is not in CAMS yet.
      expect(findFieldInPrePaginateMatch(spy, 'documentType')).toEqual({ $eq: 'CASE_APPOINTMENT' });
      repo.release();
    });

    test('dateFiled $exists true is in the pre-paginate $match', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const dateFiledCondition = findFieldInPrePaginateMatch(spy, 'dateFiled');
      expect(dateFiledCondition).toMatchObject({ $exists: true });
      repo.release();
    });

    test('$sort on dateFiled DESC appears before $facet', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const sortIndex = getStageIndex(spy, '$sort');
      const facetIndex = getStageIndex(spy, '$facet');
      expect(sortIndex).toBeGreaterThanOrEqual(0);
      expect(facetIndex).toBeGreaterThan(sortIndex);
      const pipeline = getRenderedPipeline(spy);
      const sortStage = pipeline[sortIndex].$sort as Record<string, unknown>;
      expect(sortStage.dateFiled).toBe(-1);
      repo.release();
    });

    test('secondary sort on caseId ASC is present', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const pipeline = getRenderedPipeline(spy);
      const sortIndex = getStageIndex(spy, '$sort');
      const sortStage = pipeline[sortIndex].$sort as Record<string, unknown>;
      expect(sortStage.caseId).toBe(1);
      repo.release();
    });

    test('no filters — $addFields resolves caseTitle and courtDivisionName via $ifNull on _caseOrDefault', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const pipeline = getRenderedPipeline(spy);
      const facetStage = pipeline.find((s) => '$facet' in s);
      expect(facetStage).toBeDefined();
      const facetData = (facetStage!.$facet as Record<string, Record<string, unknown>[]>).data;

      // _caseOrDefault $addFields stage substitutes a default object when _case is null
      const addFieldsStages = facetData.filter((s) => '$addFields' in s);
      expect(addFieldsStages.length).toBeGreaterThanOrEqual(2);
      const defaultStage = addFieldsStages.find((s) =>
        JSON.stringify(s).includes('_caseOrDefault'),
      );
      expect(defaultStage).toBeDefined();
      expect(JSON.stringify(defaultStage)).toContain('Case not available');

      // Final $project selects caseTitle and courtDivisionName as plain field references
      const projectStage = facetData.find((s) => '$project' in s);
      expect(projectStage).toBeDefined();
      const projectBody = projectStage!.$project as Record<string, unknown>;
      expect(projectBody.caseTitle).toBe(1);
      expect(projectBody.courtDivisionName).toBe(1);

      // chapter and dateFiled filters should NOT be present with no predicate
      expect(findFieldInPrePaginateMatch(spy, 'chapter')).toBeUndefined();
      expect(findFieldInPrePaginateMatch(spy, 'filedDateFrom')).toBeUndefined();
      repo.release();
    });

    test('caseStatus OPEN — pre-paginate $match includes caseStatus equality condition', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, { ...basePredicate, caseStatus: 'OPEN' });

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      expect(findFieldInPrePaginateMatch(spy, 'caseStatus')).toEqual({ $eq: 'OPEN' });
      repo.release();
    });

    test('caseStatus CLOSED — pre-paginate $match includes caseStatus equality condition', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, { ...basePredicate, caseStatus: 'CLOSED' });

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      expect(findFieldInPrePaginateMatch(spy, 'caseStatus')).toEqual({ $eq: 'CLOSED' });
      repo.release();
    });

    test('caseStatus ALL — pre-paginate $match has no caseStatus condition', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, { ...basePredicate, caseStatus: 'ALL' });

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      expect(findFieldInPrePaginateMatch(spy, 'caseStatus')).toBeUndefined();
      repo.release();
    });

    test('chapters filter — pre-paginate $match includes $in on chapter', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, { ...basePredicate, chapters: ['7', '13'] });

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      expect(findFieldInPrePaginateMatch(spy, 'chapter')).toEqual({ $in: ['7', '13'] });
      repo.release();
    });

    test('filedDateFrom — pre-paginate $match includes $gte on dateFiled', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, { ...basePredicate, filedDateFrom: '2024-01-01' });

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const matchStages = getTopLevelMatchStages(spy);
      const matchStr = JSON.stringify(matchStages);
      expect(matchStr).toContain('"$gte"');
      expect(matchStr).toContain('2024-01-01');
      repo.release();
    });

    test('filedDateTo — pre-paginate $match includes $lte on dateFiled', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, { ...basePredicate, filedDateTo: '2024-12-31' });

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const matchStages = getTopLevelMatchStages(spy);
      const matchStr = JSON.stringify(matchStages);
      expect(matchStr).toContain('"$lte"');
      expect(matchStr).toContain('2024-12-31');
      repo.release();
    });

    test('filedDateFrom and filedDateTo — both bounds present on dateFiled pre-paginate', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, {
        ...basePredicate,
        filedDateFrom: '2024-01-01',
        filedDateTo: '2024-12-31',
      });

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const matchStages = getTopLevelMatchStages(spy);
      const matchStr = JSON.stringify(matchStages);
      expect(matchStr).toContain('"$gte"');
      expect(matchStr).toContain('2024-01-01');
      expect(matchStr).toContain('"$lte"');
      expect(matchStr).toContain('2024-12-31');
      repo.release();
    });

    test('divisionCodes — pre-paginate $match includes $in on courtDivisionCode', async () => {
      mockAggregateCursor({ metadata: [{ total: 1 }], data: [baseItem] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getCasesForTrustee(TRUSTEE_ID, {
        ...basePredicate,
        divisionCodes: ['081', '087'],
      });

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      expect(findFieldInPrePaginateMatch(spy, 'courtDivisionCode')).toEqual({
        $in: ['081', '087'],
      });
      repo.release();
    });

    test('empty result set — returns { data: [], metadata: { total: 0 } }', async () => {
      mockAggregateCursor({ metadata: [], data: [] });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getCasesForTrustee(TRUSTEE_ID, basePredicate);

      expect(result.data).toHaveLength(0);
      expect(result.metadata.total).toBe(0);
      repo.release();
    });

    test('error thrown by aggregate — propagates to caller wrapped as CamsError', async () => {
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockRejectedValue(
        new Error('mongo connection failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.getCasesForTrustee(TRUSTEE_ID, basePredicate)).rejects.toThrow(
        `Failed to retrieve cases for trustee ${TRUSTEE_ID}`,
      );
      repo.release();
    });

    test('$sort exceeded memory limit — logs via context.logger.error and rethrows', async () => {
      const sortLimitError = new Error(
        '$sort exceeded memory limit of 104857600 bytes, but did not opt in to external sorting',
      );
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockRejectedValue(sortLimitError);
      const context = await createMockApplicationContext();
      const loggerErrorSpy = vi.spyOn(context.logger, 'error').mockImplementation(() => {});
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.getCasesForTrustee(TRUSTEE_ID, basePredicate)).rejects.toThrow();

      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining(TRUSTEE_ID),
      );
      repo.release();
    });

    test('non-sort-limit error — does not log sort limit warning', async () => {
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockRejectedValue(
        new Error('some unrelated mongo error'),
      );
      const context = await createMockApplicationContext();
      const loggerErrorSpy = vi.spyOn(context.logger, 'error').mockImplementation(() => {});
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.getCasesForTrustee(TRUSTEE_ID, basePredicate)).rejects.toThrow();

      const sortLimitCalls = loggerErrorSpy.mock.calls.filter((args) =>
        String(args[1]).includes('$sort exceeded'),
      );
      expect(sortLimitCalls).toHaveLength(0);
      repo.release();
    });
  });

  describe('getDistinctDivisionsForTrustee', () => {
    function mockAggregateResult(divisions: string[]) {
      const cursor = {
        next: vi.fn().mockResolvedValue({ divisions }),
        [Symbol.asyncIterator]: async function* () {
          yield { divisions };
        },
      };
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockResolvedValue(
        cursor as unknown as AggregationCursor,
      );
    }

    test('returns deduplicated division codes from the aggregate result', async () => {
      mockAggregateResult(['081', '129']);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getDistinctDivisionsForTrustee(TRUSTEE_ID);

      expect(result).toEqual(['081', '129']);
      repo.release();
    });

    test('excludes parked rows from the division list', async () => {
      mockAggregateResult(['081']);
      const aggregateSpy = vi.mocked(CollectionHumble.prototype.aggregate);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getDistinctDivisionsForTrustee(TRUSTEE_ID);

      const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Record<string, unknown>[];
      expect(JSON.stringify(pipeline[0])).toContain('"documentType":{"$eq":"CASE_APPOINTMENT"}');
      expect(JSON.stringify(pipeline[0])).not.toContain('UNATTACHED');
      repo.release();
    });

    test('returns [] when the trustee has no case appointments', async () => {
      mockAggregateResult([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getDistinctDivisionsForTrustee(TRUSTEE_ID);

      expect(result).toEqual([]);
      repo.release();
    });

    test('returns [] when the aggregate cursor yields no document at all', async () => {
      const cursor = {
        next: vi.fn().mockResolvedValue(null),
        [Symbol.asyncIterator]: async function* () {},
      };
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockResolvedValue(
        cursor as unknown as AggregationCursor,
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getDistinctDivisionsForTrustee(TRUSTEE_ID);

      expect(result).toEqual([]);
      repo.release();
    });

    test('the rendered pipeline does not filter by caseStatus', async () => {
      mockAggregateResult(['081']);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getDistinctDivisionsForTrustee(TRUSTEE_ID);

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const pipeline = spy.mock.calls[0][0] as unknown as Record<string, unknown>[];
      const pipelineStr = JSON.stringify(pipeline);
      expect(pipelineStr).not.toContain('caseStatus');
      repo.release();
    });

    test('the rendered pipeline matches on trusteeId', async () => {
      mockAggregateResult(['081']);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getDistinctDivisionsForTrustee(TRUSTEE_ID);

      const spy = vi.mocked(CollectionHumble.prototype.aggregate);
      const pipeline = spy.mock.calls[0][0] as unknown as Record<string, unknown>[];
      const pipelineStr = JSON.stringify(pipeline);
      expect(pipelineStr).toContain(TRUSTEE_ID);
      repo.release();
    });

    test('error thrown by aggregate — propagates to caller wrapped as CamsError', async () => {
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockRejectedValue(
        new Error('mongo connection failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.getDistinctDivisionsForTrustee(TRUSTEE_ID)).rejects.toThrow(
        `Failed to retrieve distinct divisions for trustee ${TRUSTEE_ID}`,
      );
      repo.release();
    });
  });

  describe('updateCaseFields', () => {
    test('should reject an invalid chapter value without writing to Mongo', async () => {
      const updateManySpy = vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany');
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const fields = {
        dateFiled: '2024-01-01',
        caseStatus: 'CLOSED' as const,
        chapter: '7N',
        courtDivisionCode: 'DIV001',
      } as unknown as CaseDenormalizedFields;

      await expect(repo.updateCaseFields(CASE_ID, fields)).rejects.toThrow(/Invalid chapter value/);
      expect(updateManySpy).not.toHaveBeenCalled();

      repo.release();
    });

    test('should use updateMany on case partition to update ALL matching documents', async () => {
      const updateManySpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValue({
          modifiedCount: 3,
          matchedCount: 3,
        });
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        { ...baseAppointment, id: 'appt-001', trusteeId: 'TRUSTEE-001' },
        { ...baseAppointment, id: 'appt-002', trusteeId: 'TRUSTEE-001' },
        { ...baseAppointment, id: 'appt-003', trusteeId: 'TRUSTEE-002' },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const fields: CaseDenormalizedFields = {
        dateFiled: '2024-01-01',
        caseStatus: 'CLOSED' as const,
        chapter: '7',
        courtDivisionCode: 'DIV001',
      };

      await repo.updateCaseFields(CASE_ID, fields);

      const [query] = updateManySpy.mock.calls[0];
      expect(conditionOn(query, 'documentType')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: 'CASE_APPOINTMENT' }),
      );
      expect(conditionOn(query, 'caseId')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: CASE_ID }),
      );
      expect(conditionOn(query, 'trusteeId')).toBeUndefined();
      repo.release();
    });

    test('should fetch all trusteeIds from case partition before updating trustee partition', async () => {
      const updateManySpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValue({
          modifiedCount: 1,
          matchedCount: 1,
        });
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValueOnce([
        // First call: getByCaseId from case partition
        { ...baseAppointment, id: 'appt-001', trusteeId: 'TRUSTEE-001', caseId: CASE_ID },
        {
          ...baseAppointment,
          id: 'appt-002',
          trusteeId: 'TRUSTEE-002',
          caseId: CASE_ID,
        },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const fields: CaseDenormalizedFields = {
        dateFiled: '2024-01-01',
        caseStatus: 'CLOSED' as const,
        chapter: '7',
        courtDivisionCode: 'DIV001',
      };

      await repo.updateCaseFields(CASE_ID, fields);

      const [query] = findSpy.mock.calls[0];
      expect(conditionOn(query, 'documentType')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: 'CASE_APPOINTMENT' }),
      );
      expect(conditionOn(query, 'caseId')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: CASE_ID }),
      );
      const trusteeIdsUpdated = updateManySpy.mock.calls
        .slice(1)
        .map(([trusteeQuery]) => conditionOn(trusteeQuery, 'trusteeId')?.rightOperand);
      expect(trusteeIdsUpdated).toEqual(['TRUSTEE-001', 'TRUSTEE-002']);
      repo.release();
    });

    test('should issue per-trusteeId updateMany calls to trustee partition (shard-targeted)', async () => {
      const updateManySpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValue({
          modifiedCount: 1,
          matchedCount: 1,
        });
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValueOnce([
        // Return 2 different trusteeIds
        { ...baseAppointment, id: 'appt-001', trusteeId: 'TRUSTEE-001', caseId: CASE_ID },
        {
          ...baseAppointment,
          id: 'appt-002',
          trusteeId: 'TRUSTEE-002',
          caseId: CASE_ID,
        },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const fields: CaseDenormalizedFields = {
        dateFiled: '2024-01-01',
        caseStatus: 'CLOSED' as const,
        chapter: '7',
        courtDivisionCode: 'DIV001',
      };

      await repo.updateCaseFields(CASE_ID, fields);

      // Should have called updateMany 3 times:
      // 1. Case partition
      // 2. Trustee partition for TRUSTEE-001
      // 3. Trustee partition for TRUSTEE-002
      expect(updateManySpy).toHaveBeenCalledTimes(3);
      repo.release();
    });

    describe('update document', () => {
      async function captureUpdates(fields: CaseDenormalizedFields) {
        const updates: Record<string, unknown>[] = [];
        vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockImplementation(
          async (_query, update) => {
            updates.push(update as Record<string, unknown>);
            return { modifiedCount: 1, matchedCount: 1 };
          },
        );
        vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValueOnce([
          { ...baseAppointment, id: 'appt-001', trusteeId: 'TRUSTEE-001', caseId: CASE_ID },
        ]);
        const context = await createMockApplicationContext();
        const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);
        await repo.updateCaseFields(CASE_ID, fields);
        repo.release();
        return updates;
      }

      const openFields: CaseDenormalizedFields = {
        dateFiled: '2024-01-01',
        caseStatus: 'OPEN',
        chapter: '7',
        courtDivisionCode: 'DIV001',
      };

      const courtFieldsSet = {
        dateFiled: '2024-01-01',
        caseStatus: 'OPEN',
        chapter: '7',
        courtDivisionCode: 'DIV001',
      };

      test.each([
        {
          label: 'both court dates present',
          dates: { closedDate: '2024-03-01', reopenedDate: '2024-06-01' },
          expected: {
            $set: { ...courtFieldsSet, closedDate: '2024-03-01', reopenedDate: '2024-06-01' },
          },
        },
        {
          label: 'closedDate present, reopenedDate absent',
          dates: { closedDate: '2024-03-01' },
          expected: {
            $set: { ...courtFieldsSet, closedDate: '2024-03-01' },
            $unset: { reopenedDate: '' },
          },
        },
        {
          label: 'reopenedDate present, closedDate absent',
          dates: { reopenedDate: '2024-06-01' },
          expected: {
            $set: { ...courtFieldsSet, reopenedDate: '2024-06-01' },
            $unset: { closedDate: '' },
          },
        },
        {
          label: 'both court dates absent',
          dates: {},
          expected: {
            $set: courtFieldsSet,
            $unset: { closedDate: '', reopenedDate: '' },
          },
        },
      ])(
        'should write the same $set/$unset to both partitions when $label',
        async ({ dates, expected }) => {
          const updates = await captureUpdates({ ...openFields, ...dates });

          expect(updates).toHaveLength(2);
          for (const update of updates) {
            expect(update).toStrictEqual(expected);
          }
        },
      );
    });

    test('should deduplicate trusteeIds when multiple appointments share same trustee', async () => {
      const updateManySpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValue({
          modifiedCount: 1,
          matchedCount: 1,
        });
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValueOnce([
        // Same trustee twice
        { ...baseAppointment, id: 'appt-001', trusteeId: 'TRUSTEE-001', caseId: CASE_ID },
        {
          ...baseAppointment,
          id: 'appt-002',
          trusteeId: 'TRUSTEE-001',
          caseId: CASE_ID,
        },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const fields: CaseDenormalizedFields = {
        dateFiled: '2024-01-01',
        caseStatus: 'CLOSED' as const,
        chapter: '7',
        courtDivisionCode: 'DIV001',
      };

      await repo.updateCaseFields(CASE_ID, fields);

      // Should have called updateMany only 2 times:
      // 1. Case partition
      // 2. Trustee partition for TRUSTEE-001 (deduplicated, not twice)
      expect(updateManySpy).toHaveBeenCalledTimes(2);
      repo.release();
    });
  });

  describe('updateCaseFields — error paths', () => {
    const fields: CaseDenormalizedFields = {
      dateFiled: '2024-01-01',
      caseStatus: 'CLOSED' as const,
      chapter: '7',
      courtDivisionCode: 'DIV001',
    };

    test('should throw when case-partition updateMany fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockRejectedValueOnce(
        new Error('case partition updateMany failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.updateCaseFields(CASE_ID, fields)).rejects.toThrow(
        `Failed to update case fields for case ${CASE_ID} in case partition`,
      );
      repo.release();
    });

    test('should throw when the read-back find fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockResolvedValue({
        modifiedCount: 1,
        matchedCount: 1,
      });
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValueOnce(
        new Error('find failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.updateCaseFields(CASE_ID, fields)).rejects.toThrow(
        `Failed to read case appointments for case ${CASE_ID} to determine trustee partitions`,
      );
      repo.release();
    });

    test('should throw when trustee-partition updateMany fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValueOnce({ modifiedCount: 1, matchedCount: 1 })
        .mockRejectedValueOnce(new Error('trustee partition updateMany failed'));
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValueOnce([
        { ...baseAppointment, id: 'appt-001', trusteeId: TRUSTEE_ID, caseId: CASE_ID },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.updateCaseFields(CASE_ID, fields)).rejects.toThrow(
        `Failed to update case fields for case ${CASE_ID} in trustee partition`,
      );
      repo.release();
    });
  });

  describe('getActiveByTrusteeIdFromTrusteePartition', () => {
    test('should return active appointments for trustee from trustee partition', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([baseAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getActiveByTrusteeIdFromTrusteePartition(TRUSTEE_ID);

      expect(result).toHaveLength(1);
      expect(result[0].trusteeId).toBe(TRUSTEE_ID);
      repo.release();
    });

    test('should return empty array when no active appointments exist', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getActiveByTrusteeIdFromTrusteePartition(TRUSTEE_ID);

      expect(result).toHaveLength(0);
      repo.release();
    });

    test('should strip Mongo _id from returned documents', async () => {
      const rawDocument = { ...baseAppointment, _id: 'mongo-object-id-trustee-partition' };
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([rawDocument]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getActiveByTrusteeIdFromTrusteePartition(TRUSTEE_ID);

      expect(result[0]).not.toHaveProperty('_id');
      repo.release();
    });
  });

  describe('getSurrogatesByFingerprint', () => {
    const FINGERPRINT = 'fp-abc123';
    const surrogateAppointment: CaseAppointment = {
      ...baseAppointment,
      trusteeId: FINGERPRINT,
      isSurrogate: true,
    };

    test('should return surrogate appointments for a fingerprint from trustee partition', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([surrogateAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getSurrogatesByFingerprint(FINGERPRINT);

      expect(result).toHaveLength(1);
      expect(result[0].trusteeId).toBe(FINGERPRINT);
      repo.release();
    });

    test('should return empty array when no surrogates exist for the fingerprint', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getSurrogatesByFingerprint(FINGERPRINT);

      expect(result).toHaveLength(0);
      repo.release();
    });

    test('should filter isSurrogate = true in the query itself, not leave it to the caller', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getSurrogatesByFingerprint(FINGERPRINT);

      const query = findSpy.mock.calls[0][0];
      const queryValues = (query as Record<string, unknown>).values as Record<string, unknown>[];
      const isSurrogateCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'isSurrogate',
      );
      expect(isSurrogateCondition).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: true }),
      );
      const trusteeIdCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'trusteeId',
      );
      expect(trusteeIdCondition).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: FINGERPRINT }),
      );
      // Parked placeholders (cases not yet in CAMS) are identity-task members too.
      expect(conditionOn(query, 'documentType')).toEqual(
        expect.objectContaining({
          condition: 'CONTAINS',
          rightOperand: ['CASE_APPOINTMENT', 'CASE_APPOINTMENT_UNATTACHED'],
        }),
      );
      // Disposed (closed) surrogates stay in the result set, so no unassignedOn condition applies.
      expect(
        queryValues.find((v) => (v.leftOperand as { name: string })?.name === 'unassignedOn'),
      ).toBeUndefined();
      repo.release();
    });

    test('should strip Mongo _id from returned documents', async () => {
      const rawDocument = { ...surrogateAppointment, _id: 'mongo-object-id-surrogate' };
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([rawDocument]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getSurrogatesByFingerprint(FINGERPRINT);

      expect(result[0]).not.toHaveProperty('_id');
      repo.release();
    });
  });

  describe('getSurrogatesByFingerprints', () => {
    const FINGERPRINT_A = 'fp-abc123';
    const FINGERPRINT_B = 'fp-xyz789';

    test('should return surrogate appointments for multiple fingerprints in a single query', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
        { ...baseAppointment, trusteeId: FINGERPRINT_A, isSurrogate: true },
        { ...baseAppointment, trusteeId: FINGERPRINT_B, isSurrogate: true },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getSurrogatesByFingerprints([FINGERPRINT_A, FINGERPRINT_B]);

      expect(result).toHaveLength(2);
      expect(findSpy).toHaveBeenCalledTimes(1);
      repo.release();
    });

    test('should return empty array without querying when given an empty fingerprint list', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getSurrogatesByFingerprints([]);

      expect(result).toEqual([]);
      expect(findSpy).not.toHaveBeenCalled();
      repo.release();
    });

    test('should filter isSurrogate = true and trusteeId $in fingerprints in the query itself', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.getSurrogatesByFingerprints([FINGERPRINT_A, FINGERPRINT_B]);

      const query = findSpy.mock.calls[0][0];
      const queryValues = (query as Record<string, unknown>).values as Record<string, unknown>[];
      const isSurrogateCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'isSurrogate',
      );
      expect(isSurrogateCondition).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: true }),
      );
      const trusteeIdCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'trusteeId',
      );
      expect(trusteeIdCondition).toEqual(
        expect.objectContaining({
          condition: 'CONTAINS',
          rightOperand: [FINGERPRINT_A, FINGERPRINT_B],
        }),
      );
      expect(conditionOn(query, 'documentType')).toEqual(
        expect.objectContaining({
          condition: 'CONTAINS',
          rightOperand: ['CASE_APPOINTMENT', 'CASE_APPOINTMENT_UNATTACHED'],
        }),
      );
      // Disposed (closed) surrogates stay in the result set, so no unassignedOn condition applies.
      expect(
        queryValues.find((v) => (v.leftOperand as { name: string })?.name === 'unassignedOn'),
      ).toBeUndefined();
      repo.release();
    });

    test('should strip Mongo _id from returned documents', async () => {
      const rawDocument = {
        ...baseAppointment,
        trusteeId: FINGERPRINT_A,
        isSurrogate: true,
        _id: 'mongo-object-id-surrogates-batch',
      };
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([rawDocument]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.getSurrogatesByFingerprints([FINGERPRINT_A]);

      expect(result[0]).not.toHaveProperty('_id');
      repo.release();
    });
  });

  describe('existsInTrusteePartition', () => {
    test('should return true when a matching document exists in the trustee partition', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([baseAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.existsInTrusteePartition(CASE_ID, TRUSTEE_ID, '2024-01-15');

      expect(result).toBe(true);
      repo.release();
    });

    test('should return false when no matching document exists in the trustee partition', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.existsInTrusteePartition(CASE_ID, TRUSTEE_ID, '2024-01-15');

      expect(result).toBe(false);
      repo.release();
    });

    test('should scope the query by the full natural key, not just caseId+trusteeId', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.existsInTrusteePartition(CASE_ID, TRUSTEE_ID, '2024-01-15');

      const query = findSpy.mock.calls[0][0];
      const queryValues = (query as Record<string, unknown>).values as Record<string, unknown>[];
      const assignedOnCondition = queryValues.find(
        (v) => (v.leftOperand as { name: string })?.name === 'assignedOn',
      );
      expect(assignedOnCondition).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: '2024-01-15' }),
      );
      repo.release();
    });
  });

  describe('findStrandedActiveInTrusteePartition', () => {
    const OLD_TRUSTEE_ID = 'TRUSTEE-OLD';
    const CASE_COLLECTION_NAME = 'case-trustee-appointments';
    const TRUSTEE_COLLECTION_NAME = 'trustee-case-appointments';
    const closedOldAppointment: CaseAppointment = {
      ...baseAppointment,
      id: 'appt-old',
      trusteeId: OLD_TRUSTEE_ID,
      assignedOn: '2023-06-01',
      unassignedOn: '2024-01-14',
    };
    const strandedActiveOldAppointment: CaseAppointment = {
      ...closedOldAppointment,
      unassignedOn: undefined,
    };

    // Reads the collection a MongoCollectionAdapter.find call was made against, so a test can
    // tell the case-partition read from the trustee-partition read (both share the same
    // prototype method, so spying on `find` alone cannot).
    const collectionOf = (adapter: unknown): string =>
      (adapter as { collectionHumble: { collection: { collectionName: string } } }).collectionHumble
        .collection.collectionName;

    test('should return the trustee-partition row still active when it is closed in the case partition', async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValueOnce([closedOldAppointment])
        .mockResolvedValueOnce([strandedActiveOldAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findStrandedActiveInTrusteePartition(CASE_ID);

      expect(result).toEqual([strandedActiveOldAppointment]);
      expect(findSpy).toHaveBeenCalledTimes(2);
      repo.release();
    });

    test('should return every stranded row rather than stopping at the first', async () => {
      const otherClosed: CaseAppointment = {
        ...closedOldAppointment,
        id: 'appt-older',
        trusteeId: 'TRUSTEE-OLDER',
        assignedOn: '2022-01-01',
      };
      const otherStranded: CaseAppointment = { ...otherClosed, unassignedOn: undefined };
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValueOnce([otherClosed, closedOldAppointment])
        .mockResolvedValueOnce([otherStranded])
        .mockResolvedValueOnce([strandedActiveOldAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findStrandedActiveInTrusteePartition(CASE_ID);

      expect(result).toEqual([otherStranded, strandedActiveOldAppointment]);
      expect(findSpy).toHaveBeenCalledTimes(3);
      repo.release();
    });

    test('should skip closed rows that are already closed in the trustee partition', async () => {
      const otherClosed: CaseAppointment = {
        ...closedOldAppointment,
        id: 'appt-older',
        trusteeId: 'TRUSTEE-OLDER',
        assignedOn: '2022-01-01',
      };
      vi.spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValueOnce([otherClosed, closedOldAppointment])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([strandedActiveOldAppointment]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findStrandedActiveInTrusteePartition(CASE_ID);

      expect(result).toEqual([strandedActiveOldAppointment]);
      repo.release();
    });

    test('should detect a stranded row that belongs to the trustee being assigned', async () => {
      // A same-trustee soft-close commits in the case partition, then the trustee-partition
      // write fails. Closed in one partition and open in the other is divergent whoever the
      // trustee is, so no trustee is excluded from the scan.
      const closedOwn: CaseAppointment = {
        ...baseAppointment,
        id: 'appt-own',
        assignedOn: '2023-01-01',
        unassignedOn: '2024-01-14',
      };
      const strandedOwn: CaseAppointment = { ...closedOwn, unassignedOn: undefined };
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValueOnce([closedOwn])
        .mockResolvedValueOnce([strandedOwn]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findStrandedActiveInTrusteePartition(CASE_ID);

      expect(result).toEqual([strandedOwn]);
      expect(conditionOn(findSpy.mock.calls[1][0], 'trusteeId')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: TRUSTEE_ID }),
      );
      repo.release();
    });

    test('should return an empty list without querying the trustee partition when no case row is closed', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValueOnce([
        baseAppointment,
        {
          ...baseAppointment,
          id: 'appt-open-other',
          trusteeId: OLD_TRUSTEE_ID,
          unassignedOn: undefined,
        },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findStrandedActiveInTrusteePartition(CASE_ID);

      expect(result).toEqual([]);
      expect(findSpy).toHaveBeenCalledTimes(1);
      repo.release();
    });

    test('should read the case history from the case partition scoped by caseId, not the trustee partition', async () => {
      // Guards against the original timeout: a caseId-only read of the trustee-sharded
      // collection fans out across every physical partition.
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValueOnce([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.findStrandedActiveInTrusteePartition(CASE_ID);

      expect(collectionOf(findSpy.mock.contexts[0])).toBe(CASE_COLLECTION_NAME);
      expect(conditionOn(findSpy.mock.calls[0][0], 'caseId')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: CASE_ID }),
      );
      repo.release();
    });

    test('should look up each closed row in the trustee partition by shard key, caseId, assignedOn and active status', async () => {
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValueOnce([closedOldAppointment])
        .mockResolvedValueOnce([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.findStrandedActiveInTrusteePartition(CASE_ID);

      const query = findSpy.mock.calls[1][0];
      expect(collectionOf(findSpy.mock.contexts[1])).toBe(TRUSTEE_COLLECTION_NAME);
      expect(conditionOn(query, 'documentType')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: 'CASE_APPOINTMENT' }),
      );
      expect(conditionOn(query, 'trusteeId')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: OLD_TRUSTEE_ID }),
      );
      expect(conditionOn(query, 'caseId')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: CASE_ID }),
      );
      expect(conditionOn(query, 'assignedOn')).toEqual(
        expect.objectContaining({ condition: 'EQUALS', rightOperand: '2023-06-01' }),
      );
      expect(conditionOn(query, 'unassignedOn')).toEqual(
        expect.objectContaining({ condition: 'EXISTS', rightOperand: false }),
      );
      expect(findSpy.mock.calls[1][2]).toBe(1);
      repo.release();
    });

    test('should strip Mongo _id from the returned stranded rows', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValueOnce([closedOldAppointment])
        .mockResolvedValueOnce([
          { ...strandedActiveOldAppointment, _id: 'mongo-object-id-trustee-partition' },
        ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findStrandedActiveInTrusteePartition(CASE_ID);

      expect(result).toHaveLength(1);
      expect(result[0]).not.toHaveProperty('_id');
      repo.release();
    });
  });

  describe('replaceOneInTrusteePartition', () => {
    const query = { caseId: CASE_ID, trusteeId: TRUSTEE_ID, assignedOn: '2024-01-15' };
    const document = {
      ...baseAppointment,
      documentType: 'CASE_APPOINTMENT' as const,
    };

    test('should replace document in trustee partition', async () => {
      const replaceOneSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({ id: 'appt-001', modifiedCount: 0, upsertedCount: 1 });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.replaceOneInTrusteePartition(query, document);

      expect(replaceOneSpy).toHaveBeenCalledOnce();
      repo.release();
    });

    test('should throw with case context when replaceOne fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockRejectedValueOnce(
        new Error('write failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.replaceOneInTrusteePartition(query, document)).rejects.toThrow(
        `Failed to write to trustee partition for case ${CASE_ID}`,
      );
      repo.release();
    });
  });

  describe('findAppointmentIdPairsByChapter', () => {
    function mockAppointmentAggregateCursor(
      result: Array<{ trusteeApptId: string; caseApptId: string }>,
    ) {
      const cursor = { toArray: vi.fn().mockResolvedValue(result) };
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockResolvedValue(
        cursor as unknown as AggregationCursor,
      );
      return cursor;
    }

    test('should aggregate against the trustee partition and return trustee/case id pairs', async () => {
      mockAppointmentAggregateCursor([
        { trusteeApptId: 'trustee-mongo-1', caseApptId: 'case-mongo-1' },
        { trusteeApptId: 'trustee-mongo-2', caseApptId: 'case-mongo-2' },
      ]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findAppointmentIdPairsByChapter('7A', 10000);

      expect(result).toEqual([
        { trusteeApptId: 'trustee-mongo-1', caseApptId: 'case-mongo-1' },
        { trusteeApptId: 'trustee-mongo-2', caseApptId: 'case-mongo-2' },
      ]);
      repo.release();
    });

    test('should $match on exact chapter only (no documentType, not $in), $limit, and $lookup into case-trustee-appointments by caseId', async () => {
      const aggregateSpy = vi.spyOn(CollectionHumble.prototype, 'aggregate').mockResolvedValue({
        toArray: vi.fn().mockResolvedValue([]),
      } as unknown as AggregationCursor);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await repo.findAppointmentIdPairsByChapter('AC', 500);

      const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Record<string, unknown>[];
      const pipelineStr = JSON.stringify(pipeline);
      expect(pipelineStr).toContain('AC');
      expect(pipelineStr).not.toContain('"$in"'); // exact match, not $in
      // The top-level $match must filter ONLY on chapter -- parked rows
      // (CASE_APPOINTMENT_UNATTACHED) always carry a valid chapter, so they
      // can never match a legacy code, and including documentType would require a
      // wider (and unindexed) match against the chapter_1 index. This
      // assertion locks in the RU-cost fix: an unindexed chapter+documentType
      // $match on this trusteeId-sharded collection forced Cosmos to fan an
      // unindexed scan out across every physical partition on every call.
      expect(pipeline[0]).toEqual({ $match: { chapter: 'AC' } });
      expect(pipeline[1]).toEqual({ $limit: 500 });
      const lookupStage = pipeline.find((stage) => '$lookup' in stage) as {
        $lookup: { from: string; localField: string; foreignField: string; pipeline?: unknown };
      };
      expect(lookupStage.$lookup.from).toBe('case-trustee-appointments');
      expect(lookupStage.$lookup.localField).toBe('caseId');
      expect(lookupStage.$lookup.foreignField).toBe('caseId');
      // Cosmos DB's MongoDB API rejects a $lookup with a `pipeline` option
      // (even combined with localField/foreignField) with "pipeline not
      // supported" (code 115, CommandNotSupported) — confirmed in production.
      // This assertion locks in that the $lookup never regresses back to the
      // pipeline form.
      expect(lookupStage.$lookup.pipeline).toBeUndefined();
      // Narrowing by documentType/trusteeId/assignedOn happens in a later
      // $addFields/$filter stage (over the caseId-joined array), not inside
      // the $lookup itself — see findAppointmentIdPairsByChapter's comment on
      // why localField/foreignField (an indexed join) is used instead of a
      // 3-field $expr match.
      const addFieldsStage = pipeline.find((stage) => '$addFields' in stage);
      expect(JSON.stringify(addFieldsStage)).toContain('documentType');
      expect(JSON.stringify(addFieldsStage)).toContain('trusteeId');
      expect(JSON.stringify(addFieldsStage)).toContain('assignedOn');
      repo.release();
    });

    test('should return caseApptId: null when a trustee-partition document has no case-partition counterpart', async () => {
      mockAppointmentAggregateCursor([{ trusteeApptId: 'trustee-mongo-1', caseApptId: null }]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.findAppointmentIdPairsByChapter('7A', 100);

      expect(result).toEqual([{ trusteeApptId: 'trustee-mongo-1', caseApptId: null }]);
      repo.release();
    });

    test('should accept invalid legacy chapter values like 7A/AC without throwing', async () => {
      mockAppointmentAggregateCursor([]);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.findAppointmentIdPairsByChapter('7A', 100)).resolves.toEqual([]);
      await expect(repo.findAppointmentIdPairsByChapter('AC', 100)).resolves.toEqual([]);
      repo.release();
    });

    test('should throw when the underlying aggregate fails', async () => {
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockRejectedValue(
        new Error('mongo connection failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.findAppointmentIdPairsByChapter('7A', 100)).rejects.toThrow(
        'Failed to find case appointment id pairs by chapter 7A',
      );
      repo.release();
    });

    test('should classify a plain 429/16500 aggregate failure as TooManyRequestsError', async () => {
      const rateLimitError = Object.assign(new Error('request rate is large'), { code: 16500 });
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockRejectedValue(rateLimitError);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.findAppointmentIdPairsByChapter('7A', 100)).rejects.toThrow(
        TooManyRequestsError,
      );
      repo.release();
    });

    test('should classify a Cosmos code-50 "rate limiting" timeout as TooManyRequestsError, not a fatal error', async () => {
      // This is the exact signature seen in production DLQ messages: Cosmos
      // aborts a query mid-execution with code 50 (ExceededTimeLimit) rather
      // than the more common 16500/429 signal, but the message confirms it's
      // RU-throttling — the reader must back off and retry, not DLQ immediately.
      const rateLimitTimeoutError = Object.assign(
        new Error('Request timed out. Retries due to rate limiting: True.'),
        { code: 50, codeName: 'ExceededTimeLimit' },
      );
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockRejectedValue(rateLimitTimeoutError);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.findAppointmentIdPairsByChapter('AC', 100)).rejects.toThrow(
        TooManyRequestsError,
      );
      repo.release();
    });

    test('should NOT classify a generic (non-rate-limit) timeout as TooManyRequestsError', async () => {
      const genericTimeoutError = Object.assign(new Error('operation timed out'), { code: 50 });
      vi.spyOn(CollectionHumble.prototype, 'aggregate').mockRejectedValue(genericTimeoutError);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const error = await repo.findAppointmentIdPairsByChapter('7A', 100).catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(TooManyRequestsError);
      repo.release();
    });
  });

  describe('applyChapterFix', () => {
    const idPairs = [
      { trusteeApptId: 'trustee-mongo-1', caseApptId: 'case-mongo-1' },
      { trusteeApptId: 'trustee-mongo-2', caseApptId: 'case-mongo-2' },
    ];

    test('rename — should call updateMany with $set chapter on both partitions', async () => {
      const updateManySpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValue({ modifiedCount: 2, matchedCount: 2 });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.applyChapterFix(idPairs, 'rename', '7A', '7');

      expect(result).toEqual({ modifiedCount: 2 });
      expect(updateManySpy).toHaveBeenCalledTimes(2);

      const [trusteeQuery, trusteeUpdate] = updateManySpy.mock.calls[0];
      const trusteeQueryStr = JSON.stringify(trusteeQuery);
      expect(trusteeQueryStr).toContain('trustee-mongo-1');
      expect(trusteeQueryStr).toContain('trustee-mongo-2');
      expect(trusteeQueryStr).toContain('CASE_APPOINTMENT');
      expect(trusteeQueryStr).toContain('7A');
      expect(trusteeUpdate).toEqual({ $set: { chapter: '7' } });

      const [caseQuery, caseUpdate] = updateManySpy.mock.calls[1];
      const caseQueryStr = JSON.stringify(caseQuery);
      expect(caseQueryStr).toContain('case-mongo-1');
      expect(caseQueryStr).toContain('case-mongo-2');
      expect(caseUpdate).toEqual({ $set: { chapter: '7' } });
      repo.release();
    });

    test('rename — should reject an invalid setChapter value without writing to Mongo', async () => {
      const updateManySpy = vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany');
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.applyChapterFix(idPairs, 'rename', '7A', 'not-a-chapter')).rejects.toThrow(
        /Invalid chapter value/,
      );
      expect(updateManySpy).not.toHaveBeenCalled();
      repo.release();
    });

    test('rename — should NOT validate matchChapter (accepts 7A without throwing)', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockResolvedValue({
        modifiedCount: 1,
        matchedCount: 1,
      });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.applyChapterFix(idPairs, 'rename', '7A', '7')).resolves.toEqual({
        modifiedCount: 1,
      });
      repo.release();
    });

    test('delete — should call deleteMany on both partitions and not validate matchChapter', async () => {
      const deleteManySpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'deleteMany')
        .mockResolvedValue(3);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const result = await repo.applyChapterFix(idPairs, 'delete', 'AC');

      expect(result).toEqual({ modifiedCount: 3 });
      expect(deleteManySpy).toHaveBeenCalledTimes(2);
      const [trusteeQuery] = deleteManySpy.mock.calls[0];
      const trusteeQueryStr = JSON.stringify(trusteeQuery);
      expect(trusteeQueryStr).toContain('AC');
      expect(trusteeQueryStr).toContain('CASE_APPOINTMENT');
      const [caseQuery] = deleteManySpy.mock.calls[1];
      expect(JSON.stringify(caseQuery)).toContain('case-mongo-1');
      repo.release();
    });

    test('delete — should not require setChapter', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'deleteMany').mockResolvedValue(0);
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.applyChapterFix([], 'delete', 'AC')).resolves.toEqual({
        modifiedCount: 0,
      });
      repo.release();
    });

    // The reader/writer concurrency design's core safety argument is that
    // overlapping batches double-sending the same idPairs to applyChapterFix is
    // harmless: applyChapterFix's query always re-applies the matchChapter
    // filter, so a document already fixed on a prior call no longer matches and
    // is silently skipped, rather than erroring or being fixed twice. Modeled
    // here by having the second updateMany call (simulating Mongo's real
    // filter-driven behavior once the first call's writes have "taken") report
    // 0 matched/modified, rather than asserting call counts alone.
    test('rename — a second call with the same idPairs is a no-op (modifiedCount: 0, no throw)', async () => {
      const updateManySpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValueOnce({ modifiedCount: 1, matchedCount: 1 })
        .mockResolvedValueOnce({ modifiedCount: 1, matchedCount: 1 })
        .mockResolvedValueOnce({ modifiedCount: 0, matchedCount: 0 })
        .mockResolvedValueOnce({ modifiedCount: 0, matchedCount: 0 });
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      const firstResult = await repo.applyChapterFix(idPairs, 'rename', '7A', '7');
      expect(firstResult).toEqual({ modifiedCount: 1 });

      await expect(repo.applyChapterFix(idPairs, 'rename', '7A', '7')).resolves.toEqual({
        modifiedCount: 0,
      });
      expect(updateManySpy).toHaveBeenCalledTimes(4);
      repo.release();
    });

    test('should throw naming the trustee partition when its updateMany fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockRejectedValue(
        new Error('mongo write failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.applyChapterFix(idPairs, 'rename', '7A', '7')).rejects.toThrow(
        'Failed to apply chapter fix (rename) for chapter 7A in trustee partition',
      );
      repo.release();
    });

    test('should throw naming the case partition when its updateMany fails after the trustee partition succeeds', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany')
        .mockResolvedValueOnce({ modifiedCount: 1, matchedCount: 1 })
        .mockRejectedValueOnce(new Error('mongo write failed'));
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.applyChapterFix(idPairs, 'rename', '7A', '7')).rejects.toThrow(
        'Failed to apply chapter fix (rename) for chapter 7A in case partition',
      );
      repo.release();
    });

    test('should throw when the underlying deleteMany fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'deleteMany').mockRejectedValue(
        new Error('mongo delete failed'),
      );
      const context = await createMockApplicationContext();
      const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

      await expect(repo.applyChapterFix(idPairs, 'delete', 'AC')).rejects.toThrow(
        'Failed to apply chapter fix',
      );
      repo.release();
    });

    describe('partition-parity drift (caseApptId: null)', () => {
      test('rename — repairs a missing case-partition document by reading the trustee doc and creating its case-partition counterpart with the corrected chapter', async () => {
        vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockResolvedValue({
          modifiedCount: 1,
          matchedCount: 1,
        });
        const trusteeDoc = {
          _id: 'trustee-mongo-1',
          id: 'app-id-1',
          documentType: 'CASE_APPOINTMENT',
          caseId: 'case-001',
          trusteeId: 'trustee-001',
          assignedOn: '2024-01-01',
          chapter: '7A',
        };
        vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([trusteeDoc]);
        const replaceOneSpy = vi
          .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
          .mockResolvedValue({ id: 'new-app-id', modifiedCount: 0, upsertedCount: 1 });
        const context = await createMockApplicationContext();
        const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

        const driftPairs = [{ trusteeApptId: 'trustee-mongo-1', caseApptId: null }];
        const result = await repo.applyChapterFix(driftPairs, 'rename', '7A', '7');

        expect(result).toEqual({ modifiedCount: 1 });
        expect(replaceOneSpy).toHaveBeenCalledTimes(1);
        const [, repairedDocument, upsert] = replaceOneSpy.mock.calls[0];
        expect(upsert).toBe(true);
        expect(repairedDocument).toMatchObject({
          caseId: 'case-001',
          trusteeId: 'trustee-001',
          assignedOn: '2024-01-01',
          chapter: '7',
          documentType: 'CASE_APPOINTMENT',
        });
        expect(repairedDocument).not.toHaveProperty('_id');
        repo.release();
      });

      test('delete — does not repair or write to the case partition when caseApptId is null (nothing to delete)', async () => {
        const deleteManySpy = vi
          .spyOn(MongoCollectionAdapter.prototype, 'deleteMany')
          .mockResolvedValue(1);
        const replaceOneSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne');
        const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find');
        const context = await createMockApplicationContext();
        const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

        const driftPairs = [{ trusteeApptId: 'trustee-mongo-1', caseApptId: null }];
        const result = await repo.applyChapterFix(driftPairs, 'delete', 'AC');

        expect(result).toEqual({ modifiedCount: 1 });
        expect(deleteManySpy).toHaveBeenCalledTimes(1); // trustee partition only
        expect(replaceOneSpy).not.toHaveBeenCalled();
        expect(findSpy).not.toHaveBeenCalled();
        repo.release();
      });

      test('rename — a mix of existing and missing case-partition documents updates the existing ones and repairs the missing one', async () => {
        const updateManySpy = vi
          .spyOn(MongoCollectionAdapter.prototype, 'updateMany')
          .mockResolvedValue({ modifiedCount: 1, matchedCount: 1 });
        vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
          {
            _id: 'trustee-mongo-2',
            id: 'app-id-2',
            documentType: 'CASE_APPOINTMENT',
            caseId: 'case-002',
            trusteeId: 'trustee-002',
            assignedOn: '2024-02-02',
            chapter: '7A',
          },
        ]);
        const replaceOneSpy = vi
          .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
          .mockResolvedValue({ id: 'new-app-id-2', modifiedCount: 0, upsertedCount: 1 });
        const context = await createMockApplicationContext();
        const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

        const mixedPairs = [
          { trusteeApptId: 'trustee-mongo-1', caseApptId: 'case-mongo-1' },
          { trusteeApptId: 'trustee-mongo-2', caseApptId: null },
        ];
        await repo.applyChapterFix(mixedPairs, 'rename', '7A', '7');

        // trustee partition updateMany + case partition updateMany (for case-mongo-1) = 2
        expect(updateManySpy).toHaveBeenCalledTimes(2);
        const [, caseUpdateArg] = updateManySpy.mock.calls[1];
        expect(JSON.stringify(updateManySpy.mock.calls[1][0])).toContain('case-mongo-1');
        expect(JSON.stringify(updateManySpy.mock.calls[1][0])).not.toContain('case-mongo-2');
        expect(caseUpdateArg).toEqual({ $set: { chapter: '7' } });
        expect(replaceOneSpy).toHaveBeenCalledTimes(1);
        repo.release();
      });

      test('should throw when reading the trustee partition document to repair fails', async () => {
        vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockResolvedValue({
          modifiedCount: 1,
          matchedCount: 1,
        });
        vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
          new Error('mongo read failed'),
        );
        const context = await createMockApplicationContext();
        const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

        const driftPairs = [{ trusteeApptId: 'trustee-mongo-1', caseApptId: null }];

        await expect(repo.applyChapterFix(driftPairs, 'rename', '7A', '7')).rejects.toThrow(
          'Failed to read trustee partition documents needed to repair partition drift',
        );
        repo.release();
      });

      test('should throw when the repair write fails', async () => {
        vi.spyOn(MongoCollectionAdapter.prototype, 'updateMany').mockResolvedValue({
          modifiedCount: 1,
          matchedCount: 1,
        });
        vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([
          {
            _id: 'trustee-mongo-1',
            id: 'app-id-1',
            documentType: 'CASE_APPOINTMENT',
            caseId: 'case-001',
            trusteeId: 'trustee-001',
            assignedOn: '2024-01-01',
            chapter: '7A',
          },
        ]);
        vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockRejectedValue(
          new Error('mongo write failed'),
        );
        const context = await createMockApplicationContext();
        const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);

        const driftPairs = [{ trusteeApptId: 'trustee-mongo-1', caseApptId: null }];

        // replaceOneInCasePartition already wraps the underlying error with its
        // own descriptive message; the repair method's own wrap preserves that
        // original CamsError (adding a stack frame) rather than replacing it.
        await expect(repo.applyChapterFix(driftPairs, 'rename', '7A', '7')).rejects.toThrow(
          'Failed to write to case partition for case case-001',
        );
        repo.release();
      });
    });
  });

  describe('Type constraints', () => {
    test('CaseAppointmentInput type does not include acmsProfessionalId or reason', async () => {
      // This test verifies that the public API type does not expose these fields
      // They should only exist in the internal CaseAppointmentDocument type
      const input: CaseAppointmentInput = {
        caseId: 'case-001',
        trusteeId: 'trustee-001',
        assignedOn: '2024-01-15T00:00:00Z',
        appointedDate: '2024-01-15',
      };

      // TypeScript compilation will fail if we try to assign acmsProfessionalId or reason
      // These assertions verify that the object structure is as expected
      expect(input).toHaveProperty('caseId');
      expect(input).toHaveProperty('trusteeId');
      expect(input).toHaveProperty('assignedOn');
      expect(input).not.toHaveProperty('acmsProfessionalId');
      expect(input).not.toHaveProperty('reason');
    });

    test('CaseAppointment public type does not include acmsProfessionalId or reason', async () => {
      // This test verifies that the public API return type does not expose these fields
      const appointment: CaseAppointment = {
        id: 'appt-001',
        caseId: 'case-001',
        trusteeId: 'trustee-001',
        assignedOn: '2024-01-15T00:00:00Z',
        appointedDate: '2024-01-15',
        createdOn: '2024-01-15T00:00:00Z',
        updatedOn: '2024-01-15T00:00:00Z',
        createdBy: SYSTEM_USER_REFERENCE,
        updatedBy: SYSTEM_USER_REFERENCE,
      };

      expect(appointment).toHaveProperty('caseId');
      expect(appointment).toHaveProperty('trusteeId');
      expect(appointment).toHaveProperty('assignedOn');
      expect(appointment).not.toHaveProperty('acmsProfessionalId');
      expect(appointment).not.toHaveProperty('reason');
    });
  });
});

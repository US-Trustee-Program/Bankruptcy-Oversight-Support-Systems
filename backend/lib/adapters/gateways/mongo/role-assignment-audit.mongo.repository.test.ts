import { MockInstance, vi } from 'vitest';
import { ApplicationContext } from '../../types/basic';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { closeDeferred } from '../../../deferrable/defer-close';
import QueryBuilder, { Conjunction, pick, using } from '../../../query/query-builder';
import { CamsPaginationResponse } from '../../../use-cases/gateways.types';
import { MongoCollectionAdapter } from './utils/mongo-adapter';
import { RoleAssignmentAuditMongoRepository } from './role-assignment-audit.mongo.repository';
import { RoleAssignmentAuditEntry } from '@common/cams/user-access';
import { CamsRole } from '@common/cams/roles';

describe('RoleAssignmentAuditMongoRepository', () => {
  let context: ApplicationContext;
  let repo: RoleAssignmentAuditMongoRepository;

  const entry: RoleAssignmentAuditEntry = {
    documentType: 'ROLE_ASSIGNMENT_AUDIT',
    id: 'audit-1',
    assignmentId: 'assignment-1',
    action: 'CREATED',
    userId: 'user-1',
    userName: 'Jane Doe',
    role: CamsRole.TrialAttorney,
    regionId: '02',
    officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
    performedBy: 'super-1',
    performedByName: 'Super User',
    performedAt: '2026-11-03T00:00:00.000Z',
    previousState: null,
    newState: {
      role: CamsRole.TrialAttorney,
      regionId: '02',
      officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
      active: true,
    },
    replacedByAssignmentId: null,
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    repo = RoleAssignmentAuditMongoRepository.getInstance(context);
  });

  afterEach(async () => {
    await closeDeferred(context);
    repo.release();
  });

  test('should insert the audit entry with its own id', async () => {
    const insertOne = vi
      .spyOn(MongoCollectionAdapter.prototype, 'insertOne')
      .mockResolvedValue(entry.id);

    await repo.create(entry);

    expect(insertOne).toHaveBeenCalledWith(entry, { useProvidedId: true });
  });

  test('should throw a CamsError when the insert fails', async () => {
    vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockRejectedValue(
      new Error('connection error'),
    );

    await expect(repo.create(entry)).rejects.toThrow(
      expect.objectContaining({
        message: 'Unable to create role assignment audit record.',
        status: 500,
        module: 'ROLE-ASSIGNMENT-AUDIT-MONGO-REPOSITORY',
      }),
    );
  });

  describe('search', () => {
    const expectedPage: CamsPaginationResponse<RoleAssignmentAuditEntry> = {
      metadata: { total: 1 },
      data: [entry],
    };

    test('should page every record when userIds is absent: newest first, DEACTIVATED before CREATED at the same instant, then id descending', async () => {
      const paginate = vi
        .spyOn(MongoCollectionAdapter.prototype, 'paginate')
        .mockResolvedValue(expectedPage);

      const result = await repo.search({ offset: 40, limit: 15 });

      const doc = using<RoleAssignmentAuditEntry>();
      const expectedQuery = {
        stages: [
          expect.objectContaining({
            stage: 'MATCH',
            conjunction: 'AND',
            values: [doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT')],
          }),
          expect.objectContaining({
            stage: 'SORT',
            fields: [
              { field: { name: 'performedAt' }, direction: 'DESCENDING' },
              { field: { name: 'action' }, direction: 'DESCENDING' },
              { field: { name: 'id' }, direction: 'DESCENDING' },
            ],
          }),
          expect.objectContaining({
            stage: 'PAGINATE',
            skip: 40,
            limit: 15,
          }),
        ],
      };
      expect(paginate).toHaveBeenCalledWith(expect.objectContaining(expectedQuery));
      expect(result).toEqual(expectedPage);
    });

    test('should filter by userIds when present', async () => {
      const paginate = vi
        .spyOn(MongoCollectionAdapter.prototype, 'paginate')
        .mockResolvedValue(expectedPage);

      await repo.search({ offset: 0, limit: 20, userIds: ['user-1', 'user-2'] });

      const doc = using<RoleAssignmentAuditEntry>();
      expect(paginate).toHaveBeenCalledWith(
        expect.objectContaining({
          stages: [
            expect.objectContaining({
              stage: 'MATCH',
              conjunction: 'AND',
              values: [
                doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
                doc('userId').contains(['user-1', 'user-2']),
              ],
            }),
            expect.anything(),
            expect.anything(),
          ],
        }),
      );
    });

    test('should return an empty page without querying when userIds is empty', async () => {
      const paginate = vi
        .spyOn(MongoCollectionAdapter.prototype, 'paginate')
        .mockRejectedValue(new Error('should not be called'));

      const result = await repo.search({ offset: 0, limit: 20, userIds: [] });

      expect(result).toEqual({ metadata: { total: 0 }, data: [] });
      expect(paginate).not.toHaveBeenCalled();
    });

    describe('by Region and Offices', () => {
      const { and, or } = QueryBuilder;
      const doc = using<RoleAssignmentAuditEntry>();
      const MANHATTAN = 'USTP_CAMS_Region_2_Office_Manhattan';
      // As permissions store them: All Regions is no region and no office; a region, no office.
      const scopes = [
        { regionId: null, officeCode: null },
        { regionId: '3', officeCode: null },
        { regionId: '2', officeCode: MANHATTAN },
      ];
      const storedScopeMatches = or(
        and(doc('regionId').equals(null), doc('officeCode').equals(null)),
        and(doc('regionId').equals('3'), doc('officeCode').equals(null)),
        and(doc('regionId').equals('2'), doc('officeCode').equals(MANHATTAN)),
      );

      // The page query's MATCH conditions. Their order is the order search builds them in.
      function matchValues(paginate: { mock: { calls: unknown[][] } }) {
        const [spec] = paginate.mock.calls[0] as [
          { stages: { stage: string; values: unknown[] }[] },
        ];
        return spec.stages.find((stage) => stage.stage === 'MATCH')!.values;
      }

      // A replacement written with its replacing scope matches by it. Mongo's null match also matches
      // a missing field, so the exists check keeps All Regions from matching older replacements.
      const replacingScopeMatches = and(
        doc('replacedByRegionId').exists(),
        or(
          and(doc('replacedByRegionId').equals(null), doc('replacedByOfficeCode').equals(null)),
          and(doc('replacedByRegionId').equals('3'), doc('replacedByOfficeCode').equals(null)),
          and(doc('replacedByRegionId').equals('2'), doc('replacedByOfficeCode').equals(MANHATTAN)),
        ),
      );
      const olderReplacements = and(
        doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
        doc('action').equals('DEACTIVATED'),
        doc('replacedByAssignmentId').notEqual(null),
        doc('replacedByRegionId').notExists(),
      );

      test('should match a record by its own scope, or a replacement by the replacing scope it recorded', async () => {
        vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
        const paginate = vi
          .spyOn(MongoCollectionAdapter.prototype, 'paginate')
          .mockResolvedValue(expectedPage);

        const result = await repo.search({ offset: 0, limit: 20, scopes });

        expect(matchValues(paginate)).toEqual([
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
          or(storedScopeMatches, replacingScopeMatches),
        ]);
        expect(result).toEqual(expectedPage);
      });

      test('should look up older replacements: DEACTIVATED, replaced by a permission, with no replacing scope', async () => {
        const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
        vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockResolvedValue(expectedPage);

        await repo.search({ offset: 0, limit: 20, scopes });

        expect(find).toHaveBeenNthCalledWith(
          1,
          olderReplacements,
          undefined,
          undefined,
          pick<RoleAssignmentAuditEntry>('replacedByAssignmentId'),
        );
      });

      // Deliberate: saves the grant lookup on every scoped search once no older replacements remain.
      test('should skip the grant lookup when there are no older replacements', async () => {
        const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);
        vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockResolvedValue(expectedPage);

        await repo.search({ offset: 0, limit: 20, scopes });

        expect(find).toHaveBeenCalledTimes(1);
      });

      test('should match an older replacement, which has no replacing scope, by its replacing grant', async () => {
        const find = vi
          .spyOn(MongoCollectionAdapter.prototype, 'find')
          .mockResolvedValueOnce([
            { replacedByAssignmentId: 'assignment-7' },
            { replacedByAssignmentId: 'assignment-9' },
          ] as RoleAssignmentAuditEntry[])
          .mockResolvedValueOnce([{ assignmentId: 'assignment-7' }] as RoleAssignmentAuditEntry[]);
        const paginate = vi
          .spyOn(MongoCollectionAdapter.prototype, 'paginate')
          .mockResolvedValue(expectedPage);

        await repo.search({ offset: 0, limit: 20, scopes });

        expect(find).toHaveBeenLastCalledWith(
          and(
            doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
            doc('action').equals('CREATED'),
            doc('assignmentId').contains(['assignment-7', 'assignment-9']),
            storedScopeMatches,
          ),
          undefined,
          undefined,
          pick<RoleAssignmentAuditEntry>('assignmentId'),
        );
        expect(matchValues(paginate)).toEqual([
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
          or(
            storedScopeMatches,
            replacingScopeMatches,
            // Only older replacements, so one that recorded its replacing scope matches by it alone.
            and(
              doc('replacedByRegionId').notExists(),
              doc('replacedByAssignmentId').contains(['assignment-7']),
            ),
          ),
        ]);
      });

      test('should not match older replacements by grant when none of their grants is in the selected scopes', async () => {
        vi.spyOn(MongoCollectionAdapter.prototype, 'find')
          .mockResolvedValueOnce([
            { replacedByAssignmentId: 'assignment-7' },
          ] as RoleAssignmentAuditEntry[])
          .mockResolvedValueOnce([]);
        const paginate = vi
          .spyOn(MongoCollectionAdapter.prototype, 'paginate')
          .mockResolvedValue(expectedPage);

        await repo.search({ offset: 0, limit: 20, scopes });

        expect(matchValues(paginate)).toEqual([
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
          or(storedScopeMatches, replacingScopeMatches),
        ]);
      });

      // An empty selection list is no filter, as when scopes is absent (an empty $or is an error).
      test('should not filter by scope or look up grants when scopes is empty', async () => {
        const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find');
        const paginate = vi
          .spyOn(MongoCollectionAdapter.prototype, 'paginate')
          .mockResolvedValue(expectedPage);

        await repo.search({ offset: 0, limit: 20, scopes: [] });

        expect(find).not.toHaveBeenCalled();
        expect(matchValues(paginate)).toEqual([
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
        ]);
      });

      // The replacement matching itself is the tests' above; this covers only where userIds go.
      test('should limit both lookups and the page to the userIds', async () => {
        const find = vi
          .spyOn(MongoCollectionAdapter.prototype, 'find')
          .mockResolvedValueOnce([
            { replacedByAssignmentId: 'assignment-7' },
          ] as RoleAssignmentAuditEntry[])
          .mockResolvedValueOnce([{ assignmentId: 'assignment-7' }] as RoleAssignmentAuditEntry[]);
        const paginate = vi
          .spyOn(MongoCollectionAdapter.prototype, 'paginate')
          .mockResolvedValue(expectedPage);

        await repo.search({ offset: 0, limit: 20, userIds: ['user-1'], scopes });

        expect(find).toHaveBeenCalledTimes(2);
        for (const [lookup] of find.mock.calls) {
          expect((lookup as Conjunction).values).toContainEqual(doc('userId').contains(['user-1']));
        }
        expect(matchValues(paginate)).toContainEqual(doc('userId').contains(['user-1']));
      });

      test.each([
        {
          lookup: 'older replacement',
          stub: (find: MockInstance) => find.mockRejectedValueOnce(new Error('connection error')),
        },
        {
          lookup: 'grant',
          stub: (find: MockInstance) =>
            find
              .mockResolvedValueOnce([{ replacedByAssignmentId: 'assignment-7' }])
              .mockRejectedValueOnce(new Error('connection error')),
        },
      ])('should throw a CamsError when the $lookup lookup fails', async ({ stub }) => {
        stub(vi.spyOn(MongoCollectionAdapter.prototype, 'find'));

        await expect(repo.search({ offset: 0, limit: 20, scopes })).rejects.toThrow(
          expect.objectContaining({
            message: 'Unable to search role assignment audit records.',
            status: 500,
            module: 'ROLE-ASSIGNMENT-AUDIT-MONGO-REPOSITORY',
          }),
        );
      });
    });

    test('should throw a CamsError when the query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.search({ offset: 0, limit: 20 })).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to search role assignment audit records.',
          status: 500,
          module: 'ROLE-ASSIGNMENT-AUDIT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('singleton and release logic', () => {
    test('singleton getInstance and dropInstance logic', async () => {
      while (RoleAssignmentAuditMongoRepository['referenceCount'] > 0) {
        RoleAssignmentAuditMongoRepository.dropInstance();
      }

      const context1 = await createMockApplicationContext();
      const repo1 = RoleAssignmentAuditMongoRepository.getInstance(context1);
      expect(repo1).toBeDefined();
      expect(RoleAssignmentAuditMongoRepository['referenceCount']).toBe(1);

      const context2 = await createMockApplicationContext();
      const repo2 = RoleAssignmentAuditMongoRepository.getInstance(context2);
      expect(repo2).toBe(repo1);
      expect(RoleAssignmentAuditMongoRepository['referenceCount']).toBe(2);

      const closeSpy = vi.spyOn(repo1['client'], 'close').mockResolvedValue();
      RoleAssignmentAuditMongoRepository.dropInstance();
      expect(RoleAssignmentAuditMongoRepository['referenceCount']).toBe(1);
      expect(closeSpy).not.toHaveBeenCalled();

      RoleAssignmentAuditMongoRepository.dropInstance();
      expect(RoleAssignmentAuditMongoRepository['referenceCount']).toBe(0);
      await Promise.resolve();
      expect(closeSpy).toHaveBeenCalled();
      expect(RoleAssignmentAuditMongoRepository['instance']).toBeNull();
    });

    test('release calls dropInstance', () => {
      const dropSpy = vi.spyOn(RoleAssignmentAuditMongoRepository, 'dropInstance');
      repo.release();
      expect(dropSpy).toHaveBeenCalled();
      dropSpy.mockRestore();
    });
  });
});

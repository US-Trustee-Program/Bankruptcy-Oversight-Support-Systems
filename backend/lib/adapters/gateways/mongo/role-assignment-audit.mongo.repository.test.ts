import { CamsRoles } from '@common/cams/roles';
import { vi } from 'vitest';
import { ApplicationContext } from '../../types/basic';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { closeDeferred } from '../../../deferrable/defer-close';
import QueryBuilder, { pick, using } from '../../../query/query-builder';
import { CamsPaginationResponse } from '../../../use-cases/gateways.types';
import { MongoCollectionAdapter } from './utils/mongo-adapter';
import { RoleAssignmentAuditMongoRepository } from './role-assignment-audit.mongo.repository';
import { RoleAssignmentAuditEntry } from '@common/cams/user-access';
import { CamsRole } from '@common/cams/roles';

const { and } = QueryBuilder;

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
            values: [
              doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
              doc('role').contains(CamsRoles),
            ],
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
                doc('role').contains(CamsRoles),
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
      // a missing field, so the exists check keeps All Regions from matching records that have no
      // replacing scope (e.g. CREATED and removal audits).
      const replacingScopeMatches = and(
        doc('replacedByRegionId').exists(),
        or(
          and(doc('replacedByRegionId').equals(null), doc('replacedByOfficeCode').equals(null)),
          and(doc('replacedByRegionId').equals('3'), doc('replacedByOfficeCode').equals(null)),
          and(doc('replacedByRegionId').equals('2'), doc('replacedByOfficeCode').equals(MANHATTAN)),
        ),
      );

      test('should match a record by its own scope, or a replacement by the replacing scope it recorded', async () => {
        const paginate = vi
          .spyOn(MongoCollectionAdapter.prototype, 'paginate')
          .mockResolvedValue(expectedPage);

        const result = await repo.search({ offset: 0, limit: 20, scopes });

        expect(matchValues(paginate)).toEqual([
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
          doc('role').contains(CamsRoles),
          or(storedScopeMatches, replacingScopeMatches),
        ]);
        expect(result).toEqual(expectedPage);
      });

      // An empty selection list is no filter, as when scopes is absent (an empty $or is an error).
      test('should not filter by scope when scopes is empty', async () => {
        const paginate = vi
          .spyOn(MongoCollectionAdapter.prototype, 'paginate')
          .mockResolvedValue(expectedPage);

        await repo.search({ offset: 0, limit: 20, scopes: [] });

        expect(matchValues(paginate)).toEqual([
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
          doc('role').contains(CamsRoles),
        ]);
      });

      test('should limit the page to the userIds, alongside the scope match', async () => {
        const paginate = vi
          .spyOn(MongoCollectionAdapter.prototype, 'paginate')
          .mockResolvedValue(expectedPage);

        await repo.search({ offset: 0, limit: 20, userIds: ['user-1'], scopes });

        expect(matchValues(paginate)).toEqual([
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
          doc('role').contains(CamsRoles),
          doc('userId').contains(['user-1']),
          or(storedScopeMatches, replacingScopeMatches),
        ]);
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

  describe('findDistinctUserIdsByName', () => {
    test('should return the distinct userIds of matching rows, ignoring case', async () => {
      const find = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([{ userId: 'user-1' }, { userId: 'user-2' }, { userId: 'user-1' }]);

      const result = await repo.findDistinctUserIdsByName('jane');

      expect(result).toEqual(['user-1', 'user-2']);
      const doc = using<RoleAssignmentAuditEntry>();
      expect(find).toHaveBeenCalledWith(
        and(doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'), doc('userName').regex(/jane/i)),
        undefined,
        undefined,
        pick<RoleAssignmentAuditEntry>('userId'),
      );
    });

    test('should escape special regex characters so they match literally', async () => {
      const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      await repo.findDistinctUserIdsByName('Jo.n (Jr)');

      const doc = using<RoleAssignmentAuditEntry>();
      expect(find).toHaveBeenCalledWith(
        and(
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
          doc('userName').regex(/Jo\.n/i),
          doc('userName').regex(/\(Jr\)/i),
        ),
        undefined,
        undefined,
        pick<RoleAssignmentAuditEntry>('userId'),
      );
    });

    test('should require each search word to appear in userName, ignoring case', async () => {
      const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      await repo.findDistinctUserIdsByName('james, brooks');

      const doc = using<RoleAssignmentAuditEntry>();
      expect(find).toHaveBeenCalledWith(
        and(
          doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
          doc('userName').regex(/james/i),
          doc('userName').regex(/brooks/i),
        ),
        undefined,
        undefined,
        pick<RoleAssignmentAuditEntry>('userId'),
      );
    });

    test('should match every audit row when the name has no words', async () => {
      const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      await repo.findDistinctUserIdsByName(' , ');

      const doc = using<RoleAssignmentAuditEntry>();
      expect(find).toHaveBeenCalledWith(
        and(doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT')),
        undefined,
        undefined,
        pick<RoleAssignmentAuditEntry>('userId'),
      );
    });

    test('should throw a CamsError when the query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.findDistinctUserIdsByName('jane')).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to search role assignment audit records by name.',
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

import { vi } from 'vitest';
import { ApplicationContext } from '../../types/basic';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { closeDeferred } from '../../../deferrable/defer-close';
import { MongoCollectionAdapter } from './utils/mongo-adapter';
import { UserRoleAssignmentMongoRepository } from './user-role-assignment.mongo.repository';
import { UserRoleAssignment } from '@common/cams/user-access';
import { CamsRole, CamsRoles } from '@common/cams/roles';
import QueryBuilder from '../../../query/query-builder';

const { and, or, using } = QueryBuilder;

describe('UserRoleAssignmentMongoRepository', () => {
  let context: ApplicationContext;
  let repo: UserRoleAssignmentMongoRepository;

  const assignment: UserRoleAssignment = {
    documentType: 'USER_ROLE_ASSIGNMENT',
    id: 'assignment-1',
    userId: 'user-1',
    userName: 'Jane Doe',
    email: 'jane.doe@example.com',
    role: CamsRole.TrialAttorney,
    regionId: '02',
    officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
    assignedBy: 'super-1',
    assignedByName: 'Super User',
    assignedAt: '2026-11-03T00:00:00.000Z',
    active: true,
    activeKey: 'TrialAttorney|02|USTP_CAMS_Region_2_Office_Manhattan',
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    repo = UserRoleAssignmentMongoRepository.getInstance(context);
    vi.spyOn(MongoCollectionAdapter.prototype, 'hasUniqueIndex').mockResolvedValue(true);
  });

  afterEach(async () => {
    await closeDeferred(context);
    repo.release();
  });

  describe('create', () => {
    test('should refuse to write when the unique {userId, activeKey} index is missing', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'hasUniqueIndex').mockResolvedValue(false);
      const insertOne = vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne');

      await expect(repo.create(assignment)).rejects.toThrow(
        'Unable to create role assignment: user-role-assignments has no unique {userId, activeKey} index.',
      );
      expect(insertOne).not.toHaveBeenCalled();
    });

    test('should check for the index on its first write only', async () => {
      const hasUniqueIndex = vi
        .spyOn(MongoCollectionAdapter.prototype, 'hasUniqueIndex')
        .mockResolvedValue(true);
      vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockResolvedValue(assignment.id);

      await repo.create(assignment);
      await repo.create(assignment);

      expect(hasUniqueIndex).toHaveBeenCalledTimes(1);
      expect(hasUniqueIndex).toHaveBeenCalledWith(['userId', 'activeKey']);
    });

    test('should write nothing when the index check fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'hasUniqueIndex').mockRejectedValue(
        new Error('listIndexes failed'),
      );
      const insertOne = vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne');

      await expect(repo.create(assignment)).rejects.toThrow();
      expect(insertOne).not.toHaveBeenCalled();
    });

    test('should re-check the index after a failed check, not cache the failure as confirmed', async () => {
      const hasUniqueIndex = vi
        .spyOn(MongoCollectionAdapter.prototype, 'hasUniqueIndex')
        .mockRejectedValueOnce(new Error('listIndexes failed'))
        .mockResolvedValueOnce(true);
      vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockResolvedValue(assignment.id);

      await expect(repo.create(assignment)).rejects.toThrow();
      const result = await repo.create(assignment);

      expect(result).toEqual(assignment);
      expect(hasUniqueIndex).toHaveBeenCalledTimes(2);
    });

    test('should insert the assignment with its own id and return it', async () => {
      const insertOne = vi
        .spyOn(MongoCollectionAdapter.prototype, 'insertOne')
        .mockResolvedValue(assignment.id);

      const result = await repo.create(assignment);

      expect(result).toEqual(assignment);
      expect(insertOne).toHaveBeenCalledWith(assignment, { useProvidedId: true });
    });

    test('should return null, not throw, when the user already has that active permission', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockRejectedValue(
        new Error('Failed to insert item. E11000 duplicate key error collection'),
      );

      await expect(repo.create(assignment)).resolves.toBeNull();
    });

    test('should throw a CamsError when the insert fails for another reason', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.create(assignment)).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to create role assignment.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('deactivate', () => {
    test("should mark the assignment inactive and free its activeKey only while it is still active, filtering on the user's shard key", async () => {
      const deactivated = { ...assignment, active: false, activeKey: `inactive|${assignment.id}` };
      const findOneAndUpdate = vi
        .spyOn(MongoCollectionAdapter.prototype, 'findOneAndUpdate')
        .mockResolvedValue(deactivated);

      const result = await repo.deactivate(assignment);

      const doc = using<UserRoleAssignment>();
      expect(result).toEqual(deactivated);
      expect(findOneAndUpdate).toHaveBeenCalledWith(
        and(
          doc('userId').equals(assignment.userId),
          doc('id').equals(assignment.id),
          doc('active').equals(true),
        ),
        { $set: { active: false, activeKey: `inactive|${assignment.id}` } },
        { returnDocument: 'after' },
      );
    });

    test('should return null when another grant already deactivated the assignment', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOneAndUpdate').mockResolvedValue(null);

      const result = await repo.deactivate(assignment);

      expect(result).toBeNull();
    });

    test('should throw a CamsError when the update fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOneAndUpdate').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.deactivate(assignment)).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to deactivate role assignment.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('reactivate', () => {
    const inactive = { ...assignment, active: false, activeKey: `inactive|${assignment.id}` };

    test("should restore the assignment and its activeKey only while it is still inactive, filtering on the user's shard key", async () => {
      const findOneAndUpdate = vi
        .spyOn(MongoCollectionAdapter.prototype, 'findOneAndUpdate')
        .mockResolvedValue(assignment);

      const result = await repo.reactivate(inactive);

      const doc = using<UserRoleAssignment>();
      expect(result).toEqual(assignment);
      expect(findOneAndUpdate).toHaveBeenCalledWith(
        and(
          doc('userId').equals(assignment.userId),
          doc('id').equals(assignment.id),
          doc('active').equals(false),
        ),
        { $set: { active: true, activeKey: assignment.activeKey } },
        { returnDocument: 'after' },
      );
    });

    test('should return null when the user holds that permission again, so the activeKey is taken', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOneAndUpdate').mockRejectedValue(
        new Error('Failed to update item. E11000 duplicate key error collection'),
      );

      await expect(repo.reactivate(inactive)).resolves.toBeNull();
    });

    test('should throw a CamsError when the update fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOneAndUpdate').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.reactivate(inactive)).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to reactivate role assignment.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('countActiveByRole', () => {
    test('should count the active assignments for that role across all users', async () => {
      const countDocuments = vi
        .spyOn(MongoCollectionAdapter.prototype, 'countDocuments')
        .mockResolvedValue(2);

      const result = await repo.countActiveByRole(CamsRole.SuperUser);

      const doc = using<UserRoleAssignment>();
      expect(result).toEqual(2);
      expect(countDocuments).toHaveBeenCalledWith(
        and(
          doc('documentType').equals('USER_ROLE_ASSIGNMENT'),
          doc('role').equals(CamsRole.SuperUser),
          doc('active').equals(true),
        ),
      );
    });

    test('should throw a CamsError when the count fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'countDocuments').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.countActiveByRole(CamsRole.SuperUser)).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to retrieve role assignments.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('findActiveByUserAndRole', () => {
    test("should query the user's active assignments for that role and return them", async () => {
      const find = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([assignment]);

      const result = await repo.findActiveByUserAndRole('user-1', CamsRole.TrialAttorney);

      const doc = using<UserRoleAssignment>();
      expect(result).toEqual([assignment]);
      expect(find).toHaveBeenCalledWith(
        and(
          doc('documentType').equals('USER_ROLE_ASSIGNMENT'),
          doc('userId').equals('user-1'),
          doc('role').equals(CamsRole.TrialAttorney),
          doc('active').equals(true),
        ),
      );
    });

    test('should throw a CamsError when the query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.findActiveByUserAndRole('user-1', CamsRole.TrialAttorney)).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to retrieve role assignments.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('findActiveByUserIds', () => {
    test('should query active assignments for the given users and return them', async () => {
      const find = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([assignment]);

      const result = await repo.findActiveByUserIds(['user-1', 'user-2']);

      const doc = using<UserRoleAssignment>();
      expect(result).toEqual([assignment]);
      expect(find).toHaveBeenCalledWith(
        and(
          doc('documentType').equals('USER_ROLE_ASSIGNMENT'),
          doc('active').equals(true),
          doc('userId').contains(['user-1', 'user-2']),
          doc('role').contains(CamsRoles),
        ),
      );
    });

    test('should return no assignments without querying when given no users', async () => {
      const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find');

      const result = await repo.findActiveByUserIds([]);

      expect(result).toEqual([]);
      expect(find).not.toHaveBeenCalled();
    });

    test('should throw a CamsError when the query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.findActiveByUserIds(['user-1'])).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to retrieve role assignments.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('findActiveByFilter', () => {
    const doc = using<UserRoleAssignment>();
    const manhattan = { regionId: '02', officeCode: 'USTP_CAMS_Region_2_Office_Manhattan' };
    const allRegions = { regionId: null, officeCode: null };
    const isManhattan = and(
      doc('regionId').equals('02'),
      doc('officeCode').equals('USTP_CAMS_Region_2_Office_Manhattan'),
    );
    const isAllRegions = and(doc('regionId').equals(null), doc('officeCode').equals(null));

    test.each([
      { given: 'one scope', filter: { scopes: [manhattan] }, clauses: [or(isManhattan)] },
      {
        given: 'several scopes',
        filter: { scopes: [manhattan, allRegions] },
        clauses: [or(isManhattan, isAllRegions)],
      },
      {
        given: 'roles',
        filter: { roles: [CamsRole.SuperUser, CamsRole.Auditor] },
        clauses: [doc('role').contains([CamsRole.SuperUser, CamsRole.Auditor])],
      },
      {
        given: 'scopes and roles, on the same assignment',
        filter: { scopes: [manhattan], roles: [CamsRole.Paralegal] },
        clauses: [or(isManhattan), doc('role').contains([CamsRole.Paralegal])],
      },
      {
        given: 'scopes with an empty list of roles',
        filter: { scopes: [manhattan], roles: [] },
        clauses: [or(isManhattan)],
      },
    ])('should query active assignments matching $given', async ({ filter, clauses }) => {
      const find = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([assignment]);

      const result = await repo.findActiveByFilter(filter);

      expect(result).toEqual([assignment]);
      expect(find).toHaveBeenCalledWith(
        and(
          doc('documentType').equals('USER_ROLE_ASSIGNMENT'),
          doc('active').equals(true),
          doc('role').contains(CamsRoles),
          ...clauses,
        ),
      );
    });

    test.each([{ filter: {} }, { filter: { scopes: [], roles: [] } }])(
      'should return no assignments without querying when given $filter',
      async ({ filter }) => {
        const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find');

        const result = await repo.findActiveByFilter(filter);

        expect(result).toEqual([]);
        expect(find).not.toHaveBeenCalled();
      },
    );

    test('should throw a CamsError when the query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.findActiveByFilter({ scopes: [manhattan] })).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to retrieve role assignments.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('findActiveByRoles', () => {
    test('should query active assignments for the given roles across all users and return them', async () => {
      const find = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([assignment]);

      const result = await repo.findActiveByRoles([CamsRole.TrialAttorney, CamsRole.Paralegal]);

      const doc = using<UserRoleAssignment>();
      expect(result).toEqual([assignment]);
      expect(find).toHaveBeenCalledWith(
        and(
          doc('documentType').equals('USER_ROLE_ASSIGNMENT'),
          doc('active').equals(true),
          doc('role').contains([CamsRole.TrialAttorney, CamsRole.Paralegal]),
        ),
        undefined,
        undefined,
        {
          mode: 'INCLUDE',
          fields: ['userId', 'userName', 'email', 'role', 'regionId', 'officeCode'],
        },
      );
    });

    test('should throw a CamsError when the query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.findActiveByRoles([CamsRole.TrialAttorney])).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to retrieve role assignments.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });

  describe('findByIds', () => {
    test('should query by user and id, so each lookup stays within its users, and return active and inactive assignments', async () => {
      const inactive: UserRoleAssignment = {
        ...assignment,
        id: 'assignment-3',
        active: false,
        activeKey: 'inactive|assignment-3',
      };
      const find = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([assignment, inactive]);

      const result = await repo.findByIds([
        { userId: 'user-1', id: 'assignment-1' },
        { userId: 'user-2', id: 'assignment-2' },
        { userId: 'user-1', id: 'assignment-3' },
      ]);

      const doc = using<UserRoleAssignment>();
      expect(result).toEqual([assignment, inactive]);
      expect(find).toHaveBeenCalledWith(
        and(
          doc('documentType').equals('USER_ROLE_ASSIGNMENT'),
          doc('userId').contains(['user-1', 'user-2']),
          doc('id').contains(['assignment-1', 'assignment-2', 'assignment-3']),
        ),
      );
    });

    test('should return no assignments without querying when given no ids', async () => {
      const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find');

      const result = await repo.findByIds([]);

      expect(result).toEqual([]);
      expect(find).not.toHaveBeenCalled();
    });

    test('should throw a CamsError when the query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new Error('connection error'),
      );

      await expect(repo.findByIds([{ userId: 'user-1', id: 'assignment-1' }])).rejects.toThrow(
        expect.objectContaining({
          message: 'Unable to retrieve role assignments.',
          status: 500,
          module: 'USER-ROLE-ASSIGNMENT-MONGO-REPOSITORY',
        }),
      );
    });
  });
});

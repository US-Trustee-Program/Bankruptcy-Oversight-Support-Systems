import { vi, MockInstance } from 'vitest';
import MockData from '@common/cams/test-utilities/mock-data';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { ApplicationContext } from '../../adapters/types/basic';
import { TrusteeNotesMetricsUseCase } from './trustee-notes-metrics';
import factory from '../../factory';
import {
  RuntimeStateRepository,
  TrusteeNotesMetricsState,
  TrusteeNotesRepository,
  TrusteesRepository,
  UserGroupsRepository,
  UserRoleAssignmentRepository,
} from '../gateways.types';
import { StorageGateway } from '../../adapters/types/storage';
import { UserGroup } from '@common/cams/users';
import { CamsRole, CamsRoleType, OversightRoles } from '@common/cams/roles';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../common-errors/not-found-error';

const ALL_PERMISSION_GROUPS: UserGroup[] = [
  { id: 'g1', groupName: 'USTP CAMS Trustee Admin', users: [] },
  { id: 'g2', groupName: 'USTP CAMS Trial Attorney', users: [] },
  { id: 'g3', groupName: 'USTP CAMS Auditor', users: [] },
  { id: 'g4', groupName: 'USTP CAMS Paralegal', users: [] },
];

function makeRoleMapping(): Map<string, CamsRoleType> {
  return new Map([
    ['USTP CAMS Trustee Admin', CamsRole.TrusteeAdmin],
    ['USTP CAMS Trial Attorney', CamsRole.TrialAttorney],
    ['USTP CAMS Auditor', CamsRole.Auditor],
    ['USTP CAMS Paralegal', CamsRole.Paralegal],
  ]);
}

function makeUserGroup(groupName: string, userIds: string[]): UserGroup {
  return {
    id: groupName,
    groupName,
    users: userIds.map((id) => ({ id, name: `User ${id}` })),
  };
}

const STORED_SYNC_DATE = '2026-03-09T00:00:00.000Z';

describe('TrusteeNotesMetricsUseCase', () => {
  let context: ApplicationContext;
  let mockNotesRepo: Partial<TrusteeNotesRepository>;
  let mockTrusteesRepo: Partial<TrusteesRepository>;
  let mockUserGroupsRepo: Partial<UserGroupsRepository>;
  let mockStorage: Partial<StorageGateway>;
  let mockStateRepo: Partial<RuntimeStateRepository<TrusteeNotesMetricsState>>;

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    context.featureFlags['cams-role-assignments'] = false;

    mockNotesRepo = { getNotesSince: vi.fn().mockResolvedValue([]) };
    mockTrusteesRepo = { listTrustees: vi.fn().mockResolvedValue([]) };
    mockUserGroupsRepo = {
      getUserGroupsByNames: vi.fn().mockResolvedValue(ALL_PERMISSION_GROUPS),
    };
    mockStorage = { getRoleMapping: vi.fn().mockReturnValue(makeRoleMapping()) };
    mockStateRepo = {
      read: vi.fn().mockResolvedValue({
        documentType: 'TRUSTEE_NOTES_METRICS_STATE',
        lastSyncDate: STORED_SYNC_DATE,
      }),
      upsert: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(factory, 'getTrusteeNotesRepository').mockReturnValue(
      mockNotesRepo as TrusteeNotesRepository,
    );
    vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
      mockTrusteesRepo as TrusteesRepository,
    );
    vi.spyOn(factory, 'getUserGroupsRepository').mockReturnValue(
      mockUserGroupsRepo as UserGroupsRepository,
    );
    vi.spyOn(factory, 'getStorageGateway').mockReturnValue(mockStorage as StorageGateway);
    vi.spyOn(factory, 'getTrusteeNotesMetricsSyncStateRepo').mockReturnValue(
      mockStateRepo as RuntimeStateRepository<TrusteeNotesMetricsState>,
    );
  });

  describe('Slice 1 metrics', () => {
    test('should compute note volume metrics from notes in the last 24 hours', async () => {
      const trusteeId1 = 'trustee-1';
      const trusteeId2 = 'trustee-2';
      const authorId1 = 'author-1';
      const authorId2 = 'author-2';

      vi.mocked(mockNotesRepo.getNotesSince).mockResolvedValue([
        MockData.getTrusteeNote({
          trusteeId: trusteeId1,
          createdBy: { id: authorId1, name: 'Author One' },
        }),
        MockData.getTrusteeNote({
          trusteeId: trusteeId1,
          createdBy: { id: authorId1, name: 'Author One' },
        }),
        MockData.getTrusteeNote({
          trusteeId: trusteeId2,
          createdBy: { id: authorId2, name: 'Author Two' },
        }),
      ]);

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.notesLast24Hrs).toBe(3);
      expect(metrics.trusteesWithNotes).toBe(2);
      expect(metrics.uniqueNoteAuthors).toBe(2);
      expect(metrics.notesPerTrustee).toEqual([
        { trusteeId: trusteeId1, noteCount: 2 },
        { trusteeId: trusteeId2, noteCount: 1 },
      ]);
      expect(mockNotesRepo.getNotesSince).toHaveBeenCalledTimes(1);
    });

    test('should return zero note metrics when no notes exist in last 24 hours', async () => {
      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.notesLast24Hrs).toBe(0);
      expect(metrics.trusteesWithNotes).toBe(0);
      expect(metrics.uniqueNoteAuthors).toBe(0);
      expect(metrics.notesPerTrustee).toEqual([]);
    });

    test('should propagate repository errors', async () => {
      vi.mocked(mockNotesRepo.getNotesSince).mockRejectedValue(new Error('DB connection failed'));

      await expect(new TrusteeNotesMetricsUseCase().gatherMetrics(context)).rejects.toThrow(
        'DB connection failed',
      );
    });
  });

  describe('Slice 2 metrics', () => {
    test('should compute trustee coverage and user engagement on happy path', async () => {
      vi.mocked(mockNotesRepo.getNotesSince).mockResolvedValue([
        MockData.getTrusteeNote({
          trusteeId: 'trustee-1',
          createdBy: { id: 'user-1', name: 'U1' },
        }),
        MockData.getTrusteeNote({
          trusteeId: 'trustee-2',
          createdBy: { id: 'user-2', name: 'U2' },
        }),
      ]);
      vi.mocked(mockTrusteesRepo.listTrustees).mockResolvedValue([
        MockData.getTrustee(),
        MockData.getTrustee(),
        MockData.getTrustee(),
        MockData.getTrustee(),
      ]);
      vi.mocked(mockUserGroupsRepo.getUserGroupsByNames).mockResolvedValue([
        makeUserGroup('USTP CAMS Trustee Admin', ['user-1', 'user-2', 'user-3', 'user-4']),
        makeUserGroup('USTP CAMS Trial Attorney', ['user-5']),
      ]);

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.totalTrustees).toBe(4);
      expect(metrics.trusteesWithNotes).toBe(2);
      expect(metrics.trusteesWithNotesPercent).toBe(50);
      expect(metrics.usersWithNotePermission).toBe(5);
      expect(metrics.uniqueNoteAuthors).toBe(2);
      expect(metrics.userEngagementPercent).toBe(40);
    });

    test('should return trusteesWithNotesPercent of 0 when totalTrustees is 0', async () => {
      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.totalTrustees).toBe(0);
      expect(metrics.trusteesWithNotesPercent).toBe(0);
    });

    test('should return userEngagementPercent of 0 when usersWithNotePermission is 0', async () => {
      vi.mocked(mockNotesRepo.getNotesSince).mockResolvedValue([
        MockData.getTrusteeNote({ createdBy: { id: 'user-1', name: 'U1' } }),
      ]);
      vi.mocked(mockTrusteesRepo.listTrustees).mockResolvedValue([MockData.getTrustee()]);
      vi.mocked(mockUserGroupsRepo.getUserGroupsByNames).mockResolvedValue([]);

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.usersWithNotePermission).toBe(0);
      expect(metrics.userEngagementPercent).toBe(0);
    });

    test('should leave authors no longer in a note-writing AD group out of engagement', async () => {
      vi.mocked(mockNotesRepo.getNotesSince).mockResolvedValue([
        MockData.getTrusteeNote({ createdBy: { id: 'user-1', name: 'U1' } }),
        MockData.getTrusteeNote({ createdBy: { id: 'removed-user', name: 'Removed' } }),
      ]);
      vi.mocked(mockUserGroupsRepo.getUserGroupsByNames).mockResolvedValue([
        makeUserGroup('USTP CAMS Trustee Admin', ['user-1']),
      ]);

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.uniqueNoteAuthors).toBe(2);
      expect(metrics.usersWithNotePermission).toBe(1);
      expect(metrics.userEngagementPercent).toBe(100);
    });

    test('should deduplicate users appearing in multiple groups', async () => {
      vi.mocked(mockUserGroupsRepo.getUserGroupsByNames).mockResolvedValue([
        makeUserGroup('USTP CAMS Trustee Admin', ['user-1', 'user-2']),
        makeUserGroup('USTP CAMS Trial Attorney', ['user-2', 'user-3']),
      ]);

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.usersWithNotePermission).toBe(3);
    });

    test('should return usersWithNotePermission of 0 when no groups match target roles', async () => {
      mockStorage.getRoleMapping = vi
        .fn()
        .mockReturnValue(new Map([['USTP CAMS Super User', CamsRole.SuperUser]]));

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.usersWithNotePermission).toBe(0);
    });
  });

  describe('runtime state', () => {
    test('should use lastSyncDate from state on subsequent runs', async () => {
      await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(mockNotesRepo.getNotesSince).toHaveBeenCalledWith(STORED_SYNC_DATE);
      expect(mockStateRepo.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ documentType: 'TRUSTEE_NOTES_METRICS_STATE' }),
      );
    });

    test('should fall back to 24 hours ago on first run when no state exists', async () => {
      vi.mocked(mockStateRepo.read).mockRejectedValue(
        new NotFoundError('RUNTIME-STATE-MONGO-REPOSITORY'),
      );
      const beforeCall = Date.now();

      await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      const calledWith = vi.mocked(mockNotesRepo.getNotesSince).mock.calls[0][0];
      const calledDate = new Date(calledWith).getTime();
      expect(calledDate).toBeLessThanOrEqual(beforeCall - 23 * 60 * 60 * 1000);
      expect(calledDate).toBeGreaterThanOrEqual(beforeCall - 25 * 60 * 60 * 1000);
    });

    test('should rethrow non-NotFound errors from state repo', async () => {
      vi.mocked(mockStateRepo.read).mockRejectedValue(new Error('DB connection failed'));

      await expect(new TrusteeNotesMetricsUseCase().gatherMetrics(context)).rejects.toThrow(
        'DB connection failed',
      );
    });
  });

  test('should count from AD groups, not permissions, and log that, when cams-role-assignments is off', async () => {
    const permissionsSpy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles');
    vi.mocked(mockUserGroupsRepo.getUserGroupsByNames).mockResolvedValue([
      makeUserGroup('USTP CAMS Trustee Admin', ['user-1', 'user-2']),
    ]);
    const info = vi.spyOn(context.logger, 'info');

    await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

    expect(permissionsSpy).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(
      'TRUSTEE-NOTES-METRICS',
      expect.any(String),
      expect.objectContaining({ source: 'ad-groups', usersWithNotePermission: 2 }),
    );
  });

  describe('when cams-role-assignments is on', () => {
    let permissionsSpy: MockInstance<UserRoleAssignmentRepository['findActiveByRoles']>;

    beforeEach(() => {
      context.featureFlags['cams-role-assignments'] = true;
      permissionsSpy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles');
    });

    test('should count each user allowed to write trustee notes once, from their permissions', async () => {
      permissionsSpy.mockResolvedValue([
        MockData.getUserRoleAssignment({ userId: 'user-1', role: CamsRole.TrialAttorney }),
        MockData.getUserRoleAssignment({
          userId: 'user-1',
          role: CamsRole.TrusteeAdmin,
          regionId: null,
          officeCode: null,
        }),
        MockData.getUserRoleAssignment({ userId: 'user-2', role: CamsRole.Paralegal }),
        MockData.getUserRoleAssignment({ userId: 'user-3', role: CamsRole.Auditor }),
      ]);
      vi.mocked(mockNotesRepo.getNotesSince).mockResolvedValue([
        MockData.getTrusteeNote({ createdBy: { id: 'user-2', name: 'U2' } }),
      ]);

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.usersWithNotePermission).toBe(3);
      expect(metrics.userEngagementPercent).toBe(33);
    });

    test('should leave authors whose permission was revoked out of engagement', async () => {
      permissionsSpy.mockResolvedValue([
        MockData.getUserRoleAssignment({ userId: 'user-1', role: CamsRole.TrialAttorney }),
        MockData.getUserRoleAssignment({ userId: 'user-2', role: CamsRole.Paralegal }),
      ]);
      vi.mocked(mockNotesRepo.getNotesSince).mockResolvedValue([
        MockData.getTrusteeNote({ createdBy: { id: 'user-1', name: 'U1' } }),
        MockData.getTrusteeNote({ createdBy: { id: 'revoked-1', name: 'R1' } }),
        MockData.getTrusteeNote({ createdBy: { id: 'revoked-2', name: 'R2' } }),
      ]);

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(metrics.uniqueNoteAuthors).toBe(3);
      expect(metrics.usersWithNotePermission).toBe(2);
      expect(metrics.userEngagementPercent).toBe(50);
    });

    test('should read exactly the note-writing roles from permissions and not the synced AD groups', async () => {
      permissionsSpy.mockResolvedValue([]);

      const metrics = await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(new Set(permissionsSpy.mock.calls[0][0])).toEqual(
        new Set([...OversightRoles, CamsRole.TrusteeAdmin]),
      );
      expect(mockUserGroupsRepo.getUserGroupsByNames).not.toHaveBeenCalled();
      expect(metrics.usersWithNotePermission).toBe(0);
      expect(metrics.userEngagementPercent).toBe(0);
    });

    test('should log that the count came from permissions', async () => {
      permissionsSpy.mockResolvedValue([MockData.getUserRoleAssignment({ userId: 'user-1' })]);
      const info = vi.spyOn(context.logger, 'info');

      await new TrusteeNotesMetricsUseCase().gatherMetrics(context);

      expect(info).toHaveBeenCalledWith(
        'TRUSTEE-NOTES-METRICS',
        expect.any(String),
        expect.objectContaining({ source: 'permissions', usersWithNotePermission: 1 }),
      );
    });

    test('should fail the run, not report zero, when permissions cannot be read', async () => {
      permissionsSpy.mockRejectedValue(new Error('cosmos unavailable'));

      await expect(new TrusteeNotesMetricsUseCase().gatherMetrics(context)).rejects.toThrow(
        'cosmos unavailable',
      );
      expect(mockStateRepo.upsert).not.toHaveBeenCalled();
    });
  });
});

import { vi } from 'vitest';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import MockUserGroupGateway from '../../testing/mock-gateways/mock-user-group-gateway';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { activeKeyFor, NO_REGION, UserRoleAssignment } from '@common/cams/user-access';
import { CamsUserReference, UserGroup } from '@common/cams/users';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import factory from '../../factory';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';
import { computeNextBackoffMs } from '../dataflows/dataflow-backoff';
import { resetCamsUsersCache, UserAccessUseCase } from './user-access';
import MigrateAdPermissions, {
  AdMigrationPassOutcome,
  INITIAL_AD_MIGRATION_STATE,
} from './migrate-ad-permissions';

const MANHATTAN = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!;
const BUFFALO = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Buffalo')!;

const MIGRATION = 'Initial Migration from AD';

const PHILADELPHIA = [...MOCKED_USTP_OFFICE_DATA_MAP.values()].find(
  (office) => office.regionId === '3' && office.officeName === 'Philadelphia',
)!;

const ALEX: CamsUserReference = { id: 'okta-alex', name: 'Alex' };
const BLAIR: CamsUserReference = { id: 'okta-blair', name: 'Blair' };
const CASEY: CamsUserReference = { id: 'okta-casey', name: 'Casey' };
const EMERY: CamsUserReference = { id: 'okta-emery', name: 'Emery' };
const HARPER: CamsUserReference = { id: 'okta-harper', name: 'Harper' };
const FINLEY: CamsUserReference = { id: 'okta-finley', name: 'Finley' };
const GRAY: CamsUserReference = { id: 'okta-gray', name: 'Gray' };
const DEVON: CamsUserReference = { id: 'okta-devon', name: 'Devon' };
const NON_MEMBER: CamsUserReference = { id: 'okta-former', name: 'Former Employee' };

const TRIAL_ATTORNEY_GROUP = 'USTP CAMS Trial Attorney';
const PARALEGAL_GROUP = 'USTP CAMS Paralegal';
const SUPER_USER_GROUP = 'USTP CAMS Super User';
const CASE_ASSIGNMENT_MANAGER_GROUP = 'USTP CAMS Case Assignment Manager';
const TRUSTEE_ADMIN_GROUP = 'USTP CAMS Trustee Admin';
const PRIVILEGED_IDENTITY_GROUP = 'USTP CAMS Privileged Identity Management';

type Office = { regionId: string; officeCode: string };
const inOffice = (role: string, office: Office) => ({
  role,
  regionId: office.regionId,
  officeCode: office.officeCode,
  assignedByName: MIGRATION,
});
const withNoRegion = (role: string) => ({
  role,
  regionId: NO_REGION,
  officeCode: NO_REGION,
  assignedByName: MIGRATION,
});

describe('MigrateAdPermissions', () => {
  let context: ApplicationContext;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetCamsUsersCache();
    MockMongoRepository.clearRoleAssignments();
    context = await createMockApplicationContext();
    context.session = undefined;
  });

  /** AD membership as syncOfficeStaff stores it: each group with its members. */
  function givenAdGroups(groups: Record<string, CamsUserReference[]>) {
    return vi
      .spyOn(MockMongoRepository.prototype, 'getUserGroupsByNames')
      .mockImplementation(async (_context: ApplicationContext, names: string[]) =>
        Object.entries(groups)
          .filter(([groupName]) => names.includes(groupName))
          .map(([groupName, users]): UserGroup => ({ id: `id-${groupName}`, groupName, users })),
      );
  }

  function givenCamsUsers(users: CamsUserReference[]) {
    return vi
      .spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers')
      .mockResolvedValue({ id: 'cams-users', name: 'USTP Cams Users', users });
  }

  /** A permission a Super User granted before the migration. */
  async function givenHeld(
    user: CamsUserReference,
    role: CamsRoleType,
    regionId: string | null,
    officeCode: string | null,
  ) {
    const permission: UserRoleAssignment = {
      documentType: 'USER_ROLE_ASSIGNMENT',
      id: `held-${user.id}-${role}`,
      userId: user.id,
      userName: user.name,
      role,
      regionId,
      officeCode,
      assignedBy: 'super-1',
      assignedByName: 'A Super User',
      assignedAt: '2026-12-01T00:00:00.000Z',
      active: true,
      activeKey: activeKeyFor(role, regionId, officeCode),
    };
    await factory.getUserRoleAssignmentRepository(context).create(permission);
  }

  function spyOnAuditWrites() {
    const createSpy = vi.spyOn(MockMongoRepository.prototype, 'create');
    return () =>
      createSpy.mock.calls
        .map(([item]) => item)
        .filter((item) => item.documentType === 'ROLE_ASSIGNMENT_AUDIT');
  }

  async function heldBy(user: CamsUserReference) {
    const held = await factory
      .getUserRoleAssignmentRepository(context)
      .findActiveByUserIds([user.id]);
    return held.map(({ role, regionId, officeCode, assignedByName }) => ({
      role,
      regionId,
      officeCode,
      assignedByName,
    }));
  }

  async function runMigration() {
    const outcome = await MigrateAdPermissions.runMigrationPass(
      context,
      INITIAL_AD_MIGRATION_STATE,
    );
    expect(outcome.error).toBeUndefined();
    expect(outcome.data?.kind).toBe('complete');
    return outcome.data as Extract<AdMigrationPassOutcome, { kind: 'complete' }>;
  }

  test('Alex: one permission per AD role group per AD office group', async () => {
    givenCamsUsers([ALEX]);
    givenAdGroups({
      [TRIAL_ATTORNEY_GROUP]: [ALEX],
      [PARALEGAL_GROUP]: [ALEX],
      [MANHATTAN.idpGroupName]: [ALEX],
      [BUFFALO.idpGroupName]: [ALEX],
    });

    await runMigration();

    expect(await heldBy(ALEX)).toEqual([
      inOffice(CamsRole.TrialAttorney, MANHATTAN),
      inOffice(CamsRole.TrialAttorney, BUFFALO),
      inOffice(CamsRole.Paralegal, MANHATTAN),
      inOffice(CamsRole.Paralegal, BUFFALO),
    ]);
  });

  test('Blair: in every office of a region, still one permission per office and none for All Offices', async () => {
    givenCamsUsers([BLAIR]);
    givenAdGroups({
      [TRIAL_ATTORNEY_GROUP]: [BLAIR],
      [MANHATTAN.idpGroupName]: [BLAIR],
      [BUFFALO.idpGroupName]: [BLAIR],
    });

    await runMigration();

    expect(await heldBy(BLAIR)).toEqual([
      inOffice(CamsRole.TrialAttorney, MANHATTAN),
      inOffice(CamsRole.TrialAttorney, BUFFALO),
    ]);
  });

  test('Casey: Super User with no office, plus each other role group in each office group', async () => {
    givenCamsUsers([CASEY]);
    givenAdGroups({
      [SUPER_USER_GROUP]: [CASEY],
      [CASE_ASSIGNMENT_MANAGER_GROUP]: [CASEY],
      [PHILADELPHIA.idpGroupName]: [CASEY],
    });

    await runMigration();

    expect(await heldBy(CASEY)).toEqual([
      { role: CamsRole.SuperUser, regionId: null, officeCode: null, assignedByName: MIGRATION },
      inOffice(CamsRole.CaseAssignmentManager, PHILADELPHIA),
    ]);
  });

  test('Emery: role groups and no office group become each role with No Region', async () => {
    givenCamsUsers([EMERY]);
    givenAdGroups({
      [TRIAL_ATTORNEY_GROUP]: [EMERY],
      [TRUSTEE_ADMIN_GROUP]: [EMERY],
    });

    await runMigration();

    expect(await heldBy(EMERY)).toEqual([
      withNoRegion(CamsRole.TrialAttorney),
      withNoRegion(CamsRole.TrusteeAdmin),
    ]);
  });

  test('Harper: the Privileged Identity Management group grants nothing, and other roles still migrate', async () => {
    givenCamsUsers([HARPER]);
    givenAdGroups({
      [PRIVILEGED_IDENTITY_GROUP]: [HARPER],
      [PARALEGAL_GROUP]: [HARPER],
      [MANHATTAN.idpGroupName]: [HARPER],
    });

    const { summary } = await runMigration();

    expect(await heldBy(HARPER)).toEqual([inOffice(CamsRole.Paralegal, MANHATTAN)]);
    expect(summary.results).toEqual([
      expect.objectContaining({ userId: HARPER.id, outcome: 'migrated' }),
    ]);
  });

  test('Harper: with no other role group, a Privileged Identity Management member is skipped, not failed', async () => {
    givenCamsUsers([HARPER]);
    givenAdGroups({
      [PRIVILEGED_IDENTITY_GROUP]: [HARPER],
      [MANHATTAN.idpGroupName]: [HARPER],
    });

    const { summary } = await runMigration();

    expect(await heldBy(HARPER)).toEqual([]);
    expect(summary.results).toEqual([
      {
        userId: HARPER.id,
        userName: 'Harper',
        outcome: 'skipped',
        reason: 'office group without a role group',
      },
    ]);
  });

  test('Devon: an office group without a role group is skipped with the reason', async () => {
    givenCamsUsers([DEVON]);
    givenAdGroups({ [MANHATTAN.idpGroupName]: [DEVON] });

    const { summary } = await runMigration();

    expect(await heldBy(DEVON)).toEqual([]);
    expect(summary.results).toEqual([
      {
        userId: DEVON.id,
        userName: 'Devon',
        outcome: 'skipped',
        reason: 'office group without a role group',
      },
    ]);
  });

  test('should skip a user not in USTP Cams Users', async () => {
    givenCamsUsers([ALEX]);
    givenAdGroups({
      [TRIAL_ATTORNEY_GROUP]: [ALEX, NON_MEMBER],
      [MANHATTAN.idpGroupName]: [ALEX, NON_MEMBER],
    });

    const { summary } = await runMigration();

    expect(await heldBy(NON_MEMBER)).toEqual([]);
    expect(summary.results).toContainEqual({
      userId: NON_MEMBER.id,
      userName: 'Former Employee',
      outcome: 'skipped',
      reason: 'not in USTP Cams Users',
    });
  });

  // Decision 15: the USTP Cams Users members are read from Okta once per run, not once per grant.
  test('should read the USTP Cams Users members from Okta once per run', async () => {
    const membersSpy = givenCamsUsers([ALEX, BLAIR]);
    givenAdGroups({
      [TRIAL_ATTORNEY_GROUP]: [ALEX, BLAIR],
      [MANHATTAN.idpGroupName]: [ALEX, BLAIR],
      [BUFFALO.idpGroupName]: [ALEX, BLAIR],
    });

    await runMigration();

    expect(membersSpy).toHaveBeenCalledTimes(1);
  });

  test('Finley: keeps a broader permission and is granted nothing it covers', async () => {
    givenCamsUsers([FINLEY]);
    givenAdGroups({
      [TRIAL_ATTORNEY_GROUP]: [FINLEY],
      [MANHATTAN.idpGroupName]: [FINLEY],
    });
    await givenHeld(FINLEY, CamsRole.TrialAttorney, MANHATTAN.regionId, null);

    const { summary } = await runMigration();

    expect(await heldBy(FINLEY)).toEqual([
      {
        role: CamsRole.TrialAttorney,
        regionId: MANHATTAN.regionId,
        officeCode: null,
        assignedByName: 'A Super User',
      },
    ]);
    expect(summary.results).toEqual([
      { userId: FINLEY.id, userName: 'Finley', outcome: 'unchanged' },
    ]);
  });

  test('Emery: No Region is added beside an All Regions permission for the same role', async () => {
    givenCamsUsers([EMERY]);
    givenAdGroups({ [TRUSTEE_ADMIN_GROUP]: [EMERY] });
    await givenHeld(EMERY, CamsRole.TrusteeAdmin, null, null);

    await runMigration();

    expect(await heldBy(EMERY)).toEqual([
      {
        role: CamsRole.TrusteeAdmin,
        regionId: null,
        officeCode: null,
        assignedByName: 'A Super User',
      },
      withNoRegion(CamsRole.TrusteeAdmin),
    ]);
  });

  test('Gray: a permission AD does not give is left alone', async () => {
    givenCamsUsers([GRAY]);
    givenAdGroups({
      [PARALEGAL_GROUP]: [GRAY],
      [BUFFALO.idpGroupName]: [GRAY],
    });
    await givenHeld(GRAY, CamsRole.Auditor, PHILADELPHIA.regionId, PHILADELPHIA.officeCode);

    await runMigration();

    expect(await heldBy(GRAY)).toEqual([
      {
        role: CamsRole.Auditor,
        regionId: PHILADELPHIA.regionId,
        officeCode: PHILADELPHIA.officeCode,
        assignedByName: 'A Super User',
      },
      inOffice(CamsRole.Paralegal, BUFFALO),
    ]);
  });

  test('should grant a role in an office where the user holds a different role', async () => {
    givenCamsUsers([GRAY]);
    givenAdGroups({
      [PARALEGAL_GROUP]: [GRAY],
      [MANHATTAN.idpGroupName]: [GRAY],
    });
    await givenHeld(GRAY, CamsRole.Auditor, MANHATTAN.regionId, MANHATTAN.officeCode);

    await runMigration();

    expect(await heldBy(GRAY)).toEqual([
      {
        role: CamsRole.Auditor,
        regionId: MANHATTAN.regionId,
        officeCode: MANHATTAN.officeCode,
        assignedByName: 'A Super User',
      },
      inOffice(CamsRole.Paralegal, MANHATTAN),
    ]);
  });

  test("should not count another user's permission as covering this user's", async () => {
    givenCamsUsers([ALEX, BLAIR]);
    givenAdGroups({
      [TRIAL_ATTORNEY_GROUP]: [ALEX, BLAIR],
      [MANHATTAN.idpGroupName]: [ALEX, BLAIR],
    });
    await givenHeld(BLAIR, CamsRole.TrialAttorney, MANHATTAN.regionId, MANHATTAN.officeCode);

    await runMigration();

    expect(await heldBy(ALEX)).toEqual([inOffice(CamsRole.TrialAttorney, MANHATTAN)]);
  });

  describe('running again', () => {
    beforeEach(() => {
      givenCamsUsers([ALEX]);
      givenAdGroups({
        [PARALEGAL_GROUP]: [ALEX],
        [MANHATTAN.idpGroupName]: [ALEX],
        [BUFFALO.idpGroupName]: [ALEX],
      });
    });

    test('should create no duplicates and write no audit', async () => {
      await runMigration();
      const firstRun = await heldBy(ALEX);
      const audits = spyOnAuditWrites();

      const { summary } = await runMigration();

      expect(await heldBy(ALEX)).toEqual(firstRun);
      expect(audits()).toEqual([]);
      expect(summary.results).toEqual([
        { userId: ALEX.id, userName: 'Alex', outcome: 'unchanged' },
      ]);
    });

    test('should grant again, with an audit, a migrated permission a Super User removed', async () => {
      await runMigration();
      const repository = factory.getUserRoleAssignmentRepository(context);
      const [buffalo] = (await repository.findActiveByUserIds([ALEX.id])).filter(
        (permission) => permission.officeCode === BUFFALO.officeCode,
      );
      await repository.deactivate(buffalo);
      const audits = spyOnAuditWrites();

      await runMigration();

      expect(await heldBy(ALEX)).toEqual(
        expect.arrayContaining([inOffice(CamsRole.Paralegal, BUFFALO)]),
      );
      expect(audits()).toEqual([
        expect.objectContaining({
          action: 'CREATED',
          role: CamsRole.Paralegal,
          officeCode: BUFFALO.officeCode,
          performedByName: MIGRATION,
        }),
      ]);
    });
  });

  test('should end with a summary of who was migrated with what, who was skipped, and the No Region attorneys', async () => {
    givenCamsUsers([ALEX, CASEY, EMERY, DEVON, GRAY]);
    givenAdGroups({
      [SUPER_USER_GROUP]: [CASEY],
      [CASE_ASSIGNMENT_MANAGER_GROUP]: [CASEY],
      [TRIAL_ATTORNEY_GROUP]: [ALEX, EMERY],
      [MANHATTAN.idpGroupName]: [ALEX, DEVON],
      [PHILADELPHIA.idpGroupName]: [CASEY],
    });
    // Held before the run, from a Super User: listed too, as it holds after the run.
    await givenHeld(GRAY, CamsRole.LeadTrialAttorney, NO_REGION, NO_REGION);

    const { summary } = await runMigration();

    expect(summary.results).toEqual([
      {
        userId: ALEX.id,
        userName: 'Alex',
        outcome: 'migrated',
        granted: ['Trial Attorney, Region 2 - Manhattan'],
      },
      {
        userId: CASEY.id,
        userName: 'Casey',
        outcome: 'migrated',
        granted: ['Super User', 'Case Assignment Manager, Region 3 - Philadelphia'],
      },
      {
        userId: DEVON.id,
        userName: 'Devon',
        outcome: 'skipped',
        reason: 'office group without a role group',
      },
      {
        userId: EMERY.id,
        userName: 'Emery',
        outcome: 'migrated',
        granted: ['Trial Attorney, No Region'],
      },
    ]);
    expect(summary.noRegionAttorneys).toEqual([
      { userId: EMERY.id, userName: 'Emery', role: 'Trial Attorney' },
      { userId: GRAY.id, userName: 'Gray', role: 'Lead Trial Attorney' },
    ]);
  });

  describe('errors', () => {
    const originalGrant = UserAccessUseCase.prototype.grantPermission;

    /** Fails the given user's grants with the error (once, or every time), granting the rest. */
    function failGrantsFor(user: CamsUserReference, error: Error, times = Infinity) {
      let failures = 0;
      return vi.spyOn(UserAccessUseCase.prototype, 'grantPermission').mockImplementation(function (
        this: UserAccessUseCase,
        ...args
      ) {
        if (args[1].userId === user.id && failures < times) {
          failures++;
          return Promise.reject(error);
        }
        return originalGrant.apply(this, args);
      });
    }

    beforeEach(() => {
      givenCamsUsers([ALEX, BLAIR]);
      givenAdGroups({
        [TRIAL_ATTORNEY_GROUP]: [ALEX, BLAIR],
        [MANHATTAN.idpGroupName]: [ALEX, BLAIR],
      });
    });

    test('should log a failed user with the id and message only, and migrate the rest', async () => {
      failGrantsFor(ALEX, Object.assign(new Error('write refused'), { data: { item: 'payload' } }));
      const errorSpy = vi.spyOn(context.logger, 'error');

      const { summary } = await runMigration();

      expect(errorSpy).toHaveBeenCalledWith(
        'MIGRATE-AD-PERMISSIONS-USE-CASE',
        `Failed to migrate the AD access of user ${ALEX.id}: write refused`,
      );
      expect(errorSpy.mock.calls[0]).toHaveLength(2);
      expect(summary.results).toEqual([
        { userId: ALEX.id, userName: 'Alex', outcome: 'failed', granted: [] },
        {
          userId: BLAIR.id,
          userName: 'Blair',
          outcome: 'migrated',
          granted: ['Trial Attorney, Region 2 - Manhattan'],
        },
      ]);
    });

    test('should list the grants a failed user received before the failure', async () => {
      givenAdGroups({
        [TRIAL_ATTORNEY_GROUP]: [ALEX],
        [MANHATTAN.idpGroupName]: [ALEX],
        [BUFFALO.idpGroupName]: [ALEX],
      });
      vi.spyOn(UserAccessUseCase.prototype, 'grantPermission').mockImplementation(function (
        this: UserAccessUseCase,
        ...args
      ) {
        if (args[1].officeCode === BUFFALO.officeCode) {
          return Promise.reject(new Error('write refused'));
        }
        return originalGrant.apply(this, args);
      });

      const { summary } = await runMigration();

      expect(summary.results).toEqual([
        {
          userId: ALEX.id,
          userName: 'Alex',
          outcome: 'failed',
          granted: ['Trial Attorney, Region 2 - Manhattan'],
        },
      ]);
    });

    /** Throttles the audit writes (once, or every time); every other write goes through. */
    function throttleAuditWrites(times = Infinity) {
      const originalCreate = MockMongoRepository.prototype.create;
      let throttled = 0;
      vi.spyOn(MockMongoRepository.prototype, 'create').mockImplementation(function (
        this: MockMongoRepository,
        ...args
      ) {
        if (args[0]?.documentType === 'ROLE_ASSIGNMENT_AUDIT' && throttled < times) {
          throttled++;
          return Promise.reject(new TooManyRequestsError('TEST'));
        }
        return originalCreate.apply(this, args);
      });
    }

    test('should retry a rate-limited audit write in place, so the permission keeps its audit record', async () => {
      givenAdGroups({ [TRIAL_ATTORNEY_GROUP]: [ALEX], [MANHATTAN.idpGroupName]: [ALEX] });
      throttleAuditWrites(1);
      const audits = spyOnAuditWrites();

      const outcome = await MigrateAdPermissions.runMigrationPass(
        context,
        INITIAL_AD_MIGRATION_STATE,
        { baseDelayMs: 1 },
      );

      expect(outcome.data?.kind).toBe('complete');
      expect(audits()).toEqual([
        expect.objectContaining({ action: 'CREATED', userId: ALEX.id, performedByName: MIGRATION }),
        expect.objectContaining({ action: 'CREATED', userId: ALEX.id, performedByName: MIGRATION }),
      ]);
    });

    test('should log the audit record it could not write when the audit write is throttled past the budget', async () => {
      givenAdGroups({ [TRIAL_ATTORNEY_GROUP]: [ALEX], [MANHATTAN.idpGroupName]: [ALEX] });
      throttleAuditWrites();
      const errorSpy = vi.spyOn(context.logger, 'error');

      await MigrateAdPermissions.runMigrationPass(context, INITIAL_AD_MIGRATION_STATE, {
        startedAt: Date.now(),
        safeThresholdMs: 60_000,
        baseDelayMs: 60_000,
      });

      expect(await heldBy(ALEX)).toEqual([inOffice(CamsRole.TrialAttorney, MANHATTAN)]);
      expect(errorSpy).toHaveBeenCalledWith(
        'USER-ACCESS-USE-CASE',
        expect.stringContaining('ROLE_ASSIGNMENT_AUDIT write failed'),
        { audit: expect.objectContaining({ action: 'CREATED', userId: ALEX.id }) },
      );
    });

    test('should retry a rate-limited grant in place', async () => {
      failGrantsFor(ALEX, new TooManyRequestsError('TEST'), 1);

      const outcome = await MigrateAdPermissions.runMigrationPass(
        context,
        INITIAL_AD_MIGRATION_STATE,
        { baseDelayMs: 1 },
      );

      expect(outcome.data).toEqual(
        expect.objectContaining({
          kind: 'complete',
          summary: expect.objectContaining({
            results: [
              expect.objectContaining({ userId: ALEX.id, outcome: 'migrated' }),
              expect.objectContaining({ userId: BLAIR.id, outcome: 'migrated' }),
            ],
          }),
        }),
      );
    });

    test('should escape with the grants made so far when the backoff would not fit the invocation budget', async () => {
      failGrantsFor(BLAIR, new TooManyRequestsError('TEST'));

      const outcome = await MigrateAdPermissions.runMigrationPass(
        context,
        { grantedEarlier: 5 },
        { startedAt: Date.now(), safeThresholdMs: 60_000, baseDelayMs: 60_000 },
      );

      // Alex's one grant this pass is added to the five carried in.
      expect(outcome.data).toEqual({
        kind: 'escape',
        state: { grantedEarlier: 6 },
        backoffSeconds: Math.ceil(computeNextBackoffMs(0, 60_000) / 1000),
      });
    });

    test('should fail the run when the AD groups cannot be read', async () => {
      vi.spyOn(MockMongoRepository.prototype, 'getUserGroupsByNames').mockRejectedValue(
        new Error('unreachable'),
      );

      const outcome = await MigrateAdPermissions.runMigrationPass(
        context,
        INITIAL_AD_MIGRATION_STATE,
      );

      expect(outcome.error).toEqual(
        expect.objectContaining({ message: 'Failed to migrate AD access to permissions.' }),
      );
    });

    test.each([
      ['reading the AD groups', 'getUserGroupsByNames', 5],
      ['reading the held permissions', 'findActiveByUserIds', 5],
      // By the last read every grant is written, so the state counts this pass's two as well.
      ['reading the No Region attorneys', 'findActiveByRoles', 7],
    ] as const)(
      'should escape, carrying the grants made so far, when throttled %s past the budget',
      async (_description, method, grantedEarlier) => {
        vi.spyOn(MockMongoRepository.prototype, method).mockRejectedValue(
          new TooManyRequestsError('TEST'),
        );

        const outcome = await MigrateAdPermissions.runMigrationPass(
          context,
          { grantedEarlier: 5 },
          { startedAt: Date.now(), safeThresholdMs: 60_000, baseDelayMs: 60_000 },
        );

        expect(outcome.data).toEqual(
          expect.objectContaining({ kind: 'escape', state: { grantedEarlier } }),
        );
      },
    );
  });

  describe('a continuation', () => {
    beforeEach(() => {
      givenCamsUsers([ALEX]);
      givenAdGroups({ [TRIAL_ATTORNEY_GROUP]: [ALEX], [MANHATTAN.idpGroupName]: [ALEX] });
    });

    test('should report the grants of earlier passes when a continuation completes', async () => {
      const outcome = await MigrateAdPermissions.runMigrationPass(context, { grantedEarlier: 5 });

      expect(outcome.data).toEqual(
        expect.objectContaining({ summary: expect.objectContaining({ grantedEarlier: 5 }) }),
      );
    });
  });
});

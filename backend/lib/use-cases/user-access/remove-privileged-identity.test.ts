import { vi } from 'vitest';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { activeKeyFor, UserRoleAssignment } from '@common/cams/user-access';
import { CamsUserReference } from '@common/cams/users';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import { ApplicationContext } from '../../adapters/types/basic';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';
import factory from '../../factory';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import RemovePrivilegedIdentity from './remove-privileged-identity';

const MANHATTAN = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!;
const HARPER: CamsUserReference = { id: 'okta-harper', name: 'Harper' };
const INDIGO: CamsUserReference = { id: 'okta-indigo', name: 'Indigo' };

function permission(
  user: CamsUserReference,
  role: CamsRoleType,
  regionId: string | null = null,
  officeCode: string | null = null,
): UserRoleAssignment {
  return {
    documentType: 'USER_ROLE_ASSIGNMENT',
    id: `${user.id}-${role}`,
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
}

const privilegedIdentity = (user: CamsUserReference) =>
  permission(user, CamsRole.PrivilegedIdentityUser);

describe('RemovePrivilegedIdentity', () => {
  let context: ApplicationContext;

  beforeEach(async () => {
    vi.restoreAllMocks();
    MockMongoRepository.clearRoleAssignments();
    context = await createMockApplicationContext();
    // A dataflow has no signed-in user.
    context.session = undefined;
    context.featureFlags['cams-role-assignments'] = true;
  });

  async function hold(...permissions: UserRoleAssignment[]) {
    const repository = factory.getUserRoleAssignmentRepository(context);
    for (const held of permissions) await repository.create(held);
  }

  async function rolesHeldBy(user: CamsUserReference) {
    const held = await factory
      .getUserRoleAssignmentRepository(context)
      .findActiveByUserIds([user.id]);
    return held.map(({ role }) => role);
  }

  function spyOnAuditWrites() {
    const createSpy = vi.spyOn(MockMongoRepository.prototype, 'create');
    return () =>
      createSpy.mock.calls
        .map(([item]) => item)
        .filter((item) => item.documentType === 'ROLE_ASSIGNMENT_AUDIT');
  }

  /** Fails the removal of one user's permissions, the given number of times. */
  function failRemovalsFor(user: CamsUserReference, error: Error, times = Infinity) {
    const original = MockMongoRepository.prototype.deactivate;
    let failed = 0;
    return vi.spyOn(MockMongoRepository.prototype, 'deactivate').mockImplementation(function (
      this: MockMongoRepository,
      ref,
    ) {
      if (ref.userId === user.id && failed < times) {
        failed++;
        return Promise.reject(error);
      }
      return original.call(this, ref);
    });
  }

  test('should remove Privileged Identity User from every holder and keep their other permissions', async () => {
    const auditor = permission(HARPER, CamsRole.Auditor, MANHATTAN.regionId, MANHATTAN.officeCode);
    await hold(privilegedIdentity(HARPER), auditor, privilegedIdentity(INDIGO));

    const summary = await RemovePrivilegedIdentity.removeFromEveryone(context);

    expect(await rolesHeldBy(HARPER)).toEqual([CamsRole.Auditor]);
    expect(await rolesHeldBy(INDIGO)).toEqual([]);
    expect(summary).toEqual({ removed: 2, failed: 0, stillHolding: 0 });
  });

  test('should audit each removal as made by the cleanup and clear the cached sessions', async () => {
    await hold(privilegedIdentity(HARPER));
    const audits = spyOnAuditWrites();
    const clearSessions = vi.spyOn(MockMongoRepository.prototype, 'deleteByUserId');

    await RemovePrivilegedIdentity.removeFromEveryone(context);

    expect(audits()).toEqual([
      expect.objectContaining({
        action: 'DEACTIVATED',
        userId: HARPER.id,
        role: CamsRole.PrivilegedIdentityUser,
        performedBy: 'SYSTEM_PRIVILEGED_IDENTITY_CLEANUP',
        performedByName: 'System — Privileged Identity retired',
        replacedByAssignmentId: null,
      }),
    ]);
    expect(clearSessions).toHaveBeenCalledExactlyOnceWith(HARPER.id);
  });

  test('should do nothing when nobody holds it', async () => {
    await hold(permission(HARPER, CamsRole.SuperUser));
    const deactivate = vi.spyOn(MockMongoRepository.prototype, 'deactivate');

    const summary = await RemovePrivilegedIdentity.removeFromEveryone(context);

    expect(summary).toEqual({ removed: 0, failed: 0, stillHolding: 0 });
    expect(deactivate).not.toHaveBeenCalled();
  });

  test('should log a failed removal by user id without the name, and remove the others', async () => {
    await hold(privilegedIdentity(HARPER), privilegedIdentity(INDIGO));
    failRemovalsFor(HARPER, new Error('cosmos unavailable'));
    const errorSpy = vi.spyOn(context.logger, 'error');

    const summary = await RemovePrivilegedIdentity.removeFromEveryone(context);

    expect(await rolesHeldBy(HARPER)).toEqual([CamsRole.PrivilegedIdentityUser]);
    expect(await rolesHeldBy(INDIGO)).toEqual([]);
    expect(summary).toEqual({ removed: 1, failed: 1, stillHolding: 1 });
    expect(errorSpy).toHaveBeenCalledExactlyOnceWith(
      'REMOVE-PRIVILEGED-IDENTITY-USE-CASE',
      'Failed to remove Privileged Identity User from user okta-harper: cosmos unavailable',
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(HARPER.name);
  });

  test('should remove only what is left on a second run, without repeating an audit record', async () => {
    await hold(privilegedIdentity(HARPER), privilegedIdentity(INDIGO));
    failRemovalsFor(HARPER, new Error('cosmos unavailable'), 1);
    const audits = spyOnAuditWrites();
    await RemovePrivilegedIdentity.removeFromEveryone(context);

    const summary = await RemovePrivilegedIdentity.removeFromEveryone(context);

    expect(summary).toEqual({ removed: 1, failed: 0, stillHolding: 0 });
    expect(audits().map((audit) => audit.userId)).toEqual([INDIGO.id, HARPER.id]);
  });

  test('should count someone who gains the permission during the run as still holding it', async () => {
    await hold(privilegedIdentity(HARPER));
    const original = MockMongoRepository.prototype.deactivate;
    vi.spyOn(MockMongoRepository.prototype, 'deactivate').mockImplementationOnce(async function (
      this: MockMongoRepository,
      ref,
    ) {
      await hold(privilegedIdentity(INDIGO));
      return original.call(this, ref);
    });

    const summary = await RemovePrivilegedIdentity.removeFromEveryone(context);

    expect(summary).toEqual({ removed: 1, failed: 0, stillHolding: 1 });
  });

  test('should fail the run, keeping the removals, when the read after them fails', async () => {
    await hold(privilegedIdentity(HARPER));
    vi.spyOn(MockMongoRepository.prototype, 'findActiveByFilter')
      .mockResolvedValueOnce([privilegedIdentity(HARPER)])
      .mockRejectedValueOnce(new Error('cosmos unavailable'));

    await expect(RemovePrivilegedIdentity.removeFromEveryone(context)).rejects.toThrow(
      'cosmos unavailable',
    );

    expect(await rolesHeldBy(HARPER)).toEqual([]);
  });

  test('should refuse to run while cams-role-assignments is off', async () => {
    await hold(privilegedIdentity(HARPER));
    context.featureFlags['cams-role-assignments'] = false;

    await expect(RemovePrivilegedIdentity.removeFromEveryone(context)).rejects.toThrow(
      'cams-role-assignments is off',
    );

    expect(await rolesHeldBy(HARPER)).toEqual([CamsRole.PrivilegedIdentityUser]);
  });

  describe('when Cosmos throttles the run', () => {
    const throttled = new TooManyRequestsError('TEST');
    // The first backoff (twice the base delay) does not fit this budget.
    const noTimeToRetry = () => ({
      startedAt: Date.now(),
      safeThresholdMs: 60_000,
      baseDelayMs: 60_000,
    });

    test('should retry a throttled read, removal and audit write in place', async () => {
      await hold(privilegedIdentity(HARPER));
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByFilter').mockRejectedValueOnce(
        throttled,
      );
      failRemovalsFor(HARPER, throttled, 1);
      const audits = spyOnAuditWrites();
      vi.spyOn(MockMongoRepository.prototype, 'create').mockRejectedValueOnce(throttled);
      const infoSpy = vi.spyOn(context.logger, 'info');

      const summary = await RemovePrivilegedIdentity.removeFromEveryone(context, {
        baseDelayMs: 1,
      });

      expect(summary).toEqual({ removed: 1, failed: 0, stillHolding: 0 });
      // The throttled attempt and the retry that succeeded.
      expect(audits()).toHaveLength(2);
      expect(infoSpy).toHaveBeenCalledWith(
        'REMOVE-PRIVILEGED-IDENTITY-USE-CASE',
        expect.stringContaining('RU-throttled'),
      );
    });

    test('should fail the run when a read is throttled past the budget', async () => {
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByFilter').mockRejectedValue(throttled);

      await expect(
        RemovePrivilegedIdentity.removeFromEveryone(context, noTimeToRetry()),
      ).rejects.toThrow('Throttled past the invocation budget');
    });

    test('should count a removal throttled past the budget as failed', async () => {
      await hold(privilegedIdentity(HARPER), privilegedIdentity(INDIGO));
      failRemovalsFor(HARPER, throttled);

      const summary = await RemovePrivilegedIdentity.removeFromEveryone(context, noTimeToRetry());

      expect(summary).toEqual({ removed: 1, failed: 1, stillHolding: 1 });
    });

    test('should keep the removal and log the audit record when its write is throttled past the budget', async () => {
      await hold(privilegedIdentity(HARPER));
      vi.spyOn(MockMongoRepository.prototype, 'create').mockRejectedValue(throttled);
      const errorSpy = vi.spyOn(context.logger, 'error');

      const summary = await RemovePrivilegedIdentity.removeFromEveryone(context, noTimeToRetry());

      expect(summary).toEqual({ removed: 1, failed: 0, stillHolding: 0 });
      expect(errorSpy).toHaveBeenCalledWith(
        'USER-ACCESS-USE-CASE',
        expect.stringContaining('ROLE_ASSIGNMENT_AUDIT write failed'),
        { audit: expect.objectContaining({ action: 'DEACTIVATED', userId: HARPER.id }) },
      );
    });
  });
});

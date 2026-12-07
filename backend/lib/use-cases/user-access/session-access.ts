import { CamsRoleType } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import {
  PermissionScope,
  UserRoleAssignment,
  isUnscopedRole,
  scopeContains,
} from '@common/cams/user-access';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';

export type SessionAccess = { roles: CamsRoleType[]; offices: UstpOfficeDetails[] };

/**
 * The roles and offices a session gets from a user's permissions, expanded from the live office
 * list: one office gives that office (if it still exists), a whole region every office currently in
 * it, every region every office, and Super User the role with no offices. Roles and offices are
 * merged across permissions, each once. The repository returns only active permissions.
 */
export function sessionAccessFrom(
  permissions: UserRoleAssignment[],
  offices: UstpOfficeDetails[],
): SessionAccess {
  const roles = new Set<CamsRoleType>();
  const grantedOfficeCodes = new Set<string>();

  for (const permission of resolveOverlaps(permissions)) {
    roles.add(permission.role);
    if (isUnscopedRole(permission.role)) continue;
    for (const office of offices) {
      if (scopeContains(permission, office)) grantedOfficeCodes.add(office.officeCode);
    }
  }

  return {
    roles: [...roles],
    offices: offices.filter((o) => grantedOfficeCodes.has(o.officeCode)),
  };
}

/**
 * Drops any permission that a narrower active permission for the same role already supersedes.
 *
 * `grantPermission` creates a narrower replacement before deactivating the broader permission(s) it
 * overlaps; if a login reads between those two writes, or the deactivation fails, the broader
 * permission is still active alongside its replacement. Without this, the broader permission would
 * union its scope into the session even though the grant intended to replace it.
 */
export function resolveOverlaps<P extends PermissionScope & { role: CamsRoleType }>(
  permissions: P[],
): P[] {
  return permissions.filter(
    (permission) =>
      !permissions.some(
        (other) =>
          other.role === permission.role &&
          scopeContains(permission, other) &&
          !scopeContains(other, permission),
      ),
  );
}

export type SessionAccessRead = 'permissions' | 'offices';

/** Wraps one read; the caller uses it to apply its own retry policy to each read separately. */
export type ReadWrapper = <T>(read: SessionAccessRead, fn: () => Promise<T>) => Promise<T>;

const noWrap: ReadWrapper = (_read, fn) => fn();

/**
 * Reads the user's active permissions and the office list in parallel. Each read goes through
 * `wrap` separately, so retrying one read never repeats the other. Either read failing in the end
 * fails the whole read; the caller decides whether to deny the session.
 */
export async function readSessionAccess(
  context: ApplicationContext,
  userId: string,
  wrap: ReadWrapper = noWrap,
): Promise<{ access: SessionAccess; permissionCount: number }> {
  const [permissions, offices] = await Promise.all([
    wrap('permissions', () =>
      factory.getUserRoleAssignmentRepository(context).findActiveByUserIds([userId]),
    ),
    wrap('offices', () => factory.getOfficesGateway(context).getOffices(context)),
  ]);
  return {
    access: sessionAccessFrom(permissions, offices),
    permissionCount: permissions.length,
  };
}

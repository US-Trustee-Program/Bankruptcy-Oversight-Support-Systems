import { CamsRoleType } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import { CamsUserReference, Staff } from '@common/cams/users';
import { isNoRegion, PermissionHolding, scopeContains } from '@common/cams/user-access';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { resolveOverlaps } from './session-access';

/**
 * The users who hold `role` for `office`: for that office, its region, or every region, or with No
 * Region, which is offered in every office (though it gives a session no offices). A permission
 * that a narrower one for the same user and role replaced does not count, as at sign-in. Each user
 * appears once, named as on their permission. `permissions` may hold other roles; they are ignored,
 * so a narrower permission for another role never hides this one.
 */
export function holdersOfRole(
  role: CamsRoleType,
  office: UstpOfficeDetails,
  permissions: PermissionHolding[],
): CamsUserReference[] {
  const byUser = new Map<string, PermissionHolding[]>();
  for (const permission of permissions) {
    if (permission.role !== role) continue;
    byUser.set(permission.userId, [...(byUser.get(permission.userId) ?? []), permission]);
  }

  const holders = new Map<string, CamsUserReference>();
  const add = (h: PermissionHolding) => {
    if (!holders.has(h.userId)) {
      holders.set(h.userId, { id: h.userId, name: h.userName, email: h.email });
    }
  };
  for (const userPermissions of byUser.values()) {
    const covering = resolveOverlaps(userPermissions).find(
      (p) => isNoRegion(p) || scopeContains(p, office),
    );
    if (covering) add(covering);
  }
  return [...holders.values()];
}

/**
 * Reads the active permissions for `role` and the office list, and returns the users who hold the
 * role for the office. An office not in the office list has no holders.
 */
export async function readHoldersOfRole(
  context: ApplicationContext,
  role: CamsRoleType,
  officeCode: string,
): Promise<CamsUserReference[]> {
  const [permissions, offices] = await Promise.all([
    factory.getUserRoleAssignmentRepository(context).findActiveByRoles([role]),
    factory.getOfficesGateway(context).getOffices(context),
  ]);
  const office = offices.find((o) => o.officeCode === officeCode);
  return office ? holdersOfRole(role, office, permissions) : [];
}

/**
 * For each of `roles`, the users holding it at any scope, as staff with that one role: each user
 * once per role, sorted by name. A role nobody holds maps to []. A narrower permission that replaced
 * a broader one still grants the role, so no overlap resolution is needed. Other roles are ignored.
 */
export function holdersByRole<R extends CamsRoleType>(
  roles: readonly R[],
  permissions: PermissionHolding[],
): Record<R, Staff[]> {
  const byRole = new Map<R, Map<string, Staff>>(roles.map((role) => [role, new Map()]));
  for (const permission of permissions) {
    const holders = byRole.get(permission.role as R);
    if (!holders || holders.has(permission.userId)) continue;
    holders.set(permission.userId, {
      id: permission.userId,
      name: permission.userName,
      email: permission.email,
      roles: [permission.role],
    });
  }
  return Object.fromEntries(
    roles.map((role) => [
      role,
      [...byRole.get(role)!.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ]),
  ) as Record<R, Staff[]>;
}

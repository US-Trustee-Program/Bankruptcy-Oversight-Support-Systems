import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import { CamsUserReference, PrivilegedIdentityUser, Staff } from '@common/cams/users';
import { isNoRegion, PermissionHolding, scopeContains } from '@common/cams/user-access';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { resolveOverlaps } from './session-access';
import { isCamsFormatElevation } from '@common/cams/privileged-identity';

/**
 * The users who hold `role` for `office`: for that office, its region, or every region, or with No
 * Region, which is offered in every office (though it gives a session no offices). A permission
 * that a narrower one for the same user and role replaced does not count, as at sign-in. Each user
 * appears once, named as on their permission. `permissions` may hold other roles; they are ignored,
 * so a narrower permission for another role never hides this one.
 *
 * `elevations` (from elevationHoldings) add Privileged Identity testers for their elevated roles and
 * offices. They are matched on their own, never overlap-resolved with permissions, so an
 * office-level elevation cannot hide the tester's own broader permission. A user in both appears
 * once, named as on their permission.
 */
export function holdersOfRole(
  role: CamsRoleType,
  office: UstpOfficeDetails,
  permissions: PermissionHolding[],
  elevations: PermissionHolding[] = [],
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
  elevations.filter((e) => e.role === role && scopeContains(e, office)).forEach(add);
  return [...holders.values()];
}

/**
 * Privileged Identity elevations as holdings: one per elevated role x elevated office, from the CAMS
 * roles and office codes the elevation stores. An office code missing from `offices` gives nothing.
 * Callers run only while cams-role-assignments is on, when an elevation stored as AD group names
 * gives no holdings (CAMS-943 decision 7).
 *
 * An elevation with roles but no offices gives no holdings: the rule is elevated roles x elevated
 * offices (decided with the product owner, 2026-12-08), so it adds nothing to any list.
 */
export function elevationHoldings(
  elevations: PrivilegedIdentityUser[],
  offices: UstpOfficeDetails[],
): PermissionHolding[] {
  return elevations.flatMap(({ id, name, email, claims }) => {
    if (!isCamsFormatElevation(claims)) return [];
    const elevatedOffices = offices.filter((office) =>
      claims.officeCodes.includes(office.officeCode),
    );
    return claims.roles.flatMap((role) =>
      elevatedOffices.map((office) => ({
        userId: id,
        userName: name,
        email,
        role,
        regionId: office.regionId,
        officeCode: office.officeCode,
      })),
    );
  });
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
  const [permissions, offices, elevations] = await Promise.all([
    factory.getUserRoleAssignmentRepository(context).findActiveByRoles([role]),
    factory.getOfficesGateway(context).getOffices(context),
    readActiveElevations(context),
  ]);
  const office = offices.find((o) => o.officeCode === officeCode);
  return office
    ? holdersOfRole(role, office, permissions, elevationHoldings(elevations, offices))
    : [];
}

/**
 * Every unexpired Privileged Identity elevation whose user still holds an active Privileged Identity
 * User permission, as sign-in requires; none when privileged-identity-management is off. Removing
 * the permission leaves the elevation stored but stops it counting. A failed read fails the caller,
 * so an outage never looks like a shorter staff list.
 */
export async function readActiveElevations(
  context: ApplicationContext,
): Promise<PrivilegedIdentityUser[]> {
  if (!context.featureFlags['privileged-identity-management']) return [];
  const [elevations, holders] = await Promise.all([
    factory.getUsersRepository(context).findActivePrivilegedIdentityUsers(new Date().toISOString()),
    factory
      .getUserRoleAssignmentRepository(context)
      .findActiveByRoles([CamsRole.PrivilegedIdentityUser]),
  ]);
  const holderIds = new Set(holders.map((holder) => holder.userId));
  return elevations.filter((elevation) => holderIds.has(elevation.id));
}

/**
 * For each of `roles`, the users holding it at any scope, as staff with that one role: each user
 * once per role, sorted by name. A role nobody holds maps to []. A narrower permission that replaced
 * a broader one still grants the role, so no overlap resolution is needed. Other roles are ignored.
 * `elevations` (from elevationHoldings) add Privileged Identity testers for their elevated roles.
 */
export function holdersByRole<R extends CamsRoleType>(
  roles: readonly R[],
  permissions: PermissionHolding[],
  elevations: PermissionHolding[] = [],
): Record<R, Staff[]> {
  const byRole = new Map<R, Map<string, Staff>>(roles.map((role) => [role, new Map()]));
  // Permissions first, so a user in both is listed as on their permission.
  for (const permission of [...permissions, ...elevations]) {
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

import { CamsRoleType } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import { CamsUserReference } from '@common/cams/users';
import { scopeContains, UserRoleAssignment } from '@common/cams/user-access';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { resolveOverlaps } from './session-access';

/**
 * The users who hold `role` for `office`: for that office, its region, or every region. A permission
 * that a narrower one for the same user and role replaced does not count, as at sign-in. Each user
 * appears once, named as on their permission. `permissions` may hold other roles; they are ignored,
 * so a narrower permission for another role never hides this one.
 */
export function holdersOfRole(
  role: CamsRoleType,
  office: UstpOfficeDetails,
  permissions: UserRoleAssignment[],
): CamsUserReference[] {
  const byUser = new Map<string, UserRoleAssignment[]>();
  for (const permission of permissions) {
    if (permission.role !== role) continue;
    byUser.set(permission.userId, [...(byUser.get(permission.userId) ?? []), permission]);
  }

  const holders: CamsUserReference[] = [];
  for (const userPermissions of byUser.values()) {
    const covering = resolveOverlaps(userPermissions).find((p) => scopeContains(p, office));
    if (covering) {
      holders.push({ id: covering.userId, name: covering.userName, email: covering.email });
    }
  }
  return holders;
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

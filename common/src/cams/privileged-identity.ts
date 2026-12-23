import { CamsRole, CamsRoles, CamsRoleType } from './roles';
import { PrivilegedIdentityUser } from './users';

/**
 * A request to elevate a Privileged Identity tester. While cams-role-assignments is off it names AD
 * groups; while it is on, CAMS roles and office codes (CAMS-943).
 */
export type ElevatePrivilegedUserAction = {
  groups?: string[];
  roles?: CamsRoleType[];
  officeCodes?: string[];
  expires: string;
};

export type RoleAndOfficeGroupNames = {
  roles: string[];
  offices: string[];
};

/** The roles an elevation can give: every grantable role but Super User and Privileged Identity. */
export const ELEVATABLE_ROLES: CamsRoleType[] = CamsRoles.filter(
  (role) => role !== CamsRole.SuperUser && role !== CamsRole.PrivilegedIdentityUser,
);

type CamsFormatClaims = PrivilegedIdentityUser['claims'] & {
  roles: CamsRoleType[];
  officeCodes: string[];
};

/**
 * Whether an elevation was saved with CAMS roles and office codes. One holding only AD group names
 * ("AD-format") is ignored while cams-role-assignments is on (CAMS-943 decision 7).
 */
export function isCamsFormatElevation(
  claims: PrivilegedIdentityUser['claims'],
): claims is CamsFormatClaims {
  return Array.isArray(claims.roles) && Array.isArray(claims.officeCodes);
}

import { CamsRole, CamsRoleType, GrantableRoles } from './roles';
import { CamsUserReference } from './users';
import { ValidationSpec } from './validation';
import V from './validators';

/**
 * A CAMS-managed permission: a role granted to a user in a scope.
 *
 * Scope is expressed by the nullable regionId and officeCode:
 * - one office: both set
 * - whole region: regionId set, officeCode null
 * - national or Super User: both null (told apart by the role)
 * - No Region: both NO_REGION, a role not tied to any office
 */
export type UserRoleAssignment = {
  documentType: 'USER_ROLE_ASSIGNMENT';
  id: string;
  userId: string;
  userName: string;
  email?: string;
  role: CamsRoleType;
  regionId: string | null;
  officeCode: string | null;
  assignedBy: string;
  assignedByName: string;
  assignedAt: string;
  active: boolean;
  activeKey: string;
};

/**
 * The fields of an active permission that staff lists need: who holds which role, and where. Read
 * by UserRoleAssignmentRepository.findActiveByRoles, which projects only these.
 */
export const PERMISSION_HOLDING_FIELDS = [
  'userId',
  'userName',
  'email',
  'role',
  'regionId',
  'officeCode',
] as const;
export type PermissionHolding = Pick<
  UserRoleAssignment,
  (typeof PERMISSION_HOLDING_FIELDS)[number]
>;

type RoleAssignmentState = {
  role: CamsRoleType;
  regionId: string | null;
  officeCode: string | null;
  active: boolean;
};

/**
 * An append-only record of a change to a UserRoleAssignment. There are three kinds:
 * - CREATED: a grant. previousState is null.
 * - DEACTIVATED with replacedByAssignmentId set: replaced by that permission, written by the grant
 *   that replaced it, with that permission's scope in replacedByRegionId and replacedByOfficeCode.
 * - DEACTIVATED with replacedByAssignmentId null: removed by a Super User (performedBy is the
 *   remover).
 */
export type RoleAssignmentAuditEntry = {
  documentType: 'ROLE_ASSIGNMENT_AUDIT';
  id: string;
  assignmentId: string;
  action: 'CREATED' | 'DEACTIVATED';
  userId: string;
  userName: string;
  role: CamsRoleType;
  regionId: string | null;
  officeCode: string | null;
  performedBy: string;
  performedByName: string;
  performedAt: string;
  previousState: RoleAssignmentState | null;
  newState: RoleAssignmentState;
} & ReplacementLink;

/** A replacement records the replacing permission and its scope; no other record carries either. */
export type ReplacementLink =
  | {
      replacedByAssignmentId: null;
      replacedByRegionId?: undefined;
      replacedByOfficeCode?: undefined;
    }
  | {
      replacedByAssignmentId: string;
      replacedByRegionId: string | null;
      replacedByOfficeCode: string | null;
    };

/**
 * A permission as it was at the moment of a change: its role and where it applies (e.g. Trial
 * Attorney, Region 2 - Manhattan). A PermissionChange has one before the change (previous) and one
 * after (next). Who holds it, whether it is active and its id are on the row, not here.
 */
export type PermissionSnapshot = PermissionScope & { role: CamsRoleType };

/**
 * One Change History row. Each ROLE_ASSIGNMENT_AUDIT record is one row (decided 2026-11-26), so a
 * grant that replaces N permissions shows as N + 1 rows with the same performedAt.
 * - granted:  previous null, next the granted permission
 * - replaced: previous the replaced permission, next the replacing scope the replacement recorded
 * - removed:  previous the removed permission, next null
 */
export type PermissionChange = {
  auditId: string;
  assignmentId: string;
  userId: string;
  userName: string;
  performedBy: string;
  performedByName: string;
  performedAt: string;
  kind: 'granted' | 'replaced' | 'removed';
  previous: PermissionSnapshot | null;
  next: PermissionSnapshot | null;
};

function snapshotOf(permission: PermissionSnapshot): PermissionSnapshot {
  return {
    role: permission.role,
    regionId: permission.regionId,
    officeCode: permission.officeCode,
  };
}

/**
 * The Change History row for an audit record. A replacement's next side is the replacing scope it
 * recorded.
 */
export function toPermissionChange(entry: RoleAssignmentAuditEntry): PermissionChange {
  const row = {
    auditId: entry.id,
    assignmentId: entry.assignmentId,
    userId: entry.userId,
    userName: entry.userName,
    performedBy: entry.performedBy,
    performedByName: entry.performedByName,
    performedAt: entry.performedAt,
  };
  if (entry.action === 'CREATED') {
    return { ...row, kind: 'granted', previous: null, next: snapshotOf(entry.newState) };
  }
  const previous = snapshotOf(entry.previousState!);
  if (entry.replacedByAssignmentId !== null) {
    const next = {
      role: entry.role,
      regionId: entry.replacedByRegionId,
      officeCode: entry.replacedByOfficeCode,
    };
    return { ...row, kind: 'replaced', previous, next };
  }
  return { ...row, kind: 'removed', previous, next: null };
}

/** The path segment that stands for every region or every office in a grant. */
export const ALL_SCOPE = 'all';

/**
 * A grant, as sent to PUT /user-access/users/:userId/permissions/:role/:regionId/:officeCode.
 * `regionId` and `officeCode` are ALL_SCOPE for every region or office. Granting a permission the
 * user already holds changes nothing.
 */
export type RoleAssignmentGrantRequest = {
  userId: string;
  role: CamsRoleType;
  regionId: string;
  officeCode: string;
};

/**
 * A removal, as sent to DELETE /user-access/users/:userId/permissions/:permissionId. It names the
 * permission record itself, so a stale table can't remove a permission granted again since, and a
 * permission for an office that no longer exists can still be removed.
 */
export type PermissionRemovalRequest = {
  userId: string;
  permissionId: string;
};

/** The outcome of a grant: the permission the user now holds, and any it replaced. */
export type RoleAssignmentGrantResult = {
  permission: UserRoleAssignment;
  replaced: UserRoleAssignment[];
};

/**
 * One page of CAMS users. `name` and `email` filter by case-insensitive contains. `scopes` and
 * `roles` keep users holding a permission that matches any selected scope (see matchesScopeFilter)
 * and any selected role, and only those permissions; with both, the same permission must match
 * both. All combine with AND.
 */
export type CamsUsersPredicate = {
  limit: number;
  offset: number;
  name?: string;
  email?: string;
  scopes?: ScopeFilter[];
  roles?: CamsRoleType[];
};

/**
 * One page of Change History. `name` matches the member's current name; `scopes` keeps changes
 * whose previous or next permission matches any selection (see matchesScopeFilter). Both combine
 * with AND.
 */
export type PermissionChangesPredicate = {
  limit: number;
  offset: number;
  name?: string;
  scopes?: ScopeFilter[];
};

export type CamsUserWithPermissions = CamsUserReference & {
  permissions: UserRoleAssignment[];
};

const ANY_SCOPE = '*';

/**
 * The key a unique {userId, activeKey} index uses to reject exact duplicate active assignments.
 *
 * The index does not look at `active`, so deactivating an assignment replaces its activeKey with
 * inactiveKeyFor(id). Otherwise granting the same role and scope again collides with the inactive
 * record.
 */
export function activeKeyFor(
  role: CamsRoleType,
  regionId: string | null,
  officeCode: string | null,
): string {
  return [role, regionId ?? ANY_SCOPE, officeCode ?? ANY_SCOPE].join('|');
}

/** The activeKey of a deactivated assignment: unique to it, so it never blocks a new grant. */
export function inactiveKeyFor(assignmentId: string): string {
  return `inactive|${assignmentId}`;
}

/**
 * Whether a role is granted without a region or office. Such a permission is always unscoped, and
 * gives a session the role but no offices. Privileged Identity User is unscoped because the offices
 * of a scoped one would combine with every role its elevation gives.
 */
export function isUnscopedRole(role: CamsRoleType | null | undefined): boolean {
  return role === CamsRole.SuperUser || role === CamsRole.PrivilegedIdentityUser;
}

/**
 * Where a permission applies: one office (both set), a whole region (office null), every region
 * (both null), or No Region (both NO_REGION). Super User permissions are always every region.
 */
export type PermissionScope = { regionId: string | null; officeCode: string | null };

/**
 * The value stored in both regionId and officeCode, and sent as both grant path segments, for a
 * role not tied to any office ("No Region"). It does not mean every office: a No Region session
 * gets the role and no offices.
 */
export const NO_REGION = 'none';

export function isNoRegion(scope: PermissionScope): boolean {
  return scope.regionId === NO_REGION && scope.officeCode === NO_REGION;
}

/** One side No Region and the other not: it names no permission, so grants and filters reject it. */
export function isPartialNoRegion(scope: PermissionScope): boolean {
  return (scope.regionId === NO_REGION) !== (scope.officeCode === NO_REGION);
}

/** Whether screens show a permission as its role alone: Super User, or No Region. */
export function hasNoScopeToName(permission: PermissionSnapshot): boolean {
  return isUnscopedRole(permission.role) || isNoRegion(permission);
}

/**
 * Whether `outer` covers `inner` in the office -> region -> All Regions tree. No Region sits outside
 * the tree: it contains, and is contained by, only No Region.
 */
export function scopeContains(outer: PermissionScope, inner: PermissionScope): boolean {
  if (isNoRegion(outer) || isNoRegion(inner)) return isNoRegion(outer) && isNoRegion(inner);
  if (outer.regionId === null) return true;
  if (outer.regionId !== inner.regionId) return false;
  return outer.officeCode === null || outer.officeCode === inner.officeCode;
}

/**
 * A Region and Offices filter selection, with ALL_SCOPE for "every": { all, all } is "All Regions",
 * { R, all } is "Region R - All Offices", { R, O } is one office.
 */
export type ScopeFilter = { regionId: string; officeCode: string };

/** The scope a filter selection names, as a permission stores it (ALL_SCOPE as null). */
export function filterScope(filter: ScopeFilter): PermissionScope {
  return {
    regionId: filter.regionId === ALL_SCOPE ? null : filter.regionId,
    officeCode: filter.officeCode === ALL_SCOPE ? null : filter.officeCode,
  };
}

export function scopesEqual(a: PermissionScope, b: PermissionScope): boolean {
  return a.regionId === b.regionId && a.officeCode === b.officeCode;
}

/**
 * Whether a permission's scope is exactly a filter selection: "All Regions" matches national
 * permissions (including Super User), "Region N - All Offices" matches permissions for the whole
 * region (not those for one of its offices), and an office matches only that office. Exact, not
 * hierarchical (CAMS-941 product decision).
 */
export function matchesScopeFilter(scope: PermissionScope, filter: ScopeFilter): boolean {
  return scopesEqual(scope, filterScope(filter));
}

const SCOPE_PAIR = /^([^:,\s]+):([^:,\s]+)$/;

/** The `scopes` query parameter of GET /api/user-access/changes: `regionId:officeCode,...`. */
export function formatScopeFilters(filters: ScopeFilter[]): string {
  return filters.map((filter) => `${filter.regionId}:${filter.officeCode}`).join(',');
}

/**
 * Reads formatScopeFilters' text back, once per distinct selection; undefined when any pair is
 * malformed.
 */
export function parseScopeFilters(text: string): ScopeFilter[] | undefined {
  const filters = new Map<string, ScopeFilter>();
  for (const pair of text.split(',')) {
    const match = SCOPE_PAIR.exec(pair);
    if (!match) return undefined;
    filters.set(pair, { regionId: match[1], officeCode: match[2] });
  }
  return [...filters.values()];
}

/**
 * Whether one scope contains the other. For the same user and role, a new grant replaces every
 * active permission whose scope overlaps it, broader or narrower.
 */
export function scopesOverlap(a: PermissionScope, b: PermissionScope): boolean {
  return scopeContains(a, b) || scopeContains(b, a);
}

/**
 * "No Region", "All Regions", "Region 2 - All Offices" or "Region 2 - Manhattan" (the office code if
 * the name is missing or empty). Used for both the Region and Office picker and the
 * replaced-permission alert, so the two always agree (UX-confirmed wording, 2026-11-09).
 */
export function scopeLabel(scope: PermissionScope, officeName?: string): string {
  if (isNoRegion(scope)) return 'No Region';
  if (scope.regionId === null) return 'All Regions';
  return `Region ${scope.regionId} - ${scope.officeCode === null ? 'All Offices' : officeName || scope.officeCode}`;
}

// Rejects non-strings, empty strings and whitespace-only strings.
const NOT_BLANK = /\S/;

export const roleAssignmentGrantRequestSpec: ValidationSpec<RoleAssignmentGrantRequest> = {
  userId: [V.matches(NOT_BLANK, 'A user is required')],
  role: [V.isInSet<CamsRoleType>(GrantableRoles, 'A valid role is required')],
  regionId: [V.matches(NOT_BLANK, 'A region is required')],
  officeCode: [V.matches(NOT_BLANK, 'An office is required')],
};

export const permissionRemovalRequestSpec: ValidationSpec<PermissionRemovalRequest> = {
  userId: [V.matches(NOT_BLANK, 'A user is required')],
  permissionId: [V.matches(NOT_BLANK, 'A permission is required')],
};

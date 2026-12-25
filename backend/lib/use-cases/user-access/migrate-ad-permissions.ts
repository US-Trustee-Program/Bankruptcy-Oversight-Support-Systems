import { AD_MIGRATION_USER_REFERENCE } from '@common/cams/auditable';
import { CamsRole, CamsRoleLabels, CamsRoleType, GrantableRoles } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import {
  ALL_SCOPE,
  filterScope,
  isNoRegion,
  isUnscopedRole,
  NO_REGION,
  scopeContains,
  scopeLabel,
  UserRoleAssignment,
} from '@common/cams/user-access';
import { CamsUserReference, UserGroup } from '@common/cams/users';
import { ApplicationContext } from '../../adapters/types/basic';
import { getCamsError } from '../../common-errors/error-utilities';
import factory from '../../factory';
import { BASE_DELAY_MS, retryOnRateLimit } from '../dataflows/dataflow-backoff';
import { DEFAULT_INVOCATION_BUDGET_MS } from '../dataflows/invocation-budget';
import { MaybeData } from '../dataflows/queue-types';
import { AuditWriteRetry, UserAccessUseCase } from './user-access';

const MODULE_NAME = 'MIGRATE-AD-PERMISSIONS-USE-CASE';

export type AdMigrationState = { grantedEarlier: number };

export const INITIAL_AD_MIGRATION_STATE: AdMigrationState = { grantedEarlier: 0 };

type AdMigrationUserResult = { userId: string; userName: string } & (
  | { outcome: 'migrated'; granted: string[] }
  | { outcome: 'unchanged' }
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; granted: string[] }
);

/** A Trial Attorney or Lead Trial Attorney with No Region, offered for case assignment everywhere. */
type NoRegionAttorney = { userId: string; userName: string; role: string };

/**
 * grantedEarlier counts the permissions earlier passes of the same run granted; this pass reads
 * those as already held, so their users show as unchanged.
 */
export type AdMigrationSummary = {
  results: AdMigrationUserResult[];
  noRegionAttorneys: NoRegionAttorney[];
  grantedEarlier: number;
};

export type AdMigrationPassOutcome =
  | { kind: 'complete'; summary: AdMigrationSummary }
  | { kind: 'escape'; state: AdMigrationState; backoffSeconds: number };

const NOT_A_CAMS_USER = 'not in USTP Cams Users';
const NO_ROLE_GROUP = 'office group without a role group';

/** A permission to grant, as a grant request names it (ALL_SCOPE, NO_REGION or an office). */
type MigratedPermission = {
  role: CamsRoleType;
  regionId: string;
  officeCode: string;
  officeName?: string;
};

type AdMember = { user: CamsUserReference; roles: CamsRoleType[]; offices: UstpOfficeDetails[] };

/**
 * What AD-based sign-in gives a user from their groups, as permissions: each role group in each
 * office group (decision 2), never collapsed to a region. Super User has no region or office,
 * whatever the offices (decision 8; isUnscopedRole); any other role with no office group is No
 * Region (decision 11).
 */
function translateAdGroups(
  roles: CamsRoleType[],
  offices: UstpOfficeDetails[],
): MigratedPermission[] {
  return roles.flatMap((role): MigratedPermission[] => {
    if (isUnscopedRole(role)) {
      return [{ role, regionId: ALL_SCOPE, officeCode: ALL_SCOPE }];
    }
    if (offices.length === 0) {
      return [{ role, regionId: NO_REGION, officeCode: NO_REGION }];
    }
    return offices.map((office) => ({
      role,
      regionId: office.regionId,
      officeCode: office.officeCode,
      officeName: office.officeName,
    }));
  });
}

/**
 * Whether an active permission for the same role already gives this one (decision 14): an office is
 * covered by itself, its region or All Regions; No Region only by No Region; Super User by Super
 * User. Granting a covered permission would make grantPermission replace the broader one.
 */
function isCovered(permission: MigratedPermission, held: UserRoleAssignment[]): boolean {
  const scope = filterScope(permission);
  return held.some((h) => h.role === permission.role && scopeContains(h, scope));
}

function permissionLabel(permission: MigratedPermission): string {
  const role = CamsRoleLabels[permission.role];
  if (isUnscopedRole(permission.role)) return role;
  return `${role}, ${scopeLabel(filterScope(permission), permission.officeName)}`;
}

/** Inverts group membership to each user's AD role groups and office groups. */
function membersOf(
  groups: UserGroup[],
  roleMapping: Map<string, CamsRoleType>,
  officesByGroup: Map<string, UstpOfficeDetails>,
): AdMember[] {
  const byUser = new Map<string, AdMember>();
  for (const group of groups) {
    const role = roleMapping.get(group.groupName);
    const office = officesByGroup.get(group.groupName);
    for (const user of group.users) {
      const member = byUser.get(user.id) ?? { user, roles: [], offices: [] };
      if (role) member.roles.push(role);
      if (office) member.offices.push(office);
      byUser.set(user.id, member);
    }
  }
  return [...byUser.values()].sort((a, b) => a.user.id.localeCompare(b.user.id));
}

type MigrationPassOptions = {
  startedAt?: number;
  safeThresholdMs?: number;
  baseDelayMs?: number;
};

/**
 * One pass of the AD migration (CAMS-943): copies each user's AD group access (from the user-groups
 * collection written by syncOfficeStaff) into CAMS permissions, granted through grantPermission
 * with the performer "Initial Migration from AD". A permission the user already has covered is not
 * granted, so re-running writes nothing new and grants again only what a Super User removed.
 *
 * Rate limited (429) Cosmos calls back off and retry in place. When the next backoff would not fit
 * the invocation budget, the pass stops with `escape`; the next pass re-reads everything and finds
 * the remaining work, so the state carries only the count of grants made so far. Any other error
 * for one user is logged and the pass moves on, listing the grants made before it; re-running is
 * the recovery path.
 */
async function runMigrationPass(
  context: ApplicationContext,
  state: AdMigrationState,
  options: MigrationPassOptions = {},
): Promise<MaybeData<AdMigrationPassOutcome>> {
  const {
    startedAt = Date.now(),
    safeThresholdMs = DEFAULT_INVOCATION_BUDGET_MS,
    baseDelayMs = BASE_DELAY_MS,
  } = options;
  const { logger } = context;
  const retryOptions = (description: string) => ({
    startedAt,
    safeThresholdMs,
    baseDelayMs,
    onBackoff: (attempt: number, backoffMs: number) =>
      logger.info(
        MODULE_NAME,
        `RU-throttled ${description} (attempt ${attempt}) — backing off ${backoffMs}ms before retry.`,
      ),
  });
  let grantedThisPass = 0;
  const escape = (backoffMs: number): { data: AdMigrationPassOutcome } => ({
    data: {
      kind: 'escape',
      state: { grantedEarlier: state.grantedEarlier + grantedThisPass },
      backoffSeconds: Math.ceil(backoffMs / 1000),
    },
  });

  try {
    // AD sign-in still maps the Privileged Identity group, but its role can no longer be granted.
    const roleMapping = new Map(
      [...factory.getStorageGateway(context).getRoleMapping()].filter(([, role]) =>
        GrantableRoles.includes(role),
      ),
    );
    const offices = await factory.getOfficesGateway(context).getOffices(context);
    const officesByGroup = new Map(offices.map((office) => [office.idpGroupName, office]));

    const groupNames = [...roleMapping.keys(), ...officesByGroup.keys()];
    const groupsRead = await retryOnRateLimit(
      () => factory.getUserGroupsRepository(context).getUserGroupsByNames(context, groupNames),
      retryOptions('reading AD groups'),
    );
    if (groupsRead.kind === 'escape') return escape(groupsRead.backoffMs);
    const adMembers = membersOf(groupsRead.value, roleMapping, officesByGroup);

    const userAccess = new UserAccessUseCase(context);
    const camsUserIds = new Set((await userAccess.getMembers(context)).map((member) => member.id));

    const results: AdMigrationUserResult[] = [];
    const toMigrate: AdMember[] = [];
    for (const member of adMembers) {
      const who = { userId: member.user.id, userName: member.user.name };
      if (!camsUserIds.has(member.user.id)) {
        results.push({ ...who, outcome: 'skipped', reason: NOT_A_CAMS_USER });
      } else if (member.roles.length === 0) {
        results.push({ ...who, outcome: 'skipped', reason: NO_ROLE_GROUP });
      } else {
        toMigrate.push(member);
      }
    }

    const assignments = factory.getUserRoleAssignmentRepository(context);
    const heldRead = await retryOnRateLimit(
      () => assignments.findActiveByUserIds(toMigrate.map((member) => member.user.id)),
      retryOptions('reading permissions'),
    );
    if (heldRead.kind === 'escape') return escape(heldRead.backoffMs);

    for (const { user, roles, offices: userOffices } of toMigrate) {
      const who = { userId: user.id, userName: user.name };
      const heldByUser = heldRead.value.filter((permission) => permission.userId === user.id);
      const missing = translateAdGroups(roles, userOffices).filter(
        (permission) => !isCovered(permission, heldByUser),
      );
      // A throttled audit write retries in place. If the budget runs out first, grantPermission
      // keeps the permission and logs the audit record it could not write.
      const retryAuditWrite: AuditWriteRetry = async (write) => {
        const written = await retryOnRateLimit(
          write,
          retryOptions(`writing an audit record for user ${user.id}`),
        );
        if (written.kind === 'escape') {
          throw new Error('Throttled past the invocation budget.');
        }
      };
      const granted: string[] = [];
      try {
        for (const permission of missing) {
          const { role, regionId, officeCode } = permission;
          const grant = await retryOnRateLimit(
            () =>
              userAccess.grantPermission(
                context,
                { userId: user.id, role, regionId, officeCode },
                AD_MIGRATION_USER_REFERENCE,
                retryAuditWrite,
              ),
            retryOptions(`granting user ${user.id}`),
          );
          if (grant.kind === 'escape') return escape(grant.backoffMs);
          grantedThisPass++;
          granted.push(permissionLabel(permission));
        }
        results.push(
          granted.length > 0
            ? { ...who, outcome: 'migrated', granted }
            : { ...who, outcome: 'unchanged' },
        );
      } catch (originalError) {
        // Only the message: the Mongo adapter attaches the query and the item to its errors.
        logger.error(
          MODULE_NAME,
          `Failed to migrate the AD access of user ${user.id}: ${originalError.message}`,
        );
        results.push({ ...who, outcome: 'failed', granted });
      }
    }

    const attorneysRead = await retryOnRateLimit(
      () => assignments.findActiveByRoles([CamsRole.TrialAttorney, CamsRole.LeadTrialAttorney]),
      retryOptions('reading attorney permissions'),
    );
    if (attorneysRead.kind === 'escape') return escape(attorneysRead.backoffMs);
    const noRegionAttorneys = attorneysRead.value
      .filter(isNoRegion)
      .map(({ userId, userName, role }) => ({ userId, userName, role: CamsRoleLabels[role] }))
      .sort((a, b) => a.userId.localeCompare(b.userId));

    results.sort((a, b) => a.userId.localeCompare(b.userId));
    return {
      data: {
        kind: 'complete',
        summary: { results, noRegionAttorneys, grantedEarlier: state.grantedEarlier },
      },
    };
  } catch (originalError) {
    return {
      error: getCamsError(
        originalError,
        MODULE_NAME,
        'Failed to migrate AD access to permissions.',
      ),
    };
  }
}

const MigrateAdPermissions = { runMigrationPass };

export default MigrateAdPermissions;

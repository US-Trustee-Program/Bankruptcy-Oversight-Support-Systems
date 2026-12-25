/**
 * Scenario: privileged-identity-holder
 * Database: cams only
 *
 * Seeds one fake user to try the Privileged Identity cleanup on (CAMS-1002, see
 * docs/operations/remove-privileged-identity.md). Privileged Identity User can no longer be granted
 * on the Permissions screen, so it has to be written directly. Seed Privileged Identity Holder has:
 *
 *   - Privileged Identity User                          removed by the cleanup
 *   - Auditor, Region 3 - Philadelphia                  kept
 *   - an elevation to Trial Attorney for Manhattan      stays stored, but stops counting
 *
 * With `cams-role-assignments` and `privileged-identity-management` on, the user is offered as an
 * attorney for a Manhattan case before the cleanup, and not after.
 *
 * Ids are stable, so seeding again puts the permission back for another run.
 */

import type { SeedContext, SeedOperation } from '../../runner.js';
import { CamsRole, CamsRoleType } from '@common/cams/roles.js';
import { activeKeyFor, UserRoleAssignment } from '@common/cams/user-access.js';
import { PrivilegedIdentityUser } from '@common/cams/users.js';

const MANHATTAN = 'USTP_CAMS_Region_2_Office_Manhattan';
const PHILADELPHIA = 'USTP_CAMS_Region_3_Office_Philadelphia';

const HOLDER = { id: 'seed-user-privileged-identity', name: 'Seed Privileged Identity Holder' };

function seedPermission(
  key: string,
  role: CamsRoleType,
  regionId: string | null,
  officeCode: string | null,
): UserRoleAssignment {
  return {
    documentType: 'USER_ROLE_ASSIGNMENT',
    id: `seed-permission-${key}`,
    userId: HOLDER.id,
    userName: HOLDER.name,
    role,
    regionId,
    officeCode,
    assignedBy: 'SYSTEM_SEED',
    assignedByName: 'Test Data Seeder',
    assignedAt: '2026-12-25T00:00:00.000Z',
    active: true,
    activeKey: activeKeyFor(role, regionId, officeCode),
  };
}

export async function generate(_ctx: SeedContext): Promise<SeedOperation[]> {
  const elevation: PrivilegedIdentityUser = {
    ...HOLDER,
    documentType: 'PRIVILEGED_IDENTITY_USER',
    claims: { groups: [], roles: [CamsRole.TrialAttorney], officeCodes: [MANHATTAN] },
    expires: '2099-01-01T00:00:00.000Z',
  };

  return [
    {
      db: 'cams',
      collectionOrTable: 'user-role-assignments',
      data: [
        seedPermission('privileged-identity', CamsRole.PrivilegedIdentityUser, null, null),
        seedPermission('pi-auditor-philadelphia', CamsRole.Auditor, '3', PHILADELPHIA),
      ],
    },
    { db: 'cams', collectionOrTable: 'users', data: [elevation] },
  ];
}

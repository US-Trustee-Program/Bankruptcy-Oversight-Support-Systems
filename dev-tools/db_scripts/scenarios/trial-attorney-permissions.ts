/**
 * Scenario: trial-attorney-permissions
 * Database: cams only
 *
 * Seeds CAMS permissions (USER_ROLE_ASSIGNMENT) for the attorney list offered when assigning a
 * case (CAMS-980, Slice 1). With `cams-role-assignments` on, that list shows the users who hold
 * Trial Attorney for the case's office, its region, or all regions, or with No Region, which is
 * offered in every office (CAMS-943). For a Manhattan case:
 *
 *   - Seed Manhattan Attorney     Trial Attorney, Region 2 - Manhattan     offered
 *   - Seed Region 2 Attorney      Trial Attorney, Region 2 - All Offices   offered
 *   - Seed All Regions Attorney   Trial Attorney, All Regions              offered
 *   - Seed No Region Attorney     Trial Attorney, No Region                offered
 *   - Seed Buffalo Attorney       Trial Attorney, Region 2 - Buffalo       not offered
 *   - Seed Manhattan Paralegal    Paralegal, Region 2 - Manhattan          not offered
 *
 * The users are fake. Case assignment stores the attorney's id and name and does not look them
 * up in Okta, so they can be assigned. Ids are stable, so seeding again updates in place.
 */

import type { SeedContext, SeedOperation } from '../../runner.js';
import { CamsRole, CamsRoleType } from '@common/cams/roles.js';
import { activeKeyFor, NO_REGION, UserRoleAssignment } from '@common/cams/user-access.js';

const MANHATTAN = 'USTP_CAMS_Region_2_Office_Manhattan';
const BUFFALO = 'USTP_CAMS_Region_2_Office_Buffalo';

function seedPermission(
  key: string,
  userName: string,
  role: CamsRoleType,
  regionId: string | null,
  officeCode: string | null,
): UserRoleAssignment {
  return {
    documentType: 'USER_ROLE_ASSIGNMENT',
    id: `seed-permission-${key}`,
    userId: `seed-user-${key}`,
    userName,
    role,
    regionId,
    officeCode,
    assignedBy: 'SYSTEM_SEED',
    assignedByName: 'Test Data Seeder',
    assignedAt: '2026-12-04T00:00:00.000Z',
    active: true,
    activeKey: activeKeyFor(role, regionId, officeCode),
  };
}

export async function generate(_ctx: SeedContext): Promise<SeedOperation[]> {
  return [
    {
      db: 'cams',
      collectionOrTable: 'user-role-assignments',
      data: [
        seedPermission(
          'ta-manhattan',
          'Seed Manhattan Attorney',
          CamsRole.TrialAttorney,
          '2',
          MANHATTAN,
        ),
        seedPermission('ta-region-2', 'Seed Region 2 Attorney', CamsRole.TrialAttorney, '2', null),
        seedPermission(
          'ta-all-regions',
          'Seed All Regions Attorney',
          CamsRole.TrialAttorney,
          null,
          null,
        ),
        seedPermission(
          'ta-no-region',
          'Seed No Region Attorney',
          CamsRole.TrialAttorney,
          NO_REGION,
          NO_REGION,
        ),
        seedPermission('ta-buffalo', 'Seed Buffalo Attorney', CamsRole.TrialAttorney, '2', BUFFALO),
        seedPermission(
          'paralegal-manhattan',
          'Seed Manhattan Paralegal',
          CamsRole.Paralegal,
          '2',
          MANHATTAN,
        ),
      ],
    },
  ];
}

import { describe, test, expect } from 'vitest';
import type { SeedContext } from '../../runner.js';
import { isCamsFormatElevation } from '@common/cams/privileged-identity.js';
import { UserRoleAssignment } from '@common/cams/user-access.js';
import { PrivilegedIdentityUser } from '@common/cams/users.js';
import { generate } from './privileged-identity-holder.js';

describe('privileged-identity-holder scenario', () => {
  test('gives one user Privileged Identity User, another permission and an elevation that counts', async () => {
    const ops = await generate({} as SeedContext);
    const dataFor = (collection: string) =>
      ops.filter((op) => op.collectionOrTable === collection).flatMap((op) => op.data);

    const permissions = dataFor('user-role-assignments') as UserRoleAssignment[];
    const [elevation] = dataFor('users') as PrivilegedIdentityUser[];

    expect(permissions).toEqual([
      // Fixed ids let seeding again replace these instead of adding more.
      expect.objectContaining({
        id: 'seed-permission-privileged-identity',
        active: true,
        role: 'PrivilegedIdentityUser',
        regionId: null,
        officeCode: null,
      }),
      expect.objectContaining({
        id: 'seed-permission-pi-auditor-philadelphia',
        active: true,
        role: 'Auditor',
        regionId: '3',
        officeCode: 'USTP_CAMS_Region_3_Office_Philadelphia',
      }),
    ]);
    // An elevation is matched to its holder by id.
    expect(new Set(permissions.map(({ userId }) => userId))).toEqual(new Set([elevation.id]));
    // One holding only AD group names is ignored while cams-role-assignments is on.
    expect(isCamsFormatElevation(elevation.claims)).toBe(true);
    expect(elevation.claims).toEqual({
      groups: [],
      roles: ['TrialAttorney'],
      officeCodes: ['USTP_CAMS_Region_2_Office_Manhattan'],
    });
    expect(new Date(elevation.expires).getTime()).toBeGreaterThan(Date.now());
  });
});

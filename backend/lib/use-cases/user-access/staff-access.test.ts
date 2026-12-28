import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import { NO_REGION, UserRoleAssignment } from '@common/cams/user-access';
import MockData from '@common/cams/test-utilities/mock-data';
import { holdersByRole, holdersOfRole, readHoldersOfRole } from './staff-access';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { MockOfficesGateway } from '../../testing/mock-gateways/mock.offices.gateway';

function office(regionId: string, name: string): UstpOfficeDetails {
  return {
    officeCode: `USTP_CAMS_Region_${regionId}_Office_${name}`,
    idpGroupName: `USTP CAMS Region ${regionId} Office ${name}`,
    officeName: name,
    groups: [],
    regionId,
    regionName: `Region ${regionId}`,
  };
}

const MANHATTAN = office('2', 'Manhattan');
const BUFFALO = office('2', 'Buffalo');
const PHILADELPHIA = office('3', 'Philadelphia');

type Holder = { userId: string; userName: string; email?: string };
const SARAH: Holder = { userId: 'user-sarah', userName: 'Sarah Williams', email: 'sw@example.com' };
const JOHN: Holder = { userId: 'user-john', userName: 'John Davis' };

function permission(
  holder: Holder,
  role: CamsRoleType,
  regionId: string | null,
  officeCode: string | null,
): UserRoleAssignment {
  return MockData.getUserRoleAssignment({
    userId: holder.userId,
    userName: holder.userName,
    email: holder.email,
    role,
    regionId,
    officeCode,
  });
}

const ids = (users: { id: string }[]) => users.map((u) => u.id);

describe('holdersOfRole', () => {
  test.each([
    { scope: 'that office', regionId: '2', officeCode: MANHATTAN.officeCode },
    { scope: "the office's whole region", regionId: '2', officeCode: null },
    { scope: 'all regions', regionId: null, officeCode: null },
  ])('should include a user who holds the role for $scope', ({ regionId, officeCode }) => {
    const permissions = [permission(SARAH, CamsRole.TrialAttorney, regionId, officeCode)];

    expect(holdersOfRole(CamsRole.TrialAttorney, MANHATTAN, permissions)).toEqual([
      { id: SARAH.userId, name: SARAH.userName, email: SARAH.email },
    ]);
  });

  test.each([MANHATTAN, BUFFALO, PHILADELPHIA])(
    'should include a user who holds the role with No Region for $officeName',
    (target) => {
      const permissions = [permission(SARAH, CamsRole.TrialAttorney, NO_REGION, NO_REGION)];

      expect(holdersOfRole(CamsRole.TrialAttorney, target, permissions)).toEqual([
        { id: SARAH.userId, name: SARAH.userName, email: SARAH.email },
      ]);
    },
  );

  test('should include a user with No Region and another office for the same role in every office', () => {
    const permissions = [
      permission(SARAH, CamsRole.TrialAttorney, NO_REGION, NO_REGION),
      permission(SARAH, CamsRole.TrialAttorney, '2', MANHATTAN.officeCode),
    ];

    expect(ids(holdersOfRole(CamsRole.TrialAttorney, BUFFALO, permissions))).toEqual([
      SARAH.userId,
    ]);
    expect(ids(holdersOfRole(CamsRole.TrialAttorney, PHILADELPHIA, permissions))).toEqual([
      SARAH.userId,
    ]);
  });

  test('should exclude a user who holds a different role with No Region', () => {
    const permissions = [permission(SARAH, CamsRole.Paralegal, NO_REGION, NO_REGION)];

    expect(holdersOfRole(CamsRole.TrialAttorney, MANHATTAN, permissions)).toEqual([]);
  });

  test('should exclude a user whose permission is for another office in the region', () => {
    const permissions = [permission(SARAH, CamsRole.TrialAttorney, '2', BUFFALO.officeCode)];

    expect(holdersOfRole(CamsRole.TrialAttorney, MANHATTAN, permissions)).toEqual([]);
  });

  test('should exclude a user whose region permission is for another region', () => {
    const permissions = [permission(SARAH, CamsRole.TrialAttorney, '2', null)];

    expect(holdersOfRole(CamsRole.TrialAttorney, PHILADELPHIA, permissions)).toEqual([]);
  });

  test('should exclude a user who holds a different role for the office', () => {
    const permissions = [permission(SARAH, CamsRole.Paralegal, '2', MANHATTAN.officeCode)];

    expect(holdersOfRole(CamsRole.TrialAttorney, MANHATTAN, permissions)).toEqual([]);
  });

  test('should list a user who holds the role for two offices under each office', () => {
    const permissions = [
      permission(SARAH, CamsRole.TrialAttorney, '2', MANHATTAN.officeCode),
      permission(SARAH, CamsRole.TrialAttorney, '2', BUFFALO.officeCode),
    ];

    expect(ids(holdersOfRole(CamsRole.TrialAttorney, MANHATTAN, permissions))).toEqual([
      SARAH.userId,
    ]);
    expect(ids(holdersOfRole(CamsRole.TrialAttorney, BUFFALO, permissions))).toEqual([
      SARAH.userId,
    ]);
  });

  test.each([
    { order: 'broader first', narrowerFirst: false },
    { order: 'narrower first', narrowerFirst: true },
  ])(
    'should let a narrower permission hide the broader one it replaced, for that user only ($order)',
    ({ narrowerFirst }) => {
      const broader = permission(SARAH, CamsRole.TrialAttorney, '2', null);
      const narrower = permission(SARAH, CamsRole.TrialAttorney, '2', MANHATTAN.officeCode);
      const permissions = [
        ...(narrowerFirst ? [narrower, broader] : [broader, narrower]),
        permission(JOHN, CamsRole.TrialAttorney, '2', null),
      ];

      expect(ids(holdersOfRole(CamsRole.TrialAttorney, BUFFALO, permissions))).toEqual([
        JOHN.userId,
      ]);
      expect(ids(holdersOfRole(CamsRole.TrialAttorney, MANHATTAN, permissions)).sort()).toEqual([
        JOHN.userId,
        SARAH.userId,
      ]);
    },
  );

  test("should not let a narrower permission for another role hide the user's broader one", () => {
    const permissions = [
      permission(SARAH, CamsRole.TrialAttorney, '2', null),
      permission(SARAH, CamsRole.Paralegal, '2', MANHATTAN.officeCode),
    ];

    expect(ids(holdersOfRole(CamsRole.TrialAttorney, BUFFALO, permissions))).toEqual([
      SARAH.userId,
    ]);
  });
});

describe('holdersByRole', () => {
  const ROLES = [CamsRole.OversightAttorney, CamsRole.OversightAuditor] as const;

  test('should list each holder under their role, whatever the scope', () => {
    const permissions = [
      permission(SARAH, CamsRole.OversightAttorney, '2', MANHATTAN.officeCode),
      permission(JOHN, CamsRole.OversightAuditor, null, null),
    ];

    expect(holdersByRole(ROLES, permissions)).toEqual({
      [CamsRole.OversightAttorney]: [
        {
          id: SARAH.userId,
          name: SARAH.userName,
          email: SARAH.email,
          roles: [CamsRole.OversightAttorney],
        },
      ],
      [CamsRole.OversightAuditor]: [
        {
          id: JOHN.userId,
          name: JOHN.userName,
          email: undefined,
          roles: [CamsRole.OversightAuditor],
        },
      ],
    });
  });

  test('should list a user once per role, under each role they hold', () => {
    const permissions = [
      permission(SARAH, CamsRole.OversightAuditor, '2', MANHATTAN.officeCode),
      permission(SARAH, CamsRole.OversightAuditor, '3', PHILADELPHIA.officeCode),
      permission(SARAH, CamsRole.OversightAttorney, '2', null),
    ];

    const result = holdersByRole(ROLES, permissions);

    expect(ids(result[CamsRole.OversightAuditor])).toEqual([SARAH.userId]);
    expect(ids(result[CamsRole.OversightAttorney])).toEqual([SARAH.userId]);
  });

  test('should keep a user whose broader permission a narrower one for the same role replaced', () => {
    const permissions = [
      permission(SARAH, CamsRole.OversightAuditor, '2', null),
      permission(SARAH, CamsRole.OversightAuditor, '2', MANHATTAN.officeCode),
    ];

    expect(ids(holdersByRole(ROLES, permissions)[CamsRole.OversightAuditor])).toEqual([
      SARAH.userId,
    ]);
  });

  test("should show the first permission's name and email when a user holds a role more than once", () => {
    const sarahBefore = { ...SARAH, userName: 'Sarah Jones', email: 'sj@example.com' };
    const permissions = [
      permission(SARAH, CamsRole.OversightAuditor, '2', MANHATTAN.officeCode),
      permission(sarahBefore, CamsRole.OversightAuditor, '3', PHILADELPHIA.officeCode),
    ];

    expect(holdersByRole(ROLES, permissions)[CamsRole.OversightAuditor]).toEqual([
      {
        id: SARAH.userId,
        name: SARAH.userName,
        email: SARAH.email,
        roles: [CamsRole.OversightAuditor],
      },
    ]);
  });

  test('should give a role nobody holds an empty list, and ignore roles not asked for', () => {
    const permissions = [permission(SARAH, CamsRole.DataVerifier, '2', MANHATTAN.officeCode)];

    expect(holdersByRole(ROLES, permissions)).toEqual({
      [CamsRole.OversightAttorney]: [],
      [CamsRole.OversightAuditor]: [],
    });
  });

  test('should list two different users who share a name and role separately', () => {
    const johnOne = { userId: 'user-john-1', userName: 'John Smith' };
    const johnTwo = { userId: 'user-john-2', userName: 'John Smith' };
    const permissions = [
      permission(johnOne, CamsRole.OversightAuditor, '2', null),
      permission(johnTwo, CamsRole.OversightAuditor, null, null),
    ];

    expect(ids(holdersByRole(ROLES, permissions)[CamsRole.OversightAuditor]).sort()).toEqual([
      johnOne.userId,
      johnTwo.userId,
    ]);
  });

  test("should sort each role's holders by name", () => {
    // Ids in the opposite order to names, so sorting by id would fail.
    const zed = { userId: 'user-a', userName: 'Zed Young' };
    const amy = { userId: 'user-z', userName: 'Amy Adams' };
    const permissions = [
      permission(zed, CamsRole.OversightAttorney, null, null),
      permission(amy, CamsRole.OversightAttorney, null, null),
    ];

    expect(ids(holdersByRole(ROLES, permissions)[CamsRole.OversightAttorney])).toEqual([
      amy.userId,
      zed.userId,
    ]);
  });
});

describe('readHoldersOfRole', () => {
  let context: ApplicationContext;

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    context = await createMockApplicationContext();
  });

  test('should read active permissions for the role and the office list, and return the holders', async () => {
    const findSpy = vi
      .spyOn(MockMongoRepository.prototype, 'findActiveByRoles')
      .mockResolvedValue([
        permission(SARAH, CamsRole.TrialAttorney, '2', null),
        permission(JOHN, CamsRole.TrialAttorney, '2', BUFFALO.officeCode),
      ]);
    vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockResolvedValue([MANHATTAN, BUFFALO]);

    const result = await readHoldersOfRole(context, CamsRole.TrialAttorney, MANHATTAN.officeCode);

    expect(findSpy).toHaveBeenCalledWith([CamsRole.TrialAttorney]);
    expect(ids(result)).toEqual([SARAH.userId]);
  });

  test.each([MANHATTAN, BUFFALO])(
    'should return a No Region holder for $officeName from the stored permissions',
    async (target) => {
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([
        permission(SARAH, CamsRole.TrialAttorney, NO_REGION, NO_REGION),
      ]);
      vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockResolvedValue([MANHATTAN, BUFFALO]);

      const result = await readHoldersOfRole(context, CamsRole.TrialAttorney, target.officeCode);

      expect(ids(result)).toEqual([SARAH.userId]);
    },
  );

  test('should return no one for an office that is not in the office list', async () => {
    vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([
      permission(SARAH, CamsRole.TrialAttorney, null, null),
    ]);
    vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockResolvedValue([MANHATTAN]);

    const result = await readHoldersOfRole(
      context,
      CamsRole.TrialAttorney,
      'USTP_CAMS_Region_9_Office_Nowhere',
    );

    expect(result).toEqual([]);
  });

  test('should fail when the office list cannot be read', async () => {
    vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([]);
    vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockRejectedValue(new Error('dxtr down'));

    await expect(
      readHoldersOfRole(context, CamsRole.TrialAttorney, MANHATTAN.officeCode),
    ).rejects.toThrow('dxtr down');
  });

  test('should not hide a failed read as an empty staff list', async () => {
    vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockRejectedValue(
      new Error('cosmos unavailable'),
    );
    vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockResolvedValue([MANHATTAN]);

    await expect(
      readHoldersOfRole(context, CamsRole.TrialAttorney, MANHATTAN.officeCode),
    ).rejects.toThrow('cosmos unavailable');
  });
});

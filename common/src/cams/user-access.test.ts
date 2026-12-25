import { describe, test, expect } from 'vitest';
import { CamsRole, CamsRoles, GrantableRoles } from './roles';
import { validateObject, VALID } from './validation';
import {
  activeKeyFor,
  ALL_SCOPE,
  filterScope,
  formatScopeFilters,
  hasNoScopeToName,
  inactiveKeyFor,
  isNoRegion,
  isPartialNoRegion,
  isUnscopedRole,
  matchesScopeFilter,
  NO_REGION,
  parseScopeFilters,
  scopeContains,
  scopeLabel,
  scopesOverlap,
  ReplacementLink,
  RoleAssignmentAuditEntry,
  RoleAssignmentGrantRequest,
  roleAssignmentGrantRequestSpec,
  toPermissionChange,
} from './user-access';

const MANHATTAN = 'USTP_CAMS_Region_2_Office_Manhattan';
const BUFFALO = 'USTP_CAMS_Region_2_Office_Buffalo';
const RICHMOND = 'USTP_CAMS_Region_4_Office_Richmond';

// Each source of a scope gets a different one, so a test fails if a row reads the wrong one:
// auditEntry's top-level fields are Manhattan and its newState is Buffalo.
type AuditFields = Omit<RoleAssignmentAuditEntry, keyof ReplacementLink>;

// The replacement link is one argument so a fixture can't pair a replacement with a missing scope.
function auditEntry(
  overrides: Partial<AuditFields> = {},
  link: ReplacementLink = { replacedByAssignmentId: null },
): RoleAssignmentAuditEntry {
  return {
    documentType: 'ROLE_ASSIGNMENT_AUDIT',
    id: 'audit-1',
    assignmentId: 'assignment-1',
    action: 'CREATED',
    userId: 'user-1',
    userName: 'Sarah Williams',
    role: CamsRole.TrialAttorney,
    regionId: '02',
    officeCode: MANHATTAN,
    performedBy: 'super-1',
    performedByName: 'Maria Garcia',
    performedAt: '2026-11-20T15:00:00.000Z',
    previousState: null,
    newState: { role: CamsRole.TrialAttorney, regionId: '02', officeCode: BUFFALO, active: true },
    ...overrides,
    ...link,
  };
}

/**
 * A DEACTIVATED record by a different Super User than auditEntry's grant. Its previousState is
 * Region 2 - All Offices, distinct from the top-level and newState scopes.
 */
function deactivation(link?: ReplacementLink): RoleAssignmentAuditEntry {
  return auditEntry(
    {
      id: 'audit-2',
      action: 'DEACTIVATED',
      performedBy: 'super-2',
      performedByName: 'Lisa Okafor',
      performedAt: '2026-11-25T16:30:00.000Z',
      previousState: {
        role: CamsRole.TrialAttorney,
        regionId: '02',
        officeCode: null,
        active: true,
      },
      newState: {
        role: CamsRole.TrialAttorney,
        regionId: '02',
        officeCode: BUFFALO,
        active: false,
      },
    },
    link,
  );
}

/** The fields every row copies from its audit record, for a record built by deactivation(). */
const DEACTIVATION_ROW_FIELDS = {
  auditId: 'audit-2',
  assignmentId: 'assignment-1',
  userId: 'user-1',
  userName: 'Sarah Williams',
  performedBy: 'super-2',
  performedByName: 'Lisa Okafor',
  performedAt: '2026-11-25T16:30:00.000Z',
};

describe('user-access', () => {
  describe('activeKeyFor', () => {
    test.each([
      {
        scope: 'one office',
        regionId: '02',
        officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
        expected: 'TrialAttorney|02|USTP_CAMS_Region_2_Office_Manhattan',
      },
      { scope: 'a whole region', regionId: '02', officeCode: null, expected: 'TrialAttorney|02|*' },
      { scope: 'national', regionId: null, officeCode: null, expected: 'TrialAttorney|*|*' },
      {
        scope: 'No Region',
        regionId: NO_REGION,
        officeCode: NO_REGION,
        expected: 'TrialAttorney|none|none',
      },
    ])('should build the key for $scope', ({ regionId, officeCode, expected }) => {
      expect(activeKeyFor(CamsRole.TrialAttorney, regionId, officeCode)).toEqual(expected);
    });
  });

  describe('inactiveKeyFor', () => {
    test('should build a key unique to the deactivated assignment', () => {
      expect(inactiveKeyFor('assignment-1')).toEqual('inactive|assignment-1');
    });
  });

  describe('roleAssignmentGrantRequestSpec', () => {
    const validRequest: RoleAssignmentGrantRequest = {
      userId: 'user-1',
      role: CamsRole.TrialAttorney,
      regionId: '2',
      officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
    };

    test('should accept a complete request', () => {
      expect(validateObject(roleAssignmentGrantRequestSpec, validRequest)).toEqual(VALID);
    });

    test.each(GrantableRoles)('should accept the role %s', (role) => {
      const request = { ...validRequest, role };
      expect(validateObject(roleAssignmentGrantRequestSpec, request)).toEqual(VALID);
    });

    const USER_REQUIRED = 'A user is required';
    const ROLE_REQUIRED = 'A valid role is required';
    const REGION_REQUIRED = 'A region is required';
    const OFFICE_REQUIRED = 'An office is required';

    test.each([
      { case: 'an empty userId', field: 'userId', value: '', expected: USER_REQUIRED },
      { case: 'a blank userId', field: 'userId', value: '   ', expected: USER_REQUIRED },
      {
        case: 'the PrivilegedIdentityUser role',
        field: 'role',
        value: CamsRole.PrivilegedIdentityUser,
        expected: ROLE_REQUIRED,
      },
      { case: 'a missing userId', field: 'userId', value: undefined, expected: USER_REQUIRED },
      { case: 'a null userId', field: 'userId', value: null, expected: USER_REQUIRED },
      { case: 'an array userId', field: 'userId', value: ['user-1'], expected: USER_REQUIRED },
      { case: 'an empty regionId', field: 'regionId', value: '', expected: REGION_REQUIRED },
      { case: 'a blank regionId', field: 'regionId', value: '  ', expected: REGION_REQUIRED },
      {
        case: 'a missing regionId',
        field: 'regionId',
        value: undefined,
        expected: REGION_REQUIRED,
      },
      { case: 'an empty officeCode', field: 'officeCode', value: '', expected: OFFICE_REQUIRED },
      { case: 'a blank officeCode', field: 'officeCode', value: '  ', expected: OFFICE_REQUIRED },
      {
        case: 'a missing officeCode',
        field: 'officeCode',
        value: undefined,
        expected: OFFICE_REQUIRED,
      },
      { case: 'a numeric officeCode', field: 'officeCode', value: 123, expected: OFFICE_REQUIRED },
      { case: 'an unknown role', field: 'role', value: 'NotARole', expected: ROLE_REQUIRED },
      { case: 'a missing role', field: 'role', value: undefined, expected: ROLE_REQUIRED },
    ])('should reject $case', ({ field, value, expected }) => {
      const request = { ...validRequest, [field]: value };
      expect(validateObject(roleAssignmentGrantRequestSpec, request)).toEqual({
        reasonMap: { [field]: { reasons: [expected] } },
      });
    });
  });

  describe('scopes', () => {
    const NATIONAL = { regionId: null, officeCode: null };
    const REGION_2 = { regionId: '2', officeCode: null };
    const REGION_3 = { regionId: '3', officeCode: null };
    const MANHATTAN = { regionId: '2', officeCode: 'USTP_CAMS_Region_2_Office_Manhattan' };
    const BUFFALO = { regionId: '2', officeCode: 'USTP_CAMS_Region_2_Office_Buffalo' };
    const WILMINGTON = { regionId: '3', officeCode: 'USTP_CAMS_Region_3_Office_Wilmington' };
    const NO_REGION_SCOPE = { regionId: NO_REGION, officeCode: NO_REGION };

    test.each([
      { other: 'national', scope: NATIONAL },
      { other: 'a region', scope: REGION_2 },
      { other: 'an office', scope: MANHATTAN },
    ])('should say No Region and $other contain neither the other', ({ scope }) => {
      expect(scopeContains(NO_REGION_SCOPE, scope)).toBe(false);
      expect(scopeContains(scope, NO_REGION_SCOPE)).toBe(false);
    });

    test('should say No Region contains No Region', () => {
      expect(scopeContains(NO_REGION_SCOPE, NO_REGION_SCOPE)).toBe(true);
    });

    test.each([
      { name: 'No Region', scope: NO_REGION_SCOPE, expected: true },
      { name: 'national', scope: NATIONAL, expected: false },
      { name: 'a region', scope: REGION_2, expected: false },
      { name: 'an office', scope: MANHATTAN, expected: false },
      {
        name: 'a No Region region with an office',
        scope: { regionId: NO_REGION, officeCode: 'X' },
        expected: false,
      },
      {
        name: 'a No Region office with no region',
        scope: { regionId: null, officeCode: NO_REGION },
        expected: false,
      },
    ])('should say $name is No Region: $expected', ({ scope, expected }) => {
      expect(isNoRegion(scope)).toBe(expected);
    });

    test.each([
      { name: 'No Region', scope: NO_REGION_SCOPE, expected: false },
      { name: 'national', scope: NATIONAL, expected: false },
      { name: 'an office', scope: MANHATTAN, expected: false },
      {
        name: 'No Region with an office',
        scope: { regionId: NO_REGION, officeCode: 'X' },
        expected: true,
      },
      {
        name: 'a region with no office',
        scope: { regionId: '2', officeCode: NO_REGION },
        expected: true,
      },
      {
        name: 'no office with no region',
        scope: { regionId: null, officeCode: NO_REGION },
        expected: true,
      },
    ])('should say $name is half No Region: $expected', ({ scope, expected }) => {
      expect(isPartialNoRegion(scope)).toBe(expected);
    });

    test.each([
      { a: 'national', b: 'national', scopeA: NATIONAL, scopeB: NATIONAL, overlap: true },
      { a: 'national', b: 'a region', scopeA: NATIONAL, scopeB: REGION_2, overlap: true },
      { a: 'national', b: 'an office', scopeA: NATIONAL, scopeB: MANHATTAN, overlap: true },
      { a: 'a region', b: 'national', scopeA: REGION_2, scopeB: NATIONAL, overlap: true },
      { a: 'a region', b: 'the same region', scopeA: REGION_2, scopeB: REGION_2, overlap: true },
      { a: 'a region', b: 'another region', scopeA: REGION_2, scopeB: REGION_3, overlap: false },
      {
        a: 'a region',
        b: 'one of its offices',
        scopeA: REGION_2,
        scopeB: MANHATTAN,
        overlap: true,
      },
      { a: 'an office', b: 'its region', scopeA: MANHATTAN, scopeB: REGION_2, overlap: true },
      { a: 'an office', b: 'national', scopeA: MANHATTAN, scopeB: NATIONAL, overlap: true },
      {
        a: 'an office',
        b: "another region's office",
        scopeA: MANHATTAN,
        scopeB: WILMINGTON,
        overlap: false,
      },
      {
        a: 'a region',
        b: "another region's office",
        scopeA: REGION_2,
        scopeB: WILMINGTON,
        overlap: false,
      },
      { a: 'an office', b: 'the same office', scopeA: MANHATTAN, scopeB: MANHATTAN, overlap: true },
      { a: 'an office', b: 'another office', scopeA: MANHATTAN, scopeB: BUFFALO, overlap: false },
      {
        a: 'No Region',
        b: 'No Region',
        scopeA: NO_REGION_SCOPE,
        scopeB: NO_REGION_SCOPE,
        overlap: true,
      },
      { a: 'No Region', b: 'national', scopeA: NO_REGION_SCOPE, scopeB: NATIONAL, overlap: false },
      { a: 'No Region', b: 'a region', scopeA: NO_REGION_SCOPE, scopeB: REGION_2, overlap: false },
      {
        a: 'No Region',
        b: 'an office',
        scopeA: NO_REGION_SCOPE,
        scopeB: MANHATTAN,
        overlap: false,
      },
    ])('should say $a and $b overlap: $overlap', ({ scopeA, scopeB, overlap }) => {
      expect(scopesOverlap(scopeA, scopeB)).toBe(overlap);
    });

    test.each([
      { name: 'national', scope: NATIONAL, officeName: undefined, label: 'All Regions' },
      { name: 'a region', scope: REGION_2, officeName: undefined, label: 'Region 2 - All Offices' },
      {
        name: 'an office with its name',
        scope: MANHATTAN,
        officeName: 'Manhattan',
        label: 'Region 2 - Manhattan',
      },
      {
        name: 'an office without a name',
        scope: MANHATTAN,
        officeName: undefined,
        label: 'Region 2 - USTP_CAMS_Region_2_Office_Manhattan',
      },
      {
        name: 'an office with an empty name',
        scope: MANHATTAN,
        officeName: '',
        label: 'Region 2 - USTP_CAMS_Region_2_Office_Manhattan',
      },
      { name: 'No Region', scope: NO_REGION_SCOPE, officeName: undefined, label: 'No Region' },
    ])('should label $name as "$label"', ({ scope, officeName, label }) => {
      expect(scopeLabel(scope, officeName)).toEqual(label);
    });
  });

  describe('RoleAssignmentAuditEntry replacement link', () => {
    // Compile-time checks: typecheck fails if either assignment below becomes allowed.
    test('should require a replacement to record the replacing scope, and only a replacement', () => {
      const { replacedByAssignmentId: _link, ...grant } = auditEntry();

      // @ts-expect-error: a replacement must carry replacedByRegionId and replacedByOfficeCode.
      const replacementWithoutScope: RoleAssignmentAuditEntry = {
        ...grant,
        replacedByAssignmentId: 'assignment-2',
      };
      // @ts-expect-error: a record that replaced nothing can't carry a replacing scope.
      const removalWithScope: RoleAssignmentAuditEntry = {
        ...grant,
        replacedByAssignmentId: null,
        replacedByRegionId: '04',
        replacedByOfficeCode: RICHMOND,
      };

      expect([replacementWithoutScope, removalWithScope]).toHaveLength(2);
    });
  });

  describe('toPermissionChange', () => {
    test('should show a grant as a change from nothing to the granted permission', () => {
      const change = toPermissionChange(auditEntry());

      expect(change).toEqual({
        auditId: 'audit-1',
        assignmentId: 'assignment-1',
        userId: 'user-1',
        userName: 'Sarah Williams',
        performedBy: 'super-1',
        performedByName: 'Maria Garcia',
        performedAt: '2026-11-20T15:00:00.000Z',
        kind: 'granted',
        previous: null,
        next: { role: CamsRole.TrialAttorney, regionId: '02', officeCode: BUFFALO },
      });
    });

    test('should keep a Super User grant unscoped', () => {
      const superUserGrant = auditEntry({
        role: CamsRole.SuperUser,
        regionId: null,
        officeCode: null,
        newState: { role: CamsRole.SuperUser, regionId: null, officeCode: null, active: true },
      });

      expect(toPermissionChange(superUserGrant).next).toEqual({
        role: CamsRole.SuperUser,
        regionId: null,
        officeCode: null,
      });
    });

    test('should show a removal as a change from the removed permission to nothing, by the remover', () => {
      const change = toPermissionChange(deactivation());

      expect(change).toEqual({
        ...DEACTIVATION_ROW_FIELDS,
        kind: 'removed',
        previous: { role: CamsRole.TrialAttorney, regionId: '02', officeCode: null },
        next: null,
      });
    });

    test.each([
      {
        case: 'All Regions',
        replacedByRegionId: null,
        replacedByOfficeCode: null,
        next: { role: CamsRole.TrialAttorney, regionId: null, officeCode: null },
      },
      {
        case: 'a whole region',
        replacedByRegionId: '04',
        replacedByOfficeCode: null,
        next: { role: CamsRole.TrialAttorney, regionId: '04', officeCode: null },
      },
      {
        case: 'an office',
        replacedByRegionId: '04',
        replacedByOfficeCode: RICHMOND,
        next: { role: CamsRole.TrialAttorney, regionId: '04', officeCode: RICHMOND },
      },
    ])(
      'should show a replacement as a change to the replacing scope it recorded: $case',
      ({ replacedByRegionId, replacedByOfficeCode, next }) => {
        const change = toPermissionChange(
          deactivation({
            replacedByAssignmentId: 'assignment-2',
            replacedByRegionId,
            replacedByOfficeCode,
          }),
        );

        expect(change).toEqual({
          ...DEACTIVATION_ROW_FIELDS,
          kind: 'replaced',
          previous: { role: CamsRole.TrialAttorney, regionId: '02', officeCode: null },
          next,
        });
      },
    );
  });

  describe('hasNoScopeToName', () => {
    test.each([
      {
        name: 'Super User',
        role: CamsRole.SuperUser,
        regionId: null,
        officeCode: null,
        expected: true,
      },
      {
        name: 'Privileged Identity User',
        role: CamsRole.PrivilegedIdentityUser,
        regionId: null,
        officeCode: null,
        expected: true,
      },
      {
        name: 'No Region',
        role: CamsRole.TrusteeAdmin,
        regionId: NO_REGION,
        officeCode: NO_REGION,
        expected: true,
      },
      {
        name: 'All Regions',
        role: CamsRole.TrialAttorney,
        regionId: null,
        officeCode: null,
        expected: false,
      },
      {
        name: 'a region',
        role: CamsRole.TrialAttorney,
        regionId: '2',
        officeCode: null,
        expected: false,
      },
      {
        name: 'an office',
        role: CamsRole.TrialAttorney,
        regionId: '2',
        officeCode: 'X',
        expected: false,
      },
    ])('should say $name has no scope to name: $expected', ({ expected, ...permission }) => {
      expect(hasNoScopeToName(permission)).toBe(expected);
    });
  });

  describe('isUnscopedRole', () => {
    test('should treat only Super User and Privileged Identity User as granted without a region or office', () => {
      const unscoped = CamsRoles.filter((role) => isUnscopedRole(role));
      expect(unscoped.sort()).toEqual([CamsRole.PrivilegedIdentityUser, CamsRole.SuperUser].sort());
    });

    test('should treat no role selected as scoped', () => {
      expect(isUnscopedRole(null)).toBe(false);
    });
  });

  describe('matchesScopeFilter', () => {
    const national = { regionId: null, officeCode: null };
    const region2 = { regionId: '2', officeCode: null };
    const manhattan = { regionId: '2', officeCode: MANHATTAN };
    const buffalo = { regionId: '2', officeCode: BUFFALO };
    const region3 = { regionId: '3', officeCode: null };
    // Not a real office: Manhattan's code in another region, to show an office checks its region too.
    const manhattanCodeInRegion3 = { regionId: '3', officeCode: MANHATTAN };
    const manhattanFilter = { regionId: '2', officeCode: MANHATTAN };

    test('All Regions should match only national permissions', () => {
      const allRegions = { regionId: ALL_SCOPE, officeCode: ALL_SCOPE };
      expect(matchesScopeFilter(national, allRegions)).toBe(true);
      expect(matchesScopeFilter(region2, allRegions)).toBe(false);
      expect(matchesScopeFilter(manhattan, allRegions)).toBe(false);
    });

    // Exact, not hierarchical (CAMS-941 product decision): "Region 2 - All Offices" is the
    // region-wide permission only, not the permissions in its offices.
    test('a region should match only permissions for the whole region, not its offices', () => {
      const region2Filter = { regionId: '2', officeCode: ALL_SCOPE };
      expect(matchesScopeFilter(region2, region2Filter)).toBe(true);
      expect(matchesScopeFilter(manhattan, region2Filter)).toBe(false);
      expect(matchesScopeFilter(buffalo, region2Filter)).toBe(false);
      expect(matchesScopeFilter(national, region2Filter)).toBe(false);
      expect(matchesScopeFilter(region3, region2Filter)).toBe(false);
    });

    test('an office should match only that office', () => {
      expect(matchesScopeFilter(manhattan, manhattanFilter)).toBe(true);
      expect(matchesScopeFilter(buffalo, manhattanFilter)).toBe(false);
      expect(matchesScopeFilter(region2, manhattanFilter)).toBe(false);
      expect(matchesScopeFilter(national, manhattanFilter)).toBe(false);
    });

    test('an office should not match the same office code in another region', () => {
      expect(matchesScopeFilter(manhattanCodeInRegion3, manhattanFilter)).toBe(false);
    });
  });
  describe('filterScope', () => {
    test('should store ALL_SCOPE as null: no region for All Regions, no office for a whole region', () => {
      expect(filterScope({ regionId: ALL_SCOPE, officeCode: ALL_SCOPE })).toEqual({
        regionId: null,
        officeCode: null,
      });
      expect(filterScope({ regionId: '2', officeCode: ALL_SCOPE })).toEqual({
        regionId: '2',
        officeCode: null,
      });
      expect(filterScope({ regionId: '2', officeCode: MANHATTAN })).toEqual({
        regionId: '2',
        officeCode: MANHATTAN,
      });
    });
  });

  // The `scopes` query parameter of GET /api/user-access/changes.
  describe('formatScopeFilters and parseScopeFilters', () => {
    const selections = [
      { regionId: ALL_SCOPE, officeCode: ALL_SCOPE },
      { regionId: '2', officeCode: ALL_SCOPE },
      { regionId: '2', officeCode: MANHATTAN },
    ];
    const text = `all:all,2:all,2:${MANHATTAN}`;

    test('should write each selection as regionId:officeCode, separated by commas', () => {
      expect(formatScopeFilters(selections)).toEqual(text);
    });

    test('should read back what it writes', () => {
      expect(parseScopeFilters(text)).toEqual(selections);
    });

    test('should read a selection given twice once', () => {
      expect(parseScopeFilters(`2:all,2:${MANHATTAN},2:all`)).toEqual([
        { regionId: '2', officeCode: ALL_SCOPE },
        { regionId: '2', officeCode: MANHATTAN },
      ]);
    });

    test.each(['2', '2:', ':all', '2:all:x', '2:all,', ',,', '2:all, 3:all', '2 :all', ''])(
      'should reject the malformed %j',
      (malformed) => {
        expect(parseScopeFilters(malformed)).toBeUndefined();
      },
    );
  });
});

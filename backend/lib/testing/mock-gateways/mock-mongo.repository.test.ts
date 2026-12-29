import { PermissionScope, RoleAssignmentAuditEntry } from '@common/cams/user-access';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import MockData from '@common/cams/test-utilities/mock-data';
import { TrusteeDataDifference } from '@common/cams/trustee-data-report';
import { MockMongoRepository } from './mock-mongo.repository';

// The DATABASE_MOCK store stands in for RoleAssignmentAuditMongoRepository.search: these cover its
// ordering and the userIds and scopes filters; the use-case tests cover paging.
describe('MockMongoRepository role-assignment audit search', () => {
  const repo = new MockMongoRepository();

  function audit(
    id: string,
    userId: string,
    performedAt: string,
    action: RoleAssignmentAuditEntry['action'] = 'CREATED',
  ): RoleAssignmentAuditEntry {
    return {
      documentType: 'ROLE_ASSIGNMENT_AUDIT',
      id,
      assignmentId: `assignment-${id}`,
      action,
      userId,
      userName: userId,
      role: CamsRole.Auditor,
      regionId: null,
      officeCode: null,
      performedBy: 'super-1',
      performedByName: 'Maria Garcia',
      performedAt,
      previousState: null,
      newState: { role: CamsRole.Auditor, regionId: null, officeCode: null, active: true },
      replacedByAssignmentId: null,
    };
  }

  beforeEach(async () => {
    MockMongoRepository.clearRoleAssignments();
    for (const entry of [
      audit('a1', 'user-a', '2026-11-01T10:00:00.000Z'),
      audit('b2', 'user-b', '2026-11-02T10:00:00.000Z'),
      audit('a3', 'user-a', '2026-11-03T10:00:00.000Z'),
    ]) {
      await repo.create(entry);
    }
  });

  test("should return only the named users' records, newest first, with their total", async () => {
    const page = await repo.search({ limit: 20, offset: 0, userIds: ['user-a'] });

    expect(page.metadata.total).toEqual(2);
    expect(page.data.map((entry: RoleAssignmentAuditEntry) => entry.id)).toEqual(['a3', 'a1']);
  });

  test('should return an empty page for an empty list of users', async () => {
    const page = await repo.search({ limit: 20, offset: 0, userIds: [] });

    expect(page).toEqual({ metadata: { total: 0 }, data: [] });
  });

  test('should return every record when no users are named', async () => {
    const page = await repo.search({ limit: 20, offset: 0 });

    expect(page.metadata.total).toEqual(3);
  });

  test('should order records made at the same moment DEACTIVATED first, then by id, highest first', async () => {
    MockMongoRepository.clearRoleAssignments();
    const sameMoment = '2026-11-04T10:00:00.000Z';
    for (const entry of [
      audit('c1', 'user-c', sameMoment),
      audit('c2', 'user-c', sameMoment, 'DEACTIVATED'),
      audit('c3', 'user-c', sameMoment),
    ]) {
      await repo.create(entry);
    }

    const page = await repo.search({ limit: 20, offset: 0 });

    expect(page.data.map((entry: RoleAssignmentAuditEntry) => entry.id)).toEqual([
      'c2',
      'c3',
      'c1',
    ]);
  });

  // CAMS-941 Slice 5: Sarah's Region 3 permission is replaced by a Manhattan grant at the same moment.
  describe('by Region and Offices', () => {
    const MANHATTAN = 'USTP_CAMS_Region_2_Office_Manhattan';
    const RICHMOND = 'USTP_CAMS_Region_4_Office_Richmond';
    const moment = '2026-11-05T10:00:00.000Z';
    const manhattanState = { role: CamsRole.Auditor, regionId: '2', officeCode: MANHATTAN };
    const region3State = { role: CamsRole.Auditor, regionId: '3', officeCode: null };

    beforeEach(async () => {
      await repo.create({
        ...audit('m1', 'user-s', moment),
        assignmentId: 'assignment-manhattan',
        ...manhattanState,
        newState: { ...manhattanState, active: true },
      });
      await repo.create({
        ...audit('r1', 'user-s', moment, 'DEACTIVATED'),
        ...region3State,
        previousState: { ...region3State, active: true },
        newState: { ...region3State, active: false },
        replacedByAssignmentId: 'assignment-manhattan',
        replacedByRegionId: manhattanState.regionId,
        replacedByOfficeCode: MANHATTAN,
      });
    });

    // As permissions store them: null for "every".
    const ALL_REGIONS: PermissionScope = { regionId: null, officeCode: null };
    const REGION_3: PermissionScope = { regionId: '3', officeCode: null };
    const MANHATTAN_OFFICE: PermissionScope = { regionId: '2', officeCode: MANHATTAN };

    const idsFor = async (scopes?: PermissionScope[], userIds?: string[]) =>
      (await repo.search({ limit: 20, offset: 0, userIds, scopes })).data.map(
        (entry: RoleAssignmentAuditEntry) => entry.id,
      );

    test('should match a replacement by its own scope, or by the replacing scope it recorded', async () => {
      expect(await idsFor([MANHATTAN_OFFICE])).toEqual(['r1', 'm1']);
      expect(await idsFor([REGION_3])).toEqual(['r1']);
    });

    // r2's replacing grant has no CREATED record (its audit write failed); its own record says what
    // replaced it.
    function createRecordedReplacement(replacing: PermissionScope) {
      return repo.create({
        ...audit('r2', 'user-s', moment, 'DEACTIVATED'),
        ...region3State,
        previousState: { ...region3State, active: true },
        newState: { ...region3State, active: false },
        replacedByAssignmentId: 'assignment-unaudited',
        replacedByRegionId: replacing.regionId,
        replacedByOfficeCode: replacing.officeCode,
      });
    }

    test('should match a replacement by the replacing scope it recorded, even when its replacing grant has no CREATED record', async () => {
      await createRecordedReplacement(ALL_REGIONS);

      // r1 is left out: its recorded replacing scope is Manhattan, not All Regions.
      expect(await idsFor([ALL_REGIONS])).toEqual(['r2', 'a3', 'b2', 'a1']);
    });

    test('should not match a replacement whose recorded replacing scope is not selected', async () => {
      await createRecordedReplacement(ALL_REGIONS);

      expect(await idsFor([MANHATTAN_OFFICE])).toEqual(['r1', 'm1']);
    });

    // Exact, not hierarchical, as for a record's own scope.
    test('should match a recorded office replacing scope only when that office is selected, not its whole region', async () => {
      await createRecordedReplacement({ regionId: '4', officeCode: RICHMOND });

      expect(await idsFor([{ regionId: '4', officeCode: RICHMOND }])).toEqual(['r2']);
      expect(await idsFor([{ regionId: '4', officeCode: null }])).toEqual([]);
    });

    test('should leave out the replacement recorded for Manhattan and its grant when only All Regions is selected', async () => {
      expect(await idsFor([ALL_REGIONS])).toEqual(['a3', 'b2', 'a1']);
    });

    // Exact, not hierarchical: Region 2 - All Offices is not Manhattan, and Manhattan's grant (m1)
    // is what replaced r1.
    test('should not match an office permission when its whole region is selected', async () => {
      expect(await idsFor([{ regionId: '2', officeCode: null }])).toEqual([]);
    });

    test('should match any of several selections', async () => {
      expect(await idsFor([ALL_REGIONS, REGION_3])).toEqual(['r1', 'a3', 'b2', 'a1']);
    });

    // As in the Mongo repository: an empty selection list is no filter.
    test('should not filter by scope when scopes is empty', async () => {
      expect(await idsFor([])).toEqual(await idsFor(undefined));
      expect(await idsFor([])).toContain('r1');
    });

    test('should keep only records that match both the scopes and the userIds', async () => {
      // The scope rules out a1, a3 and m1; the users rule out b2.
      expect(await idsFor([REGION_3], ['user-a', 'user-s'])).toEqual(['r1']);
    });
  });
});

describe('MockMongoRepository trustee data report', () => {
  test('should keep rows that share a trustee name in the order they were stored, as _id does in Mongo', async () => {
    const repo = new MockMongoRepository();
    const runId = `mock-ties-${Date.now()}`;
    const row = (camsTrusteeId: string, trusteeName: string): TrusteeDataDifference => ({
      kind: 'field',
      camsTrusteeId,
      todIds: ['1'],
      trusteeName,
      field: 'phone',
    });
    await repo.replacePageResults(
      runId,
      'page-start',
      [row('z-stored-first', 'Same Name'), row('a-stored-second', 'Same Name'), row('m', 'Able')],
      {} as never,
    );

    const { rows } = await repo.readDifferences(runId, { kind: 'field' }, { offset: 0, limit: 25 });

    expect(rows.map((r) => r.camsTrusteeId)).toEqual(['m', 'z-stored-first', 'a-stored-second']);
    await repo.deleteRun(runId);
  });
});

// Stands in for UserRoleAssignmentMongoRepository, which filters out roles CAMS no longer has.
describe('MockMongoRepository permission reads', () => {
  const repo = new MockMongoRepository();
  const scope = { regionId: null, officeCode: null };

  beforeEach(async () => {
    MockMongoRepository.clearRoleAssignments();
    for (const role of ['PrivilegedIdentityUser' as CamsRoleType, CamsRole.Auditor]) {
      await repo.create(
        MockData.getUserRoleAssignment({ userId: 'user-a', userName: 'A', role, ...scope }),
      );
    }
  });

  test('should not return a retired role when finding by user', async () => {
    const found = await repo.findActiveByUserIds(['user-a']);

    expect(found.map(({ role }) => role)).toEqual([CamsRole.Auditor]);
  });

  test('should not return a retired role when finding by filter', async () => {
    const found = await repo.findActiveByFilter({ scopes: [scope] });

    expect(found.map(({ role }) => role)).toEqual([CamsRole.Auditor]);
  });
});

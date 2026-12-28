import { vi } from 'vitest';
import { OfficesUseCase } from './offices';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import factory from '../../factory';
import { CamsUserGroup, Staff } from '@common/cams/users';
import MockData from '@common/cams/test-utilities/mock-data';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { CamsRole } from '@common/cams/roles';
import MockUserGroupGateway from '../../testing/mock-gateways/mock-user-group-gateway';
import { buildOfficeCode, getOfficeName } from './offices';
import * as StaffAccess from '../user-access/staff-access';

const MANHATTAN_OFFICE = MOCKED_USTP_OFFICES_ARRAY.find(
  (office) => office.officeCode === 'USTP_CAMS_Region_2_Office_Manhattan',
);
const SEATTLE_OFFICE = MOCKED_USTP_OFFICES_ARRAY.find(
  (office) => office.officeCode === 'USTP_CAMS_Region_18_Office_Seattle',
);

describe('offices use case tests', () => {
  let applicationContext: ApplicationContext;

  beforeEach(async () => {
    applicationContext = await createMockApplicationContext();
    vi.spyOn(MockUserGroupGateway.prototype, 'init').mockResolvedValue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('should return offices', async () => {
    const useCase = new OfficesUseCase();

    vi.spyOn(factory, 'getOfficesGateway').mockImplementation(() => {
      return {
        getOfficeName: vi.fn(),
        getOffices: vi.fn().mockResolvedValue(MOCKED_USTP_OFFICES_ARRAY),
      };
    });

    const offices = await useCase.getOffices(applicationContext);

    expect(offices).toEqual(MOCKED_USTP_OFFICES_ARRAY);
  });

  test('should return attorneys for office from synced office staff when cams-role-assignments is off', async () => {
    applicationContext.featureFlags['cams-role-assignments'] = false;
    const useCase = new OfficesUseCase();
    const mockAttorneys = MockData.buildArray(MockData.getCamsUserReference, 2);
    const repoSpy = vi
      .spyOn(MockMongoRepository.prototype, 'getOfficeAttorneys')
      .mockResolvedValue(mockAttorneys);
    const permissionsSpy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles');

    const { officeCode } = MANHATTAN_OFFICE;
    const officeAttorneys = await useCase.getOfficeAttorneys(applicationContext, officeCode);
    expect(officeAttorneys).toEqual(mockAttorneys);
    expect(repoSpy).toHaveBeenCalledWith(officeCode);
    expect(permissionsSpy).not.toHaveBeenCalled();
  });

  test('should return the Trial Attorneys holding a permission for the office when cams-role-assignments is on', async () => {
    applicationContext.featureFlags['cams-role-assignments'] = true;
    const useCase = new OfficesUseCase();
    const holders = MockData.buildArray(MockData.getCamsUserReference, 2);
    const holdersSpy = vi.spyOn(StaffAccess, 'readHoldersOfRole').mockResolvedValue(holders);

    const officeAttorneys = await useCase.getOfficeAttorneys(
      applicationContext,
      MANHATTAN_OFFICE.officeCode,
    );

    expect(officeAttorneys).toEqual(holders);
    expect(holdersSpy).toHaveBeenCalledWith(
      applicationContext,
      CamsRole.TrialAttorney,
      MANHATTAN_OFFICE.officeCode,
    );
  });

  test('should return assigned attorneys for office', async () => {
    const useCase = new OfficesUseCase();
    const attorneys = MockData.buildArray(MockData.getCamsUserReference, 5);
    const repoSpy = vi
      .spyOn(MockMongoRepository.prototype, 'getDistinctAssigneesByOffice')
      .mockResolvedValue(attorneys);

    const { officeCode } = MANHATTAN_OFFICE;

    const actual = await useCase.getOfficeAssignees(applicationContext, officeCode);
    expect(actual).toEqual(attorneys);
    expect(repoSpy).toHaveBeenCalledWith(officeCode);
  });

  test('should persist offices and continue trying after error', async () => {
    const seattleGroup: CamsUserGroup = { id: 'three', name: 'USTP CAMS Region 18 Office Seattle' };
    const seattleOfficeCode = SEATTLE_OFFICE.officeCode;
    const trialAttorneyGroup: CamsUserGroup = { id: 'four', name: 'USTP CAMS Trial Attorney' };
    const dataVerifierGroup: CamsUserGroup = { id: 'five', name: 'USTP CAMS Data Verifier' };
    const users: Staff[] = MockData.buildArray(MockData.getAttorneyUser, 4);
    const seattleUsers = [users[0], users[1], users[3]];
    const attorneyUsers = [users[1], users[2], users[3]];
    const dataVerifierUsers = [users[3]];
    users[3].roles.push(CamsRole.DataVerifier);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroups').mockResolvedValue([
      { id: 'one', name: 'group-a' },
      { id: 'two', name: 'group-b' },
      seattleGroup,
      trialAttorneyGroup,
      dataVerifierGroup,
    ]);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupUsers').mockImplementation(
      async (_context: ApplicationContext, group: CamsUserGroup) => {
        if (group.name === 'USTP CAMS Region 18 Office Seattle') {
          return Promise.resolve(seattleUsers);
        } else if (group.name === 'USTP CAMS Trial Attorney') {
          return Promise.resolve(attorneyUsers);
        } else if (group.name === 'USTP CAMS Data Verifier') {
          return Promise.resolve(dataVerifierUsers);
        } else if (group.name === 'group-a' || group.name === 'group-b') {
          // Return empty array for non-CAMS groups (for user-groups collection sync)
          return Promise.resolve([]);
        }
      },
    );

    const putSpy = vi
      .spyOn(MockMongoRepository.prototype, 'putOfficeStaff')
      .mockResolvedValueOnce({ id: users[1].id, modifiedCount: 1, upsertedCount: 0 })
      .mockRejectedValueOnce(new Error('some unknown error'))
      .mockResolvedValue({ id: users[3].id, modifiedCount: 0, upsertedCount: 1 });
    vi.spyOn(MockMongoRepository.prototype, 'upsertUserGroupsBatch').mockResolvedValue();
    const stateRepoSpy = vi.spyOn(MockMongoRepository.prototype, 'upsert').mockResolvedValue('');
    const logSpy = vi.spyOn(applicationContext.logger, 'info').mockImplementation(() => {});

    const useCase = new OfficesUseCase();
    const result = await useCase.syncOfficeStaff(applicationContext);
    expect(result).toEqual({ success: 2, fail: 1 });
    expect(putSpy).toHaveBeenCalledTimes(seattleUsers.length);
    seattleUsers.forEach((_, idx) => {
      expect(putSpy).toHaveBeenCalledWith(seattleOfficeCode, seattleUsers[idx]);
    });
    expect(stateRepoSpy).toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(expect.anything(), `Synced 2 users to the Seattle office.`);
    expect(logSpy).toHaveBeenCalledWith(
      expect.anything(),
      `Failed to sync 1 users to the Seattle office.`,
    );
  });

  test('should sync without failures and give no role for the retired Privileged Identity AD group', async () => {
    const pimGroup: CamsUserGroup = { id: 'pim', name: 'USTP CAMS Privileged Identity Management' };
    const officeGroup: CamsUserGroup = { id: 'sea', name: 'USTP CAMS Region 18 Office Seattle' };
    const inBoth = { id: 'harper', name: 'Harper' };
    const pimOnly = { id: 'indigo', name: 'Indigo' };
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroups').mockResolvedValue([
      pimGroup,
      officeGroup,
    ]);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupUsers').mockImplementation(
      async (_context, group) =>
        group.name === pimGroup.name ? [{ ...inBoth }, { ...pimOnly }] : [{ ...inBoth }],
    );
    const getUserSpy = vi.spyOn(MockUserGroupGateway.prototype, 'getUserById');
    const putSpy = vi.spyOn(MockMongoRepository.prototype, 'putOfficeStaff').mockResolvedValue({});
    vi.spyOn(MockMongoRepository.prototype, 'upsertUserGroupsBatch').mockResolvedValue();
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockResolvedValue('');

    const result = await new OfficesUseCase().syncOfficeStaff(applicationContext);

    expect(result).toEqual({ success: 1, fail: 0 });
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(putSpy).toHaveBeenCalledWith(SEATTLE_OFFICE.officeCode, { ...inBoth, roles: [] });
    expect(getUserSpy).not.toHaveBeenCalled();
  });

  test('should log only success when all users are synced successfully', async () => {
    const officeGroup: CamsUserGroup = { id: 'three', name: 'USTP CAMS Region 18 Office Seattle' };
    const users: Staff[] = MockData.buildArray(MockData.getAttorneyUser, 3);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroups').mockResolvedValue([officeGroup]);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupUsers').mockResolvedValue(users);
    const putSpy = vi.spyOn(MockMongoRepository.prototype, 'putOfficeStaff').mockResolvedValue({});
    vi.spyOn(MockMongoRepository.prototype, 'upsertUserGroupsBatch').mockResolvedValue();
    const logSpy = vi.spyOn(applicationContext.logger, 'info').mockImplementation(() => {});
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockResolvedValue('');
    const useCase = new OfficesUseCase();
    const result = await useCase.syncOfficeStaff(applicationContext);
    expect(result).toEqual({ success: 3, fail: 0 });
    expect(putSpy).toHaveBeenCalledTimes(users.length);
    expect(logSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('Synced 3 users'),
    );
    expect(logSpy).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('Failed to sync'),
    );
  });

  test('should log only failure when all users fail to sync', async () => {
    const officeGroup: CamsUserGroup = { id: 'three', name: 'USTP CAMS Region 18 Office Seattle' };
    const users: Staff[] = MockData.buildArray(MockData.getAttorneyUser, 2);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroups').mockResolvedValue([officeGroup]);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupUsers').mockResolvedValue(users);
    const putSpy = vi
      .spyOn(MockMongoRepository.prototype, 'putOfficeStaff')
      .mockRejectedValue(new Error('fail'));
    vi.spyOn(MockMongoRepository.prototype, 'upsertUserGroupsBatch').mockResolvedValue();
    const logSpy = vi.spyOn(applicationContext.logger, 'info').mockImplementation(() => {});
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockResolvedValue('');
    const useCase = new OfficesUseCase();
    const result = await useCase.syncOfficeStaff(applicationContext);
    expect(result).toEqual({ success: 0, fail: 2 });
    expect(putSpy).toHaveBeenCalledTimes(users.length);
    expect(logSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('Failed to sync 2 users'),
    );
    expect(logSpy).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringMatching(/Synced \d+ users/),
    );
  });
});

describe('offices utility functions', () => {
  // Use a real mapped division code from USTP_OFFICE_NAME_MAP
  const mappedDivisionCode = '001'; // Portland (from real map)
  const mappedOfficeName = 'Portland';
  const unmappedDivisionCode = 'ZZZ';

  test('buildOfficeCode returns expected AD group name for mapped and unmapped codes', () => {
    expect(buildOfficeCode('2', mappedDivisionCode)).toBe(
      `USTP_CAMS_Region_2_Office_${mappedOfficeName}`,
    );
    expect(buildOfficeCode('2', unmappedDivisionCode)).toBe(
      'USTP_CAMS_Region_2_Office_UNKNOWN_ZZZ',
    );
  });

  test('getOfficeName returns mapped name if present', () => {
    expect(getOfficeName(mappedDivisionCode)).toBe(mappedOfficeName);
  });

  test('getOfficeName returns UNKNOWN_ if not mapped', () => {
    expect(getOfficeName(unmappedDivisionCode)).toBe('UNKNOWN_ZZZ');
  });

  test('buildOfficeCode indirectly tests cleanOfficeName (spaces and special chars)', () => {
    // This division code will be unmapped, so office name will be UNKNOWN_... and cleanOfficeName will run
    expect(buildOfficeCode('2', 'A B C!@#')).toBe('USTP_CAMS_Region_2_Office_UNKNOWN_A_B_C');
  });
});

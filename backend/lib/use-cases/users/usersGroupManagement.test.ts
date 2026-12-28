import UsersGroupManagement from './usersGroupManagement';
import { CamsRole } from '@common/cams/roles';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';

describe('getRolesFromGroupNames', () => {
  test('maps matching groups to roles, in group order, duplicates and all', () => {
    const roles = UsersGroupManagement.getRolesFromGroupNames([
      'USTP CAMS Trial Attorney',
      'USTP CAMS Trial Attorney',
      'USTP CAMS Auditor',
    ]);

    expect(roles).toEqual([CamsRole.TrialAttorney, CamsRole.TrialAttorney, CamsRole.Auditor]);
  });

  test('ignores groups with no role mapping', () => {
    const roles = UsersGroupManagement.getRolesFromGroupNames(['not-a-role-group']);

    expect(roles).toEqual([]);
  });
});

describe('getOfficesFromGroupNames', () => {
  let context: ApplicationContext;
  const manhattanOffice = MOCKED_USTP_OFFICES_ARRAY.find(
    (office) => office.idpGroupName === 'USTP CAMS Region 2 Office Manhattan',
  );
  const wilmingtonOffice = MOCKED_USTP_OFFICES_ARRAY.find(
    (office) => office.idpGroupName === 'USTP CAMS Region 3 Office Wilmington',
  );

  beforeEach(async () => {
    context = await createMockApplicationContext();
  });

  test('matches offices by idpGroupName, in office-list order, ignoring groups that match no office', async () => {
    const offices = await UsersGroupManagement.getOfficesFromGroupNames(context, [
      manhattanOffice.idpGroupName,
      wilmingtonOffice.idpGroupName,
      'not-an-office-group',
    ]);

    // The function filters the office list rather than mapping the input groups, so the result
    // follows the office list's order (Wilmington before Manhattan), not the groups' order.
    expect(offices.map((office) => office.officeCode)).toEqual([
      wilmingtonOffice.officeCode,
      manhattanOffice.officeCode,
    ]);
  });

  test('matches an office once even when its group is repeated in the input', async () => {
    const offices = await UsersGroupManagement.getOfficesFromGroupNames(context, [
      manhattanOffice.idpGroupName,
      manhattanOffice.idpGroupName,
    ]);

    expect(offices.map((office) => office.officeCode)).toEqual([manhattanOffice.officeCode]);
  });

  test('returns no offices when no group matches', async () => {
    const offices = await UsersGroupManagement.getOfficesFromGroupNames(context, [
      'not-an-office-group',
    ]);

    expect(offices).toEqual([]);
  });
});

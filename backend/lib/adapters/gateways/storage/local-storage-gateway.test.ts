import LocalStorageGateway, { ROLE_MAPPING_PATH } from './local-storage-gateway';
import { CamsRole, CamsRoles } from '@common/cams/roles';

describe('map get', () => {
  test('should return null for invalid path', () => {
    expect(LocalStorageGateway.get('INVALID_PATH')).toBeNull();
  });

  test('should include case assignment manager role', () => {
    const roleMap = LocalStorageGateway.get(ROLE_MAPPING_PATH);
    expect(roleMap).toContain(CamsRole.CaseAssignmentManager);
  });

  test('should include trial attorney role', () => {
    const roleMap = LocalStorageGateway.get(ROLE_MAPPING_PATH);
    expect(roleMap).toContain(CamsRole.TrialAttorney);
  });

  test('should include data verification role', () => {
    const roleMap = LocalStorageGateway.get(ROLE_MAPPING_PATH);
    expect(roleMap).toContain(CamsRole.DataVerifier);
  });

  test('should give no role to the retired Privileged Identity AD group', () => {
    const roleMapping = LocalStorageGateway.getRoleMapping();

    expect(roleMapping.has('USTP CAMS Privileged Identity Management')).toBe(false);
    expect([...roleMapping.values()].every((role) => CamsRoles.includes(role))).toBe(true);
  });

  test('should return the name of the Okta group that lists every CAMS user', () => {
    expect(LocalStorageGateway.getCamsUsersGroupName()).toEqual('USTP Cams Users');
  });
});

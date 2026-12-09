import { UserGroupsRepository } from '../gateways.types';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { Staff } from '@common/cams/users';
import { OversightRoles, OversightRoleType } from '@common/cams/roles';
import {
  elevationHoldings,
  holdersByRole,
  readActiveElevations,
} from '../user-access/staff-access';

const MODULE_NAME = 'STAFF-USE-CASE';

export default class StaffUseCase {
  userGroupsRepository: UserGroupsRepository;

  constructor(context: ApplicationContext) {
    this.userGroupsRepository = factory.getUserGroupsRepository(context);
  }

  private buildOversightGroupMapping(applicationContext: ApplicationContext): {
    roleToEmptyStaff: Record<OversightRoleType, Staff[]>;
    groupNameToRole: Map<string, OversightRoleType>;
  } {
    const storage = factory.getStorageGateway(applicationContext);
    const roleMapping = storage.getRoleMapping();

    // Pre-initialize result with all oversight roles mapped to empty arrays
    const roleToEmptyStaff: Record<OversightRoleType, Staff[]> = {} as Record<
      OversightRoleType,
      Staff[]
    >;
    for (const role of OversightRoles) {
      roleToEmptyStaff[role] = [];
    }

    // Build reverse map: groupName → role (for oversight roles only)
    const groupNameToRole = new Map<string, OversightRoleType>();
    for (const [groupName, role] of roleMapping.entries()) {
      if (OversightRoles.includes(role as OversightRoleType)) {
        groupNameToRole.set(groupName, role as OversightRoleType);
      }
    }

    return { roleToEmptyStaff, groupNameToRole };
  }

  /**
   * Privileged Identity testers' elevated roles x offices. The office list is loaded only when
   * elevations are read, so the list without Privileged Identity costs no DXTR query.
   */
  private async readElevatedOversightHoldings(applicationContext: ApplicationContext) {
    if (!applicationContext.featureFlags['privileged-identity-management']) return [];
    const [elevations, offices] = await Promise.all([
      readActiveElevations(applicationContext),
      factory.getOfficesGateway(applicationContext).getOffices(applicationContext),
    ]);
    return elevationHoldings(elevations, offices);
  }

  async getOversightStaff(
    applicationContext: ApplicationContext,
  ): Promise<Record<OversightRoleType, Staff[]>> {
    if (applicationContext.featureFlags['cams-role-assignments']) {
      const [permissions, elevations] = await Promise.all([
        factory
          .getUserRoleAssignmentRepository(applicationContext)
          .findActiveByRoles([...OversightRoles]),
        this.readElevatedOversightHoldings(applicationContext),
      ]);
      return holdersByRole(OversightRoles, permissions, elevations);
    }
    const { roleToEmptyStaff: result, groupNameToRole } =
      this.buildOversightGroupMapping(applicationContext);

    if (groupNameToRole.size === 0) {
      applicationContext.logger.info(
        MODULE_NAME,
        'No oversight role groups configured in storage, returning empty result',
      );
      return result;
    }

    // Query for oversight role groups
    const groupNames = Array.from(groupNameToRole.keys());
    const groups = await this.userGroupsRepository.getUserGroupsByNames(
      applicationContext,
      groupNames,
    );

    applicationContext.logger.info(MODULE_NAME, `Retrieved ${groups.length} oversight role groups`);

    // Populate result with users for each role
    for (const group of groups) {
      const role = groupNameToRole.get(group.groupName);
      if (!role) continue;

      result[role] = (group.users || []).map((user) => ({
        ...user,
        roles: [role],
      }));
    }

    return result;
  }
}

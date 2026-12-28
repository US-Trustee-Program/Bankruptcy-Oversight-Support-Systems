import factory from '../../factory';
import { ApplicationContext } from '../../adapters/types/basic';
import { CamsRoleType } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import LocalStorageGateway from '../../adapters/gateways/storage/local-storage-gateway';

const MODULE_NAME = 'USERS-GROUP-MANAGEMENT';

function getRolesFromGroupNames(idpGroups: string[]): CamsRoleType[] {
  const rolesMap = LocalStorageGateway.getRoleMapping();
  return idpGroups.filter((group) => rolesMap.has(group)).map((group) => rolesMap.get(group));
}

/** The offices whose IdP group is among `idpGroups`. The one rule for matching groups to offices. */
function officesInGroups(offices: UstpOfficeDetails[], idpGroups: string[]): UstpOfficeDetails[] {
  return offices.filter((office) => idpGroups.includes(office.idpGroupName));
}

async function getOfficesFromGroupNames(
  context: ApplicationContext,
  idpGroups: string[],
): Promise<UstpOfficeDetails[]> {
  const officesGateway = factory.getOfficesGateway(context);
  const ustpOffices = await officesGateway.getOffices(context);

  const matchedOffices = officesInGroups(ustpOffices, idpGroups);

  context.logger.debug(
    MODULE_NAME,
    `Matched ${matchedOffices.length} offices from ${idpGroups.length} AD groups (${ustpOffices.length} offices available).`,
    {
      groupCount: idpGroups.length,
      matchedCount: matchedOffices.length,
      availableOffices: ustpOffices.length,
    },
  );

  return matchedOffices;
}

const UsersGroupManagement = {
  getRolesFromGroupNames,
  getOfficesFromGroupNames,
  officesInGroups,
};

export default UsersGroupManagement;

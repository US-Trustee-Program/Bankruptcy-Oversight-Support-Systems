import { CamsUser, PrivilegedIdentityUser } from '@common/cams/users';
import factory from '../../factory';
import { ApplicationContext } from '../../adapters/types/basic';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import { isCamsFormatElevation } from '@common/cams/privileged-identity';
import LocalStorageGateway from '../../adapters/gateways/storage/local-storage-gateway';

type PrivilegedIdentityHelperOptions = {
  idpUser?: CamsUser;
  pimUser?: PrivilegedIdentityUser;
};

const MODULE_NAME = 'USERS-GROUP-MANAGEMENT';

async function getPrivilegedIdentityUser(
  context: ApplicationContext,
  userId: string,
  options?: PrivilegedIdentityHelperOptions,
): Promise<CamsUser> {
  const idpUser: Partial<CamsUser> = options?.idpUser ?? {};
  let pimUser: Partial<PrivilegedIdentityUser> = options?.pimUser ?? {};
  const combined: CamsUser = {
    id: userId,
    name: idpUser.name ?? '',
    email: idpUser.email,
    roles: idpUser.roles ?? [],
    offices: idpUser.offices ?? [],
  };

  if (!options?.idpUser) {
    const userGroupGateway = await factory.getUserGroupGateway(context);
    const user = await userGroupGateway.getUserById(context, userId);
    if (!user.roles.includes(CamsRole.PrivilegedIdentityUser)) return user;

    combined.name = user.name;
    combined.roles = user.roles;
    combined.offices = user.offices;
  }

  if (!context.featureFlags['privileged-identity-management']) return combined;
  const camsPermissions = context.featureFlags['cams-role-assignments'];
  // With CAMS permissions the session's roles come from them, so this asks whether the user holds
  // an active Privileged Identity User permission.
  if (camsPermissions && !combined.roles.includes(CamsRole.PrivilegedIdentityUser)) {
    return combined;
  }

  try {
    if (!options?.pimUser) {
      const usersRepository = factory.getUsersRepository(context);
      pimUser = await usersRepository.getPrivilegedIdentityUser(combined.id);
    }
    const claims = pimUser.claims;
    if (new Date() < new Date(pimUser.expires)) {
      let elevated: { roles: CamsRoleType[]; offices: UstpOfficeDetails[] } | undefined;
      if (!camsPermissions) {
        elevated = {
          roles: getRolesFromGroupNames(claims.groups),
          offices: await getOfficesFromGroupNames(context, claims.groups),
        };
      } else if (isCamsFormatElevation(claims)) {
        // With CAMS permissions, an elevation stored as AD group names is ignored but kept (CAMS-943).
        elevated = await elevatedCamsAccess(context, claims);
      }
      if (elevated) {
        // Merge by officeCode: the session and the elevation can hold different copies of an office.
        const officesByCode = new Map<string, UstpOfficeDetails>();
        for (const office of [...combined.offices, ...elevated.offices]) {
          if (!officesByCode.has(office.officeCode)) officesByCode.set(office.officeCode, office);
        }
        combined.roles = Array.from(new Set<CamsRoleType>([...combined.roles, ...elevated.roles]));
        combined.offices = Array.from(officesByCode.values());
      }
    }
  } catch (error) {
    // Whether there is no document or we encountered an error, we just return the IDP user.
    context.logger.error(
      MODULE_NAME,
      `Failed to elevate permissions for user ${combined.name} (${combined.id}).`,
      error.message,
    );
  }

  return combined;
}

/** The roles and offices of an elevation saved with CAMS roles and office codes. */
async function elevatedCamsAccess(
  context: ApplicationContext,
  { roles, officeCodes }: { roles: CamsRoleType[]; officeCodes: string[] },
): Promise<{ roles: CamsRoleType[]; offices: UstpOfficeDetails[] }> {
  const offices = await factory.getOfficesGateway(context).getOffices(context);
  return { roles, offices: offices.filter((office) => officeCodes.includes(office.officeCode)) };
}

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
  getPrivilegedIdentityUser,
  getRolesFromGroupNames,
  getOfficesFromGroupNames,
  officesInGroups,
};

export default UsersGroupManagement;

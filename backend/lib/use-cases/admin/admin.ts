import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { getCamsError } from '../../common-errors/error-utilities';
import { PrivilegedIdentityUser, CamsUserGroup, CamsUserReference } from '@common/cams/users';
import { getCamsUserReference } from '@common/cams/session';
import { BadRequestError } from '../../common-errors/bad-request';
import LocalStorageGateway from '../../adapters/gateways/storage/local-storage-gateway';
import { UnknownError } from '../../common-errors/unknown-error';
import UsersGroupManagement from '../users/usersGroupManagement';
import { CamsRole } from '@common/cams/roles';
import {
  ELEVATABLE_ROLES,
  ElevatePrivilegedUserAction,
  RoleAndOfficeGroupNames,
} from '@common/cams/privileged-identity';

const MODULE_NAME = 'ADMIN-USE-CASE';

/**
 * Accepted expiration input: a date (YYYY-MM-DD, what the admin screen sends) or a UTC date-time
 * ending in Z with optional seconds and milliseconds. Input must also be a real calendar date
 * (isComparableExpiry rejects 2026-02-31). Accepted input is stored as Date.toISOString() output,
 * a fixed-length UTC string, so comparing stored text with an ISO timestamp (CAMS-980 staff lists)
 * orders the same way as time. Offsets such as +05:00 are rejected because they would not sort as
 * time.
 */
const COMPARABLE_EXPIRY = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z)?$/;

function isComparableExpiry(expires: string | undefined): boolean {
  if (!expires || !COMPARABLE_EXPIRY.test(expires) || Number.isNaN(Date.parse(expires))) {
    return false;
  }
  return new Date(expires).toISOString().slice(0, 10) === expires.slice(0, 10);
}

/**
 * The users a Super User may elevate, with cams-role-assignments on: each active holder of the
 * Privileged Identity User permission, in any scope, once, ordered by name.
 */
async function privilegedIdentityPermissionHolders(
  context: ApplicationContext,
): Promise<CamsUserReference[]> {
  const holdings = await factory
    .getUserRoleAssignmentRepository(context)
    .findActiveByRoles([CamsRole.PrivilegedIdentityUser]);
  const byId = new Map(holdings.map(({ userId, userName }) => [userId, userName]));
  return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * An elevation's claims while cams-role-assignments is on: at least one CAMS role (ELEVATABLE_ROLES)
 * and the codes of at least one existing office. Sign-in adds the roles even with no offices, which
 * for an office-agnostic role such as Trustee Admin is a real grant, so both are required.
 * groups stays empty, so code reading AD group names finds none.
 */
async function camsElevationClaims(
  context: ApplicationContext,
  { roles, officeCodes }: ElevatePrivilegedUserAction,
): Promise<PrivilegedIdentityUser['claims']> {
  const offices = await factory.getOfficesGateway(context).getOffices(context);
  const valid =
    Array.isArray(roles) &&
    Array.isArray(officeCodes) &&
    roles.length > 0 &&
    officeCodes.length > 0 &&
    roles.every((role) => ELEVATABLE_ROLES.includes(role)) &&
    officeCodes.every((code) => offices.some((office) => office.officeCode === code));
  if (!valid) {
    throw new BadRequestError(MODULE_NAME, {
      message:
        'An elevation needs at least one CAMS role other than Super User and Privileged Identity User, and at least one existing office.',
    });
  }
  return { groups: [], roles, officeCodes };
}

export class AdminUseCase {
  private roleAndOfficeGroupNames: RoleAndOfficeGroupNames;

  public async getRoleAndOfficeGroupNames(
    context: ApplicationContext,
  ): Promise<RoleAndOfficeGroupNames> {
    try {
      if (!this.roleAndOfficeGroupNames) {
        const officeGateway = factory.getOfficesGateway(context);

        const offices = await officeGateway.getOffices(context);
        const officeGroups = offices.map((office) => office.idpGroupName);
        const roleGroups = Array.from(LocalStorageGateway.getRoleMapping().keys());

        this.roleAndOfficeGroupNames = {
          roles: roleGroups,
          offices: officeGroups,
        };
      }

      return this.roleAndOfficeGroupNames;
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    }
  }

  public async getPrivilegedIdentityUsers(
    context: ApplicationContext,
  ): Promise<CamsUserReference[]> {
    try {
      if (context.featureFlags['cams-role-assignments']) {
        return await privilegedIdentityPermissionHolders(context);
      }
      const groupName = LocalStorageGateway.getPrivilegedIdentityUserRoleGroupName();
      const groupsGateway = await factory.getUserGroupGateway(context);
      const group = await groupsGateway.getUserGroupWithUsers(context, groupName);
      return group.users!.map((user) => getCamsUserReference(user));
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME, 'Unable to get privileged identity users.');
    }
  }

  public async getPrivilegedIdentityUser(
    context: ApplicationContext,
    userId: string,
  ): Promise<PrivilegedIdentityUser> {
    try {
      const gateway = factory.getUsersRepository(context);
      return await gateway.getPrivilegedIdentityUser(userId);
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    }
  }

  public async deletePrivilegedIdentityUser(
    context: ApplicationContext,
    userId: string,
  ): Promise<void> {
    try {
      const gateway = factory.getUsersRepository(context);
      await gateway.deletePrivilegedIdentityUser(userId);
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    }
  }

  /** With cams-role-assignments off: membership of the Privileged Identity Management AD group. */
  private async findInPrivilegedIdentityGroup(
    context: ApplicationContext,
    userId: string,
    notPrivilegedIdentityUserError: BadRequestError,
  ): Promise<CamsUserReference> {
    const groupName = LocalStorageGateway.getPrivilegedIdentityUserRoleGroupName();
    const groupsGateway = await factory.getUserGroupGateway(context);
    const privilegedIdentityUserGroup: CamsUserGroup = await groupsGateway.getUserGroupWithUsers(
      context,
      groupName,
    );

    if (!privilegedIdentityUserGroup.users || !privilegedIdentityUserGroup.users.length) {
      notPrivilegedIdentityUserError.camsStack.push({
        module: MODULE_NAME,
        message: 'Privileged Identity group does not contain any users.',
      });
      throw notPrivilegedIdentityUserError;
    }

    const user = privilegedIdentityUserGroup.users.find((user) => user.id === userId);

    if (!user) {
      notPrivilegedIdentityUserError.camsStack.push({
        module: MODULE_NAME,
        message: `User ID ${userId} is not contained in the privileged identity user group.`,
      });
      throw notPrivilegedIdentityUserError;
    }
    return user;
  }

  public async elevatePrivilegedUser(
    context: ApplicationContext,
    userId: string,
    updatedBy: CamsUserReference,
    options: ElevatePrivilegedUserAction,
  ) {
    const notPrivilegedIdentityUserError = new BadRequestError(MODULE_NAME, {
      message: 'User does not have privileged identity permission.',
    });

    if (!isComparableExpiry(options.expires) || new Date() > new Date(options.expires)) {
      throw new BadRequestError(
        'User privilege elevation must have an expiration date in the future.',
      );
    }
    const expires = new Date(options.expires).toISOString();

    try {
      const camsPermissions = context.featureFlags['cams-role-assignments'];
      const user = camsPermissions
        ? (await privilegedIdentityPermissionHolders(context)).find((u) => u.id === userId)
        : await this.findInPrivilegedIdentityGroup(context, userId, notPrivilegedIdentityUserError);

      if (!user) {
        notPrivilegedIdentityUserError.camsStack.push({
          module: MODULE_NAME,
          message: `User ID ${userId} holds no Privileged Identity User permission.`,
        });
        throw notPrivilegedIdentityUserError;
      }

      const userReference = getCamsUserReference(user);
      const privilegedIdentityUser: PrivilegedIdentityUser = {
        documentType: 'PRIVILEGED_IDENTITY_USER',
        ...userReference,
        claims: camsPermissions
          ? await camsElevationClaims(context, options)
          : { groups: options.groups },
        expires,
      };
      const usersRepo = factory.getUsersRepository(context);
      const result = await usersRepo.putPrivilegedIdentityUser(privilegedIdentityUser, updatedBy);

      if (result.upsertedCount === 0 && result.modifiedCount === 0) {
        throw new UnknownError(MODULE_NAME, { message: 'Failed to add privileged identity user.' });
      }

      // AD-era office staff serve the staff lists only while cams-role-assignments is off.
      if (camsPermissions) return;

      const officesRepo = factory.getOfficesRepository(context);
      const offices = await UsersGroupManagement.getOfficesFromGroupNames(
        context,
        privilegedIdentityUser.claims.groups,
      );
      for (const office of offices) {
        const roles = UsersGroupManagement.getRolesFromGroupNames(
          privilegedIdentityUser.claims.groups,
        );
        const staff = { ...userReference, roles };
        await officesRepo.putOrExtendOfficeStaff(office.officeCode, staff, expires);
      }
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME, 'Unable to add privileged identity user.');
    }
  }
}

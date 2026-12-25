import { CamsUserReference } from './users';
import { getCamsUserReference } from './session';
import { Identifiable } from './document';

export type Auditable = {
  updatedOn: string;
  updatedBy: CamsUserReference;
  createdOn?: string;
  createdBy?: CamsUserReference;
};

export const SYSTEM_USER_REFERENCE: CamsUserReference = { id: 'SYSTEM', name: 'SYSTEM' };
export const ACMS_SYSTEM_USER_REFERENCE: CamsUserReference = { id: 'ACMS', name: 'ACMS' };
/** The performer of the permissions the AD migration grants (CAMS-943), and of their audits. */
export const AD_MIGRATION_USER_REFERENCE: CamsUserReference = {
  id: 'AD-MIGRATION',
  name: 'Initial Migration from AD',
};
/** The performer of permission removals CAMS makes when a person leaves "USTP Cams Users" (CAMS-806), and of their audits. */
export const AD_OFFBOARDING_USER_REFERENCE: CamsUserReference = {
  id: 'SYSTEM_AD_SYNC',
  name: 'System — Left AD group',
};
/** The performer of the permission removals the Privileged Identity cleanup makes (CAMS-1002), and of their audits. */
export const PRIVILEGED_IDENTITY_CLEANUP_USER_REFERENCE: CamsUserReference = {
  id: 'SYSTEM_PRIVILEGED_IDENTITY_CLEANUP',
  name: 'System — Privileged Identity retired',
};

/**
 * Decorates and returns the record with the Auditable properties. Any necessary overriding of the properties must be
 * completed after or in lieu of calling this function.
 *
 * @template {T extends Auditable}
 * @param {T extends Auditable} record The record to be decorated.
 * @param {CamsUserReference} [camsUser=SYSTEM_USER_REFERENCE] The user to be assigned to `updatedBy`. Defaults to the
 * system user, so this parameter MUST be provided for user-initiated actions.
 * @returns {T extends Auditable}
 */
export function createAuditRecord<T extends Auditable>(
  record: Omit<T, keyof Auditable | keyof Identifiable>,
  camsUser: CamsUserReference = SYSTEM_USER_REFERENCE,
): T {
  const userReference: CamsUserReference = getCamsUserReference(camsUser);
  const timestamp = new Date().toISOString();

  return {
    ...record,
    createdOn: timestamp,
    createdBy: userReference,
    updatedOn: timestamp,
    updatedBy: userReference,
  } as T;
}

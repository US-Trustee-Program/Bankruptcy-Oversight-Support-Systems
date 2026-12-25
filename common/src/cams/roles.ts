export const CamsRole = {
  PrivilegedIdentityUser: 'PrivilegedIdentityUser',
  SuperUser: 'SuperUser',
  CaseAssignmentManager: 'CaseAssignmentManager',
  TrialAttorney: 'TrialAttorney',
  LeadTrialAttorney: 'LeadTrialAttorney',
  DataVerifier: 'DataVerifier',
  TrusteeAdmin: 'TrusteeAdmin',
  Auditor: 'Auditor',
  Paralegal: 'Paralegal',
  // TODO: Update the values for these Oversight CamsRoles after we have the USTP groups created
  OversightAttorney: 'TrialAttorney',
  OversightAuditor: 'Auditor',
  OversightParalegal: 'Paralegal',
} as const;

export type CamsRoleType = (typeof CamsRole)[keyof typeof CamsRole];

/**
 * Every role a CAMS permission (role assignment) can hold: each unique CamsRole value. The
 * Oversight* keys alias other values and drop out. For the roles that can be granted, see
 * GrantableRoles.
 */
export const CamsRoles: CamsRoleType[] = [...new Set(Object.values(CamsRole))];

/**
 * The roles a CAMS permission can grant. Privileged Identity User is being retired (CAMS-1002):
 * existing permissions and audit records still carry it, but no one can be given it.
 */
export const GrantableRoles: CamsRoleType[] = CamsRoles.filter(
  (role) => role !== CamsRole.PrivilegedIdentityUser,
);

export const CamsRoleLabels: Record<CamsRoleType, string> = {
  PrivilegedIdentityUser: 'Privileged Identity User',
  SuperUser: 'Super User',
  CaseAssignmentManager: 'Case Assignment Manager',
  TrialAttorney: 'Trial Attorney',
  LeadTrialAttorney: 'Lead Trial Attorney',
  DataVerifier: 'Data Verifier',
  TrusteeAdmin: 'Trustee Admin',
  Auditor: 'Auditor',
  Paralegal: 'Paralegal',
};

export const AssignableRole = {
  TrialAttorney: CamsRole.TrialAttorney,
  LeadTrialAttorney: CamsRole.LeadTrialAttorney,
} as const;

export type AssignableRoleType = (typeof AssignableRole)[keyof typeof AssignableRole];

export const OversightRoles = [
  CamsRole.OversightAttorney,
  CamsRole.OversightAuditor,
  CamsRole.OversightParalegal,
] as const;

export type OversightRoleType = (typeof OversightRoles)[number];

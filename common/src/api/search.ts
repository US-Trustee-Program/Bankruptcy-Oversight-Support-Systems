import { CamsUserReference } from '../cams/users';
import { PermissionScope } from '../cams/user-access';
import { PaginationParameters } from './pagination';

export const DEFAULT_SEARCH_LIMIT = 25;
export const DEFAULT_SEARCH_OFFSET = 0;

export type SearchPredicate = PaginationParameters;

export function setPaginationDefaults<P extends SearchPredicate = SearchPredicate>(predicate: P) {
  const limit = typeof predicate.limit === 'string' ? parseInt(predicate.limit) : predicate.limit;
  const offset =
    typeof predicate.offset === 'string' ? parseInt(predicate.offset) : predicate.offset;

  predicate.limit = limit ?? DEFAULT_SEARCH_LIMIT;
  predicate.offset = offset ?? DEFAULT_SEARCH_OFFSET;
  return predicate;
}

export type CasesSearchPredicate = SearchPredicate & {
  caseNumber?: string;
  debtorName?: string;
  divisionCodes?: string[];
  chapters?: string[];
  assignments?: CamsUserReference[];
  caseIds?: string[];
  excludedCaseIds?: string[];
  excludeMemberConsolidations?: boolean;
  excludeClosedCases?: boolean;
  includeOnlyClosedCases?: boolean;
  includeOnlyUnassigned?: boolean;
  dxtrId?: string;
  courtId?: string;
  filedDateFrom?: string;
  filedDateTo?: string;
};

export type TrusteeCaseStatus = 'OPEN' | 'CLOSED' | 'ALL';

export type TrusteeCasesSearchPredicate = SearchPredicate & {
  caseStatus?: TrusteeCaseStatus;
  chapters?: string[];
  filedDateFrom?: string;
  filedDateTo?: string;
  divisionCodes?: string[];
};

export type TrusteeStatusFilter = 'all' | 'active' | 'inactive';

export type TrusteesSearchPredicate = {
  status?: TrusteeStatusFilter;
};

export type OrdersSearchPredicate = {
  divisionCodes?: string[];
  consolidationId?: string;
};

export type OfficeAssigneePredicate = {
  officeCode?: string;
  caseId?: string;
  userId?: string;
};

export type OfficeUserRolesPredicate = {
  officeCode?: string;
  userId?: string;
  role?: string;
};

/**
 * userIds absent returns every record; userIds present but empty returns an empty page without
 * querying (see RoleAssignmentAuditRepository.search). scopes, as permissions store them (null for
 * "every"), keeps records whose own scope, or whose replacing permission's scope, is any of them;
 * absent or empty, it keeps every record.
 */
export type RoleAssignmentAuditSearchPredicate = Required<PaginationParameters> & {
  userIds?: string[];
  scopes?: PermissionScope[];
};

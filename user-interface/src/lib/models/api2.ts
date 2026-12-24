import { SystemConfig, SystemConfigStatus } from '@common/cams/system-config';
import { CaseAssignment, StaffAssignmentAction } from '@common/cams/assignments';
import {
  TrusteeDataDifferenceCategory,
  TrusteeDataReportRows,
  TrusteeDataReportRun,
  TrusteeDataReportStatus,
} from '@common/cams/trustee-data-report';
import {
  CaseDetail,
  CaseDocket,
  CaseNote,
  CaseNoteInput,
  CaseSummary,
  SyncedCase,
} from '@common/cams/cases';
import { CourtDivisionDetails } from '@common/cams/courts';
import { UstpOfficeDetails } from '@common/cams/offices';
import { Consolidation } from '@common/cams/events';
import {
  ConsolidationOrder,
  ConsolidationOrderActionApproval,
  ConsolidationOrderActionRejection,
  FlexibleTransferOrderAction,
  Order,
  TransferOrder,
  TransferOrderActionRejection,
} from '@common/cams/orders';
import {
  EnrichedTrusteeMatchVerification,
  TrusteeMatchVerificationListItem,
} from '@common/cams/trustee-match-verification';
import {
  TrusteeAppointmentRefreshResult,
  TrusteeAppointmentVerificationDetail,
  TrusteeAppointmentVerificationListItem,
} from '@common/cams/trustee-appointment-verification';
import { CamsSession } from '@common/cams/session';
import { CaseHistory } from '@common/cams/history';
import { AttorneyUser, CamsUserReference, PrivilegedIdentityUser, Staff } from '@common/cams/users';
import {
  CasesSearchPredicate,
  TrusteeCasesSearchPredicate,
  TrusteeStatusFilter,
} from '@common/api/search';
import { ObjectKeyVal } from '../type-declarations/basic';
import { ResponseBody } from '@common/api/response';
import LocalStorage from '../utils/local-storage';
import Api from './api';
import MockApi2 from '../testing/mock-api2';
import {
  CamsUsersPredicate,
  CamsUserWithPermissions,
  formatScopeFilters,
  PermissionChange,
  PermissionChangesPredicate,
  PermissionRemovalRequest,
  RoleAssignmentGrantRequest,
  RoleAssignmentGrantResult,
} from '@common/cams/user-access';
import LocalCache from '../utils/local-cache';
import DateTimeUtils from '../utils/datetime';
import { sanitizeText } from '../utils/sanitize-text';
import { isValidUserInput } from '@common/cams/sanitization';
import {
  ElevatePrivilegedUserAction,
  RoleAndOfficeGroupNames,
} from '@common/cams/privileged-identity';
import getAppConfiguration from '@/configuration/appConfiguration';
import {
  Trustee,
  TrusteeHistory,
  TrusteeListItem,
  TrusteeOversightAssignment,
  TrusteePatchBody,
  TrusteeSummary,
} from '@common/cams/trustees';
import {
  CaseTrusteeAppointmentHistory,
  RegionCaseAppointmentSource,
  TrusteeAppointment,
  TrusteeAppointmentInput,
  TrusteeCaseListItem,
} from '@common/cams/trustee-appointments';
import { TrusteeStaff, TrusteeStaffInput } from '@common/cams/trustee-staff';
import {
  NotificationRoutingRecord,
  NotificationRoutingUpdateInput,
} from '@common/cams/notifications';
import { TrusteeNote, TrusteeNoteInput } from '@common/cams/trustee-notes';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import { OversightRoleType } from '@common/cams/roles';
import { BankAuditHistory, BankProfile } from '@common/cams/banks';
import {
  BankruptcySoftwareAuditHistory,
  BankruptcySoftwareProfile,
} from '@common/cams/bankruptcy-software';
import {
  normalizeTrusteeUpcomingKeyDates,
  TrusteeUpcomingKeyDates,
  TrusteeUpcomingKeyDatesInput,
} from '@common/cams/trustee-upcoming-key-dates';

export const API_CACHE_NAMESPACE = 'api:';

interface ApiClient {
  headers: Record<string, string>;
  host: string;
  createPath(path: string, params: ObjectKeyVal): string;

  post(path: string, body: object, options?: ObjectKeyVal): Promise<ResponseBody | void>;
  get(path: string, options?: ObjectKeyVal): Promise<ResponseBody>;
  delete(path: string, options?: ObjectKeyVal): Promise<ResponseBody | void>;
  patch(path: string, body: object, options?: ObjectKeyVal): Promise<ResponseBody | void>;
  put(path: string, body: object, options?: ObjectKeyVal): Promise<ResponseBody | void>;
  getQueryStringsToPassThrough(search: string, options: ObjectKeyVal): ObjectKeyVal;
}

interface GenericApiClient {
  get<T = object>(path: string, options?: ObjectKeyVal): Promise<ResponseBody<T>>;
  delete<T = object>(path: string, options?: ObjectKeyVal): Promise<ResponseBody<T>>;

  /**
   * ONLY USE WITH OUR OWN API!!!!
   * This function makes assumptions about the responses to PATCH requests that do not handle
   * all possibilities according to the HTTP specifications.
   *
   * @template {T extends object = object} T
   * @template {U extends object = object} U
   * @param {string} path The path after '/api'.
   * @param {U} body The payload for the request.
   * @param {ObjectKeyVal} [options] Query params in the form of key/value pairs.
   * @returns {Promise<ResponseBody | void>}
   */
  patch<T extends object = object, U extends object = object>(
    path: string,
    body: U,
    options?: ObjectKeyVal,
  ): Promise<ResponseBody<T> | void>;

  /**
   * ONLY USE WITH OUR OWN API!!!!
   * This function makes assumptions about the responses to POST requests that do not handle
   * all possibilities according to the HTTP specifications.
   *
   * @template {T extends object = object} T
   * @template {U extends object = object} U
   * @param {string} path The path after '/api'.
   * @param {U} body The payload for the request.
   * @param {ObjectKeyVal} [options] Query params in the form of key/value pairs.
   * @returns {Promise<ResponseBody | void>}
   */
  post<T extends object = object, U extends object = object>(
    path: string,
    body: U,
    options?: ObjectKeyVal,
  ): Promise<ResponseBody<T> | void>;

  put<T extends object = object, U extends object = object>(
    path: string,
    body: U,
    options?: ObjectKeyVal,
  ): Promise<ResponseBody<T>>;
}

export function extractPathFromUri(uriOrPath: string, api: ApiClient) {
  if (api.host.length > 0 && uriOrPath.startsWith(api.host)) {
    uriOrPath = uriOrPath.replace(api.host, '');
  }

  const paramsIndex = uriOrPath.search(/\?.*=/);
  const queryParams: ObjectKeyVal = {};
  let uriOrPathSubstring: string = '' + uriOrPath;
  if (paramsIndex >= 0) {
    uriOrPathSubstring = uriOrPath.substring(0, paramsIndex);
    const queryParamString = uriOrPath.substring(paramsIndex + 1).split('&');
    queryParamString.forEach((param) => {
      const splitParams = param.split('=');
      queryParams[splitParams[0]] = splitParams[1];
    });
  }

  return { uriOrPathSubstring, queryParams };
}

export function addAuthHeaderToApi(): ApiClient {
  const api = Api;
  const session = LocalStorage.getSession();
  if (session?.accessToken) {
    api.headers['Authorization'] = `Bearer ${session.accessToken}`;
  }
  return api;
}

// TODO: This should absorb `user-interface/src/lib/models/api.ts`
export function useGenericApi(): GenericApiClient {
  const api = addAuthHeaderToApi();

  function justThePath(uriOrPath: string): {
    uriOrPathSubstring: string;
    queryParams: ObjectKeyVal;
  } {
    return extractPathFromUri(uriOrPath, api);
  }

  return {
    async get<T = object>(path: string, options?: ObjectKeyVal): Promise<ResponseBody<T>> {
      const { uriOrPathSubstring, queryParams } = justThePath(path);
      options = { ...options, ...queryParams };
      const body = await api.get(uriOrPathSubstring, options);
      return body as ResponseBody<T>;
    },

    async delete<T = object>(path: string, options?: ObjectKeyVal): Promise<ResponseBody<T>> {
      const { uriOrPathSubstring, queryParams } = justThePath(path);
      options = { ...options, ...queryParams };
      const body = await api.delete(uriOrPathSubstring, options);
      return body as ResponseBody<T>;
    },

    async patch<T extends object = object, U extends object = object>(
      path: string,
      body: U,
      options?: ObjectKeyVal,
    ): Promise<ResponseBody<T> | void> {
      const { uriOrPathSubstring, queryParams } = justThePath(path);
      options = { ...options, ...queryParams };
      const responseBody = await api.patch(uriOrPathSubstring, body, options);
      if (!responseBody) {
        return;
      }
      return responseBody as ResponseBody<T>;
    },

    async post<T extends object = object, U extends object = object>(
      path: string,
      body: U,
      options?: ObjectKeyVal,
    ): Promise<ResponseBody<T> | void> {
      const { uriOrPathSubstring, queryParams } = justThePath(path);
      options = { ...options, ...queryParams };
      const responseBody = await api.post(uriOrPathSubstring, body, options);
      if (!responseBody) {
        return;
      }
      return responseBody as ResponseBody<T>;
    },

    async put<T extends object = object, U extends object = object>(
      path: string,
      body: U,
      options?: ObjectKeyVal,
    ): Promise<ResponseBody<T>> {
      const { uriOrPathSubstring, queryParams } = justThePath(path);
      options = { ...options, ...queryParams };
      const responseBody = await api.put(uriOrPathSubstring, body, options);
      return responseBody as ResponseBody<T>;
    },
  };
}

const api = useGenericApi;

type CacheOptions = {
  key: string;
  ttl?: number;
};

function withCache(cacheOptions: CacheOptions): Pick<GenericApiClient, 'get'> {
  const key = API_CACHE_NAMESPACE + cacheOptions.key;

  return {
    get: async function <T = object>(
      path: string,
      options: ObjectKeyVal,
    ): Promise<ResponseBody<T>> {
      if (LocalCache.isCacheEnabled()) {
        const cached = LocalCache.get<ResponseBody<T>>(key);
        if (cached) {
          return cached.value;
        } else {
          const response = await api().get<T>(path, options);
          LocalCache.set<ResponseBody<T>>(key, response, cacheOptions.ttl);
          return response;
        }
      } else {
        return api().get<T>(path, options);
      }
    },
  };
}

async function getOversightStaff(): Promise<ResponseBody<Record<OversightRoleType, Staff[]>>> {
  return api().get<Record<OversightRoleType, Staff[]>>('/staff');
}

async function postTrustee(trustee: TrusteePatchBody) {
  return api().post<Trustee, TrusteePatchBody>('/trustees', trustee);
}

async function patchTrustee(id: string, trustee: TrusteePatchBody) {
  return api().patch<Trustee, TrusteePatchBody>(`/trustees/${id}`, trustee);
}

async function getTrustees(status?: TrusteeStatusFilter) {
  const params = status && status !== 'all' ? `?status=${status}` : '';
  return api().get<TrusteeListItem[]>(`/trustees${params}`);
}

async function getTrustee(id: string) {
  return api().get<Trustee>(`/trustees/${id}`);
}

async function getTrusteeHistory(id: string) {
  return api().get<TrusteeHistory[]>(`/trustees/${id}/history`);
}

async function getTrusteeAppointments(trusteeId: string) {
  return api().get<TrusteeAppointment[]>(`/trustees/${trusteeId}/appointments`);
}

async function postTrusteeAppointment(trusteeId: string, appointment: TrusteeAppointmentInput) {
  return api().post(`/trustees/${trusteeId}/appointments`, appointment);
}

async function putTrusteeAppointment(
  trusteeId: string,
  appointmentId: string,
  appointment: TrusteeAppointmentInput,
) {
  return api().put(`/trustees/${trusteeId}/appointments/${appointmentId}`, appointment);
}

async function getTrusteeStaff(trusteeId: string) {
  return api().get<TrusteeStaff[]>(`/trustees/${trusteeId}/staff`);
}

async function getStaffMember(trusteeId: string, staffId: string) {
  return api().get<TrusteeStaff>(`/trustees/${trusteeId}/staff/${staffId}`);
}

async function createStaffMember(trusteeId: string, staffMember: TrusteeStaffInput) {
  return api().post(`/trustees/${trusteeId}/staff`, staffMember);
}

async function updateStaffMember(
  trusteeId: string,
  staffId: string,
  staffMember: TrusteeStaffInput,
) {
  return api().put(`/trustees/${trusteeId}/staff/${staffId}`, staffMember);
}

async function deleteStaffMember(trusteeId: string, staffId: string) {
  return api().delete(`/trustees/${trusteeId}/staff/${staffId}`);
}

async function getCaseDetail(caseId: string) {
  return api().get<CaseDetail>(`/cases/${caseId}`);
}

async function getCaseDocket(caseId: string) {
  return api().get<CaseDocket>(`/cases/${caseId}/docket`);
}

async function getCaseSummary(caseId: string) {
  return api().get<CaseSummary>(`/cases/${caseId}/summary`);
}

async function getCaseAssignments(caseId: string) {
  return api().get<CaseAssignment[]>(`/case-assignments/${caseId}`);
}

async function getCaseAssociations(caseId: string) {
  return api().get<Consolidation[]>(`/cases/${caseId}/associated`);
}

async function getCaseHistory(caseId: string) {
  return api().get<CaseHistory[]>(`/cases/${caseId}/history`);
}

async function getCaseNotes(caseId: string) {
  return api().get<CaseNote[]>(`/cases/${caseId}/notes`);
}

async function postCaseNote(note: CaseNoteInput): Promise<void> {
  if (note.content.length > 0 && note.title.length > 0 && isValidUserInput(note.content)) {
    await api().post<CaseNoteInput>(`/cases/${note.caseId}/notes`, {
      title: note.title,
      content: note.content,
    });
  }
}

async function putCaseNote(note: CaseNoteInput): Promise<string | undefined> {
  if (!note.id) {
    throw new Error('Id must be provided');
  }

  if (note.content.length > 0 && note.title.length > 0 && isValidUserInput(note.content)) {
    const response = await api().put<CaseNoteInput[]>(`/cases/${note.caseId}/notes/${note.id}`, {
      title: note.title,
      content: note.content,
      updatedBy: note.updatedBy,
    });
    return response.data[0].id;
  }
}

async function deleteCaseNote(note: Partial<CaseNote>) {
  await api().delete<Partial<CaseNote>>(`/cases/${note.caseId}/notes/${note.id}`);
}

async function getTrusteeCases(trusteeId: string, predicate?: TrusteeCasesSearchPredicate) {
  const { chapters, caseStatus, filedDateFrom, filedDateTo, divisionCodes, ...rest } =
    predicate ?? {};
  const params: ObjectKeyVal = { ...rest };
  if (chapters?.length) {
    params.chapters = chapters.join(',');
  }
  if (caseStatus && caseStatus !== 'ALL') {
    params.status = caseStatus;
  }
  if (filedDateFrom) params.filedDateFrom = filedDateFrom;
  if (filedDateTo) params.filedDateTo = filedDateTo;
  if (divisionCodes?.length) params.divisionCodes = divisionCodes.join(',');
  return api().get<TrusteeCaseListItem[]>(`/trustees/${trusteeId}/cases`, params);
}

async function getTrusteeCaseDivisions(trusteeId: string) {
  return api().get<string[]>(`/trustees/${trusteeId}/divisions`);
}

async function getTrusteeNotes(trusteeId: string) {
  return api().get<TrusteeNote[]>(`/trustees/${trusteeId}/notes`);
}

async function postTrusteeNote(note: TrusteeNoteInput): Promise<void> {
  if (note.content.length > 0 && note.title.length > 0 && isValidUserInput(note.content)) {
    await api().post<TrusteeNoteInput>(`/trustees/${note.trusteeId}/notes`, {
      title: note.title,
      content: note.content,
    });
  }
}

async function putTrusteeNote(note: TrusteeNoteInput): Promise<string | undefined> {
  if (!note.id) {
    throw new Error('Id must be provided');
  }

  if (note.content.length > 0 && note.title.length > 0 && isValidUserInput(note.content)) {
    const response = await api().put<TrusteeNote[]>(
      `/trustees/${note.trusteeId}/notes/${note.id}`,
      {
        title: note.title,
        content: note.content,
        updatedBy: note.updatedBy,
      },
    );
    return response.data[0].id;
  }
}

async function deleteTrusteeNote(note: Partial<TrusteeNote>) {
  await api().delete<Partial<TrusteeNote>>(`/trustees/${note.trusteeId}/notes/${note.id}`);
}

async function getCourts() {
  const path = `/courts`;
  return withCache({ key: path, ttl: DateTimeUtils.DAY }).get<CourtDivisionDetails[]>(path);
}

async function getMe() {
  return api().get<CamsSession>(`/me`);
}

/**
 * Not cached: with cams-role-assignments on, the list follows CAMS permissions, and a granted or
 * removed permission must show the next time the list is opened (CAMS-980).
 */
async function getOfficeAttorneys(officeCode: string) {
  const path = `/offices/${officeCode}/attorneys`;
  return api().get<AttorneyUser[]>(path);
}

async function getOfficeAssignees(officeCode: string) {
  const path = `/offices/${officeCode}/assignees`;
  return api().get<Staff[]>(path);
}

async function getOffices() {
  const path = `/offices`;
  return withCache({ key: path, ttl: DateTimeUtils.DAY }).get<UstpOfficeDetails[]>(path);
}

async function getOrders() {
  return api().get<Order[]>(`/orders`, {});
}

async function searchTrustees(name: string, courtId?: string) {
  const params: Record<string, string> = { name };
  if (courtId) params.courtId = courtId;
  return api().get<TrusteeSearchResult[]>(`/trustee-search`, params);
}

async function getTrusteeMatchVerifications(params?: { status?: string }) {
  const query: Record<string, string> = {};
  if (params?.status) query.status = params.status;
  return api().get<TrusteeMatchVerificationListItem[]>(`/trustee-match-verification`, query);
}

async function getTrusteeAppointmentVerifications(params?: { status?: string }) {
  const query: Record<string, string> = {};
  if (params?.status) query.status = params.status;
  return api().get<TrusteeAppointmentVerificationListItem[]>(
    `/trustee-appointment-verification`,
    query,
  );
}

async function getTrusteeAppointmentVerificationDetail(id: string, trusteeId: string) {
  return api().get<TrusteeAppointmentVerificationDetail>(
    `/trustee-appointment-verification/${id}`,
    {
      trusteeId,
    },
  );
}

async function refreshTrusteeAppointmentVerification(id: string, trusteeId: string) {
  return api().patch<TrusteeAppointmentRefreshResult, { action: 'refresh' }>(
    `/trustee-appointment-verification/${id}`,
    { action: 'refresh' },
    { trusteeId },
  );
}

async function getTrusteeMatchVerificationDetail(id: string, trusteeId?: string) {
  return api().get<EnrichedTrusteeMatchVerification>(
    `/trustee-match-verification/${id}`,
    trusteeId ? { trusteeId } : {},
  );
}

async function patchTrusteeVerificationOrderApproval(id: string, resolvedTrusteeId: string) {
  return api().patch(`/trustee-match-verification/${id}`, {
    action: 'approve',
    resolvedTrusteeId,
  });
}

/** Scores a trustee a verifier picked by hand (not one the pipeline already ranked) against the
 * task's source record, using the real pipeline scorer - never a frontend approximation. A
 * preview only, never persisted - the response's candidate carries real cells so
 * selectedTrusteeFromSearch (trustee-comparison.ts) can show them immediately, without writing
 * anything to the verification's stored findings. */
async function patchTrusteeMatchManualCandidate(id: string, trusteeId: string) {
  return api().patch<EnrichedTrusteeMatchVerification>(`/trustee-match-verification/${id}`, {
    action: 'score-manual-candidate',
    trusteeId,
  });
}

async function getOrderSuggestions(caseId: string) {
  return api().get<CaseSummary[]>(`/orders-suggestions/${caseId}/`, {});
}

async function patchTransferOrderApproval(data: Partial<FlexibleTransferOrderAction>) {
  await api().patch<TransferOrder, FlexibleTransferOrderAction>(`/orders/${data.id}`, data);
}

async function patchTransferOrderRejection(data: Partial<TransferOrderActionRejection>) {
  if (data.reason) {
    data.reason = sanitizeText(data.reason);
    if (isValidUserInput(data.reason)) {
      await api().patch<TransferOrder, FlexibleTransferOrderAction>(`/orders/${data.id}`, data);
    }
  }
}

async function putConsolidationOrderApproval(data: ConsolidationOrderActionApproval) {
  return api().put<ConsolidationOrder[], ConsolidationOrderActionApproval>(
    '/consolidations/approve',
    data,
  );
}

async function putConsolidationOrderRejection(data: ConsolidationOrderActionRejection) {
  data.reason = sanitizeText(data.reason ?? '');
  if (isValidUserInput(data.reason)) {
    return api().put<ConsolidationOrder[], ConsolidationOrderActionRejection>(
      '/consolidations/reject',
      data,
    );
  }
}

async function searchCases(
  predicate: CasesSearchPredicate,
  options: { includeAssignments?: boolean } = {},
) {
  return api().post<SyncedCase[], CasesSearchPredicate>('/cases', predicate, options);
}

async function postStaffAssignments(action: StaffAssignmentAction) {
  await api().post('/case-assignments', action);
}

async function getRoleAndOfficeGroupNames() {
  const path = '/dev-tools/privileged-identity/groups';
  return withCache({ key: path, ttl: DateTimeUtils.MINUTE * 15 }).get<RoleAndOfficeGroupNames>(
    path,
  );
}

async function getPrivilegedIdentityUsers() {
  const path = '/dev-tools/privileged-identity';
  return withCache({ key: path, ttl: DateTimeUtils.MINUTE * 15 }).get<CamsUserReference[]>(path);
}

async function getCaseAppointmentSources() {
  return api().get<RegionCaseAppointmentSource[]>('/dev-tools/case-appointment-source');
}

async function patchCaseAppointmentSource(regionId: string) {
  return api().patch<RegionCaseAppointmentSource, { source: 'DXTR' }>(
    `/dev-tools/case-appointment-source/${regionId}`,
    { source: 'DXTR' },
  );
}

async function getPrivilegedIdentityUser(userId: string) {
  const path = `/dev-tools/privileged-identity/${userId}`;
  return withCache({ key: path, ttl: DateTimeUtils.MINUTE * 15 }).get<PrivilegedIdentityUser>(path);
}

async function putPrivilegedIdentityUser(userId: string, action: ElevatePrivilegedUserAction) {
  await api().put(`/dev-tools/privileged-identity/${userId}`, action);
}

async function deletePrivilegedIdentityUser(userId: string) {
  await api().delete(`/dev-tools/privileged-identity/${userId}`);
}

async function getBanks() {
  return api().get<BankProfile[]>('/banks');
}

async function createBank(data: Pick<BankProfile, 'name'>) {
  return api().post('/banks', data);
}

async function getBank(bankId: string) {
  return api().get<BankProfile>(`/banks/${bankId}`);
}

async function updateBank(bankId: string, data: Pick<BankProfile, 'name' | 'status'>) {
  return api().put<BankProfile>(`/banks/${bankId}`, data);
}

async function getBankHistory(bankId: string) {
  return api().get<BankAuditHistory[]>(`/banks/${bankId}/history`);
}

async function getBankTrustees(bankId: string, limit?: number, offset?: number) {
  const params: Record<string, string> = {};
  if (limit !== undefined) params.limit = String(limit);
  if (offset !== undefined) params.offset = String(offset);
  return api().get<TrusteeSummary[]>(`/banks/${bankId}/trustees`, params);
}

async function getCamsUsers(predicate: CamsUsersPredicate) {
  const params: Record<string, string> = {
    limit: String(predicate.limit),
    offset: String(predicate.offset),
  };
  if (predicate.name) params.name = predicate.name;
  if (predicate.email) params.email = predicate.email;
  if (predicate.scopes?.length) params.scopes = formatScopeFilters(predicate.scopes);
  if (predicate.roles?.length) params.roles = predicate.roles.join(',');
  return api().get<CamsUserWithPermissions[]>('/user-access/users', params);
}

/**
 * Change History, newest first; a name keeps only the changes to users whose name matches, and
 * scopes only the changes in any selected region or office (sent as regionId:officeCode pairs).
 */
async function getPermissionChanges(predicate: PermissionChangesPredicate) {
  const params: Record<string, string> = {
    limit: String(predicate.limit),
    offset: String(predicate.offset),
  };
  if (predicate.name) params.name = predicate.name;
  if (predicate.scopes?.length) params.scopes = formatScopeFilters(predicate.scopes);
  return api().get<PermissionChange[]>('/user-access/changes', params);
}

/** users/:userId/permissions/:role/:regionId/:officeCode, each segment encoded. */
function permissionPath(request: RoleAssignmentGrantRequest) {
  const path = [
    'users',
    request.userId,
    'permissions',
    request.role,
    request.regionId,
    request.officeCode,
  ]
    .map(encodeURIComponent)
    .join('/');
  return `/user-access/${path}`;
}

/** Grants a permission. Granting one the user already holds changes nothing. */
async function grantPermission(request: RoleAssignmentGrantRequest) {
  return api().put<RoleAssignmentGrantResult>(permissionPath(request), {});
}

/** Removes a permission by its id. Removing one that is no longer active changes nothing. */
async function removePermission(request: PermissionRemovalRequest) {
  const path = ['users', request.userId, 'permissions', request.permissionId]
    .map(encodeURIComponent)
    .join('/');
  await api().delete(`/user-access/${path}`);
}

async function getSoftwareBankTrustees(
  softwareId: string,
  bankId: string,
  limit?: number,
  offset?: number,
) {
  const params: Record<string, string> = {};
  if (limit !== undefined) params.limit = String(limit);
  if (offset !== undefined) params.offset = String(offset);
  return api().get<TrusteeSummary[]>(
    `/bankruptcy-software/${softwareId}/banks/${bankId}/trustees`,
    params,
  );
}

async function getSoftwareList() {
  return api().get<BankruptcySoftwareProfile[]>('/bankruptcy-software');
}

async function createSoftware(data: { name: string }) {
  return api().post<BankruptcySoftwareProfile, { name: string }>('/bankruptcy-software', data);
}

async function getSoftware(softwareId: string) {
  return api().get<BankruptcySoftwareProfile>(`/bankruptcy-software/${softwareId}`);
}

async function getSoftwareName(softwareId: string) {
  return api().get<{ name: string }>(`/bankruptcy-software/${softwareId}/name`);
}

async function updateSoftware(
  softwareId: string,
  data: Partial<Pick<BankruptcySoftwareProfile, 'name' | 'status' | 'contact'>>,
) {
  return api().put<BankruptcySoftwareProfile>(`/bankruptcy-software/${softwareId}`, data);
}

async function addAssociatedBank(softwareId: string, bankId: string, bankName: string) {
  return api().put<BankruptcySoftwareProfile>(`/bankruptcy-software/${softwareId}`, {
    addBank: { bankId, bankName },
  });
}

async function updateBankAssociationStatus(
  softwareId: string,
  bankId: string,
  status: 'active' | 'inactive',
) {
  return api().put<BankruptcySoftwareProfile>(`/bankruptcy-software/${softwareId}`, {
    updateBankAssociation: { bankId, status },
  });
}

async function getSoftwareHistory(softwareId: string) {
  return api().get<BankruptcySoftwareAuditHistory[]>(`/bankruptcy-software/${softwareId}/history`);
}

async function getSoftwareTrusteeCounts(softwareId: string) {
  return api().get<Record<string, number>>(`/bankruptcy-software/${softwareId}/trustee-counts`);
}

async function getSoftwareTrustees(softwareId: string, limit?: number, offset?: number) {
  const params: Record<string, string> = {};
  if (limit !== undefined) params.limit = String(limit);
  if (offset !== undefined) params.offset = String(offset);
  return api().get<TrusteeSummary[]>(`/bankruptcy-software/${softwareId}/trustees`, params);
}

async function getCaseTrusteeAppointment(caseId: string) {
  return api().get<CaseTrusteeAppointmentHistory>(`/cases/${caseId}/trustee-appointment`);
}

async function postCaseReload(caseId: string) {
  await api().post('/dev-tools/case-reload', { caseId });
}

async function getTrusteeDataReport() {
  return api().get<TrusteeDataReportStatus>('/dev-tools/trustee-data-report');
}

async function getTrusteeDataReportDifferences(
  { kind, field, statusMissing }: TrusteeDataDifferenceCategory,
  { offset, limit }: { offset: number; limit: number },
) {
  const params: Record<string, string> = { kind };
  if (field) params.field = field;
  if (statusMissing) params.statusMissing = 'true';
  params.offset = String(offset);
  params.limit = String(limit);
  return api().get<TrusteeDataReportRows>('/dev-tools/trustee-data-report/differences', params);
}

async function postTrusteeDataReport() {
  return api().post<TrusteeDataReportRun>('/dev-tools/trustee-data-report', {});
}

async function getTrusteeOversightAssignments(trusteeId: string) {
  return api().get<TrusteeOversightAssignment[]>(`/trustees/${trusteeId}/oversight-assignments`);
}

async function getUpcomingKeyDates(trusteeId: string, appointmentId: string) {
  const response = await api().get<TrusteeUpcomingKeyDates | null>(
    `/trustees/${trusteeId}/appointments/${appointmentId}/upcoming-key-dates`,
  );
  return { ...response, data: normalizeTrusteeUpcomingKeyDates(response.data) };
}

async function putUpcomingKeyDates(
  trusteeId: string,
  appointmentId: string,
  input: TrusteeUpcomingKeyDatesInput,
) {
  return api().put(
    `/trustees/${trusteeId}/appointments/${appointmentId}/upcoming-key-dates`,
    input,
  );
}

async function createTrusteeOversightAssignment(
  trusteeId: string,
  userId: string,
  role: OversightRoleType,
) {
  return api().post<TrusteeOversightAssignment>(`/trustees/${trusteeId}/oversight-assignments`, {
    userId,
    role,
  });
}

async function getNotificationRouting() {
  return api().get<NotificationRoutingRecord[]>('/dev-tools/notification-routing');
}

async function updateNotificationRouting(routingId: string, data: NotificationRoutingUpdateInput) {
  return api().put<NotificationRoutingRecord>(`/dev-tools/notification-routing/${routingId}`, data);
}

async function getSystemConfig() {
  return api().get<SystemConfigStatus>('/dev-tools/system-config');
}

async function updateSystemConfig(data: SystemConfig) {
  return api().put<SystemConfigStatus>('/dev-tools/system-config', data);
}

export const _Api2 = {
  getCamsUsers,
  getPermissionChanges,
  grantPermission,
  removePermission,
  getTrustees,
  getTrustee,
  getTrusteeHistory,
  getTrusteeAppointments,
  postTrusteeAppointment,
  putTrusteeAppointment,
  getTrusteeStaff,
  getStaffMember,
  createStaffMember,
  updateStaffMember,
  deleteStaffMember,
  getUpcomingKeyDates,
  putUpcomingKeyDates,
  getTrusteeOversightAssignments,
  createTrusteeOversightAssignment,
  postTrustee,
  patchTrustee,
  deletePrivilegedIdentityUser,
  getCaseDetail,
  getCaseDocket,
  getCaseSummary,
  getCaseAssignments,
  getCaseAssociations,
  getCaseHistory,
  postCaseNote,
  putCaseNote,
  getCaseNotes,
  deleteCaseNote,
  getTrusteeCases,
  getTrusteeCaseDivisions,
  getTrusteeNotes,
  postTrusteeNote,
  putTrusteeNote,
  deleteTrusteeNote,
  getCourts,
  getMe,
  getOfficeAttorneys,
  getOfficeAssignees,
  getOffices,
  getOrders,
  searchTrustees,
  getTrusteeMatchVerifications,
  getTrusteeMatchVerificationDetail,
  getTrusteeAppointmentVerifications,
  getTrusteeAppointmentVerificationDetail,
  refreshTrusteeAppointmentVerification,
  patchTrusteeVerificationOrderApproval,
  patchTrusteeMatchManualCandidate,
  getOrderSuggestions,
  getPrivilegedIdentityUsers,
  getPrivilegedIdentityUser,
  getRoleAndOfficeGroupNames,
  getCaseAppointmentSources,
  patchCaseAppointmentSource,
  patchTransferOrderApproval,
  patchTransferOrderRejection,
  postStaffAssignments,
  putConsolidationOrderApproval,
  putConsolidationOrderRejection,
  putPrivilegedIdentityUser,
  searchCases,
  getBanks,
  getBank,
  createBank,
  updateBank,
  getBankHistory,
  getBankTrustees,
  getSoftwareList,
  createSoftware,
  getSoftware,
  getSoftwareName,
  updateSoftware,
  addAssociatedBank,
  updateBankAssociationStatus,
  getSoftwareHistory,
  getSoftwareTrusteeCounts,
  getSoftwareTrustees,
  getSoftwareBankTrustees,
  getOversightStaff,
  postCaseReload,
  getTrusteeDataReport,
  getTrusteeDataReportDifferences,
  postTrusteeDataReport,
  getCaseTrusteeAppointment,
  getNotificationRouting,
  updateNotificationRouting,
  getSystemConfig,
  updateSystemConfig,
};

const Api2 = getAppConfiguration().useFakeApi ? MockApi2 : _Api2;

export default Api2;

import { describe } from 'vitest';
import Api2, { _Api2, addAuthHeaderToApi, extractPathFromUri, useGenericApi } from './api2';
import Api, { addApiAfterHook, addApiBeforeHook } from '@/lib/models/api';
import MockData from '@common/cams/test-utilities/mock-data';
import { StaffAssignmentAction } from '@common/cams/assignments';
import { CamsRole } from '@common/cams/roles';
import { randomUUID } from 'crypto';
import {
  ConsolidationOrderActionRejection,
  TransferOrderAction,
  TransferOrderActionRejection,
} from '@common/cams/orders';
import LocalStorage from '@/lib/utils/local-storage';
import { blankConfiguration } from '../testing/mock-configuration';
import { BankProfile } from '@common/cams/banks';

type ApiType = {
  addApiBeforeHook: typeof addApiBeforeHook;
  addApiAfterHook: typeof addApiAfterHook;
  readonly default: typeof Api;
};

type Api2Type = {
  extractPathFromUri: typeof extractPathFromUri;
  addAuthHeaderToApi: typeof addAuthHeaderToApi;
  useGenericApi: typeof useGenericApi;
  _Api2: typeof _Api2;
  default: typeof Api2;
};

describe('extractPathFromUri', () => {
  test('should return path when given full uri with protocol, domain, and parameters', () => {
    const api = addAuthHeaderToApi();
    api.host = `https://some-domain.gov`;
    const expectedPath = '/this/is/a/path';
    const uri = `${api.host}${expectedPath}?these=are&the=params`;

    const { uriOrPathSubstring } = extractPathFromUri(uri, api);

    expect(uriOrPathSubstring).toEqual(expectedPath);
  });

  test('should return path when given only a path', () => {
    const api = addAuthHeaderToApi();
    api.host = '';
    const expectedPath = '/this/is/a/path';

    const { uriOrPathSubstring } = extractPathFromUri(expectedPath, api);

    expect(uriOrPathSubstring).toEqual(expectedPath);
  });
});

const inputPassedThroughApi = 'This is just a plain sentence.';
const inputBlockedFromApi = "<script>alert('XSS');</script>";

describe('_Api2 functions', async () => {
  let api: ApiType;
  let api2: Api2Type;

  beforeEach(async () => {
    vi.resetModules();

    vi.doMock('@/configuration/appConfiguration', async () => {
      return {
        default: () => ({
          ...blankConfiguration,
          useFakeApi: false,
        }),
      };
    });

    api = await import('./api');
    api2 = await import('./api2');
  });

  test('should fetch office attorneys from the API every time, never from the local cache', async () => {
    const localCache = (await import('@/lib/utils/local-cache')).default;
    vi.spyOn(localCache, 'isCacheEnabled').mockReturnValue(true);
    vi.spyOn(localCache, 'get').mockReturnValue({
      expiresAfter: Infinity,
      value: { data: ['stale'] },
    });
    const fresh = MockData.buildArray(MockData.getCamsUserReference, 2);
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: fresh });

    const first = await api2.default.getOfficeAttorneys('USTP_CAMS_Region_2_Office_Manhattan');
    const second = await api2.default.getOfficeAttorneys('USTP_CAMS_Region_2_Office_Manhattan');

    expect(first.data).toEqual(fresh);
    expect(second.data).toEqual(fresh);
    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(getSpy).toHaveBeenCalledWith(
      '/offices/USTP_CAMS_Region_2_Office_Manhattan/attorneys',
      expect.anything(),
    );
  });

  test('should call real api functions', async () => {
    await callApiFunction(api2.default.getOversightStaff, null, api);
    await callApiFunction(api2.default.getCaseAssignments, 'some-id', api);
    await callApiFunction(api2.default.getCaseAssociations, 'some-id', api);
    await callApiFunction(api2.default.getCaseDetail, 'some-id', api);
    await callApiFunction(api2.default.getCaseDocket, 'some-id', api);
    await callApiFunction(api2.default.getCaseHistory, 'some-id', api);
    await callApiFunction(api2.default.getCaseSummary, 'some-id', api);
    await callApiFunction(api2.default.getCourts, null, api);
    await callApiFunction(api2.default.getMe, null, api);
    await callApiFunction(api2.default.getOffices, null, api);
    await callApiFunction(api2.default.getOfficeAttorneys, null, api);
    await callApiFunction(api2.default.getOfficeAssignees, null, api);
    await callApiFunction(api2.default.getOrders, null, api);
    await callApiFunction(api2.default.getOrderSuggestions, 'some-id', api);
    await callApiFunction(api2.default.putConsolidationOrderApproval, 'some-id', api);
    await callApiFunction(api2.default.searchCases, 'some-id', api);
    await callApiFunction(api2.default.getCaseNotes, 'some-id', api);
    await callApiFunction(api2.default.getPrivilegedIdentityUsers, null, api);
    await callApiFunction(api2.default.getPrivilegedIdentityUser, 'some-id', api);
    await callApiFunction(api2.default.deletePrivilegedIdentityUser, 'some-id', api);
    await callApiFunction(api2.default.getRoleAndOfficeGroupNames, 'some-id', api);
    await callApiFunction(api2.default.getCaseAppointmentSources, null, api);
    await callApiFunction(api2.default.getTrustees, null, api);
    await callApiFunction(api2.default.getTrustee, 'some-id', api);
    await callApiFunction(api2.default.getTrusteeHistory, 'some-id', api);
    await callApiFunction(api2.default.getTrusteeAppointments, 'some-id', api);
    await callApiFunction(api2.default.getTrusteeOversightAssignments, 'some-id', api);
    await callApiFunction(api2.default.getBanks, null, api);
    await callApiFunction(api2.default.getSoftwareList, null, api);
    await callApiFunction(api2.default.getSoftware, 'sw-1', api);
    await callApiFunction(api2.default.getNotificationRouting, null, api);
  });

  test('should call api.put function when calling updateNotificationRouting', () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: '' });
    api2.default.updateNotificationRouting('chapter-7-oversight', {
      recipientAddresses: ['test@example.com'],
    });
    expect(putSpy).toHaveBeenCalledWith(
      '/dev-tools/notification-routing/chapter-7-oversight',
      { recipientAddresses: ['test@example.com'] },
      {},
    );
  });

  test('should call api.put function when calling putPrivilegedIdentityUser', () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: '' });
    const action = { groups: ['some-group'], expires: '00-00-0000' };
    api2.default.putPrivilegedIdentityUser('some-id', action);
    expect(putSpy).toHaveBeenCalledWith(`/dev-tools/privileged-identity/some-id`, action, {});
  });

  test('should call putCaseNote api function', async () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: ['some-note'] });
    api2.default.putCaseNote(
      MockData.getCaseNote({
        id: 'some-id',
        caseId: 'some-id',
        title: 'some title',
        content: 'some note',
      }),
    );
    expect(putSpy).toHaveBeenCalled();
  });

  test('should not call putCaseNote api function and handle error', async () => {
    const putSpy = vi.spyOn(api.default, 'put');
    await expect(
      api2.default.putCaseNote(
        MockData.getCaseNote({
          id: undefined as unknown as string,
          caseId: 'some-id',
          title: 'some title',
          content: 'some note',
        }),
      ),
    ).rejects.toThrow('Id must be provided');
    expect(putSpy).not.toHaveBeenCalled();
  });

  test('should call http delete when deleteCaseNote api function is called', async () => {
    const deleteSpy = vi.spyOn(api.default, 'delete').mockResolvedValue();
    api2.default.deleteCaseNote({
      id: 'note-id',
      caseId: 'case-id',
      updatedBy: MockData.getCamsUserReference(),
    });

    expect(deleteSpy).toHaveBeenCalledWith('/cases/case-id/notes/note-id', {});
  });

  test('should get through input input content validation and call postCaseNote', () => {
    const postSpy = vi.spyOn(api.default, 'post').mockResolvedValue({ data: '' });
    const title = 'some title';
    const path = '/cases/some-id/notes';
    api2.default.postCaseNote({
      caseId: 'some-id',
      title,
      content: inputPassedThroughApi,
    });
    expect(postSpy).toHaveBeenCalledWith(path, { title, content: inputPassedThroughApi }, {});
  });

  test('should be rejected by input validation and not call postCaseNote', () => {
    const postSpy = vi.spyOn(api.default, 'post').mockResolvedValue({ data: '' });
    api2.default.postCaseNote({
      caseId: 'some-id',
      title: inputBlockedFromApi,
      content: inputBlockedFromApi,
    });
    expect(postSpy).not.toHaveBeenCalled();
  });

  test('should not call putConsolidationOrderRejection functions with malicious input', () => {
    const postSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: '' });
    const baseOrder = MockData.getConsolidationOrder();
    const dirtyConsolidationOrder: ConsolidationOrderActionRejection = {
      ...baseOrder,
      rejectedCases: [baseOrder.memberCases[0].caseId],
      reason: inputBlockedFromApi,
    };

    api2.default.putConsolidationOrderRejection(dirtyConsolidationOrder);
    expect(postSpy).not.toHaveBeenCalledWith();
  });

  test('should call putConsolidationOrderRejection functions with non-malicious input', () => {
    const postSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: '' });
    const path = '/consolidations/reject';
    const baseOrder = MockData.getConsolidationOrder();
    const dirtyConsolidationOrder: ConsolidationOrderActionRejection = {
      consolidationId: baseOrder.consolidationId,
      rejectedCases: [baseOrder.memberCases[0].caseId],
      reason: inputPassedThroughApi,
    };

    const cleanConsolidationOrder = {
      consolidationId: baseOrder.consolidationId,
      rejectedCases: [baseOrder.memberCases[0].caseId],
      reason: inputPassedThroughApi,
    };

    api2.default.putConsolidationOrderRejection(dirtyConsolidationOrder);
    expect(postSpy).toHaveBeenCalledWith(path, cleanConsolidationOrder, {});
  });

  test('should handle undefined reason in putConsolidationOrderRejection', () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: '' });
    const path = '/consolidations/reject';
    const baseOrder = MockData.getConsolidationOrder();
    const consolidationOrderWithUndefinedReason: ConsolidationOrderActionRejection = {
      consolidationId: baseOrder.consolidationId,
      rejectedCases: [baseOrder.memberCases[0].caseId],
      reason: undefined,
    };

    const expectedOrderWithEmptyReason = {
      consolidationId: baseOrder.consolidationId,
      rejectedCases: [baseOrder.memberCases[0].caseId],
      reason: '',
    };

    api2.default.putConsolidationOrderRejection(consolidationOrderWithUndefinedReason);
    expect(putSpy).toHaveBeenCalledWith(path, expectedOrderWithEmptyReason, {});
  });

  test('should call patchTransferOrderRejection with purified malicious input', () => {
    const postSpy = vi.spyOn(api.default, 'patch').mockResolvedValue({ data: '' });
    const dirtyTransferOrder: TransferOrderActionRejection = {
      ...MockData.getTransferOrder(),
      status: 'rejected',
      reason: inputBlockedFromApi,
    };
    const purifiedTransferOrder = { ...dirtyTransferOrder, reason: '' };
    api2.default.patchTransferOrderRejection(dirtyTransferOrder);
    expect(postSpy).toHaveBeenCalledWith(
      `/orders/${dirtyTransferOrder.id}`,
      purifiedTransferOrder,
      {},
    );
  });

  test('should call patchTransferOrderRejection with non-malicious input', () => {
    const postSpy = vi.spyOn(api.default, 'patch').mockResolvedValue({ data: '' });
    const transferOrder: TransferOrderActionRejection = {
      ...MockData.getTransferOrder(),
      status: 'rejected',
      reason: inputPassedThroughApi,
    };

    const path = `/orders/${transferOrder.id}`;

    api2.default.patchTransferOrderRejection(transferOrder);
    expect(postSpy).toHaveBeenCalledWith(path, transferOrder, {});
  });

  test('should handle no body properly', async () => {
    const postSpy = vi.spyOn(api.default, 'post').mockImplementation(() => {
      return Promise.resolve();
    });
    const assignmentAction: StaffAssignmentAction = {
      caseId: '000-00-00000',
      attorneyList: MockData.buildArray(MockData.getAttorneyUser, 2),
      role: CamsRole.TrialAttorney,
    };
    await api2.default.postStaffAssignments(assignmentAction);
    expect(postSpy).toHaveBeenCalled();

    const patchSpy = vi.spyOn(api.default, 'patch').mockImplementation(() => {
      return Promise.resolve();
    });
    const approval: TransferOrderAction = {
      id: randomUUID(),
      caseId: MockData.randomCaseId(),
      taskType: 'transfer',
      newCase: MockData.getCaseSummary(),
      status: 'approved',
    };
    await api2.default.patchTransferOrderApproval(approval);
    expect(patchSpy).toHaveBeenCalled();
  });

  test('should handle error properly', async () => {
    const error = new Error('Not Found');
    vi.spyOn(api.default, 'get').mockRejectedValue(error);
    vi.spyOn(api.default, 'patch').mockRejectedValue(error);
    vi.spyOn(api.default, 'post').mockRejectedValue(error);
    vi.spyOn(api.default, 'put').mockRejectedValue(error);
    vi.spyOn(api.default, 'delete').mockRejectedValue(error);
    await expect(api2.default.getOversightStaff()).rejects.toThrow(error);
    await expect(api2.default.patchTransferOrderApproval({})).rejects.toThrow(error);
    await expect(
      api2.default.patchTransferOrderRejection({ reason: 'some-string' }),
    ).rejects.toThrow(error);
    await expect(api2.default.searchCases({})).rejects.toThrow(error);
    await expect(api2.default.deletePrivilegedIdentityUser('userId')).rejects.toThrow(error);
    await expect(api2.default.getTrustees()).rejects.toThrow(error);
    await expect(api2.default.getTrustee('trustee-id')).rejects.toThrow(error);
    await expect(api2.default.getTrusteeHistory('trustee-id')).rejects.toThrow(error);
    await expect(api2.default.getTrusteeOversightAssignments('trustee-id')).rejects.toThrow(error);
    await expect(
      api2.default.createTrusteeOversightAssignment(
        'trustee-id',
        'user-id',
        CamsRole.OversightAttorney,
      ),
    ).rejects.toThrow(error);
    await expect(api2.default.getBanks()).rejects.toThrow(error);
    await expect(api2.default.getSoftwareList()).rejects.toThrow(error);
    await expect(api2.default.getSoftware('sw-1')).rejects.toThrow(error);
    const mockOrder = MockData.getConsolidationOrder();
    await expect(
      api2.default.putConsolidationOrderApproval({
        consolidationId: mockOrder.consolidationId,
        consolidationType: 'administrative',
        approvedCases: [],
        leadCase: MockData.getCaseSummary(),
      }),
    ).rejects.toThrow(error);
  });

  test('should call api.post function when calling postTrustee', () => {
    const postSpy = vi.spyOn(api.default, 'post').mockResolvedValue({ data: { id: 'trustee-id' } });
    const trusteeInput = MockData.getTrustee();
    api2.default.postTrustee(trusteeInput);
    expect(postSpy).toHaveBeenCalledWith('/trustees', trusteeInput, {});
  });

  test('should call api.patch function when calling patchTrustee', () => {
    const patchSpy = vi
      .spyOn(api.default, 'patch')
      .mockResolvedValue({ data: { id: 'trustee-id' } });
    const trusteeId = 'trustee-id';
    const trusteeInput = { firstName: 'Updated' };
    api2.default.patchTrustee(trusteeId, trusteeInput);
    expect(patchSpy).toHaveBeenCalledWith(`/trustees/${trusteeId}`, trusteeInput, {});
  });

  test('should call api.patch with source DXTR when calling patchCaseAppointmentSource', () => {
    const patchSpy = vi.spyOn(api.default, 'patch').mockResolvedValue({
      data: { regionId: '02', regionName: 'Region 02', source: 'DXTR' },
    });
    api2.default.patchCaseAppointmentSource('02');
    expect(patchSpy).toHaveBeenCalledWith(
      '/dev-tools/case-appointment-source/02',
      { source: 'DXTR' },
      {},
    );
  });

  test('should call api.patch with approve action when calling patchTrusteeVerificationOrderApproval', () => {
    const patchSpy = vi.spyOn(api.default, 'patch').mockResolvedValue(undefined);
    const id = 'verification-order-id';
    const resolvedTrusteeId = 'trustee-1';
    api2.default.patchTrusteeVerificationOrderApproval(id, resolvedTrusteeId);
    expect(patchSpy).toHaveBeenCalledWith(
      `/trustee-match-verification/${id}`,
      { action: 'approve', resolvedTrusteeId },
      {},
    );
  });

  test('should call api.get function when calling getTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [{ id: 'trustee-id' }] });
    api2.default.getTrustees();
    expect(getSpy).toHaveBeenCalledWith('/trustees', {});
  });

  test('should call api.get function when calling getTrustee', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: { id: 'trustee-id' } });
    const trusteeId = 'trustee-id';
    api2.default.getTrustee(trusteeId);
    expect(getSpy).toHaveBeenCalledWith(`/trustees/${trusteeId}`, {});
  });

  test('should call api.get function when calling getTrusteeHistory', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [{ id: 'history-id' }] });
    const trusteeId = 'trustee-id';
    api2.default.getTrusteeHistory(trusteeId);
    expect(getSpy).toHaveBeenCalledWith(`/trustees/${trusteeId}/history`, {});
  });

  test('should call api.get function when calling getTrusteeAppointments', () => {
    const getSpy = vi
      .spyOn(api.default, 'get')
      .mockResolvedValue({ data: [{ id: 'appointment-id' }] });
    const trusteeId = 'trustee-id';
    api2.default.getTrusteeAppointments(trusteeId);
    expect(getSpy).toHaveBeenCalledWith(`/trustees/${trusteeId}/appointments`, {});
  });

  test('should call api.put function when calling putTrusteeAppointment', () => {
    const putSpy = vi
      .spyOn(api.default, 'put')
      .mockResolvedValue({ data: { id: 'appointment-id' } });
    const trusteeId = 'trustee-id';
    const appointmentId = 'appointment-id';
    const appointmentInput = MockData.getTrusteeAppointment();
    api2.default.putTrusteeAppointment(trusteeId, appointmentId, appointmentInput);
    expect(putSpy).toHaveBeenCalledWith(
      `/trustees/${trusteeId}/appointments/${appointmentId}`,
      appointmentInput,
      {},
    );
  });

  test('should call api.get function when calling getTrusteeOversightAssignments', () => {
    const getSpy = vi
      .spyOn(api.default, 'get')
      .mockResolvedValue({ data: [{ id: 'assignment-id' }] });
    const trusteeId = 'trustee-id';
    api2.default.getTrusteeOversightAssignments(trusteeId);
    expect(getSpy).toHaveBeenCalledWith(`/trustees/${trusteeId}/oversight-assignments`, {});
  });

  test('should call api.get function when calling getUpcomingKeyDates', async () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: null });
    const trusteeId = 'trustee-id';
    const appointmentId = 'appointment-id';
    await api2.default.getUpcomingKeyDates(trusteeId, appointmentId);
    expect(getSpy).toHaveBeenCalledWith(
      `/trustees/${trusteeId}/appointments/${appointmentId}/upcoming-key-dates`,
      {},
    );
  });

  test('getUpcomingKeyDates strips an explicit null on a generic field', async () => {
    vi.spyOn(api.default, 'get').mockResolvedValue({
      data: { id: 'doc-id', tirCompletionYear: 2024, tirCompletionStatus: null },
    });

    const response = await api2.default.getUpcomingKeyDates('trustee-id', 'appointment-id');

    expect(response.data).toMatchObject({ id: 'doc-id', tirCompletionYear: 2024 });
    expect('tirCompletionStatus' in (response.data as object)).toBe(false);
  });

  test('should call api.post function when calling createTrusteeOversightAssignment', () => {
    const postSpy = vi
      .spyOn(api.default, 'post')
      .mockResolvedValue({ data: { id: 'assignment-id' } });
    const trusteeId = 'trustee-id';
    const userId = 'user-id';
    const role = CamsRole.OversightAttorney;
    api2.default.createTrusteeOversightAssignment(trusteeId, userId, role);
    expect(postSpy).toHaveBeenCalledWith(
      `/trustees/${trusteeId}/oversight-assignments`,
      { userId, role },
      {},
    );
  });

  test('should call api.get function when calling getSoftwareList', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getSoftwareList();
    expect(getSpy).toHaveBeenCalledWith('/bankruptcy-software', {});
  });

  test('should call api.post function when calling createSoftware', () => {
    const postSpy = vi
      .spyOn(api.default, 'post')
      .mockResolvedValue({ data: { id: 'software-id' } });
    api2.default.createSoftware({ name: 'Test Software' });
    expect(postSpy).toHaveBeenCalledWith('/bankruptcy-software', { name: 'Test Software' }, {});
  });

  test('should call api.get function when calling getSoftware', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: {} });
    api2.default.getSoftware('sw-1');
    expect(getSpy).toHaveBeenCalledWith('/bankruptcy-software/sw-1', {});
  });

  test('should call api.put function when calling updateSoftware', () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: {} });
    api2.default.updateSoftware('sw-1', { name: 'Updated', status: 'inactive' });
    expect(putSpy).toHaveBeenCalledWith(
      '/bankruptcy-software/sw-1',
      { name: 'Updated', status: 'inactive' },
      {},
    );
  });

  test('should call api.get function when calling getBanks', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: { items: [] } });
    api2.default.getBanks();
    expect(getSpy).toHaveBeenCalledWith('/banks', {});
  });

  test('should call api.post function when calling createBank', () => {
    const postSpy = vi.spyOn(api.default, 'post').mockResolvedValue({ data: {} });
    const bank: Pick<BankProfile, 'name'> = { name: 'Test Bank' };
    api2.default.createBank(bank);
    expect(postSpy).toHaveBeenCalledWith('/banks', bank, {});
  });

  test('should call api.get function when calling getBank', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: {} });
    api2.default.getBank('bank-1');
    expect(getSpy).toHaveBeenCalledWith('/banks/bank-1', {});
  });

  test('should call api.put function when calling updateBank', () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: {} });
    const update = { name: 'Updated', status: 'inactive' as const };
    api2.default.updateBank('bank-1', update);
    expect(putSpy).toHaveBeenCalledWith('/banks/bank-1', update, {});
  });

  test('should call api.get when calling getTrusteeNotes', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    const trusteeId = 'trustee-id';
    api2.default.getTrusteeNotes(trusteeId);
    expect(getSpy).toHaveBeenCalledWith(`/trustees/${trusteeId}/notes`, {});
  });

  test('should call api.post when calling postTrusteeNote with valid input', () => {
    const postSpy = vi.spyOn(api.default, 'post').mockResolvedValue({ data: '' });
    const note = MockData.getTrusteeNote({
      trusteeId: 'trustee-id',
      title: inputPassedThroughApi,
      content: inputPassedThroughApi,
    });
    api2.default.postTrusteeNote(note);
    expect(postSpy).toHaveBeenCalledWith(
      `/trustees/${note.trusteeId}/notes`,
      { title: note.title, content: note.content },
      {},
    );
  });

  test('should not call api.post when calling postTrusteeNote with malicious input', () => {
    const postSpy = vi.spyOn(api.default, 'post').mockResolvedValue({ data: '' });
    const note = MockData.getTrusteeNote({
      trusteeId: 'trustee-id',
      title: inputBlockedFromApi,
      content: inputBlockedFromApi,
    });
    api2.default.postTrusteeNote(note);
    expect(postSpy).not.toHaveBeenCalled();
  });

  test('should call api.put when calling putTrusteeNote with valid input', () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: [{ id: 'note-id' }] });
    const note = MockData.getTrusteeNote({
      id: 'note-id',
      trusteeId: 'trustee-id',
      title: inputPassedThroughApi,
      content: inputPassedThroughApi,
    });
    api2.default.putTrusteeNote(note);
    expect(putSpy).toHaveBeenCalledWith(
      `/trustees/${note.trusteeId}/notes/${note.id}`,
      { title: note.title, content: note.content, updatedBy: note.updatedBy },
      {},
    );
  });

  test('should throw when calling putTrusteeNote without an id', async () => {
    const putSpy = vi.spyOn(api.default, 'put');
    const note = MockData.getTrusteeNote({
      id: undefined as unknown as string,
      trusteeId: 'trustee-id',
      title: inputPassedThroughApi,
      content: inputPassedThroughApi,
    });
    await expect(api2.default.putTrusteeNote(note)).rejects.toThrow('Id must be provided');
    expect(putSpy).not.toHaveBeenCalled();
  });

  test('should not call api.put when calling putTrusteeNote with malicious input', () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: [{ id: 'note-id' }] });
    const note = MockData.getTrusteeNote({
      id: 'note-id',
      trusteeId: 'trustee-id',
      title: inputBlockedFromApi,
      content: inputBlockedFromApi,
    });
    api2.default.putTrusteeNote(note);
    expect(putSpy).not.toHaveBeenCalled();
  });

  test('should call api.delete when calling deleteTrusteeNote', () => {
    const deleteSpy = vi.spyOn(api.default, 'delete').mockResolvedValue();
    const note = MockData.getTrusteeNote({ id: 'note-id', trusteeId: 'trustee-id' });
    api2.default.deleteTrusteeNote(note);
    expect(deleteSpy).toHaveBeenCalledWith(`/trustees/${note.trusteeId}/notes/${note.id}`, {});
  });

  test('should append status query param when getTrustees called with active status', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getTrustees('active');
    expect(getSpy).toHaveBeenCalledWith('/trustees', { status: 'active' });
  });

  test('should return undefined from putCaseNote when content validation fails', async () => {
    const putSpy = vi.spyOn(api.default, 'put');
    const result = await api2.default.putCaseNote(
      MockData.getCaseNote({
        id: 'some-id',
        caseId: 'some-id',
        title: 'some title',
        content: inputBlockedFromApi,
      }),
    );
    expect(putSpy).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
  });

  test('should build all query params when getTrusteeCases called with full predicate', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getTrusteeCases('trustee-id', {
      chapters: ['7', '11'],
      caseStatus: 'OPEN',
      filedDateFrom: '2023-01-01',
      filedDateTo: '2023-12-31',
      divisionCodes: ['DIV1', 'DIV2'],
    });
    expect(getSpy).toHaveBeenCalledWith('/trustees/trustee-id/cases', {
      chapters: '7,11',
      status: 'OPEN',
      filedDateFrom: '2023-01-01',
      filedDateTo: '2023-12-31',
      divisionCodes: 'DIV1,DIV2',
    });
  });

  test('should not set status param when getTrusteeCases called with caseStatus ALL', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getTrusteeCases('trustee-id', { caseStatus: 'ALL' });
    expect(getSpy).toHaveBeenCalledWith('/trustees/trustee-id/cases', {});
  });

  test('should call api.get with empty params when getTrusteeCases called without predicate', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getTrusteeCases('trustee-id');
    expect(getSpy).toHaveBeenCalledWith('/trustees/trustee-id/cases', {});
  });

  test('should include courtId in params when provided to searchTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.searchTrustees('John', 'court-1');
    expect(getSpy).toHaveBeenCalledWith('/trustee-search', { name: 'John', courtId: 'court-1' });
  });

  test('should not include courtId in params when not provided to searchTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.searchTrustees('John');
    expect(getSpy).toHaveBeenCalledWith('/trustee-search', { name: 'John' });
  });

  test('should include status in query when provided to getTrusteeMatchVerifications', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getTrusteeMatchVerifications({ status: 'pending' });
    expect(getSpy).toHaveBeenCalledWith('/trustee-match-verification', { status: 'pending' });
  });

  test('should not include status in query when params not provided to getTrusteeMatchVerifications', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getTrusteeMatchVerifications();
    expect(getSpy).toHaveBeenCalledWith('/trustee-match-verification', {});
  });

  test('should not call patch when patchTransferOrderRejection called without reason', async () => {
    const patchSpy = vi.spyOn(api.default, 'patch');
    await api2.default.patchTransferOrderRejection({ id: 'some-id' });
    expect(patchSpy).not.toHaveBeenCalled();
  });

  test('should not call patch when sanitized reason still fails isValidUserInput in patchTransferOrderRejection', async () => {
    const patchSpy = vi.spyOn(api.default, 'patch');
    const transferOrder: TransferOrderActionRejection = {
      ...MockData.getTransferOrder(),
      status: 'rejected',
      reason: "eval('xss')",
    };
    await api2.default.patchTransferOrderRejection(transferOrder);
    expect(patchSpy).not.toHaveBeenCalled();
  });

  test('should not call put when sanitized reason still fails isValidUserInput in putConsolidationOrderRejection', async () => {
    const putSpy = vi.spyOn(api.default, 'put');
    const baseOrder = MockData.getConsolidationOrder();
    const consolidationOrder: ConsolidationOrderActionRejection = {
      consolidationId: baseOrder.consolidationId,
      rejectedCases: [baseOrder.memberCases[0].caseId],
      reason: "eval('xss')",
    };
    await api2.default.putConsolidationOrderRejection(consolidationOrder);
    expect(putSpy).not.toHaveBeenCalled();
  });

  test('should call api.get with limit and offset when both provided to getBankTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getBankTrustees('bank-1', 10, 20);
    expect(getSpy).toHaveBeenCalledWith('/banks/bank-1/trustees', { limit: '10', offset: '20' });
  });

  test('should call api.get without limit and offset when not provided to getBankTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getBankTrustees('bank-1');
    expect(getSpy).toHaveBeenCalledWith('/banks/bank-1/trustees', {});
  });

  test('should call api.get with the category and page when calling getTrusteeDataReportDifferences', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: { rows: [] } });
    api2.default.getTrusteeDataReportDifferences(
      { kind: 'tod-only', statusMissing: true },
      { offset: 25, limit: 25 },
    );
    expect(getSpy).toHaveBeenCalledWith('/dev-tools/trustee-data-report/differences', {
      kind: 'tod-only',
      statusMissing: 'true',
      offset: '25',
      limit: '25',
    });
  });

  test('should send the field when calling getTrusteeDataReportDifferences for one field', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: { rows: [] } });
    api2.default.getTrusteeDataReportDifferences(
      { kind: 'field', field: 'phone' },
      { offset: 0, limit: 25 },
    );
    expect(getSpy).toHaveBeenCalledWith('/dev-tools/trustee-data-report/differences', {
      kind: 'field',
      field: 'phone',
      offset: '0',
      limit: '25',
    });
  });

  test('should call api.get with the paging predicate when calling getCamsUsers', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getCamsUsers({ limit: 20, offset: 40 });
    expect(getSpy).toHaveBeenCalledWith('/user-access/users', { limit: '20', offset: '40' });
  });

  test('should send the name and email filters when calling getCamsUsers with them', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getCamsUsers({ limit: 20, offset: 0, name: 'sarah', email: 'example' });
    expect(getSpy).toHaveBeenCalledWith('/user-access/users', {
      limit: '20',
      offset: '0',
      name: 'sarah',
      email: 'example',
    });
  });

  test('should send the region and office filter when calling getCamsUsers with it', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getCamsUsers({
      limit: 20,
      offset: 0,
      scopes: [
        { regionId: 'all', officeCode: 'all' },
        { regionId: '2', officeCode: 'all' },
      ],
    });
    expect(getSpy).toHaveBeenCalledWith('/user-access/users', {
      limit: '20',
      offset: '0',
      scopes: 'all:all,2:all',
    });
  });

  test.each([
    { roles: [CamsRole.SuperUser, CamsRole.Auditor], sent: { roles: 'SuperUser,Auditor' } },
    { roles: [], sent: {} },
  ])('should send $sent when calling getCamsUsers with roles $roles', ({ roles, sent }) => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getCamsUsers({ limit: 20, offset: 0, roles });
    expect(getSpy).toHaveBeenCalledWith('/user-access/users', {
      limit: '20',
      offset: '0',
      ...sent,
    });
  });

  test('should call api.get with the paging predicate when calling getPermissionChanges', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getPermissionChanges({ limit: 20, offset: 40 });
    // Strict: an unset name must be left out, not sent as name=undefined.
    expect(getSpy.mock.calls[0]).toStrictEqual([
      '/user-access/changes',
      { limit: '20', offset: '40' },
    ]);
  });

  test('should send the name filter when calling getPermissionChanges with one', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getPermissionChanges({ limit: 20, offset: 0, name: 'sarah' });
    expect(getSpy).toHaveBeenCalledWith('/user-access/changes', {
      limit: '20',
      offset: '0',
      name: 'sarah',
    });
  });

  test('should send the Region and Offices filter as regionId:officeCode pairs', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getPermissionChanges({
      limit: 20,
      offset: 0,
      scopes: [
        { regionId: '2', officeCode: 'USTP_CAMS_Region_2_Office_Manhattan' },
        { regionId: '18', officeCode: 'USTP_CAMS_Region_18_Office_Seattle' },
      ],
    });
    expect(getSpy).toHaveBeenCalledWith('/user-access/changes', {
      limit: '20',
      offset: '0',
      scopes: '2:USTP_CAMS_Region_2_Office_Manhattan,18:USTP_CAMS_Region_18_Office_Seattle',
    });
  });

  test('should leave out the Region and Offices filter when nothing is selected', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getPermissionChanges({ limit: 20, offset: 0, scopes: [] });
    expect(getSpy.mock.calls[0]).toStrictEqual([
      '/user-access/changes',
      { limit: '20', offset: '0' },
    ]);
  });

  test('should PUT the grant to the encoded permission path when calling grantPermission', () => {
    const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: {} });
    api2.default.grantPermission({
      userId: '==MOCKUSER=user@fake.com==',
      role: CamsRole.TrialAttorney,
      regionId: '2',
      officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
    });
    expect(putSpy).toHaveBeenCalledWith(
      '/user-access/users/%3D%3DMOCKUSER%3Duser%40fake.com%3D%3D/permissions/TrialAttorney/2/USTP_CAMS_Region_2_Office_Manhattan',
      {},
      {},
    );
  });

  test('should DELETE the encoded permission id path when calling removePermission', async () => {
    const deleteSpy = vi.spyOn(api.default, 'delete').mockResolvedValue(undefined);
    await api2.default.removePermission({
      userId: '==MOCKUSER=user@fake.com==',
      permissionId: 'permission/1',
    });
    expect(deleteSpy).toHaveBeenCalledWith(
      '/user-access/users/%3D%3DMOCKUSER%3Duser%40fake.com%3D%3D/permissions/permission%2F1',
      {},
    );
  });

  test('should call api.get with limit and offset when both provided to getSoftwareBankTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getSoftwareBankTrustees('sw-1', 'bank-1', 10, 20);
    expect(getSpy).toHaveBeenCalledWith('/bankruptcy-software/sw-1/banks/bank-1/trustees', {
      limit: '10',
      offset: '20',
    });
  });

  test('should call api.get without limit and offset when not provided to getSoftwareBankTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getSoftwareBankTrustees('sw-1', 'bank-1');
    expect(getSpy).toHaveBeenCalledWith('/bankruptcy-software/sw-1/banks/bank-1/trustees', {});
  });

  test('should call api.get with limit and offset when both provided to getSoftwareTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getSoftwareTrustees('sw-1', 10, 20);
    expect(getSpy).toHaveBeenCalledWith('/bankruptcy-software/sw-1/trustees', {
      limit: '10',
      offset: '20',
    });
  });

  test('should call api.get without limit and offset when not provided to getSoftwareTrustees', () => {
    const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: [] });
    api2.default.getSoftwareTrustees('sw-1');
    expect(getSpy).toHaveBeenCalledWith('/bankruptcy-software/sw-1/trustees', {});
  });
});

describe('addAuthHeaderToApi', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock('@/configuration/appConfiguration', async () => {
      return {
        default: () => ({
          ...blankConfiguration,
          useFakeApi: false,
        }),
      };
    });
    Api.headers = {};
  });

  test('should add Authorization header when session exists', () => {
    const mockSession = MockData.getCamsSession();
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(mockSession);

    const result = addAuthHeaderToApi();

    expect(result.headers['Authorization']).toBe(`Bearer ${mockSession.accessToken}`);
  });

  test('should not add Authorization header when session does not exist', () => {
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(null);

    const result = addAuthHeaderToApi();

    expect(result.headers['Authorization']).toBeUndefined();
  });
});

describe('Api2 default export', () => {
  test('should export _Api2 when useFakeApi is false', async () => {
    vi.resetModules();
    vi.doMock('@/configuration/appConfiguration', async () => {
      return {
        default: () => ({
          ...blankConfiguration,
          useFakeApi: false,
        }),
      };
    });
    const api2Module = await import('./api2');
    expect(api2Module.default).toBe(api2Module._Api2);
  });
});

function sum(...values: number[]) {
  return values.reduce((total, value) => {
    return total + value;
  }, 0);
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
async function callApiFunction(fn: (args: any) => unknown, args: unknown, api: ApiType) {
  const stuff = ['some stuff'];
  const getSpy = vi.spyOn(api.default, 'get').mockResolvedValue({ data: stuff });
  const patchSpy = vi.spyOn(api.default, 'patch').mockResolvedValue({ data: stuff });
  const postSpy = vi.spyOn(api.default, 'post').mockResolvedValue({ data: stuff });
  const putSpy = vi.spyOn(api.default, 'put').mockResolvedValue({ data: stuff });
  const deleteSpy = vi.spyOn(api.default, 'delete').mockResolvedValue({ data: stuff });
  try {
    await fn(args);
    const spyCalls = sum(
      getSpy.mock.calls.length,
      patchSpy.mock.calls.length,
      postSpy.mock.calls.length,
      putSpy.mock.calls.length,
      deleteSpy.mock.calls.length,
    );
    expect(spyCalls).toEqual(1);
  } finally {
    // Restore spies after each call to prevent accumulation within the test
    // Use finally to ensure cleanup even if the test throws
    getSpy.mockRestore();
    patchSpy.mockRestore();
    postSpy.mockRestore();
    putSpy.mockRestore();
    deleteSpy.mockRestore();
  }
}

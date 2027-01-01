import { vi } from 'vitest';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import MockData from '@common/cams/test-utilities/mock-data';
import { CasesLocalGateway } from '../../adapters/gateways/cases.local.gateway';
import { getCamsError } from '../../common-errors/error-utilities';
import { CamsError } from '../../common-errors/cams-error';
import { UnknownError } from '../../common-errors/unknown-error';
import { NotFoundError } from '../../common-errors/not-found-error';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';
import { GatewayTimeoutError } from '../../common-errors/gateway-timeout';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { CaseSyncEvent } from '@common/cams/dataflow-events';
import ExportAndLoadCase from './export-and-load-case';
import * as attachModule from './attach-parked-case-appointments';
import { CaseDetail, DxtrCase, SyncedCase } from '@common/cams/cases';
import HttpStatusCodes from '@common/api/http-status-codes';

function mockCaseSyncEvent(override: Partial<CaseSyncEvent> = {}): CaseSyncEvent {
  return {
    type: 'CASE_CHANGED',
    caseId: '000-00-00000',
    ...override,
  };
}

function buildFieldChangeCases(caseId = '081-24-12345') {
  const originalCase = MockData.getDxtrCase({
    override: {
      caseId,
      dateFiled: '2023-01-01',
      chapter: '7',
      courtDivisionCode: 'DIV001',
      closedDate: undefined,
      reopenedDate: undefined,
      debtor: { name: 'Test Debtor' },
      dxtrId: '12345',
      courtId: '001',
    } satisfies Partial<DxtrCase>,
  });
  const updatedCase = MockData.getDxtrCase({
    override: {
      caseId,
      dateFiled: '2023-01-01',
      chapter: '11',
      courtDivisionCode: 'DIV001',
      closedDate: undefined,
      reopenedDate: undefined,
      debtor: { name: 'Test Debtor' },
      dxtrId: '12345',
      courtId: '001',
    } satisfies Partial<DxtrCase>,
  });
  return { originalCase, updatedCase };
}

describe('Export and Load Case Tests', () => {
  let context;

  beforeEach(async () => {
    context = await createMockApplicationContext();
  });

  describe('exportAndLoadCase', () => {
    test('should sync each case and return the events without attaching case details', async () => {
      const mockCaseDetails = MockData.getCaseDetail();
      const events = MockData.buildArray(mockCaseSyncEvent, 3);

      const exportSpy = vi
        .spyOn(CasesLocalGateway.prototype, 'getCaseDetail')
        .mockResolvedValue(mockCaseDetails);
      const loadSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      const actual = await ExportAndLoadCase.exportAndLoad(context, events);

      expect(exportSpy).toHaveBeenCalledTimes(events.length);
      expect(loadSpy).toHaveBeenCalledTimes(events.length);
      expect(actual).toEqual(MockData.buildArray(mockCaseSyncEvent, 3));
    });

    test('does not leave the fetched debtor data on the events it returns or was given', async () => {
      const bCase = MockData.getCaseDetail({ override: { debtor: { name: 'REDACTION-PROBE' } } });
      const events = MockData.buildArray(mockCaseSyncEvent, 2);

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(bCase);
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      const actual = await ExportAndLoadCase.exportAndLoad(context, events);

      expect(JSON.stringify(actual)).not.toContain('REDACTION-PROBE');
    });

    test('should return a list of events with an error on each event', async () => {
      const events = MockData.buildArray(mockCaseSyncEvent, 3);

      const error = new Error('some error');
      const expectedError = getCamsError(error, expect.anything(), expect.any(String));

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(error);
      const actual = await ExportAndLoadCase.exportAndLoad(context, events);

      actual.forEach((event) => {
        expect(event.error).toEqual(expect.objectContaining(expectedError));
      });
    });
  });

  describe('exportCase', () => {
    test('should return the DxtrCase and leave the event untouched', async () => {
      const bCase = MockData.getCaseDetail({ override: { debtor: { name: 'REDACTION-PROBE' } } });
      const event = mockCaseSyncEvent();
      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(bCase);

      const actual = await ExportAndLoadCase.exportCase(context, event);

      expect(actual).toEqual({ caseDetail: bCase });
      expect(event).toEqual(mockCaseSyncEvent());
    });

    test('should return the error without modifying the event', async () => {
      const event = mockCaseSyncEvent();

      const error = new Error('some error');
      const expected = getCamsError(error, expect.anything(), expect.any(String));

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(error);
      const actual = await ExportAndLoadCase.exportCase(context, event);

      expect(actual.error).toEqual(expect.objectContaining(expected));
      expect(event).toEqual(mockCaseSyncEvent());
    });
  });

  describe('loadCase', () => {
    test('should persist a SyncedCase', async () => {
      const bCase = MockData.getDxtrCase();
      const event = mockCaseSyncEvent();

      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await ExportAndLoadCase.loadCase(context, event, bCase);

      expect(syncSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ...bCase,
          debtor: expect.objectContaining({
            ...bCase.debtor,
            phoneticTokens: expect.any(Array),
          }),
          documentType: 'SYNCED_CASE',
          updatedBy: SYSTEM_USER_REFERENCE,
          updatedOn: expect.any(String),
          createdBy: SYSTEM_USER_REFERENCE,
          createdOn: expect.any(String),
        }),
      );
    });

    test('should return the error without modifying the event', async () => {
      const bCase = MockData.getDxtrCase();
      const event = mockCaseSyncEvent();
      const error = new UnknownError('test-module');
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockRejectedValue(error);

      const expected = new UnknownError(expect.anything(), {
        camsStackInfo: {
          message: expect.any(String),
          module: 'EXPORT-AND-LOAD',
        },
      });

      const actual = await ExportAndLoadCase.loadCase(context, event, bCase);
      expect(actual.error).toEqual(expect.objectContaining(expected));
      expect(event).toEqual(mockCaseSyncEvent());
    });

    test('should add phonetic tokens to debtor name when loading case', async () => {
      // Exact token values are the phonetic algorithm's own contract, tested in
      // phonetic-helper.test.ts. This only verifies loadCase attaches them to the debtor.
      const bCase = MockData.getDxtrCase({
        override: {
          debtor: { name: 'Michael Johnson' },
        },
      });
      const event = mockCaseSyncEvent();

      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await ExportAndLoadCase.loadCase(context, event, bCase);

      const syncedCase = syncSpy.mock.calls[0][0];
      expect(syncedCase.debtor.phoneticTokens).toBeDefined();
      expect(syncedCase.debtor.phoneticTokens.length).toBeGreaterThan(0);
    });

    test('should add phonetic tokens to joint debtor name when loading case', async () => {
      const bCase = MockData.getDxtrCase({
        override: {
          debtor: { name: 'John Smith' },
          jointDebtor: { name: 'Sarah Connor' },
        },
      });
      const event = mockCaseSyncEvent();

      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await ExportAndLoadCase.loadCase(context, event, bCase);

      const syncedCase = syncSpy.mock.calls[0][0];
      expect(syncedCase.debtor.phoneticTokens).toBeDefined();
      expect(syncedCase.debtor.phoneticTokens.length).toBeGreaterThan(0);
      expect(syncedCase.jointDebtor.phoneticTokens).toBeDefined();
      expect(syncedCase.jointDebtor.phoneticTokens.length).toBeGreaterThan(0);
    });

    test('should handle case without debtor name gracefully', async () => {
      const bCase = MockData.getDxtrCase({
        override: {
          debtor: { name: undefined },
        },
      });
      const event = mockCaseSyncEvent();

      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await ExportAndLoadCase.loadCase(context, event, bCase);

      const syncedCase = syncSpy.mock.calls[0][0];
      expect(syncedCase.debtor.phoneticTokens).toBeUndefined();
    });
  });

  describe('attaching parked appointments when a case loads', () => {
    const CASE_ID = '081-24-12345';

    function givenCaseLoads() {
      const bCase = MockData.getCaseDetail({ override: { caseId: CASE_ID } });
      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(bCase);
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockRejectedValue(
        new NotFoundError('TEST'),
      );
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      return { bCase, syncSpy };
    }

    test("exportAndLoad attaches the case's parked appointments and logs the count", async () => {
      const { bCase } = givenCaseLoads();
      const attachSpy = vi.spyOn(attachModule, 'attachParkedCaseAppointments').mockResolvedValue(2);
      const infoSpy = vi.spyOn(context.logger, 'info');

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [
        mockCaseSyncEvent({ caseId: CASE_ID }),
      ]);

      expect(attachSpy).toHaveBeenCalledWith(expect.anything(), bCase);
      expect(infoSpy).toHaveBeenCalledWith(
        'EXPORT-AND-LOAD',
        expect.stringMatching(new RegExp(`Attached 2 .*${CASE_ID}`)),
      );
      expect(result.error).toBeUndefined();
      expect(result.appointmentPatchFailed).toBeUndefined();
    });

    test('exportAndLoad does not log an attach count when no parked appointments were attached', async () => {
      givenCaseLoads();
      vi.spyOn(attachModule, 'attachParkedCaseAppointments').mockResolvedValue(0);
      const infoSpy = vi.spyOn(context.logger, 'info');

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [
        mockCaseSyncEvent({ caseId: CASE_ID }),
      ]);

      expect(infoSpy).not.toHaveBeenCalledWith(
        'EXPORT-AND-LOAD',
        expect.stringContaining('Attached'),
      );
      expect(result.error).toBeUndefined();
    });

    test('exportAndLoad does not attach when the case sync fails', async () => {
      const { syncSpy } = givenCaseLoads();
      syncSpy.mockRejectedValue(new UnknownError('TEST'));
      const attachSpy = vi.spyOn(attachModule, 'attachParkedCaseAppointments');

      await ExportAndLoadCase.exportAndLoad(context, [mockCaseSyncEvent({ caseId: CASE_ID })]);

      expect(attachSpy).not.toHaveBeenCalled();
    });

    test('exportAndLoad rethrows a transient attach failure so the event is retried', async () => {
      givenCaseLoads();
      vi.spyOn(attachModule, 'attachParkedCaseAppointments').mockRejectedValue(
        new TooManyRequestsError('TEST'),
      );

      await expect(
        ExportAndLoadCase.exportAndLoad(context, [mockCaseSyncEvent({ caseId: CASE_ID })]),
      ).rejects.toBeInstanceOf(TooManyRequestsError);
    });

    test('exportAndLoad records any other attach failure as an error, not as a failed appointment patch', async () => {
      // appointmentPatchFailed marks a field update a retry cannot detect. Attach runs again on
      // every load, so it needs no such marker.
      givenCaseLoads();
      vi.spyOn(attachModule, 'attachParkedCaseAppointments').mockRejectedValue(
        new Error('attach failed'),
      );
      const errorSpy = vi.spyOn(context.logger, 'error');

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [
        mockCaseSyncEvent({ caseId: CASE_ID }),
      ]);

      expect(result.appointmentPatchFailed).toBeUndefined();
      expect(result.error).toEqual(
        expect.objectContaining({
          message: expect.stringMatching(/parked appointments were not attached/),
        }),
      );
      expect(result.error).toBeInstanceOf(UnknownError);
      expect(errorSpy).toHaveBeenCalledWith(
        'EXPORT-AND-LOAD',
        expect.stringMatching(new RegExp(`attach .*${CASE_ID}`)),
        expect.objectContaining({ error: expect.any(Error) }),
      );
    });

    test('exportAndLoad reports no error when a retry attaches what the first attempt could not', async () => {
      givenCaseLoads();
      vi.spyOn(attachModule, 'attachParkedCaseAppointments')
        .mockRejectedValueOnce(new Error('attach failed'))
        .mockResolvedValueOnce(1);

      const [firstAttempt] = await ExportAndLoadCase.exportAndLoad(context, [
        mockCaseSyncEvent({ caseId: CASE_ID }),
      ]);
      // The queue carries the event as JSON between attempts.
      const requeued = JSON.parse(JSON.stringify(firstAttempt));
      const [retry] = await ExportAndLoadCase.exportAndLoad(context, [requeued]);

      expect(firstAttempt.error).toBeDefined();
      expect(retry.error).toBeUndefined();
      expect(retry.appointmentPatchFailed).toBeUndefined();
    });

    test("loadCase attaches the case's parked appointments", async () => {
      const bCase = MockData.getDxtrCase({ override: { caseId: CASE_ID } });
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const attachSpy = vi.spyOn(attachModule, 'attachParkedCaseAppointments').mockResolvedValue(0);

      const result = await ExportAndLoadCase.loadCase(
        context,
        mockCaseSyncEvent({ caseId: CASE_ID }),
        bCase,
      );

      expect(result.error).toBeUndefined();
      expect(attachSpy).toHaveBeenCalledWith(expect.anything(), bCase);
    });

    test('loadCase does not attach when the case sync fails', async () => {
      const bCase = MockData.getDxtrCase({ override: { caseId: CASE_ID } });
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockRejectedValue(
        new UnknownError('TEST'),
      );
      const attachSpy = vi.spyOn(attachModule, 'attachParkedCaseAppointments');

      const result = await ExportAndLoadCase.loadCase(
        context,
        mockCaseSyncEvent({ caseId: CASE_ID }),
        bCase,
      );

      expect(result.error).toBeInstanceOf(CamsError);
      expect(attachSpy).not.toHaveBeenCalled();
    });

    test('loadCase returns an attach failure as its error', async () => {
      const bCase = MockData.getDxtrCase({ override: { caseId: CASE_ID } });
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      vi.spyOn(attachModule, 'attachParkedCaseAppointments').mockRejectedValue(
        new Error('attach failed'),
      );

      const result = await ExportAndLoadCase.loadCase(
        context,
        mockCaseSyncEvent({ caseId: CASE_ID }),
        bCase,
      );

      expect(result.error).toBeInstanceOf(UnknownError);
      expect(result.error.originalError).toContain('attach failed');
    });

    // Unlike exportAndLoad, loadCase does not rethrow a transient attach failure; it returns it.
    test('loadCase returns a transient attach failure as its error instead of rethrowing', async () => {
      const bCase = MockData.getDxtrCase({ override: { caseId: CASE_ID } });
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const transientError = new TooManyRequestsError('TEST');
      vi.spyOn(attachModule, 'attachParkedCaseAppointments').mockRejectedValue(transientError);

      const result = await ExportAndLoadCase.loadCase(
        context,
        mockCaseSyncEvent({ caseId: CASE_ID }),
        bCase,
      );

      expect(result.error).toBe(transientError);
    });
  });

  describe('exportAndLoad phonetic token generation', () => {
    test('should add phonetic tokens to all cases during exportAndLoad', async () => {
      const mockCaseDetails = MockData.getCaseDetail({
        override: {
          debtor: { name: 'Michael Johnson' },
          jointDebtor: { name: 'Sarah Connor' },
        },
      });
      const events = MockData.buildArray(mockCaseSyncEvent, 2);

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(mockCaseDetails);
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await ExportAndLoadCase.exportAndLoad(context, events);

      expect(syncSpy).toHaveBeenCalledTimes(events.length);

      syncSpy.mock.calls.forEach((call) => {
        const syncedCase = call[0];
        expect(syncedCase.debtor.phoneticTokens).toBeDefined();
        expect(syncedCase.debtor.phoneticTokens.length).toBeGreaterThan(0);
        expect(syncedCase.jointDebtor.phoneticTokens).toBeDefined();
        expect(syncedCase.jointDebtor.phoneticTokens.length).toBeGreaterThan(0);
      });
    });

    test('should preserve other case properties when adding phonetic tokens', async () => {
      const mockCaseDetails = MockData.getCaseDetail({
        override: {
          caseId: '24-12345',
          debtor: {
            name: 'John Smith',
            address1: '123 Main St',
            cityStateZipCountry: 'New York, NY 10001',
          },
          chapter: '7',
        },
      });
      const events = [mockCaseSyncEvent()];

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(mockCaseDetails);
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await ExportAndLoadCase.exportAndLoad(context, events);

      const syncedCase = syncSpy.mock.calls[0][0];

      expect(syncedCase.debtor.phoneticTokens).toBeDefined();

      expect(syncedCase.caseId).toBe('24-12345');
      expect(syncedCase.debtor.name).toBe('John Smith');
      expect(syncedCase.debtor.address1).toBe('123 Main St');
      expect(syncedCase.chapter).toBe('7');
    });
  });

  describe('exportAndLoad - division change detection', () => {
    test('should detect division change and set divisionChange on event', async () => {
      const existingCase = MockData.getSyncedCase({
        override: {
          caseId: '081-24-12345',
          dxtrId: '081-1234567',
          courtId: '081',
        },
      });

      const newCase = MockData.getCaseDetail({
        override: {
          caseId: '081-24-67890',
          dxtrId: '081-1234567',
          courtId: '081',
        },
      });

      const events = [mockCaseSyncEvent({ caseId: newCase.caseId })];

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(newCase);
      const findSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId')
        .mockResolvedValue(existingCase);
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      const result = await ExportAndLoadCase.exportAndLoad(context, events);

      expect(findSpy).toHaveBeenCalledWith(newCase.dxtrId, newCase.courtId, newCase.caseId);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(result[0].divisionChange).toEqual({
        orphanedCaseId: existingCase.caseId,
        currentCaseId: newCase.caseId,
      });
      expect(result[0].error).toBeUndefined();
    });

    test('should not set divisionChange when no existing case found', async () => {
      const newCase = MockData.getCaseDetail({
        override: {
          caseId: '081-24-67890',
          dxtrId: '081-1234567',
          courtId: '081',
        },
      });

      const events = [mockCaseSyncEvent({ caseId: newCase.caseId })];

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(newCase);
      const findSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId')
        .mockResolvedValue(undefined);
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      const result = await ExportAndLoadCase.exportAndLoad(context, events);

      expect(findSpy).toHaveBeenCalledWith(newCase.dxtrId, newCase.courtId, newCase.caseId);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(result[0].divisionChange).toBeUndefined();
      expect(result[0].error).toBeUndefined();
    });

    test('should not set divisionChange when existing caseId matches new caseId', async () => {
      const existingCase = MockData.getSyncedCase({
        override: {
          caseId: '081-24-12345',
          dxtrId: '081-1234567',
          courtId: '081',
        },
      });

      const newCase = MockData.getCaseDetail({
        override: {
          caseId: '081-24-12345',
          dxtrId: '081-1234567',
          courtId: '081',
        },
      });

      const events = [mockCaseSyncEvent({ caseId: newCase.caseId })];

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(newCase);
      const findSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId')
        .mockResolvedValue(existingCase);
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      const result = await ExportAndLoadCase.exportAndLoad(context, events);

      expect(findSpy).toHaveBeenCalledWith(newCase.dxtrId, newCase.courtId, newCase.caseId);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(result[0].divisionChange).toBeUndefined();
      expect(result[0].error).toBeUndefined();
    });

    test('should log but continue sync if division change detection fails', async () => {
      const newCase = MockData.getCaseDetail({
        override: {
          caseId: '081-24-67890',
          dxtrId: '081-1234567',
          courtId: '081',
        },
      });

      const events = [mockCaseSyncEvent({ caseId: newCase.caseId })];

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(newCase);
      const detectionError = new Error('Database connection failed');
      const findSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId')
        .mockRejectedValue(detectionError);
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const logSpy = vi.spyOn(context.logger, 'error');

      const result = await ExportAndLoadCase.exportAndLoad(context, events);

      expect(findSpy).toHaveBeenCalledWith(newCase.dxtrId, newCase.courtId, newCase.caseId);
      expect(logSpy).toHaveBeenCalledWith('EXPORT-AND-LOAD', expect.any(String));
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(result[0].divisionChange).toBeUndefined();
      expect(result[0].error).toBeUndefined();
    });

    test('should continue to process remaining events if one has division change', async () => {
      const existingCase = MockData.getSyncedCase({
        override: {
          caseId: '081-24-11111',
          dxtrId: '081-1111111',
          courtId: '081',
        },
      });

      const divisionChangeCase = MockData.getCaseDetail({
        override: {
          caseId: '081-24-22222',
          dxtrId: '081-1111111',
          courtId: '081',
        },
      });

      const normalCase = MockData.getCaseDetail({
        override: {
          caseId: '081-24-33333',
          dxtrId: '081-3333333',
          courtId: '081',
        },
      });

      const events = [
        mockCaseSyncEvent({ caseId: divisionChangeCase.caseId }),
        mockCaseSyncEvent({ caseId: normalCase.caseId }),
      ];

      const getCaseDetailSpy = vi
        .spyOn(CasesLocalGateway.prototype, 'getCaseDetail')
        .mockImplementation(async (_context, caseId) => {
          if (caseId === divisionChangeCase.caseId) return divisionChangeCase;
          if (caseId === normalCase.caseId) return normalCase;
          throw new Error('Unexpected caseId');
        });

      const findSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId')
        .mockImplementation(async (dxtrId) => {
          if (dxtrId === divisionChangeCase.dxtrId) return existingCase;
          return undefined;
        });

      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      const result = await ExportAndLoadCase.exportAndLoad(context, events);

      expect(getCaseDetailSpy).toHaveBeenCalledTimes(2);
      expect(findSpy).toHaveBeenCalledTimes(2);
      expect(syncSpy).toHaveBeenCalledTimes(2);

      expect(result[0].divisionChange).toEqual({
        orphanedCaseId: existingCase.caseId,
        currentCaseId: divisionChangeCase.caseId,
      });
      expect(result[0].error).toBeUndefined();

      expect(result[1].divisionChange).toBeUndefined();
      expect(result[1].error).toBeUndefined();
    });
  });

  describe('exportAndLoad - NotFoundError recovery via division change lookup', () => {
    test('should set divisionChange and clear error when getCaseDetail throws NotFoundError and DXTR returns a case with a different caseId', async () => {
      const orphanedCaseId = '121-26-13490';
      const currentCaseId = '081-26-13490';
      const dxtrId = '121-1234567';
      const courtId = '121';

      const syncedCase = MockData.getSyncedCase({
        override: { caseId: orphanedCaseId, dxtrId, courtId },
      });

      const dxtrCase = MockData.getCaseDetail({
        override: { caseId: currentCaseId, dxtrId, courtId },
      });

      const event = mockCaseSyncEvent({ caseId: orphanedCaseId });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
        new NotFoundError('TEST'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(syncedCase);
      vi.spyOn(CasesLocalGateway.prototype, 'searchCases').mockResolvedValue([dxtrCase]);

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.divisionChange).toEqual({
        orphanedCaseId,
        currentCaseId,
      });
      expect(result.error).toBeUndefined();
    });

    test('should set error when getCaseDetail throws NotFoundError and DXTR returns a case with the same caseId', async () => {
      const caseId = '121-26-13490';
      const dxtrId = '121-1234567';
      const courtId = '121';

      const syncedCase = MockData.getSyncedCase({ override: { caseId, dxtrId, courtId } });
      const dxtrCase = MockData.getCaseDetail({ override: { caseId, dxtrId, courtId } });

      const event = mockCaseSyncEvent({ caseId });

      const notFoundError = new NotFoundError('TEST');
      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(notFoundError);
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(syncedCase);
      vi.spyOn(CasesLocalGateway.prototype, 'searchCases').mockResolvedValue([dxtrCase]);

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.divisionChange).toBeUndefined();
      expect(result.error).toBeDefined();
    });

    test('should set error when getCaseDetail throws NotFoundError and DXTR returns an empty array', async () => {
      const caseId = '121-26-13490';
      const dxtrId = '121-1234567';
      const courtId = '121';

      const syncedCase = MockData.getSyncedCase({ override: { caseId, dxtrId, courtId } });

      const event = mockCaseSyncEvent({ caseId });

      const notFoundError = new NotFoundError('TEST');
      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(notFoundError);
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(syncedCase);
      vi.spyOn(CasesLocalGateway.prototype, 'searchCases').mockResolvedValue([]);

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.divisionChange).toBeUndefined();
      expect(result.error).toBeDefined();
    });

    test('should set error when getCaseDetail throws NotFoundError and the case lookup throws', async () => {
      const caseId = '121-26-13490';
      const event = mockCaseSyncEvent({ caseId });

      const notFoundError = new NotFoundError('TEST');
      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(notFoundError);
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockRejectedValue(
        new Error('Cosmos lookup failed'),
      );

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.divisionChange).toBeUndefined();
      expect(result.error).toBeDefined();
    });

    test('should set error when getCaseDetail throws NotFoundError and searchCases throws', async () => {
      const caseId = '121-26-13490';
      const dxtrId = '121-1234567';
      const courtId = '121';

      const syncedCase = MockData.getSyncedCase({ override: { caseId, dxtrId, courtId } });
      const event = mockCaseSyncEvent({ caseId });

      const notFoundError = new NotFoundError('TEST');
      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(notFoundError);
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(syncedCase);
      vi.spyOn(CasesLocalGateway.prototype, 'searchCases').mockRejectedValue(
        new Error('DXTR search failed'),
      );

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.divisionChange).toBeUndefined();
      expect(result.error).toBeDefined();
    });

    test('should set error when getCaseDetail throws a non-NotFoundError', async () => {
      const event = mockCaseSyncEvent();

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
        new Error('some other error'),
      );

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.divisionChange).toBeUndefined();
      expect(result.error).toBeDefined();
    });

    test('should warn and still set divisionChange when searchCases returns multiple results', async () => {
      const orphanedCaseId = '121-26-13490';
      const currentCaseId = '081-26-13490';
      const secondCaseId = '082-26-13490';
      const dxtrId = '121-1234567';
      const courtId = '121';

      const syncedCase = MockData.getSyncedCase({
        override: { caseId: orphanedCaseId, dxtrId, courtId },
      });

      const firstDxtrCase = MockData.getCaseDetail({
        override: { caseId: currentCaseId, dxtrId, courtId },
      });

      const secondDxtrCase = MockData.getCaseDetail({
        override: { caseId: secondCaseId, dxtrId, courtId },
      });

      const event = mockCaseSyncEvent({ caseId: orphanedCaseId });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
        new NotFoundError('TEST'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(syncedCase);
      vi.spyOn(CasesLocalGateway.prototype, 'searchCases').mockResolvedValue([
        firstDxtrCase,
        secondDxtrCase,
      ]);
      const warnSpy = vi.spyOn(context.logger, 'warn');

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(warnSpy).toHaveBeenCalledWith('EXPORT-AND-LOAD', expect.any(String));
      expect(result.divisionChange).toEqual({
        orphanedCaseId,
        currentCaseId,
      });
      expect(result.error).toBeUndefined();
    });

    test('should call updateCaseFields when relevant fields changed during sync', async () => {
      const { originalCase, updatedCase } = buildFieldChangeCases();
      const changedCase = MockData.getCaseDetail({
        override: {
          ...updatedCase,
          dateFiled: '2024-01-01',
          courtDivisionCode: 'DIV002',
          closedDate: '2024-06-01',
        },
      });

      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(changedCase);
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const updateCaseFieldsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockResolvedValue();

      await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(updateCaseFieldsSpy).toHaveBeenCalledWith('081-24-12345', {
        dateFiled: '2024-01-01',
        chapter: '11',
        courtDivisionCode: 'DIV002',
        caseStatus: 'CLOSED',
        closedDate: '2024-06-01',
      });
    });

    test('should send closedDate and reopenedDate with caseStatus when the case is reopened', async () => {
      const { originalCase } = buildFieldChangeCases();
      const closedCase = { ...originalCase, closedDate: '2024-06-01' };
      const reopenedCase = MockData.getCaseDetail({
        override: { ...closedCase, reopenedDate: '2024-09-01' },
      });
      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(reopenedCase);
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(closedCase);
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const updateCaseFieldsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockResolvedValue();

      await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(updateCaseFieldsSpy).toHaveBeenCalledWith(
        '081-24-12345',
        expect.objectContaining({
          caseStatus: 'OPEN',
          closedDate: '2024-06-01',
          reopenedDate: '2024-09-01',
        }),
      );
    });

    test('should send caseStatus OPEN and no closedDate when DXTR drops the closed date', async () => {
      const { originalCase } = buildFieldChangeCases();
      const closedCase = { ...originalCase, closedDate: '2024-06-01' };
      const unclosedCase = MockData.getCaseDetail({
        override: { ...originalCase, closedDate: undefined },
      });
      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(unclosedCase);
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(closedCase);
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const updateCaseFieldsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockResolvedValue();

      await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(updateCaseFieldsSpy).toHaveBeenCalledWith(
        '081-24-12345',
        expect.objectContaining({ caseStatus: 'OPEN' }),
      );
      const [, fields] = updateCaseFieldsSpy.mock.calls[0];
      expect(fields).not.toHaveProperty('closedDate');
    });

    test('should record an event error and skip updateCaseFields when DXTR chapter is not a recognized value', async () => {
      const originalCase = MockData.getDxtrCase({
        override: {
          caseId: '081-24-12345',
          dateFiled: '2023-01-01',
          chapter: '7',
          courtDivisionCode: 'DIV001',
          closedDate: undefined,
          reopenedDate: undefined,
          debtor: { name: 'Test Debtor' },
          dxtrId: '12345',
          courtId: '001',
        } satisfies Partial<DxtrCase>,
      });

      const updatedCase = MockData.getDxtrCase({
        override: {
          caseId: '081-24-12345',
          dateFiled: '2023-01-01',
          chapter: 'AC', // Not a value CAMS recognizes
          courtDivisionCode: 'DIV001',
          closedDate: undefined,
          reopenedDate: undefined,
          debtor: { name: 'Test Debtor' },
          dxtrId: '12345',
          courtId: '001',
        } satisfies Partial<DxtrCase>,
      });

      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        updatedCase as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const updateCaseFieldsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockResolvedValue();

      const [resultEvent] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(updateCaseFieldsSpy).not.toHaveBeenCalled();
      expect(syncSpy).toHaveBeenCalled();
      expect(resultEvent.error).toBeDefined();
      expect((resultEvent.error as CamsError).message).toContain('Invalid DXTR chapter value');
      expect((resultEvent.error as CamsError).status).toBe(HttpStatusCodes.BAD_REQUEST);
    });

    test('should skip updateCaseFields when no relevant fields changed', async () => {
      const caseData = MockData.getDxtrCase({
        override: {
          caseId: '081-24-12345',
          dateFiled: '2023-01-01',
          chapter: '7',
          courtDivisionCode: 'DIV001',
          closedDate: undefined,
          reopenedDate: undefined,
          debtor: { name: 'Test Debtor' },
          dxtrId: '12345',
          courtId: '001',
        } satisfies Partial<DxtrCase>,
      });

      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        caseData as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(
        caseData as unknown as SyncedCase,
      );
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const updateCaseFieldsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockResolvedValue();

      await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(updateCaseFieldsSpy).not.toHaveBeenCalled();
    });

    test('should retry updateCaseFields once on first failure', async () => {
      const caseData = MockData.getDxtrCase({
        override: {
          caseId: '081-24-12345',
          dateFiled: '2024-01-01', // Different from original
          chapter: '7',
          courtDivisionCode: 'DIV001',
          closedDate: undefined,
          reopenedDate: undefined,
          debtor: { name: 'Test Debtor' },
          dxtrId: '12345',
          courtId: '001',
        } satisfies Partial<DxtrCase>,
      });

      const originalCase = MockData.getDxtrCase({
        override: {
          caseId: '081-24-12345',
          dateFiled: '2023-01-01',
          chapter: '7',
          courtDivisionCode: 'DIV001',
          closedDate: undefined,
          reopenedDate: undefined,
          debtor: { name: 'Test Debtor' },
          dxtrId: '12345',
          courtId: '001',
        } satisfies Partial<DxtrCase>,
      });

      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        caseData as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(
        originalCase as unknown as SyncedCase,
      );
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const updateCaseFieldsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockRejectedValueOnce(new Error('First attempt failed'))
        .mockResolvedValueOnce();

      await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(updateCaseFieldsSpy).toHaveBeenCalledTimes(2);
    });

    test.each([
      { label: 'generic error', error: () => new Error('Update failed') },
      { label: 'NotFoundError', error: () => new NotFoundError('No appointments found') },
    ])(
      'should set event error and still sync the case when both appointment patch attempts fail with a $label',
      async ({ error }) => {
        const { originalCase, updatedCase } = buildFieldChangeCases('081-24-12345');
        const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

        vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
          updatedCase as unknown as CaseDetail,
        );
        vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
        vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(null);
        vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields').mockRejectedValue(error());
        const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
        const errorLogSpy = vi.spyOn(context.logger, 'error');

        const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

        const patchFailureMessage =
          /081-24-12345 was synced, but its appointment case fields were not updated/;
        expect(result.error).toEqual(
          expect.objectContaining({ message: expect.stringMatching(patchFailureMessage) }),
        );
        expect(errorLogSpy).toHaveBeenCalledWith(
          'EXPORT-AND-LOAD',
          'Failed to update appointment case fields for case 081-24-12345.',
          expect.anything(),
        );
        expect(syncSpy).toHaveBeenCalledWith(
          expect.objectContaining({ caseId: '081-24-12345', chapter: '11' }),
        );
      },
    );

    test('should not log that the case was synced when the sync also fails', async () => {
      const { originalCase, updatedCase } = buildFieldChangeCases('081-24-12345');
      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        updatedCase as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(null);
      vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields').mockRejectedValue(
        new Error('Update failed'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockRejectedValue(
        new Error('Sync failed'),
      );
      const errorLogSpy = vi.spyOn(context.logger, 'error');

      await ExportAndLoadCase.exportAndLoad(context, [event]);

      const loggedMessages = errorLogSpy.mock.calls.map((call) => String(call[1]));
      expect(loggedMessages.some((message) => message.includes('was synced'))).toBe(false);
    });

    test('should record the patch failure only on the event whose patch failed', async () => {
      const failing = buildFieldChangeCases('081-24-11111');
      const succeeding = buildFieldChangeCases('081-24-22222');
      const events = [
        mockCaseSyncEvent({ caseId: failing.originalCase.caseId }),
        mockCaseSyncEvent({ caseId: succeeding.originalCase.caseId }),
      ];

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail')
        .mockResolvedValueOnce(failing.updatedCase as unknown as CaseDetail)
        .mockResolvedValueOnce(succeeding.updatedCase as unknown as CaseDetail);
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase')
        .mockResolvedValueOnce(failing.originalCase)
        .mockResolvedValueOnce(succeeding.originalCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(null);
      vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields').mockImplementation(
        async (caseId) => {
          if (caseId === '081-24-11111') throw new Error('Update failed');
        },
      );
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      const [first, second] = await ExportAndLoadCase.exportAndLoad(context, events);

      expect(first.error).toEqual(
        expect.objectContaining({
          message: expect.stringMatching(
            /081-24-11111 was synced, but its appointment case fields were not updated/,
          ),
        }),
      );
      expect(second.error).toBeUndefined();
      expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({ caseId: '081-24-22222' }));
    });

    test('should log first retry attempt error at warn level', async () => {
      const caseData = MockData.getDxtrCase({
        override: {
          caseId: '081-24-12345',
          dateFiled: '2024-01-01', // Different from original
          chapter: '7',
          courtDivisionCode: 'DIV001',
          closedDate: undefined,
          reopenedDate: undefined,
          debtor: { name: 'Test Debtor' },
          dxtrId: '12345',
          courtId: '001',
        } satisfies Partial<DxtrCase>,
      });

      const originalCase = MockData.getDxtrCase({
        override: {
          caseId: '081-24-12345',
          dateFiled: '2023-01-01',
          chapter: '7',
          courtDivisionCode: 'DIV001',
          closedDate: undefined,
          reopenedDate: undefined,
          debtor: { name: 'Test Debtor' },
          dxtrId: '12345',
          courtId: '001',
        } satisfies Partial<DxtrCase>,
      });

      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        caseData as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(
        originalCase as unknown as SyncedCase,
      );
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const transientError = new Error('Transient Cosmos timeout');
      vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockRejectedValueOnce(transientError)
        .mockResolvedValueOnce();
      const warnSpy = vi.spyOn(context.logger, 'warn');

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      // Sync should succeed
      expect(result.error).toBeUndefined();
      // First attempt error should be logged at warn
      expect(warnSpy).toHaveBeenCalledWith('EXPORT-AND-LOAD', expect.any(String), {
        error: transientError,
      });
    });

    test('should skip an already-moved case without an error or division change', async () => {
      const caseId = '121-26-13490';
      const movedCase = MockData.getSyncedCase({
        override: { caseId, movedToCaseId: '081-26-13490' },
      });
      const event = mockCaseSyncEvent({ caseId });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
        new NotFoundError('TEST'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(movedCase);
      const searchSpy = vi.spyOn(CasesLocalGateway.prototype, 'searchCases');
      const infoSpy = vi.spyOn(context.logger, 'info');

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.error).toBeUndefined();
      expect(result.divisionChange).toBeUndefined();
      expect(result.skipped).toBe(true);
      expect(searchSpy).not.toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith(
        'EXPORT-AND-LOAD',
        expect.stringContaining(`${caseId} already moved to 081-26-13490`),
      );
    });

    test('should drop a division change left by an earlier attempt when the case has moved', async () => {
      const caseId = '121-26-13490';
      const event = mockCaseSyncEvent({
        caseId,
        divisionChange: { orphanedCaseId: '001-26-13490', currentCaseId: caseId },
      });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
        new NotFoundError('TEST'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(
        MockData.getSyncedCase({ override: { caseId, movedToCaseId: '081-26-13490' } }),
      );

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.divisionChange).toBeUndefined();
    });

    test('should clear the skipped marker left by an earlier attempt', async () => {
      const event = mockCaseSyncEvent({ skipped: true });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
        new NotFoundError('TEST'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(null);

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.skipped).toBeUndefined();
    });

    test('should set error when getCaseDetail throws NotFoundError and no synced case exists', async () => {
      const caseId = '121-26-13490';
      const event = mockCaseSyncEvent({ caseId });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
        new NotFoundError('TEST'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(null);
      const warnSpy = vi.spyOn(context.logger, 'warn');

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.divisionChange).toBeUndefined();
      expect(result.error).toBeDefined();
      expect(warnSpy).toHaveBeenCalledWith(
        'EXPORT-AND-LOAD',
        `Case ${caseId} was not found in CAMS.`,
      );
      expect(warnSpy).not.toHaveBeenCalledWith(
        'EXPORT-AND-LOAD',
        expect.stringContaining('lookup failed'),
      );
    });
  });

  describe('exportAndLoad - transient infra error propagation', () => {
    test.each([
      { label: 'TooManyRequestsError', build: () => new TooManyRequestsError('TEST') },
      { label: 'GatewayTimeoutError', build: () => new GatewayTimeoutError('TEST') },
    ])('rethrows when getCaseDetail throws a $label', async ({ build }) => {
      const event = mockCaseSyncEvent();
      const transientError = build();
      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(transientError);

      await expect(ExportAndLoadCase.exportAndLoad(context, [event])).rejects.toThrow(
        transientError,
      );
    });

    test.each([
      { label: 'TooManyRequestsError', build: () => new TooManyRequestsError('TEST') },
      { label: 'GatewayTimeoutError', build: () => new GatewayTimeoutError('TEST') },
    ])('rethrows when division-change detection throws a $label', async ({ build }) => {
      const newCase = MockData.getCaseDetail({
        override: { caseId: '081-24-67890', dxtrId: '081-1234567', courtId: '081' },
      });
      const event = mockCaseSyncEvent({ caseId: newCase.caseId });
      const transientError = build();

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(newCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockRejectedValue(
        transientError,
      );

      await expect(ExportAndLoadCase.exportAndLoad(context, [event])).rejects.toThrow(
        transientError,
      );
    });

    test.each([
      { label: 'TooManyRequestsError', build: () => new TooManyRequestsError('TEST') },
      { label: 'GatewayTimeoutError', build: () => new GatewayTimeoutError('TEST') },
    ])('rethrows when the pre-sync getSyncedCase lookup throws a $label', async ({ build }) => {
      const newCase = MockData.getCaseDetail();
      const event = mockCaseSyncEvent({ caseId: newCase.caseId });
      const transientError = build();

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(newCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(
        undefined,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockRejectedValue(transientError);

      await expect(ExportAndLoadCase.exportAndLoad(context, [event])).rejects.toThrow(
        transientError,
      );
    });

    test.each([
      { label: 'TooManyRequestsError', build: () => new TooManyRequestsError('TEST') },
      { label: 'GatewayTimeoutError', build: () => new GatewayTimeoutError('TEST') },
    ])('rethrows when syncDxtrCase throws a $label', async ({ build }) => {
      const newCase = MockData.getCaseDetail();
      const event = mockCaseSyncEvent({ caseId: newCase.caseId });
      const transientError = build();

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(newCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(
        undefined,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockRejectedValue(
        new Error('not found'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockRejectedValue(transientError);

      await expect(ExportAndLoadCase.exportAndLoad(context, [event])).rejects.toThrow(
        transientError,
      );
    });

    test.each([
      { label: 'TooManyRequestsError', build: () => new TooManyRequestsError('TEST') },
      { label: 'GatewayTimeoutError', build: () => new GatewayTimeoutError('TEST') },
    ])(
      'rethrows when the appointment-field patch fails with a $label on both attempts',
      async ({ build }) => {
        const originalCase = MockData.getDxtrCase({
          override: {
            caseId: '081-24-12345',
            dateFiled: '2023-01-01',
            chapter: '7',
            courtDivisionCode: 'DIV001',
            closedDate: undefined,
            reopenedDate: undefined,
            debtor: { name: 'Test Debtor' },
            dxtrId: '12345',
            courtId: '001',
          } satisfies Partial<DxtrCase>,
        });
        const updatedCase = MockData.getDxtrCase({
          override: {
            caseId: '081-24-12345',
            dateFiled: '2024-01-01',
            chapter: '7',
            courtDivisionCode: 'DIV001',
            closedDate: undefined,
            reopenedDate: undefined,
            debtor: { name: 'Test Debtor' },
            dxtrId: '12345',
            courtId: '001',
          } satisfies Partial<DxtrCase>,
        });
        const event = mockCaseSyncEvent({ caseId: '081-24-12345' });
        const transientError = build();

        vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
          updatedCase as unknown as CaseDetail,
        );
        vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
        const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
        vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields').mockRejectedValue(
          transientError,
        );

        await expect(ExportAndLoadCase.exportAndLoad(context, [event])).rejects.toThrow(
          transientError,
        );
        // Patch runs before sync, so a transient patch failure must prevent sync this attempt.
        expect(syncSpy).not.toHaveBeenCalled();
      },
    );

    test.each([
      { label: 'TooManyRequestsError', build: () => new TooManyRequestsError('TEST') },
      { label: 'GatewayTimeoutError', build: () => new GatewayTimeoutError('TEST') },
    ])(
      'rethrows when the not-found division-change lookup throws a $label from the case lookup',
      async ({ build }) => {
        const event = mockCaseSyncEvent();
        const transientError = build();

        vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
          new NotFoundError('TEST'),
        );
        vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockRejectedValue(
          transientError,
        );

        await expect(ExportAndLoadCase.exportAndLoad(context, [event])).rejects.toThrow(
          transientError,
        );
      },
    );

    test.each([
      { label: 'TooManyRequestsError', build: () => new TooManyRequestsError('TEST') },
      { label: 'GatewayTimeoutError', build: () => new GatewayTimeoutError('TEST') },
    ])(
      'rethrows when the not-found division-change lookup throws a $label from searchCases',
      async ({ build }) => {
        const caseId = '121-26-13490';
        const dxtrId = '121-1234567';
        const courtId = '121';
        const syncedCase = MockData.getSyncedCase({ override: { caseId, dxtrId, courtId } });
        const event = mockCaseSyncEvent({ caseId });
        const transientError = build();

        vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockRejectedValue(
          new NotFoundError('TEST'),
        );
        vi.spyOn(MockMongoRepository.prototype, 'getCaseOrMovedCase').mockResolvedValue(syncedCase);
        vi.spyOn(CasesLocalGateway.prototype, 'searchCases').mockRejectedValue(transientError);

        await expect(ExportAndLoadCase.exportAndLoad(context, [event])).rejects.toThrow(
          transientError,
        );
      },
    );
  });

  describe('exportAndLoad - appointment-field patch runs before sync', () => {
    test('calls updateCaseFields before syncDxtrCase when fields changed', async () => {
      const { originalCase, updatedCase } = buildFieldChangeCases();
      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        updatedCase as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
      const updateCaseFieldsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockResolvedValue();
      const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(updateCaseFieldsSpy).toHaveBeenCalledTimes(1);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(updateCaseFieldsSpy.mock.invocationCallOrder[0]).toBeLessThan(
        syncSpy.mock.invocationCallOrder[0],
      );
    });

    // This replay was already safe before this PR — a failed sync means nothing was written,
    // so recomputing from scratch has no staleness risk. The hazard this reorder actually fixes
    // (sync succeeds, the patch fails, and a naive replay sees no diff) is guarded separately by
    // the `syncSpy.not.toHaveBeenCalled()` assertion a few tests above.
    test('applies the patch before a failing sync and reapplies it on replay', async () => {
      const { originalCase, updatedCase } = buildFieldChangeCases();
      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        updatedCase as unknown as CaseDetail,
      );
      // existingCase never changes because syncDxtrCase never actually succeeds until the replay.
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
      const updateCaseFieldsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockResolvedValue();
      const syncSpy = vi
        .spyOn(MockMongoRepository.prototype, 'syncDxtrCase')
        .mockRejectedValueOnce(new TooManyRequestsError('TEST'))
        .mockResolvedValueOnce();

      await expect(ExportAndLoadCase.exportAndLoad(context, [{ ...event }])).rejects.toThrow(
        TooManyRequestsError,
      );
      expect(updateCaseFieldsSpy).toHaveBeenCalledTimes(1);
      expect(updateCaseFieldsSpy).toHaveBeenNthCalledWith(
        1,
        '081-24-12345',
        expect.objectContaining({ chapter: '11' }),
      );
      expect(syncSpy).toHaveBeenCalledTimes(1);

      await ExportAndLoadCase.exportAndLoad(context, [{ ...event }]);
      expect(updateCaseFieldsSpy).toHaveBeenCalledTimes(2);
      expect(updateCaseFieldsSpy).toHaveBeenNthCalledWith(
        2,
        '081-24-12345',
        expect.objectContaining({ chapter: '11' }),
      );
      expect(syncSpy).toHaveBeenCalledTimes(2);
    });

    test('should keep a patch failure when a later event on the page fails transiently and the page is retried', async () => {
      const patchFails = buildFieldChangeCases('081-24-11111');
      const throttled = buildFieldChangeCases('081-24-22222');
      const page = [
        mockCaseSyncEvent({ caseId: '081-24-11111' }),
        mockCaseSyncEvent({ caseId: '081-24-22222' }),
      ];
      const caseDetails = {
        '081-24-11111': patchFails.updatedCase,
        '081-24-22222': throttled.updatedCase,
      };
      const getCaseDetailSpy = vi
        .spyOn(CasesLocalGateway.prototype, 'getCaseDetail')
        .mockImplementation(
          async (_context, caseId) => caseDetails[caseId] as unknown as CaseDetail,
        );
      getCaseDetailSpy
        .mockResolvedValueOnce(patchFails.updatedCase as unknown as CaseDetail)
        .mockRejectedValueOnce(new TooManyRequestsError('TEST'));
      const getSyncedCaseSpy = vi
        .spyOn(MockMongoRepository.prototype, 'getSyncedCase')
        .mockResolvedValue(patchFails.originalCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(null);
      vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields').mockImplementation(
        async (caseId) => {
          if (caseId === '081-24-11111') throw new Error('Update failed');
        },
      );
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await expect(ExportAndLoadCase.exportAndLoad(context, page)).rejects.toThrow(
        TooManyRequestsError,
      );

      // The requeued page reaches the retry as JSON. 081-24-11111 was synced on the first
      // attempt, so the retry sees no field difference for it.
      const requeuedPage = JSON.parse(JSON.stringify(page));
      getSyncedCaseSpy.mockImplementation(async (caseId) =>
        caseId === '081-24-11111' ? patchFails.updatedCase : throttled.originalCase,
      );

      const [patchFailed, retried] = await ExportAndLoadCase.exportAndLoad(context, requeuedPage);

      expect(patchFailed.error).toEqual(
        expect.objectContaining({
          message: expect.stringMatching(
            /081-24-11111 was synced, but its appointment case fields were not updated/,
          ),
        }),
      );
      expect(retried.error).toBeUndefined();
    });

    test('should clear an earlier patch failure once a retry applies the patch', async () => {
      const { originalCase, updatedCase } = buildFieldChangeCases();
      const event = mockCaseSyncEvent({ caseId: '081-24-12345' });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        updatedCase as unknown as CaseDetail,
      );
      // The first attempt's sync fails too, so the retry still sees the field difference.
      const getSyncedCaseSpy = vi
        .spyOn(MockMongoRepository.prototype, 'getSyncedCase')
        .mockResolvedValue(originalCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(null);
      vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields')
        .mockRejectedValueOnce(new Error('Update failed'))
        .mockRejectedValueOnce(new Error('Update failed'))
        .mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase')
        .mockRejectedValueOnce(new Error('Sync failed'))
        .mockResolvedValue();

      const [firstAttempt] = await ExportAndLoadCase.exportAndLoad(context, [event]);
      expect(firstAttempt.appointmentPatchFailed).toBe(true);

      const [retry] = await ExportAndLoadCase.exportAndLoad(
        context,
        JSON.parse(JSON.stringify([firstAttempt])),
      );
      expect(retry.error).toBeUndefined();

      // The stored case now matches the source, so a third attempt sees no field difference. Only a
      // cleared flag stops it from reporting a patch failure that the retry already fixed.
      getSyncedCaseSpy.mockResolvedValue(updatedCase);
      const [thirdAttempt] = await ExportAndLoadCase.exportAndLoad(
        context,
        JSON.parse(JSON.stringify([retry])),
      );
      expect(thirdAttempt.error).toBeUndefined();
    });

    test('should report a stale appointment patch for a flagged event with no field difference', async () => {
      const { updatedCase } = buildFieldChangeCases();
      const event = mockCaseSyncEvent({ caseId: '081-24-12345', appointmentPatchFailed: true });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        updatedCase as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(updatedCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(null);
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
      const warnSpy = vi.spyOn(context.logger, 'warn');

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.error).toEqual(
        expect.objectContaining({
          message: expect.stringMatching(
            /was synced, but its appointment case fields were not updated/,
          ),
        }),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        'EXPORT-AND-LOAD',
        expect.stringContaining('081-24-12345'),
      );
    });

    test('should keep an earlier patch failure when the appointment patch itself fails transiently', async () => {
      const { originalCase, updatedCase } = buildFieldChangeCases();
      const event = mockCaseSyncEvent({ caseId: '081-24-12345', appointmentPatchFailed: true });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        updatedCase as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
      vi.spyOn(MockMongoRepository.prototype, 'findSyncedCaseByDxtrId').mockResolvedValue(null);
      vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields').mockRejectedValue(
        new TooManyRequestsError('TEST'),
      );
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      await expect(ExportAndLoadCase.exportAndLoad(context, [event])).rejects.toThrow(
        TooManyRequestsError,
      );

      expect(event.appointmentPatchFailed).toBe(true);
    });

    test('should clear an error left on the event by an earlier attempt', async () => {
      const { originalCase, updatedCase } = buildFieldChangeCases();
      const event = mockCaseSyncEvent({
        caseId: '081-24-12345',
        error: new Error('Left over from an earlier attempt'),
      });

      vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
        updatedCase as unknown as CaseDetail,
      );
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
      vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

      const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);

      expect(result.error).toBeUndefined();
    });

    describe('when detection throws on an unrecognized DXTR chapter', () => {
      async function syncWithInvalidChapter(event: CaseSyncEvent): Promise<CaseSyncEvent> {
        const { originalCase, updatedCase } = buildFieldChangeCases();

        vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue({
          ...updatedCase,
          chapter: 'AC',
        } as unknown as CaseDetail);
        vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(originalCase);
        vi.spyOn(MockMongoRepository.prototype, 'updateCaseFields').mockResolvedValue();
        vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();

        const [result] = await ExportAndLoadCase.exportAndLoad(context, [event]);
        return result;
      }

      test('should keep the chapter error and flag the appointment patch as failed', async () => {
        const warnSpy = vi.spyOn(context.logger, 'warn');
        const result = await syncWithInvalidChapter(mockCaseSyncEvent({ caseId: '081-24-12345' }));

        expect(warnSpy).not.toHaveBeenCalledWith(
          'EXPORT-AND-LOAD',
          expect.stringMatching(/earlier attempt/),
        );
        expect(result.appointmentPatchFailed).toBe(true);
        expect((result.error as CamsError).message).toContain('Invalid DXTR chapter value');
        expect((result.error as CamsError).status).toBe(HttpStatusCodes.BAD_REQUEST);
      });

      test('should keep the chapter error when the event already carries a patch failure', async () => {
        const result = await syncWithInvalidChapter(
          mockCaseSyncEvent({ caseId: '081-24-12345', appointmentPatchFailed: true }),
        );

        expect((result.error as CamsError).message).toContain('Invalid DXTR chapter value');
        expect((result.error as CamsError).status).toBe(HttpStatusCodes.BAD_REQUEST);
      });
    });
  });
});

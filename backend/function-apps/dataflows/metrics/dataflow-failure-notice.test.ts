import { vi } from 'vitest';
import { app, InvocationContext, Timer } from '@azure/functions';
import DataflowFailureNotice, { isNoticeHour, timerTrigger } from './dataflow-failure-notice';
import { DataflowFailureNoticeUseCase } from '../../../lib/use-cases/dataflows/dataflow-failure-notice/dataflow-failure-notice.use-case';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import * as ContextCreator from '../../azure/application-context-creator';
import * as DataflowTelemetry from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import * as AzureFunctions from '../../azure/functions';
import ModuleNames from '../module-names';
import { buildFunctionName } from '../dataflows-common';

describe('dataflow-failure-notice timerTrigger', () => {
  let invocationContext: InvocationContext;
  let mockTrace: object;

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-01T15:00:00Z'));

    const appContext = await createMockApplicationContext();
    mockTrace = { startTime: Date.now(), instanceId: 'test-trace-id' };

    vi.spyOn(appContext.observability, 'startTrace').mockReturnValue(mockTrace as never);
    vi.spyOn(ContextCreator.default, 'getApplicationContext').mockResolvedValue(appContext);
    vi.spyOn(DataflowTelemetry, 'completeDataflowTrace').mockReturnValue(undefined);
    vi.spyOn(AzureFunctions, 'toAzureError').mockReturnValue({} as never);

    invocationContext = {
      invocationId: 'test-invocation-id',
      functionName: 'dataflow-failure-notice-timerTrigger',
      extraOutputs: { set: vi.fn(), get: vi.fn() },
      log: vi.fn(),
    } as unknown as InvocationContext;
  });

  test('does nothing on the run that is not at 10:00 AM Central', async () => {
    vi.setSystemTime(new Date('2026-07-01T16:00:00Z'));
    const run = vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run');

    await timerTrigger({} as Timer, invocationContext);

    expect(run).not.toHaveBeenCalled();
    expect(DataflowTelemetry.completeDataflowTrace).not.toHaveBeenCalled();
  });

  test('traces a sent notice as written documents', async () => {
    vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockResolvedValue({
      outcome: 'sent',
      messages: 3,
      undeleted: 0,
    });

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({
        documentsWritten: 3,
        documentsFailed: 0,
        success: true,
        details: { outcome: 'sent' },
      }),
    );
    expect(AzureFunctions.toAzureError).not.toHaveBeenCalled();
  });

  test('traces a failed send as failed documents', async () => {
    vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockResolvedValue({
      outcome: 'send-failed',
      messages: 2,
      undeleted: 0,
    });

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({
        documentsWritten: 0,
        documentsFailed: 2,
        success: false,
      }),
    );
  });

  test('counts messages whose queue delete failed toward documents failed, and the run as unsuccessful', async () => {
    vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockResolvedValue({
      outcome: 'sent',
      messages: 3,
      undeleted: 2,
    });

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({
        documentsWritten: 3,
        documentsFailed: 2,
        success: false,
      }),
    );
  });

  test('traces a failed queue listing as an unsuccessful run with no documents', async () => {
    vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockResolvedValue({
      outcome: 'list-failed',
      messages: 0,
      undeleted: 0,
    });

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({
        documentsWritten: 0,
        documentsFailed: 0,
        success: false,
      }),
    );
  });

  test.each(['disabled', 'not-configured'] as const)(
    'neither logs nor traces a %s run',
    async (outcome) => {
      vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockResolvedValue({
        outcome,
        messages: 0,
        undeleted: 0,
      });

      await timerTrigger({} as Timer, invocationContext);

      expect(DataflowTelemetry.completeDataflowTrace).not.toHaveBeenCalled();
    },
  );

  test('traces a configuration error as unsuccessful', async () => {
    vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockResolvedValue({
      outcome: 'invalid-url',
      messages: 0,
      undeleted: 0,
    });

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({ success: false, error: 'invalid-url' }),
    );
  });

  test('traces an unexpected error, logs it, and rethrows so the host records the failed run', async () => {
    const failure = new Error('state store unavailable');
    vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockRejectedValue(failure);

    await expect(timerTrigger({} as Timer, invocationContext)).rejects.toBe(failure);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({ success: false, error: 'state store unavailable' }),
    );
    expect(AzureFunctions.toAzureError).toHaveBeenCalledWith(
      expect.any(Object),
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      failure,
    );
  });

  test.each([
    {
      outcome: 'sent',
      messages: 3,
      expected: {
        documentsWritten: 3,
        documentsFailed: 0,
        success: true,
        details: { outcome: 'sent' },
      },
    },
    {
      outcome: 'send-failed',
      messages: 2,
      expected: {
        documentsWritten: 0,
        documentsFailed: 2,
        success: false,
        details: { outcome: 'send-failed' },
      },
    },
    {
      outcome: 'capture-failed',
      messages: 2,
      expected: {
        documentsWritten: 0,
        documentsFailed: 2,
        success: false,
        details: { outcome: 'capture-failed' },
      },
    },
    {
      outcome: 'read-failed',
      messages: 2,
      expected: {
        documentsWritten: 2,
        documentsFailed: 0,
        success: false,
        details: { outcome: 'read-failed' },
      },
    },
    {
      outcome: 'invalid-url',
      messages: 0,
      expected: {
        documentsWritten: 0,
        documentsFailed: 0,
        success: false,
        details: { outcome: 'invalid-url' },
        error: 'invalid-url',
      },
    },
    {
      outcome: 'empty',
      messages: 0,
      expected: {
        documentsWritten: 0,
        documentsFailed: 0,
        success: true,
        details: { outcome: 'empty' },
      },
    },
  ] as const)('traces a $outcome outcome exactly', async ({ outcome, messages, expected }) => {
    vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockResolvedValue({
      outcome,
      messages,
      undeleted: 0,
    } as never);

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      'timerTrigger',
      expect.any(Object),
      expected,
    );
  });

  test('records a non-Error rejection as its string form and still rethrows it', async () => {
    vi.spyOn(DataflowFailureNoticeUseCase.prototype, 'run').mockRejectedValue('plain failure');

    await expect(timerTrigger({} as Timer, invocationContext)).rejects.toBe('plain failure');

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DATAFLOW_FAILURE_NOTICE,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({ success: false, error: 'plain failure' }),
    );
  });

  test('registers the timer with a literal schedule and this handler', () => {
    const timer = vi.spyOn(app, 'timer').mockReturnValue(undefined as never);

    DataflowFailureNotice.setup();

    expect(timer).toHaveBeenCalledWith(
      buildFunctionName(ModuleNames.DATAFLOW_FAILURE_NOTICE, 'timerTrigger'),
      { schedule: '0 0 15,16 * * *', handler: timerTrigger },
    );
  });
});

describe('isNoticeHour', () => {
  test.each([
    { instant: '2026-07-01T15:00:00Z', expected: true, label: 'summer 15:00 UTC is 10:00 CDT' },
    { instant: '2026-07-01T16:00:00Z', expected: false, label: 'summer 16:00 UTC is 11:00 CDT' },
    { instant: '2026-01-15T16:00:00Z', expected: true, label: 'winter 16:00 UTC is 10:00 CST' },
    { instant: '2026-01-15T15:00:00Z', expected: false, label: 'winter 15:00 UTC is 9:00 CST' },
    { instant: '2026-03-08T15:00:00Z', expected: true, label: 'spring-forward day, 15:00 UTC' },
    { instant: '2026-03-08T16:00:00Z', expected: false, label: 'spring-forward day, 16:00 UTC' },
    { instant: '2026-11-01T15:00:00Z', expected: false, label: 'fall-back day, 15:00 UTC' },
    { instant: '2026-11-01T16:00:00Z', expected: true, label: 'fall-back day, 16:00 UTC' },
    {
      instant: '2026-07-01T14:59:59.900Z',
      expected: true,
      label: 'fired early: 09:59:59 CDT rounds to 10:00',
    },
    {
      instant: '2026-07-01T15:29:59Z',
      expected: true,
      label: 'fired up to 30 minutes late: 10:29 CDT rounds to 10:00',
    },
    {
      instant: '2026-07-01T15:30:00Z',
      expected: false,
      label: 'half past 10:00 CDT rounds to 11:00',
    },
  ])('$label', ({ instant, expected }) => {
    expect(isNoticeHour(new Date(instant))).toBe(expected);
  });
});

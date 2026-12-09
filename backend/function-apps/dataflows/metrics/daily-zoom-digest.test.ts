import { vi } from 'vitest';
import { InvocationContext, Timer } from '@azure/functions';
import { timerTrigger } from './daily-zoom-digest';
import { DailyZoomDigestUseCase } from '../../../lib/use-cases/dataflows/daily-zoom-digest';
import { TooManyRequestsError } from '../../../lib/common-errors/too-many-requests-error';
import { CamsError } from '../../../lib/common-errors/cams-error';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import * as ContextCreator from '../../azure/application-context-creator';
import * as DataflowTelemetry from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import * as AzureFunctions from '../../azure/functions';
import ModuleNames from '../module-names';

describe('daily-zoom-digest timerTrigger', () => {
  let invocationContext: InvocationContext;
  let mockTrace: object;

  beforeEach(async () => {
    vi.restoreAllMocks();

    const appContext = await createMockApplicationContext();
    mockTrace = { startTime: Date.now(), instanceId: 'test-trace-id' };

    vi.spyOn(appContext.observability, 'startTrace').mockReturnValue(mockTrace as never);
    vi.spyOn(ContextCreator.default, 'getApplicationContext').mockResolvedValue(appContext);
    vi.spyOn(DataflowTelemetry, 'completeDataflowTrace').mockReturnValue(undefined);
    vi.spyOn(AzureFunctions, 'toAzureError').mockReturnValue({} as never);

    invocationContext = {
      invocationId: 'test-invocation-id',
      functionName: 'daily-zoom-digest-timerTrigger',
      extraOutputs: { set: vi.fn(), get: vi.fn() },
      log: vi.fn(),
    } as unknown as InvocationContext;
  });

  test('traces success with the run summary', async () => {
    vi.spyOn(DailyZoomDigestUseCase.prototype, 'run').mockResolvedValue({
      daysProcessed: ['2026-12-07'],
      sent: 3,
      failed: 0,
    });

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DAILY_ZOOM_DIGEST,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({
        documentsWritten: 3,
        documentsFailed: 0,
        success: true,
        details: { daysProcessed: '2026-12-07' },
      }),
    );
    expect(AzureFunctions.toAzureError).not.toHaveBeenCalled();
  });

  test('traces failure when some digests could not be sent', async () => {
    vi.spyOn(DailyZoomDigestUseCase.prototype, 'run').mockResolvedValue({
      daysProcessed: [],
      sent: 1,
      failed: 1,
    });

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DAILY_ZOOM_DIGEST,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({ documentsFailed: 1, success: false }),
    );
  });

  test('a 429 skips the run until the next firing without throwing', async () => {
    vi.spyOn(DailyZoomDigestUseCase.prototype, 'run').mockRejectedValue(
      new TooManyRequestsError(ModuleNames.DAILY_ZOOM_DIGEST, { message: 'Rate limited' }),
    );

    await expect(timerTrigger({} as Timer, invocationContext)).resolves.toBeUndefined();

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DAILY_ZOOM_DIGEST,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({ success: false, error: 'rate-limited' }),
    );
    expect(AzureFunctions.toAzureError).not.toHaveBeenCalled();
  });

  test('other errors trace failure and are logged', async () => {
    const error = new CamsError(ModuleNames.DAILY_ZOOM_DIGEST, { message: 'Something broke' });
    vi.spyOn(DailyZoomDigestUseCase.prototype, 'run').mockRejectedValue(error);

    await timerTrigger({} as Timer, invocationContext);

    expect(DataflowTelemetry.completeDataflowTrace).toHaveBeenCalledWith(
      expect.any(Object),
      mockTrace,
      ModuleNames.DAILY_ZOOM_DIGEST,
      'timerTrigger',
      expect.any(Object),
      expect.objectContaining({ success: false, error: 'Something broke' }),
    );
    expect(AzureFunctions.toAzureError).toHaveBeenCalledWith(
      expect.any(Object),
      ModuleNames.DAILY_ZOOM_DIGEST,
      error,
    );
  });
});

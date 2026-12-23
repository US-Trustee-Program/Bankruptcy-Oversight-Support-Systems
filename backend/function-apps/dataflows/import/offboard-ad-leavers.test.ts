import { describe, test, expect, vi } from 'vitest';
import { InvocationContext, Timer } from '@azure/functions';
import * as DataflowTelemetry from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import * as AzureFunctions from '../../azure/functions';
import { UserAccessUseCase } from '../../../lib/use-cases/user-access/user-access';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: 'offboard-ad-leavers',
    log: vi.fn(),
  }) as unknown as InvocationContext;

async function runTimer() {
  const { timerTrigger } = await import('./offboard-ad-leavers');
  return timerTrigger(null as unknown as Timer, makeInvocationContext());
}

describe('offboard-ad-leavers timerTrigger', () => {
  test('should call UserAccessUseCase.offboardAdLeavers once and report success telemetry', async () => {
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );
    const offboardSpy = vi
      .spyOn(UserAccessUseCase.prototype, 'offboardAdLeavers')
      .mockResolvedValue({
        departedUserIds: ['user-1', 'user-2', 'user-3'],
        permissionsRemoved: 5,
        superUsersKept: 1,
        permissionsFailed: 2,
      });
    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await runTimer();

    expect(offboardSpy).toHaveBeenCalledTimes(1);
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('OFFBOARD-AD-LEAVERS'),
      'timerTrigger',
      expect.anything(),
      expect.objectContaining({
        success: true,
        documentsWritten: 5,
        documentsFailed: 2,
        additionalMetrics: [
          { name: 'DepartedUsers', value: 3 },
          { name: 'SuperUsersKept', value: 1 },
        ],
      }),
    );
  });

  test('should catch a use-case error, report failure telemetry and report it via toAzureError, not throw', async () => {
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );
    const error = new Error('cosmos unavailable');
    vi.spyOn(UserAccessUseCase.prototype, 'offboardAdLeavers').mockRejectedValue(error);
    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');
    vi.spyOn(AzureFunctions, 'toAzureError').mockReturnValue({} as never);

    await expect(runTimer()).resolves.toBeUndefined();

    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('OFFBOARD-AD-LEAVERS'),
      'timerTrigger',
      expect.anything(),
      expect.objectContaining({
        success: false,
        error: 'cosmos unavailable',
        documentsWritten: 0,
        documentsFailed: 0,
      }),
    );
    expect(AzureFunctions.toAzureError).toHaveBeenCalledWith(
      expect.anything(),
      'OFFBOARD-AD-LEAVERS',
      error,
    );
  });
});

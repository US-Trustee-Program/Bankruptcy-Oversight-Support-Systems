import { describe, test, expect, vi, beforeEach } from 'vitest';
import { InvocationContext } from '@azure/functions';
import * as DataflowTelemetry from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: 'handle-missed-division-changes',
    extraOutputs: new Map(),
    log: vi.fn(),
  }) as unknown as InvocationContext;

describe('handle-missed-division-changes handleCheckPoison', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(DataflowTelemetry, 'completeDataflowTrace').mockReturnValue(undefined);
  });

  test('logs only the case ID, not the message payload', async () => {
    const { handleCheckPoison } = await import('./handle-missed-division-changes');
    const invocationContext = makeInvocationContext();
    const mockContext = await createMockApplicationContext();
    const logSpy = vi.spyOn(mockContext.logger, 'error');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    const message = {
      caseId: '081-24-00001',
      bCase: { debtorName: 'PRIVATE DEBTOR', taxId: '12-3456789' },
    };

    await handleCheckPoison(message, invocationContext);

    expect(logSpy).toHaveBeenCalledWith(
      'HANDLE-MISSED-DIVISION-CHANGES',
      'Poison message on check queue, case ID: 081-24-00001',
    );
    const allLoggedText = logSpy.mock.calls.map((call) => JSON.stringify(call)).join(' ');
    expect(allLoggedText).not.toContain('PRIVATE DEBTOR');
    expect(allLoggedText).not.toContain('12-3456789');
  });

  test.each([
    { description: 'message is null', message: null },
    { description: 'message is missing caseId', message: { unexpected: 'shape' } },
  ])('logs "unknown" case ID when $description', async ({ message }) => {
    const { handleCheckPoison } = await import('./handle-missed-division-changes');
    const invocationContext = makeInvocationContext();
    const mockContext = await createMockApplicationContext();
    const logSpy = vi.spyOn(mockContext.logger, 'error');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleCheckPoison(message as unknown as Record<string, unknown>, invocationContext);

    expect(logSpy).toHaveBeenCalledWith(
      'HANDLE-MISSED-DIVISION-CHANGES',
      'Poison message on check queue, case ID: unknown',
    );
  });
});

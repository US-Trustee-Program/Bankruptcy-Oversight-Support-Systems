import { describe, test, expect, vi, beforeEach } from 'vitest';
import { InvocationContext } from '@azure/functions';
import * as DataflowTelemetry from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import { CamsError } from '../../../lib/common-errors/cams-error';

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: 'handle-missed-division-changes',
    extraOutputs: new Map(),
    log: vi.fn(),
  }) as unknown as InvocationContext;

const dlqRecordsOf = (invocationContext: InvocationContext): unknown[] => {
  const outputs = Array.from(
    (invocationContext.extraOutputs as unknown as Map<{ queueName: string }, unknown>).entries(),
  );
  const dlqOutput = outputs.find(([key]) => key.queueName?.includes('dlq'));
  return (dlqOutput?.[1] as unknown[]) ?? [];
};

describe('handle-missed-division-changes handleCheckPoison', () => {
  let telemetrySpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace').mockReturnValue(undefined);
  });

  test('logs only the case ID, writes to DLQ, and traces an unsuccessful run', async () => {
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

    expect(dlqRecordsOf(invocationContext)).toEqual([
      {
        type: 'QUEUE_ERROR',
        module: 'HANDLE-MISSED-DIVISION-CHANGES',
        activityName: 'handleCheckPoison',
        error: expect.any(CamsError),
      },
    ]);

    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'HANDLE-MISSED-DIVISION-CHANGES',
      'handleCheckPoison',
      expect.anything(),
      { documentsWritten: 0, documentsFailed: 1, success: false, error: 'poison-message' },
    );
  });

  test.each([
    { description: 'message is null', message: null, expected: 'unknown' },
    {
      description: 'message is missing caseId',
      message: { unexpected: 'shape' },
      expected: 'unknown',
    },
    { description: 'caseId is an empty string', message: { caseId: '' }, expected: 'unknown' },
    { description: 'caseId is not a string', message: { caseId: 12345 }, expected: 'invalid' },
    {
      description: 'caseId holds a name and tax ID',
      message: { caseId: 'PRIVATE DEBTOR 12-3456789' },
      expected: 'invalid',
    },
  ])('logs the expected case ID when $description', async ({ message, expected }) => {
    const { handleCheckPoison } = await import('./handle-missed-division-changes');
    const invocationContext = makeInvocationContext();
    const mockContext = await createMockApplicationContext();
    const logSpy = vi.spyOn(mockContext.logger, 'error');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleCheckPoison(message as unknown as Record<string, unknown>, invocationContext);

    expect(logSpy).toHaveBeenCalledWith(
      'HANDLE-MISSED-DIVISION-CHANGES',
      `Poison message on check queue, case ID: ${expected}`,
    );
  });
});

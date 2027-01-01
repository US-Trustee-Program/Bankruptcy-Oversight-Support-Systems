import { describe, test, expect, vi, MockInstance } from 'vitest';
import { app, InvocationContext } from '@azure/functions';
import { CamsError } from '../../../lib/common-errors/cams-error';
import { buildQueueError } from '../../../lib/use-cases/dataflows/queue-types';
import ModuleNames from '../module-names';
import BackfillCaseAppointmentDatesDataflow, {
  handleError,
} from './backfill-case-appointment-dates';

const MODULE_NAME = ModuleNames.BACKFILL_CASE_APPOINTMENT_DATES;

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: MODULE_NAME,
    extraOutputs: new Map(),
    log: vi.fn(),
  }) as unknown as InvocationContext;

const outputsOf = (invocationContext: InvocationContext) =>
  Array.from(
    (invocationContext.extraOutputs as unknown as Map<{ queueName: string }, unknown>).entries(),
  );

describe('backfill-case-appointment-dates handleError', () => {
  test('routes a QueueError to HARD_STOP keeping its root cause and does not queue it for retry', async () => {
    const queueError = JSON.parse(
      JSON.stringify({
        ...buildQueueError(
          new CamsError('TEST', { message: 'root cause' }),
          MODULE_NAME,
          `${MODULE_NAME}-handlePage`,
        ),
        correlationId: 'cursor-1',
        retryCount: 10,
        message: { _id: 'appointment-1', caseId: '001-25-00001' },
      }),
    );
    const expected = structuredClone(queueError);
    const invocationContext = makeInvocationContext();

    await handleError(queueError, invocationContext);

    const outputs = outputsOf(invocationContext);
    const hardStopOutput = outputs.find(([key]) => key.queueName?.includes('hard-stop'));
    expect(hardStopOutput?.[1]).toEqual([expected]);
    const retryOutput = outputs.find(([key]) => key.queueName?.includes('retry'));
    expect(retryOutput).toBeUndefined();
    expect(invocationContext.log).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.stringMatching(
          new RegExp(
            `^\\[ERROR\\].*Queue error from ${MODULE_NAME} ${MODULE_NAME}-handlePage: root cause`,
          ),
        ),
      ]),
    );
  });

  test('queues a per-item failure for retry without writing it to HARD_STOP', async () => {
    const event = {
      _id: 'appointment-1',
      caseId: '001-25-00001',
      lastErrorMessage: 'transient failure',
    } as unknown as Parameters<typeof handleError>[0];
    const invocationContext = makeInvocationContext();

    await handleError(event, invocationContext);

    const outputs = outputsOf(invocationContext);
    const retryOutput = outputs.find(([key]) => key.queueName?.includes('retry'));
    expect(retryOutput?.[1]).toEqual([event]);
    const hardStopOutput = outputs.find(([key]) => key.queueName?.includes('hard-stop'));
    expect(hardStopOutput).toBeUndefined();
  });
});

describe('backfill-case-appointment-dates setup', () => {
  test('registers handleError with RETRY and HARD_STOP as extra outputs', () => {
    const storageQueue: MockInstance = vi.spyOn(app, 'storageQueue').mockImplementation(() => {});

    BackfillCaseAppointmentDatesDataflow.setup();

    const handleErrorCall = storageQueue.mock.calls.find(([name]) =>
      String(name).includes('handleError'),
    );
    expect(handleErrorCall).toBeDefined();
    const options = handleErrorCall?.[1] as { handler: unknown; extraOutputs: unknown[] };
    expect(options.handler).toBe(handleError);
    expect(options.extraOutputs).toEqual([
      expect.objectContaining({ queueName: expect.stringContaining('retry') }),
      expect.objectContaining({ queueName: expect.stringContaining('hard-stop') }),
    ]);
  });
});

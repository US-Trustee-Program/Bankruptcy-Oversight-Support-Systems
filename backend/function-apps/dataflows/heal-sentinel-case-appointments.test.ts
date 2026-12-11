import { describe, test, expect, vi, beforeEach } from 'vitest';
import { InvocationContext } from '@azure/functions';
import * as DataflowTelemetry from '../../lib/use-cases/dataflows/dataflow-telemetry';
import * as InvocationBudget from '../../lib/use-cases/dataflows/invocation-budget';
import { TooManyRequestsError } from '../../lib/common-errors/too-many-requests-error';
import { StorageQueueHumbleObject } from '../../lib/humble-objects/storage-queue-humble';
import ApplicationContextCreator from '../azure/application-context-creator';
import { createMockApplicationContext } from '../../lib/testing/testing-utilities';
import { ApplicationContext } from '../../lib/adapters/types/basic';
import HealSentinelCaseAppointmentsUseCase from '../../lib/use-cases/dataflows/heal-sentinel-case-appointments';
import { handleHeal } from './heal-sentinel-case-appointments';

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: 'heal-sentinel-case-appointments',
    extraOutputs: new Map(),
    log: vi.fn(),
  }) as unknown as InvocationContext;

type HealPageResult = Awaited<ReturnType<HealSentinelCaseAppointmentsUseCase['healPage']>>;

const pageResult = (overrides: Partial<HealPageResult> = {}): HealPageResult => ({
  documentsWritten: 1,
  documentsFailed: 0,
  pageSize: 1,
  nextLastId: 'mongo-next',
  ...overrides,
});

const emptyPage = (): HealPageResult =>
  pageResult({ documentsWritten: 0, pageSize: 0, nextLastId: null });

// handleHeal owns only the queue mechanics (cursor continuation, rate-limit retry, telemetry); the
// healing rules are tested in lib/use-cases/dataflows/heal-sentinel-case-appointments.test.ts, so
// healPage is stubbed here. One invocation pages through the sentinels until a page comes back
// empty or the invocation time budget runs out; only the budget case requeues a continuation.
describe('heal-sentinel-case-appointments handleHeal', () => {
  let mockContext: ApplicationContext;
  let healPageSpy: ReturnType<typeof vi.spyOn>;
  let mockSendMessage: ReturnType<typeof vi.fn>;
  let fromConnectionStringSpy: ReturnType<typeof vi.spyOn>;
  let telemetrySpy: ReturnType<typeof vi.spyOn>;

  const traceWith = (result: Record<string, unknown>) =>
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'HEAL-SENTINEL-CASE-APPOINTMENTS',
      'handleHeal',
      expect.anything(),
      expect.objectContaining(result),
    );

  beforeEach(async () => {
    vi.restoreAllMocks();
    process.env.AzureWebJobsDataflowsStorage = 'DefaultEndpointsProtocol=https://test';
    mockContext = await createMockApplicationContext();
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);
    healPageSpy = vi
      .spyOn(HealSentinelCaseAppointmentsUseCase.prototype, 'healPage')
      .mockResolvedValue(emptyPage());
    vi.spyOn(InvocationBudget, 'shouldEscape').mockReturnValue(false);
    mockSendMessage = vi.fn().mockResolvedValue(undefined);
    fromConnectionStringSpy = vi
      .spyOn(StorageQueueHumbleObject, 'fromConnectionString')
      .mockReturnValue({ sendMessage: mockSendMessage } as unknown as StorageQueueHumbleObject);
    telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');
  });

  test.each([
    ['the first page (no lastId)', {}, null],
    ['a continuation (lastId from the prior invocation)', { lastId: 'mongo-prev' }, 'mongo-prev'],
  ])('starts at the cursor with a page size of 500 on %s', async (_label, message, cursor) => {
    await handleHeal(message, makeInvocationContext());

    expect(healPageSpy).toHaveBeenCalledWith(cursor, 500);
  });

  test('keeps paging within one invocation, each page from the prior page cursor, until a page is empty', async () => {
    healPageSpy
      .mockResolvedValueOnce(
        pageResult({ documentsWritten: 3, documentsFailed: 1, pageSize: 4, nextLastId: 'c1' }),
      )
      .mockResolvedValueOnce(
        pageResult({ documentsWritten: 2, documentsFailed: 0, pageSize: 2, nextLastId: 'c2' }),
      )
      .mockResolvedValueOnce(emptyPage());

    await handleHeal({}, makeInvocationContext());

    expect(healPageSpy.mock.calls).toEqual([
      [null, 500],
      ['c1', 500],
      ['c2', 500],
    ]);
    expect(mockSendMessage).not.toHaveBeenCalled();
    traceWith({ success: true, documentsWritten: 5, documentsFailed: 1 });
  });

  test('the time budget ends the run after the current page and requeues a continuation carrying only the cursor', async () => {
    // handleRateLimitRetry sets retryCount/firstAttemptAt on a requeued message; carrying them
    // into continuations would shorten the retry budget of every later invocation.
    healPageSpy.mockResolvedValue(pageResult({ nextLastId: 'c1' }));
    vi.spyOn(InvocationBudget, 'shouldEscape').mockReturnValue(true);

    await handleHeal(
      { lastId: 'mongo-prev', retryCount: 2, firstAttemptAt: '2026-11-09T00:00:00.000Z' },
      makeInvocationContext(),
    );

    expect(healPageSpy).toHaveBeenCalledTimes(1);
    expect(fromConnectionStringSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('heal-sentinel-case-appointments'),
    );
    expect(mockSendMessage).toHaveBeenCalledWith(JSON.stringify({ lastId: 'c1' }));
    traceWith({
      success: true,
      documentsWritten: 1,
      details: expect.objectContaining({ continuationQueued: 'true', pagesProcessed: '1' }),
    });
  });

  test('the budget check allows for the slowest page so far, not just the latest', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      const pageTakes = (ms: number, result: HealPageResult) => async () => {
        vi.setSystemTime(Date.now() + ms);
        return result;
      };
      healPageSpy
        .mockImplementationOnce(pageTakes(100, pageResult({ nextLastId: 'c1' })))
        .mockImplementationOnce(pageTakes(300, pageResult({ nextLastId: 'c2' })))
        .mockImplementationOnce(pageTakes(200, pageResult({ nextLastId: 'c3' })))
        .mockImplementationOnce(pageTakes(50, emptyPage()));
      const shouldEscapeSpy = vi.spyOn(InvocationBudget, 'shouldEscape').mockReturnValue(false);

      await handleHeal({}, makeInvocationContext());

      expect(
        shouldEscapeSpy.mock.calls.map(([, budgetMs, nextPageCostMs]) => [
          budgetMs,
          nextPageCostMs,
        ]),
      ).toEqual([
        [InvocationBudget.DEFAULT_INVOCATION_BUDGET_MS, 100],
        [InvocationBudget.DEFAULT_INVOCATION_BUDGET_MS, 300],
        [InvocationBudget.DEFAULT_INVOCATION_BUDGET_MS, 300],
      ]);
      // The budget clock starts when the invocation starts (fake clock at 0), not at each check.
      expect(shouldEscapeSpy.mock.calls.map(([startedAt]) => startedAt)).toEqual([0, 0, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('an empty first page ends the run with no continuation', async () => {
    await handleHeal({}, makeInvocationContext());

    expect(mockSendMessage).not.toHaveBeenCalled();
    traceWith({ success: true, documentsWritten: 0, documentsFailed: 0 });
  });

  test('a 429 on the first page requeues the same message with an incremented retryCount and a rate-limited trace', async () => {
    healPageSpy.mockRejectedValue(new TooManyRequestsError('HEAL-SENTINEL-CASE-APPOINTMENTS'));

    await handleHeal({ lastId: 'mongo-prev', retryCount: 0 }, makeInvocationContext());

    expect(JSON.parse(mockSendMessage.mock.calls[0][0])).toEqual(
      expect.objectContaining({ lastId: 'mongo-prev', retryCount: 1 }),
    );
    traceWith({ success: false, error: 'rate-limited-requeued' });
  });

  test('a 429 after earlier pages resumes from the last completed page with a fresh retry budget', async () => {
    healPageSpy
      .mockResolvedValueOnce(
        pageResult({ documentsWritten: 3, documentsFailed: 1, pageSize: 4, nextLastId: 'c1' }),
      )
      .mockRejectedValueOnce(new TooManyRequestsError('HEAL-SENTINEL-CASE-APPOINTMENTS'));

    await handleHeal(
      { lastId: 'mongo-prev', retryCount: 4, firstAttemptAt: '2026-11-09T00:00:00.000Z' },
      makeInvocationContext(),
    );

    const requeued = JSON.parse(mockSendMessage.mock.calls[0][0]);
    expect(requeued.lastId).toBe('c1');
    expect(requeued.retryCount).toBe(1);
    expect(requeued.firstAttemptAt).not.toBe('2026-11-09T00:00:00.000Z');
    // Work finished before the 429 still shows in the trace.
    traceWith({
      success: false,
      documentsWritten: 3,
      documentsFailed: 1,
      error: 'rate-limited-requeued',
    });
  });

  test('routes to the DLQ when the retry limit is exhausted', async () => {
    healPageSpy.mockRejectedValue(new TooManyRequestsError('HEAL-SENTINEL-CASE-APPOINTMENTS'));
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');

    await handleHeal({ retryCount: 10 }, makeInvocationContext());

    expect(extraOutputsSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('dlq') }),
      expect.anything(),
    );
    traceWith({ success: false, documentsFailed: 1, error: 'rate-limit-retry-exhausted' });
  });

  test('rethrows non-rate-limit errors', async () => {
    healPageSpy.mockRejectedValue(new Error('boom'));

    await expect(handleHeal({}, makeInvocationContext())).rejects.toThrow('boom');
  });

  test('throws when AzureWebJobsDataflowsStorage is not configured', async () => {
    delete process.env.AzureWebJobsDataflowsStorage;

    await expect(handleHeal({}, makeInvocationContext())).rejects.toThrow(
      'Missing required environment variable: AzureWebJobsDataflowsStorage',
    );
  });
});

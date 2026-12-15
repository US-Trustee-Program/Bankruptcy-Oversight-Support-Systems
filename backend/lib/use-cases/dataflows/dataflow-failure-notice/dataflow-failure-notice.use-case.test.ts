import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { MockFailureNoticeGateway } from '../../../testing/mock-gateways/mock-failure-notice.gateway';
import { MockFailureQueueGateway } from '../../../testing/mock-gateways/mock-failure-queue.gateway';
import { MockMongoRepository } from '../../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../../common-errors/not-found-error';
import { FailureNoticeState } from '../../gateways.types';
import { DataflowFailureNoticeUseCase } from './dataflow-failure-notice.use-case';

const WEBHOOK_URL = 'https://hooks.slack.com/services/T000/B000/secret-token-value';
const SYNC_CASES_DLQ = 'sync-cases-dlq';
const NOW = new Date('2026-12-14T12:00:00Z');

describe('DataflowFailureNoticeUseCase', () => {
  let context: ApplicationContext;
  let queues: MockFailureQueueGateway;
  let notices: MockFailureNoticeGateway;
  let store: Map<string, FailureNoticeState>;

  beforeEach(async () => {
    context = await createMockApplicationContext();
    queues = new MockFailureQueueGateway();
    notices = new MockFailureNoticeGateway();
    store = new Map();

    vi.stubEnv('DATAFLOW_FAILURE_NOTICE_SLACK_WEBHOOK_URL', WEBHOOK_URL);
    vi.spyOn(factory, 'getFailureQueueGateway').mockReturnValue(queues);
    vi.spyOn(factory, 'getFailureNoticeGateway').mockReturnValue(notices);
    vi.spyOn(MockMongoRepository.prototype, 'read').mockImplementation(async (documentType) => {
      const state = store.get(documentType as string);
      if (!state) throw new NotFoundError('state');
      return state as never;
    });
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockImplementation(async (state) => {
      store.set((state as FailureNoticeState).documentType, state as FailureNoticeState);
      return state as never;
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test('warns and does nothing when the webhook URL is not set', async () => {
    vi.spyOn(notices, 'configStatus').mockReturnValue('not-configured');
    const warn = vi.spyOn(context.logger, 'warn');

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary).toEqual({ outcome: 'not-configured', messages: 0 });
    expect(warn).toHaveBeenCalled();
    expect(notices.sent).toEqual([]);
    expect(store.size).toBe(0);
  });

  test('logs an error and does nothing when the webhook URL is invalid', async () => {
    vi.spyOn(notices, 'configStatus').mockReturnValue('invalid');
    const error = vi.spyOn(context.logger, 'error');

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary.outcome).toBe('invalid-url');
    expect(error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('is invalid'));
    expect(notices.sent).toEqual([]);
  });

  test('logs an error and does nothing when the webhook is an unresolved Key Vault reference', async () => {
    vi.spyOn(notices, 'configStatus').mockReturnValue('unresolved-reference');
    const error = vi.spyOn(context.logger, 'error');

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary.outcome).toBe('unresolved-reference');
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('Key Vault reference unresolved'),
    );
    expect(notices.sent).toEqual([]);
  });

  test('on the first run sets each watermark to the run time and reports no backlog', async () => {
    queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-01T00:00:00Z')]);

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary).toEqual({ outcome: 'initialized', messages: 0 });
    expect(notices.sent).toEqual([]);
    const saved = store.get('DATAFLOW_FAILURE_NOTICE_STATE');
    expect(saved?.watermarks?.[SYNC_CASES_DLQ]).toBe(NOW.toISOString());
  });

  test('posts a notice for messages newer than the watermark and advances the watermark', async () => {
    store.set('DATAFLOW_FAILURE_NOTICE_STATE', {
      documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
      watermarks: { [SYNC_CASES_DLQ]: '2026-12-10T00:00:00.000Z' },
    });
    queues.seed(SYNC_CASES_DLQ, [
      new Date('2026-12-09T00:00:00Z'),
      new Date('2026-12-11T06:00:00Z'),
      new Date('2026-12-12T09:30:00Z'),
    ]);

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary).toEqual({ outcome: 'sent', messages: 2 });
    expect(notices.sent).toHaveLength(1);
    expect(notices.sent[0]).toContain('SYNC-CASES / sync-cases-dlq: 2 failed messages');
    expect(store.get('DATAFLOW_FAILURE_NOTICE_STATE')?.watermarks?.[SYNC_CASES_DLQ]).toBe(
      '2026-12-12T09:30:00.000Z',
    );
  });

  test('posts nothing when no message is new, and still saves state', async () => {
    store.set('DATAFLOW_FAILURE_NOTICE_STATE', {
      documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
      watermarks: { [SYNC_CASES_DLQ]: '2026-12-10T00:00:00.000Z' },
    });
    queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-09T00:00:00Z')]);
    const upsert = vi.spyOn(MockMongoRepository.prototype, 'upsert');

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary).toEqual({ outcome: 'empty', messages: 0 });
    expect(notices.sent).toEqual([]);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  test('leaves state unchanged when the send fails, so the next run re-reports', async () => {
    const before: FailureNoticeState = {
      documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
      watermarks: { [SYNC_CASES_DLQ]: '2026-12-10T00:00:00.000Z' },
    };
    store.set('DATAFLOW_FAILURE_NOTICE_STATE', before);
    queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-11T00:00:00Z')]);
    const sendSpy = vi
      .spyOn(notices, 'send')
      .mockResolvedValueOnce({ sent: false, reason: 'http-refused', status: 500 });
    const error = vi.spyOn(context.logger, 'error');

    const failed = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(failed).toEqual({ outcome: 'send-failed', messages: 1 });
    expect(store.get('DATAFLOW_FAILURE_NOTICE_STATE')).toEqual(before);
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('http-refused, HTTP 500'),
    );

    const retried = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(retried).toEqual({ outcome: 'sent', messages: 1 });
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  test('fails without sending or saving when the state cannot be read', async () => {
    vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValueOnce(
      new Error('Cosmos unavailable'),
    );
    queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-11T00:00:00Z')]);
    const upsert = vi.spyOn(MockMongoRepository.prototype, 'upsert');

    await expect(new DataflowFailureNoticeUseCase().run(context, NOW)).rejects.toThrow(
      'Cosmos unavailable',
    );
    expect(notices.sent).toEqual([]);
    expect(upsert).not.toHaveBeenCalled();
  });

  test('never writes the webhook URL to the logs, even when the send fails', async () => {
    store.set('DATAFLOW_FAILURE_NOTICE_STATE', {
      documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
      watermarks: { [SYNC_CASES_DLQ]: '2026-12-10T00:00:00.000Z' },
    });
    queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-11T00:00:00Z')]);
    vi.spyOn(notices, 'send').mockResolvedValueOnce({ sent: false, reason: 'network-error' });
    const logs = [
      vi.spyOn(context.logger, 'error'),
      vi.spyOn(context.logger, 'info'),
      vi.spyOn(context.logger, 'warn'),
    ];

    await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(logs[0]).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`not sent to ${notices.destination} (network-error)`),
    );
    for (const spy of logs) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('secret-token-value');
    }
  });

  test('logs the network error detail when the post timed out', async () => {
    store.set('DATAFLOW_FAILURE_NOTICE_STATE', {
      documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
      watermarks: { [SYNC_CASES_DLQ]: '2026-12-10T00:00:00.000Z' },
    });
    queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-11T00:00:00Z')]);
    vi.spyOn(notices, 'send').mockResolvedValueOnce({
      sent: false,
      reason: 'network-error',
      detail: 'timeout',
    });
    const errorSpy = vi.spyOn(context.logger, 'error');

    await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(errorSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`not sent to ${notices.destination} (network-error, timeout)`),
    );
  });
});

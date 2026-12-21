import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { MockFailureNoticeGateway } from '../../../testing/mock-gateways/mock-failure-notice.gateway';
import { MockFailureQueueGateway } from '../../../testing/mock-gateways/mock-failure-queue.gateway';
import { MockMongoRepository } from '../../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../../common-errors/not-found-error';
import { FailureNoticeState, FailureQueueMessage } from '../../gateways.types';
import {
  DataflowFailureNoticeUseCase,
  MAX_MESSAGES_PER_QUEUE,
} from './dataflow-failure-notice.use-case';

const SYNC_CASES_DLQ = 'sync-cases-dlq';
const OTHER_DLQ = 'backfill-case-appointment-dates-dlq-poison';
const STATE_KEY = 'DATAFLOW_FAILURE_NOTICE_STATE';
const LAST_FAILURE_KEY = 'DATAFLOW_FAILURE_NOTICE_LAST_FAILURE';
const SAME_SECOND = '2026-12-11T00:00:00Z';

function at(messageId: string, iso: string): FailureQueueMessage {
  return { messageId, insertedOn: new Date(iso) };
}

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

    vi.spyOn(factory, 'getFailureQueueGateway').mockReturnValue(queues);
    vi.spyOn(factory, 'getFailureNoticeGateway').mockReturnValue(notices);
    vi.spyOn(MockMongoRepository.prototype, 'read').mockImplementation(async (documentType) => {
      const state = store.get(documentType as string);
      if (!state && documentType === 'SYSTEM_CONFIG') {
        return { documentType, dataflowFailureNoticeEnabled: true } as never;
      }
      if (!state) throw new NotFoundError('state');
      return state as never;
    });
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockImplementation(async (state) => {
      store.set((state as FailureNoticeState).documentType, state as FailureNoticeState);
      return state as never;
    });
    vi.spyOn(MockMongoRepository.prototype, 'delete').mockImplementation(async (documentType) => {
      store.delete(documentType as string);
    });
  });

  test.each([{ status: 'invalid-url', outcome: 'invalid-url', text: 'is invalid' }] as const)(
    'does nothing when the webhook status is $status',
    async ({ status, outcome, text }) => {
      vi.spyOn(notices, 'configStatus').mockReturnValue(status);
      const log = vi.spyOn(context.logger, 'error');

      const summary = await new DataflowFailureNoticeUseCase().run(context);

      expect(summary).toEqual({ outcome, messages: 0 });
      expect(log).toHaveBeenCalledWith(expect.any(String), expect.stringContaining(text));
      expect(notices.sent).toEqual([]);
      expect(store.size).toBe(0);
    },
  );

  test('returns not-configured without logging when no webhook URL is saved', async () => {
    vi.spyOn(notices, 'configStatus').mockReturnValue('not-configured');
    const error = vi.spyOn(context.logger, 'error');
    const info = vi.spyOn(context.logger, 'info');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'not-configured', messages: 0 });
    expect(error).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(notices.sent).toEqual([]);
  });

  test('does nothing and reads no queues when the failure notice is disabled', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
    } as unknown as FailureNoticeState);
    vi.spyOn(notices, 'configStatus').mockReturnValue('configured');
    const scan = vi.spyOn(queues, 'scanQueue');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'disabled', messages: 0 });
    expect(notices.sent).toEqual([]);
    expect(scan).not.toHaveBeenCalled();
    expect(store.has(STATE_KEY)).toBe(false);
  });

  test('reports failures already queued when no state is stored, and records them', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND), at('b', '2026-12-12T00:00:00Z')]);

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: 2 });
    expect(notices.sent[0]).toContain('SYNC-CASES / sync-cases-dlq: 2 failed messages');
    expect(store.get(STATE_KEY)?.reported?.[SYNC_CASES_DLQ]).toEqual(['a', 'b']);
  });

  test('reports only unreported messages, including one that shares a timestamp with a reported message', async () => {
    store.set(STATE_KEY, {
      documentType: STATE_KEY,
      reported: { [SYNC_CASES_DLQ]: ['a'] },
    });
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND), at('b', SAME_SECOND)]);

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: 1 });
    expect(store.get(STATE_KEY)?.reported?.[SYNC_CASES_DLQ]).toEqual(['a', 'b']);
  });

  test('reports a message read late even when it is older than the newest reported message', async () => {
    store.set(STATE_KEY, {
      documentType: STATE_KEY,
      reported: { [SYNC_CASES_DLQ]: ['a'] },
    });
    queues.seed(SYNC_CASES_DLQ, [at('a', '2026-12-12T00:00:00Z'), at('c', '2026-12-10T00:00:00Z')]);

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: 1 });
    expect(notices.sent[0]).toContain('earliest 2026-12-10T00:00:00.000Z');
    expect(store.get(STATE_KEY)?.reported?.[SYNC_CASES_DLQ]).toEqual(['a', 'c']);
  });

  test('posts nothing, and forgets ids that are no longer queued, when every message is already reported', async () => {
    store.set(STATE_KEY, {
      documentType: STATE_KEY,
      reported: { [SYNC_CASES_DLQ]: ['a', 'b'] },
    });
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'empty', messages: 0 });
    expect(notices.sent).toEqual([]);
    expect(store.get(STATE_KEY)?.reported?.[SYNC_CASES_DLQ]).toEqual(['a']);
  });

  test('keeps the ids of an incomplete scan, so the messages it did not reach are reported later', async () => {
    const backlog = Array.from({ length: MAX_MESSAGES_PER_QUEUE + 1 }, (_, index) =>
      at(`m${index}`, new Date(Date.UTC(2026, 11, 1) + index * 1000).toISOString()),
    );
    queues.seed(SYNC_CASES_DLQ, backlog);

    const first = await new DataflowFailureNoticeUseCase().run(context);

    expect(first).toEqual({ outcome: 'sent', messages: MAX_MESSAGES_PER_QUEUE });
    expect(store.get(STATE_KEY)?.reported?.[SYNC_CASES_DLQ]).toHaveLength(MAX_MESSAGES_PER_QUEUE);

    queues.seed(SYNC_CASES_DLQ, backlog.slice(MAX_MESSAGES_PER_QUEUE));

    const second = await new DataflowFailureNoticeUseCase().run(context);

    expect(second).toEqual({ outcome: 'sent', messages: 1 });
    expect(notices.sent[1]).toContain('1 failed messages');
  });

  test('leaves state unchanged when the send fails, so the next run re-reports', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);
    const sendSpy = vi
      .spyOn(notices, 'send')
      .mockResolvedValueOnce({ sent: false, reason: 'http-refused', status: 500 });
    const upsert = vi.spyOn(MockMongoRepository.prototype, 'upsert');
    const error = vi.spyOn(context.logger, 'error');

    const failed = await new DataflowFailureNoticeUseCase().run(context);

    expect(failed).toEqual({ outcome: 'send-failed', messages: 1 });
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        documentType: 'DATAFLOW_FAILURE_NOTICE_LAST_FAILURE',
        reason: 'http-refused, HTTP 500',
      }),
    );
    expect(store.get(STATE_KEY)).toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(
        `not sent to ${notices.destination} (http-refused, HTTP 500): 1 messages across 1 queue(s), earliest unreported ${SAME_SECOND.replace('Z', '.000Z')}`,
      ),
    );

    const retried = await new DataflowFailureNoticeUseCase().run(context);

    expect(retried).toEqual({ outcome: 'sent', messages: 1 });
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  test('builds the gateway from the stored webhook URL', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: 'https://hooks.slack.com/services/T000/B000/notice-test', // pragma: allowlist secret
    } as never);
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);

    await new DataflowFailureNoticeUseCase().run(context);

    expect(factory.getFailureNoticeGateway).toHaveBeenCalledWith(
      context,
      'https://hooks.slack.com/services/T000/B000/notice-test', // pragma: allowlist secret
    );
  });

  test('clears a recorded failure after a successful send', async () => {
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      reason: 'http-refused, HTTP 500',
    } as never);
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);

    await expect(new DataflowFailureNoticeUseCase().run(context)).resolves.toEqual({
      outcome: 'sent',
      messages: 1,
    });

    expect(store.has(LAST_FAILURE_KEY)).toBe(false);
  });

  test('clears a recorded failure when no failures are left to report', async () => {
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      reason: 'http-refused, HTTP 500',
    } as never);

    await expect(new DataflowFailureNoticeUseCase().run(context)).resolves.toEqual({
      outcome: 'empty',
      messages: 0,
    });

    expect(store.has(LAST_FAILURE_KEY)).toBe(false);
  });

  test('fails before scanning or sending when the notice state cannot be read', async () => {
    vi.spyOn(MockMongoRepository.prototype, 'read').mockImplementation(async (documentType) => {
      if (documentType === 'DATAFLOW_FAILURE_NOTICE_STATE') {
        throw new Error('Cosmos unavailable');
      }
      if (documentType === 'SYSTEM_CONFIG') {
        return { documentType, dataflowFailureNoticeEnabled: true } as never;
      }
      throw new NotFoundError('state');
    });
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);
    const scan = vi.spyOn(queues, 'scanQueue');
    const upsert = vi.spyOn(MockMongoRepository.prototype, 'upsert');

    await expect(new DataflowFailureNoticeUseCase().run(context)).rejects.toThrow(
      'Cosmos unavailable',
    );
    expect(scan).not.toHaveBeenCalled();
    expect(notices.sent).toEqual([]);
    expect(upsert).not.toHaveBeenCalled();
  });

  test('reports the other queues and keeps the unreadable queue state when one queue cannot be scanned', async () => {
    store.set(STATE_KEY, {
      documentType: STATE_KEY,
      reported: { [SYNC_CASES_DLQ]: ['old'] },
    });
    queues.seed(OTHER_DLQ, [at('a', SAME_SECOND)]);
    const realScan = queues.scanQueue.bind(queues);
    vi.spyOn(queues, 'scanQueue').mockImplementation(async (queue, max) => {
      if (queue === SYNC_CASES_DLQ) throw new Error('storage throttled');
      return realScan(queue, max);
    });

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: 1 });
    expect(notices.sent[0]).toContain('BACKFILL-CASE-APPOINTMENT-DATES');
    expect(store.get(STATE_KEY)?.reported?.[SYNC_CASES_DLQ]).toEqual(['old']);
  });

  test('retries a state save that fails once, and still reports sent', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);
    const upsert = vi
      .spyOn(MockMongoRepository.prototype, 'upsert')
      .mockRejectedValueOnce(new Error('transient'));

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: 1 });
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  test('throws and logs when the state cannot be saved after the notice is sent', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockRejectedValue(new Error('Cosmos down'));
    const error = vi.spyOn(context.logger, 'error');

    await expect(new DataflowFailureNoticeUseCase().run(context)).rejects.toThrow('Cosmos down');
    expect(notices.sent).toHaveLength(1);
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('could not be saved after 3 attempts'),
    );
  });

  test('logs the network error detail when the post timed out', async () => {
    queues.seed(OTHER_DLQ, [at('a', SAME_SECOND)]);
    vi.spyOn(notices, 'send').mockResolvedValueOnce({
      sent: false,
      reason: 'network-error',
      detail: 'timeout',
    });
    const errorSpy = vi.spyOn(context.logger, 'error');

    await new DataflowFailureNoticeUseCase().run(context);

    expect(errorSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`not sent to ${notices.destination} (network-error, timeout)`),
    );
  });
});

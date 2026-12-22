import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { MockFailureNoticeGateway } from '../../../testing/mock-gateways/mock-failure-notice.gateway';
import { MockFailureQueueGateway } from '../../../testing/mock-gateways/mock-failure-queue.gateway';
import { MockMongoRepository } from '../../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../../common-errors/not-found-error';
import { FailureQueueMessage } from '../../gateways.types';
import {
  DataflowFailureNoticeUseCase,
  MAX_MESSAGES_PER_QUEUE,
} from './dataflow-failure-notice.use-case';

const SYNC_CASES_DLQ = 'sync-cases-dlq';
const OTHER_DLQ = 'backfill-case-appointment-dates-dlq-poison';
const LAST_FAILURE_KEY = 'DATAFLOW_FAILURE_NOTICE_LAST_FAILURE';
const SAME_SECOND = '2026-12-11T00:00:00Z';

function at(messageId: string, iso: string): FailureQueueMessage {
  return { messageId, insertedOn: new Date(iso) };
}

describe('DataflowFailureNoticeUseCase', () => {
  let context: ApplicationContext;
  let queues: MockFailureQueueGateway;
  let notices: MockFailureNoticeGateway;
  let store: Map<string, unknown>;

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
      store.set((state as { documentType: string }).documentType, state);
      return state as never;
    });
    vi.spyOn(MockMongoRepository.prototype, 'delete').mockImplementation(async (documentType) => {
      store.delete(documentType as string);
    });
  });

  test('does nothing and reads no queues when the failure notice is disabled', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
    });
    vi.spyOn(notices, 'configStatus').mockReturnValue('configured');
    const scan = vi.spyOn(queues, 'scanQueue');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'disabled', messages: 0 });
    expect(notices.sent).toEqual([]);
    expect(scan).not.toHaveBeenCalled();
  });

  test('returns not-configured without logging when no webhook URL is saved', async () => {
    vi.spyOn(notices, 'configStatus').mockReturnValue('not-configured');
    const error = vi.spyOn(context.logger, 'error');
    const info = vi.spyOn(context.logger, 'info');
    const scan = vi.spyOn(queues, 'scanQueue');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'not-configured', messages: 0 });
    expect(error).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
    expect(notices.sent).toEqual([]);
  });

  test('logs and does nothing when the stored webhook URL is invalid', async () => {
    vi.spyOn(notices, 'configStatus').mockReturnValue('invalid-url');
    const error = vi.spyOn(context.logger, 'error');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'invalid-url', messages: 0 });
    expect(error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('is invalid'));
    expect(notices.sent).toEqual([]);
  });

  test('builds the gateway from the stored webhook URL', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: 'https://hooks.slack.com/services/T000/B000/notice-test', // pragma: allowlist secret
    });
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);

    await new DataflowFailureNoticeUseCase().run(context);

    expect(factory.getFailureNoticeGateway).toHaveBeenCalledWith(
      context,
      'https://hooks.slack.com/services/T000/B000/notice-test', // pragma: allowlist secret
    );
  });

  test('posts every queued failure, and posts them again on the next run until they are cleared', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND), at('b', SAME_SECOND)]);

    const first = await new DataflowFailureNoticeUseCase().run(context);
    const second = await new DataflowFailureNoticeUseCase().run(context);

    expect(first).toEqual({ outcome: 'sent', messages: 2 });
    expect(second).toEqual({ outcome: 'sent', messages: 2 });
    expect(notices.sent).toHaveLength(2);
    expect(notices.sent[1]).toEqual(notices.sent[0]);
  });

  test('reports nothing once the queues are cleared', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);
    await new DataflowFailureNoticeUseCase().run(context);

    queues.seed(SYNC_CASES_DLQ, []);
    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'empty', messages: 0 });
    expect(notices.sent).toHaveLength(1);
  });

  test('reports at most the first 2,000 messages of a queue', async () => {
    const messages = Array.from({ length: MAX_MESSAGES_PER_QUEUE + 1 }, (_, index) =>
      at(`m${index}`, SAME_SECOND),
    );
    queues.seed(SYNC_CASES_DLQ, messages);

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: MAX_MESSAGES_PER_QUEUE });
  });

  test('records the send failure, and the next run sends again', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);
    const sendSpy = vi
      .spyOn(notices, 'send')
      .mockResolvedValueOnce({ sent: false, reason: 'http-refused', status: 500 });
    const error = vi.spyOn(context.logger, 'error');

    const failed = await new DataflowFailureNoticeUseCase().run(context);

    expect(failed).toEqual({ outcome: 'send-failed', messages: 1 });
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({ reason: 'http-refused, HTTP 500' }),
    );
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(
        `not sent to ${notices.destination} (http-refused, HTTP 500): 1 messages across 1 queue(s). The next daily run will try again.`,
      ),
    );

    const retried = await new DataflowFailureNoticeUseCase().run(context);

    expect(retried).toEqual({ outcome: 'sent', messages: 1 });
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  test('clears a recorded failure after a successful send', async () => {
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      reason: 'http-refused, HTTP 500',
    });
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
    });

    await expect(new DataflowFailureNoticeUseCase().run(context)).resolves.toEqual({
      outcome: 'empty',
      messages: 0,
    });

    expect(store.has(LAST_FAILURE_KEY)).toBe(false);
  });

  test('reports the other queues when one queue cannot be scanned', async () => {
    queues.seed(SYNC_CASES_DLQ, []);
    queues.seed(OTHER_DLQ, [at('a', SAME_SECOND)]);
    const realScan = queues.scanQueue.bind(queues);
    vi.spyOn(queues, 'scanQueue').mockImplementation(async (queue, max) => {
      if (queue === SYNC_CASES_DLQ) throw new Error('storage throttled');
      return realScan(queue, max);
    });
    const error = vi.spyOn(context.logger, 'error');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'read-failed', messages: 1 });
    expect(notices.sent[0]).toContain(OTHER_DLQ);
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({ kind: 'read', reason: '1 failure queue(s)' }),
    );
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`Queue ${SYNC_CASES_DLQ} could not be read: storage throttled`),
    );
  });

  test('keeps the failure recorded and sends nothing when every queue cannot be read', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);
    queues.seed(OTHER_DLQ, [at('b', SAME_SECOND)]);
    vi.spyOn(queues, 'scanQueue').mockRejectedValue(new Error('storage unavailable'));
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      reason: 'http-refused, HTTP 500',
    });

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'read-failed', messages: 0 });
    expect(notices.sent).toHaveLength(0);
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({ kind: 'read', reason: '2 failure queue(s)' }),
    );
  });

  test('records a failed queue listing as a list failure, sends nothing and keeps the failure record', async () => {
    vi.spyOn(queues, 'listQueues').mockRejectedValue(
      Object.assign(new Error('forbidden'), { statusCode: 403 }),
    );
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      kind: 'send',
      reason: 'http-refused, HTTP 500',
    });

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'list-failed', messages: 0 });
    expect(notices.sent).toHaveLength(0);
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({ kind: 'list', reason: 'HTTP 403' }),
    );
  });

  test('records a failed queue listing with its error message when there is no status code', async () => {
    vi.spyOn(queues, 'listQueues').mockRejectedValue(
      new Error('Missing required environment variable: AzureWebJobsDataflowsStorage'),
    );

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'list-failed', messages: 0 });
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({
        kind: 'list',
        reason: 'Missing required environment variable: AzureWebJobsDataflowsStorage',
      }),
    );
  });

  test('scans only failure queues that are not excluded', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a', SAME_SECOND)]);
    queues.seed('migrate-trustees-dlq', [at('c', SAME_SECOND)]);
    queues.seed('some-queue-without-a-failure-suffix', [at('d', SAME_SECOND)]);
    const scan = vi.spyOn(queues, 'scanQueue');

    await new DataflowFailureNoticeUseCase().run(context);

    expect(scan.mock.calls.map(([queue]) => queue)).toEqual([SYNC_CASES_DLQ]);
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

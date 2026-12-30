import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { MockFailureNoticeGateway } from '../../../testing/mock-gateways/mock-failure-notice.gateway';
import { MockFailureQueueGateway } from '../../../testing/mock-gateways/mock-failure-queue.gateway';
import { MockMongoRepository } from '../../../testing/mock-gateways/mock-mongo.repository';
import { MockObjectStorageGateway } from '../../../testing/mock-gateways/mock-object-storage.gateway';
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
const RECORD_NAME = '2026-12-22T10-00-00Z.jsonl';
const RECORD_CONTAINER = 'dataflow-failures';
const RECORD_LOCATION = `${RECORD_CONTAINER}/${RECORD_NAME}`;

function at(messageId: string, iso: string = SAME_SECOND): FailureQueueMessage {
  return {
    messageId,
    popReceipt: `pop-${messageId}`,
    insertedOn: new Date(iso),
    dequeueCount: 1,
    body: `{"caseId":"${messageId}"}`,
  };
}

function recordedLines(content: string | undefined): string[] {
  return (content ?? '').split('\n').filter((line) => line !== '');
}

describe('DataflowFailureNoticeUseCase', () => {
  let context: ApplicationContext;
  let queues: MockFailureQueueGateway;
  let notices: MockFailureNoticeGateway;
  let store: Map<string, unknown>;
  let objectStorage: MockObjectStorageGateway;

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-22T10:00:00Z'));
    context = await createMockApplicationContext();
    if (!context.config.get('dbMock')) {
      throw new Error(
        'This unit test must run with DATABASE_MOCK=true so no live datastore is used.',
      );
    }
    queues = new MockFailureQueueGateway();
    notices = new MockFailureNoticeGateway();
    store = new Map();
    objectStorage = new MockObjectStorageGateway();

    vi.spyOn(factory, 'getFailureQueueGateway').mockReturnValue(queues);
    vi.spyOn(factory, 'getFailureNoticeGateway').mockReturnValue(notices);
    vi.spyOn(factory, 'getObjectStorageGateway').mockReturnValue(objectStorage);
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

  afterEach(() => {
    vi.useRealTimers();
  });

  test('does nothing and reads no queues when the failure notice is disabled', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
    });
    vi.spyOn(notices, 'configStatus').mockReturnValue('configured');
    const scan = vi.spyOn(queues, 'scanQueue');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'disabled', messages: 0, undeleted: 0 });
    expect(notices.sent).toEqual([]);
    expect(scan).not.toHaveBeenCalled();
  });

  test('returns not-configured without logging when no webhook URL is saved', async () => {
    vi.spyOn(notices, 'configStatus').mockReturnValue('not-configured');
    const error = vi.spyOn(context.logger, 'error');
    const scan = vi.spyOn(queues, 'scanQueue');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'not-configured', messages: 0, undeleted: 0 });
    expect(error).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
    expect(notices.sent).toEqual([]);
  });

  test('logs and does nothing when the stored webhook URL is invalid', async () => {
    vi.spyOn(notices, 'configStatus').mockReturnValue('invalid-url');
    const error = vi.spyOn(context.logger, 'error');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'invalid-url', messages: 0, undeleted: 0 });
    expect(error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('is invalid'));
    expect(notices.sent).toEqual([]);
  });

  test('builds the gateway from the stored webhook URL', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: 'https://hooks.slack.com/services/T000/B000/notice-test', // pragma: allowlist secret
    });
    queues.seed(SYNC_CASES_DLQ, [at('a')]);

    await new DataflowFailureNoticeUseCase().run(context);

    expect(factory.getFailureNoticeGateway).toHaveBeenCalledWith(
      context,
      'https://hooks.slack.com/services/T000/B000/notice-test', // pragma: allowlist secret
    );
  });

  test('keeps every failed message in a blob named for the run before the notice is sent', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a'), at('b')]);
    const send = vi.spyOn(notices, 'send');
    const write = vi.spyOn(objectStorage, 'writeObject');

    await new DataflowFailureNoticeUseCase().run(context);

    const kept = recordedLines(await objectStorage.readObject(RECORD_CONTAINER, RECORD_NAME)).map(
      (line) => JSON.parse(line),
    );
    expect(kept).toEqual([
      {
        queue: SYNC_CASES_DLQ,
        messageId: 'a',
        insertedOn: '2026-12-11T00:00:00.000Z',
        dequeueCount: 1,
        body: '{"caseId":"a"}',
      },
      {
        queue: SYNC_CASES_DLQ,
        messageId: 'b',
        insertedOn: '2026-12-11T00:00:00.000Z',
        dequeueCount: 1,
        body: '{"caseId":"b"}',
      },
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
  });

  test('posts one notice that names the run record, and removes each sent message from its queue', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a'), at('b')]);
    queues.seed(OTHER_DLQ, [at('c')]);

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: 3, undeleted: 0 });
    expect(notices.sent).toHaveLength(1);
    expect(notices.sent[0]).toContain(`Saved to ${RECORD_LOCATION}`);
    expect(queues.deleted).toEqual([
      { queueName: OTHER_DLQ, messageId: 'c' },
      { queueName: SYNC_CASES_DLQ, messageId: 'a' },
      { queueName: SYNC_CASES_DLQ, messageId: 'b' },
    ]);
  });

  test('names the deployed environment in the notice header', async () => {
    Object.assign(context.config, { environment: 'staging' });
    queues.seed(SYNC_CASES_DLQ, [at('a')]);

    await new DataflowFailureNoticeUseCase().run(context);

    expect(notices.sent[0].split('\n')[0]).toMatch(/^Failed dataflow work from staging/);
  });

  test.each(['invalid-url', 'not-configured'] as const)(
    'records a %s send failure with that reason',
    async (reason) => {
      queues.seed(SYNC_CASES_DLQ, [at('a')]);
      vi.spyOn(notices, 'send').mockResolvedValueOnce({ sent: false, reason });

      const failed = await new DataflowFailureNoticeUseCase().run(context);

      expect(failed).toEqual({ outcome: 'send-failed', messages: 1, undeleted: 0 });
      expect(store.get(LAST_FAILURE_KEY)).toEqual(
        expect.objectContaining({ kind: 'send', reason }),
      );
    },
  );

  test('warns that a queue was not read in full when its scan stopped early', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a')]);
    vi.spyOn(queues, 'scanQueue').mockResolvedValue({ messages: [], complete: false });
    const warn = vi.spyOn(context.logger, 'warn');

    await new DataflowFailureNoticeUseCase().run(context);

    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`${SYNC_CASES_DLQ} was not read in full this run`),
    );
  });

  test('posts a message once: a later run finds its queue empty and reports nothing', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a')]);
    await new DataflowFailureNoticeUseCase().run(context);

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'empty', messages: 0, undeleted: 0 });
    expect(notices.sent).toHaveLength(1);
  });

  test('reports a message again on a later run when its delete failed', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a')]);
    vi.spyOn(queues, 'deleteMessage').mockRejectedValueOnce(new Error('pop receipt expired'));
    const error = vi.spyOn(context.logger, 'error');

    await new DataflowFailureNoticeUseCase().run(context);

    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('Message a in sync-cases-dlq could not be removed'),
    );

    vi.setSystemTime(new Date('2026-12-23T10:00:00Z'));
    await new DataflowFailureNoticeUseCase().run(context);

    expect(notices.sent).toHaveLength(2);
    expect(
      recordedLines(await objectStorage.readObject(RECORD_CONTAINER, '2026-12-23T10-00-00Z.jsonl')),
    ).toEqual([expect.stringContaining('"messageId":"a"')]);
  });

  test('counts each failed delete as undeleted, keeps deleting the rest, and still reports the run as sent with one notice', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a'), at('b')]);
    queues.seed(OTHER_DLQ, [at('c')]);
    const realDelete = queues.deleteMessage.bind(queues);
    vi.spyOn(queues, 'deleteMessage').mockImplementation(async (queueName, message) => {
      if (message.messageId === 'c' || message.messageId === 'a') {
        throw new Error('pop receipt expired');
      }
      return realDelete(queueName, message);
    });

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: 3, undeleted: 2 });
    expect(notices.sent).toHaveLength(1);
    expect(queues.deleted).toEqual([{ queueName: SYNC_CASES_DLQ, messageId: 'b' }]);
  });

  test('reports at most the first 2,000 messages of a queue', async () => {
    const messages = Array.from({ length: MAX_MESSAGES_PER_QUEUE + 1 }, (_, index) =>
      at(`m${index}`),
    );
    queues.seed(SYNC_CASES_DLQ, messages);

    const warn = vi.spyOn(context.logger, 'warn');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'sent', messages: MAX_MESSAGES_PER_QUEUE, undeleted: 0 });
    expect(notices.sent[0]).toContain(
      `${SYNC_CASES_DLQ}: ${MAX_MESSAGES_PER_QUEUE}+ failed messages`,
    );
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`${SYNC_CASES_DLQ} has more than ${MAX_MESSAGES_PER_QUEUE} messages`),
    );
    expect(
      recordedLines(await objectStorage.readObject(RECORD_CONTAINER, RECORD_NAME)),
    ).toHaveLength(MAX_MESSAGES_PER_QUEUE);
  });

  test('keeps messages in their queues and sends nothing when the day record cannot be written', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a')]);
    vi.spyOn(objectStorage, 'writeObject').mockRejectedValueOnce(new Error('storage unavailable'));
    const send = vi.spyOn(notices, 'send');
    const error = vi.spyOn(context.logger, 'error');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'capture-failed', messages: 1, undeleted: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(queues.deleted).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`could not be saved to ${RECORD_LOCATION}`),
    );
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({ kind: 'capture', reason: 'storage unavailable' }),
    );
  });

  test('keeps messages in their queues and records the send failure, and the next run sends them', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a')]);
    const sendSpy = vi
      .spyOn(notices, 'send')
      .mockResolvedValueOnce({ sent: false, reason: 'http-refused', status: 500 });
    const error = vi.spyOn(context.logger, 'error');

    const failed = await new DataflowFailureNoticeUseCase().run(context);

    expect(failed).toEqual({ outcome: 'send-failed', messages: 1, undeleted: 0 });
    expect(queues.deleted).toEqual([]);
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({ kind: 'send', reason: 'http-refused, HTTP 500' }),
    );
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(
        `not sent to ${notices.destination} (http-refused, HTTP 500): 1 messages across 1 queue(s). The messages stay in their queues and the next run will try again.`,
      ),
    );

    vi.setSystemTime(new Date('2026-12-23T10:00:00Z'));
    const retried = await new DataflowFailureNoticeUseCase().run(context);

    expect(retried).toEqual({ outcome: 'sent', messages: 1, undeleted: 0 });
    expect(sendSpy).toHaveBeenCalledTimes(2);
    expect(queues.deleted).toEqual([{ queueName: SYNC_CASES_DLQ, messageId: 'a' }]);
    expect(await objectStorage.readObject(RECORD_CONTAINER, RECORD_NAME)).not.toBeNull();
    expect(
      recordedLines(await objectStorage.readObject(RECORD_CONTAINER, '2026-12-23T10-00-00Z.jsonl')),
    ).toHaveLength(1);
  });

  test('clears a recorded failure after a successful send', async () => {
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      kind: 'send',
      reason: 'http-refused, HTTP 500',
    });
    queues.seed(SYNC_CASES_DLQ, [at('a')]);

    await expect(new DataflowFailureNoticeUseCase().run(context)).resolves.toEqual({
      outcome: 'sent',
      messages: 1,
      undeleted: 0,
    });

    expect(store.has(LAST_FAILURE_KEY)).toBe(false);
  });

  test('clears a recorded failure when no failures are left to report', async () => {
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      kind: 'send',
      reason: 'http-refused, HTTP 500',
    });

    await expect(new DataflowFailureNoticeUseCase().run(context)).resolves.toEqual({
      outcome: 'empty',
      messages: 0,
      undeleted: 0,
    });

    expect(store.has(LAST_FAILURE_KEY)).toBe(false);
  });

  test('reports the other queues when one queue cannot be scanned, and keeps the read failure recorded', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a')]);
    queues.seed(OTHER_DLQ, [at('b')]);
    const realScan = queues.scanQueue.bind(queues);
    vi.spyOn(queues, 'scanQueue').mockImplementation(async (queue, max) => {
      if (queue === SYNC_CASES_DLQ) throw new Error('storage throttled');
      return realScan(queue, max);
    });
    const error = vi.spyOn(context.logger, 'error');

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'read-failed', messages: 1, undeleted: 0 });
    expect(notices.sent[0]).toContain(OTHER_DLQ);
    expect(queues.deleted).toEqual([{ queueName: OTHER_DLQ, messageId: 'b' }]);
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({ kind: 'read', reason: '1 failure queue(s)' }),
    );
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`Queue ${SYNC_CASES_DLQ} could not be read: storage throttled`),
    );
  });

  test('keeps the failure recorded and sends nothing when every queue cannot be read', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a')]);
    queues.seed(OTHER_DLQ, [at('b')]);
    vi.spyOn(queues, 'scanQueue').mockRejectedValue(new Error('storage unavailable'));

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'read-failed', messages: 0, undeleted: 0 });
    expect(notices.sent).toHaveLength(0);
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({ kind: 'read', reason: '2 failure queue(s)' }),
    );
  });

  test('records a failed queue listing as a list failure, sends nothing and keeps the failure record', async () => {
    vi.spyOn(queues, 'listQueues').mockRejectedValue(
      Object.assign(new Error('forbidden'), { statusCode: 403 }),
    );

    const summary = await new DataflowFailureNoticeUseCase().run(context);

    expect(summary).toEqual({ outcome: 'list-failed', messages: 0, undeleted: 0 });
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

    expect(summary).toEqual({ outcome: 'list-failed', messages: 0, undeleted: 0 });
    expect(store.get(LAST_FAILURE_KEY)).toEqual(
      expect.objectContaining({
        kind: 'list',
        reason: 'Missing required environment variable: AzureWebJobsDataflowsStorage',
      }),
    );
  });

  test('scans only queues with a failure suffix', async () => {
    queues.seed(SYNC_CASES_DLQ, [at('a')]);
    queues.seed('migrate-trustees-dlq', [at('c')]);
    queues.seed('some-queue-without-a-failure-suffix', [at('d')]);
    const scan = vi.spyOn(queues, 'scanQueue');

    await new DataflowFailureNoticeUseCase().run(context);

    expect(scan.mock.calls.map(([queue]) => queue).sort()).toEqual(
      [SYNC_CASES_DLQ, 'migrate-trustees-dlq'].sort(),
    );
  });

  test('logs the network error detail when the post timed out', async () => {
    queues.seed(OTHER_DLQ, [at('a')]);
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

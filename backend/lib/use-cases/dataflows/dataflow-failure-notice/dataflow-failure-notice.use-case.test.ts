import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import { createMockApplicationContext } from '../../../testing/testing-utilities';
import { MockFailureNoticeGateway } from '../../../testing/mock-gateways/mock-failure-notice.gateway';
import { MockFailureQueueGateway } from '../../../testing/mock-gateways/mock-failure-queue.gateway';
import { MockMongoRepository } from '../../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../../common-errors/not-found-error';
import { FailureNoticeState } from '../../gateways.types';
import { DataflowFailureNoticeUseCase } from './dataflow-failure-notice.use-case';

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

  test.each([
    { status: 'not-configured', outcome: 'not-configured', level: 'error', text: 'not configured' },
    { status: 'invalid-url', outcome: 'invalid-url', level: 'error', text: 'is invalid' },
    {
      status: 'unresolved-reference',
      outcome: 'unresolved-reference',
      level: 'error',
      text: 'Key Vault reference unresolved',
    },
  ] as const)(
    'does nothing when the webhook status is $status',
    async ({ status, outcome, level, text }) => {
      vi.spyOn(notices, 'configStatus').mockReturnValue(status);
      const log = vi.spyOn(context.logger, level);

      const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

      expect(summary).toEqual({ outcome, messages: 0 });
      expect(log).toHaveBeenCalledWith(expect.any(String), expect.stringContaining(text));
      expect(notices.sent).toEqual([]);
      expect(store.size).toBe(0);
    },
  );

  test('does nothing and reads no queues when the failure notice is disabled', async () => {
    const disabledConfig = { documentType: 'SYSTEM_CONFIG', dataflowFailureNoticeEnabled: false };
    store.set('SYSTEM_CONFIG', disabledConfig as unknown as FailureNoticeState);
    vi.spyOn(notices, 'configStatus').mockReturnValue('configured');
    const listInsertionTimes = vi.spyOn(queues, 'listInsertionTimes');

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary).toEqual({ outcome: 'disabled', messages: 0 });
    expect(notices.sent).toEqual([]);
    expect(listInsertionTimes).not.toHaveBeenCalled();
    expect(store.has('DATAFLOW_FAILURE_NOTICE_STATE')).toBe(false);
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
      new Date('2026-12-12T09:30:00Z'),
      new Date('2026-12-11T06:00:00Z'),
      new Date('2026-12-09T00:00:00Z'),
    ]);

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary).toEqual({ outcome: 'sent', messages: 2 });
    expect(notices.sent).toHaveLength(1);
    expect(notices.sent[0]).toContain('SYNC-CASES / sync-cases-dlq: 2 failed messages');
    expect(store.get('DATAFLOW_FAILURE_NOTICE_STATE')?.watermarks?.[SYNC_CASES_DLQ]).toBe(
      '2026-12-12T09:30:00.000Z',
    );
  });

  test('posts nothing and leaves state untouched when no message is new', async () => {
    store.set('DATAFLOW_FAILURE_NOTICE_STATE', {
      documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
      watermarks: { [SYNC_CASES_DLQ]: '2026-12-10T00:00:00.000Z' },
    });
    queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-09T00:00:00Z')]);
    const upsert = vi.spyOn(MockMongoRepository.prototype, 'upsert');

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary).toEqual({ outcome: 'empty', messages: 0 });
    expect(notices.sent).toEqual([]);
    expect(upsert).not.toHaveBeenCalled();
  });

  test('keeps the watermark of a queue that has no new messages', async () => {
    const other = 'backfill-case-appointment-dates-dlq-poison';
    store.set('DATAFLOW_FAILURE_NOTICE_STATE', {
      documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
      watermarks: {
        [SYNC_CASES_DLQ]: '2026-12-10T00:00:00.000Z',
        [other]: '2026-12-05T00:00:00.000Z',
      },
    });
    queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-11T00:00:00Z')]);
    queues.seed(other, [new Date('2026-12-04T00:00:00Z')]);

    await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(store.get('DATAFLOW_FAILURE_NOTICE_STATE')?.watermarks).toEqual({
      [SYNC_CASES_DLQ]: '2026-12-11T00:00:00.000Z',
      [other]: '2026-12-05T00:00:00.000Z',
    });
  });

  test('starts the watermark for a queue that has none stored, and reports its messages', async () => {
    const other = 'backfill-case-appointment-dates-dlq-poison';
    store.set('DATAFLOW_FAILURE_NOTICE_STATE', {
      documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
      watermarks: { [SYNC_CASES_DLQ]: '2026-12-10T00:00:00.000Z' },
    });
    queues.seed(other, [new Date('2026-12-11T06:00:00Z'), new Date('2026-12-08T00:00:00Z')]);

    const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

    expect(summary).toEqual({ outcome: 'sent', messages: 2 });
    expect(store.get('DATAFLOW_FAILURE_NOTICE_STATE')?.watermarks?.[other]).toBe(
      '2026-12-11T06:00:00.000Z',
    );
  });

  test.each(['not-a-date', ''])(
    'treats a malformed stored watermark (%j) as absent, so pending messages are reported',
    async (malformed) => {
      store.set('DATAFLOW_FAILURE_NOTICE_STATE', {
        documentType: 'DATAFLOW_FAILURE_NOTICE_STATE',
        watermarks: { [SYNC_CASES_DLQ]: malformed },
      });
      queues.seed(SYNC_CASES_DLQ, [new Date('2026-12-11T00:00:00Z')]);

      const summary = await new DataflowFailureNoticeUseCase().run(context, NOW);

      expect(summary).toEqual({ outcome: 'sent', messages: 1 });
      expect(notices.sent).toHaveLength(1);
      expect(store.get('DATAFLOW_FAILURE_NOTICE_STATE')?.watermarks?.[SYNC_CASES_DLQ]).toBe(
        '2026-12-11T00:00:00.000Z',
      );
    },
  );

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
      expect.stringContaining(
        `not sent to ${notices.destination} (http-refused, HTTP 500): 1 messages across 1 queue(s), earliest unreported 2026-12-11T00:00:00.000Z`,
      ),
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

import { QueueClient, RestError } from '@azure/storage-queue';
import { AzureFailureQueueGateway } from './azure-failure-queue.gateway';

const CONNECTION_STRING =
  'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=dGVzdGtleQ==;EndpointSuffix=core.windows.net';
const QUEUE = 'sync-cases-dlq';

function item(messageId: string, insertedOn: string) {
  return {
    messageId,
    popReceipt: `pop-${messageId}`,
    insertedOn: new Date(insertedOn),
    expiresOn: new Date('2027-01-01T00:00:00Z'),
    nextVisibleOn: new Date('2026-12-14T00:01:00Z'),
    dequeueCount: 1,
    messageText: Buffer.from('{"ssn":"123-45-6789","caseId":"case-0001"}').toString('base64'),
  };
}

function batch(items: ReturnType<typeof item>[]) {
  return { receivedMessageItems: items } as unknown as Awaited<
    ReturnType<QueueClient['receiveMessages']>
  >;
}

function spyOnQueueClient() {
  return {
    receiveMessages: vi.spyOn(QueueClient.prototype, 'receiveMessages'),
    deleteMessage: vi.spyOn(QueueClient.prototype, 'deleteMessage'),
    updateMessage: vi.spyOn(QueueClient.prototype, 'updateMessage'),
    clearMessages: vi.spyOn(QueueClient.prototype, 'clearMessages'),
  };
}

describe('AzureFailureQueueGateway', () => {
  let receiveMessages: ReturnType<typeof spyOnQueueClient>['receiveMessages'];
  let deleteMessage: ReturnType<typeof spyOnQueueClient>['deleteMessage'];
  let updateMessage: ReturnType<typeof spyOnQueueClient>['updateMessage'];
  let clearMessages: ReturnType<typeof spyOnQueueClient>['clearMessages'];

  // Open for team discussion: each test scripts its own empty terminating batch, which repeats the paging protocol in every test.
  beforeEach(() => {
    ({ receiveMessages, deleteMessage, updateMessage, clearMessages } = spyOnQueueClient());
    receiveMessages.mockRejectedValue(new Error('unexpected receiveMessages call'));
    deleteMessage.mockRejectedValue(new Error('unexpected deleteMessage call'));
    updateMessage.mockRejectedValue(new Error('unexpected updateMessage call'));
    clearMessages.mockRejectedValue(new Error('unexpected clearMessages call'));
  });

  // Open for team discussion: the queue name passed in is not asserted to reach the SDK client.
  test('returns the insertion time of every message and reads with a 60 second visibility timeout', async () => {
    receiveMessages
      .mockResolvedValueOnce(
        batch([item('m1', '2026-12-08T09:30:00Z'), item('m2', '2026-12-10T12:00:00Z')]),
      )
      .mockResolvedValueOnce(batch([]));

    const gateway = new AzureFailureQueueGateway(CONNECTION_STRING);
    const times = await gateway.listInsertionTimes(QUEUE);

    expect(times).toEqual([new Date('2026-12-08T09:30:00Z'), new Date('2026-12-10T12:00:00Z')]);
    expect(receiveMessages).toHaveBeenCalledWith({ numberOfMessages: 32, visibilityTimeout: 60 });
  });

  // Open for team discussion: asserts exact receive counts, which pins the paging loop rather than only the result.
  test('keeps receiving until a batch is empty, across several batches', async () => {
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m2', '2026-12-09T00:00:00Z')]))
      .mockResolvedValueOnce(batch([]));

    const times = await new AzureFailureQueueGateway(CONNECTION_STRING).listInsertionTimes(QUEUE);

    expect(times).toEqual([new Date('2026-12-08T00:00:00Z'), new Date('2026-12-09T00:00:00Z')]);
    expect(receiveMessages).toHaveBeenCalledTimes(3);
  });

  // Open for team discussion: asserts exact receive counts, which pins the paging loop rather than only the result.
  // Open for team discussion: no test covers a duplicate messageId within a single batch.
  test('counts a message once when it is received again after its visibility timeout', async () => {
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]));

    const times = await new AzureFailureQueueGateway(CONNECTION_STRING).listInsertionTimes(QUEUE);

    expect(times).toEqual([new Date('2026-12-08T00:00:00Z')]);
    expect(receiveMessages).toHaveBeenCalledTimes(2);
  });

  test('fails clearly when the storage connection is not configured', async () => {
    await expect(new AzureFailureQueueGateway(undefined).listInsertionTimes(QUEUE)).rejects.toThrow(
      'Missing required environment variable: AzureWebJobsDataflowsStorage',
    );
    expect(receiveMessages).not.toHaveBeenCalled();
  });

  test('reads an empty queue as no insertion times', async () => {
    receiveMessages.mockResolvedValueOnce(batch([]));

    const times = await new AzureFailureQueueGateway(CONNECTION_STRING).listInsertionTimes(QUEUE);

    expect(times).toEqual([]);
  });

  test('keeps the times already read when the queue disappears mid-scan', async () => {
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockRejectedValueOnce(
        new RestError('The specified queue does not exist.', {
          statusCode: 404,
          code: 'QueueNotFound',
        }),
      );

    const times = await new AzureFailureQueueGateway(CONNECTION_STRING).listInsertionTimes(QUEUE);

    expect(times).toEqual([new Date('2026-12-08T00:00:00Z')]);
  });

  test('reads a missing queue (404) as empty', async () => {
    receiveMessages.mockRejectedValueOnce(
      new RestError('The specified queue does not exist.', {
        statusCode: 404,
        code: 'QueueNotFound',
      }),
    );

    const times = await new AzureFailureQueueGateway(CONNECTION_STRING).listInsertionTimes(QUEUE);

    expect(times).toEqual([]);
  });

  // Open for team discussion: no test covers a non-RestError failure, such as a network error, reaching the rethrow path.
  test('rethrows other storage errors', async () => {
    const error = new RestError('Server busy', { statusCode: 503 });
    receiveMessages.mockRejectedValueOnce(error);

    await expect(
      new AzureFailureQueueGateway(CONNECTION_STRING).listInsertionTimes(QUEUE),
    ).rejects.toBe(error);
  });

  test('never deletes, updates or clears messages', async () => {
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([]));

    await new AzureFailureQueueGateway(CONNECTION_STRING).listInsertionTimes(QUEUE);

    expect(deleteMessage).not.toHaveBeenCalled();
    expect(updateMessage).not.toHaveBeenCalled();
    expect(clearMessages).not.toHaveBeenCalled();
  });

  // Open for team discussion: the instanceof and JSON checks overlap with the toEqual assertion in the first test.
  test('returns only insertion times, so no message body reaches the caller', async () => {
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([]));

    const times = await new AzureFailureQueueGateway(CONNECTION_STRING).listInsertionTimes(QUEUE);

    expect(JSON.stringify(times)).not.toContain('123-45-6789');
    expect(JSON.stringify(times)).not.toContain('case-0001');
    expect(times.every((time) => time instanceof Date)).toBe(true);
  });
});

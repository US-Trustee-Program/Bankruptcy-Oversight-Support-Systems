import { QueueClient, QueueServiceClient, RestError } from '@azure/storage-queue';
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

function properties(approximateMessageCount: number) {
  return { approximateMessagesCount: approximateMessageCount } as unknown as Awaited<
    ReturnType<QueueClient['getProperties']>
  >;
}

function spyOnQueueClient() {
  return {
    getProperties: vi.spyOn(QueueClient.prototype, 'getProperties'),
    receiveMessages: vi.spyOn(QueueClient.prototype, 'receiveMessages'),
    deleteMessage: vi.spyOn(QueueClient.prototype, 'deleteMessage'),
    updateMessage: vi.spyOn(QueueClient.prototype, 'updateMessage'),
    clearMessages: vi.spyOn(QueueClient.prototype, 'clearMessages'),
  };
}

describe('AzureFailureQueueGateway', () => {
  let getProperties: ReturnType<typeof spyOnQueueClient>['getProperties'];
  let receiveMessages: ReturnType<typeof spyOnQueueClient>['receiveMessages'];
  let deleteMessage: ReturnType<typeof spyOnQueueClient>['deleteMessage'];
  let updateMessage: ReturnType<typeof spyOnQueueClient>['updateMessage'];
  let clearMessages: ReturnType<typeof spyOnQueueClient>['clearMessages'];

  beforeEach(() => {
    ({ getProperties, receiveMessages, deleteMessage, updateMessage, clearMessages } =
      spyOnQueueClient());
    getProperties.mockRejectedValue(new Error('unexpected getProperties call'));
    receiveMessages.mockRejectedValue(new Error('unexpected receiveMessages call'));
    deleteMessage.mockRejectedValue(new Error('unexpected deleteMessage call'));
    updateMessage.mockRejectedValue(new Error('unexpected updateMessage call'));
    clearMessages.mockRejectedValue(new Error('unexpected clearMessages call'));
  });

  test('lists the names of every queue in the storage account', async () => {
    vi.spyOn(QueueServiceClient.prototype, 'listQueues').mockImplementation(
      () =>
        (async function* () {
          yield { name: 'sync-cases-dlq' };
          yield { name: 'migrate-cases-start-poison' };
        })() as never,
    );

    await expect(new AzureFailureQueueGateway(CONNECTION_STRING).listQueues()).resolves.toEqual([
      'sync-cases-dlq',
      'migrate-cases-start-poison',
    ]);
  });

  test('returns the id and insertion time of every message, read with a 60 second visibility timeout', async () => {
    getProperties.mockResolvedValue(properties(2));
    receiveMessages.mockResolvedValueOnce(
      batch([item('m1', '2026-12-08T09:30:00Z'), item('m2', '2026-12-10T12:00:00Z')]),
    );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan).toEqual({
      messages: [
        { messageId: 'm1', insertedOn: new Date('2026-12-08T09:30:00Z') },
        { messageId: 'm2', insertedOn: new Date('2026-12-10T12:00:00Z') },
      ],
      complete: true,
    });
    expect(receiveMessages).toHaveBeenCalledWith({ numberOfMessages: 32, visibilityTimeout: 60 });
  });

  test('stops once the approximate message count has been read, without a further empty read', async () => {
    getProperties.mockResolvedValue(properties(3));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m2', '2026-12-09T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m3', '2026-12-10T00:00:00Z')]));

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan.messages.map((message) => message.messageId)).toEqual(['m1', 'm2', 'm3']);
    expect(scan.complete).toBe(true);
    expect(receiveMessages).toHaveBeenCalledTimes(3);
  });

  test('reads an empty queue as complete without receiving', async () => {
    getProperties.mockResolvedValue(properties(0));

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan).toEqual({ messages: [], complete: true });
    expect(receiveMessages).not.toHaveBeenCalled();
  });

  test('counts a message once when it is received again after its visibility timeout', async () => {
    getProperties.mockResolvedValue(properties(2));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(
        batch([item('m1', '2026-12-08T00:00:00Z'), item('m2', '2026-12-09T00:00:00Z')]),
      );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan.messages.map((message) => message.messageId)).toEqual(['m1', 'm2']);
    expect(scan.complete).toBe(true);
  });

  test('reports a scan as incomplete when a batch holds only messages already read, and the count is not reached', async () => {
    getProperties.mockResolvedValue(properties(2));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]));

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan.messages.map((message) => message.messageId)).toEqual(['m1']);
    expect(scan.complete).toBe(false);
  });

  test('reports a queue with more messages than the cap as incomplete, with exactly the cap read', async () => {
    getProperties.mockResolvedValue(properties(3));
    receiveMessages.mockResolvedValueOnce(
      batch([
        item('m1', '2026-12-08T00:00:00Z'),
        item('m2', '2026-12-08T00:00:01Z'),
        item('m3', '2026-12-08T00:00:02Z'),
      ]),
    );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 2);

    expect(scan.messages.map((message) => message.messageId)).toEqual(['m1', 'm2']);
    expect(scan.complete).toBe(false);
    expect(receiveMessages).toHaveBeenCalledTimes(1);
  });

  test('reports a queue with exactly the cap as complete', async () => {
    getProperties.mockResolvedValue(properties(2));
    receiveMessages.mockResolvedValueOnce(
      batch([item('m1', '2026-12-08T00:00:00Z'), item('m2', '2026-12-08T00:00:01Z')]),
    );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 2);

    expect(scan.messages).toHaveLength(2);
    expect(scan.complete).toBe(true);
    expect(receiveMessages).toHaveBeenCalledTimes(1);
  });

  test('fails clearly when the storage connection is not configured', async () => {
    await expect(new AzureFailureQueueGateway(undefined).scanQueue(QUEUE, 1000)).rejects.toThrow(
      'Missing required environment variable: AzureWebJobsDataflowsStorage',
    );
    expect(getProperties).not.toHaveBeenCalled();
    expect(receiveMessages).not.toHaveBeenCalled();
  });

  test('reads a missing queue (404) as complete and empty', async () => {
    getProperties.mockRejectedValueOnce(
      new RestError('The specified queue does not exist.', {
        statusCode: 404,
        code: 'QueueNotFound',
      }),
    );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan).toEqual({ messages: [], complete: true });
  });

  test('keeps the messages already read when the queue disappears mid-scan', async () => {
    getProperties.mockResolvedValue(properties(2));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockRejectedValueOnce(
        new RestError('The specified queue does not exist.', {
          statusCode: 404,
          code: 'QueueNotFound',
        }),
      );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan).toEqual({
      messages: [{ messageId: 'm1', insertedOn: new Date('2026-12-08T00:00:00Z') }],
      complete: true,
    });
  });

  test('rethrows other storage errors', async () => {
    getProperties.mockResolvedValue(properties(1));
    const error = new RestError('Server busy', { statusCode: 503 });
    receiveMessages.mockRejectedValueOnce(error);

    await expect(
      new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000),
    ).rejects.toBe(error);
  });

  test('never deletes, updates or clears messages', async () => {
    getProperties.mockResolvedValue(properties(1));
    receiveMessages.mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]));

    await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(deleteMessage).not.toHaveBeenCalled();
    expect(updateMessage).not.toHaveBeenCalled();
    expect(clearMessages).not.toHaveBeenCalled();
  });

  test('returns only ids and insertion times, so no message body reaches the caller', async () => {
    getProperties.mockResolvedValue(properties(1));
    receiveMessages.mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]));

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(JSON.stringify(scan)).not.toContain('123-45-6789');
    expect(JSON.stringify(scan)).not.toContain('case-0001');
    expect(scan.messages.every((message) => message.insertedOn instanceof Date)).toBe(true);
  });
});

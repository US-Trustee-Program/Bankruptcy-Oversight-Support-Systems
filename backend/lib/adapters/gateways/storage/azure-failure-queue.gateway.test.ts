import { QueueClient, QueueServiceClient, RestError } from '@azure/storage-queue';
import { AzureFailureQueueGateway } from './azure-failure-queue.gateway';
import { FailureQueueMessage } from '../../../use-cases/gateways.types';

const CONNECTION_STRING =
  'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=dGVzdGtleQ==;EndpointSuffix=core.windows.net';
const QUEUE = 'sync-cases-dlq';

function item(messageId: string, insertedOn: string, body = '{"caseId":"case-0001"}') {
  return {
    messageId,
    popReceipt: `pop-${messageId}`,
    insertedOn: new Date(insertedOn),
    expiresOn: new Date('2027-01-01T00:00:00Z'),
    nextVisibleOn: new Date('2026-12-14T00:05:00Z'),
    dequeueCount: 1,
    messageText: Buffer.from(body).toString('base64'),
  };
}

function message(messageId: string, insertedOn: string): FailureQueueMessage {
  return {
    messageId,
    popReceipt: `pop-${messageId}`,
    insertedOn: new Date(insertedOn),
    dequeueCount: 1,
    body: '{"caseId":"case-0001"}',
  };
}

function batch(items: ReturnType<typeof item>[]) {
  return { receivedMessageItems: items } as unknown as Awaited<
    ReturnType<QueueClient['receiveMessages']>
  >;
}

function properties(approximateMessageCount: number | undefined) {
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

  test('returns every message with its body decoded, read with a 900 second visibility timeout', async () => {
    getProperties.mockResolvedValue(properties(2));
    receiveMessages.mockResolvedValueOnce(
      batch([item('m1', '2026-12-08T09:30:00Z'), item('m2', '2026-12-10T12:00:00Z')]),
    );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan).toEqual({
      messages: [message('m1', '2026-12-08T09:30:00Z'), message('m2', '2026-12-10T12:00:00Z')],
      complete: true,
    });
    expect(receiveMessages).toHaveBeenCalledWith({ numberOfMessages: 32, visibilityTimeout: 900 });
  });

  test('stops once the approximate message count has been read, without a further empty read', async () => {
    getProperties.mockResolvedValue(properties(3));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m2', '2026-12-09T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m3', '2026-12-10T00:00:00Z')]));

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan.messages.map((item) => item.messageId)).toEqual(['m1', 'm2', 'm3']);
    expect(scan.complete).toBe(true);
    expect(receiveMessages).toHaveBeenCalledTimes(3);
  });

  test('reports a scan as incomplete when the count says messages remain but a receive comes back empty', async () => {
    getProperties.mockResolvedValue(properties(3));
    receiveMessages.mockResolvedValueOnce(batch([]));

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan).toEqual({ messages: [], complete: false });
    expect(receiveMessages).toHaveBeenCalledTimes(1);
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

    expect(scan.messages.map((item) => item.messageId)).toEqual(['m1', 'm2']);
    expect(scan.complete).toBe(true);
  });

  test('keeps the newest pop receipt and dequeue count when a message is received again', async () => {
    getProperties.mockResolvedValue(properties(2));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(
        batch([
          {
            ...item('m1', '2026-12-08T00:00:00Z'),
            popReceipt: 'pop-m1-renewed',
            dequeueCount: 2,
          },
          item('m2', '2026-12-09T00:00:00Z'),
        ]),
      );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan.messages).toEqual([
      {
        ...message('m1', '2026-12-08T00:00:00Z'),
        popReceipt: 'pop-m1-renewed',
        dequeueCount: 2,
      },
      message('m2', '2026-12-09T00:00:00Z'),
    ]);
  });

  test('renews the receipt of a message already read even when the cap is reached earlier in the same batch', async () => {
    getProperties.mockResolvedValue(properties(3));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(
        batch([
          item('m2', '2026-12-09T00:00:00Z'),
          item('m3', '2026-12-10T00:00:00Z'),
          { ...item('m1', '2026-12-08T00:00:00Z'), popReceipt: 'pop-m1-renewed' },
        ]),
      );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 2);

    expect(scan.messages).toEqual([
      { ...message('m1', '2026-12-08T00:00:00Z'), popReceipt: 'pop-m1-renewed' },
      message('m2', '2026-12-09T00:00:00Z'),
    ]);
    expect(scan.complete).toBe(false);
  });

  test('reports a scan as incomplete when a batch holds only messages already read, and the count is not reached', async () => {
    getProperties.mockResolvedValue(properties(2));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]));

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan.messages.map((item) => item.messageId)).toEqual(['m1']);
    expect(scan.complete).toBe(false);
  });

  test('reads a queue with no message count until a receive comes back empty, and reports it complete', async () => {
    getProperties.mockResolvedValue(properties(undefined));
    receiveMessages
      .mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]))
      .mockResolvedValueOnce(batch([item('m2', '2026-12-09T00:00:00Z')]))
      .mockResolvedValueOnce(batch([]));

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(scan.messages.map((item) => item.messageId)).toEqual(['m1', 'm2']);
    expect(scan.complete).toBe(true);
    expect(receiveMessages).toHaveBeenCalledTimes(3);
  });

  test('reports a queue with no message count as incomplete when the cap is reached', async () => {
    getProperties.mockResolvedValue(properties(undefined));
    receiveMessages.mockResolvedValueOnce(
      batch([item('m1', '2026-12-08T00:00:00Z'), item('m2', '2026-12-08T00:00:01Z')]),
    );

    const scan = await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 2);

    expect(scan.messages.map((item) => item.messageId)).toEqual(['m1', 'm2']);
    expect(scan.complete).toBe(false);
    expect(receiveMessages).toHaveBeenCalledTimes(1);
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

    expect(scan.messages.map((item) => item.messageId)).toEqual(['m1', 'm2']);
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
      messages: [message('m1', '2026-12-08T00:00:00Z')],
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

  test('deletes a message by its id and pop receipt from the named queue', async () => {
    const getQueueClient = vi.spyOn(QueueServiceClient.prototype, 'getQueueClient');
    deleteMessage.mockResolvedValue({} as never);

    await new AzureFailureQueueGateway(CONNECTION_STRING).deleteMessage(
      QUEUE,
      message('m1', '2026-12-08T00:00:00Z'),
    );

    expect(getQueueClient).toHaveBeenCalledWith(QUEUE);
    expect(deleteMessage).toHaveBeenCalledWith('m1', 'pop-m1');
    expect(updateMessage).not.toHaveBeenCalled();
    expect(clearMessages).not.toHaveBeenCalled();
  });

  test('never clears a queue or updates a message', async () => {
    getProperties.mockResolvedValue(properties(1));
    receiveMessages.mockResolvedValueOnce(batch([item('m1', '2026-12-08T00:00:00Z')]));

    await new AzureFailureQueueGateway(CONNECTION_STRING).scanQueue(QUEUE, 1000);

    expect(updateMessage).not.toHaveBeenCalled();
    expect(clearMessages).not.toHaveBeenCalled();
  });
});

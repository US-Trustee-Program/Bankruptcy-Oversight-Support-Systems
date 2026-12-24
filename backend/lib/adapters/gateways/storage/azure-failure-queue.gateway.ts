import { QueueServiceClient, RestError } from '@azure/storage-queue';
import {
  FailureQueueGateway,
  FailureQueueMessage,
  FailureQueueScan,
} from '../../../use-cases/gateways.types';

const RECEIVE_BATCH_SIZE = 32;
/** Long enough that pop receipts stay valid while a notice is sent and the messages are deleted. */
const VISIBILITY_TIMEOUT_SECONDS = 900;

export class AzureFailureQueueGateway implements FailureQueueGateway {
  private readonly connectionString: string | undefined;

  constructor(connectionString: string | undefined) {
    this.connectionString = connectionString;
  }

  async listQueues(): Promise<string[]> {
    const names: string[] = [];
    for await (const queue of this.service().listQueues()) {
      names.push(queue.name);
    }
    return names;
  }

  async scanQueue(queueName: string, maxMessages: number): Promise<FailureQueueScan> {
    const queueClient = this.service().getQueueClient(queueName);
    const receive = () =>
      queueClient.receiveMessages({
        numberOfMessages: RECEIVE_BATCH_SIZE,
        visibilityTimeout: VISIBILITY_TIMEOUT_SECONDS,
      });

    const seen = new Map<string, FailureQueueMessage>();
    const messages = () => [...seen.values()];
    let count: number | undefined;
    let drained = false;
    try {
      count = (await queueClient.getProperties()).approximateMessagesCount;
      const target = Math.min(count ?? maxMessages, maxMessages);
      while (seen.size < target) {
        const response = await receive();
        if (response.receivedMessageItems.length === 0) {
          drained = true;
          break;
        }
        let added = false;
        for (const item of response.receivedMessageItems) {
          const already = seen.get(item.messageId);
          if (already) {
            seen.set(item.messageId, {
              ...already,
              popReceipt: item.popReceipt,
              dequeueCount: item.dequeueCount,
            });
            continue;
          }
          if (seen.size >= maxMessages) {
            continue;
          }
          seen.set(item.messageId, {
            messageId: item.messageId,
            popReceipt: item.popReceipt,
            insertedOn: item.insertedOn ?? new Date(0),
            dequeueCount: item.dequeueCount,
            body: Buffer.from(item.messageText, 'base64').toString('utf-8'),
          });
          added = true;
        }
        if (!added) {
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof RestError && error.statusCode === 404)) {
        throw error;
      }
      return { messages: messages(), complete: true };
    }

    const complete = count === undefined ? drained : seen.size >= count;
    return { messages: messages(), complete };
  }

  async deleteMessage(queueName: string, message: FailureQueueMessage): Promise<void> {
    await this.service()
      .getQueueClient(queueName)
      .deleteMessage(message.messageId, message.popReceipt);
  }

  private service(): QueueServiceClient {
    if (!this.connectionString) {
      throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
    }
    return QueueServiceClient.fromConnectionString(this.connectionString);
  }
}

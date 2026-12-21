import { QueueServiceClient, RestError } from '@azure/storage-queue';
import { FailureQueueGateway, FailureQueueScan } from '../../../use-cases/gateways.types';

const RECEIVE_BATCH_SIZE = 32;
const VISIBILITY_TIMEOUT_SECONDS = 60;

export class AzureFailureQueueGateway implements FailureQueueGateway {
  private readonly connectionString: string | undefined;

  constructor(connectionString: string | undefined) {
    this.connectionString = connectionString;
  }

  async listQueues(): Promise<string[]> {
    if (!this.connectionString) {
      throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
    }

    const names: string[] = [];
    for await (const queue of QueueServiceClient.fromConnectionString(
      this.connectionString,
    ).listQueues()) {
      names.push(queue.name);
    }
    return names;
  }

  async scanQueue(queueName: string, maxMessages: number): Promise<FailureQueueScan> {
    if (!this.connectionString) {
      throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
    }

    const queueClient = QueueServiceClient.fromConnectionString(
      this.connectionString,
    ).getQueueClient(queueName);
    const receive = () =>
      queueClient.receiveMessages({
        numberOfMessages: RECEIVE_BATCH_SIZE,
        visibilityTimeout: VISIBILITY_TIMEOUT_SECONDS,
      });

    const seen = new Map<string, Date>();
    let complete = false;
    try {
      for (;;) {
        const response = await receive();
        if (response.receivedMessageItems.length === 0) {
          complete = true;
          break;
        }
        let added = false;
        let overflow = false;
        for (const item of response.receivedMessageItems) {
          if (seen.has(item.messageId)) {
            continue;
          }
          if (seen.size >= maxMessages) {
            overflow = true;
            break;
          }
          seen.set(item.messageId, item.insertedOn);
          added = true;
        }
        if (overflow || !added) {
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof RestError && error.statusCode === 404)) {
        throw error;
      }
      complete = true;
    }

    return {
      messages: [...seen].map(([messageId, insertedOn]) => ({ messageId, insertedOn })),
      complete,
    };
  }
}

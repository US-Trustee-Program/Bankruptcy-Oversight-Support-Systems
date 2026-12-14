import { QueueServiceClient, RestError } from '@azure/storage-queue';
import { FailureQueueGateway } from '../../../use-cases/gateways.types';

const RECEIVE_BATCH_SIZE = 32;
const VISIBILITY_TIMEOUT_SECONDS = 60;

export class AzureFailureQueueGateway implements FailureQueueGateway {
  private readonly connectionString: string | undefined;

  constructor(connectionString: string | undefined) {
    this.connectionString = connectionString;
  }

  async listInsertionTimes(queueName: string): Promise<Date[]> {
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
    try {
      let response = await receive();
      while (response.receivedMessageItems.length > 0) {
        let added = false;
        for (const item of response.receivedMessageItems) {
          if (!seen.has(item.messageId)) {
            seen.set(item.messageId, item.insertedOn);
            added = true;
          }
        }
        if (!added) {
          break;
        }
        response = await receive();
      }
    } catch (error) {
      // Open for team discussion: a 404 after some batches were read returns [], discarding the times already collected.
      if (error instanceof RestError && error.statusCode === 404) {
        return [];
      }
      throw error;
    }

    return [...seen.values()];
  }
}

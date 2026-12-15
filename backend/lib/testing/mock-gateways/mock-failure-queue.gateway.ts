import { FailureQueueGateway } from '../../use-cases/gateways.types';

/** Holds no messages unless a test seeds them, so every queue reads as empty. */
export class MockFailureQueueGateway implements FailureQueueGateway {
  private readonly insertionTimes = new Map<string, Date[]>();

  seed(queueName: string, times: Date[]): void {
    this.insertionTimes.set(queueName, times);
  }

  async listInsertionTimes(queueName: string): Promise<Date[]> {
    return this.insertionTimes.get(queueName) ?? [];
  }
}

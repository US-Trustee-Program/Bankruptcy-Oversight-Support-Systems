import {
  FailureQueueGateway,
  FailureQueueMessage,
  FailureQueueScan,
} from '../../use-cases/gateways.types';

/** Holds no messages unless a test seeds them, so every queue reads as empty. */
export class MockFailureQueueGateway implements FailureQueueGateway {
  private readonly queues = new Map<string, FailureQueueMessage[]>();

  seed(queueName: string, messages: FailureQueueMessage[]): void {
    this.queues.set(queueName, messages);
  }

  async listQueues(): Promise<string[]> {
    return [...this.queues.keys()];
  }

  async scanQueue(queueName: string, maxMessages: number): Promise<FailureQueueScan> {
    const all = this.queues.get(queueName) ?? [];
    return { messages: all.slice(0, maxMessages), complete: all.length <= maxMessages };
  }
}

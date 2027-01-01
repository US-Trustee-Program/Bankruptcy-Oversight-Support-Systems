import {
  FailureQueueGateway,
  FailureQueueMessage,
  FailureQueueScan,
} from '../../use-cases/gateways.types';

/** Holds no messages unless a test seeds them, so every queue reads as empty. */
export class MockFailureQueueGateway implements FailureQueueGateway {
  private readonly queues = new Map<string, FailureQueueMessage[]>();
  readonly deleted: { queueName: string; messageId: string }[] = [];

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

  async deleteMessage(queueName: string, message: FailureQueueMessage): Promise<void> {
    this.deleted.push({ queueName, messageId: message.messageId });
    const remaining = (this.queues.get(queueName) ?? []).filter(
      (candidate) => candidate.messageId !== message.messageId,
    );
    this.queues.set(queueName, remaining);
  }
}

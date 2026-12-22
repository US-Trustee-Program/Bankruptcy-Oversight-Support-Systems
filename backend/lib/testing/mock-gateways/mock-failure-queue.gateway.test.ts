import { MockFailureQueueGateway } from './mock-failure-queue.gateway';

describe('MockFailureQueueGateway', () => {
  test('reads an unseeded queue as empty and complete', async () => {
    expect(await new MockFailureQueueGateway().scanQueue('sync-cases-dlq', 10)).toEqual({
      messages: [],
      complete: true,
    });
  });

  test('returns the seeded messages for a queue', async () => {
    const gateway = new MockFailureQueueGateway();
    const messages = [{ messageId: 'm1', insertedOn: new Date('2026-12-10T00:00:00Z') }];
    gateway.seed('sync-cases-dlq', messages);

    expect(await gateway.scanQueue('sync-cases-dlq', 10)).toEqual({ messages, complete: true });
    expect(await gateway.scanQueue('case-closed-event-dlq', 10)).toEqual({
      messages: [],
      complete: true,
    });
  });

  test('stops at the cap and reports the scan as incomplete', async () => {
    const gateway = new MockFailureQueueGateway();
    gateway.seed('sync-cases-dlq', [
      { messageId: 'm1', insertedOn: new Date('2026-12-10T00:00:00Z') },
      { messageId: 'm2', insertedOn: new Date('2026-12-10T00:00:01Z') },
    ]);

    const scan = await gateway.scanQueue('sync-cases-dlq', 1);

    expect(scan.messages.map((message) => message.messageId)).toEqual(['m1']);
    expect(scan.complete).toBe(false);
  });

  test('reports a queue with exactly the cap as complete, matching the Azure gateway', async () => {
    const gateway = new MockFailureQueueGateway();
    gateway.seed('sync-cases-dlq', [
      { messageId: 'm1', insertedOn: new Date('2026-12-10T00:00:00Z') },
      { messageId: 'm2', insertedOn: new Date('2026-12-10T00:00:01Z') },
    ]);

    expect((await gateway.scanQueue('sync-cases-dlq', 2)).complete).toBe(true);
  });
});

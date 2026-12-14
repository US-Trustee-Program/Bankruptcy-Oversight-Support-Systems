import { MockFailureQueueGateway } from './mock-failure-queue.gateway';

describe('MockFailureQueueGateway', () => {
  test('reads an unseeded queue as empty', async () => {
    expect(await new MockFailureQueueGateway().listInsertionTimes('sync-cases-dlq')).toEqual([]);
  });

  test('returns the insertion times seeded for a queue', async () => {
    const gateway = new MockFailureQueueGateway();
    const times = [new Date('2026-12-10T00:00:00Z')];
    gateway.seed('sync-cases-dlq', times);

    expect(await gateway.listInsertionTimes('sync-cases-dlq')).toEqual(times);
    expect(await gateway.listInsertionTimes('case-closed-event-dlq')).toEqual([]);
  });
});

import { isReportedFailureQueue } from './failure-queues';

describe('failure queue rule', () => {
  test.each([
    ['sync-cases-dlq', true],
    ['some-dataflow-start-poison', true],
    ['some-dataflow-hard-stop', true],
    ['some-dataflow-start', false],
    ['sync-cases-dlq-poison', true],
    ['migrate-trustees-dlq', true],
    ['migrate-trustees-new-step-poison', true],
    ['mydlq', false],
    ['dlq', false],
    ['sync-cases-dlq-extra', false],
    ['sync-cases-poison-queue', false],
  ])('%s is reported: %s', (queue, reported) => {
    expect(isReportedFailureQueue(queue)).toBe(reported);
  });
});

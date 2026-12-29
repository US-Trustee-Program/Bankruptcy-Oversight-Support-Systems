import { isReportedFailureQueue } from './failure-queues';

describe('failure queue rule', () => {
  test.each([
    ['sync-cases-dlq', true],
    ['some-dataflow-start-poison', true],
    ['some-dataflow-hard-stop', true],
    ['some-dataflow-start', false],
    ['sync-cases-dlq-poison', true],
  ])('%s is reported: %s', (queue, reported) => {
    expect(isReportedFailureQueue(queue)).toBe(reported);
  });

  test('MIGRATE-TRUSTEES failure queues are reported like any other', () => {
    expect(isReportedFailureQueue('migrate-trustees-dlq')).toBe(true);
    expect(isReportedFailureQueue('migrate-trustees-new-step-poison')).toBe(true);
  });
});

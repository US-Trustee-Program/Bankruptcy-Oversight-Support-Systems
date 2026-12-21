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

  test('every MIGRATE-TRUSTEES queue is not reported, including ones added later', () => {
    expect(isReportedFailureQueue('migrate-trustees-dlq')).toBe(false);
    expect(isReportedFailureQueue('migrate-trustees-new-step-poison')).toBe(false);
  });
});

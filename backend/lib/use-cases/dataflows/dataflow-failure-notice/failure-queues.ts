/** A failure queue is a queue whose name ends in one of these suffixes. */
const FAILURE_QUEUE_SUFFIX = /-(dlq|hard-stop|poison)$/;

export function isReportedFailureQueue(queue: string): boolean {
  return FAILURE_QUEUE_SUFFIX.test(queue);
}

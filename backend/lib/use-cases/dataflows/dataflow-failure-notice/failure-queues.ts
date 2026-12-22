const MIGRATE_TRUSTEES_EXCLUDED = 'MIGRATE-TRUSTEES excluded (Q2)';

/** A failure queue is a queue whose name ends in one of these suffixes. */
const FAILURE_QUEUE_SUFFIX = /-(dlq|hard-stop|poison)$/;

type ExcludedFailureQueuePrefix = { prefix: string; reason: string };

const EXCLUDED_FAILURE_QUEUE_PREFIXES: readonly ExcludedFailureQueuePrefix[] = [
  { prefix: 'migrate-trustees-', reason: MIGRATE_TRUSTEES_EXCLUDED },
];

export function isReportedFailureQueue(queue: string): boolean {
  return (
    FAILURE_QUEUE_SUFFIX.test(queue) &&
    !EXCLUDED_FAILURE_QUEUE_PREFIXES.some((entry) => queue.startsWith(entry.prefix))
  );
}

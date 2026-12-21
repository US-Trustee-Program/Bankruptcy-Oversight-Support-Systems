export type FailureQueue = {
  dataflow: string;
  queue: string;
};

export type IgnoredFailureQueue = FailureQueue & {
  reason: string;
};

const DRAINED_BY_RETRY = 'drained: handleError routes to a retry queue, so this is not a dead end';
const HANDLED_BY_POISON_HANDLER = 'handled: poison handler forwards to the DLQ';
const LOG_ONLY_POISON = 'log-only poison handler (CAMS-968)';
const MIGRATE_TRUSTEES_EXCLUDED = 'MIGRATE-TRUSTEES excluded (Q2)';

export const UNCONSUMED_FAILURE_QUEUES: readonly FailureQueue[] = [
  { dataflow: 'SYNC-CASES', queue: 'sync-cases-dlq' },
  {
    dataflow: 'BACKFILL-CASE-APPOINTMENT-DATES',
    queue: 'backfill-case-appointment-dates-dlq-poison',
  },
  {
    dataflow: 'BACKFILL-CASE-APPOINTMENT-DATES',
    queue: 'backfill-case-appointment-dates-hard-stop',
  },
  {
    dataflow: 'BACKFILL-CASE-APPOINTMENT-DATES',
    queue: 'backfill-case-appointment-dates-page-poison',
  },
  {
    dataflow: 'BACKFILL-CASE-APPOINTMENT-DATES',
    queue: 'backfill-case-appointment-dates-retry-poison',
  },
  {
    dataflow: 'BACKFILL-CASE-APPOINTMENT-DATES',
    queue: 'backfill-case-appointment-dates-start-poison',
  },
  {
    dataflow: 'BACKFILL-CONSOLIDATION-ORDER-TASK-DATE',
    queue: 'backfill-consolidation-order-task-date-dlq',
  },
  {
    dataflow: 'BACKFILL-CONSOLIDATION-ORDER-TASK-DATE',
    queue: 'backfill-consolidation-order-task-date-page-poison',
  },
  {
    dataflow: 'BACKFILL-CONSOLIDATION-ORDER-TASK-DATE',
    queue: 'backfill-consolidation-order-task-date-start-poison',
  },
  { dataflow: 'BACKFILL-PHONETIC-TOKENS', queue: 'backfill-phonetic-tokens-dlq-poison' },
  { dataflow: 'BACKFILL-PHONETIC-TOKENS', queue: 'backfill-phonetic-tokens-hard-stop' },
  { dataflow: 'BACKFILL-PHONETIC-TOKENS', queue: 'backfill-phonetic-tokens-page-poison' },
  { dataflow: 'BACKFILL-PHONETIC-TOKENS', queue: 'backfill-phonetic-tokens-retry-poison' },
  { dataflow: 'BACKFILL-PHONETIC-TOKENS', queue: 'backfill-phonetic-tokens-start-poison' },
  { dataflow: 'BACKFILL-TRANSFER-ORDER-TASK-DATE', queue: 'backfill-transfer-order-task-date-dlq' },
  {
    dataflow: 'BACKFILL-TRANSFER-ORDER-TASK-DATE',
    queue: 'backfill-transfer-order-task-date-page-poison',
  },
  {
    dataflow: 'BACKFILL-TRANSFER-ORDER-TASK-DATE',
    queue: 'backfill-transfer-order-task-date-start-poison',
  },
  { dataflow: 'BACKFILL-TRUSTEE-PHONETIC-TOKENS', queue: 'backfill-trustee-phonetic-tokens-dlq' },
  {
    dataflow: 'BACKFILL-TRUSTEE-PHONETIC-TOKENS',
    queue: 'backfill-trustee-phonetic-tokens-start-poison',
  },
  {
    dataflow: 'BACKFILL-TRUSTEE-VERIFICATION-TASK-DATE',
    queue: 'backfill-trustee-verification-task-date-dlq',
  },
  {
    dataflow: 'BACKFILL-TRUSTEE-VERIFICATION-TASK-DATE',
    queue: 'backfill-trustee-verification-task-date-page-poison',
  },
  {
    dataflow: 'BACKFILL-TRUSTEE-VERIFICATION-TASK-DATE',
    queue: 'backfill-trustee-verification-task-date-start-poison',
  },
  { dataflow: 'BACKFILL-UNASSIGNED-ON', queue: 'backfill-unassigned-on-dlq-poison' },
  { dataflow: 'BACKFILL-UNASSIGNED-ON', queue: 'backfill-unassigned-on-hard-stop' },
  { dataflow: 'BACKFILL-UNASSIGNED-ON', queue: 'backfill-unassigned-on-page-poison' },
  { dataflow: 'BACKFILL-UNASSIGNED-ON', queue: 'backfill-unassigned-on-retry-poison' },
  { dataflow: 'BACKFILL-UNASSIGNED-ON', queue: 'backfill-unassigned-on-start-poison' },
  { dataflow: 'CASE-ASSIGNMENT-EVENT', queue: 'case-assignment-event-dlq' },
  { dataflow: 'CASE-ASSIGNMENT-EVENT', queue: 'case-assignment-event-poison' },
  { dataflow: 'CASE-CLOSED-EVENT', queue: 'case-closed-event-dlq' },
  { dataflow: 'CASE-CLOSED-EVENT', queue: 'case-closed-event-poison' },
  { dataflow: 'CORRECT-TRUSTEE-ZOOM-PHONES', queue: 'correct-trustee-zoom-phones-start-poison' },
  { dataflow: 'DIVISION-CHANGE-CLEANUP-MIGRATION', queue: 'division-change-cleanup-migration-dlq' },
  {
    dataflow: 'DIVISION-CHANGE-CLEANUP-MIGRATION',
    queue: 'division-change-cleanup-migration-start-poison',
  },
  { dataflow: 'FIX-CHAPTER-7-APPOINTMENTS', queue: 'fix-chapter-7-appointments-dlq' },
  { dataflow: 'FIX-CHAPTER-7-APPOINTMENTS', queue: 'fix-chapter-7-appointments-reader-poison' },
  { dataflow: 'FIX-CHAPTER-7-APPOINTMENTS', queue: 'fix-chapter-7-appointments-start-poison' },
  { dataflow: 'FIX-CHAPTER-7-APPOINTMENTS', queue: 'fix-chapter-7-appointments-writer-poison' },
  { dataflow: 'HANDLE-MISSED-DIVISION-CHANGES', queue: 'handle-missed-division-changes-dlq' },
  {
    dataflow: 'HANDLE-MISSED-DIVISION-CHANGES',
    queue: 'handle-missed-division-changes-start-poison',
  },
  { dataflow: 'HEAL-SENTINEL-CASE-APPOINTMENTS', queue: 'heal-sentinel-case-appointments-dlq' },
  { dataflow: 'HEAL-SENTINEL-CASE-APPOINTMENTS', queue: 'heal-sentinel-case-appointments-poison' },
  { dataflow: 'IMPORT-ZOOM-CSV', queue: 'import-zoom-csv-start-poison' },
  { dataflow: 'MIGRATE-AD-PERMISSIONS', queue: 'migrate-ad-permissions-start-poison' },
  { dataflow: 'MIGRATE-ASSIGNEES', queue: 'migrate-assignees-start-poison' },
  { dataflow: 'MIGRATE-CASES', queue: 'migrate-cases-dlq-poison' },
  { dataflow: 'MIGRATE-CASES', queue: 'migrate-cases-hard-stop' },
  { dataflow: 'MIGRATE-CASES', queue: 'migrate-cases-page-poison' },
  { dataflow: 'MIGRATE-CASES', queue: 'migrate-cases-retry-poison' },
  { dataflow: 'MIGRATE-CASES', queue: 'migrate-cases-start-poison' },
  {
    dataflow: 'MIGRATE-CHILDCASES-TO-MEMBERCASES',
    queue: 'migrate-childcases-to-membercases-hard-stop',
  },
  {
    dataflow: 'MIGRATE-CHILDCASES-TO-MEMBERCASES',
    queue: 'migrate-childcases-to-membercases-start-poison',
  },
  { dataflow: 'MIGRATE-CONSOLIDATIONS', queue: 'migrate-consolidations-hard-stop' },
  { dataflow: 'MIGRATE-CONSOLIDATIONS', queue: 'migrate-consolidations-page-poison' },
  { dataflow: 'MIGRATE-CONSOLIDATIONS', queue: 'migrate-consolidations-start-poison' },
  { dataflow: 'MIGRATE-ORDERTYPE-TO-TASKTYPE', queue: 'migrate-ordertype-to-tasktype-hard-stop' },
  {
    dataflow: 'MIGRATE-ORDERTYPE-TO-TASKTYPE',
    queue: 'migrate-ordertype-to-tasktype-start-poison',
  },
  { dataflow: 'RESYNC-CASES-BY-DATE', queue: 'resync-cases-by-date-dlq-poison' },
  { dataflow: 'RESYNC-CASES-BY-DATE', queue: 'resync-cases-by-date-hard-stop' },
  { dataflow: 'RESYNC-CASES-BY-DATE', queue: 'resync-cases-by-date-retry-poison' },
  { dataflow: 'RESYNC-CASES-BY-DATE', queue: 'resync-cases-by-date-start-poison' },
  { dataflow: 'RESYNC-CASES-BY-DATE', queue: 'resync-cases-by-date-writer-poison' },
  { dataflow: 'RESYNC-REMAINING-CASES', queue: 'resync-remaining-cases-dlq-poison' },
  { dataflow: 'RESYNC-REMAINING-CASES', queue: 'resync-remaining-cases-hard-stop' },
  { dataflow: 'RESYNC-REMAINING-CASES', queue: 'resync-remaining-cases-page-poison' },
  { dataflow: 'RESYNC-REMAINING-CASES', queue: 'resync-remaining-cases-retry-poison' },
  { dataflow: 'RESYNC-REMAINING-CASES', queue: 'resync-remaining-cases-start-poison' },
  {
    dataflow: 'RESYNC-TERMINAL-TRANSACTION-CASES',
    queue: 'resync-terminal-transaction-cases-dlq-poison',
  },
  {
    dataflow: 'RESYNC-TERMINAL-TRANSACTION-CASES',
    queue: 'resync-terminal-transaction-cases-hard-stop',
  },
  {
    dataflow: 'RESYNC-TERMINAL-TRANSACTION-CASES',
    queue: 'resync-terminal-transaction-cases-page-poison',
  },
  {
    dataflow: 'RESYNC-TERMINAL-TRANSACTION-CASES',
    queue: 'resync-terminal-transaction-cases-retry-poison',
  },
  {
    dataflow: 'RESYNC-TERMINAL-TRANSACTION-CASES',
    queue: 'resync-terminal-transaction-cases-start-poison',
  },
  { dataflow: 'SYNC-ACMS-PROFESSIONAL-IDS', queue: 'sync-acms-professional-ids-dlq' },
  { dataflow: 'SYNC-ACMS-PROFESSIONAL-IDS', queue: 'sync-acms-professional-ids-page-poison' },
  { dataflow: 'SYNC-ACMS-PROFESSIONAL-IDS', queue: 'sync-acms-professional-ids-start-poison' },
  { dataflow: 'SYNC-CASES', queue: 'sync-cases-start-poison' },
  { dataflow: 'SYNC-DELETED-CASES', queue: 'sync-deleted-cases-dlq' },
  { dataflow: 'SYNC-DELETED-CASES', queue: 'sync-deleted-cases-poison' },
  { dataflow: 'SYNC-TRUSTEE-CASE-APPOINTMENTS', queue: 'sync-trustee-case-appointments-dlq' },
  {
    dataflow: 'SYNC-TRUSTEE-CASE-APPOINTMENTS',
    queue: 'sync-trustee-case-appointments-heal-poison',
  },
  {
    dataflow: 'SYNC-TRUSTEE-CASE-APPOINTMENTS',
    queue: 'sync-trustee-case-appointments-page-poison',
  },
  {
    dataflow: 'SYNC-TRUSTEE-CASE-APPOINTMENTS',
    queue: 'sync-trustee-case-appointments-start-poison',
  },
  { dataflow: 'TRUSTEE-CHANGE-NOTIFICATION-EVENT', queue: 'trustee-change-notification-event-dlq' },
  {
    dataflow: 'TRUSTEE-CHANGE-NOTIFICATION-EVENT',
    queue: 'trustee-change-notification-event-poison',
  },
  { dataflow: 'TRUSTEE-DATA-REPORT', queue: 'trustee-data-report-dlq' },
  { dataflow: 'TRUSTEE-DATA-REPORT', queue: 'trustee-data-report-page-poison' },
  { dataflow: 'TRUSTEE-DATA-REPORT', queue: 'trustee-data-report-start-poison' },
  { dataflow: 'TRUSTEE-MATCH-VERIFICATION-REMAP', queue: 'trustee-match-verification-remap-dlq' },
  {
    dataflow: 'TRUSTEE-MATCH-VERIFICATION-REMAP',
    queue: 'trustee-match-verification-remap-poison',
  },
];

// Open for team discussion: no test checks that each ignored entry has a non-empty reason.
export const IGNORED_FAILURE_QUEUES: readonly IgnoredFailureQueue[] = [
  {
    dataflow: 'BACKFILL-CASE-APPOINTMENT-DATES',
    queue: 'backfill-case-appointment-dates-dlq',
    reason: DRAINED_BY_RETRY,
  },
  {
    dataflow: 'BACKFILL-PHONETIC-TOKENS',
    queue: 'backfill-phonetic-tokens-dlq',
    reason: DRAINED_BY_RETRY,
  },
  {
    dataflow: 'BACKFILL-UNASSIGNED-ON',
    queue: 'backfill-unassigned-on-dlq',
    reason: DRAINED_BY_RETRY,
  },
  {
    dataflow: 'DIVISION-CHANGE-CLEANUP-MIGRATION',
    queue: 'division-change-cleanup-migration-fix-poison',
    reason: LOG_ONLY_POISON,
  },
  {
    dataflow: 'HANDLE-MISSED-DIVISION-CHANGES',
    queue: 'handle-missed-division-changes-check-poison',
    reason: HANDLED_BY_POISON_HANDLER,
  },
  { dataflow: 'MIGRATE-CASES', queue: 'migrate-cases-dlq', reason: DRAINED_BY_RETRY },
  {
    dataflow: 'MIGRATE-TRUSTEES',
    queue: 'migrate-trustees-dlq',
    reason: MIGRATE_TRUSTEES_EXCLUDED,
  },
  {
    dataflow: 'MIGRATE-TRUSTEES',
    queue: 'migrate-trustees-dlq-poison',
    reason: MIGRATE_TRUSTEES_EXCLUDED,
  },
  {
    dataflow: 'MIGRATE-TRUSTEES',
    queue: 'migrate-trustees-failed-appointments',
    reason: MIGRATE_TRUSTEES_EXCLUDED,
  },
  {
    dataflow: 'MIGRATE-TRUSTEES',
    queue: 'migrate-trustees-heal-page-poison',
    reason: MIGRATE_TRUSTEES_EXCLUDED,
  },
  {
    dataflow: 'MIGRATE-TRUSTEES',
    queue: 'migrate-trustees-heal-unmatched-professional-ids',
    reason: MIGRATE_TRUSTEES_EXCLUDED,
  },
  {
    dataflow: 'MIGRATE-TRUSTEES',
    queue: 'migrate-trustees-page-poison',
    reason: MIGRATE_TRUSTEES_EXCLUDED,
  },
  {
    dataflow: 'MIGRATE-TRUSTEES',
    queue: 'migrate-trustees-start-poison',
    reason: MIGRATE_TRUSTEES_EXCLUDED,
  },
  { dataflow: 'RESYNC-CASES-BY-DATE', queue: 'resync-cases-by-date-dlq', reason: DRAINED_BY_RETRY },
  {
    dataflow: 'RESYNC-REMAINING-CASES',
    queue: 'resync-remaining-cases-dlq',
    reason: DRAINED_BY_RETRY,
  },
  {
    dataflow: 'RESYNC-TERMINAL-TRANSACTION-CASES',
    queue: 'resync-terminal-transaction-cases-dlq',
    reason: DRAINED_BY_RETRY,
  },
  { dataflow: 'SYNC-CASES', queue: 'sync-cases-page-poison', reason: HANDLED_BY_POISON_HANDLER },
];

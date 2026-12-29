export const DATAFLOW_FAILURE_NOTICE_ENVIRONMENT_LABELS = [
  'production',
  'staging',
  'development',
  'localhost',
] as const;

export type DataflowFailureNoticeEnvironmentLabel =
  (typeof DATAFLOW_FAILURE_NOTICE_ENVIRONMENT_LABELS)[number];

export function isDataflowFailureNoticeEnvironmentLabel(
  value: unknown,
): value is DataflowFailureNoticeEnvironmentLabel {
  return DATAFLOW_FAILURE_NOTICE_ENVIRONMENT_LABELS.some((label) => label === value);
}

export type SystemConfig = {
  dataflowFailureNoticeEnabled: boolean;
  /** Slack incoming-webhook URL. Empty when no webhook is set. */
  dataflowFailureNoticeWebhookUrl: string;
  /** Names the environment in each notice. Null when not set. */
  dataflowFailureNoticeEnvironmentLabel: DataflowFailureNoticeEnvironmentLabel | null;
};

export type DataflowFailureNoticeWebhookStatus = 'configured' | 'not-configured' | 'invalid-url';

/** The most recent failure notice that could not be sent. Present only while that failure is unresolved. */
export type DataflowFailureNoticeLastFailureKind = 'list' | 'read' | 'capture' | 'send';

export type DataflowFailureNoticeLastFailure = {
  failedAt: string;
  kind: DataflowFailureNoticeLastFailureKind;
  reason: string;
};

export type SystemConfigStatus = SystemConfig & {
  dataflowFailureNoticeWebhookStatus: DataflowFailureNoticeWebhookStatus;
  dataflowFailureNoticeLastFailure?: DataflowFailureNoticeLastFailure;
};

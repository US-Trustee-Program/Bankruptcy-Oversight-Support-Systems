export type SystemConfig = {
  dataflowFailureNoticeEnabled: boolean;
  /** Slack incoming-webhook URL. Empty when no webhook is set. */
  dataflowFailureNoticeWebhookUrl: string;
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

export type SystemConfig = {
  dataflowFailureNoticeEnabled: boolean;
  /** Slack incoming-webhook URL. Empty when no webhook is set. */
  dataflowFailureNoticeWebhookUrl: string;
};

export type DataflowFailureNoticeWebhookStatus = 'configured' | 'not-configured' | 'invalid-url';

export type SystemConfigStatus = SystemConfig & {
  dataflowFailureNoticeWebhookStatus: DataflowFailureNoticeWebhookStatus;
};

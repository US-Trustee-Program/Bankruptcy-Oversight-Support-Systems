export type SystemConfig = {
  dataflowFailureNoticeEnabled: boolean;
};

export type DataflowFailureNoticeWebhookStatus =
  'configured' | 'not-configured' | 'invalid-url' | 'unresolved-reference';

export type SystemConfigStatus = SystemConfig & {
  dataflowFailureNoticeWebhookStatus: DataflowFailureNoticeWebhookStatus;
};

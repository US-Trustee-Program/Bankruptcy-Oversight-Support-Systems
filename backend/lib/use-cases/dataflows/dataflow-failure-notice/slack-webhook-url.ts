import { DataflowFailureNoticeWebhookStatus } from '@common/cams/system-config';

export const SLACK_WEBHOOK_HOST = 'hooks.slack.com';
const SLACK_WEBHOOK_PATH = /^\/services\/[^/]+/;
const EXPLICIT_PORT = /^https:\/\/hooks\.slack\.com:/i;

export function slackWebhookStatus(
  webhookUrl: string | undefined,
): DataflowFailureNoticeWebhookStatus {
  if (!webhookUrl) return 'not-configured';
  return parseSlackWebhookUrl(webhookUrl) ? 'configured' : 'invalid-url';
}

export function parseSlackWebhookUrl(webhookUrl: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(webhookUrl);
  } catch {
    return undefined;
  }

  if (
    url.protocol !== 'https:' ||
    url.hostname !== SLACK_WEBHOOK_HOST ||
    url.username ||
    url.password ||
    EXPLICIT_PORT.test(webhookUrl) ||
    !SLACK_WEBHOOK_PATH.test(url.pathname)
  ) {
    return undefined;
  }

  return url;
}

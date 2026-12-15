import { FailureNoticeConfigStatus, FailureNoticeGateway } from '../../../use-cases/gateways.types';

const SLACK_WEBHOOK_HOST = 'hooks.slack.com';
const SEND_TIMEOUT_MS = 10_000;
const INVALID_URL_MESSAGE = 'Slack webhook URL is invalid';

function parseSlackWebhookUrl(webhookUrl: string | undefined): URL {
  if (!webhookUrl) {
    throw new Error('Slack webhook URL is not configured');
  }

  let url: URL;
  try {
    url = new URL(webhookUrl);
  } catch {
    throw new Error(INVALID_URL_MESSAGE);
  }

  if (
    url.protocol !== 'https:' ||
    url.hostname !== SLACK_WEBHOOK_HOST ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error(INVALID_URL_MESSAGE);
  }

  return url;
}

export class SlackWebhookFailureNoticeGateway implements FailureNoticeGateway {
  constructor(private readonly webhookUrl: string | undefined) {}

  configStatus(): FailureNoticeConfigStatus {
    if (!this.webhookUrl) {
      return 'not-configured';
    }
    try {
      parseSlackWebhookUrl(this.webhookUrl);
      return 'configured';
    } catch {
      return 'invalid';
    }
  }

  async send(text: string): Promise<void> {
    const url = parseSlackWebhookUrl(this.webhookUrl);

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        redirect: 'error',
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch {
      throw new Error('Slack webhook post failed: network error');
    }

    await response.body?.cancel().catch(() => {});

    if (!response.ok) {
      throw new Error(`Slack webhook post failed: HTTP ${response.status}`);
    }
  }
}

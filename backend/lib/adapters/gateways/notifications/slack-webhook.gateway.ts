import {
  FailureNoticeConfigStatus,
  FailureNoticeGateway,
  FailureNoticeSendResult,
} from '../../../use-cases/gateways.types';

const SLACK_WEBHOOK_HOST = 'hooks.slack.com';
const SEND_TIMEOUT_MS = 10_000;

function parseSlackWebhookUrl(webhookUrl: string): URL | undefined {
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
    url.port
  ) {
    return undefined;
  }

  return url;
}

export class SlackWebhookFailureNoticeGateway implements FailureNoticeGateway {
  readonly destination = SLACK_WEBHOOK_HOST;

  constructor(private readonly webhookUrl: string | undefined) {}

  configStatus(): FailureNoticeConfigStatus {
    if (!this.webhookUrl) {
      return 'not-configured';
    }
    return parseSlackWebhookUrl(this.webhookUrl) ? 'configured' : 'invalid';
  }

  async send(text: string): Promise<FailureNoticeSendResult> {
    if (!this.webhookUrl) {
      return { sent: false, reason: 'not-configured' };
    }
    const url = parseSlackWebhookUrl(this.webhookUrl);
    if (!url) {
      return { sent: false, reason: 'invalid-url' };
    }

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
      return { sent: false, reason: 'network-error' };
    }

    await response.body?.cancel().catch(() => {});

    if (!response.ok) {
      return { sent: false, reason: 'http-refused', status: response.status };
    }
    return { sent: true };
  }
}

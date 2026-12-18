import {
  FailureNoticeConfigStatus,
  FailureNoticeGateway,
  FailureNoticeSendResult,
} from '../../../use-cases/gateways.types';
import {
  parseSlackWebhookUrl,
  SLACK_WEBHOOK_HOST,
} from '../../../use-cases/dataflows/dataflow-failure-notice/slack-webhook-url';

const SEND_TIMEOUT_MS = 10_000;

const PLAIN_ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

function networkFailure(detail?: string): FailureNoticeSendResult {
  return detail === undefined
    ? { sent: false, reason: 'network-error' }
    : { sent: false, reason: 'network-error', detail };
}

function networkErrorDetail(error: unknown): string | undefined {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'timeout';
  }
  const code =
    error instanceof Error ? (error.cause as { code?: unknown } | undefined)?.code : undefined;
  return typeof code === 'string' && PLAIN_ERROR_CODE.test(code) ? code : undefined;
}

export class SlackWebhookFailureNoticeGateway implements FailureNoticeGateway {
  readonly destination = SLACK_WEBHOOK_HOST;

  constructor(private readonly webhookUrl: string | undefined) {}

  configStatus(): FailureNoticeConfigStatus {
    if (!this.webhookUrl) {
      return 'not-configured';
    }
    return parseSlackWebhookUrl(this.webhookUrl) ? 'configured' : 'invalid-url';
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
        redirect: 'manual',
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (error) {
      return networkFailure(networkErrorDetail(error));
    }

    await response.body?.cancel().catch(() => {});

    if (response.status >= 300 && response.status < 400) {
      return networkFailure('redirect');
    }
    if (!response.ok) {
      return { sent: false, reason: 'http-refused', status: response.status };
    }
    return { sent: true };
  }
}

import { SlackWebhookFailureNoticeGateway } from './slack-webhook.gateway';

const WEBHOOK_URL = 'https://hooks.slack.com/services/T000/B000/secret-token-value';
const NOTICE = 'Failed production dataflow work (times UTC):';

function spyOnFetch() {
  return vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected fetch call'));
}

describe('SlackWebhookFailureNoticeGateway', () => {
  let fetchSpy: ReturnType<typeof spyOnFetch>;

  beforeEach(() => {
    fetchSpy = spyOnFetch();
  });

  test('posts the notice text as JSON to the webhook URL without following redirects', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('ok', { status: 200 }));

    await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toBe(WEBHOOK_URL);
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(init?.body).toBe(JSON.stringify({ text: NOTICE }));
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test('aborts the post after 10 seconds', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    fetchSpy.mockResolvedValueOnce(new Response('ok', { status: 200 }));

    await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE);

    expect(timeoutSpy).toHaveBeenCalledWith(10_000);
  });

  test.each([
    ['a successful', 200],
    ['a refused', 403],
  ])('releases the body of %s response so the connection can be reused', async (_label, status) => {
    const source = { cancel: async () => {} };
    const cancelSpy = vi.spyOn(source, 'cancel');
    fetchSpy.mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel: source.cancel }), { status }),
    );

    await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE).catch(() => {});

    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  test('reports a refused redirect as a fixed network error', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError('redirect mode is set to error'));

    const error = await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL)
      .send(NOTICE)
      .catch((e: Error) => e);

    expect((error as Error).message).toBe('Slack webhook post failed: network error');
  });

  test.each([
    ['not https', 'http://hooks.slack.com/services/T000'],
    ['another host', 'https://example.com/services/T000'],
    ['credentials', 'https://user:pass@hooks.slack.com/services/T000'], // pragma: allowlist secret
    ['a username only', 'https://user@hooks.slack.com/services/T000'],
    ['a password only', 'https://:pass@hooks.slack.com/services/T000'], // pragma: allowlist secret
    ['non-default port', 'https://hooks.slack.com:8443/services/T000'],
    ['a lookalike host', 'https://evilhooks.slack.com/services/T000'],
    ['a suffix host', 'https://hooks.slack.com.evil.com/services/T000'],
    ['the host in the path', 'https://evil.com/hooks.slack.com'],
    ['not a URL', 'not a url at all'],
  ])('rejects a webhook URL that is %s, without echoing it', async (_label, badUrl) => {
    const error = await new SlackWebhookFailureNoticeGateway(badUrl)
      .send(NOTICE)
      .catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Slack webhook URL is invalid');
    expect((error as Error).message).not.toContain(badUrl);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('configStatus', () => {
    test('reports a valid webhook URL as configured without calling Slack', () => {
      expect(new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).configStatus()).toBe('configured');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    test('reports a missing webhook URL as not-configured', () => {
      expect(new SlackWebhookFailureNoticeGateway(undefined).configStatus()).toBe('not-configured');
    });

    test.each([
      ['not https', 'http://hooks.slack.com/services/T000'],
      ['credentials', 'https://user:pass@hooks.slack.com/services/T000'], // pragma: allowlist secret
      ['a lookalike host', 'https://evilhooks.slack.com/services/T000'],
      [
        'an unresolved Key Vault reference',
        '@Microsoft.KeyVault(SecretUri=https://vault/secrets/x)',
      ],
    ])('reports a webhook URL that is %s as invalid', (_label, badUrl) => {
      expect(new SlackWebhookFailureNoticeGateway(badUrl).configStatus()).toBe('invalid');
    });
  });

  test('fails with a fixed message when the webhook URL is not configured', async () => {
    await expect(new SlackWebhookFailureNoticeGateway(undefined).send(NOTICE)).rejects.toThrow(
      'Slack webhook URL is not configured',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('throws a fixed message with the HTTP status when Slack refuses the post', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('invalid_token', { status: 403 }));

    const error = await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL)
      .send(NOTICE)
      .catch((e: Error) => e);

    expect((error as Error).message).toBe('Slack webhook post failed: HTTP 403');
  });

  test('throws a fixed network-error message that does not carry the URL or the cause', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError(`fetch failed for ${WEBHOOK_URL}`));

    const error = await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL)
      .send(NOTICE)
      .catch((e: Error) => e);

    expect((error as Error).message).toBe('Slack webhook post failed: network error');
    expect((error as Error).message).not.toContain('secret-token-value');
    expect((error as Error).cause).toBeUndefined();
  });

  test('never writes the webhook URL to the console on any failure path', async () => {
    const consoleSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'info').mockImplementation(() => {}),
      vi.spyOn(console, 'debug').mockImplementation(() => {}),
    ];
    fetchSpy.mockResolvedValueOnce(new Response('nope', { status: 500 }));
    fetchSpy.mockRejectedValueOnce(new TypeError(`boom ${WEBHOOK_URL}`));
    const gateway = new SlackWebhookFailureNoticeGateway(WEBHOOK_URL);

    await gateway.send(NOTICE).catch(() => {});
    await gateway.send(NOTICE).catch(() => {});

    for (const spy of consoleSpies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('secret-token-value');
    }
  });
});

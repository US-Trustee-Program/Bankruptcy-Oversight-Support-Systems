import { SlackWebhookFailureNoticeGateway } from './slack-webhook.gateway';

const WEBHOOK_URL = 'https://hooks.slack.com/services/T000/B000/secret-token-value'; // pragma: allowlist secret
const NOTICE = 'Failed dataflow work (times UTC):';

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
    expect(init?.redirect).toBe('manual');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(init?.body).toBe(JSON.stringify({ text: NOTICE }));
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test('reports a delivered notice as sent', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('ok', { status: 200 }));

    await expect(new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE)).resolves.toEqual({
      sent: true,
    });
  });

  test('aborts the post with the 10 second timeout signal', async () => {
    const timeoutSignal = new AbortController().signal;
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutSignal);
    fetchSpy.mockResolvedValueOnce(new Response('ok', { status: 200 }));

    await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE);

    expect(timeoutSpy).toHaveBeenCalledWith(10_000);
    expect(fetchSpy.mock.calls[0][1]?.signal).toBe(timeoutSignal);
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

    await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE);

    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  test('still reports the post as sent when releasing the body fails', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('socket reset'));
          },
        }),
        { status: 200 },
      ),
    );

    await expect(new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE)).resolves.toEqual({
      sent: true,
    });
  });

  test('reports a redirect as a network error with the redirect detail and does not follow it', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'https://example.com/elsewhere' } }),
    );

    await expect(new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE)).resolves.toEqual({
      sent: false,
      reason: 'network-error',
      detail: 'redirect',
    });
    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.redirect).toBe('manual');
  });

  test('reports a timeout as a network error with the timeout detail', async () => {
    fetchSpy.mockRejectedValueOnce(
      Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
      }),
    );

    await expect(new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE)).resolves.toEqual({
      sent: false,
      reason: 'network-error',
      detail: 'timeout',
    });
  });

  test('reports the connection error code as the network error detail', async () => {
    fetchSpy.mockRejectedValueOnce(
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('getaddrinfo ENOTFOUND hooks.slack.com'), {
          code: 'ENOTFOUND',
        }),
      }),
    );

    await expect(new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE)).resolves.toEqual({
      sent: false,
      reason: 'network-error',
      detail: 'ENOTFOUND',
    });
  });

  test('drops a connection error code that is not a plain code', async () => {
    fetchSpy.mockRejectedValueOnce(
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('unexpected'), { code: WEBHOOK_URL }),
      }),
    );

    const result = await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE);

    expect(result).toEqual({ sent: false, reason: 'network-error' });
    expect(JSON.stringify(result)).not.toContain('secret-token-value');
  });

  test('reports a refusal by Slack with the HTTP status', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('invalid_token', { status: 403 }));

    await expect(new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE)).resolves.toEqual({
      sent: false,
      reason: 'http-refused',
      status: 403,
    });
  });

  test('reports a 400 from Slack as a refusal with status 400, not as a redirect', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('invalid_payload', { status: 400 }));

    await expect(new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE)).resolves.toEqual({
      sent: false,
      reason: 'http-refused',
      status: 400,
    });
  });

  test.each([
    ['not https', 'http://hooks.slack.com/services/T000'],
    ['another host', 'https://example.com/services/T000'],
    ['credentials', 'https://user:pass@hooks.slack.com/services/T000'], // pragma: allowlist secret
    ['a username only', 'https://user@hooks.slack.com/services/T000'],
    ['a password only', 'https://:pass@hooks.slack.com/services/T000'], // pragma: allowlist secret
    ['non-default port', 'https://hooks.slack.com:8443/services/T000'],
    ['the default port written out', 'https://hooks.slack.com:443/services/T000/B000/tok'],
    ['an empty port', 'https://hooks.slack.com:/services/T000/B000/tok'],
    ['a lookalike host', 'https://evilhooks.slack.com/services/T000'],
    ['a suffix host', 'https://hooks.slack.com.evil.com/services/T000'],
    ['the host in the path', 'https://evil.com/hooks.slack.com'],
    ['the bare host with no path', 'https://hooks.slack.com/'],
    ['a path other than /services/', 'https://hooks.slack.com/anything'],
    ['a /services/ path with no webhook id', 'https://hooks.slack.com/services/'],
    [
      'an uppercase host with the default port written out',
      'HTTPS://HOOKS.SLACK.COM:443/services/T000',
    ],
    ['a path before /services/', 'https://hooks.slack.com/x/services/T000'],
    ['not a URL', 'not a url at all'],
  ])(
    'reports a webhook URL that is %s as invalid, without calling Slack',
    async (_label, badUrl) => {
      const result = await new SlackWebhookFailureNoticeGateway(badUrl).send(NOTICE);

      expect(result).toEqual({ sent: false, reason: 'invalid-url' });
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  test('reports an unset webhook URL as not-configured, without calling Slack', async () => {
    const result = await new SlackWebhookFailureNoticeGateway(undefined).send(NOTICE);

    expect(result).toEqual({ sent: false, reason: 'not-configured' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('results never carry the webhook URL or the text of an error', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError(`fetch failed for ${WEBHOOK_URL}`));
    const networkResult = await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE);

    fetchSpy.mockResolvedValueOnce(new Response('nope', { status: 500 }));
    const refusedResult = await new SlackWebhookFailureNoticeGateway(WEBHOOK_URL).send(NOTICE);

    for (const result of [networkResult, refusedResult]) {
      expect(JSON.stringify(result)).not.toContain('secret-token-value');
      expect(JSON.stringify(result)).not.toContain('fetch failed');
    }
  });

  test('names only the Slack host as its destination, never the webhook path or token', () => {
    const gateway = new SlackWebhookFailureNoticeGateway(WEBHOOK_URL);

    expect(gateway.destination).toBe('hooks.slack.com');
    expect(gateway.destination).not.toContain('secret-token-value');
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
      ['the default port written out', 'https://hooks.slack.com:443/services/T000/B000/tok'],
      ['a path other than /services/', 'https://hooks.slack.com/anything'],
      ['a /services/ path with no webhook id', 'https://hooks.slack.com/services/'],
    ])('reports a webhook URL that is %s as invalid', (_label, badUrl) => {
      expect(new SlackWebhookFailureNoticeGateway(badUrl).configStatus()).toBe('invalid-url');
    });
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

    await gateway.send(NOTICE);
    await gateway.send(NOTICE);

    for (const spy of consoleSpies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('secret-token-value');
    }
  });
});

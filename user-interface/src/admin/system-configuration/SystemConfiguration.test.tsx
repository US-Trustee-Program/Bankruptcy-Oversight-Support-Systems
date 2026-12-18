import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SystemConfiguration } from './SystemConfiguration';
import Api2 from '@/lib/models/api2';
import { GlobalAlertContext } from '@/App';

const WEBHOOK_URL = 'https://hooks.slack.com/services/T000/B000/ui-test'; // pragma: allowlist secret

function mountScreen() {
  const globalAlertRef = {
    current: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), show: vi.fn() },
  };
  render(
    <GlobalAlertContext.Provider value={globalAlertRef as never}>
      <SystemConfiguration />
    </GlobalAlertContext.Provider>,
  );
  return globalAlertRef.current;
}

describe('SystemConfiguration', () => {
  test('shows the stored setting and webhook URL and saves the whole page', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);
    const update = vi.spyOn(Api2, 'updateSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);

    const alerts = mountScreen();

    const checkbox = (await screen.findByLabelText(
      'Post dataflow failure notices to Slack',
    )) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect((screen.getByLabelText('Slack webhook URL') as HTMLInputElement).value).toBe(
      WEBHOOK_URL,
    );

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      }),
    );
    await waitFor(() => expect(alerts.success).toHaveBeenCalledWith('System configuration saved.'));
  });

  test('shows the notice setting unchecked and disabled when no webhook URL is set', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: '',
        dataflowFailureNoticeWebhookStatus: 'not-configured',
      },
    } as never);

    mountScreen();

    const checkbox = (await screen.findByLabelText(
      'Post dataflow failure notices to Slack',
    )) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(checkbox.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Slack webhook URL'), {
      target: { value: WEBHOOK_URL },
    });
    expect(checkbox.checked).toBe(true);
    expect(checkbox.disabled).toBe(false);
  });

  test('keeps Save disabled until the setting or the webhook URL changes', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);

    mountScreen();

    const save = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    const input = screen.getByLabelText('Slack webhook URL');
    fireEvent.change(input, { target: { value: `${WEBHOOK_URL}/changed` } });
    expect(save.disabled).toBe(false);

    fireEvent.change(input, { target: { value: WEBHOOK_URL } });
    expect(save.disabled).toBe(true);
  });

  test('saves an empty webhook URL to clear it and shows the warning', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);
    const update = vi.spyOn(Api2, 'updateSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: '',
        dataflowFailureNoticeWebhookStatus: 'not-configured',
      },
    } as never);

    mountScreen();

    fireEvent.change(await screen.findByLabelText('Slack webhook URL'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: '',
      }),
    );
    expect(await screen.findByText(/The Slack webhook is not set/)).toBeTruthy();
  });

  test('shows the server message when the webhook URL is rejected', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: '',
        dataflowFailureNoticeWebhookStatus: 'not-configured',
      },
    } as never);
    vi.spyOn(Api2, 'updateSystemConfig').mockRejectedValue(
      new Error('dataflowFailureNoticeWebhookUrl must be an incoming-webhook URL'),
    );

    mountScreen();

    fireEvent.change(await screen.findByLabelText('Slack webhook URL'), {
      target: { value: 'https://example.com/hook' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText(/Changes could not be saved: dataflowFailureNoticeWebhookUrl/),
    ).toBeTruthy();
  });

  test.each([
    {
      status: 'not-configured',
      message: /The Slack webhook is not set/,
    },
    {
      status: 'invalid-url',
      message: /The saved Slack webhook URL is not a valid hooks.slack.com URL/,
    },
  ] as const)(
    'shows a warning alert when the webhook status is $status',
    async ({ status, message }) => {
      vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
        data: {
          dataflowFailureNoticeEnabled: true,
          dataflowFailureNoticeWebhookUrl: '',
          dataflowFailureNoticeWebhookStatus: status,
        },
      } as never);

      mountScreen();

      const alert = await screen.findByTestId('alert-system-configuration-webhook-status');
      expect(alert).toHaveClass('usa-alert--warning');
      expect(alert).toHaveTextContent(message);
    },
  );

  test('shows no webhook warning when the webhook is configured', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);

    mountScreen();

    await screen.findByLabelText('Post dataflow failure notices to Slack');
    expect(screen.queryByTestId('alert-system-configuration-webhook-status')).toBeNull();
  });

  test('shows the last failed notice with its time and reason', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeLastFailure: {
          failedAt: '2026-12-10T12:00:00.000Z',
          reason: 'http-refused, HTTP 500',
        },
      },
    } as never);

    mountScreen();

    const alert = await screen.findByTestId('alert-system-configuration-last-failure');
    expect(alert).toHaveClass('usa-alert--warning');
    expect(alert).toHaveTextContent('could not be delivered to Slack');
    expect(alert).toHaveTextContent('(http-refused, HTTP 500)');
  });

  test('shows no last-failure alert when no failure is recorded', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);

    mountScreen();

    await screen.findByLabelText('Post dataflow failure notices to Slack');
    expect(screen.queryByTestId('alert-system-configuration-last-failure')).toBeNull();
  });

  test('shows an error when the setting cannot be loaded', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockRejectedValue(new Error('network down'));

    mountScreen();

    expect(await screen.findByText(/could not be loaded: network down/)).toBeTruthy();
  });
});

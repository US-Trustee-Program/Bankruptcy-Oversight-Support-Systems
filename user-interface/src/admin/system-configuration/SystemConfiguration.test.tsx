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
        dataflowFailureNoticeEnvironmentLabel: null,
      }),
    );
    await waitFor(() => expect(alerts.success).toHaveBeenCalledWith('System configuration saved.'));
  });

  test('shows a stored notice setting of off as unchecked', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);

    mountScreen();

    const checkbox = (await screen.findByLabelText(
      'Post dataflow failure notices to Slack',
    )) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(checkbox.disabled).toBe(false);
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

  test('enables Save for a change to the environment label alone', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeEnvironmentLabel: null,
      },
    } as never);

    mountScreen();

    const save = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement;
    fireEvent.change(await screen.findByLabelText('Environment label'), {
      target: { value: 'staging' },
    });

    expect(save.disabled).toBe(false);
  });

  test('enables Save when the saved environment label is cleared back to Not set', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeEnvironmentLabel: 'staging',
      },
    } as never);

    mountScreen();

    const save = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement;
    fireEvent.change(await screen.findByLabelText('Environment label'), {
      target: { value: '' },
    });

    expect(save.disabled).toBe(false);
  });

  test('disables Save while the save is in progress', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);
    let finishSave: (value: unknown) => void = () => {};
    vi.spyOn(Api2, 'updateSystemConfig').mockReturnValue(
      new Promise((resolve) => {
        finishSave = resolve;
      }) as never,
    );

    mountScreen();

    const save = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement;
    const checkbox = screen.getByLabelText('Post dataflow failure notices to Slack');
    fireEvent.click(checkbox);
    expect(save.disabled).toBe(false);

    fireEvent.click(save);
    await waitFor(() => expect(save.disabled).toBe(true));

    finishSave({
      data: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    });
    await waitFor(() => expect((checkbox as HTMLInputElement).checked).toBe(false));
  });

  test("shows the server's saved setting when it differs from the one sent", async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: false,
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

    mountScreen();

    const checkbox = (await screen.findByLabelText(
      'Post dataflow failure notices to Slack',
    )) as HTMLInputElement;
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeEnvironmentLabel: null,
      }),
    );
    await waitFor(() => expect(checkbox.checked).toBe(false));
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
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: '',
        dataflowFailureNoticeEnvironmentLabel: null,
      }),
    );
    expect(await screen.findByText(/The Slack webhook is not set/)).toBeTruthy();
  });

  test('shows the saved environment label', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeEnvironmentLabel: 'localhost',
      },
    } as never);

    mountScreen();

    expect(await screen.findByLabelText('Environment label')).toHaveValue('localhost');
  });

  test('saves the chosen environment label', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeEnvironmentLabel: null,
      },
    } as never);
    const update = vi.spyOn(Api2, 'updateSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeEnvironmentLabel: 'staging',
      },
    } as never);

    mountScreen();

    fireEvent.change(await screen.findByLabelText('Environment label'), {
      target: { value: 'staging' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeEnvironmentLabel: 'staging',
      }),
    );
  });

  test('links the save error to the webhook field and keeps it until the user saves again or cancels', async () => {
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

    const field = await screen.findByLabelText('Slack webhook URL');
    fireEvent.change(field, { target: { value: 'https://example.com/hook' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await screen.findByText(/Changes could not be saved: dataflowFailureNoticeWebhookUrl/);
    expect(field.getAttribute('aria-describedby')).toContain('system-configuration-save-error');
    expect(field.getAttribute('aria-describedby')).toContain(
      'dataflow-failure-notice-webhook-url-hint',
    );

    fireEvent.change(field, { target: { value: 'https://hooks.slack.com/services/T0/B0/x' } }); // pragma: allowlist secret

    expect(screen.getByText(/Changes could not be saved/)).toBeTruthy();
    expect(field.getAttribute('aria-describedby')).toContain('system-configuration-save-error');
  });

  test('shows the saved settings when a save is rejected, and cancel restores them', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);
    vi.spyOn(Api2, 'updateSystemConfig').mockRejectedValue(
      new Error('A Slack webhook URL is required to turn on dataflow failure notices'),
    );

    mountScreen();

    const field = (await screen.findByLabelText('Slack webhook URL')) as HTMLInputElement;
    const checkbox = screen.getByLabelText(
      'Post dataflow failure notices to Slack',
    ) as HTMLInputElement;
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const alert = await screen.findByText(/Changes could not be saved/);
    expect(alert.textContent).toContain(
      'Saved settings: notices on; webhook URL set; environment label not set.',
    );
    expect(alert.textContent).not.toContain(WEBHOOK_URL);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(field.value).toBe(WEBHOOK_URL);
    expect(checkbox.checked).toBe(true);
    expect(screen.queryByText(/Changes could not be saved/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  test('states the required URL format in the webhook field hint', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: '',
        dataflowFailureNoticeWebhookStatus: 'not-configured',
      },
    } as never);

    mountScreen();

    const field = await screen.findByLabelText('Slack webhook URL');
    expect(document.getElementById('dataflow-failure-notice-webhook-url-hint')).toHaveTextContent(
      'Must start with https://hooks.slack.com/services/',
    );
    expect(field).toHaveAccessibleDescription(expect.stringContaining('Must start with'));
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
          kind: 'send',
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

  test('says the queues could not be read when the failure queues cannot be listed', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeLastFailure: {
          failedAt: '2026-12-10T12:00:00.000Z',
          kind: 'list',
          reason: 'HTTP 403',
        },
      },
    } as never);

    mountScreen();

    const alert = await screen.findByTestId('alert-system-configuration-last-failure');
    expect(alert).toHaveTextContent('could not read the failure queues');
    expect(alert).toHaveTextContent('(HTTP 403)');
    expect(alert).toHaveTextContent('No notice was sent');
    expect(alert).not.toHaveTextContent('delivered to Slack');
  });

  test('says which failure queues could not be read', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeLastFailure: {
          failedAt: '2026-12-10T12:00:00.000Z',
          kind: 'read',
          reason: '2 failure queue(s)',
        },
      },
    } as never);

    mountScreen();

    const alert = await screen.findByTestId('alert-system-configuration-last-failure');
    expect(alert).toHaveTextContent('could not read 2 failure queue(s)');
    expect(alert).not.toHaveTextContent('delivered to Slack');
  });

  test('says failed messages could not be saved when the record cannot be written', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
        dataflowFailureNoticeWebhookStatus: 'configured',
        dataflowFailureNoticeLastFailure: {
          failedAt: '2026-12-10T12:00:00.000Z',
          kind: 'capture',
          reason: 'HTTP 403',
        },
      },
    } as never);

    mountScreen();

    const alert = await screen.findByTestId('alert-system-configuration-last-failure');
    expect(alert).toHaveTextContent('could not save failed messages to storage');
    expect(alert).toHaveTextContent('No notice was sent and the messages stay in their queues');
    expect(alert).not.toHaveTextContent('delivered to Slack');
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

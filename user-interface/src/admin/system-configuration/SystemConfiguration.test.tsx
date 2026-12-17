import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SystemConfiguration } from './SystemConfiguration';
import Api2 from '@/lib/models/api2';

describe('SystemConfiguration', () => {
  test('shows the stored setting and saves a change', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: { dataflowFailureNoticeEnabled: true },
    } as never);
    const update = vi
      .spyOn(Api2, 'updateSystemConfig')
      .mockResolvedValue({ data: { dataflowFailureNoticeEnabled: false } } as never);

    render(<SystemConfiguration />);

    const checkbox = (await screen.findByLabelText(
      'Post dataflow failure notices to Slack',
    )) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({ dataflowFailureNoticeEnabled: false }),
    );
    expect(await screen.findByText('System configuration saved.')).toBeTruthy();
  });

  test('warns when the Slack webhook is not configured', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookStatus: 'not-configured',
      },
    } as never);

    render(<SystemConfiguration />);

    expect(
      await screen.findByText(/The Slack webhook is not set. No failure notices are sent/),
    ).toBeTruthy();
  });

  test('shows no webhook warning when the webhook is configured', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockResolvedValue({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    } as never);

    render(<SystemConfiguration />);

    await screen.findByLabelText('Post dataflow failure notices to Slack');
    expect(screen.queryByText(/The Slack webhook/)).toBeNull();
  });

  test('shows an error when the setting cannot be loaded', async () => {
    vi.spyOn(Api2, 'getSystemConfig').mockRejectedValue(new Error('network down'));

    render(<SystemConfiguration />);

    expect(await screen.findByText(/could not be loaded: network down/)).toBeTruthy();
  });
});

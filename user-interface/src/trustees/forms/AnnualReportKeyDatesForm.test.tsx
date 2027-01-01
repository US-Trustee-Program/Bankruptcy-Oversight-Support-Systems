import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import AnnualReportKeyDatesForm from './AnnualReportKeyDatesForm';
import Api2 from '@/lib/models/api2';
import TestingUtilities, { CamsUserEvent } from '@/lib/testing/testing-utilities';
import { TrusteeUpcomingKeyDates } from '@common/cams/trustee-upcoming-key-dates';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { CamsRole } from '@common/cams/roles';
import { GlobalAlertContext } from '@/App';
import { getFiscalYearOptions } from './keyDatesInput';

const mockUseNavigate = vi.hoisted(() => vi.fn());
const mockUseParams = vi.hoisted(() =>
  vi.fn(() => ({ trusteeId: 'trustee-001', appointmentId: 'appointment-001' })),
);

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: mockUseNavigate,
    useParams: mockUseParams,
  };
});

const mockGlobalAlertRef = {
  current: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    show: vi.fn(),
    hide: vi.fn(),
    clear: vi.fn(),
  },
};

describe('AnnualReportKeyDatesForm', () => {
  const mockNavigate = vi.fn();
  let userEvent: CamsUserEvent;
  const currentYear = new Date().getFullYear();

  const storedDocument: TrusteeUpcomingKeyDates = {
    id: 'doc-001',
    documentType: 'TRUSTEE_UPCOMING_REPORT_DATES',
    trusteeId: 'trustee-001',
    appointmentId: 'appointment-001',
    createdBy: SYSTEM_USER_REFERENCE,
    createdOn: '2026-01-01T00:00:00.000Z',
    updatedBy: SYSTEM_USER_REFERENCE,
    updatedOn: '2026-01-01T00:00:00.000Z',
    annualReportCompletionYear: currentYear - 1,
    annualReportCompletionStatus: 'INCOMPLETE',
    // Owned by other cards; saving here must not disturb them.
    tprCompletionYear: currentYear,
    tprCompletionStatus: 'COMPLETE',
    tprReviewPeriodStart: '1900-04-01',
    tprReviewPeriodEnd: '1900-03-31',
    pastAudit: '2025-06-30',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    mockNavigate.mockClear();
    mockGlobalAlertRef.current.error.mockClear();
    mockUseNavigate.mockReturnValue(mockNavigate);
    mockUseParams.mockReturnValue({ trusteeId: 'trustee-001', appointmentId: 'appointment-001' });
    TestingUtilities.setUserWithRoles([CamsRole.TrusteeAdmin]);
    userEvent = TestingUtilities.setupUserEvent();
  });

  function formTree() {
    return (
      <BrowserRouter>
        <GlobalAlertContext.Provider value={mockGlobalAlertRef}>
          <AnnualReportKeyDatesForm />
        </GlobalAlertContext.Provider>
      </BrowserRouter>
    );
  }

  function renderForm() {
    return render(formTree());
  }

  test('shows forbidden message when the user lacks the TrusteeAdmin role', async () => {
    TestingUtilities.setUserWithRoles([CamsRole.CaseAssignmentManager]);
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    const alert = await screen.findByTestId('alert-forbidden-alert');
    expect(alert).toHaveTextContent('Forbidden');
  });

  test('pre-populates the dropdowns from the stored document', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: storedDocument });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-year')).toHaveValue(
        String(currentYear - 1),
      );
    });
    expect(screen.getByTestId('annual-report-completion-status')).toHaveValue('INCOMPLETE');
  });

  test('offers the shared fiscal-year lookback range', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-year')).toBeInTheDocument();
    });
    const select = screen.getByTestId('annual-report-completion-year') as HTMLSelectElement;
    const values = Array.from(select.options)
      .map((o) => o.value)
      .filter((v) => v !== '');
    // Same range the Chapter 7 Panel completion-year dropdowns offer.
    expect(values).toEqual(getFiscalYearOptions().map(String));
    expect(values[0]).toBe(String(currentYear));
  });

  test('offers only Complete and Incomplete as statuses', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-status')).toBeInTheDocument();
    });
    const select = screen.getByTestId('annual-report-completion-status') as HTMLSelectElement;
    const values = Array.from(select.options)
      .map((o) => o.value)
      .filter((v) => v !== '');
    expect(values).toEqual(['COMPLETE', 'INCOMPLETE']);
  });

  test('saves the edited pair and preserves fields owned by other cards', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: storedDocument });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-year')).toBeInTheDocument();
    });

    await userEvent.selectOptions(
      screen.getByTestId('annual-report-completion-year'),
      String(currentYear),
    );
    await userEvent.selectOptions(
      screen.getByTestId('annual-report-completion-status'),
      'COMPLETE',
    );
    await userEvent.click(screen.getByTestId('button-save-annual-report-key-dates'));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        'trustee-001',
        'appointment-001',
        expect.objectContaining({
          annualReportCompletionYear: currentYear,
          annualReportCompletionStatus: 'COMPLETE',
          tprCompletionYear: currentYear,
          tprCompletionStatus: 'COMPLETE',
          tprReviewPeriodStart: '1900-04-01',
          pastAudit: '2025-06-30',
        }),
      );
    });
    expect(mockNavigate).toHaveBeenCalledWith('/trustees/trustee-001/appointments');
  });

  test('rejects a year without a status and does not save', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-year')).toBeInTheDocument();
    });

    await userEvent.selectOptions(
      screen.getByTestId('annual-report-completion-year'),
      String(currentYear),
    );

    // Save stays disabled immediately, but the pair error text waits until
    // focus leaves the Year/Status row so it doesn't flash mid-edit.
    expect(screen.getByTestId('button-save-annual-report-key-dates')).toBeDisabled();
    expect(screen.getByTestId('annual-report-completion-error')).toHaveTextContent('');

    fireEvent.blur(screen.getByTestId('annual-report-completion-year'), { relatedTarget: null });

    expect(await screen.findByTestId('annual-report-completion-error')).toHaveTextContent(
      'Annual Report Completion Status Year and Status must both be set.',
    );
    expect(putSpy).not.toHaveBeenCalled();
  });

  test('rejects a status without a year and does not save', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-status')).toBeInTheDocument();
    });

    await userEvent.selectOptions(
      screen.getByTestId('annual-report-completion-status'),
      'COMPLETE',
    );

    expect(screen.getByTestId('annual-report-completion-error')).toHaveTextContent('');

    fireEvent.blur(screen.getByTestId('annual-report-completion-status'), { relatedTarget: null });

    expect(await screen.findByTestId('annual-report-completion-error')).toHaveTextContent(
      'Annual Report Completion Status Year and Status must both be set.',
    );
    expect(screen.getByTestId('button-save-annual-report-key-dates')).toBeDisabled();
    expect(putSpy).not.toHaveBeenCalled();
  });

  test('allows clearing both halves of the pair', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: storedDocument });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-year')).toBeInTheDocument();
    });

    await userEvent.selectOptions(screen.getByTestId('annual-report-completion-year'), '');
    await userEvent.selectOptions(screen.getByTestId('annual-report-completion-status'), '');
    await userEvent.click(screen.getByTestId('button-save-annual-report-key-dates'));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        'trustee-001',
        'appointment-001',
        expect.objectContaining({
          annualReportCompletionYear: null,
          annualReportCompletionStatus: null,
        }),
      );
    });
  });

  test('returns to the appointments list on cancel without saving', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: storedDocument });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('button-cancel-annual-report-key-dates')).toBeInTheDocument();
    });
    await userEvent.click(screen.getByTestId('button-cancel-annual-report-key-dates'));

    expect(mockNavigate).toHaveBeenCalledWith('/trustees/trustee-001/appointments');
    expect(putSpy).not.toHaveBeenCalled();
  });

  test('surfaces a load failure through the global alert', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockRejectedValue(new Error('Network error'));

    renderForm();

    await waitFor(() => {
      expect(mockGlobalAlertRef.current.error).toHaveBeenCalledWith(
        expect.stringMatching(/Failed to load annual report key dates/),
      );
    });
  });

  test('surfaces a save failure through the global alert and stays on the page', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: storedDocument });
    vi.spyOn(Api2, 'putUpcomingKeyDates').mockRejectedValue(new Error('Save boom'));

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('button-save-annual-report-key-dates')).toBeInTheDocument();
    });
    await userEvent.click(screen.getByTestId('button-save-annual-report-key-dates'));

    await waitFor(() => {
      expect(mockGlobalAlertRef.current.error).toHaveBeenCalledWith(
        expect.stringMatching(/Failed to save annual report key dates/),
      );
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  // The validator checks the whole merged document. A stale value on a field
  // this form cannot display used to be swallowed into a generic message with
  // nothing highlighted, leaving Save blocked with no explanation.
  // Stale data elsewhere in the document used to block this form with no way to
  // fix it from here. The fields this form owns are valid, so the save goes.
  test('saves even when another section of the document is invalid', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({
      data: { ...storedDocument, tirCompletionYear: 2025, tirCompletionStatus: undefined },
    });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-year')).toBeInTheDocument();
    });
    await userEvent.click(screen.getByTestId('button-save-annual-report-key-dates'));

    await waitFor(() => expect(putSpy).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith('/trustees/trustee-001/appointments');
  });

  test('Save button stays disabled when the initial load fails', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockRejectedValue(new Error('network error'));

    renderForm();

    await waitFor(() => {
      expect(screen.getByTestId('button-save-annual-report-key-dates')).toBeDisabled();
    });
  });

  test('shows the spinner, not the previous appointment dates, while a newly selected appointment loads', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockImplementation(async (_trusteeId, appointmentId) =>
      appointmentId === 'appointment-002' ? new Promise(() => {}) : { data: storedDocument },
    );

    const { rerender } = renderForm();
    await screen.findByTestId('button-save-annual-report-key-dates');

    mockUseParams.mockReturnValue({ trusteeId: 'trustee-001', appointmentId: 'appointment-002' });
    rerender(formTree());

    expect(screen.queryByTestId('button-save-annual-report-key-dates')).not.toBeInTheDocument();
    expect(screen.getByTestId('edit-annual-report-key-dates-loading')).toBeInTheDocument();
  });

  test('enables Save for a newly selected appointment after the previous appointment failed to load', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockImplementation(async (_trusteeId, appointmentId) => {
      if (appointmentId === 'appointment-002') {
        return { data: null };
      }
      throw new Error('network error');
    });

    const { rerender } = renderForm();
    await waitFor(() => {
      expect(mockGlobalAlertRef.current.error).toHaveBeenCalled();
    });

    mockUseParams.mockReturnValue({ trusteeId: 'trustee-001', appointmentId: 'appointment-002' });
    rerender(formTree());

    expect(await screen.findByTestId('button-save-annual-report-key-dates')).toBeEnabled();
  });

  test('ignores a response for the previous appointment that arrives after the switch', async () => {
    let resolvePrevious!: (value: { data: TrusteeUpcomingKeyDates }) => void;
    const previousResponse = new Promise<{ data: TrusteeUpcomingKeyDates }>((resolve) => {
      resolvePrevious = resolve;
    });
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockImplementation((_trusteeId, appointmentId) =>
      appointmentId === 'appointment-002'
        ? Promise.resolve({ data: { ...storedDocument, annualReportCompletionStatus: 'COMPLETE' } })
        : previousResponse,
    );

    const { rerender } = renderForm();
    mockUseParams.mockReturnValue({ trusteeId: 'trustee-001', appointmentId: 'appointment-002' });
    rerender(formTree());
    await waitFor(() => {
      expect(screen.getByTestId('annual-report-completion-status')).toHaveValue('COMPLETE');
    });

    await act(async () => {
      resolvePrevious({ data: storedDocument });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByTestId('annual-report-completion-status')).toHaveValue('COMPLETE');
  });

  test('shows an empty form when the newly selected appointment has no stored key dates', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockImplementation(async (_trusteeId, appointmentId) => ({
      data: appointmentId === 'appointment-002' ? null : storedDocument,
    }));

    const { rerender } = renderForm();
    expect(await screen.findByTestId('annual-report-completion-status')).toHaveValue('INCOMPLETE');

    mockUseParams.mockReturnValue({ trusteeId: 'trustee-001', appointmentId: 'appointment-002' });
    rerender(formTree());

    expect(await screen.findByTestId('annual-report-completion-status')).toHaveValue('');
  });

  test('ignores a failed load of the previous appointment while the newly selected one loads', async () => {
    let rejectPrevious!: (reason: Error) => void;
    let resolveSelected!: (value: { data: null }) => void;
    const previousResponse = new Promise<{ data: null }>((_resolve, reject) => {
      rejectPrevious = reject;
    });
    const selectedResponse = new Promise<{ data: null }>((resolve) => {
      resolveSelected = resolve;
    });
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockImplementation((_trusteeId, appointmentId) =>
      appointmentId === 'appointment-002' ? selectedResponse : previousResponse,
    );

    const { rerender } = renderForm();
    mockUseParams.mockReturnValue({ trusteeId: 'trustee-001', appointmentId: 'appointment-002' });
    rerender(formTree());

    await act(async () => {
      rejectPrevious(new Error('network error'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByTestId('edit-annual-report-key-dates-loading')).toBeInTheDocument();

    resolveSelected({ data: null });
    expect(await screen.findByTestId('button-save-annual-report-key-dates')).toBeEnabled();
    expect(mockGlobalAlertRef.current.error).not.toHaveBeenCalled();
  });

  test('Save button is enabled when no key dates are stored yet', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderForm();

    expect(await screen.findByTestId('button-save-annual-report-key-dates')).toBeEnabled();
  });
});

import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import PastKeyDatesForm from './PastKeyDatesForm';
import Api2 from '@/lib/models/api2';
import TestingUtilities, { CamsUserEvent } from '@/lib/testing/testing-utilities';
import { TrusteeUpcomingKeyDates } from '@common/cams/trustee-upcoming-key-dates';
import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { CamsRole } from '@common/cams/roles';
import { GlobalAlertContext } from '@/App';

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

const chapter7Appointment: TrusteeAppointment = {
  id: 'appointment-001',
  trusteeId: 'trustee-001',
  chapter: '7',
  appointmentType: 'panel',
  courtId: '0208',
  courtName: 'Southern District of New York',
  status: 'active',
  appointedDate: '2020-01-15T00:00:00.000Z',
  effectiveDate: '2020-01-15T00:00:00.000Z',
  createdOn: '2020-01-10T14:30:00.000Z',
  createdBy: SYSTEM_USER_REFERENCE,
  updatedOn: '2020-01-10T14:30:00.000Z',
  updatedBy: SYSTEM_USER_REFERENCE,
};

const subvAppointment: TrusteeAppointment = {
  ...chapter7Appointment,
  chapter: '11-subchapter-v',
  appointmentType: 'pool',
};

const subvOutOfPoolAppointment: TrusteeAppointment = {
  ...chapter7Appointment,
  chapter: '11-subchapter-v',
  appointmentType: 'out-of-pool',
};

const ch12StandingAppointment: TrusteeAppointment = {
  ...chapter7Appointment,
  chapter: '12',
  appointmentType: 'standing',
};

const populatedDocument: TrusteeUpcomingKeyDates = {
  id: 'doc-001',
  documentType: 'TRUSTEE_UPCOMING_REPORT_DATES',
  trusteeId: 'trustee-001',
  appointmentId: 'appointment-001',
  createdBy: SYSTEM_USER_REFERENCE,
  createdOn: '2026-01-01T00:00:00.000Z',
  updatedBy: SYSTEM_USER_REFERENCE,
  updatedOn: '2026-01-01T00:00:00.000Z',
  pastBackgroundQuestion: '2022-05-10',
  pastFieldExam: '2024-02-21',
  pastAudit: '2023-08-01',
  pastTprSubmission: '2025-11-03',
  tprReviewPeriodStart: '2025-04-01',
  tprReviewPeriodEnd: '1900-03-31',
  tprDue: '1900-09-15',
  tprDueYearType: 'EVEN',
  tirReviewPeriodStart: '1900-07-01',
  tirReviewPeriodEnd: '1900-06-30',
  tirSubmission: '1900-10-15',
  tirReview: '1900-11-01',
  lastAuditFiscalYear: 2022,
  tirSemiAnnualReviewPeriodStart: '1900-01-01',
  tirSemiAnnualReviewPeriodEnd: '1900-06-30',
  tirSemiAnnualSubmission: '1900-07-30',
  tirSemiAnnualReview: '1900-09-28',
  upcomingExamOrAuditYear: 2029,
  upcomingExamOrAuditType: 'Field Exam',
  tirFrequency: 'SEMI_ANNUAL',
  tprFrequency: 'BIANNUAL',
  leaseExpiration: '2027-06-30',
  idExpiration: '2028-01-15',
};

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

function formTree() {
  return (
    <BrowserRouter>
      <GlobalAlertContext.Provider value={mockGlobalAlertRef}>
        <PastKeyDatesForm />
      </GlobalAlertContext.Provider>
    </BrowserRouter>
  );
}

function renderComponent() {
  return render(formTree());
}

describe('PastKeyDatesForm', () => {
  const mockNavigate = vi.fn();
  let userEvent: CamsUserEvent;

  beforeEach(() => {
    vi.restoreAllMocks();
    mockNavigate.mockClear();
    mockGlobalAlertRef.current.error.mockClear();
    mockUseNavigate.mockReturnValue(mockNavigate);
    mockUseParams.mockReturnValue({ trusteeId: 'trustee-001', appointmentId: 'appointment-001' });
    TestingUtilities.setUserWithRoles([CamsRole.TrusteeAdmin]);
    vi.spyOn(Api2, 'getTrusteeAppointments').mockResolvedValue({ data: [ch12StandingAppointment] });
    userEvent = TestingUtilities.setupUserEvent();
  });

  test('shows forbidden message when user lacks TrusteeAdmin role', async () => {
    TestingUtilities.setUserWithRoles([CamsRole.CaseAssignmentManager]);
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    const forbiddenAlert = await screen.findByTestId('alert-forbidden-alert');
    expect(forbiddenAlert).toBeInTheDocument();
    expect(forbiddenAlert).toHaveTextContent('Forbidden');
    expect(forbiddenAlert).toHaveTextContent(
      'You do not have permission to manage Trustee Past Key Dates',
    );
  });

  test('renders date picker inputs for chapter12-standing fields', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    expect(screen.getByTestId('past-background-question')).toBeInTheDocument();
    expect(screen.getByTestId('past-audit')).toBeInTheDocument();
    expect(screen.getByTestId('last-audit-fiscal-year')).toBeInTheDocument();
    expect(screen.queryByTestId('past-field-exam')).not.toBeInTheDocument();
    expect(screen.queryByTestId('past-tpr-submission')).not.toBeInTheDocument();
  });

  test('renders "Edit Past Key Dates" as the heading', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 3, name: 'Edit Past Key Dates' }),
      ).toBeInTheDocument();
    });
  });

  test('disables Save when a date field has an invalid value, re-enables once corrected', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });

    renderComponent();

    await waitFor(() => expect(screen.getByTestId('past-audit')).toHaveValue('2023-08-01'));

    const saveButton = screen.getByTestId('button-save-past-key-dates');
    expect(saveButton).toBeEnabled();

    const auditInput = screen.getByTestId('past-audit');
    fireEvent.change(auditInput, { target: { value: '1900-01-01' } });

    await waitFor(() => {
      expect(saveButton).toBeDisabled();
    });

    fireEvent.change(auditInput, { target: { value: '2024-03-01' } });

    await waitFor(() => {
      expect(saveButton).toBeEnabled();
    });
  });

  test('keeps Save disabled until all invalid date fields are corrected', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });

    renderComponent();

    await waitFor(() => expect(screen.getByTestId('past-audit')).toHaveValue('2023-08-01'));

    const saveButton = screen.getByTestId('button-save-past-key-dates');
    const backgroundInput = screen.getByTestId('past-background-question');
    const auditInput = screen.getByTestId('past-audit');

    fireEvent.change(backgroundInput, { target: { value: '1900-01-01' } });
    fireEvent.change(auditInput, { target: { value: '1900-01-01' } });

    await waitFor(() => {
      expect(saveButton).toBeDisabled();
    });

    fireEvent.change(backgroundInput, { target: { value: '2024-03-01' } });

    await waitFor(() => {
      expect(saveButton).toBeDisabled();
    });

    fireEvent.change(auditInput, { target: { value: '2024-03-01' } });

    await waitFor(() => {
      expect(saveButton).toBeEnabled();
    });
  });

  test('pre-populates form from API response', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('past-background-question')).toHaveValue('2022-05-10');
    });

    expect(screen.getByTestId('past-audit')).toHaveValue('2023-08-01');
    expect(screen.getByTestId('last-audit-fiscal-year')).toHaveValue('2022');
  });

  test('shows empty inputs when API returns null', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('past-background-question')).toHaveValue('');
    });

    expect(screen.getByTestId('past-audit')).toHaveValue('');
    expect(screen.getByTestId('last-audit-fiscal-year')).toHaveValue('');
  });

  test('shows loading spinner while fetching', () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockImplementation(() => new Promise(() => {}));

    renderComponent();

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByTestId('edit-past-key-dates')).not.toBeInTheDocument();
  });

  test('save calls PUT with full payload preserving all fields and navigates', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => expect(screen.getByTestId('past-audit')).toHaveValue('2023-08-01'));

    await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith('trustee-001', 'appointment-001', {
        trusteeId: 'trustee-001',
        appointmentId: 'appointment-001',
        pastBackgroundQuestion: '2022-05-10',
        pastFieldExam: '2024-02-21',
        pastAudit: '2023-08-01',
        pastTprSubmission: '2025-11-03',
        lastTprSubmitted: null,
        lastMonthlyReportReceived: null,
        lastAuditFiscalYear: 2022,
        auditCompletionYear: null,
        auditCompletionStatus: null,
        tprCompletionYear: null,
        tprCompletionStatus: null,
        tirCompletionYear: null,
        tirCompletionStatus: null,
        tprReviewPeriodStart: '2025-04-01',
        tprReviewPeriodEnd: '1900-03-31',
        tprDue: '1900-09-15',
        tprDueYearType: 'EVEN',
        tprFrequency: 'BIANNUAL',
        tirReviewPeriodStart: '1900-07-01',
        tirReviewPeriodEnd: '1900-06-30',
        tirSubmission: '1900-10-15',
        tirReview: '1900-11-01',
        tirSemiAnnualReviewPeriodStart: '1900-01-01',
        tirSemiAnnualReviewPeriodEnd: '1900-06-30',
        tirSemiAnnualSubmission: '1900-07-30',
        tirSemiAnnualReview: '1900-09-28',
        upcomingExamOrAuditYear: 2029,
        upcomingExamOrAuditType: 'Field Exam',
        tirFrequency: 'SEMI_ANNUAL',
        leaseExpiration: '2027-06-30',
        idExpiration: '2028-01-15',
        lastCompensationStudy: null,
        bondIssuedDate: null,
        bondRenewalDate: null,
        annualReportCompletionYear: null,
        annualReportCompletionStatus: null,
        ch13AuditCompletionYear: null,
        ch13AuditCompletionStatus: null,
      }),
    );
    expect(mockNavigate).toHaveBeenCalledWith('/trustees/trustee-001/appointments');
  });

  test('changing background question saves updated value', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() =>
      expect(screen.getByTestId('past-background-question')).toHaveValue('2022-05-10'),
    );

    fireEvent.change(screen.getByTestId('past-background-question'), {
      target: { value: '2020-01-15' },
    });
    await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        'trustee-001',
        'appointment-001',
        expect.objectContaining({ pastBackgroundQuestion: '2020-01-15' }),
      ),
    );
  });

  test('changing audit date saves updated value', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => expect(screen.getByTestId('past-audit')).toHaveValue('2023-08-01'));

    fireEvent.change(screen.getByTestId('past-audit'), {
      target: { value: '2019-06-30' },
    });
    await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        'trustee-001',
        'appointment-001',
        expect.objectContaining({ pastAudit: '2019-06-30' }),
      ),
    );
  });

  test('shows error alert when fetch fails', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockRejectedValue(new Error('Network failure'));

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    expect(mockGlobalAlertRef.current.error).toHaveBeenCalledWith(
      'Failed to load past key dates: Network failure',
    );
  });

  test('shows error alert when save fails and re-enables save button', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    vi.spyOn(Api2, 'putUpcomingKeyDates').mockRejectedValue(new Error('Server error'));

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

    await waitFor(() => {
      const saveButton = screen.getByTestId('button-save-past-key-dates');
      expect(saveButton).not.toBeDisabled();
      expect(saveButton).toHaveTextContent('Save');
    });
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockGlobalAlertRef.current.error).toHaveBeenCalledWith(
      'Failed to save past key dates: Server error',
    );
  });

  test('disables save button and shows Saving text while save is in progress', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    let resolvePut: (value: { data: null }) => void;
    vi.spyOn(Api2, 'putUpcomingKeyDates').mockImplementation(
      () =>
        new Promise<{ data: null }>((resolve) => {
          resolvePut = resolve;
        }),
    );

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

    await waitFor(() => {
      const saveButton = screen.getByTestId('button-save-past-key-dates');
      expect(saveButton).toBeDisabled();
      expect(saveButton).toHaveTextContent('Saving...');
    });

    resolvePut!({ data: null });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/trustees/trustee-001/appointments');
    });
  });

  test('renders Last Audit Fiscal Year dropdown', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    expect(screen.getByTestId('last-audit-fiscal-year')).toBeInTheDocument();
  });

  test('pre-populates Last Audit Fiscal Year from API response', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('last-audit-fiscal-year')).toHaveValue('2022');
    });
  });

  test('shows empty selection when lastAuditFiscalYear is absent', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('last-audit-fiscal-year')).toHaveValue('');
    });
  });

  test('save includes lastAuditFiscalYear in PUT payload', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('last-audit-fiscal-year'), {
      target: { value: '2023' },
    });
    await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        'trustee-001',
        'appointment-001',
        expect.objectContaining({ lastAuditFiscalYear: 2023 }),
      ),
    );
  });

  test('save sends lastAuditFiscalYear null when not selected', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        'trustee-001',
        'appointment-001',
        expect.objectContaining({ lastAuditFiscalYear: null }),
      ),
    );
  });

  test('save sends null for active plain date fields left blank', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        'trustee-001',
        'appointment-001',
        expect.objectContaining({
          pastBackgroundQuestion: null,
          pastAudit: null,
        }),
      ),
    );
  });

  test.each([
    ['Background Question', 'Last Update to Background Questionnaire'],
    ['Audit', 'Audit Report Date'],
    ['Last Audit Fiscal Year', "Last Audit's Fiscal Year"],
  ])('renders updated label for %s', async (_desc, expectedLabel) => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByText(expectedLabel)).toBeInTheDocument();
    });
  });

  test('Cancel navigates without calling PUT', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByTestId('button-cancel-past-key-dates'));

    expect(putSpy).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/trustees/trustee-001/appointments');
  });

  test('falls back to chapter12-standing fields when appointment is not found', async () => {
    vi.spyOn(Api2, 'getTrusteeAppointments').mockResolvedValue({ data: [] });
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
    });

    expect(screen.getByTestId('past-background-question')).toBeInTheDocument();
  });

  describe('when appointment is Chapter 12 Standing', () => {
    beforeEach(() => {
      vi.spyOn(Api2, 'getTrusteeAppointments').mockResolvedValue({
        data: [ch12StandingAppointment],
      });
    });

    test('renders exactly 2 date inputs and 1 year dropdown', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
      });

      expect(screen.getByTestId('past-background-question')).toBeInTheDocument();
      expect(screen.getByTestId('past-audit')).toBeInTheDocument();
      expect(screen.getByTestId('last-audit-fiscal-year')).toBeInTheDocument();
      expect(screen.queryByTestId('past-field-exam')).not.toBeInTheDocument();
      expect(screen.queryByTestId('past-tpr-submission')).not.toBeInTheDocument();
      expect(screen.queryByTestId('past-last-monthly-report-received')).not.toBeInTheDocument();
    });

    test('renders correct field labels for Chapter 12 Standing appointments', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Last Update to Background Questionnaire')).toBeInTheDocument();
      });

      expect(screen.getByText('Audit Report Date')).toBeInTheDocument();
      expect(screen.getByText("Last Audit's Fiscal Year")).toBeInTheDocument();
    });

    test('does not render audit-year hint text for chapter12-standing', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('last-audit-fiscal-year')).toBeInTheDocument();
      });

      expect(screen.queryByText('The fiscal year of the TIR data audited')).not.toBeInTheDocument();
    });

    test('pre-populates each field with its own source value', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('past-background-question')).toHaveValue(
          populatedDocument.pastBackgroundQuestion,
        );
      });
      expect(screen.getByTestId('past-audit')).toHaveValue(populatedDocument.pastAudit);
      expect(screen.getByTestId('last-audit-fiscal-year')).toHaveValue(
        String(populatedDocument.lastAuditFiscalYear),
      );
    });

    test('save preserves non-chapter12 fields from original doc', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });
      const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('past-background-question')).toBeInTheDocument();
      });

      await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

      await waitFor(() =>
        expect(putSpy).toHaveBeenCalledWith(
          'trustee-001',
          'appointment-001',
          expect.objectContaining({
            pastBackgroundQuestion: populatedDocument.pastBackgroundQuestion,
            pastAudit: populatedDocument.pastAudit,
            lastAuditFiscalYear: populatedDocument.lastAuditFiscalYear,
            // fields not shown by this variant must be preserved from the original doc
            pastFieldExam: populatedDocument.pastFieldExam,
            pastTprSubmission: populatedDocument.pastTprSubmission,
          }),
        ),
      );
    });
  });

  describe('when appointment is Sub-V Pool', () => {
    beforeEach(() => {
      vi.spyOn(Api2, 'getTrusteeAppointments').mockResolvedValue({ data: [subvAppointment] });
    });

    test('renders exactly one date input: Last Monthly Report Received', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
      });

      expect(screen.getByTestId('past-last-monthly-report-received')).toBeInTheDocument();
      expect(screen.queryByTestId('past-background-question')).not.toBeInTheDocument();
      expect(screen.queryByTestId('past-field-exam')).not.toBeInTheDocument();
      expect(screen.queryByTestId('past-audit')).not.toBeInTheDocument();
      expect(screen.queryByTestId('past-tpr-submission')).not.toBeInTheDocument();
      expect(screen.queryByTestId('last-audit-fiscal-year')).not.toBeInTheDocument();
    });

    test('pre-populates from API response', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({
        data: { ...populatedDocument, lastMonthlyReportReceived: '2024-11-15' },
      });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('past-last-monthly-report-received')).toHaveValue('2024-11-15');
      });
    });

    test('shows empty input when API returns null', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('past-last-monthly-report-received')).toHaveValue('');
      });
    });

    test('save persists lastMonthlyReportReceived and preserves untouched fields from original', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });
      const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('past-last-monthly-report-received')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('past-last-monthly-report-received'), {
        target: { value: '2024-11-15' },
      });
      await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

      await waitFor(() =>
        expect(putSpy).toHaveBeenCalledWith(
          'trustee-001',
          'appointment-001',
          expect.objectContaining({
            lastMonthlyReportReceived: '2024-11-15',
            // fields not shown by this variant must be preserved from the original doc
            pastBackgroundQuestion: populatedDocument.pastBackgroundQuestion,
            pastFieldExam: populatedDocument.pastFieldExam,
            pastAudit: populatedDocument.pastAudit,
            pastTprSubmission: populatedDocument.pastTprSubmission,
            lastAuditFiscalYear: populatedDocument.lastAuditFiscalYear,
          }),
        ),
      );
      expect(mockNavigate).toHaveBeenCalledWith('/trustees/trustee-001/appointments');
    });

    test('renders the Last Monthly Report Received label', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Last Monthly Report Received')).toBeInTheDocument();
      });
    });

    test('renders "Edit Other Key Dates" as the heading', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { level: 3, name: 'Edit Other Key Dates' }),
        ).toBeInTheDocument();
      });
    });
  });

  describe('when appointment is Sub-V Out-of-Pool', () => {
    beforeEach(() => {
      vi.spyOn(Api2, 'getTrusteeAppointments').mockResolvedValue({
        data: [subvOutOfPoolAppointment],
      });
    });

    test('renders exactly one date input: Last Monthly Report Received', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
      });

      expect(screen.getByTestId('past-last-monthly-report-received')).toBeInTheDocument();
      expect(screen.queryByTestId('past-background-question')).not.toBeInTheDocument();
      expect(screen.queryByTestId('past-field-exam')).not.toBeInTheDocument();
      expect(screen.queryByTestId('past-audit')).not.toBeInTheDocument();
      expect(screen.queryByTestId('past-tpr-submission')).not.toBeInTheDocument();
      expect(screen.queryByTestId('last-audit-fiscal-year')).not.toBeInTheDocument();
    });

    test('renders "Edit Other Key Dates" as the heading', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { level: 3, name: 'Edit Other Key Dates' }),
        ).toBeInTheDocument();
      });
    });
  });

  describe('when appointment is Chapter 13 Standing', () => {
    const ch13StandingAppointment: TrusteeAppointment = {
      ...chapter7Appointment,
      chapter: '13',
      appointmentType: 'standing',
    };

    beforeEach(() => {
      vi.spyOn(Api2, 'getTrusteeAppointments').mockResolvedValue({
        data: [ch13StandingAppointment],
      });
    });

    test('renders 3 date inputs, a MonthYear selector for last compensation study, and Last TPR Submitted', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
      });

      expect(screen.getByTestId('past-background-question')).toBeInTheDocument();
      expect(screen.getByTestId('past-audit')).toBeInTheDocument();
      expect(screen.getByTestId('last-compensation-study-month')).toBeInTheDocument();
      expect(screen.getByTestId('last-compensation-study-year')).toBeInTheDocument();
      expect(screen.getByTestId('last-tpr-submitted')).toBeInTheDocument();
      expect(screen.queryByTestId('past-field-exam')).not.toBeInTheDocument();
      expect(screen.queryByTestId('last-audit-fiscal-year')).not.toBeInTheDocument();
    });

    test('renders correct field labels for Chapter 13 Standing', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Last Update to Background Questionnaire')).toBeInTheDocument();
      });

      expect(screen.getByText('Audit Report Date')).toBeInTheDocument();
      expect(screen.getByText('Last Compensation Study')).toBeInTheDocument();
      expect(screen.getByText('Last TPR Submitted')).toBeInTheDocument();
    });

    test('pre-populates Last TPR Submitted from API response and includes edits in the PUT payload', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({
        data: { ...populatedDocument, pastTprSubmission: '2025-11-03' },
      });
      const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('last-tpr-submitted')).toHaveValue('2025-11-03');
      });

      fireEvent.change(screen.getByTestId('last-tpr-submitted'), {
        target: { value: '2026-01-15' },
      });

      await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

      await waitFor(() =>
        expect(putSpy).toHaveBeenCalledWith(
          'trustee-001',
          'appointment-001',
          expect.objectContaining({
            pastTprSubmission: '2026-01-15',
          }),
        ),
      );
    });

    test('Save is disabled when MonthYearSelector has partial entry', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
      });

      const saveButton = screen.getByTestId('button-save-past-key-dates');
      expect(saveButton).toBeEnabled();

      await userEvent.selectOptions(screen.getByTestId('last-compensation-study-month'), '05');
      await userEvent.tab(); // year select
      await userEvent.tab(); // outside fieldset

      await waitFor(() => {
        expect(saveButton).toBeDisabled();
      });
    });

    test('Save is enabled when all fields are empty (no errors)', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
      });

      expect(screen.getByTestId('button-save-past-key-dates')).toBeEnabled();
    });

    test('pre-populates lastCompensationStudy from API response', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({
        data: { ...populatedDocument, lastCompensationStudy: '2023-08-01' },
      });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('last-compensation-study-month')).toHaveValue('08');
      });

      expect(screen.getByTestId('last-compensation-study-year')).toHaveValue('2023');
    });

    test('save includes lastCompensationStudy in PUT payload', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
      const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('edit-past-key-dates')).toBeInTheDocument();
      });

      const currentYear = new Date().getFullYear();

      await userEvent.selectOptions(screen.getByTestId('last-compensation-study-month'), '06');
      await userEvent.selectOptions(
        screen.getByTestId('last-compensation-study-year'),
        String(currentYear),
      );

      await waitFor(() => {
        expect(screen.getByTestId('button-save-past-key-dates')).toBeEnabled();
      });

      await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

      await waitFor(() =>
        expect(putSpy).toHaveBeenCalledWith(
          'trustee-001',
          'appointment-001',
          expect.objectContaining({
            lastCompensationStudy: `${currentYear}-06-01`,
          }),
        ),
      );
    });

    test('save preserves non-chapter13 fields from original doc', async () => {
      vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });
      const putSpy = vi.spyOn(Api2, 'putUpcomingKeyDates').mockResolvedValue({ data: null });

      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('past-background-question')).toBeInTheDocument();
      });

      await userEvent.click(screen.getByTestId('button-save-past-key-dates'));

      await waitFor(() =>
        expect(putSpy).toHaveBeenCalledWith(
          'trustee-001',
          'appointment-001',
          expect.objectContaining({
            // fields not shown by this variant must be preserved from the original doc
            pastFieldExam: populatedDocument.pastFieldExam,
            pastTprSubmission: populatedDocument.pastTprSubmission,
            lastAuditFiscalYear: populatedDocument.lastAuditFiscalYear,
          }),
        ),
      );
    });
  });

  test('keeps the selected appointment heading when a late response for the previous appointment arrives', async () => {
    // Select a non-default variant: if the late write drops the selected entry,
    // the heading falls back to the default (Chapter 12 standing) and this fails.
    const previousAppointment: TrusteeAppointment = {
      ...ch12StandingAppointment,
      id: 'appointment-001',
    };
    const selectedAppointment: TrusteeAppointment = {
      ...subvAppointment,
      id: 'appointment-002',
    };
    let resolvePrevious!: (value: { data: TrusteeAppointment[] }) => void;
    const previousResponse = new Promise<{ data: TrusteeAppointment[] }>((resolve) => {
      resolvePrevious = resolve;
    });
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: null });
    vi.spyOn(Api2, 'getTrusteeAppointments')
      .mockReturnValueOnce(previousResponse)
      .mockResolvedValueOnce({ data: [selectedAppointment] });

    const { rerender } = renderComponent();
    mockUseParams.mockReturnValue({ trusteeId: 'trustee-001', appointmentId: 'appointment-002' });
    rerender(formTree());
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Edit Other Key Dates' })).toBeInTheDocument();
    });

    await act(async () => {
      resolvePrevious({ data: [previousAppointment] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByRole('heading', { name: 'Edit Other Key Dates' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Edit Past Key Dates' })).not.toBeInTheDocument();
  });

  test('Save button stays disabled when only the appointments load fails', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });
    vi.spyOn(Api2, 'getTrusteeAppointments').mockRejectedValue(new Error('network error'));

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('button-save-past-key-dates')).toBeDisabled();
    });
  });

  test('explains an appointment lookup failure without blaming key dates', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockResolvedValue({ data: populatedDocument });
    vi.spyOn(Api2, 'getTrusteeAppointments').mockRejectedValue(new Error('network error'));

    renderComponent();

    expect(await screen.findByText(/Unable to load this appointment's data/)).toBeInTheDocument();
    expect(screen.queryByText(/Unable to load key dates/)).not.toBeInTheDocument();
    expect(mockGlobalAlertRef.current.error).toHaveBeenCalledWith(
      "Failed to load this appointment's data: network error",
    );
    expect(screen.getByTestId('button-save-past-key-dates')).toBeDisabled();
  });

  test('Save button stays disabled when the initial load fails', async () => {
    vi.spyOn(Api2, 'getUpcomingKeyDates').mockRejectedValue(new Error('network error'));

    renderComponent();

    expect(
      await screen.findByText(/Unable to load key dates for this appointment/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Unable to load this appointment's data/)).not.toBeInTheDocument();
    expect(mockGlobalAlertRef.current.error).toHaveBeenCalledWith(
      'Failed to load past key dates: network error',
    );
    await waitFor(() => {
      expect(screen.getByTestId('button-save-past-key-dates')).toBeDisabled();
    });
  });
});

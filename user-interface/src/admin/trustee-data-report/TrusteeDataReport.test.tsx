import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Api2 from '@/lib/models/api2';
import { CamsHttpError } from '@/lib/models/api';
import { formatDate, formatDateTime } from '@/lib/utils/datetime';
import {
  TrusteeDataReportRun,
  TrusteeDataReportStatus,
  TrusteeDataReportSummary,
} from '@common/cams/trustee-data-report';
import { POLL_INTERVAL_MS, TrusteeDataReport } from './TrusteeDataReport';

// Every count differs, so a row showing the wrong count fails.
const SUMMARY: TrusteeDataReportSummary = {
  trusteesCompared: 1200,
  todOnly: 7,
  todOnlyStatusMissing: 3,
  camsOnly: 2,
  fieldDifferences: 15,
  fieldDifferencesByField: {
    name: 1,
    companyName: 0,
    publicAddress: 4,
    internalAddress: 5,
    phone: 6,
    email: 8,
  },
  appointmentsTodOnly: 9,
  appointmentsCamsOnly: 12,
  appointmentFieldDifferences: 47,
  appointmentFieldDifferencesByField: { status: 14, appointedDate: 16, effectiveDate: 17 },
  appointmentsDivisionsNarrowed: 13,
  todAppointmentsNotTranslated: 10,
  changedOrCreatedInCams: 200,
  differedSinceLoad: 19,
  emailOutcomes: {
    sent: 21,
    failed: 22,
    'no-record': 23,
    'before-emails': 24,
    'older-than-records': 25,
    'no-email-for-new-trustees': 26,
    'no-email-for-internal-contact-changes': 27,
  },
};

function run(override: Partial<TrusteeDataReportRun>): TrusteeDataReportRun {
  return {
    runId: 'run-1',
    status: 'completed',
    startedBy: { id: 'user-1', name: 'Test SuperUser' },
    queuedAt: '2026-11-17T10:00:00.000Z',
    ...override,
  };
}

const COMPLETED = run({
  runId: 'run-done',
  finishedAt: '2026-11-17T10:05:00.000Z',
  summary: SUMMARY,
  emailRecords: { available: true, from: '2026-10-01T04:00:00.000Z' },
});
const RUNNING = run({ runId: 'run-active', status: 'running' });

function mockGet(...responses: TrusteeDataReportStatus[]) {
  const spy = vi.spyOn(Api2, 'getTrusteeDataReport');
  responses.forEach((data) => spy.mockResolvedValueOnce({ data }));
  return spy.mockResolvedValue({ data: responses[responses.length - 1] });
}

const startButton = () => screen.getByTestId('button-trustee-data-report-start');
const liveStatus = () => screen.getByTestId('trustee-data-report-live-status');

/** Start stays focusable while blocked (aria-disabled), so keyboard users keep their place. */
function expectStartBlocked(blocked: boolean) {
  expect(startButton()).toBeEnabled();
  expect(startButton().getAttribute('aria-disabled')).toBe(String(blocked));
}

async function renderLoaded() {
  render(<TrusteeDataReport />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.queryByTestId('trustee-data-report-loading')).toBeNull());
}

describe('TrusteeDataReport', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('should show an empty state and allow a start before any report has run', async () => {
    mockGet({});

    await renderLoaded();

    expect(screen.getByTestId('trustee-data-report-empty')).toBeInTheDocument();
    expectStartBlocked(false);
  });

  test('should show the latest completed run with its finish time and counts', async () => {
    mockGet({ latestCompletedRun: COMPLETED });

    await renderLoaded();

    expect(screen.getByTestId('trustee-data-report-finished-at')).toHaveTextContent(
      formatDateTime(COMPLETED.finishedAt),
    );
    const counts = {
      'trustees-compared': '1,200',
      'tod-only': '7',
      'tod-only-status-missing': '3',
      'cams-only': '2',
      'field-differences': '15',
      'field-name': '1',
      'field-companyName': '0',
      'field-publicAddress': '4',
      'field-internalAddress': '5',
      'field-phone': '6',
      'field-email': '8',
      'appointments-tod-only': '9',
      'appointments-cams-only': '12',
      'appointment-field-differences': '47',
      'appointment-field-status': '14',
      'appointment-field-appointedDate': '16',
      'appointment-field-effectiveDate': '17',
      'appointments-divisions-narrowed': '13',
      'tod-appointments-not-translated': '10',
      'changed-or-created-in-cams': '200',
      'differed-since-load': '19',
    };
    Object.entries(counts).forEach(([key, value]) =>
      expect(screen.getByTestId(`trustee-data-report-count-${key}`).textContent).toBe(value),
    );
    // In table order: a breakdown row sits right under the count it breaks down.
    expect(
      within(screen.getByRole('table', { name: 'Trustee data report counts' }))
        .getAllByTestId(/^trustee-data-report-count-/)
        .map((cell) => cell.dataset.testid?.replace('trustee-data-report-count-', '')),
    ).toEqual(Object.keys(counts));
    // Per-field rows say which count they break down, not just "Phone".
    expect(
      screen.getByTestId('trustee-data-report-count-field-phone').closest('tr'),
    ).toHaveTextContent('Field differences: Phone');
    expect(
      screen.getByTestId('trustee-data-report-count-tod-only-status-missing').closest('tr'),
    ).toHaveTextContent('In TOD only: Status missing, needs review');
  });

  test('should link each count but Trustees compared to its rows, named so the link reads on its own', async () => {
    mockGet({ latestCompletedRun: COMPLETED });

    await renderLoaded();

    const href = (name: string) =>
      screen.getByRole('link', { name }).getAttribute('href')?.replace(/^.*\?/, '');
    expect(href('7 trustees in TOD only')).toBe('kind=tod-only');
    expect(href('3 trustees in TOD only with status missing')).toBe(
      'kind=tod-only&statusMissing=true',
    );
    expect(href('2 trustees in CAMS only')).toBe('kind=cams-only');
    expect(href('15 field differences')).toBe('kind=field');
    expect(href('1 name difference')).toBe('kind=field&field=name');
    expect(href('6 phone differences')).toBe('kind=field&field=phone');
    expect(href('9 appointments in TOD only')).toBe('kind=appointment-tod-only');
    expect(href('12 appointments in CAMS only')).toBe('kind=appointment-cams-only');
    expect(href('47 appointment field differences')).toBe('kind=appointment-field');
    expect(href('14 appointment status differences')).toBe('kind=appointment-field&field=status');
    expect(href('16 appointed date differences')).toBe(
      'kind=appointment-field&field=appointedDate',
    );
    expect(href('17 status effective date differences')).toBe(
      'kind=appointment-field&field=effectiveDate',
    );
    expect(href('13 appointments with divisions narrowed in CAMS')).toBe(
      'kind=appointment-divisions-narrowed',
    );
    expect(href('10 TOD appointments not translated')).toBe('kind=tod-appointment-not-translated');
    expect(screen.getByRole('link', { name: '7 trustees in TOD only' })).toHaveAttribute(
      'href',
      '/admin/trustee-data-report/differences?kind=tod-only',
    );
    // 17 counts link; Trustees compared and the zero company name count do not.
    expect(
      within(screen.getByTestId('trustee-data-report-results')).getAllByRole('link'),
    ).toHaveLength(17);
    expect(
      within(screen.getByTestId('trustee-data-report-count-trustees-compared')).queryByRole('link'),
    ).toBeNull();
    expect(
      within(screen.getByTestId('trustee-data-report-count-field-companyName')).queryByRole('link'),
    ).toBeNull();
  });

  test('should label each appointment count, saying which count an indented row breaks down', async () => {
    mockGet({ latestCompletedRun: COMPLETED });

    await renderLoaded();

    const rowHeader = (key: string) =>
      screen.getByTestId(`trustee-data-report-count-${key}`).closest('tr')?.querySelector('th');
    const labels = {
      'appointments-tod-only': 'Appointments in TOD only',
      'appointments-cams-only': 'Appointments in CAMS only',
      'appointment-field-differences': 'Appointment field differences',
      'appointment-field-status': 'Appointment field differences: Status',
      'appointment-field-appointedDate': 'Appointment field differences: Appointed date',
      'appointment-field-effectiveDate': 'Appointment field differences: Status effective date',
      'appointments-divisions-narrowed': 'Divisions narrowed in CAMS',
      'tod-appointments-not-translated': 'TOD appointments not translated',
    };
    Object.entries(labels).forEach(([key, label]) =>
      expect(rowHeader(key)?.textContent).toBe(label),
    );
    // The parent is for screen readers only; sighted users see the indent.
    const status = rowHeader('appointment-field-status');
    expect(status?.querySelector('.usa-sr-only')?.textContent).toBe(
      'Appointment field differences:',
    );
    expect(status).toHaveClass('padding-left-4');
  });

  test('should show "Not recorded" for every appointment count of a run from before appointments were compared', async () => {
    const {
      appointmentsTodOnly: _a,
      appointmentsCamsOnly: _b,
      appointmentFieldDifferences: _c,
      appointmentFieldDifferencesByField: _d,
      appointmentsDivisionsNarrowed: _e,
      todAppointmentsNotTranslated: _f,
      ...profileOnlySummary
    } = SUMMARY;
    mockGet({ latestCompletedRun: { ...COMPLETED, summary: profileOnlySummary } });

    await renderLoaded();

    [
      'appointments-tod-only',
      'appointments-cams-only',
      'appointment-field-differences',
      'appointment-field-status',
      'appointment-field-appointedDate',
      'appointment-field-effectiveDate',
      'appointments-divisions-narrowed',
      'tod-appointments-not-translated',
    ].forEach((key) =>
      expect(screen.getByTestId(`trustee-data-report-count-${key}`).textContent).toBe(
        'Not recorded',
      ),
    );
    expect(screen.getByTestId('trustee-data-report-count-field-phone').textContent).toBe('6');
    expectStartBlocked(false);
  });

  test('should show the cause totals as plain numbers, not links', async () => {
    mockGet({ latestCompletedRun: COMPLETED });

    await renderLoaded();

    ['changed-or-created-in-cams', 'differed-since-load'].forEach((key, i) => {
      const cell = screen.getByTestId(`trustee-data-report-count-${key}`);
      expect(cell.textContent).toBe(['200', '19'][i]);
      expect(within(cell).queryByRole('link')).toBeNull();
    });
  });

  test('should show "Not recorded" for the cause totals of a run from before causes were recorded', async () => {
    const { changedOrCreatedInCams: _a, differedSinceLoad: _b, ...olderSummary } = SUMMARY;
    mockGet({ latestCompletedRun: { ...COMPLETED, summary: olderSummary } });

    await renderLoaded();

    ['changed-or-created-in-cams', 'differed-since-load'].forEach((key) =>
      expect(screen.getByTestId(`trustee-data-report-count-${key}`).textContent).toBe(
        'Not recorded',
      ),
    );
    expectStartBlocked(false);
  });

  describe('notification email', () => {
    test('should count differences by each email outcome, then the changes that send no email, as plain numbers', async () => {
      mockGet({ latestCompletedRun: COMPLETED });

      await renderLoaded();

      const email = screen.getByTestId('trustee-data-report-email');
      const expected = [
        ['sent', 'Sent', '21'],
        ['failed', 'Failed', '22'],
        ['no-record', 'No record', '23'],
        ['before-emails', 'Before emails existed', '24'],
        ['older-than-records', 'Older than records', '25'],
        ['no-email-for-new-trustees', 'No email is sent for new trustees', '26'],
        [
          'no-email-for-internal-contact-changes',
          'No email is sent for internal contact changes',
          '27',
        ],
        // 200 changed or created in CAMS, less the 168 with an outcome.
        ['not-available', 'Email outcome not available', '32'],
      ];
      expected.forEach(([outcome, label, value]) => {
        const cell = within(email).getByTestId(`trustee-data-report-count-email-${outcome}`);
        expect(cell.textContent).toBe(value);
        expect(within(cell).queryByRole('link')).toBeNull();
        expect(within(email).getByRole('rowheader', { name: label })).toBeInTheDocument();
      });
      // In table order: the five outcomes, the two changes for which no email is sent, then the rest.
      expect(
        within(email)
          .getAllByTestId(/^trustee-data-report-count-email-/)
          .map((cell) => cell.dataset.testid?.replace('trustee-data-report-count-email-', '')),
      ).toEqual(expected.map(([outcome]) => outcome));
    });

    test('should say how far back email records go and that they can be incomplete', async () => {
      mockGet({ latestCompletedRun: COMPLETED });

      await renderLoaded();

      expect(screen.getByTestId('trustee-data-report-email-records')).toHaveTextContent(
        `Email records go back to ${formatDate('2026-10-01T04:00:00.000Z')}.`,
      );
      expect(screen.getByTestId('trustee-data-report-email-incomplete')).toHaveTextContent(
        'does not prove that no email was sent',
      );
    });

    test('should say when email records were not available for the run', async () => {
      mockGet({ latestCompletedRun: { ...COMPLETED, emailRecords: { available: false } } });

      await renderLoaded();

      expect(screen.getByTestId('trustee-data-report-email-records')).toHaveTextContent(
        'Email records were not available for this report.',
      );
    });

    test('should show "Not recorded" for a run from before email outcomes were recorded', async () => {
      const { emailOutcomes: _omitted, ...olderSummary } = SUMMARY;
      mockGet({
        latestCompletedRun: { ...COMPLETED, summary: olderSummary, emailRecords: undefined },
      });

      await renderLoaded();

      expect(screen.getByTestId('trustee-data-report-email-records')).toHaveTextContent(
        'not recorded for this report',
      );
      expect(screen.getByTestId('trustee-data-report-count-email-sent').textContent).toBe(
        'Not recorded',
      );
      expect(screen.getByTestId('trustee-data-report-count-email-not-available').textContent).toBe(
        'Not recorded',
      );
      expectStartBlocked(false);
    });
  });

  test('should show "Not recorded" for a count the latest run lacks, and still allow a start', async () => {
    // A run stored before a count existed has no value for it.
    const { todOnlyStatusMissing: _omitted, ...olderSummary } = SUMMARY;
    mockGet({ latestCompletedRun: { ...COMPLETED, summary: olderSummary } });

    await renderLoaded();

    expect(
      screen.getByTestId('trustee-data-report-count-tod-only-status-missing').textContent,
    ).toBe('Not recorded');
    // A count the run lacks has no rows to open.
    expect(
      within(screen.getByTestId('trustee-data-report-count-tod-only-status-missing')).queryByRole(
        'link',
      ),
    ).toBeNull();
    expect(screen.getByTestId('trustee-data-report-count-tod-only').textContent).toBe('7');
    expectStartBlocked(false);
  });

  test('should block start while a run is in progress, without announcing what was already true on load', async () => {
    mockGet({ activeRun: RUNNING, latestCompletedRun: COMPLETED });
    const post = vi.spyOn(Api2, 'postTrusteeDataReport');

    await renderLoaded();

    expectStartBlocked(true);
    await userEvent.click(startButton());
    expect(post).not.toHaveBeenCalled();
    // The run's status is readable; only the spinner (itself a live region) is hidden.
    const activeText = screen.getByTestId('trustee-data-report-active-text');
    expect(activeText).toHaveTextContent('running, started by Test SuperUser');
    expect(activeText.closest('[aria-hidden="true"]')).toBeNull();
    expect(liveStatus()).toHaveTextContent('');
    expect(screen.getByTestId('trustee-data-report-finished-at')).toBeInTheDocument();
  });

  test('should poll while a run is in progress and stop once it ends', async () => {
    const get = mockGet({ activeRun: RUNNING }, { latestCompletedRun: COMPLETED });

    await renderLoaded();
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));

    await waitFor(() => expectStartBlocked(false));
    expect(screen.getByTestId('trustee-data-report-finished-at')).toBeInTheDocument();
    expect(liveStatus()).toHaveTextContent('completed');

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3));
    expect(get).toHaveBeenCalledTimes(2);
  });

  test('should start a run, then show it as queued and poll for it', async () => {
    const get = mockGet({ latestCompletedRun: COMPLETED });
    const queued = run({ runId: 'run-new', status: 'queued' });
    const post = vi.spyOn(Api2, 'postTrusteeDataReport').mockResolvedValue({ data: queued });

    await renderLoaded();
    await userEvent.click(startButton());

    expect(post).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(liveStatus()).toHaveTextContent('queued'));
    expectStartBlocked(true);

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));
    expect(get).toHaveBeenCalledTimes(2);
  });

  test('should say a report is already running when the start is refused with 409', async () => {
    mockGet(
      { latestCompletedRun: COMPLETED },
      { activeRun: RUNNING, latestCompletedRun: COMPLETED },
    );
    vi.spyOn(Api2, 'postTrusteeDataReport').mockRejectedValue(
      new CamsHttpError(409, 'A trustee data report is already running.'),
    );

    await renderLoaded();
    await userEvent.click(startButton());

    await waitFor(() =>
      expect(screen.getByTestId('alert-trustee-data-report-start-error')).toHaveTextContent(
        'A report is already running',
      ),
    );
    await waitFor(() => expectStartBlocked(true));
  });

  test('should clear the "already running" message once that run ends', async () => {
    mockGet(
      { latestCompletedRun: COMPLETED },
      { activeRun: RUNNING, latestCompletedRun: COMPLETED },
      { latestCompletedRun: COMPLETED },
    );
    vi.spyOn(Api2, 'postTrusteeDataReport').mockRejectedValue(
      new CamsHttpError(409, 'A trustee data report is already running.'),
    );

    await renderLoaded();
    await userEvent.click(startButton());
    expect(await screen.findByTestId('alert-trustee-data-report-start-error')).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));

    await waitFor(() =>
      expect(screen.queryByTestId('alert-trustee-data-report-start-error')).toBeNull(),
    );
  });

  test('should report any other start failure and show the run it recorded as failed', async () => {
    const failed = run({
      runId: 'run-new',
      status: 'failed',
      finishedAt: '2026-11-17T12:00:00.000Z',
      failureMessage: 'The report could not be started.',
    });
    mockGet({}, { latestFailedRun: failed });
    vi.spyOn(Api2, 'postTrusteeDataReport').mockRejectedValue(new Error('Network down'));

    await renderLoaded();
    await userEvent.click(startButton());

    await waitFor(() =>
      expect(screen.getByTestId('alert-trustee-data-report-start-error')).toHaveTextContent(
        'The report could not be started',
      ),
    );
    expect(await screen.findByTestId('alert-trustee-data-report-failed')).toBeInTheDocument();
    expectStartBlocked(false);
  });

  test('should not announce "completed" after a start fails without recording a run', async () => {
    mockGet({ latestCompletedRun: COMPLETED });
    vi.spyOn(Api2, 'postTrusteeDataReport').mockRejectedValue(new Error('Network down'));

    await renderLoaded();
    await userEvent.click(startButton());

    expect(await screen.findByTestId('alert-trustee-data-report-start-error')).toBeInTheDocument();
    await waitFor(() => expectStartBlocked(false));
    expect(liveStatus()).not.toHaveTextContent('completed');
  });

  test('should describe a blocked start with the active run', async () => {
    mockGet({ activeRun: RUNNING });

    await renderLoaded();

    expect(startButton()).toHaveAttribute('aria-describedby', 'trustee-data-report-active-text');
  });

  test('should show a failed latest run next to the last completed results', async () => {
    const failed = run({
      runId: 'run-failed',
      status: 'failed',
      finishedAt: '2026-11-17T12:00:00.000Z',
      failureMessage: 'TOD query timed out',
    });
    mockGet({ latestCompletedRun: COMPLETED, latestFailedRun: failed });

    await renderLoaded();

    const failure = screen.getByTestId('alert-trustee-data-report-failed');
    expect(failure).toHaveTextContent('TOD query timed out');
    expect(failure).toHaveTextContent(formatDateTime(failed.finishedAt));
    expect(screen.getByTestId('trustee-data-report-finished-at')).toBeInTheDocument();
    expectStartBlocked(false);
  });

  test('should keep checking through repeated identical failures during a run', async () => {
    vi.spyOn(Api2, 'getTrusteeDataReport')
      .mockResolvedValueOnce({ data: { activeRun: RUNNING } })
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValue({ data: { latestCompletedRun: COMPLETED } });

    await renderLoaded();
    for (let check = 0; check < 4; check++) {
      await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));
    }

    expect(await screen.findByTestId('trustee-data-report-finished-at')).toBeInTheDocument();
    expect(screen.queryByTestId('alert-trustee-data-report-load-error')).toBeNull();
  });

  test('should keep checking after a failed status check during a run, and recover', async () => {
    const get = vi
      .spyOn(Api2, 'getTrusteeDataReport')
      .mockResolvedValueOnce({ data: { activeRun: RUNNING } })
      .mockRejectedValueOnce(new Error('Network blip'))
      .mockResolvedValue({ data: { latestCompletedRun: COMPLETED } });

    await renderLoaded();
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));
    expect(await screen.findByTestId('alert-trustee-data-report-load-error')).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));
    await waitFor(() =>
      expect(screen.queryByTestId('alert-trustee-data-report-load-error')).toBeNull(),
    );
    expect(get).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('trustee-data-report-finished-at')).toBeInTheDocument();
  });

  test('should show a failed run without claiming no report has run when none has completed', async () => {
    const failed = run({
      runId: 'run-failed',
      status: 'failed',
      finishedAt: '2026-11-17T12:00:00.000Z',
      failureMessage: 'TOD connection refused',
    });
    mockGet({ latestFailedRun: failed });

    await renderLoaded();

    expect(screen.getByTestId('alert-trustee-data-report-failed')).toHaveTextContent(
      'TOD connection refused',
    );
    expect(screen.queryByTestId('trustee-data-report-empty')).toBeNull();
  });

  test('should announce a run that fails', async () => {
    const failed = run({
      runId: 'run-active',
      status: 'failed',
      finishedAt: '2026-11-17T12:00:00.000Z',
      failureMessage: 'TOD query timed out',
    });
    mockGet(
      { activeRun: RUNNING, latestCompletedRun: COMPLETED },
      { latestCompletedRun: COMPLETED, latestFailedRun: failed },
    );

    await renderLoaded();
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));

    await waitFor(() => expect(liveStatus()).toHaveTextContent('failed'));
  });

  test('should ignore a second press while a start is still in flight', async () => {
    mockGet({ latestCompletedRun: COMPLETED });
    const post = vi.spyOn(Api2, 'postTrusteeDataReport').mockReturnValue(new Promise(() => {}));

    await renderLoaded();
    await userEvent.click(startButton());
    await waitFor(() => expectStartBlocked(true));
    await userEvent.click(startButton());

    expect(post).toHaveBeenCalledTimes(1);
    expect(liveStatus()).toHaveTextContent('Starting the report');
  });

  test('should show an error when the status cannot be loaded', async () => {
    vi.spyOn(Api2, 'getTrusteeDataReport').mockRejectedValue(new Error('Network down'));

    await renderLoaded();

    expect(screen.getByTestId('alert-trustee-data-report-load-error')).toBeInTheDocument();
  });
});

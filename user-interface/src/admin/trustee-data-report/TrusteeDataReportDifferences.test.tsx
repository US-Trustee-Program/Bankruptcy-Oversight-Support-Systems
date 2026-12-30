import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Api2 from '@/lib/models/api2';
import { formatDateTime } from '@/lib/utils/datetime';
import {
  StoredTrusteeDataReportSummary,
  TrusteeDataDifference,
  TrusteeDataReportRows,
} from '@common/cams/trustee-data-report';
import { TrusteeDataReportDifferences } from './TrusteeDataReportDifferences';

const FINISHED_AT = '2026-11-30T10:05:00.000Z';

const PHONE_ROW: TrusteeDataDifference = {
  kind: 'field',
  camsTrusteeId: 'trustee-1',
  todIds: ['101'],
  trusteeName: 'Ann Able',
  field: 'phone',
  camsValue: '555-010-0101',
  todValue: '555-010-0199',
};

function mockRows(rows: TrusteeDataDifference[], totalCount = rows.length, extra = {}) {
  const data: TrusteeDataReportRows = { runId: 'run-1', finishedAt: FINISHED_AT, rows, ...extra };
  return vi.spyOn(Api2, 'getTrusteeDataReportDifferences').mockResolvedValue({
    data,
    pagination: {
      count: rows.length,
      totalCount,
      currentPage: 1,
      totalPages: Math.max(1, Math.ceil(totalCount / 25)),
      limit: 25,
    },
  });
}

/** The latest completed run's counts, which the Field filter shows next to each field. */
function mockSummary(summary: Partial<StoredTrusteeDataReportSummary>, runId = 'run-1') {
  return vi.spyOn(Api2, 'getTrusteeDataReport').mockResolvedValue({
    data: {
      latestCompletedRun: {
        runId,
        status: 'completed',
        startedBy: { id: 'user-1', name: 'Test SuperUser' },
        queuedAt: FINISHED_AT,
        finishedAt: FINISHED_AT,
        summary: summary as StoredTrusteeDataReportSummary,
      },
    },
  });
}

const PROFILE_COUNTS: Partial<StoredTrusteeDataReportSummary> = {
  fieldDifferences: 15,
  fieldDifferencesByField: {
    name: 1,
    companyName: 0,
    publicAddress: 4,
    internalAddress: 5,
    phone: 2,
    fax: 0,
    email: 3,
  },
  appointmentFieldDifferences: 9,
  appointmentFieldDifferencesByField: { status: 2, appointedDate: 3, effectiveDate: 4 },
};

const fieldFilter = () => screen.getByRole('combobox', { name: 'Field' });
const optionLabels = () =>
  within(fieldFilter())
    .getAllByRole('option')
    .map((option) => option.textContent);

function LocationSearch() {
  return <div data-testid="location-search">{useLocation().search}</div>;
}

async function renderAt(search: string) {
  render(
    <MemoryRouter initialEntries={[`/admin/trustee-data-report/differences?${search}`]}>
      <Routes>
        <Route
          path="/admin/trustee-data-report/differences"
          element={
            <>
              <TrusteeDataReportDifferences />
              <LocationSearch />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(screen.queryByTestId('trustee-data-report-differences-loading')).toBeNull(),
  );
}

const columnHeaders = () => screen.getAllByRole('columnheader').map((header) => header.textContent);
const cellsOf = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);
const dataRows = () => screen.getAllByRole('row').slice(1);
/** The first row's cell under the column with this header, so adding a column moves nothing. */
const firstRowCell = (header: string) => cellsOf(dataRows()[0])[columnHeaders().indexOf(header)];
const WIDE = 'trustee-data-report-differences__wide';
const EMAIL_HEADER = 'Email to Office of Oversight';

describe('TrusteeDataReportDifferences', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(Api2, 'getTrusteeDataReport').mockResolvedValue({ data: {} });
  });

  test("should filter profile differences by field, with each field's count", async () => {
    mockSummary(PROFILE_COUNTS);
    const get = mockRows([PHONE_ROW], 15);

    await renderAt('kind=field');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('15 profile differences');
    await waitFor(() =>
      expect(optionLabels()).toEqual([
        'All fields (15)',
        'Name (1)',
        'Company name (0)',
        'Public address (4)',
        'Internal address (5)',
        'Phone (2)',
        'Email (3)',
      ]),
    );
    expect(fieldFilter()).toHaveValue('');

    get.mockClear();
    mockRows([PHONE_ROW], 2);
    await userEvent.selectOptions(fieldFilter(), 'phone');

    await waitFor(() =>
      expect(Api2.getTrusteeDataReportDifferences).toHaveBeenLastCalledWith(
        { kind: 'field', field: 'phone' },
        { offset: 0, limit: 25 },
      ),
    );
    expect(screen.getByTestId('location-search')).toHaveTextContent('?kind=field&field=phone');
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('2 phone differences'),
    );
  });

  test('should offer Fax, with its count, only for a run that compared fax numbers', async () => {
    mockSummary({
      ...PROFILE_COUNTS,
      fieldDifferencesByField: { ...PROFILE_COUNTS.fieldDifferencesByField!, fax: 6 },
    });
    mockRows([{ ...PHONE_ROW, field: 'fax' }], 21, { comparesFax: true });

    await renderAt('kind=field');

    await waitFor(() =>
      expect(optionLabels()).toEqual([
        'All fields (21)',
        'Name (1)',
        'Company name (0)',
        'Public address (4)',
        'Internal address (5)',
        'Phone (2)',
        'Fax (6)',
        'Email (3)',
      ]),
    );
    expect(firstRowCell('Field')).toBe('Fax');
  });

  test('should still total the fields of a run stored before fax was compared', async () => {
    const { fax: _fax, ...beforeFax } = PROFILE_COUNTS.fieldDifferencesByField!;
    mockSummary({ ...PROFILE_COUNTS, fieldDifferencesByField: beforeFax });
    mockRows([PHONE_ROW], 15);

    await renderAt('kind=field');

    await waitFor(() => expect(optionLabels()[0]).toBe('All fields (15)'));
    expect(optionLabels().join()).not.toContain('Fax');
  });

  test('should show Fax as the chosen field when its list is opened from a link', async () => {
    mockRows([{ ...PHONE_ROW, field: 'fax' }], 6, { comparesFax: true });

    await renderAt('kind=field&field=fax');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('6 fax differences');
    expect(fieldFilter()).toHaveValue('fax');
  });

  test('should announce the new count to screen readers when the Field filter changes', async () => {
    mockSummary(PROFILE_COUNTS);
    mockRows([PHONE_ROW], 15);

    await renderAt('kind=field');

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('15 profile differences');

    mockRows([PHONE_ROW], 2);
    await userEvent.selectOptions(fieldFilter(), 'phone');

    // The same region, kept mounted through the reload, so its change is announced.
    await waitFor(() => expect(status).toHaveTextContent('2 phone differences'));
    expect(screen.getByRole('status')).toBe(status);
  });

  test('should go back to page 1 and drop the field when All fields is chosen', async () => {
    mockRows([PHONE_ROW], 40);

    await renderAt('kind=field&field=phone&offset=25');

    expect(fieldFilter()).toHaveValue('phone');
    await userEvent.selectOptions(fieldFilter(), '');

    expect(screen.getByTestId('location-search').textContent).toBe('?kind=field');
  });

  test('should filter appointment differences by field', async () => {
    mockSummary(PROFILE_COUNTS);
    mockRows(
      [{ ...PHONE_ROW, kind: 'appointment-field', field: 'status', trusteeName: 'Sue Status' }],
      2,
    );

    await renderAt('kind=appointment-field&field=status');

    expect(Api2.getTrusteeDataReportDifferences).toHaveBeenCalledWith(
      { kind: 'appointment-field', field: 'status' },
      { offset: 0, limit: 25 },
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '2 appointment status differences',
    );
    expect(firstRowCell('Trustee')).toContain('Sue Status');
    expect(fieldFilter()).toHaveValue('status');
    await waitFor(() =>
      expect(optionLabels()).toEqual([
        'All fields (9)',
        'Status (2)',
        'Appointed date (3)',
        'Status effective date (4)',
      ]),
    );
  });

  test.each([
    [
      'the latest completed run is not the one the rows came from',
      () => mockSummary(PROFILE_COUNTS, 'run-2'),
    ],
    [
      'the counts cannot be loaded',
      () => vi.spyOn(Api2, 'getTrusteeDataReport').mockRejectedValue(new Error('Offline')),
    ],
  ])('should list fields without counts when %s', async (_, arrange) => {
    arrange();
    mockRows([PHONE_ROW]);

    await renderAt('kind=field');

    expect(optionLabels()).toEqual([
      'All fields',
      'Name',
      'Company name',
      'Public address',
      'Internal address',
      'Phone',
      'Email',
    ]);
    expect(dataRows()).toHaveLength(1);
  });

  test('should not offer a Field filter for lists without fields', async () => {
    mockRows([{ kind: 'cams-only', camsTrusteeId: 't-1', trusteeName: 'Only One', todIds: [] }]);

    await renderAt('kind=cams-only');

    expect(screen.queryByRole('combobox', { name: 'Field' })).toBeNull();
  });

  test("should show one field's differences with a heading, the run's date and a way back", async () => {
    const get = mockRows([PHONE_ROW]);

    await renderAt('kind=field&field=phone');

    expect(get).toHaveBeenCalledWith({ kind: 'field', field: 'phone' }, { offset: 0, limit: 25 });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('1 phone difference');
    expect(screen.getByTestId('trustee-data-report-differences-finished-at')).toHaveTextContent(
      formatDateTime(FINISHED_AT),
    );
    expect(screen.getByRole('link', { name: /Back to Trustee Data Report/ })).toHaveAttribute(
      'href',
      '/admin/trustee-data-report',
    );
    expect(columnHeaders()).toEqual([
      'Trustee',
      'TOD ID',
      'Field',
      'CAMS value',
      'TOD value',
      'Cause',
      'Email to Office of Oversight',
    ]);
    expect(cellsOf(dataRows()[0])).toEqual([
      'Ann Able',
      '101',
      'Phone',
      '555-010-0101',
      '555-010-0199',
      'Not recorded',
      '',
    ]);
    // The profile opens in a new tab, so the list stays where the administrator left it.
    const profile = screen.getByRole('link', { name: 'Ann Able opens in a new tab' });
    expect(profile).toHaveAttribute('href', '/trustees/trustee-1');
    expect(profile).toHaveAttribute('target', '_blank');
    expect(profile).toHaveAttribute('rel', 'noopener noreferrer');
  });

  test('should show TOD-only trustees by name and TOD ID, with no CAMS link', async () => {
    mockRows([
      { kind: 'tod-only', todIds: ['204'], trusteeName: 'Tod Only', todStatusMissing: true },
    ]);

    await renderAt('kind=tod-only&statusMissing=true');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '1 trustee in TOD only with status missing',
    );
    expect(columnHeaders()).toEqual(['Trustee', 'TOD ID']);
    expect(cellsOf(dataRows()[0])).toEqual(['Tod Only', '204']);
    expect(screen.queryByRole('link', { name: /Tod Only/ })).toBeNull();
  });

  const APPOINTMENT = {
    courtId: '0208',
    courtName: 'Southern District of New York',
    chapter: '7' as const,
    appointmentType: 'panel' as const,
  };

  test.each([
    {
      search: 'kind=cams-only',
      row: {
        kind: 'cams-only' as const,
        camsTrusteeId: 't-5',
        trusteeName: 'Cam Only',
        todIds: [],
      },
      headers: ['Trustee', 'TOD ID', 'Cause', 'Email to Office of Oversight'],
      cells: ['Cam Only', '', 'Not recorded', ''],
    },
    {
      search: 'kind=appointment-tod-only',
      row: {
        kind: 'appointment-tod-only' as const,
        camsTrusteeId: 't-6',
        trusteeName: 'Ada Appt',
        todIds: ['106'],
        appointment: APPOINTMENT,
      },
      headers: ['Trustee', 'TOD ID', 'District', 'Chapter', 'Appointment type'],
      cells: ['Ada Appt', '106', 'Southern District of New York', '7', 'Panel'],
    },
    {
      search: 'kind=appointment-cams-only',
      row: {
        kind: 'appointment-cams-only' as const,
        camsTrusteeId: 't-7',
        trusteeName: 'Abe Appt',
        todIds: ['107'],
        appointment: APPOINTMENT,
      },
      headers: [
        'Trustee',
        'TOD ID',
        'District',
        'Chapter',
        'Appointment type',
        'Cause',
        'Email to Office of Oversight',
      ],
      cells: ['Abe Appt', '107', 'Southern District of New York', '7', 'Panel', 'Not recorded', ''],
    },
  ])('should show the columns for $search', async ({ search, row, headers, cells }) => {
    mockRows([row]);

    await renderAt(search);

    expect(columnHeaders()).toEqual(headers);
    expect(cellsOf(dataRows()[0])).toEqual(cells);
  });

  test('should show the appointment and the differing values for appointment field rows', async () => {
    mockRows([
      {
        kind: 'appointment-field',
        camsTrusteeId: 'trustee-2',
        todIds: ['102', '103'],
        trusteeName: 'Bea Baker',
        field: 'status',
        appointment: {
          courtId: '0208',
          courtName: 'Southern District of New York',
          chapter: '7',
          appointmentType: 'panel',
        },
        camsValue: 'active',
        todValue: 'resigned',
      },
    ]);

    await renderAt('kind=appointment-field');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('1 appointment difference');
    expect(columnHeaders()).toEqual([
      'Trustee',
      'TOD ID',
      'District',
      'Chapter',
      'Appointment type',
      'Field',
      'CAMS value',
      'TOD value',
      'Cause',
      'Email to Office of Oversight',
    ]);
    expect(cellsOf(dataRows()[0])).toEqual([
      'Bea Baker',
      '102, 103',
      'Southern District of New York',
      '7',
      'Panel',
      'Status',
      'active',
      'resigned',
      'Not recorded',
      '',
    ]);
  });

  test('should show each line of an address value on its own line', async () => {
    mockRows([
      {
        ...PHONE_ROW,
        field: 'publicAddress',
        camsValue: '206 West Liberty Street\nP.O. Box 386\nCharles Town, WV 25414',
        todValue: '204 Pearl Street\nCharles Town, WV 25414',
      },
    ]);

    await renderAt('kind=field&field=publicAddress');

    const cells = within(dataRows()[0]).getAllByRole('cell');
    const linesIn = (header: string) =>
      within(cells[columnHeaders().indexOf(header)])
        .getAllByText(/./)
        .map((line) => line.textContent);
    expect(linesIn('CAMS value')).toEqual([
      '206 West Liberty Street',
      'P.O. Box 386',
      'Charles Town, WV 25414',
    ]);
    expect(linesIn('TOD value')).toEqual(['204 Pearl Street', 'Charles Town, WV 25414']);
  });

  // Profile values include addresses, whose lines need more room; appointment values are short.
  test.each([
    { search: 'kind=field', row: PHONE_ROW, wide: ['CAMS value', 'TOD value'] },
    {
      search: 'kind=appointment-field',
      row: { ...PHONE_ROW, kind: 'appointment-field' as const, field: 'status' as const },
      wide: [],
    },
  ])(
    'should give extra room to exactly $wide.length value columns for $search',
    async ({ search, row, wide }) => {
      mockRows([row]);

      await renderAt(search);

      const widened = (elements: HTMLElement[]) =>
        elements.flatMap((element, i) =>
          element.classList.contains(WIDE) ? [columnHeaders()[i]] : [],
        );
      expect(widened(screen.getAllByRole('columnheader'))).toEqual(wide);
      expect(widened(within(dataRows()[0]).getAllByRole('cell'))).toEqual(wide);
    },
  );

  test('should show the divisions in each system for narrowed divisions', async () => {
    mockRows([
      {
        kind: 'appointment-divisions-narrowed',
        camsTrusteeId: 'trustee-3',
        todIds: ['104'],
        trusteeName: 'Cy Cole',
        appointment: { courtId: '0208', chapter: '7', appointmentType: 'panel' },
        camsValue: '081',
        todValue: '081, 087',
      },
    ]);

    await renderAt('kind=appointment-divisions-narrowed');

    expect(columnHeaders()).toEqual([
      'Trustee',
      'TOD ID',
      'District',
      'Chapter',
      'Appointment type',
      'Divisions in CAMS',
      'Divisions in TOD',
      'Cause',
      'Email to Office of Oversight',
    ]);
    // Without a court name, the court ID stands in for the district.
    expect(cellsOf(dataRows()[0])).toEqual([
      'Cy Cole',
      '104',
      '0208',
      '7',
      'Panel',
      '081',
      '081, 087',
      'Not recorded',
      '',
    ]);
  });

  test.each([
    [
      'changed',
      {
        type: 'changed-in-cams' as const,
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      },
      'Changed in CAMS by Alex Admin on 06/01/2026',
    ],
    [
      'created',
      {
        type: 'created-in-cams' as const,
        updatedBy: 'Blake Boss',
        updatedOn: '2026-07-04T10:00:00.000Z',
      },
      'Created in CAMS by Blake Boss on 07/04/2026',
    ],
    ['unexplained', { type: 'since-load' as const }, 'Differed since load'],
  ])('should say in the Cause column when a %s difference came from', async (_, cause, text) => {
    mockRows([{ ...PHONE_ROW, cause }]);

    await renderAt('kind=field&field=phone');

    expect(firstRowCell('Cause')).toBe(text);
  });

  const CHANGED = {
    type: 'changed-in-cams' as const,
    updatedBy: 'Alex Admin',
    updatedOn: '2026-11-25T15:00:00.000Z',
  };

  test.each([
    ['sent', 'Sent'],
    ['failed', 'Failed'],
    ['no-record', 'No record'],
    ['before-emails', 'Before emails existed'],
    ['older-than-records', 'Older than records'],
  ] as const)('should show the email outcome %s in plain words', async (emailOutcome, text) => {
    mockRows([{ ...PHONE_ROW, cause: CHANGED, emailOutcome }]);

    await renderAt('kind=field&field=phone');

    expect(firstRowCell(EMAIL_HEADER)).toBe(text);
  });

  test('should say no email is sent for an internal contact change', async () => {
    mockRows([
      {
        ...PHONE_ROW,
        field: 'internalAddress',
        cause: CHANGED,
        emailOutcome: 'no-email-for-internal-contact-changes',
      },
    ]);

    await renderAt('kind=field&field=internalAddress');

    expect(firstRowCell(EMAIL_HEADER)).toBe('No email is sent for internal contact changes');
  });

  test('should say no email is sent for a trustee created in CAMS', async () => {
    mockRows([
      {
        kind: 'cams-only',
        camsTrusteeId: 't-5',
        trusteeName: 'Cam Only',
        todIds: [],
        cause: { ...CHANGED, type: 'created-in-cams' },
        emailOutcome: 'no-email-for-new-trustees',
      },
    ]);

    await renderAt('kind=cams-only');

    expect(firstRowCell(EMAIL_HEADER)).toBe('No email is sent for new trustees');
  });

  test.each([
    ['a CAMS change with no outcome', CHANGED, 'Email outcome not available'],
    [
      'a CAMS creation with no outcome',
      { ...CHANGED, type: 'created-in-cams' as const },
      'Email outcome not available',
    ],
    ['a difference since load', { type: 'since-load' as const }, ''],
  ])('should show the email outcome of %s', async (_, cause, text) => {
    mockRows([{ ...PHONE_ROW, cause }]);

    await renderAt('kind=field&field=phone');

    expect(firstRowCell(EMAIL_HEADER)).toBe(text);
  });

  test('should show no Cause column for rows only TOD has', async () => {
    mockRows([
      {
        kind: 'appointment-tod-only',
        camsTrusteeId: 't-6',
        trusteeName: 'Ada Appt',
        todIds: ['106'],
        appointment: APPOINTMENT,
      },
    ]);

    await renderAt('kind=appointment-tod-only');

    expect(columnHeaders()).not.toContain('Cause');
  });

  test('should show each untranslated TOD appointment with why it was not translated', async () => {
    mockRows([
      {
        kind: 'tod-appointment-not-translated',
        camsTrusteeId: 'trustee-4',
        todIds: ['68'],
        trusteeName: 'Iris Apptuntranslated',
        todAppointment: { district: 'Nowhere', state: 'Atlantis', chapter: '13', status: 'S' },
        reason: 'Unmapped district',
      },
    ]);

    await renderAt('kind=tod-appointment-not-translated');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '1 TOD appointment not translated',
    );
    expect(columnHeaders()).toEqual([
      'Trustee',
      'TOD ID',
      'District',
      'State',
      'Chapter',
      'Status',
      'Reason',
    ]);
    expect(cellsOf(dataRows()[0])).toEqual([
      'Iris Apptuntranslated',
      '68',
      'Nowhere',
      'Atlantis',
      '13',
      'S',
      'Unmapped district',
    ]);
  });

  test("should show a trustee whose linked TOD records disagree with each record's values", async () => {
    mockRows([
      {
        kind: 'tod-records-disagree',
        camsTrusteeId: 'trustee-5',
        todIds: ['101', '102'],
        trusteeName: 'Lee Twofiles',
        disagreeingFields: ['publicAddress', 'email'],
        todRecords: [
          {
            todId: '101',
            values: {
              publicAddress: '100 Main St\nSpringfield, IL 62701',
              email: 'lee@one.example',
            },
          },
          { todId: '102', values: { email: 'lee@two.example' } },
        ],
      },
    ]);

    await renderAt('kind=tod-records-disagree');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '1 trustee whose linked TOD records disagree',
    );
    expect(columnHeaders()).toEqual(['Trustee', 'TOD ID', 'Fields', 'Values by TOD record']);
    expect(cellsOf(dataRows()[0])).toEqual([
      'Lee Twofiles',
      '101, 102',
      'Public address, Email',
      'TOD 101Public address:100 Main StSpringfield, IL 62701Email:lee@one.example' +
        'TOD 102Public address:(none)Email:lee@two.example',
    ]);
  });

  test('should name the TOD record a merged trustee was compared with', async () => {
    mockRows([{ ...PHONE_ROW, todIds: ['101', '102'], comparedTodId: '102' }]);

    await renderAt('kind=field');

    expect(firstRowCell('TOD ID')).toBe('101, 102 (compared with 102)');
  });

  test('should say to run the report again when no untranslated appointments were saved', async () => {
    mockRows([]);

    await renderAt('kind=tod-appointment-not-translated');

    expect(screen.getByTestId('trustee-data-report-differences-not-saved')).toHaveTextContent(
      /run the report again/i,
    );
    expect(screen.queryByRole('table')).toBeNull();
  });

  test('should say there are no rows for an empty category', async () => {
    mockRows([]);

    await renderAt('kind=cams-only');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('0 trustees in CAMS only');
    expect(screen.getByTestId('trustee-data-report-differences-none')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  test('should say so when no report has completed', async () => {
    vi.spyOn(Api2, 'getTrusteeDataReportDifferences').mockResolvedValue({
      data: { rows: [] },
      pagination: { count: 0, totalCount: 0, currentPage: 1, totalPages: 1, limit: 25 },
    });

    await renderAt('kind=cams-only');

    expect(screen.getByTestId('trustee-data-report-differences-no-report')).toBeInTheDocument();
    expect(screen.queryByTestId('trustee-data-report-differences-finished-at')).toBeNull();
  });

  test('should page through 25 rows at a time, keeping the page in the URL', async () => {
    const get = mockRows(
      Array.from({ length: 25 }, (_, i) => ({
        kind: 'cams-only' as const,
        camsTrusteeId: `t-${i}`,
        trusteeName: `Trustee ${i}`,
        todIds: [],
      })),
      30,
    );

    await renderAt('kind=cams-only');
    // The heading counts every row, not just this page's.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('30 trustees in CAMS only');
    await userEvent.click(screen.getByTestId('pagination-button-next-results'));

    await waitFor(() =>
      expect(get).toHaveBeenLastCalledWith({ kind: 'cams-only' }, { offset: 25, limit: 25 }),
    );
    expect(screen.getByTestId('location-search')).toHaveTextContent('?kind=cams-only&offset=25');
  });

  test('should not page a list that fits on one page', async () => {
    mockRows([{ kind: 'cams-only', camsTrusteeId: 't-1', trusteeName: 'Only One', todIds: [] }]);

    await renderAt('kind=cams-only');

    expect(screen.queryByTestId('pagination-button-next-results')).toBeNull();
  });

  test('should keep showing the page asked for last when an earlier request answers late', async () => {
    let answerFirst: (
      value: Awaited<ReturnType<typeof Api2.getTrusteeDataReportDifferences>>,
    ) => void = () => {};
    const page = (name: string) => ({
      data: {
        runId: 'run-1',
        finishedAt: FINISHED_AT,
        rows: [{ kind: 'cams-only' as const, camsTrusteeId: name, trusteeName: name, todIds: [] }],
      },
      pagination: { count: 1, totalCount: 30, currentPage: 1, totalPages: 2, limit: 25 },
    });
    vi.spyOn(Api2, 'getTrusteeDataReportDifferences')
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(page('Second Page'));

    render(
      <MemoryRouter initialEntries={['/admin/trustee-data-report/differences?kind=cams-only']}>
        <Routes>
          <Route
            path="/admin/trustee-data-report/differences"
            element={
              <>
                <TrusteeDataReportDifferences />
                <Link to="?kind=cams-only&offset=25">next</Link>
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('link', { name: 'next' }));
    await screen.findByText('Second Page');
    await act(async () => answerFirst(page('First Page')));

    expect(screen.getByText('Second Page')).toBeInTheDocument();
    expect(screen.queryByText('First Page')).toBeNull();
  });

  test('should read the page from the URL, so a shared link shows the same rows', async () => {
    const get = mockRows([], 30);

    await renderAt('kind=cams-only&offset=25');

    expect(get).toHaveBeenCalledWith({ kind: 'cams-only' }, { offset: 25, limit: 25 });
  });

  test.each(['kind=everything', 'kind=field&field=shoeSize', 'kind=cams-only&statusMissing=true'])(
    'should not read rows for a list the report does not have: %s',
    async (search) => {
      const get = vi.spyOn(Api2, 'getTrusteeDataReportDifferences');

      await renderAt(search);

      expect(get).not.toHaveBeenCalled();
      expect(screen.getByTestId('trustee-data-report-differences-unknown')).toBeInTheDocument();
      expect(screen.getByTestId('trustee-data-report-differences-back')).toBeInTheDocument();
    },
  );

  test('should show an error when the rows cannot be loaded', async () => {
    vi.spyOn(Api2, 'getTrusteeDataReportDifferences').mockRejectedValue(new Error('Offline'));

    await renderAt('kind=cams-only');

    expect(
      screen.getByTestId('alert-message-trustee-data-report-differences-error'),
    ).toHaveTextContent('Offline');
  });
});

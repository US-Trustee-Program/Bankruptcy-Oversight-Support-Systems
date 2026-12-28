import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import Api2 from '@/lib/models/api2';
import { CamsRole } from '@common/cams/roles';
import { NO_REGION, PermissionChange, PermissionSnapshot } from '@common/cams/user-access';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import { pickComboOptions } from '@/lib/components/combobox/combobox-test-helpers';
import { ChangeHistory } from './ChangeHistory';

const MANHATTAN = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!;
const BUFFALO = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Buffalo')!;
const SEATTLE = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_18_Office_Seattle')!;

const MANHATTAN_ATTORNEY: PermissionSnapshot = {
  role: CamsRole.TrialAttorney,
  regionId: '2',
  officeCode: MANHATTAN.officeCode,
};
const REGION_2_ATTORNEY: PermissionSnapshot = {
  role: CamsRole.TrialAttorney,
  regionId: '2',
  officeCode: null,
};

function change(
  kind: PermissionChange['kind'],
  previous: PermissionSnapshot | null,
  next: PermissionSnapshot | null,
  performedAt: string,
): PermissionChange {
  return {
    auditId: `audit-${kind}-${performedAt}-${previous?.officeCode}-${next?.officeCode}`,
    assignmentId: 'assignment',
    userId: 'okta-sarah',
    userName: 'Sarah Williams',
    performedBy: 'okta-maria',
    performedByName: 'Maria Garcia',
    performedAt,
    kind,
    previous,
    next,
  };
}

// Grant Manhattan, widen to Region 2 (a replacement), then remove; newest first, as the API returns it.
const SCENARIO: PermissionChange[] = [
  change('removed', REGION_2_ATTORNEY, null, '2026-11-25T15:00:00.000Z'),
  change('replaced', MANHATTAN_ATTORNEY, REGION_2_ATTORNEY, '2026-11-20T15:00:00.000Z'),
  change('granted', null, REGION_2_ATTORNEY, '2026-11-20T15:00:00.000Z'),
  change('granted', null, MANHATTAN_ATTORNEY, '2026-11-02T15:00:00.000Z'),
];

function changesResponse(data: PermissionChange[], totalCount = data.length, offset = 0) {
  return {
    data,
    pagination: {
      count: data.length,
      totalCount,
      currentPage: Math.floor(offset / 20) + 1,
      totalPages: Math.ceil(totalCount / 20) || 1,
      limit: 20,
    },
  };
}

function pending<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const table = () => screen.queryByRole('table', { name: 'Change History' });
// Focus lands here on a page change or a failed load: it stays mounted while the table comes and goes.
const results = () => screen.getByRole('region', { name: 'Change History results' });
const spinner = () => screen.queryByTestId('change-history-loading');
const loadError = () => document.querySelector('#change-history-load-error');
const nextPage = () => screen.getByTestId('pagination-button-next-results');
const nameFilter = () => document.querySelector<HTMLInputElement>('#change-history-name-filter')!;
const emptyState = () => document.querySelector('#change-history-empty');
const status = () => screen.getByTestId('change-history-status');

// Each row's cell values, without the labels CamsTable shows in the stacked layout.
function rowTexts() {
  return within(table()!)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => {
          const copy = cell.cloneNode(true) as Element;
          copy.querySelector('.cams-table__cell-label')?.remove();
          // A permission keeps its pieces whole with non-breaking spaces; compare the words.
          return copy.textContent?.replace(/\u00A0/g, ' ');
        }),
    );
}

async function showChanges(data: PermissionChange[], totalCount = data.length) {
  const spy = vi
    .spyOn(Api2, 'getPermissionChanges')
    .mockResolvedValue(changesResponse(data, totalCount));
  render(<ChangeHistory />);
  await waitFor(() => expect(table()).toBeInTheDocument());
  return spy;
}

describe('ChangeHistory', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(Api2, 'getOffices').mockResolvedValue({ data: [MANHATTAN] });
  });

  test('should request the first page of 20 changes', async () => {
    const spy = await showChanges(SCENARIO);

    expect(spy).toHaveBeenCalledWith({ limit: 20, offset: 0 });
  });

  test('should leave focus where it is after the first load', async () => {
    const focusedBefore = document.activeElement;

    await showChanges(SCENARIO);

    expect(document.activeElement).toBe(focusedBefore);
  });

  // The Permissions heading above the tabs names the page; no Change History heading of its own,
  // as CAMS Users has none.
  test('should not show a Change History heading', async () => {
    await showChanges(SCENARIO);

    expect(screen.queryByRole('heading', { name: 'Change History' })).not.toBeInTheDocument();
  });

  test('should show a Change History table with the columns User, Previous, New, Changed by and Date', async () => {
    await showChanges(SCENARIO);

    const headers = within(table()!).getAllByRole('columnheader');
    expect(headers.map((header) => header.textContent)).toEqual([
      'User',
      'Previous',
      'New',
      'Changed by',
      'Date',
    ]);
  });

  test('should show one row per change, newest first, with (none) for the missing side', async () => {
    await showChanges(SCENARIO);

    const removed = 'Trial Attorney, Region 2 - All Offices';
    const manhattan = 'Trial Attorney, Region 2 - Manhattan';
    expect(rowTexts()).toEqual([
      ['Sarah Williams', removed, '(none)', 'Maria Garcia', '11/25/2026'],
      ['Sarah Williams', manhattan, removed, 'Maria Garcia', '11/20/2026'],
      ['Sarah Williams', '(none)', removed, 'Maria Garcia', '11/20/2026'],
      ['Sarah Williams', '(none)', manhattan, 'Maria Garcia', '11/02/2026'],
    ]);
  });

  // Kelly Diabagate, 2026-11-27: a permission wraps only after a comma or a dash. 2026-12-09: as one
  // run of text, so a screen reader reads it as one line rather than stopping at each piece. Normal
  // spaces only after the comma and the dash: the line may break there and nowhere else.
  test.each([
    {
      shape: 'an office',
      permission: MANHATTAN_ATTORNEY,
      pieces: ['Trial\u00A0Attorney,', 'Region\u00A02\u00A0-', 'Manhattan'],
    },
    {
      shape: 'a whole region',
      permission: REGION_2_ATTORNEY,
      pieces: ['Trial\u00A0Attorney,', 'Region\u00A02\u00A0-', 'All\u00A0Offices'],
    },
    {
      shape: 'every region',
      permission: { role: CamsRole.TrialAttorney, regionId: null, officeCode: null },
      pieces: ['Trial\u00A0Attorney,', 'All\u00A0Regions'],
    },
    {
      shape: 'Super User',
      permission: { role: CamsRole.SuperUser, regionId: null, officeCode: null },
      pieces: ['Super\u00A0User'],
    },
    {
      shape: 'No Region',
      permission: { role: CamsRole.TrusteeAdmin, regionId: NO_REGION, officeCode: NO_REGION },
      pieces: ['Trustee\u00A0Admin'],
    },
  ])(
    'should show a permission for $shape as one run of text that wraps only after its comma and dash',
    async ({ permission, pieces }) => {
      await showChanges([change('granted', null, permission, '2026-11-25T15:00:00.000Z')]);

      const newCell = document.querySelector('.cams-table__row .col-new')!;
      const valueNodes = Array.from(newCell.childNodes).filter(
        (node) => !(node instanceof Element && node.classList.contains('cams-table__cell-label')),
      );
      expect(valueNodes).toHaveLength(1);
      expect(valueNodes[0].nodeType).toBe(Node.TEXT_NODE);
      expect(valueNodes[0].textContent!.split(' ')).toEqual(pieces);
    },
  );

  test('should show a Super User permission without a scope', async () => {
    const superUser = { role: CamsRole.SuperUser, regionId: null, officeCode: null };
    await showChanges([change('granted', null, superUser, '2026-11-25T15:00:00.000Z')]);

    expect(rowTexts()[0].slice(1, 3)).toEqual(['(none)', 'Super User']);
  });

  test('should show a No Region permission as the role alone, as for Super User', async () => {
    const noRegion = { role: CamsRole.TrusteeAdmin, regionId: NO_REGION, officeCode: NO_REGION };
    await showChanges([change('granted', null, noRegion, '2026-11-25T15:00:00.000Z')]);

    expect(rowTexts()[0].slice(1, 3)).toEqual(['(none)', 'Trustee Admin']);
  });

  test('should show a national permission as All Regions', async () => {
    const national = { role: CamsRole.TrialAttorney, regionId: null, officeCode: null };
    await showChanges([change('granted', null, national, '2026-11-25T15:00:00.000Z')]);

    expect(rowTexts()[0][2]).toEqual('Trial Attorney, All Regions');
  });

  // Kelly Diabagate, 2026-11-27: a missing side is always (none), even for a replacement.
  test('should show (none) when the replacing permission could not be read', async () => {
    await showChanges([change('replaced', MANHATTAN_ATTORNEY, null, '2026-11-25T15:00:00.000Z')]);

    expect(rowTexts()[0].slice(1, 3)).toEqual(['Trial Attorney, Region 2 - Manhattan', '(none)']);
  });

  test('should show the office code when the office is not in the offices list', async () => {
    const unknown = { role: CamsRole.Auditor, regionId: '3', officeCode: 'RETIRED_OFFICE' };
    await showChanges([change('granted', null, unknown, '2026-11-25T15:00:00.000Z')]);

    expect(rowTexts()[0][2]).toEqual('Auditor, Region 3 - RETIRED_OFFICE');
  });

  test('should show office codes with a warning when office names fail to load', async () => {
    vi.spyOn(Api2, 'getOffices').mockRejectedValue(new Error('offices failed'));

    await showChanges([change('granted', null, MANHATTAN_ATTORNEY, '2026-11-25T15:00:00.000Z')]);

    expect(rowTexts()[0][2]).toEqual(`Trial Attorney, Region 2 - ${MANHATTAN.officeCode}`);
    expect(screen.getByText(/Unable to load office names/)).toBeInTheDocument();
  });

  test('should wait for office names before showing the table', async () => {
    const offices = pending<{ data: (typeof MANHATTAN)[] }>();
    vi.spyOn(Api2, 'getOffices').mockReturnValue(offices.promise);
    const changesCall = Promise.resolve(changesResponse(SCENARIO));
    vi.spyOn(Api2, 'getPermissionChanges').mockReturnValue(changesCall);

    render(<ChangeHistory />);
    await act(() => changesCall); // changes have loaded; office names have not

    expect(table()).not.toBeInTheDocument();
    expect(spinner()).toBeInTheDocument();
    await act(async () => offices.resolve({ data: [MANHATTAN] }));
    expect(table()).toBeInTheDocument();
    expect(spinner()).not.toBeInTheDocument();
  });

  test('should not show pagination when every change fits on one page', async () => {
    await showChanges(SCENARIO);

    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument();
  });

  test('should load the next 20 changes from the pagination and focus the results', async () => {
    const spy = await showChanges(SCENARIO, 45);
    spy.mockResolvedValue(changesResponse(SCENARIO.slice(0, 1), 45, 20));

    await userEvent.click(nextPage());

    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 }));
    await waitFor(() => expect(rowTexts()).toHaveLength(1));
    expect(results()).toHaveFocus();
  });

  test('should show loading while the next page loads', async () => {
    const spy = await showChanges(SCENARIO, 45);
    const next = pending<ReturnType<typeof changesResponse>>();
    spy.mockReturnValueOnce(next.promise);

    await userEvent.click(nextPage());

    // Only the spinner: the old rows and their pagination are gone until the page arrives.
    expect(spinner()).toBeInTheDocument();
    expect(table()).not.toBeInTheDocument();
    expect(status()).toHaveTextContent('Loading change history...');
    // The Next button unmounted, so focus has already moved to the results.
    expect(results()).toHaveFocus();
    await act(async () => next.resolve(changesResponse(SCENARIO.slice(0, 1), 45, 20)));
    expect(spinner()).not.toBeInTheDocument();
    expect(rowTexts()).toHaveLength(1);
  });

  test('should page forward and back from the page it is on', async () => {
    const spy = await showChanges(SCENARIO, 45);
    const showPage = async (button: HTMLElement, offset: number, rows: number) => {
      spy.mockResolvedValueOnce(changesResponse(SCENARIO.slice(0, rows), 45, offset));
      await userEvent.click(button);
      await waitFor(() => expect(rowTexts()).toHaveLength(rows));
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset });
    };

    await showPage(nextPage(), 20, 2);
    await showPage(nextPage(), 40, 3);
    await showPage(screen.getByTestId('pagination-button-previous-results'), 20, 1);
  });

  test('should move focus to the results when a page change fails', async () => {
    const spy = await showChanges(SCENARIO, 45);
    spy.mockRejectedValueOnce(new Error('500'));

    await userEvent.click(nextPage());

    await waitFor(() => expect(loadError()).toBeInTheDocument());
    expect(table()).not.toBeInTheDocument();
    expect(results()).toHaveFocus();
    expect(status()).toHaveTextContent('');
  });

  // Kelly Diabagate, 2026-12-09: no Try Again, as CAMS Users' and TrusteesList's load errors.
  test('should show the load error without a button', async () => {
    const spy = await showChanges(SCENARIO, 45);
    spy.mockRejectedValueOnce(new Error('500'));

    await userEvent.click(nextPage());

    await waitFor(() => expect(loadError()).toBeInTheDocument());
    expect(within(results()).queryByRole('button')).not.toBeInTheDocument();
  });

  // The pagination is hidden while a page loads, but the filters are not: a selection made while a
  // page is loading starts a second load that races the first.
  const selectManhattan = () =>
    pickComboOptions('change-history-region-office-filter', MANHATTAN.officeCode);

  test('should keep loading while a newer load is pending, even when an older one returns', async () => {
    const spy = await showChanges(SCENARIO, 45);
    const older = pending<ReturnType<typeof changesResponse>>();
    const newer = pending<ReturnType<typeof changesResponse>>();
    spy.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

    await userEvent.click(nextPage());
    await selectManhattan();
    await act(async () => older.resolve(changesResponse(SCENARIO.slice(0, 3), 45, 20)));

    expect(spinner()).toBeInTheDocument();
    expect(table()).not.toBeInTheDocument();
    await act(async () => newer.resolve(changesResponse(SCENARIO.slice(0, 1))));
    expect(spinner()).not.toBeInTheDocument();
    expect(rowTexts()).toHaveLength(1);
  });

  test('should never let an older load replace a newer one', async () => {
    const spy = await showChanges(SCENARIO, 45);
    const older = pending<ReturnType<typeof changesResponse>>();
    const newer = pending<ReturnType<typeof changesResponse>>();
    spy.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

    await userEvent.click(nextPage());
    await selectManhattan();
    await act(async () => newer.resolve(changesResponse(SCENARIO.slice(0, 1))));
    await act(async () => older.resolve(changesResponse(SCENARIO.slice(0, 3), 45, 20)));

    expect(rowTexts()).toHaveLength(1);
    expect(spinner()).not.toBeInTheDocument();
  });

  test('should never let an older failure hide a newer load', async () => {
    const spy = await showChanges(SCENARIO, 45);
    const older = pending<void>();
    spy
      .mockReturnValueOnce(older.promise.then(() => Promise.reject(new Error('500'))))
      .mockResolvedValueOnce(changesResponse(SCENARIO.slice(0, 1)));

    await userEvent.click(nextPage());
    await selectManhattan();
    await waitFor(() => expect(rowTexts()).toHaveLength(1));
    await act(async () => older.resolve());

    expect(loadError()).not.toBeInTheDocument();
    expect(spinner()).not.toBeInTheDocument();
    expect(rowTexts()).toHaveLength(1);
  });

  test('should say there are no changes yet when there are none', async () => {
    vi.spyOn(Api2, 'getPermissionChanges').mockResolvedValue(changesResponse([]));

    render(<ChangeHistory />);

    expect(await screen.findByText('No permission changes yet.')).toBeInTheDocument();
    expect(table()).not.toBeInTheDocument();
  });

  test('should show an error, and no table, when the changes fail to load', async () => {
    vi.spyOn(Api2, 'getPermissionChanges').mockRejectedValue(new Error('load failed'));

    render(<ChangeHistory />);

    await waitFor(() =>
      expect(loadError()).toHaveTextContent('Unable to load change history. Please try again.'),
    );
    expect(table()).not.toBeInTheDocument();
    expect(emptyState()).not.toBeInTheDocument();
    expect(spinner()).not.toBeInTheDocument();
    expect(status()).toHaveTextContent('');
    expect(results()).toHaveFocus();
  });

  test.each([
    { totalCount: 45, label: '45 permission changes' },
    { totalCount: 1, label: '1 permission change' },
  ])(
    'should announce loading, then the count, to screen readers: $label',
    async ({ totalCount, label }) => {
      const changes = pending<ReturnType<typeof changesResponse>>();
      vi.spyOn(Api2, 'getPermissionChanges').mockReturnValue(changes.promise);

      render(<ChangeHistory />);

      expect(status()).toHaveTextContent('Loading change history...');
      await act(async () => changes.resolve(changesResponse(SCENARIO.slice(0, 1), totalCount)));
      expect(status()).toHaveTextContent(new RegExp(`^${label}$`));
    },
  );
  // CAMS-941 Slice 4. PermissionsTextFilter.test.tsx covers the field itself (Clear's visibility,
  // name and focus); these cover what Change History does with it.
  describe('filtering by CAMS User Name', () => {
    const DEBOUNCE_MS = 300;
    const SARAHS = SCENARIO.slice(0, 2);

    // The debounce runs on a fake clock, so these tests type with fireEvent: userEvent waits on a
    // real-time setTimeout that a Vitest fake clock never fires.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    // jsdom (31.3+) schedules animation frames with setTimeout. Dropping a pending fake one would
    // stop requestAnimationFrame from firing for the rest of the file, so run it first.
    afterEach(async () => {
      await act(() => vi.runOnlyPendingTimersAsync());
      vi.useRealTimers();
    });

    const settle = (ms = DEBOUNCE_MS) => act(() => vi.advanceTimersByTimeAsync(ms));

    /** Types one character at a time, as a user would, appending to what is there. */
    function typeInto(input: HTMLInputElement, text: string) {
      for (const character of text) {
        fireEvent.change(input, { target: { value: input.value + character } });
      }
    }

    async function showFilterable(totalCount = SCENARIO.length) {
      const spy = vi
        .spyOn(Api2, 'getPermissionChanges')
        .mockResolvedValue(changesResponse(SCENARIO, totalCount));
      render(<ChangeHistory />);
      await settle(0);
      expect(table()).toBeInTheDocument();
      return spy;
    }

    test('should show a CAMS User Name field that searches by name', async () => {
      await showFilterable();

      expect(screen.getByLabelText('CAMS User Name')).toBe(nameFilter());
      expect(nameFilter()).toHaveAttribute('placeholder', 'Search by name');
    });

    test('should load page 1 for the name 300 ms after typing stops, and announce the filtered count', async () => {
      const spy = await showFilterable(45);
      spy.mockResolvedValue(changesResponse(SARAHS));
      // fireEvent.change doesn't focus the field as typing would.
      nameFilter().focus();

      typeInto(nameFilter(), 'Sarah');
      await settle(DEBOUNCE_MS - 1);
      expect(spy).toHaveBeenCalledTimes(1);
      await settle(1);

      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'Sarah' });
      expect(rowTexts()).toHaveLength(2);
      expect(status()).toHaveTextContent(/^2 permission changes$/);
      // Focus stays in the field, so the user can keep typing.
      expect(nameFilter()).toHaveFocus();
    });

    test.each(['S', ' a '])(
      'should ignore a name under 2 characters after trimming: "%s"',
      async (typed) => {
        const spy = await showFilterable();

        typeInto(nameFilter(), typed);
        await settle();

        expect(spy).toHaveBeenCalledTimes(1);
      },
    );

    test('should send the trimmed name', async () => {
      const spy = await showFilterable();

      typeInto(nameFilter(), '  sa ');
      await settle();

      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'sa' });
    });

    test('should never let an older name search replace a newer one', async () => {
      const spy = await showFilterable();
      const older = pending<ReturnType<typeof changesResponse>>();
      const newer = pending<ReturnType<typeof changesResponse>>();
      spy.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

      typeInto(nameFilter(), 'sa');
      await settle();
      typeInto(nameFilter(), 'rah');
      await settle();
      expect(spy.mock.calls.slice(1).map(([predicate]) => predicate.name)).toEqual(['sa', 'sarah']);
      await act(async () => newer.resolve(changesResponse(SARAHS.slice(0, 1))));
      await act(async () => older.resolve(changesResponse(SARAHS)));

      expect(rowTexts()).toHaveLength(1);
      expect(spinner()).not.toBeInTheDocument();
    });

    test('should reload every change when the name is cleared', async () => {
      const spy = await showFilterable();
      typeInto(nameFilter(), 'sarah');
      await settle();
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'sarah' });

      fireEvent.click(document.querySelector('#change-history-name-filter-clear')!);
      await settle();

      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0 });
    });

    test('should say no CAMS users match when the name matches no changes', async () => {
      const spy = await showFilterable();
      spy.mockResolvedValue(changesResponse([]));

      typeInto(nameFilter(), 'zz');
      await settle();

      expect(emptyState()).toHaveTextContent('No CAMS users match your search criteria.');
      expect(table()).not.toBeInTheDocument();
    });

    // The pages shown belong to the old results; a click there would page the new results.
    test('should show only the spinner until a name change’s results arrive', async () => {
      const spy = await showFilterable(45);
      const filtered = pending<ReturnType<typeof changesResponse>>();
      spy.mockReturnValueOnce(filtered.promise);
      const pagination = () => screen.queryByRole('navigation', { name: 'Pagination' });
      expect(pagination()).toBeInTheDocument();

      typeInto(nameFilter(), 'sarah');
      await settle();

      expect(spinner()).toBeInTheDocument();
      expect(table()).not.toBeInTheDocument();
      expect(pagination()).not.toBeInTheDocument();
      await act(async () => filtered.resolve(changesResponse(SCENARIO, 45)));
      expect(table()).toBeInTheDocument();
      expect(pagination()).toBeInTheDocument();
    });

    test('should return to page 1 on a name change and keep the name while paging', async () => {
      const spy = await showFilterable(45);
      fireEvent.click(nextPage());
      await settle(0);
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 });

      typeInto(nameFilter(), 'sarah');
      await settle();
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'sarah' });

      fireEvent.click(nextPage());
      await settle(0);
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20, name: 'sarah' });
    });

    test('should move focus to the results when a name search fails', async () => {
      const spy = await showFilterable();
      spy.mockRejectedValueOnce(new Error('500'));
      nameFilter().focus();
      typeInto(nameFilter(), 'sarah');
      await settle();
      expect(loadError()).toBeInTheDocument();
      // The table unmounts; the error sits inside the results.
      expect(results()).toHaveFocus();
    });
  });

  // CAMS-941 Slice 5. Selections load at once (no debounce), so these tests use real timers.
  describe('filtering by Region and Offices', () => {
    const FILTER_ID = 'change-history-region-office-filter';
    const REGION_2 = { regionId: '2', officeCode: 'all' };
    const MANHATTAN_SCOPE = { regionId: '2', officeCode: MANHATTAN.officeCode };
    // Option values (toScopeOptions): "region-<id>" for a whole region, the office code for an office.
    const REGION_2_OPTION = 'region-2';
    const MANHATTAN_OPTION = MANHATTAN.officeCode;

    const scopeInput = () =>
      document.querySelector<HTMLInputElement>(`#${FILTER_ID}-combo-box-input`)!;
    const pillButtons = () => [
      ...document.querySelectorAll<HTMLButtonElement>('[id^="pill-change-history-scope-pills-"]'),
    ];
    const pills = () => pillButtons().map((pill) => pill.textContent);
    const clearLink = () => document.querySelector<HTMLButtonElement>(`#${FILTER_ID}-clear`)!;
    const pillRow = () => document.querySelector('#change-history-scope-pills');
    const pagination = () => screen.queryByRole('navigation', { name: 'Pagination' });
    // Opening the list queues a focusInput on the next animation frame; let it land before a test
    // checks where focus goes, or it can put focus on the input on its own.
    const pick = async (...values: string[]) => {
      await pickComboOptions(FILTER_ID, ...values);
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    };

    async function showScopeFilterable(totalCount = SCENARIO.length) {
      vi.spyOn(Api2, 'getOffices').mockResolvedValue({ data: [SEATTLE, MANHATTAN, BUFFALO] });
      return showChanges(SCENARIO, totalCount);
    }

    test('should show the Region and Offices filter in the filter row', async () => {
      await showScopeFilterable();

      const filters = document.querySelector('.change-history__filters')!;
      expect(filters).toContainElement(scopeInput());
      expect(filters).toContainElement(nameFilter());
    });

    test('should load page 1 for a selection and show it as a pill below the filters', async () => {
      const spy = await showScopeFilterable(45);
      // No selections, no (empty) pill list.
      expect(pillRow()).not.toBeInTheDocument();
      fireEvent.click(nextPage());
      await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 }));

      await pick(REGION_2_OPTION);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, scopes: [REGION_2] }),
      );
      expect(pills()).toEqual(['Region 2 - All Offices']);
      expect(pillButtons()[0]).toHaveAccessibleName(
        'Region and Offices - Region 2 - All Offices selected. Click to deselect.',
      );
      // One pill row, after every filter.
      const filters = document.querySelector('.change-history__filters')!;
      expect(filters.compareDocumentPosition(pillRow()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    // CAMS-943 Slice 4: "Filtering by No Region keeps only changes to No Region permissions". The
    // server does the matching (exact scope, as for every other selection).
    test('should load the changes to No Region permissions when No Region is selected', async () => {
      const spy = await showScopeFilterable();

      await pick(NO_REGION);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          scopes: [{ regionId: NO_REGION, officeCode: NO_REGION }],
        }),
      );
      expect(pills()).toEqual(['No Region']);
    });

    test('should send every selection, and keep them while paging', async () => {
      const spy = await showScopeFilterable(45);

      await pick(REGION_2_OPTION, MANHATTAN_OPTION);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          scopes: [REGION_2, MANHATTAN_SCOPE],
        }),
      );
      expect(pills()).toEqual(['Region 2 - All Offices', 'Region 2 - Manhattan']);

      fireEvent.click(nextPage());
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 20,
          scopes: [REGION_2, MANHATTAN_SCOPE],
        }),
      );
    });

    test('should remove a selection when its pill is removed, leaving focus on the next pill', async () => {
      const spy = await showScopeFilterable();
      await pick(REGION_2_OPTION, MANHATTAN_OPTION);
      const filterFocused = vi.fn();
      scopeInput().addEventListener('focus', filterFocused);

      await userEvent.click(pillButtons()[0]);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, scopes: [MANHATTAN_SCOPE] }),
      );
      expect(pills()).toEqual(['Region 2 - Manhattan']);
      // Pills remain, so PillBox keeps focus in the pill row. The filter focuses its input on the
      // next animation frame, so wait one before checking it never took focus.
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      expect(pillButtons()[0]).toHaveFocus();
      expect(filterFocused).not.toHaveBeenCalled();
    });

    test('should show every change again, and focus the filter, when the last pill is removed', async () => {
      const spy = await showScopeFilterable();
      await pick(REGION_2_OPTION);
      await waitFor(() => expect(pills()).toHaveLength(1));

      await userEvent.click(pillButtons()[0]);

      await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0 }));
      expect(pillRow()).not.toBeInTheDocument();
      // The pill is gone; focus returns to the filter it came from rather than the page.
      await waitFor(() => expect(scopeInput()).toHaveFocus());
    });

    // The Gherkin's "or chooses Clear". RegionOfficeFilter's own tests cover the link; this shows
    // Change History reloads every change.
    test('should show every change again when Clear is chosen', async () => {
      const spy = await showScopeFilterable();
      await pick(REGION_2_OPTION, MANHATTAN_OPTION);

      await userEvent.click(clearLink());

      await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0 }));
      expect(pillRow()).not.toBeInTheDocument();
    });

    // A selection applies at once with the name already applied; a name still waiting for typing
    // to stop joins the selections when it applies.
    test('should add a name still being typed to a selection once typing stops', async () => {
      const spy = await showScopeFilterable();

      fireEvent.change(nameFilter(), { target: { value: 'Sarah' } });
      await pick(MANHATTAN_OPTION);

      expect(spy).toHaveBeenCalledWith({ limit: 20, offset: 0, scopes: [MANHATTAN_SCOPE] });
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          name: 'Sarah',
          scopes: [MANHATTAN_SCOPE],
        }),
      );
    });

    test('should combine a name typed before the selections with them', async () => {
      const spy = await showScopeFilterable();

      fireEvent.change(nameFilter(), { target: { value: 'Sarah' } });
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'Sarah' }),
      );
      await pick(MANHATTAN_OPTION);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          name: 'Sarah',
          scopes: [MANHATTAN_SCOPE],
        }),
      );
    });

    test('should keep the selections when a name is typed after them', async () => {
      const spy = await showScopeFilterable();
      await pick(MANHATTAN_OPTION);
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, scopes: [MANHATTAN_SCOPE] }),
      );

      fireEvent.change(nameFilter(), { target: { value: 'Sarah' } });

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          name: 'Sarah',
          scopes: [MANHATTAN_SCOPE],
        }),
      );
    });

    test('should say no CAMS users match when the selections match no changes', async () => {
      const spy = await showScopeFilterable();
      spy.mockResolvedValue(changesResponse([]));

      await pick(MANHATTAN_OPTION);

      await waitFor(() =>
        expect(emptyState()).toHaveTextContent('No CAMS users match your search criteria.'),
      );
      expect(table()).not.toBeInTheDocument();
    });

    test('should show only the spinner until a selection’s results arrive', async () => {
      const spy = await showScopeFilterable(45);
      const filtered = pending<ReturnType<typeof changesResponse>>();
      spy.mockReturnValueOnce(filtered.promise);
      expect(pagination()).toBeInTheDocument();

      await pick(MANHATTAN_OPTION);

      // Only the spinner while the selection's results load: no old rows, no old pagination.
      expect(spinner()).toBeInTheDocument();
      expect(table()).not.toBeInTheDocument();
      expect(pagination()).not.toBeInTheDocument();
      await act(async () => filtered.resolve(changesResponse(SCENARIO, 45)));
      expect(table()).toBeInTheDocument();
      expect(pagination()).toBeInTheDocument();
    });

    // With no Try Again, changing a filter is how the user loads the changes again.
    test('should load again, keeping the earlier selections, when the selection changes after a failed load', async () => {
      const spy = await showScopeFilterable();
      spy.mockRejectedValueOnce(new Error('500'));
      await pick(MANHATTAN_OPTION);
      await waitFor(() => expect(loadError()).toBeInTheDocument());

      await pick(REGION_2_OPTION);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          scopes: [MANHATTAN_SCOPE, REGION_2],
        }),
      );
      expect(table()).toBeInTheDocument();
      expect(loadError()).not.toBeInTheDocument();
    });

    test('should disable the filter when office names fail to load', async () => {
      vi.spyOn(Api2, 'getOffices').mockRejectedValue(new Error('500'));
      await showChanges(SCENARIO);

      // ComboBox copies its disabled prop into state in an effect, a render after the table appears.
      await waitFor(() => expect(scopeInput()).toBeDisabled());
    });
  });
});

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import TrusteeSearchModal, { TrusteeSearchModalImperative } from './TrusteeSearchModal';
import Api2 from '@/lib/models/api2';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import { COURT_DIVISIONS } from '@common/cams/test-utilities/courts.mock';
import MockData from '@common/cams/test-utilities/mock-data';
import TestingUtilities from '@/lib/testing/testing-utilities';
import * as UseDebounceModule from '@/lib/hooks/UseDebounce';

const modalId = 'test-search';
const comboBoxId = `trustee-search-combobox-${modalId}`;
const districtComboBoxId = `trustee-district-combobox-${modalId}`;

const sampleResults: TrusteeSearchResult[] = [
  {
    trusteeId: 'trustee-001',
    name: 'John Smith',
    address: {
      address1: '123 Main St',
      city: 'New York',
      state: 'NY',
      zipCode: '10001',
      countryCode: 'US',
    },
    phone: { number: '(212) 555-0100' },
    email: 'john.smith@example.com',
    appointments: [],
    matchType: 'exact',
  },
  {
    trusteeId: 'trustee-002',
    name: 'Jane Smithson',
    address: {
      address1: '456 Oak Ave',
      city: 'Boston',
      state: 'MA',
      zipCode: '02101',
      countryCode: 'US',
    },
    email: 'jane.smithson@example.com',
    appointments: [],
    matchType: 'phonetic',
  },
];

describe('TrusteeSearchModal', () => {
  const modalRef = React.createRef<TrusteeSearchModalImperative>();
  const userEvent = TestingUtilities.setupUserEvent();

  function renderWithProps(
    onConfirm = vi.fn(),
    onCancel = vi.fn(),
    extraProps: Partial<React.ComponentProps<typeof TrusteeSearchModal>> = {},
  ) {
    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          onConfirm={onConfirm}
          onCancel={onCancel}
          {...extraProps}
        />
      </BrowserRouter>,
    );
    return { onConfirm, onCancel };
  }

  async function expandComboBoxAndType(text: string) {
    const expandButton = document.querySelector(`#${comboBoxId}-expand`);
    expect(expandButton).toBeInTheDocument();
    await userEvent.click(expandButton!);

    const inputField = document.querySelector(`#${comboBoxId}-combo-box-input`) as HTMLInputElement;
    expect(inputField).toBeInTheDocument();
    await userEvent.type(inputField, text);
    return inputField;
  }

  function optionLabels() {
    return Array.from(document.querySelectorAll(`#${comboBoxId}-item-list li`)).map(
      (li) => li.textContent,
    );
  }

  function deferredSearch() {
    let resolve: (value: { data: TrusteeSearchResult[] }) => void = () => {};
    const promise = new Promise<{ data: TrusteeSearchResult[] }>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  async function switchDistrict(courtName: string) {
    await userEvent.click(document.querySelector(`#${districtComboBoxId}-expand`)!);
    const districtInput = document.querySelector(
      `#${districtComboBoxId}-combo-box-input`,
    ) as HTMLInputElement;
    // The originating court is pre-selected as the input's value; clear it before typing.
    await userEvent.clear(districtInput);
    await userEvent.type(districtInput, courtName);
    await waitFor(() => {
      expect(screen.getByTestId(`${districtComboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${districtComboBoxId}-option-item-0`));
  }

  beforeEach(() => {
    // Restore/unstub here (start of beforeEach), not in afterEach — a failing test skips
    // afterEach, which would leak un-restored spies/stubs into the next test's setup.
    vi.restoreAllMocks();
    vi.unstubAllGlobals();

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.spyOn(Api2, 'getCourts').mockResolvedValue({ data: COURT_DIVISIONS });
    vi.spyOn(UseDebounceModule, 'default').mockReturnValue(((cb: () => void) =>
      cb()) as unknown as ReturnType<typeof UseDebounceModule.default>);
  });

  test('modal is not visible before show() is called', () => {
    renderWithProps();
    const wrapper = document.querySelector(`#trustee-search-modal-${modalId}-wrapper`);
    expect(wrapper).toHaveClass('is-hidden');
  });

  test('shows heading after show() is called', async () => {
    renderWithProps();
    act(() => modalRef.current?.show());

    await waitFor(() => {
      expect(document.querySelector('.usa-modal__heading')).toHaveTextContent('Search for Trustee');
    });
  });

  test('calls searchTrustees API when user types a name with 2+ characters', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('sm');

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', undefined);
    });
  });

  test('passes courtId to searchTrustees API when provided', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          courtId="0208"
          onConfirm={vi.fn()}
        />
      </BrowserRouter>,
    );
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('sm');

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
    });
  });

  test('discards a search response that resolves after the modal is shown again', async () => {
    const pending = deferredSearch();
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockReturnValue(pending.promise);

    renderWithProps();
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');
    expect(searchSpy).toHaveBeenCalledWith('sm', undefined);

    act(() => modalRef.current?.show());
    await act(async () => {
      pending.resolve({ data: sampleResults });
    });

    expect(optionLabels()).toEqual([]);
  });

  test('discards a search response that resolves after the court is switched', async () => {
    const pending = deferredSearch();
    // The original district's search stays in flight; the rerun against the new district finds
    // nothing, so any results shown could only have come from the stale response.
    const searchSpy = vi
      .spyOn(Api2, 'searchTrustees')
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ data: [] });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');
    expect(searchSpy).toHaveBeenCalledWith('sm', '0208');

    await switchDistrict('Alaska');
    await waitFor(() => expect(searchSpy).toHaveBeenCalledTimes(2));
    await act(async () => {
      pending.resolve({ data: sampleResults });
    });

    expect(optionLabels()).toEqual([]);
  });

  test('reruns the typed query against the new district when the district is switched', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');
    await waitFor(() => {
      expect(searchSpy).toHaveBeenLastCalledWith('sm', '0208');
    });

    await switchDistrict('Alaska');

    const alaskaCourtId = COURT_DIVISIONS.find(
      (c) => c.courtName === 'District of Alaska',
    )?.courtId;
    await waitFor(() => {
      expect(searchSpy).toHaveBeenLastCalledWith('sm', alaskaCourtId);
    });
    // Exactly (name, courtId): no stray division or chapter argument.
    expect(searchSpy.mock.lastCall).toHaveLength(2);
  });

  test('forgets the typed query when the modal is shown again', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
    });
    const callsBeforeReopen = searchSpy.mock.calls.length;

    act(() => modalRef.current?.show());
    await switchDistrict('Alaska');
    // Guard against a vacuous pass: the switch itself must have happened.
    expect(
      (document.querySelector(`#${districtComboBoxId}-combo-box-input`) as HTMLInputElement).value,
    ).toBe('District of Alaska');

    expect(searchSpy).toHaveBeenCalledTimes(callsBeforeReopen);
  });

  test('clears the typed trustee name when the modal is cancelled and shown again', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    const { onCancel } = renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    const nameInput = await expandComboBoxAndType('sm');
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
    });

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    act(() => modalRef.current?.show());

    expect(nameInput.value).toBe('');
  });

  test('does not search when the district is switched with fewer than 2 characters typed', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('a');
    await switchDistrict('Alaska');

    expect(searchSpy).not.toHaveBeenCalled();
  });

  test('reruns the typed query without a court filter when the district is cleared', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');
    await waitFor(() => {
      expect(searchSpy).toHaveBeenLastCalledWith('sm', '0208');
    });

    fireEvent.click(document.querySelector(`#${districtComboBoxId}-clear-all`)!);

    await waitFor(() => {
      expect(searchSpy).toHaveBeenLastCalledWith('sm', undefined);
    });
  });

  test('does not rerun the query after a trustee is selected and the district is switched', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));
    const callsBeforeSwitch = searchSpy.mock.calls.length;

    await switchDistrict('Alaska');

    expect(searchSpy).toHaveBeenCalledTimes(callsBeforeSwitch);
  });

  test("clears the previous district's results immediately on switch", async () => {
    // The rerun against the new district never resolves, so any results left on screen after the
    // switch would be the previous district's stale results.
    const searchSpy = vi
      .spyOn(Api2, 'searchTrustees')
      .mockResolvedValueOnce({ data: sampleResults })
      .mockReturnValueOnce(new Promise(() => {}));

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');
    await waitFor(() => {
      expect(optionLabels()).toEqual(['John Smith', 'Jane Smithson']);
    });

    await switchDistrict('Alaska');

    expect(searchSpy).toHaveBeenCalledTimes(2);
    expect(optionLabels()).toEqual([]);
  });

  test('collapses a query and a district switch made inside the debounce window into one search', async () => {
    // Restore the real debounce (the suite-wide beforeEach stubs it to run immediately). Events
    // are fired synchronously because userEvent's own timers would stall under fake timers.
    vi.mocked(UseDebounceModule.default).mockRestore();
    vi.useFakeTimers();
    try {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.show());
      // Flush the getCourts promise so the district list is populated before typing.
      await act(() => Promise.resolve());

      fireEvent.click(document.querySelector(`#${comboBoxId}-expand`)!);
      fireEvent.change(document.querySelector(`#${comboBoxId}-combo-box-input`)!, {
        target: { value: 'sm' },
      });
      act(() => {
        vi.advanceTimersByTime(100);
      });

      fireEvent.click(document.querySelector(`#${districtComboBoxId}-expand`)!);
      fireEvent.change(document.querySelector(`#${districtComboBoxId}-combo-box-input`)!, {
        target: { value: 'Alaska' },
      });
      fireEvent.click(
        document.querySelector(`[data-testid="${districtComboBoxId}-option-item-0"]`)!,
      );

      act(() => {
        vi.advanceTimersByTime(300);
      });

      const alaskaCourtId = COURT_DIVISIONS.find(
        (c) => c.courtName === 'District of Alaska',
      )?.courtId;
      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(searchSpy).toHaveBeenCalledWith('sm', alaskaCourtId);
    } finally {
      vi.useRealTimers();
    }
  });

  test('clears the selected trustee when the district is switched', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    const submitButton = screen.getByTestId(`button-trustee-search-modal-${modalId}-submit-button`);
    await waitFor(() => expect(submitButton).toBeEnabled());

    await switchDistrict('Alaska');

    expect(submitButton).toBeDisabled();
    expect(document.querySelector('.trustee-details')?.textContent).toContain('Select a trustee');
  });

  test('keeps the typed query visible when the name dropdown closes so a district switch reruns it', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    const nameInput = await expandComboBoxAndType('sm');
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
    });

    await userEvent.keyboard('{Escape}');
    // The query stays on screen, so rerunning it on a district switch searches only what the user sees.
    expect(nameInput.value).toBe('sm');

    await switchDistrict('Alaska');

    const alaskaCourtId = COURT_DIVISIONS.find(
      (c) => c.courtName === 'District of Alaska',
    )?.courtId;
    await waitFor(() => {
      expect(searchSpy).toHaveBeenLastCalledWith('sm', alaskaCourtId);
    });
  });

  test('waits for the courts list before searching a query typed before it loads', async () => {
    let resolveCourts: (value: { data: typeof COURT_DIVISIONS }) => void = () => {};
    vi.spyOn(Api2, 'getCourts').mockReturnValue(
      new Promise((resolve) => {
        resolveCourts = resolve;
      }),
    );
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');
    expect(searchSpy).not.toHaveBeenCalled();

    await act(async () => {
      resolveCourts({ data: COURT_DIVISIONS });
    });

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
    });
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(
      (document.querySelector(`#${districtComboBoxId}-combo-box-input`) as HTMLInputElement).value,
    ).toBe('Southern District of New York');
  });

  test('searches with the normalized courtId when a division code is typed before courts load', async () => {
    let resolveCourts: (value: { data: typeof COURT_DIVISIONS }) => void = () => {};
    vi.spyOn(Api2, 'getCourts').mockReturnValue(
      new Promise((resolve) => {
        resolveCourts = resolve;
      }),
    );
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    // courtDivisionCode '061' (Albany) maps to courtId '0206'
    renderWithProps(vi.fn(), vi.fn(), { courtId: '061' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');

    await act(async () => {
      resolveCourts({ data: COURT_DIVISIONS });
    });

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', '0206');
    });
    expect(searchSpy).toHaveBeenCalledTimes(1);
  });

  test('searches without a court filter and still shows results when the courts list fails to load', async () => {
    vi.spyOn(Api2, 'getCourts').mockRejectedValue(new Error('courts unavailable'));
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
    act(() => modalRef.current?.show());
    await expandComboBoxAndType('sm');

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', undefined);
    });
    await waitFor(() => {
      expect(optionLabels()).toEqual(['John Smith', 'Jane Smithson']);
    });
    expect(searchSpy).toHaveBeenCalledTimes(1);
  });

  test('normalizes courtDivisionCode to courtId when searching', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    // courtDivisionCode '061' (Albany) maps to courtId '0206' in COURT_DIVISIONS
    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          courtId="061"
          onConfirm={vi.fn()}
        />
      </BrowserRouter>,
    );
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('sm');

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', '0206');
    });
  });

  test('renders Trustee District dropdown', async () => {
    renderWithProps();
    act(() => modalRef.current?.show());

    await waitFor(() => {
      const expandButton = document.querySelector(`#${districtComboBoxId}-expand`);
      expect(expandButton).toBeInTheDocument();
    });
  });

  test('pre-selects district matching the courtId prop', async () => {
    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          courtId="0208"
          onConfirm={vi.fn()}
        />
      </BrowserRouter>,
    );
    act(() => modalRef.current?.show());

    // The selection is reflected in the input value
    await waitFor(() => {
      const input = document.querySelector(
        `#${districtComboBoxId}-combo-box-input`,
      ) as HTMLInputElement;
      expect(input?.value).toBe('Southern District of New York');
    });
  });

  test('uses updated courtId from district dropdown for search', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [] });

    renderWithProps();
    act(() => modalRef.current?.show());

    // Change district selection by clicking a court option
    const districtExpandButton = document.querySelector(`#${districtComboBoxId}-expand`);
    await userEvent.click(districtExpandButton!);
    const districtInput = document.querySelector(
      `#${districtComboBoxId}-combo-box-input`,
    ) as HTMLInputElement;
    await userEvent.type(districtInput, 'Alaska');
    await waitFor(() => {
      const firstOption = screen.getByTestId(`${districtComboBoxId}-option-item-0`);
      expect(firstOption).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${districtComboBoxId}-option-item-0`));

    // Now search by name
    await expandComboBoxAndType('sm');

    await waitFor(() => {
      const courtId = COURT_DIVISIONS.find((c) => c.courtName === 'District of Alaska')?.courtId;
      expect(searchSpy).toHaveBeenCalledWith('sm', courtId);
    });
  });

  test('still renders and searches by name when Api2.getCourts fails to load', async () => {
    vi.spyOn(Api2, 'getCourts').mockRejectedValue(new Error('Network error'));
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps();
    act(() => modalRef.current?.show());

    // District list has no options since the courts list failed to load, but the modal
    // still renders and doesn't crash.
    await waitFor(() => {
      const districtItems = document.querySelectorAll(`#${districtComboBoxId}-item-list li`);
      expect(districtItems.length).toBe(0);
    });

    // Name search still works despite the courts list failing.
    await expandComboBoxAndType('sm');

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', undefined);
    });
  });

  test('does not pre-select a district and searches without a court filter when courtId matches no known court', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [] });

    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          courtId="no-such-court"
          onConfirm={vi.fn()}
        />
      </BrowserRouter>,
    );
    act(() => modalRef.current?.show());

    await waitFor(() => {
      const input = document.querySelector(
        `#${districtComboBoxId}-combo-box-input`,
      ) as HTMLInputElement;
      expect(input?.value).toBe('');
    });

    await expandComboBoxAndType('sm');

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', undefined);
    });
  });

  test('does not call searchTrustees when input is less than 2 characters', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('a');

    expect(searchSpy).not.toHaveBeenCalled();
  });

  test('lists each result by name only and shows trustee details when one is selected', async () => {
    // matchType is present on TrusteeSearchResult but is never read by this component, so the
    // dropdown must show plain names regardless of it.
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');

    await waitFor(() => {
      const firstItem = screen.getByTestId(`${comboBoxId}-option-item-0`);
      expect(firstItem).toBeVisible();
    });
    expect(optionLabels()).toEqual(['John Smith', 'Jane Smithson']);

    const firstItem = screen.getByTestId(`${comboBoxId}-option-item-0`);
    await userEvent.click(firstItem);

    await waitFor(() => {
      expect(screen.getByText('123 Main St')).toBeInTheDocument();
      expect(screen.getByText('(212) 555-0100')).toBeInTheDocument();
      expect(screen.getByText('john.smith@example.com')).toBeInTheDocument();
    });
  });

  test('shows the comparison question, linked to the comparison region, once a trustee is selected', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const question = screen.getByText(
        'Is this the same trustee as the information sent to CAMS?',
      );
      expect(question).toBeInTheDocument();
      expect(document.querySelector('.trustee-comparison')).toHaveAttribute(
        'aria-describedby',
        question.id,
      );
    });
  });

  test('shows all address lines, including address2 and address3, when present', async () => {
    const resultWithFullAddress: TrusteeSearchResult = {
      trusteeId: 'trustee-full-address',
      name: 'Full Address Trustee',
      address: {
        address1: '123 Main St',
        address2: 'Suite 200',
        address3: 'Building C',
        city: 'New York',
        state: 'NY',
        zipCode: '10001',
        countryCode: 'US',
      },
      appointments: [],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithFullAddress] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('full');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      expect(screen.getByText('123 Main St')).toBeInTheDocument();
      expect(screen.getByText('Suite 200')).toBeInTheDocument();
      expect(screen.getByText('Building C')).toBeInTheDocument();
    });
  });

  test('shows a line per appointment when a trustee has multiple appointments', async () => {
    const resultWithMultipleAppointments: TrusteeSearchResult = {
      trusteeId: 'trustee-multi-appt',
      name: 'Multi Appt Trustee',
      appointments: [
        MockData.getTrusteeAppointment({
          courtId: '0208',
          courtName: undefined,
          courtDivisionName: 'Manhattan',
          chapter: '7',
          status: 'active',
        }),
        MockData.getTrusteeAppointment({
          courtId: '0208',
          courtName: undefined,
          courtDivisionName: 'Manhattan',
          chapter: '13',
          status: 'terminated',
        }),
      ],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithMultipleAppointments] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('multi');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const details = document.querySelector('.trustee-details');
      expect(details?.textContent).toContain('Chap 7');
      expect(details?.textContent).toContain('Chap 13');
    });
  });

  test('hands the selected trustee to onConfirm when Match Trustee is clicked', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    const { onConfirm } = renderWithProps();

    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');

    await waitFor(() => {
      const firstItem = screen.getByTestId(`${comboBoxId}-option-item-0`);
      expect(firstItem).toBeVisible();
    });

    const firstItem = screen.getByTestId(`${comboBoxId}-option-item-0`);
    await userEvent.click(firstItem);

    const submitButton = screen.getByTestId(`button-trustee-search-modal-${modalId}-submit-button`);
    expect(submitButton).toHaveTextContent('Match Trustee');
    await waitFor(() => expect(submitButton).toBeEnabled());
    await userEvent.click(submitButton);

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(sampleResults[0]);
    });
  });

  test('lets a trustee with no appointment for the task be selected', async () => {
    const resultWithAppointment: TrusteeSearchResult = {
      ...sampleResults[0],
      appointments: [
        MockData.getTrusteeAppointment({ courtId: '081', divisionCode: '081', chapter: '12' }),
      ],
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithAppointment] });
    const { onConfirm } = renderWithProps();

    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    const submitButton = screen.getByTestId(`button-trustee-search-modal-${modalId}-submit-button`);
    await waitFor(() => expect(submitButton).toBeEnabled());
    expect(screen.queryByText(/Does not have an appointment/)).not.toBeInTheDocument();
    await userEvent.click(submitButton);

    expect(onConfirm).toHaveBeenCalledWith(resultWithAppointment);
  });

  test('calls onCancel when Cancel is clicked', async () => {
    const { onCancel } = renderWithProps();

    act(() => modalRef.current?.show());

    const cancelButton = screen.getByTestId(`button-trustee-search-modal-${modalId}-cancel-button`);
    await waitFor(() => expect(cancelButton).toBeEnabled());
    await userEvent.click(cancelButton);

    await waitFor(() => {
      expect(onCancel).toHaveBeenCalled();
    });
  });

  test('hides the modal when Cancel is clicked with no onCancel provided', async () => {
    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          onConfirm={vi.fn()}
        />
      </BrowserRouter>,
    );
    act(() => modalRef.current?.show());

    const cancelButton = screen.getByTestId(`button-trustee-search-modal-${modalId}-cancel-button`);
    await waitFor(() => expect(cancelButton).toBeEnabled());
    await userEvent.click(cancelButton);

    await waitFor(() => {
      expect(document.getElementById(`trustee-search-modal-${modalId}-wrapper`)).toHaveClass(
        'is-hidden',
      );
    });
  });

  test('clears search results when API call fails', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockRejectedValue(new Error('Network error'));

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');

    await waitFor(() => {
      const listItems = document.querySelectorAll(`#${comboBoxId}-item-list li`);
      expect(listItems.length).toBe(0);
    });
  });

  test('hides modal when hide() is called imperatively', async () => {
    renderWithProps();
    act(() => modalRef.current?.show());

    const wrapper = document.querySelector(`#trustee-search-modal-${modalId}-wrapper`);
    expect(wrapper).toHaveClass('is-visible');

    act(() => modalRef.current?.hide());

    await waitFor(() => {
      expect(wrapper).toHaveClass('is-hidden');
    });
  });

  test('searches without a court filter after the district selection is cleared', async () => {
    const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [] });

    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          courtId="0208"
          onConfirm={vi.fn()}
        />
      </BrowserRouter>,
    );
    act(() => modalRef.current?.show());

    // Clear the pre-selected district by clicking clear-all
    await waitFor(() => {
      expect(document.querySelector(`#${districtComboBoxId}-clear-all`)).toBeInTheDocument();
    });
    fireEvent.click(document.querySelector(`#${districtComboBoxId}-clear-all`)!);

    // Search without a district — courtId passed to API should be undefined
    await expandComboBoxAndType('sm');

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('sm', undefined);
    });
  });

  test('shows appointment court name from courts list when available', async () => {
    const resultWithAppointment: TrusteeSearchResult = {
      trusteeId: 'trustee-appt',
      name: 'Appt Trustee',
      appointments: [
        {
          ...MockData.getTrusteeAppointment({
            courtDivisionName: 'Manhattan',
            chapter: '7',
          }),
          courtId: '0208',
          courtName: undefined,
        },
      ],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithAppointment] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('appt');

    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      // Court name from the COURT_DIVISIONS list (courtId 0208 = Southern District of New York)
      const details = document.querySelector('.trustee-details');
      expect(details?.textContent).toContain('Southern District of New York');
    });
  });

  test('prefers the courts-list courtName over the appointment courtName when both are present', async () => {
    const resultWithAppointment: TrusteeSearchResult = {
      trusteeId: 'trustee-appt',
      name: 'Appt Trustee',
      appointments: [
        {
          ...MockData.getTrusteeAppointment({ courtDivisionName: 'Manhattan', chapter: '7' }),
          courtId: '0208',
          courtName: 'Stale Appointment-Supplied Name',
        },
      ],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithAppointment] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('appt');

    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      // courtId 0208 = Southern District of New York in COURT_DIVISIONS - must win over the
      // (deliberately conflicting) stale appt.courtName.
      const details = document.querySelector('.trustee-details');
      expect(details?.textContent).toContain('Southern District of New York');
      expect(details?.textContent).not.toContain('Stale Appointment-Supplied Name');
    });
  });

  test('falls back to the appointment courtName when the courts list has no match for courtId', async () => {
    const resultWithAppointment: TrusteeSearchResult = {
      trusteeId: 'trustee-appt',
      name: 'Appt Trustee',
      appointments: [
        {
          ...MockData.getTrusteeAppointment({ courtDivisionName: 'Manhattan', chapter: '7' }),
          courtId: 'no-such-court',
          courtName: 'Appointment-Supplied Court Name',
        },
      ],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithAppointment] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('appt');

    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const details = document.querySelector('.trustee-details');
      expect(details?.textContent).toContain('Appointment-Supplied Court Name');
    });
  });

  test('falls back to the appointment courtId when neither the courts list nor courtName has a match', async () => {
    const resultWithAppointment: TrusteeSearchResult = {
      trusteeId: 'trustee-appt',
      name: 'Appt Trustee',
      appointments: [
        {
          ...MockData.getTrusteeAppointment({ courtDivisionName: 'Manhattan', chapter: '7' }),
          courtId: 'no-such-court',
          courtName: undefined,
        },
      ],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithAppointment] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('appt');

    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const details = document.querySelector('.trustee-details');
      expect(details?.textContent).toContain('no-such-court');
    });
  });

  test('omits the division parenthetical when the appointment has no courtDivisionName', async () => {
    const resultWithAppointment: TrusteeSearchResult = {
      trusteeId: 'trustee-appt',
      name: 'Appt Trustee',
      appointments: [
        {
          ...MockData.getTrusteeAppointment({ chapter: '7' }),
          courtId: '0208',
          courtDivisionName: undefined,
        },
      ],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithAppointment] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('appt');

    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const details = document.querySelector('.trustee-details');
      // No "(...)" division suffix anywhere in the appointment line -- just "<court>: Chap ..."
      expect(details?.textContent).toMatch(/Southern District of New York: Chap/);
      expect(details?.textContent).not.toMatch(/Southern District of New York \(/);
    });
  });

  test('clears selected trustee and disables Match Trustee when selection is removed', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');

    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      expect(screen.getByText('123 Main St')).toBeInTheDocument();
    });

    // Deselect by clicking the remove pill / clear-all button on the trustee combobox
    const clearButton = document.querySelector(`#${comboBoxId}-clear-all`);
    expect(clearButton).toBeInTheDocument();
    fireEvent.click(clearButton!);

    await waitFor(() => {
      const submitButton = screen.getByTestId(
        `button-trustee-search-modal-${modalId}-submit-button`,
      );
      expect(submitButton).toBeDisabled();
      expect(screen.queryByText('123 Main St')).not.toBeInTheDocument();
    });
  });

  test('disables Match Trustee when no trustee is selected', async () => {
    renderWithProps();
    act(() => modalRef.current?.show());

    await waitFor(() => {
      const submitButton = screen.getByTestId(
        `button-trustee-search-modal-${modalId}-submit-button`,
      );
      expect(submitButton).toBeDisabled();
    });
  });

  test('clears previously selected trustee when the modal is canceled and reopened', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      expect(screen.getByText('123 Main St')).toBeInTheDocument();
    });

    const cancelButton = screen.getByTestId(`button-trustee-search-modal-${modalId}-cancel-button`);
    await waitFor(() => expect(cancelButton).toBeEnabled());
    await userEvent.click(cancelButton);

    act(() => modalRef.current?.show());

    await waitFor(() => {
      const input = document.querySelector(`#${comboBoxId}-combo-box-input`) as HTMLInputElement;
      expect(input?.value).toBe('');
      expect(screen.queryByText('123 Main St')).not.toBeInTheDocument();
      const submitButton = screen.getByTestId(
        `button-trustee-search-modal-${modalId}-submit-button`,
      );
      expect(submitButton).toBeDisabled();
    });
  });

  test('renders both column headings, court data, and "Select a trustee" before any selection', async () => {
    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          sourceTrusteeAddressLines={['123 Court St', 'Buffalo, NY 14202']}
          sourceTrusteePhone="716-555-0100"
          sourceTrusteeEmail="court.contact@example.com"
          onConfirm={vi.fn()}
        />
      </BrowserRouter>,
    );
    act(() => modalRef.current?.show());

    await waitFor(() => {
      // There's nothing to compare yet, so the comparison question doesn't show until a trustee
      // is selected (see the dedicated test below).
      expect(
        screen.queryByText('Is this the same trustee as the information sent to CAMS?'),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Information Sent to CAMS')).toBeInTheDocument();
      expect(screen.getByText('Selected CAMS Trustee')).toBeInTheDocument();

      const courtDetails = document.querySelector('.court-trustee-details');
      expect(courtDetails?.textContent).toContain('DOE, JOHN');
      expect(courtDetails?.textContent).toContain('123 Court St');
      expect(courtDetails?.textContent).toContain('Buffalo, NY 14202');
      expect(courtDetails?.textContent).toContain('716-555-0100');
      expect(courtDetails?.textContent).toContain('court.contact@example.com');

      const selectedDetails = document.querySelector('.trustee-details');
      expect(selectedDetails?.textContent).toContain('Select a trustee');
    });
  });

  test('shows a warning icon only on selected-trustee fields that differ from the source record', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    renderWithProps(vi.fn(), vi.fn(), {
      sourceTrusteeName: 'John Smith',
      sourceTrusteeAddressLines: ['999 Nowhere Ln'],
      sourceTrusteePhone: '(212) 555-0100',
      sourceTrusteeEmail: 'different@example.com',
    });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details') as HTMLElement;
      expect(
        within(selectedDetails).queryByTitle('Name differs from the source record'),
      ).not.toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Phone differs from the source record'),
      ).not.toBeInTheDocument();
      expect(
        within(selectedDetails).getByTitle('Address differs from the source record'),
      ).toBeInTheDocument();
      expect(
        within(selectedDetails).getByTitle('Email differs from the source record'),
      ).toBeInTheDocument();
    });
  });

  test('suppresses the email-differs icon for an ACMS-sourced task, even when the emails differ', async () => {
    // ACMS's own professional record has no email column at all - any "court-side" email here is
    // not a real value to compare against, unlike DXTR, where an email difference is meaningful.
    // Mirrors the same source-aware exclusion trustee-comparison.ts already applies to the main
    // comparison table (`source === 'DXTR' ? ROWS : ROWS.filter((row) => row.key !== 'email')`).
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    renderWithProps(vi.fn(), vi.fn(), {
      sourceTrusteeName: 'John Smith',
      sourceTrusteeEmail: 'different@example.com',
      sourceSystem: 'ACMS',
    });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details') as HTMLElement;
      expect(within(selectedDetails).getByText('john.smith@example.com')).toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Email differs from the source record'),
      ).not.toBeInTheDocument();
    });
  });

  test('shows a warning icon on Address when the court record has no address on file but the selected trustee does', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    renderWithProps(vi.fn(), vi.fn(), {
      sourceTrusteeName: 'John Smith',
      sourceTrusteeAddressLines: [],
      sourceTrusteePhone: '(212) 555-0100',
      sourceTrusteeEmail: 'john.smith@example.com',
    });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details') as HTMLElement;
      expect(
        within(selectedDetails).getByTitle('Address differs from the source record'),
      ).toBeInTheDocument();
    });
  });

  test('shows a warning icon on Name and Phone when only those fields differ', async () => {
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    renderWithProps(vi.fn(), vi.fn(), {
      sourceTrusteeName: 'Someone Else',
      sourceTrusteeAddressLines: ['123 Main St', 'New York, NY 10001'],
      sourceTrusteePhone: '555-0000',
      sourceTrusteeEmail: 'john.smith@example.com',
    });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details') as HTMLElement;
      expect(
        within(selectedDetails).getByTitle('Name differs from the source record'),
      ).toBeInTheDocument();
      expect(
        within(selectedDetails).getByTitle('Phone differs from the source record'),
      ).toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Address differs from the source record'),
      ).not.toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Email differs from the source record'),
      ).not.toBeInTheDocument();
    });
  });

  test('shows no warning icon when a field is the same real-world value in a different format', async () => {
    // John Smith (sampleResults[0]): address '123 Main St, New York, NY 10001', phone
    // '(212) 555-0100'. The source values below are the exact same name/address/phone, just in
    // DXTR/ACMS's own formatting conventions (no comma before the state, a dash-separated phone,
    // different case, and - for name - a trailing "(TR)" role marker DXTR appends) - a naive
    // raw-string (or even a bare case-insensitive) comparison would flag all four as "differs"
    // even though nothing about the underlying identity actually differs.
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    renderWithProps(vi.fn(), vi.fn(), {
      sourceTrusteeName: 'JOHN SMITH (TR)',
      sourceTrusteeAddressLines: ['123 Main St.', 'New York NY 10001'],
      sourceTrusteePhone: '212-555-0100',
      sourceTrusteeEmail: 'JOHN.SMITH@EXAMPLE.COM',
    });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details') as HTMLElement;
      expect(within(selectedDetails).getByText('John Smith')).toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Name differs from the source record'),
      ).not.toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Address differs from the source record'),
      ).not.toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Phone differs from the source record'),
      ).not.toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Email differs from the source record'),
      ).not.toBeInTheDocument();
    });
  });

  test('shows no warning icon when the raw source address carries DXTR noise a parsed comparison strips', async () => {
    // John Smith (sampleResults[0]): address '123 Main St, New York, NY 10001'. The raw
    // cityStateZipCountry DXTR/ACMS actually sends can carry an unreliable country suffix and a
    // "-0000" zip+4 placeholder - sourceTrusteeAddressLines (displayed, untouched) keeps that
    // noise, but sourceTrusteeAddressForComparison carries the already-parsed, clean city/state/
    // zip the same way buildTrusteeComparison's source column does, so the comparison doesn't
    // treat that noise as a real difference.
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    renderWithProps(vi.fn(), vi.fn(), {
      sourceTrusteeName: 'John Smith',
      sourceTrusteeAddressLines: ['123 Main St', 'New York NY 10001-0000 United States'],
      sourceTrusteeAddressForComparison: ['123 Main St', 'New York, NY 10001'],
      sourceTrusteePhone: '(212) 555-0100',
      sourceTrusteeEmail: 'john.smith@example.com',
    });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details') as HTMLElement;
      // The noisy raw text is still what's shown - comparison cleanliness never hides it.
      expect(document.querySelector('.court-trustee-details')?.textContent).toContain(
        'New York NY 10001-0000 United States',
      );
      expect(
        within(selectedDetails).queryByTitle('Address differs from the source record'),
      ).not.toBeInTheDocument();
    });
  });

  test('shows no warning icon on a field the selected trustee has no value for', async () => {
    const noContactInfo: TrusteeSearchResult = {
      trusteeId: 'trustee-no-contact',
      name: 'No Contact Trustee',
      appointments: [],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [noContactInfo] });
    renderWithProps(vi.fn(), vi.fn(), {
      sourceTrusteeName: 'No Contact Trustee',
      sourceTrusteeAddressLines: ['123 Main St'],
      sourceTrusteePhone: '(518) 555-0199',
      sourceTrusteeEmail: 'someone@example.com',
    });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('contact');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details') as HTMLElement;
      expect(within(selectedDetails).getByText('Address not provided')).toBeInTheDocument();
      expect(within(selectedDetails).getByText('Phone not provided')).toBeInTheDocument();
      expect(within(selectedDetails).getByText('Email not provided')).toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Address differs from the source record'),
      ).not.toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Phone differs from the source record'),
      ).not.toBeInTheDocument();
      expect(
        within(selectedDetails).queryByTitle('Email differs from the source record'),
      ).not.toBeInTheDocument();
    });
  });

  test('renders "Address/Phone/Email not provided" for the court column when those props are omitted', async () => {
    renderWithProps();
    act(() => modalRef.current?.show());

    await waitFor(() => {
      const details = document.querySelector('.court-trustee-details');
      expect(details?.textContent).toContain('Address not provided');
      expect(details?.textContent).toContain('Phone not provided');
      expect(details?.textContent).toContain('Email not provided');
    });
  });

  test('renders "Address/Phone/Email not provided" for the selected-trustee column when a result is missing those fields', async () => {
    const resultMissingContact: TrusteeSearchResult = {
      trusteeId: 'trustee-003',
      name: 'No Contact Trustee',
      appointments: [],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultMissingContact] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('no');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details');
      expect(selectedDetails?.textContent).toContain('Address not provided');
      expect(selectedDetails?.textContent).toContain('Phone not provided');
      expect(selectedDetails?.textContent).toContain('Email not provided');
    });
  });

  test('renders the selected trustee\'s phone extension as "x1234"', async () => {
    const resultWithExtension: TrusteeSearchResult = {
      trusteeId: 'trustee-ext',
      name: 'Ext Trustee',
      phone: { number: '(212) 555-0100', extension: '1234' },
      appointments: [],
      matchType: 'exact',
    };
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithExtension] });

    renderWithProps();
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('ext');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      expect(screen.getByText('(212) 555-0100 x1234')).toBeInTheDocument();
    });
  });

  test('changing the selected result updates only the selected-trustee column, not the court column', async () => {
    render(
      <BrowserRouter>
        <TrusteeSearchModal
          ref={modalRef}
          id={modalId}
          sourceTrusteeName="DOE, JOHN"
          sourceTrusteeAddressLines={['123 Court St']}
          sourceTrusteePhone="716-555-0100"
          sourceTrusteeEmail="court.contact@example.com"
          onConfirm={vi.fn()}
        />
      </BrowserRouter>,
    );
    vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
    act(() => modalRef.current?.show());

    await expandComboBoxAndType('smith');
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

    await waitFor(() => {
      const selectedDetails = document.querySelector('.trustee-details');
      expect(selectedDetails?.textContent).toContain('123 Main St');

      const courtDetails = document.querySelector('.court-trustee-details');
      expect(courtDetails?.textContent).toContain('DOE, JOHN');
      expect(courtDetails?.textContent).toContain('123 Court St');
      expect(courtDetails?.textContent).toContain('716-555-0100');
      expect(courtDetails?.textContent).toContain('court.contact@example.com');
    });
  });
});

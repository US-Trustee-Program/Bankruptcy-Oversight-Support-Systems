import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import TrusteeMatchModal, { TrusteeMatchModalImperative } from './TrusteeMatchModal';
import {
  ComparisonCandidate,
  ComparisonRow,
  ComparisonRowKey,
  SelectedTrustee,
} from './trustee-comparison';
import Api2 from '@/lib/models/api2';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import {
  AppointmentTaskPreviewGroup,
  EnrichedTrusteeMatchVerification,
} from '@common/cams/trustee-match-verification';
import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { CourtDivisionDetails } from '@common/cams/courts';
import { COURT_DIVISIONS } from '@common/cams/test-utilities/courts.mock';
import MockData from '@common/cams/test-utilities/mock-data';
import TestingUtilities from '@/lib/testing/testing-utilities';
import * as UseDebounceModule from '@/lib/hooks/UseDebounce';

const id = 'test-modal';
const comboBoxId = `trustee-search-combobox-${id}`;
const districtComboBoxId = `trustee-district-combobox-${id}`;
const fullModalId = `trustee-match-modal-${id}`;

const dxtrRows: ComparisonRow[] = [
  { key: 'name', label: 'Name' },
  { key: 'phone', label: 'Phone' },
  { key: 'street', label: 'Street' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'zip', label: 'Zip' },
  { key: 'email', label: 'Email' },
];
const acmsRows = dxtrRows.filter((row) => row.key !== 'email');

const defaultSource: Record<ComparisonRowKey, string | undefined> = {
  name: 'DOE, JOHN',
  phone: undefined,
  street: undefined,
  city: undefined,
  state: undefined,
  zip: undefined,
  email: undefined,
};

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

// The confirm-phase fixture - a trustee already scored (e.g. by the manual-search endpoint, or
// ranked by the pipeline), entered directly via showConfirm().
const confirmSource: Record<ComparisonRowKey, string | undefined> = {
  name: 'Jane A. Smith',
  phone: '555-0000',
  street: '1 Court St',
  city: 'New York',
  state: 'NY',
  zip: '10001',
  email: 'jane@court.example',
};

const selected: SelectedTrustee = {
  trusteeId: 'trustee-1',
  trusteeName: 'Jane Smith',
  cells: {
    name: { value: 'Jane Smith', differs: true },
    phone: { value: '555-1234 x99', differs: true },
    street: { value: '123 Main St, Suite 200', differs: false },
    city: { value: 'New York', differs: false },
    state: { value: 'NY', differs: false },
    zip: { value: undefined, differs: true },
    email: { value: 'jane@example.com', differs: false },
  },
};

function scoredResponse(overrides: Partial<EnrichedTrusteeMatchVerification> = {}): {
  data: EnrichedTrusteeMatchVerification;
} {
  return {
    data: {
      id,
      documentType: 'TRUSTEE_MATCH_VERIFICATION',
      taskType: 'trustee-match',
      status: 'pending',
      mismatchReason: 'ambiguous',
      source: 'DXTR',
      sourceTrustee: { fullName: 'DOE, JOHN' },
      fingerprint: 'fp-1',
      variant: 'doe john',
      taskDate: '2026-01-01T00:00:00.000Z',
      createdOn: '2026-01-01T00:00:00.000Z',
      createdBy: { id: 'SYSTEM', name: 'SYSTEM' },
      updatedOn: '2026-01-01T00:00:00.000Z',
      updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
      affectedCaseIds: [],
      findings: {
        sourceRaw: { fullName: 'DOE, JOHN' },
        sourceNormalized: {},
        memo: {},
        candidates: [],
        match: null,
        skip: false,
        error: null,
      },
      ...overrides,
    } as EnrichedTrusteeMatchVerification,
  };
}

describe('TrusteeMatchModal', () => {
  const modalRef = React.createRef<TrusteeMatchModalImperative>();
  const userEvent = TestingUtilities.setupUserEvent();

  function renderWithProps(
    onConfirm = vi.fn(),
    onCancel = vi.fn(),
    extraProps: Partial<React.ComponentProps<typeof TrusteeMatchModal>> = {},
  ) {
    render(
      <BrowserRouter>
        <TrusteeMatchModal
          ref={modalRef}
          id={id}
          rows={dxtrRows}
          source={defaultSource}
          candidates={[]}
          caseCount={3}
          onConfirm={onConfirm}
          onCancel={onCancel}
          courts={COURT_DIVISIONS}
          {...extraProps}
        />
      </BrowserRouter>,
    );
    return { onConfirm, onCancel };
  }

  function submitButton() {
    return screen.getByTestId(`button-${fullModalId}-submit-button`);
  }

  function cancelButton() {
    return screen.getByTestId(`button-${fullModalId}-cancel-button`);
  }

  function sourceColumn() {
    return screen.getByTestId('trustee-match-source');
  }

  function selectedColumn() {
    return screen.getByTestId('trustee-match-selected');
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

  /** Picks the first search result for the given query - leaves the modal in the search phase,
   * trustee picked but not yet scored/confirmed. */
  async function pickFirstResult(query: string) {
    await expandComboBoxAndType(query);
    await waitFor(() => {
      expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
    });
    await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));
  }

  function mockScoring(response: { data: EnrichedTrusteeMatchVerification } = scoredResponse()) {
    return vi.spyOn(Api2, 'patchTrusteeMatchManualCandidate').mockResolvedValue(response as never);
  }

  /** A controllable manual-candidate scoring call, for tests exercising the in-flight state
   * (the Checking Trustee... announcement, and closing the modal before it resolves). */
  function deferredScoring() {
    let resolve: (value: { data: EnrichedTrusteeMatchVerification }) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const promise = new Promise<{ data: EnrichedTrusteeMatchVerification }>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    vi.spyOn(Api2, 'patchTrusteeMatchManualCandidate').mockReturnValue(promise as never);
    return { promise, resolve, reject };
  }

  function mockPreview(appointmentTaskPreview?: AppointmentTaskPreviewGroup[]) {
    return vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockResolvedValue({
      data: { appointmentTaskPreview } as EnrichedTrusteeMatchVerification,
    } as never);
  }

  function mockAppointments(appointments: TrusteeAppointment[] = []) {
    return vi
      .spyOn(Api2, 'getTrusteeAppointments')
      .mockResolvedValue({ data: appointments } as never);
  }

  const stLouisChapter7: AppointmentTaskPreviewGroup = {
    courtId: '081',
    courtDivisionCode: '081',
    courtName: 'Eastern District of Missouri',
    courtDivisionName: 'St. Louis',
    chapter: '7',
    caseCount: 1,
  };

  beforeEach(() => {
    // Restore/unstub here (start of beforeEach), not in afterEach - a failing test skips
    // afterEach, which would leak un-restored spies/stubs into the next test's setup.
    vi.restoreAllMocks();
    vi.unstubAllGlobals();

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.spyOn(UseDebounceModule, 'default').mockReturnValue(((cb: () => void) =>
      cb()) as unknown as ReturnType<typeof UseDebounceModule.default>);
    mockPreview();
    mockAppointments();
  });

  describe('search phase', () => {
    test('modal is not visible before show is called', () => {
      renderWithProps();
      const wrapper = document.querySelector(`#${fullModalId}-wrapper`);
      expect(wrapper).toHaveClass('is-hidden');
    });

    test('shows the Search for Trustee heading after showSearch is called', async () => {
      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Search for Trustee',
        );
      });
    });

    test('calls searchTrustees API when user types a name with 2+ characters', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await expandComboBoxAndType('sm');

      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', undefined);
      });
    });

    test('passes courtId to searchTrustees API when provided', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());

      await expandComboBoxAndType('sm');

      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
      });
    });

    test('discards a search response that resolves after the modal is shown again', async () => {
      const pending = deferredSearch();
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockReturnValue(pending.promise);

      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await expandComboBoxAndType('sm');
      expect(searchSpy).toHaveBeenCalledWith('sm', undefined);

      act(() => modalRef.current?.showSearch());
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
      act(() => modalRef.current?.showSearch());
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
      act(() => modalRef.current?.showSearch());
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
      act(() => modalRef.current?.showSearch());
      await expandComboBoxAndType('sm');
      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
      });
      const callsBeforeReopen = searchSpy.mock.calls.length;

      act(() => modalRef.current?.showSearch());
      await switchDistrict('Alaska');
      // Guard against a vacuous pass: the switch itself must have happened.
      expect(
        (document.querySelector(`#${districtComboBoxId}-combo-box-input`) as HTMLInputElement)
          .value,
      ).toBe('District of Alaska');

      expect(searchSpy).toHaveBeenCalledTimes(callsBeforeReopen);
    });

    test('clears the typed trustee name when the modal is cancelled and shown again', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const { onCancel } = renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());
      const nameInput = await expandComboBoxAndType('sm');
      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
      });

      await userEvent.click(cancelButton());
      expect(onCancel).toHaveBeenCalled();
      act(() => modalRef.current?.showSearch());

      expect(nameInput.value).toBe('');
    });

    test('does not search when the district is switched with fewer than 2 characters typed', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());

      await expandComboBoxAndType('a');
      await switchDistrict('Alaska');

      expect(searchSpy).not.toHaveBeenCalled();
    });

    test('reruns the typed query without a court filter when the district is cleared', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());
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
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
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
      act(() => modalRef.current?.showSearch());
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
        const searchSpy = vi
          .spyOn(Api2, 'searchTrustees')
          .mockResolvedValue({ data: sampleResults });
        renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
        act(() => modalRef.current?.showSearch());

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

    test('clears the picked trustee when the district is switched', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('sm');

      await waitFor(() => expect(submitButton()).toBeEnabled());

      await switchDistrict('Alaska');

      expect(submitButton()).toBeDisabled();
      expect(selectedColumn().textContent).toContain('Select a trustee');
    });

    test('a disabled Match Trustee button blocks scoring when no trustee is picked', async () => {
      const scoringSpy = vi.spyOn(Api2, 'patchTrusteeMatchManualCandidate');
      renderWithProps();
      act(() => modalRef.current?.showSearch());

      expect(submitButton()).toBeDisabled();
      fireEvent.click(submitButton());

      expect(scoringSpy).not.toHaveBeenCalled();
    });

    test('keeps the typed query visible when the name dropdown closes so a district switch reruns it', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());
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

    test('reruns a query typed before the parent passes the courts list, once it arrives', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      const { rerender } = render(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={defaultSource}
            candidates={[]}
            caseCount={3}
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
            courtId="0208"
            courts={[]}
          />
        </BrowserRouter>,
      );
      act(() => modalRef.current?.showSearch());
      await expandComboBoxAndType('sm');
      await waitFor(() => expect(searchSpy).toHaveBeenCalledWith('sm', undefined));

      rerender(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={defaultSource}
            candidates={[]}
            caseCount={3}
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
            courtId="0208"
            courts={COURT_DIVISIONS}
          />
        </BrowserRouter>,
      );

      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', '0208');
      });
      expect(
        (document.querySelector(`#${districtComboBoxId}-combo-box-input`) as HTMLInputElement)
          .value,
      ).toBe('Southern District of New York');
    });

    test('searches with the normalized courtId once a courtDivisionCode-matching courts list arrives', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      // courtDivisionCode '061' (Albany) maps to courtId '0206'
      const { rerender } = render(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={defaultSource}
            candidates={[]}
            caseCount={3}
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
            courtId="061"
            courts={[]}
          />
        </BrowserRouter>,
      );
      act(() => modalRef.current?.showSearch());
      await expandComboBoxAndType('sm');

      rerender(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={defaultSource}
            candidates={[]}
            caseCount={3}
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
            courtId="061"
            courts={COURT_DIVISIONS}
          />
        </BrowserRouter>,
      );

      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', '0206');
      });
    });

    test('searches without a court filter and still shows results when the parent has no courts list', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208', courts: [] });
      act(() => modalRef.current?.showSearch());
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
      renderWithProps(vi.fn(), vi.fn(), { courtId: '061' });
      act(() => modalRef.current?.showSearch());

      await expandComboBoxAndType('sm');

      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', '0206');
      });
    });

    test('renders Trustee District dropdown', async () => {
      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        const expandButton = document.querySelector(`#${districtComboBoxId}-expand`);
        expect(expandButton).toBeInTheDocument();
      });
    });

    test('pre-selects district matching the courtId prop', async () => {
      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());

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
      act(() => modalRef.current?.showSearch());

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

      await expandComboBoxAndType('sm');

      await waitFor(() => {
        const courtId = COURT_DIVISIONS.find((c) => c.courtName === 'District of Alaska')?.courtId;
        expect(searchSpy).toHaveBeenCalledWith('sm', courtId);
      });
    });

    test('still renders and searches by name when the parent has no courts list', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps(vi.fn(), vi.fn(), { courts: [] });
      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        const districtItems = document.querySelectorAll(`#${districtComboBoxId}-item-list li`);
        expect(districtItems.length).toBe(0);
      });

      await expandComboBoxAndType('sm');

      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', undefined);
      });
    });

    test('does not pre-select a district and searches without a court filter when courtId matches no known court', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [] });

      renderWithProps(vi.fn(), vi.fn(), { courtId: 'no-such-court' });
      act(() => modalRef.current?.showSearch());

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
      act(() => modalRef.current?.showSearch());

      await expandComboBoxAndType('a');

      expect(searchSpy).not.toHaveBeenCalled();
    });

    test('lists each result by name only', async () => {
      // matchType is present on TrusteeSearchResult but is never read by this component, so the
      // dropdown must show plain names regardless of it.
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await expandComboBoxAndType('smith');

      await waitFor(() => {
        expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
      });
      expect(optionLabels()).toEqual(['John Smith', 'Jane Smithson']);
    });

    test('clears search results when API call fails', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockRejectedValue(new Error('Network error'));

      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await expandComboBoxAndType('smith');

      await waitFor(() => {
        const listItems = document.querySelectorAll(`#${comboBoxId}-item-list li`);
        expect(listItems.length).toBe(0);
      });
    });

    test('hides modal when hide is called imperatively', async () => {
      renderWithProps();
      act(() => modalRef.current?.showSearch());

      const wrapper = document.querySelector(`#${fullModalId}-wrapper`);
      expect(wrapper).toHaveClass('is-visible');

      act(() => modalRef.current?.hide());

      await waitFor(() => {
        expect(wrapper).toHaveClass('is-hidden');
      });
    });

    test('searches without a court filter after the district selection is cleared', async () => {
      const searchSpy = vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [] });

      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        expect(document.querySelector(`#${districtComboBoxId}-clear-all`)).toBeInTheDocument();
      });
      fireEvent.click(document.querySelector(`#${districtComboBoxId}-clear-all`)!);

      await expandComboBoxAndType('sm');

      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledWith('sm', undefined);
      });
    });
  });

  describe('picking a result (search-phase preview, before scoring)', () => {
    test('shows difference icons in the search step once the picked trustee is scored', async () => {
      mockScoring(
        scoredResponse({
          findings: {
            sourceRaw: { fullName: 'DOE, JOHN' },
            sourceNormalized: {},
            memo: {},
            match: null,
            skip: false,
            error: null,
            candidates: [
              {
                camsRaw: {
                  trusteeId: 'trustee-001',
                  firstName: 'John',
                  lastName: 'Smith',
                  name: 'John Smith',
                  address: sampleResults[0].address,
                  phone: sampleResults[0].phone,
                  email: sampleResults[0].email,
                },
                camsNormalized: {},
                memo: {},
                scores: { doesNameMatch: { pass: false } },
                origin: 'manual-search',
              },
            ],
          },
        }),
      );
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      renderWithProps(vi.fn(), vi.fn(), {
        source: { ...defaultSource, name: 'Someone Else Entirely' },
      });
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('smith');

      await waitFor(() => {
        expect(
          within(selectedColumn()).getAllByRole('img', { name: /differs/ }).length,
        ).toBeGreaterThan(0);
      });
      expect(selectedColumn().textContent).toContain('123 Main St');
      expect(selectedColumn().textContent).toContain('(212) 555-0100');
    });

    test('shows the picked values without icons while scoring is still pending', async () => {
      deferredScoring();
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      renderWithProps(vi.fn(), vi.fn(), {
        source: { ...defaultSource, name: 'Someone Else Entirely' },
      });
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('smith');

      await waitFor(() => {
        expect(selectedColumn().textContent).toContain('123 Main St');
      });
      expect(
        within(selectedColumn()).queryByRole('img', { name: /differs/ }),
      ).not.toBeInTheDocument();
    });

    test('does not show the comparison question before scoring', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('smith');

      await waitFor(() => expect(selectedColumn().textContent).toContain('123 Main St'));
      expect(
        screen.queryByText('Is this the same trustee as the information sent to CAMS?'),
      ).not.toBeInTheDocument();
    });

    test('omits the Email row for an ACMS source, during the preview too', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      renderWithProps(vi.fn(), vi.fn(), { rows: acmsRows });
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('smith');

      await waitFor(() => expect(selectedColumn().textContent).toContain('123 Main St'));
      expect(selectedColumn().textContent).not.toContain('john.smith@example.com');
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
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('full');

      await waitFor(() => {
        expect(selectedColumn().textContent).toContain('123 Main St, Suite 200, Building C');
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
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({
        data: [resultWithMultipleAppointments],
      });

      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('multi');

      await waitFor(() => {
        expect(selectedColumn().textContent).toContain('Chap 7');
        expect(selectedColumn().textContent).toContain('Chap 13');
        expect(selectedColumn().textContent).not.toContain('(Manhattan)');
      });
    });

    test('calls onCancel when Cancel is clicked', async () => {
      const { onCancel } = renderWithProps();

      act(() => modalRef.current?.showSearch());

      await waitFor(() => expect(cancelButton()).toBeEnabled());
      await userEvent.click(cancelButton());

      await waitFor(() => {
        expect(onCancel).toHaveBeenCalled();
      });
    });

    test('hides the modal when Cancel is clicked with no onCancel provided', async () => {
      render(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={defaultSource}
            candidates={[]}
            caseCount={3}
            onConfirm={vi.fn()}
          />
        </BrowserRouter>,
      );
      act(() => modalRef.current?.showSearch());

      await waitFor(() => expect(cancelButton()).toBeEnabled());
      await userEvent.click(cancelButton());

      await waitFor(() => {
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
      });
    });

    test('renders both column headings and "Select a trustee" before any selection', async () => {
      renderWithProps(vi.fn(), vi.fn(), {
        source: {
          name: 'DOE, JOHN',
          street: '123 Court St',
          city: 'Buffalo',
          state: 'NY',
          zip: '14202',
          phone: '716-555-0100',
          email: 'court.contact@example.com',
        },
      });
      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        expect(screen.getByText('Information Sent to CAMS')).toBeInTheDocument();
        expect(screen.getByText('Selected CAMS Trustee')).toBeInTheDocument();

        expect(sourceColumn().textContent).toContain('DOE, JOHN');
        expect(sourceColumn().textContent).toContain('123 Court St');
        expect(sourceColumn().textContent).toContain('Buffalo');
        expect(sourceColumn().textContent).toContain('716-555-0100');
        expect(sourceColumn().textContent).toContain('court.contact@example.com');

        expect(selectedColumn().textContent).toContain('Select a trustee');
      });
    });

    test('renders "not provided" for the court column when those row values are omitted', async () => {
      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        // Email gets its own, field-named placeholder; every other row falls back to the generic
        // one (see placeholderFor) - unified with the confirm phase's own rendering.
        expect(sourceColumn().textContent).toContain('Not provided');
        expect(sourceColumn().textContent).toContain('Email not provided');
      });
    });

    test('renders "not provided" for the selected-trustee column when a result is missing those fields', async () => {
      const resultMissingContact: TrusteeSearchResult = {
        trusteeId: 'trustee-003',
        name: 'No Contact Trustee',
        appointments: [],
        matchType: 'exact',
      };
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultMissingContact] });

      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('no');

      await waitFor(() => {
        expect(selectedColumn().textContent).toContain('Not provided');
        expect(selectedColumn().textContent).toContain('Email not provided');
      });
    });

    test('renders the picked trustee\'s phone extension as "x1234"', async () => {
      const resultWithExtension: TrusteeSearchResult = {
        trusteeId: 'trustee-ext',
        name: 'Ext Trustee',
        phone: { number: '(212) 555-0100', extension: '1234' },
        appointments: [],
        matchType: 'exact',
      };
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: [resultWithExtension] });

      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('ext');

      await waitFor(() => {
        expect(selectedColumn().textContent).toContain('(212) 555-0100 x1234');
      });
    });

    test('changing the picked result updates only the selected-trustee column, not the court column', async () => {
      renderWithProps(vi.fn(), vi.fn(), {
        source: {
          ...defaultSource,
          street: '123 Court St',
          phone: '716-555-0100',
          email: 'court.contact@example.com',
        },
      });
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('smith');

      await waitFor(() => {
        expect(selectedColumn().textContent).toContain('123 Main St');

        expect(sourceColumn().textContent).toContain('DOE, JOHN');
        expect(sourceColumn().textContent).toContain('123 Court St');
        expect(sourceColumn().textContent).toContain('716-555-0100');
        expect(sourceColumn().textContent).toContain('court.contact@example.com');
      });
    });

    test('clears picked trustee and disables Match Trustee when selection is removed', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await pickFirstResult('smith');

      await waitFor(() => {
        expect(selectedColumn().textContent).toContain('123 Main St');
      });

      const clearButton = document.querySelector(`#${comboBoxId}-clear-all`);
      expect(clearButton).toBeInTheDocument();
      fireEvent.click(clearButton!);

      await waitFor(() => {
        expect(submitButton()).toBeDisabled();
        expect(selectedColumn().textContent).not.toContain('123 Main St');
      });
    });

    test('disables Match Trustee when no trustee is picked', async () => {
      renderWithProps();
      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        expect(submitButton()).toBeDisabled();
      });
    });

    test('clears the previously picked trustee when the modal is canceled and reopened', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });

      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');

      await waitFor(() => {
        expect(selectedColumn().textContent).toContain('123 Main St');
      });

      await waitFor(() => expect(cancelButton()).toBeEnabled());
      await userEvent.click(cancelButton());

      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        const input = document.querySelector(`#${comboBoxId}-combo-box-input`) as HTMLInputElement;
        expect(input?.value).toBe('');
        expect(selectedColumn().textContent).not.toContain('123 Main St');
        expect(submitButton()).toBeDisabled();
      });
    });
  });

  describe('scoring on Match Trustee click', () => {
    test('calls the manual-candidate scoring endpoint with the task id and picked trustee id', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const scoring = mockScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');

      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());

      await waitFor(() => expect(scoring).toHaveBeenCalledWith(id, 'trustee-001'));
    });

    test('on success, shows the confirm phase with the real, backend-scored cells', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      mockScoring(
        scoredResponse({
          findings: {
            sourceRaw: { fullName: 'DOE, JOHN' },
            sourceNormalized: {},
            memo: {},
            match: null,
            skip: false,
            error: null,
            candidates: [
              {
                camsRaw: {
                  trusteeId: 'trustee-001',
                  firstName: 'John',
                  lastName: 'Smith',
                  name: 'John Smith',
                  address: sampleResults[0].address,
                  phone: sampleResults[0].phone,
                  email: sampleResults[0].email,
                },
                camsNormalized: {},
                memo: {},
                scores: { doesNameMatch: { pass: false } },
                origin: 'manual-search',
              },
            ],
          },
        }),
      );
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());

      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Confirm Trustee Match',
        );
      });
      expect(
        within(selectedColumn()).getByRole('img', { name: 'Name differs from the source record' }),
      ).toBeInTheDocument();
      // isVisible stays true throughout this transition, so Modal's own focus-on-open effect
      // never re-fires - its heading-change effect moves focus here instead (see Modal.tsx).
      expect(screen.getByRole('heading', { name: 'Confirm Trustee Match' })).toHaveFocus();
    });

    test('on a failed scoring call, logs the error and falls back to no differences marked', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const error = new Error('scoring unavailable');
      vi.spyOn(Api2, 'patchTrusteeMatchManualCandidate').mockRejectedValue(error);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());

      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Confirm Trustee Match',
        );
      });
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('score the selected trustee'),
        error,
      );
      expect(
        within(selectedColumn()).queryByRole('img', { name: /differs/ }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Confirm Trustee Match' })).toHaveFocus();
    });

    test("on a failed scoring call, still reuses a ranked candidate's own real cells from the candidates prop", async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({
        data: [{ ...sampleResults[0], trusteeId: 'ranked-1' }],
      });
      vi.spyOn(Api2, 'patchTrusteeMatchManualCandidate').mockRejectedValue(new Error('down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const ranked: ComparisonCandidate = {
        trusteeId: 'ranked-1',
        trusteeName: 'John Smith',
        camsRaw: sampleResults[0] as never,
        cells: {
          name: { value: 'John Smith', differs: true },
          phone: { value: '(212) 555-0100', differs: false },
          street: { value: '123 Main St', differs: false },
          city: { value: 'New York', differs: false },
          state: { value: 'NY', differs: false },
          zip: { value: '10001', differs: false },
          email: { value: 'john.smith@example.com', differs: false },
        },
      };
      renderWithProps(vi.fn(), vi.fn(), { candidates: [ranked] });
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());

      await waitFor(() => {
        expect(
          within(selectedColumn()).getByRole('img', {
            name: 'Name differs from the source record',
          }),
        ).toBeInTheDocument();
      });
    });

    test('shows the comparison question once scoring succeeds, linked to the comparison region', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      mockScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());

      await waitFor(() => {
        expect(
          screen.getByText('Is this the same trustee as the information sent to CAMS?'),
        ).toBeInTheDocument();
      });
    });

    test('on a failed scoring call, shows a visible warning that the match could not be checked', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      vi.spyOn(Api2, 'patchTrusteeMatchManualCandidate').mockRejectedValue(new Error('down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());

      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Confirm Trustee Match',
        );
      });
      expect(screen.getByRole('alert')).toHaveTextContent(
        /could not check this trustee.*differences may not be marked/i,
      );
    });

    test('shows no scoring warning on a successful scoring call', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      mockScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());

      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Confirm Trustee Match',
        );
      });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    test('announces Checking trustee... and moves focus to it while a manual pick is scoring', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const { promise, resolve } = deferredScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());

      submitButton().focus();
      fireEvent.click(submitButton());

      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));
      expect(submitButton()).toBeDisabled();
      const status = screen.getByRole('status');
      expect(status).toHaveTextContent('Checking trustee...');
      await waitFor(() => expect(status).toHaveFocus());

      await act(async () => {
        resolve(scoredResponse());
        await promise;
      });
    });

    test('does not reopen the modal if it was closed (Cancel) before a manual score resolves', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const { promise, resolve } = deferredScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));

      await userEvent.click(cancelButton());
      await waitFor(() => {
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
      });

      await act(async () => {
        resolve(scoredResponse());
        await promise;
      });

      expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
      expect(document.querySelector('.usa-modal__heading')).toHaveTextContent('Search for Trustee');
    });

    test('does not reopen the modal if it was closed (Escape) before a manual score resolves', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const { promise, resolve } = deferredScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));

      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => {
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
      });

      await act(async () => {
        resolve(scoredResponse());
        await promise;
      });

      expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
    });

    test('does not reopen the modal with a failure warning if it was closed (Cancel) before a rejected manual score settles', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { promise, reject } = deferredScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));

      await userEvent.click(cancelButton());
      await waitFor(() => {
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
      });

      await act(async () => {
        reject(new Error('down'));
        await promise.catch(() => {});
      });

      expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    test('clears the stale Checking Trustee... state after Cancel, so a fresh search is not stuck', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const { promise, resolve } = deferredScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));

      await userEvent.click(cancelButton());
      await waitFor(() => {
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
      });

      act(() => modalRef.current?.showSearch());

      expect(submitButton()).toHaveTextContent('Match Trustee');
      expect(screen.queryByText('Checking trustee...')).not.toBeInTheDocument();

      // The abandoned request settling afterward must not reintroduce the stale state.
      await act(async () => {
        resolve(scoredResponse());
        await promise;
      });
      expect(submitButton()).toHaveTextContent('Match Trustee');
    });

    test('does not clear Checking Trustee... for a newer scoring call when an older, abandoned one resolves', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      let resolveA: (value: { data: EnrichedTrusteeMatchVerification }) => void = () => {};
      let resolveB: (value: { data: EnrichedTrusteeMatchVerification }) => void = () => {};
      const promiseA = new Promise<{ data: EnrichedTrusteeMatchVerification }>((r) => {
        resolveA = r;
      });
      const promiseB = new Promise<{ data: EnrichedTrusteeMatchVerification }>((r) => {
        resolveB = r;
      });
      // Each pick scores the trustee on selection, then Match Trustee scores it again; the pick
      // calls resolve at once so only the Match calls are held open.
      vi.spyOn(Api2, 'patchTrusteeMatchManualCandidate')
        .mockResolvedValueOnce(scoredResponse() as never)
        .mockReturnValueOnce(promiseA as never)
        .mockResolvedValueOnce(scoredResponse() as never)
        .mockReturnValueOnce(promiseB as never);

      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));

      // Abandon that call by closing, then reopen and start a second one.
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => {
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden');
      });
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));

      // The first (abandoned) call's response arrives now - it must not clear isScoring while
      // the second call is still in flight.
      await act(async () => {
        resolveA(scoredResponse());
        await promiseA;
      });
      expect(submitButton()).toHaveTextContent('Checking Trustee...');

      await act(async () => {
        resolveB(scoredResponse());
        await promiseB;
      });
    });

    test('abandons an in-flight scoring call when a different trustee is picked before it resolves', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const { promise, resolve } = deferredScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));

      // Pick a different trustee while the first pick's score is still in flight.
      await expandComboBoxAndType('smith');
      await waitFor(() => {
        expect(screen.getByTestId(`${comboBoxId}-option-item-1`)).toBeVisible();
      });
      await userEvent.click(screen.getByTestId(`${comboBoxId}-option-item-1`));

      expect(submitButton()).toHaveTextContent('Match Trustee');
      expect(submitButton()).toBeEnabled();

      // The abandoned call's response must not reopen the dialog on the old pick.
      await act(async () => {
        resolve(scoredResponse());
        await promise;
      });
      expect(document.querySelector('.usa-modal__heading')).not.toHaveTextContent(
        'Confirm Trustee Match',
      );
    });

    test('abandons an in-flight scoring call when the district is changed before it resolves', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      const { promise, resolve } = deferredScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => expect(submitButton()).toHaveTextContent('Checking Trustee...'));

      await switchDistrict(COURT_DIVISIONS[1].courtName);

      expect(submitButton()).toBeDisabled();
      expect(submitButton()).toHaveTextContent('Match Trustee');

      // The abandoned call's response must not reopen the dialog on the old pick/district.
      await act(async () => {
        resolve(scoredResponse());
        await promise;
      });
      expect(document.querySelector('.usa-modal__heading')).not.toHaveTextContent(
        'Confirm Trustee Match',
      );
    });
  });

  describe('state reset across Cancel and a fresh showSearch/showConfirm', () => {
    test('shows the search phase (not confirm) after a scored pick is cancelled and showSearch is called again', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      mockScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Confirm Trustee Match',
        );
      });

      await userEvent.click(cancelButton());
      act(() => modalRef.current?.showSearch());

      expect(document.querySelector('.usa-modal__heading')).toHaveTextContent('Search for Trustee');
    });

    test('re-enables Match Trustee after a completed score, a Cancel, and a fresh search', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      mockScoring();
      renderWithProps();
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      await userEvent.click(submitButton());
      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Confirm Trustee Match',
        );
      });

      await userEvent.click(cancelButton());
      act(() => modalRef.current?.showSearch());
      await pickFirstResult('smith');

      await waitFor(() => expect(submitButton()).toBeEnabled());
    });

    test('resets the selected district to the courtId prop after Cancel and a fresh showSearch', async () => {
      vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: sampleResults });
      renderWithProps(vi.fn(), vi.fn(), { courtId: '0208' });
      act(() => modalRef.current?.showSearch());
      await waitFor(() => {
        const input = document.querySelector(
          `#${districtComboBoxId}-combo-box-input`,
        ) as HTMLInputElement;
        expect(input?.value).toBe('Southern District of New York');
      });

      await switchDistrict('Alaska');
      await userEvent.click(cancelButton());
      act(() => modalRef.current?.showSearch());

      await waitFor(() => {
        const input = document.querySelector(
          `#${districtComboBoxId}-combo-box-input`,
        ) as HTMLInputElement;
        expect(input?.value).toBe('Southern District of New York');
      });
    });

    test("a direct showConfirm (ranked candidate) leaves Modal's own focus-on-open alone", async () => {
      // Modal's own [isVisible] effect already focuses the first interactive element on a
      // genuine open. Modal's heading-change effect is guarded against exactly this case (see
      // wasVisibleRef in Modal.tsx) so a direct showConfirm (a real open, heading already
      // "Confirm Trustee Match" the instant it becomes visible) doesn't also steal focus to the
      // heading away from Modal's own choice.
      renderWithProps();

      act(() => modalRef.current?.showConfirm(selected));

      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Confirm Trustee Match',
        );
      });
      expect(screen.getByRole('heading', { name: 'Confirm Trustee Match' })).not.toHaveFocus();
    });
  });

  describe('confirm phase', () => {
    function showConfirm(trustee: SelectedTrustee = selected) {
      act(() => modalRef.current?.showConfirm(trustee));
    }

    function renderConfirm(
      extraProps: Partial<React.ComponentProps<typeof TrusteeMatchModal>> = {},
    ) {
      return renderWithProps(vi.fn(), vi.fn(), { source: confirmSource, ...extraProps });
    }

    test('shows the search phase, not confirm content, before showConfirm is called', () => {
      // Unlike the old, confirm-only modal (which rendered nothing until shown), this merged
      // component's default phase is search - covered by the search-phase describe block above.
      // This only confirms showConfirm's own content stays absent until it's actually called.
      renderConfirm();
      expect(
        screen.queryByRole('heading', { level: 3, name: 'What Happens Next' }),
      ).not.toBeInTheDocument();
      expect(document.querySelector('.usa-modal__heading')).toHaveTextContent('Search for Trustee');
    });

    test('asks whether the selected trustee is the same trustee sent to CAMS', () => {
      renderConfirm();
      showConfirm();

      expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
        'Confirm Trustee Match',
      );
      expect(
        screen.getByText('Is this the same trustee as the information sent to CAMS?'),
      ).toBeInTheDocument();
      expect(
        within(sourceColumn()).getByRole('heading', { level: 3, name: 'Information Sent to CAMS' }),
      ).toBeInTheDocument();
      expect(
        within(selectedColumn()).getByRole('heading', { level: 3, name: 'Selected CAMS Trustee' }),
      ).toBeInTheDocument();
    });

    test('shows every row in both columns, with the trustee name linked', () => {
      renderConfirm();
      showConfirm();

      const sourceText = sourceColumn().textContent;
      ['Jane A. Smith', '555-0000', '1 Court St', 'New York', 'NY', '10001'].forEach((value) =>
        expect(sourceText).toContain(value),
      );
      expect(sourceText).toContain('jane@court.example');

      const selectedText = selectedColumn().textContent;
      ['555-1234 x99', '123 Main St, Suite 200', 'jane@example.com'].forEach((value) =>
        expect(selectedText).toContain(value),
      );
      expect(within(selectedColumn()).getByRole('link', { name: /Jane Smith/ })).toHaveAttribute(
        'href',
        '/trustees/trustee-1',
      );
    });

    test('omits Email when the rows exclude it', () => {
      renderConfirm({ rows: acmsRows });
      showConfirm();

      expect(sourceColumn().textContent).not.toContain('jane@court.example');
      expect(selectedColumn().textContent).not.toContain('jane@example.com');
    });

    test('shows Not provided for a missing value', () => {
      renderConfirm();
      showConfirm();

      expect(within(selectedColumn()).getByText('Not provided')).toBeInTheDocument();
    });

    test('shows Not provided in the source column for a missing source value', () => {
      renderConfirm({ source: { ...confirmSource, phone: undefined } });
      showConfirm();

      expect(within(sourceColumn()).getByText('Not provided')).toBeInTheDocument();
    });

    test('shows "Email not provided" instead of the generic placeholder for a missing source email', () => {
      renderConfirm({ source: { ...confirmSource, email: undefined } });
      showConfirm();

      expect(within(sourceColumn()).getByText('Email not provided')).toBeInTheDocument();
    });

    test('shows "Email not provided" instead of the generic placeholder for a missing selected email', () => {
      renderConfirm();
      showConfirm({
        ...selected,
        cells: { ...selected.cells, email: { value: undefined, differs: false } },
      });

      expect(within(selectedColumn()).getByText('Email not provided')).toBeInTheDocument();
    });

    test('marks only the selected trustee fields that differ and have a value', () => {
      renderConfirm();
      showConfirm();

      expect(
        within(selectedColumn()).getByRole('img', { name: 'Name differs from the source record' }),
      ).toBeInTheDocument();
      expect(
        within(selectedColumn()).getByRole('img', { name: 'Phone differs from the source record' }),
      ).toBeInTheDocument();
      expect(within(selectedColumn()).getAllByRole('img', { name: /differs/ })).toHaveLength(2);
      expect(within(sourceColumn()).queryAllByRole('img', { name: /differs/ })).toHaveLength(0);
    });

    test('places the difference marker before the value it flags, matching the comparison table', () => {
      renderConfirm();
      showConfirm();

      const marker = within(selectedColumn()).getByRole('img', {
        name: 'Name differs from the source record',
      });
      const nameLink = within(selectedColumn()).getByRole('link', { name: /Jane Smith/ });
      expect(
        marker.compareDocumentPosition(nameLink) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    test.each([
      { caseCount: 3, expected: '3 cases will be assigned to Jane Smith.' },
      { caseCount: 1, expected: '1 case will be assigned to Jane Smith.' },
      {
        caseCount: 0,
        expected:
          'No cases are affected yet. Future cases sent with this information will be matched to Jane Smith automatically.',
      },
    ])(
      'shows the correct case-assignment sentence for caseCount=$caseCount',
      ({ caseCount, expected }) => {
        renderConfirm({ caseCount });
        showConfirm();

        expect(
          screen.getByRole('heading', { level: 3, name: 'What Happens Next' }),
        ).toBeInTheDocument();
        expect(screen.getByText(expected)).toBeInTheDocument();
      },
    );

    test('calls onConfirm with the selected trustee when Match Trustee is clicked', async () => {
      const { onConfirm } = renderConfirm();
      showConfirm();

      expect(submitButton()).toHaveTextContent('Match Trustee');
      await waitFor(() => expect(submitButton()).toBeEnabled());
      fireEvent.click(submitButton());

      expect(onConfirm).toHaveBeenCalledWith(selected);
    });

    test('does not call onConfirm when Match Trustee is clicked before showConfirm', () => {
      const { onConfirm } = renderConfirm();

      fireEvent.click(submitButton());

      expect(onConfirm).not.toHaveBeenCalled();
    });

    test('reads Matching Trustee... and disables both buttons while processing', async () => {
      renderConfirm({ isProcessing: true });
      showConfirm();

      await waitFor(() => expect(submitButton()).toHaveTextContent('Matching Trustee...'));
      expect(submitButton()).toBeDisabled();
      expect(cancelButton()).toBeDisabled();
    });

    test('forwards isProcessing to Modal as forceAction', () => {
      renderConfirm({ isProcessing: true });
      showConfirm();

      expect(screen.getByTestId(`modal-content-${fullModalId}`)).toHaveAttribute(
        'data-force-action',
        'true',
      );
    });

    test('keeps one status region mounted so Matching trustee... is announced when processing starts', async () => {
      const onConfirm = vi.fn();
      const { rerender } = render(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={confirmSource}
            candidates={[]}
            caseCount={3}
            onConfirm={onConfirm}
          />
        </BrowserRouter>,
      );
      showConfirm();
      await waitFor(() =>
        expect(screen.queryByText('Checking appointments...')).not.toBeInTheDocument(),
      );

      const status = screen.getByRole('status');
      rerender(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={confirmSource}
            candidates={[]}
            caseCount={3}
            onConfirm={onConfirm}
            isProcessing={true}
          />
        </BrowserRouter>,
      );

      expect(screen.getByRole('status')).toBe(status);
      expect(status).toHaveTextContent('Matching trustee...');
    });

    test('moves focus into the dialog when processing starts, since the submit button is disabled', async () => {
      const { rerender } = render(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={confirmSource}
            candidates={[]}
            caseCount={3}
            onConfirm={vi.fn()}
          />
        </BrowserRouter>,
      );
      showConfirm();
      await waitFor(() => expect(submitButton()).toBeEnabled());

      submitButton().focus();
      fireEvent.click(submitButton());
      // Mirrors the real caller (the accordion): onConfirm triggers an approval that re-renders
      // this component with isProcessing=true once the request is in flight.
      rerender(
        <BrowserRouter>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={confirmSource}
            candidates={[]}
            caseCount={3}
            onConfirm={vi.fn()}
            isProcessing={true}
          />
        </BrowserRouter>,
      );

      await waitFor(() => expect(screen.getByRole('status')).toHaveFocus());
      expect(submitButton()).not.toHaveFocus();
    });

    test('calls onCancel and hides when Cancel is clicked', async () => {
      const onCancel = vi.fn();
      renderConfirm({ onCancel });
      showConfirm();

      await waitFor(() => expect(cancelButton()).toBeEnabled());
      fireEvent.click(cancelButton());

      expect(onCancel).toHaveBeenCalled();
      await waitFor(() =>
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden'),
      );
    });

    test('still hides on Cancel when onCancel is not provided', async () => {
      renderConfirm();
      showConfirm();

      await waitFor(() => expect(cancelButton()).toBeEnabled());
      fireEvent.click(cancelButton());

      await waitFor(() =>
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden'),
      );
    });

    test('hides when the imperative handle hide is called directly, as the real approval caller does', async () => {
      renderConfirm();
      showConfirm();

      await waitFor(() =>
        expect(document.getElementById(`${fullModalId}-wrapper`)).not.toHaveClass('is-hidden'),
      );

      act(() => modalRef.current?.hide());

      await waitFor(() =>
        expect(document.getElementById(`${fullModalId}-wrapper`)).toHaveClass('is-hidden'),
      );
    });

    test('forwards showConfirm options (openModalButtonRef) to Modal for focus return on hide', async () => {
      const openerRef = React.createRef<HTMLButtonElement>();
      render(
        <BrowserRouter>
          <button ref={openerRef}>Open</button>
          <TrusteeMatchModal
            ref={modalRef}
            id={id}
            rows={dxtrRows}
            source={confirmSource}
            candidates={[]}
            caseCount={3}
            onConfirm={vi.fn()}
          />
        </BrowserRouter>,
      );

      act(() => modalRef.current?.showConfirm(selected, { openModalButtonRef: openerRef }));

      await waitFor(() => expect(cancelButton()).toBeEnabled());
      fireEvent.click(cancelButton());

      await waitFor(() => expect(openerRef.current).toHaveFocus());
    });

    describe('existing appointment', () => {
      test('requests the selected trustee existing appointments when shown', async () => {
        const appointments = mockAppointments();
        renderConfirm();
        showConfirm();

        await waitFor(() => expect(appointments).toHaveBeenCalledWith('trustee-1'));
      });

      test('shows one line per existing appointment, labeled and alongside the other selected-trustee fields', async () => {
        mockAppointments([
          MockData.getTrusteeAppointment({
            courtId: '033',
            courtDivisionName: 'Manhattan',
            courtName: 'Eastern District of New York',
            chapter: '7',
            status: 'active',
          }),
        ]);
        renderConfirm();
        showConfirm();

        await waitFor(() => {
          expect(selectedColumn().textContent).toContain(
            'Appointment: Eastern District of New York (Manhattan): Chap 7 - Active',
          );
        });
      });

      test('shows a line for each of several existing appointments', async () => {
        mockAppointments([
          MockData.getTrusteeAppointment({
            courtName: 'Eastern District of New York',
            chapter: '7',
            status: 'active',
          }),
          MockData.getTrusteeAppointment({
            courtName: 'Western District of New York',
            chapter: '13',
            status: 'active',
          }),
        ]);
        renderConfirm({ courts: [] });
        showConfirm();

        await waitFor(() => {
          expect(selectedColumn().textContent).toContain('Eastern District of New York');
          expect(selectedColumn().textContent).toContain('Western District of New York');
        });
      });

      test('shows nothing extra when the trustee has no existing appointment', async () => {
        const appointments = mockAppointments([]);
        renderConfirm();
        showConfirm();

        await waitFor(() => expect(appointments).toHaveBeenCalled());
        // eslint-disable-next-line testing-library/no-unnecessary-act
        await act(async () => {});

        expect(selectedColumn().textContent).not.toContain('Chap');
      });

      test('renders the existing appointment via the shared formatAppointmentLine, using the passed-in courts list', async () => {
        mockAppointments([
          MockData.getTrusteeAppointment({
            courtId: '033',
            courtName: 'Stale Appointment-Supplied Name',
            courtDivisionName: 'Manhattan',
            chapter: '7',
            status: 'active',
          }),
        ]);
        renderConfirm({
          courts: [
            {
              courtId: '033',
              courtDivisionCode: '033',
              courtName: 'Eastern District of New York',
              courtDivisionName: 'Manhattan',
            } as CourtDivisionDetails,
          ],
        });
        showConfirm();

        await waitFor(() => {
          expect(selectedColumn().textContent).toContain(
            'Eastern District of New York (Manhattan): Chap 7 - Active',
          );
          expect(selectedColumn().textContent).not.toContain('Stale Appointment-Supplied Name');
        });
      });

      test('logs a failed appointments fetch, says it could not load, and still allows confirming', async () => {
        const error = new Error('Network error');
        vi.spyOn(Api2, 'getTrusteeAppointments').mockRejectedValue(error);
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { onConfirm } = renderConfirm();
        showConfirm();

        expect(
          await within(selectedColumn()).findByText('Could not load existing appointments.'),
        ).toBeInTheDocument();
        expect(consoleError).toHaveBeenCalledWith(
          expect.stringContaining('existing appointments'),
          error,
        );
        expect(selectedColumn().textContent).not.toContain('Appointment:');

        await waitFor(() => expect(submitButton()).toBeEnabled());
        fireEvent.click(submitButton());
        expect(onConfirm).toHaveBeenCalledWith(selected);
      });

      test('refetches the existing appointments each time the modal is shown, even for the same trustee', async () => {
        const appointments = mockAppointments([
          MockData.getTrusteeAppointment({ courtName: 'Eastern District of New York' }),
        ]);
        renderConfirm({ courts: [] });
        showConfirm();
        await screen.findByText(/Eastern District of New York/);
        expect(appointments).toHaveBeenCalledTimes(1);

        appointments.mockResolvedValue({ data: [] } as never);
        showConfirm();

        await waitFor(() => expect(appointments).toHaveBeenCalledTimes(2));
        await waitFor(() =>
          expect(screen.queryByText(/Eastern District of New York/)).not.toBeInTheDocument(),
        );
      });

      test("does not show a previous trustee's existing appointments for a newly selected trustee", async () => {
        mockAppointments([
          MockData.getTrusteeAppointment({ courtName: 'Eastern District of New York' }),
        ]);
        renderConfirm({ courts: [] });
        showConfirm();
        await screen.findByText(/Eastern District of New York/);

        mockAppointments([]);
        showConfirm({ ...selected, trusteeId: 'trustee-2' });

        expect(screen.queryByText(/Eastern District of New York/)).not.toBeInTheDocument();
      });

      test('does not fetch appointments before showConfirm is called', () => {
        const appointments = mockAppointments();
        renderConfirm();

        expect(appointments).not.toHaveBeenCalled();
      });

      test("ignores an earlier trustee's appointments response that resolves after a later one", async () => {
        let resolveFirst!: (value: never) => void;
        let resolveSecond!: (value: never) => void;
        vi.spyOn(Api2, 'getTrusteeAppointments')
          .mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                resolveFirst = resolve;
              }) as never,
          )
          .mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                resolveSecond = resolve;
              }) as never,
          );
        renderConfirm({ courts: [] });
        showConfirm();
        showConfirm({ ...selected, trusteeId: 'trustee-2' });

        await act(async () =>
          resolveSecond({
            data: [MockData.getTrusteeAppointment({ courtName: 'Second Trustee Court' })],
          } as never),
        );
        await act(async () =>
          resolveFirst({
            data: [MockData.getTrusteeAppointment({ courtName: 'First Trustee Court' })],
          } as never),
        );

        expect(selectedColumn().textContent).toContain('Second Trustee Court');
        expect(selectedColumn().textContent).not.toContain('First Trustee Court');
      });
    });

    describe('appointment task preview', () => {
      test('requests the preview for the selected trustee when shown', async () => {
        const preview = mockPreview();
        renderConfirm();
        showConfirm();

        await waitFor(() => expect(preview).toHaveBeenCalledWith(id, 'trustee-1'));
      });

      test('names the appointment task the match will create', async () => {
        mockPreview([stLouisChapter7]);
        renderConfirm({ caseCount: 1 });
        showConfirm();

        expect(
          await screen.findByText(
            '1 case in Eastern District of Missouri (St. Louis), Chapter 7 will become a Trustee Appointment task.',
          ),
        ).toBeInTheDocument();
        expect(screen.getByText('1 case will be assigned to Jane Smith.')).toBeInTheDocument();
      });

      test('lists the assignment and each appointment task as bullets when there are several outcomes', async () => {
        mockPreview([stLouisChapter7, { ...stLouisChapter7, chapter: '13', caseCount: 2 }]);
        renderConfirm({ caseCount: 3 });
        showConfirm();

        await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));
        expect(screen.getAllByRole('listitem')[2]).toHaveTextContent(
          '2 cases in Eastern District of Missouri (St. Louis), Chapter 13 will become a Trustee Appointment task.',
        );
      });

      test('keeps the single sentence, with no bullets, when there is nothing to preview', async () => {
        const preview = mockPreview([]);
        renderConfirm({ caseCount: 3 });
        showConfirm();

        await waitFor(() => expect(preview).toHaveBeenCalled());
        expect(screen.getByText('3 cases will be assigned to Jane Smith.')).toBeInTheDocument();
        expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
      });

      test('falls back to the court id wording when the court name is unknown', async () => {
        mockPreview([{ ...stLouisChapter7, courtName: undefined, courtDivisionName: undefined }]);
        renderConfirm();
        showConfirm();

        expect(
          await screen.findByText(
            '1 case in this court, Chapter 7 will become a Trustee Appointment task.',
          ),
        ).toBeInTheDocument();
      });

      test('names just the court when there is no division name', async () => {
        mockPreview([{ ...stLouisChapter7, courtDivisionName: undefined }]);
        renderConfirm();
        showConfirm();

        expect(
          await screen.findByText(
            '1 case in Eastern District of Missouri, Chapter 7 will become a Trustee Appointment task.',
          ),
        ).toBeInTheDocument();
      });

      test('shows a loading state until the preview resolves', async () => {
        let resolve!: (value: never) => void;
        vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockReturnValue(
          new Promise<never>((r) => {
            resolve = r;
          }),
        );
        renderConfirm();
        showConfirm();

        expect(screen.getByText('Checking appointments...')).toBeInTheDocument();

        await act(async () => resolve({ data: { appointmentTaskPreview: [] } } as never));
        expect(screen.queryByText('Checking appointments...')).not.toBeInTheDocument();
      });

      test('logs a failed preview, shows a load alert, and still allows confirming', async () => {
        const error = new Error('boom');
        vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockRejectedValue(error);
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { onConfirm } = renderConfirm({ caseCount: 2 });
        showConfirm();

        const alert = await screen.findByTestId(/^alert-preview-load-alert/);
        expect(alert).toHaveAttribute('role', 'alert');
        expect(alert).toHaveTextContent('Unable to load appointment tasks.');
        expect(consoleError).toHaveBeenCalledWith(
          expect.stringContaining('appointment task preview'),
          error,
        );
        expect(screen.getByText('2 cases will be assigned to Jane Smith.')).toBeInTheDocument();
        fireEvent.click(submitButton());
        expect(onConfirm).toHaveBeenCalledWith(selected);
      });

      test('lists two groups whose court names cannot be resolved as two separate bullets', async () => {
        const unnamed = { ...stLouisChapter7, courtName: undefined, courtDivisionName: undefined };
        mockPreview([unnamed, { ...unnamed, courtId: '082', courtDivisionCode: '082' }]);
        renderConfirm({ caseCount: 2 });
        showConfirm();

        await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));
      });

      test('refetches each time the modal is shown, even for the same trustee', async () => {
        const preview = mockPreview([stLouisChapter7]);
        renderConfirm();
        showConfirm();
        await screen.findByText(/will become a Trustee Appointment task/);
        expect(preview).toHaveBeenCalledTimes(1);

        preview.mockResolvedValue({ data: { appointmentTaskPreview: [] } } as never);
        showConfirm();

        await waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
        await waitFor(() =>
          expect(
            screen.queryByText(/will become a Trustee Appointment task/),
          ).not.toBeInTheDocument(),
        );
      });

      test('does not show a previous trustee preview for a newly selected trustee', async () => {
        mockPreview([stLouisChapter7]);
        renderConfirm();
        showConfirm();
        await screen.findByText(/will become a Trustee Appointment task/);

        mockPreview([]);
        showConfirm({ ...selected, trusteeId: 'trustee-2' });

        expect(
          screen.queryByText(/will become a Trustee Appointment task/),
        ).not.toBeInTheDocument();
        await waitFor(() =>
          expect(screen.queryByText('Checking appointments...')).not.toBeInTheDocument(),
        );
      });
    });
  });
});

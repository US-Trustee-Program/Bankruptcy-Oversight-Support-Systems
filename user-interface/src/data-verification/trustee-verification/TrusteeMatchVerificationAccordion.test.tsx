import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import {
  TrusteeMatchVerificationAccordion,
  TrusteeMatchVerificationAccordionProps,
} from './TrusteeMatchVerificationAccordion';
import {
  EnrichedTrusteeMatchVerification,
  TrusteeMatchVerificationListItem,
} from '@common/cams/trustee-match-verification';
import {
  ProjectedTrustee,
  ScoreByScorer,
  SerializedCandidate,
  TrusteeSerializedState,
} from '@common/cams/trustee-match-pipeline';
import { taskType, orderStatusType } from '@/lib/utils/labels';
import MockData from '@common/cams/test-utilities/mock-data';
import Api2 from '@/lib/models/api2';
import { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import { AccordionGroup } from '@/lib/components/uswds/Accordion';
import { CourtDivisionDetails } from '@common/cams/courts';
import { buildTrusteeExplanation } from './trustee-explanation';

const fieldHeaders = ['Task Type', 'Subject', 'Task Created', 'Task Status'];

const exactScores: ScoreByScorer = {
  doesNameMatch: { pass: true, quality: 'exact' },
  doesPhoneMatch: { pass: true, quality: 'exact' },
  doesAddressMatch: { pass: true, quality: 'exact', points: 6, streetCloseness: 1 },
  doesCityMatch: { pass: true },
  doesStateMatch: { pass: true },
  doesZipCodeMatch: { pass: true },
  doesEmailMatch: { pass: true },
};

function candidate(
  trusteeId: string,
  name: string,
  scores: ScoreByScorer,
): SerializedCandidate<ProjectedTrustee> {
  return {
    camsRaw: {
      trusteeId,
      firstName: name.split(' ')[0],
      lastName: name.split(' ')[1],
      name,
      address: {
        address1: '123 Main St',
        city: 'New York',
        state: 'NY',
        zipCode: '10001',
        countryCode: 'US',
      },
      phone: { number: '212-555-0100', extension: '7' },
      email: `${trusteeId}@example.com`,
    },
    camsNormalized: {},
    memo: {},
    scores,
    origin: 'recallBySurnameExact',
  };
}

// Discovery order puts the weaker candidate first; the table must show pipeline rank order.
const janeSmith = candidate('trustee-1', 'Jane Smith', exactScores);
const janetSmith = candidate('trustee-2', 'Janet Smith', {
  ...exactScores,
  doesNameMatch: { pass: true, quality: 'strong' },
  doesStateMatch: { pass: false },
  doesAddressMatch: { pass: true, quality: 'strong', points: 4, streetCloseness: 1 },
});

function findings(candidates: SerializedCandidate<ProjectedTrustee>[]): TrusteeSerializedState {
  return {
    sourceRaw: {
      fullName: 'John Doe',
      legacy: {
        address1: '123 Main St',
        cityStateZipCountry: 'New York NY 10001',
        phone: '212-555-0100',
        parsedCityStateZip: { city: 'New York', state: 'NY', zipCode: '10001' },
      },
    },
    sourceNormalized: {},
    memo: {},
    candidates,
    match: null,
    skip: false,
    error: null,
  };
}

const sampleOrder: TrusteeMatchVerificationListItem = {
  id: 'case-001:john doe',
  documentType: 'TRUSTEE_MATCH_VERIFICATION',
  taskType: 'trustee-match',
  caseId: '081-22-11111',
  courtId: '0881',
  status: 'pending',
  mismatchReason: 'ambiguous',
  source: 'DXTR',
  sourceTrustee: { fullName: 'John Doe' },
  affectedCaseCount: 1,
  affectedCaseIds: ['081-22-11111'],
  taskDate: '2026-01-15T10:00:00.000Z',
};

const sampleOrderDetail: EnrichedTrusteeMatchVerification = {
  id: 'case-001:john doe',
  documentType: 'TRUSTEE_MATCH_VERIFICATION',
  taskType: 'trustee-match',
  caseId: '081-22-11111',
  courtId: '0881',
  status: 'pending',
  mismatchReason: 'ambiguous',
  source: 'DXTR',
  findings: findings([janetSmith, janeSmith]),
  sourceTrustee: { fullName: 'John Doe' },
  updatedOn: '2026-01-15T10:00:00.000Z',
  updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
  createdOn: '2026-01-15T10:00:00.000Z',
  createdBy: { id: 'SYSTEM', name: 'SYSTEM' },
  taskDate: '2026-01-15T10:00:00.000Z',
  fingerprint: 'fp-abc123',
  variant: '{"firstName":"john","lastName":"doe"}',
  affectedCaseIds: ['081-22-11111'],
};

const resolvedOrder: TrusteeMatchVerificationListItem = {
  ...sampleOrder,
  status: 'approved',
  resolvedTrusteeId: 'trustee-1',
  resolvedTrusteeName: 'Jane Smith',
};

function renderWithProps(props: Partial<TrusteeMatchVerificationAccordionProps> = {}) {
  const defaultProps: TrusteeMatchVerificationAccordionProps = {
    order: sampleOrder,
    taskType,
    statusType: orderStatusType,
    fieldHeaders,
    hidden: false,
    onOrderUpdate: vi.fn(),
  };
  return render(
    <BrowserRouter>
      <TrusteeMatchVerificationAccordion {...defaultProps} {...props} />
    </BrowserRouter>,
  );
}

/**
 * Renders the accordion under a parent that applies onOrderUpdate's order to its own state, as
 * DataVerificationScreen does, so a successful approval swaps the accordion to its resolved view.
 */
function renderWithParentState() {
  function Parent() {
    const [order, setOrder] = useState<TrusteeMatchVerificationListItem>(sampleOrder);
    return (
      <TrusteeMatchVerificationAccordion
        order={order}
        taskType={taskType}
        statusType={orderStatusType}
        fieldHeaders={fieldHeaders}
        hidden={false}
        onOrderUpdate={(_alert, updated) => setOrder(updated)}
      />
    );
  }
  return render(
    <BrowserRouter>
      <Parent />
    </BrowserRouter>,
  );
}

/**
 * Renders several accordions inside an AccordionGroup, as DataVerificationScreen does, with a
 * parent that applies onOrderUpdate's order to its own list.
 */
function renderInAccordionGroup(orders: TrusteeMatchVerificationListItem[]) {
  function Parent() {
    const [list, setList] = useState(orders);
    return (
      <AccordionGroup>
        {list.map((order) => (
          <TrusteeMatchVerificationAccordion
            key={order.id}
            order={order}
            taskType={taskType}
            statusType={orderStatusType}
            fieldHeaders={fieldHeaders}
            hidden={false}
            onOrderUpdate={(_alert, updated) =>
              setList((prev) => prev.map((o) => (o.id === updated.id ? updated : o)))
            }
          />
        ))}
      </AccordionGroup>
    );
  }
  return render(
    <BrowserRouter>
      <Parent />
    </BrowserRouter>,
  );
}

function accordionButton(orderId: string) {
  return screen.getByTestId(`accordion-button-order-list-${orderId}`);
}

/** Clicks the accordion expand button for the given order id, triggering handleExpand. */
async function expandAccordion(orderId: string) {
  fireEvent.click(screen.getByTestId(`accordion-button-order-list-${orderId}`));
  await waitFor(() => {
    expect(screen.queryByText('Loading task details...')).not.toBeInTheDocument();
  });
}

/** Mocks getTrusteeMatchVerificationDetail to return the given detail, then expands. */
async function mockDetailAndExpand(detail: EnrichedTrusteeMatchVerification = sampleOrderDetail) {
  vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockResolvedValue({ data: detail } as never);
  await expandAccordion(detail.id);
}

function candidateRowHeaders() {
  return within(screen.getByTestId('trustee-comparison-table'))
    .queryAllByRole('rowheader', { hidden: true })
    .map((th) => th.textContent);
}

/**
 * Clicks the given button twice inside one act() call so React doesn't get a chance to commit
 * the first click's isProcessing update (and thus disable the button) before the second fires -
 * simulating a rapid repeat invocation reaching the handler before React commits. The
 * no-unnecessary-act rule doesn't account for this: nesting changes batching timing here.
 */
function clickTwiceInSameBatch(button: HTMLElement | null) {
  // eslint-disable-next-line testing-library/no-unnecessary-act
  act(() => {
    fireEvent.click(button!);
    fireEvent.click(button!);
  });
}

function confirmModalSubmit(orderId = sampleOrder.id) {
  return document.getElementById(`trustee-match-modal-${orderId}-submit-button`);
}

describe('TrusteeMatchVerificationAccordion', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('accordion heading', () => {
    test('shows the trustee name, date, task type, and status', () => {
      renderWithProps();

      const heading = screen.getByTestId(`accordion-heading-${sampleOrder.id}`);
      expect(heading.textContent).toContain('John Doe');
      expect(heading.textContent).toContain('01/15/2026');
      expect(heading.textContent).toContain('Trustee Identity');
      expect(heading.textContent).toContain('Pending Review');
    });

    test('labels the Subject cell with the source trustee name', () => {
      renderWithProps();

      const heading = screen.getByTestId(`accordion-heading-${sampleOrder.id}`);
      expect(within(heading).getByText('John Doe')).toHaveAttribute(
        'aria-label',
        'Subject – John Doe.',
      );
    });

    test('shows the trustee name, not the court, even when courts and courtName are provided', () => {
      renderWithProps({
        order: { ...sampleOrder, courtName: 'Direct Court Name' },
        courts: [
          {
            courtId: '0881',
            courtName: 'Southern District of New York',
            officeName: '',
            officeCode: '',
            courtDivisionCode: '081',
            courtDivisionName: 'Manhattan',
            groupDesignator: '',
            regionId: '',
            regionName: '',
          },
        ],
      });

      const heading = screen.getByTestId(`accordion-heading-${sampleOrder.id}`);
      expect(heading.textContent).toContain('John Doe');
      expect(heading.textContent).not.toContain('Direct Court Name');
      expect(heading.textContent).not.toContain('Southern District of New York');
    });

    test.each([
      { status: 'approved' as const, label: 'Verified' },
      { status: 'rejected' as const, label: 'Rejected' },
    ])('shows the "$label" status label for a $status order', ({ status, label }) => {
      renderWithProps({ order: { ...sampleOrder, status } });

      expect(screen.getByTestId(`accordion-heading-${sampleOrder.id}`).textContent).toContain(
        label,
      );
    });

    test('is not visible when hidden is true', () => {
      renderWithProps({ hidden: true });

      expect(screen.getByTestId(`accordion-heading-${sampleOrder.id}`)).not.toBeVisible();
    });

    test('renders without throwing for a caseless order (no caseId or courtId)', () => {
      renderWithProps({ order: { ...sampleOrder, caseId: undefined, courtId: undefined } });

      expect(screen.getByTestId(`accordion-heading-${sampleOrder.id}`)).toBeInTheDocument();
    });
  });

  describe('comparison table', () => {
    test('shows a "Trustee Information Received" table with the source record', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      expect(
        screen.getByRole('heading', { name: 'Trustee Information Received' }),
      ).toBeInTheDocument();
      const receivedTable = screen.getByTestId('trustee-information-received-table');
      expect(receivedTable).toHaveTextContent('John Doe');
      expect(receivedTable).toHaveTextContent('123 Main St');
      expect(receivedTable).toHaveTextContent('212-555-0100');
    });

    // Column rendering and per-candidate difference markers are TrusteeComparisonTable's own
    // concern, covered by its own test suite; this only confirms the accordion hands it the
    // pipeline-ranked candidate data.
    test('passes the pipeline-ranked candidates through to the comparison table', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      expect(candidateRowHeaders()).toEqual(['Jane Smith', 'Janet Smith']);
    });

    test('no longer shows the "Sent By Court" heading', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      const content = screen.getByTestId(`accordion-content-${sampleOrder.id}`);
      expect(content.textContent).not.toContain('Sent By Court');
    });

    test('gives the comparison table an accessible name via the Potential Matches heading', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      const heading = screen.getByRole('heading', { name: 'Potential Matches' });
      const table = screen.getByTestId('trustee-comparison-table');
      expect(heading).toHaveAttribute('id', table.getAttribute('aria-labelledby'));
    });

    test('shows a "2 matches" count under the Potential Matches heading for multiple candidates', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      expect(screen.getByText('2 matches')).toBeInTheDocument();
    });

    test('reads "CAMS Strongest Match" with no count line for a single candidate', async () => {
      const candidates = [candidate('trustee-1', 'Jane Smith', exactScores)];
      renderWithProps();
      await mockDetailAndExpand({ ...sampleOrderDetail, findings: findings(candidates) });

      expect(screen.getByRole('heading', { name: 'CAMS Strongest Match' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Potential Matches' })).not.toBeInTheDocument();
      expect(screen.queryByText('1 match')).not.toBeInTheDocument();
    });

    test('gives the comparison table an accessible name via the CAMS Strongest Match heading for a single candidate', async () => {
      const candidates = [candidate('trustee-1', 'Jane Smith', exactScores)];
      renderWithProps();
      await mockDetailAndExpand({ ...sampleOrderDetail, findings: findings(candidates) });

      const heading = screen.getByRole('heading', { name: 'CAMS Strongest Match' });
      const table = screen.getByTestId('trustee-comparison-table');
      expect(heading).toHaveAttribute('id', table.getAttribute('aria-labelledby'));
    });

    test('names the legend warning icon "warning" so screen readers do not announce "warning icon icon"', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      const legend = document.querySelector('.other-matches-subtext') as HTMLElement;
      expect(legend).not.toBeNull();
      expect(within(legend).getByRole('img', { name: 'warning' })).toBeInTheDocument();
    });

    // mismatchReason isn't read anywhere in this component or buildTrusteeComparison - it has no
    // bearing on how many candidates render. This only guards against the UI ever imposing its
    // own cap on a longer candidate list.
    test('shows more than two candidates without truncation', async () => {
      const candidates = [
        candidate('trustee-1', 'Jane Smith', exactScores),
        candidate('trustee-2', 'Janet Smith', exactScores),
        candidate('trustee-3', 'June Smith', exactScores),
      ];
      renderWithProps();
      await mockDetailAndExpand({
        ...sampleOrderDetail,
        findings: findings(candidates),
      });

      expect(candidateRowHeaders()).toEqual(['Jane Smith', 'Janet Smith', 'June Smith']);
    });

    test('shows only the source record and a search link when there are no candidates', async () => {
      renderWithProps();
      await mockDetailAndExpand({ ...sampleOrderDetail, findings: findings([]) });

      expect(screen.queryByTestId('trustee-comparison-table')).not.toBeInTheDocument();
      expect(screen.getByTestId('trustee-information-received-table')).toHaveTextContent(
        'John Doe',
      );
      expect(screen.queryByRole('heading', { name: 'Potential Matches' })).not.toBeInTheDocument();
      const searchButton = screen.getByRole('button', {
        name: /Search for a trustee/,
        hidden: true,
      });
      expect(searchButton.closest('.search-link-container')).toHaveTextContent(
        'There are no suggested matches in CAMS.',
      );
    });

    test('offers Match Trustee for each candidate of a pending task', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      expect(screen.getByTestId('approve-candidate-trustee-1')).toBeInTheDocument();
      expect(screen.getByTestId('approve-candidate-trustee-2')).toBeInTheDocument();
    });

    test('says there are no OTHER suggested matches when candidates are present', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      const searchButton = screen.getByRole('button', {
        name: /Search for a trustee/,
        hidden: true,
      });
      expect(searchButton.closest('.search-link-container')).toHaveTextContent(
        'There are no other suggested matches in CAMS.',
      );
    });

    test('keeps Match Trustee enabled when affected cases are not covered by the candidate', async () => {
      // CAMS-905 once disabled Match Trustee for uncovered cases; CAMS-956 opens an appointment
      // task for them instead, so nothing may block the action.
      renderWithProps();
      await mockDetailAndExpand({ ...sampleOrderDetail, affectedCaseIds: ['case-1', 'case-2'] });

      expect(screen.getByTestId('approve-candidate-trustee-1')).toBeEnabled();
      expect(screen.getByTestId('approve-candidate-trustee-2')).toBeEnabled();
    });

    test('gives the information received table the same col widths as the potential matches table for a pending task', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      const colClasses = (testId: string) =>
        Array.from(screen.getByTestId(testId).querySelectorAll('col')).map((col) => col.className);
      expect(colClasses('trustee-information-received-table')).toEqual(
        colClasses('trustee-comparison-table'),
      );
      expect(colClasses('trustee-information-received-table')).toContain('comparison-col-action');
    });

    test('shows no Action col in the information received table when a pending task has no candidates', async () => {
      renderWithProps();
      await mockDetailAndExpand({ ...sampleOrderDetail, findings: findings([]) });

      expect(
        screen
          .getByTestId('trustee-information-received-table')
          .querySelector('.comparison-col-action'),
      ).toBeNull();
    });

    test('shows no Action col in either table when the task is not pending', async () => {
      renderWithProps({ order: { ...sampleOrder, status: 'rejected' as const } });
      await mockDetailAndExpand({ ...sampleOrderDetail, status: 'rejected' });

      expect(candidateRowHeaders()).toEqual(['Jane Smith', 'Janet Smith']);
      expect(
        screen
          .getByTestId('trustee-information-received-table')
          .querySelector('.comparison-col-action'),
      ).toBeNull();
      expect(
        screen.getByTestId('trustee-comparison-table').querySelector('.comparison-col-action'),
      ).toBeNull();
    });

    test('does not offer Match Trustee for a task that is not pending', async () => {
      const rejected = { ...sampleOrder, status: 'rejected' as const };
      renderWithProps({ order: rejected });
      await mockDetailAndExpand({ ...sampleOrderDetail, status: 'rejected' });

      expect(screen.getByTestId('trustee-comparison-table')).toBeInTheDocument();
      expect(screen.queryByTestId('approve-candidate-trustee-1')).not.toBeInTheDocument();
    });

    test('shows an error message when loading the task details fails', async () => {
      vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockRejectedValue(
        new Error('Network error'),
      );
      renderWithProps();

      await expandAccordion(sampleOrder.id);

      expect(
        screen.getByText('Unable to load task details. Please try again.'),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('affected-cases-loading')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /22-11111/, hidden: true })).toHaveAttribute(
        'href',
        `/case-detail/${sampleOrder.caseId}`,
      );
    });

    test('shows the multi-case count from the list response when loading the task details fails', async () => {
      vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockRejectedValue(
        new Error('Network error'),
      );
      renderWithProps({ order: { ...sampleOrder, affectedCaseCount: 3 } });

      await expandAccordion(sampleOrder.id);

      await waitFor(() => {
        expect(screen.getByTestId('affected-cases').textContent).toBe('3 cases');
      });
      expect(screen.queryByTestId('affected-cases-loading')).not.toBeInTheDocument();
    });
  });

  describe('resolved task', () => {
    test('shows the resolved statement with the trustee name and case link', () => {
      renderWithProps({ order: resolvedOrder });

      const resolved = screen.getByTestId('resolved-statement');
      expect(resolved.textContent).toContain('Jane Smith');
      expect(resolved.textContent).toContain('was matched to case');
      const link = screen.getByRole('link', { name: /22-11111/, hidden: true });
      expect(link).toHaveAttribute('href', `/case-detail/${sampleOrder.caseId}`);
      expect(link).toHaveAttribute('target', '_blank');
      expect(screen.queryByTestId('candidate-info')).not.toBeInTheDocument();
    });

    test('falls back to resolvedTrusteeId when resolvedTrusteeName is absent', () => {
      renderWithProps({ order: { ...resolvedOrder, resolvedTrusteeName: undefined } });

      expect(screen.getByTestId('resolved-statement').textContent).toContain('trustee-1');
    });

    // The invariant that one of these fields is set doesn't hold at the DB layer, regardless of today's producers.
    test('renders an empty trustee name when both resolvedTrusteeName and resolvedTrusteeId are absent', () => {
      renderWithProps({
        order: {
          ...resolvedOrder,
          resolvedTrusteeName: undefined,
          resolvedTrusteeId: undefined,
          affectedCaseCount: 0,
          affectedCaseIds: [],
        },
      });

      expect(screen.getByTestId('resolved-statement').textContent).toBe(
        'Trustee  was matched. No cases affected.',
      );
    });

    test('shows case numbers from the list response without fetching detail', async () => {
      const detailSpy = vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail');
      renderWithProps({
        order: {
          ...resolvedOrder,
          affectedCaseCount: 2,
          affectedCaseIds: ['081-22-11111', '081-22-22222'],
        },
      });

      expect(screen.getByRole('link', { name: /22-11111/, hidden: true })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /22-22222/, hidden: true })).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(detailSpy).not.toHaveBeenCalled();
    });

    test('shows no case link for a resolved task with an empty affectedCaseIds snapshot', () => {
      renderWithProps({ order: { ...resolvedOrder, affectedCaseCount: 0, affectedCaseIds: [] } });

      expect(screen.getByTestId('resolved-statement').textContent).toBe(
        'Trustee Jane Smith was matched. No cases affected.',
      );
      expect(
        screen.queryByRole('link', { name: /22-11111/, hidden: true }),
      ).not.toBeInTheDocument();
    });

    test('shows the same empty-snapshot statement for a caseless resolved task', () => {
      renderWithProps({
        order: {
          ...resolvedOrder,
          caseId: undefined,
          courtId: undefined,
          affectedCaseCount: 0,
          affectedCaseIds: [],
        },
      });

      expect(screen.getByTestId('resolved-statement').textContent).toBe(
        'Trustee Jane Smith was matched. No cases affected.',
      );
    });

    test('does not move focus to the resolved statement for a task that was already approved', () => {
      renderWithProps({ order: resolvedOrder });

      expect(screen.getByTestId('resolved-statement')).not.toHaveFocus();
    });

    test('does not fetch detail when manually expanded', async () => {
      const detailSpy = vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail');
      renderWithProps({ order: resolvedOrder });

      fireEvent.click(screen.getByTestId(`accordion-button-order-list-${resolvedOrder.id}`));

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(detailSpy).not.toHaveBeenCalled();
    });
  });

  describe('inside an accordion group', () => {
    const secondOrder: TrusteeMatchVerificationListItem = { ...sampleOrder, id: 'order-2' };

    beforeEach(() => {
      vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockImplementation(
        async (id: string) => ({ data: { ...sampleOrderDetail, id } }) as never,
      );
    });

    test('expanding a second task collapses the first', async () => {
      renderInAccordionGroup([sampleOrder, secondOrder]);

      fireEvent.click(accordionButton(sampleOrder.id));
      await waitFor(() =>
        expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'true'),
      );
      fireEvent.click(accordionButton(secondOrder.id));

      await waitFor(() =>
        expect(accordionButton(secondOrder.id)).toHaveAttribute('aria-expanded', 'true'),
      );
      expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'false');
    });

    test('clicking an expanded task collapses it', async () => {
      renderInAccordionGroup([sampleOrder, secondOrder]);

      fireEvent.click(accordionButton(sampleOrder.id));
      await waitFor(() =>
        expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'true'),
      );
      fireEvent.click(accordionButton(sampleOrder.id));

      await waitFor(() =>
        expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'false'),
      );
    });

    test('still loads the task details when expanded', async () => {
      renderInAccordionGroup([sampleOrder, secondOrder]);

      fireEvent.click(accordionButton(secondOrder.id));

      await waitFor(() =>
        expect(Api2.getTrusteeMatchVerificationDetail).toHaveBeenCalledWith(secondOrder.id),
      );
    });

    test('stays expanded and focuses the resolved statement after an approval', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockResolvedValue(undefined);
      renderInAccordionGroup([sampleOrder, secondOrder]);

      fireEvent.click(accordionButton(sampleOrder.id));
      fireEvent.click(await screen.findByTestId('approve-candidate-trustee-1'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => expect(screen.getByTestId('resolved-statement')).toHaveFocus());
      expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'true');
    });
  });

  describe('lazy loading', () => {
    test('does not fetch detail on mount for a pending task', async () => {
      const detailSpy = vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail');

      renderWithProps();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(detailSpy).not.toHaveBeenCalled();
    });

    test('does not refetch detail on collapse and re-expand once it has already loaded', async () => {
      const detailSpy = vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail');
      renderWithProps();
      await mockDetailAndExpand();
      expect(detailSpy).toHaveBeenCalledTimes(1);

      fireEvent.click(accordionButton(sampleOrder.id));
      await waitFor(() =>
        expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'false'),
      );
      fireEvent.click(accordionButton(sampleOrder.id));
      await waitFor(() =>
        expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'true'),
      );

      expect(detailSpy).toHaveBeenCalledTimes(1);
    });

    test('does not refetch detail on collapse and re-expand after a failed load', async () => {
      const detailSpy = vi
        .spyOn(Api2, 'getTrusteeMatchVerificationDetail')
        .mockRejectedValue(new Error('Network error'));
      renderWithProps();
      await expandAccordion(sampleOrder.id);
      await screen.findByText('Unable to load task details. Please try again.');
      expect(detailSpy).toHaveBeenCalledTimes(1);

      fireEvent.click(accordionButton(sampleOrder.id));
      await waitFor(() =>
        expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'false'),
      );
      fireEvent.click(accordionButton(sampleOrder.id));
      await waitFor(() =>
        expect(accordionButton(sampleOrder.id)).toHaveAttribute('aria-expanded', 'true'),
      );

      // detailLoadError alone (no isLoadingDetail, no detail) must still guard fetchDetail -
      // otherwise every re-expand after a failure would retry forever.
      expect(detailSpy).toHaveBeenCalledTimes(1);
    });

    test('a same-tick double-click on the expand button starts no second fetch', () => {
      const detailSpy = vi
        .spyOn(Api2, 'getTrusteeMatchVerificationDetail')
        .mockReturnValue(new Promise(() => {}) as never);
      renderWithProps();

      // Both clicks land before React commits a re-render in response to the first, so the
      // Accordion's own uncontrolled-expanded state reads the same stale (not-yet-expanded)
      // closure for both clicks and both call onExpand - the same race already fixed for
      // TrusteeAppointmentVerificationRow's fetchDetail.
      clickTwiceInSameBatch(accordionButton(sampleOrder.id));

      expect(detailSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('approval', () => {
    test('Match Trustee opens the confirmation for the chosen candidate with the affected case count', async () => {
      // Wiring only: the modal's own rendering (hrefs, markers, sentence wording) is covered by
      // its own tests. This proves the accordion passed the chosen candidate and case count.
      renderWithProps();
      await mockDetailAndExpand({
        ...sampleOrderDetail,
        affectedCaseIds: ['081-22-11111', '081-22-22222', '081-22-33333'],
      });

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-2'));

      expect(
        within(screen.getByTestId('trustee-match-selected')).getByText('Janet Smith'),
      ).toBeInTheDocument();
      expect(screen.getByTestId(`modal-trustee-match-modal-${sampleOrder.id}`)).toHaveTextContent(
        '3',
      );
    });

    test('passes its own courts list through to the confirmation modal', async () => {
      // Wiring only: formatAppointmentLine's own fallback-order behavior is covered by
      // appointment-line.test.ts - this proves the accordion's courts prop actually reaches the
      // confirmation modal, rather than the modal silently falling back to the appointment's own
      // (possibly stale) courtName.
      vi.spyOn(Api2, 'getTrusteeAppointments').mockResolvedValue({
        data: [
          MockData.getTrusteeAppointment({
            courtId: '033',
            courtName: 'Stale Appointment-Supplied Name',
            courtDivisionName: 'Manhattan',
            chapter: '7',
            status: 'active',
          }),
        ],
      } as never);
      renderWithProps({
        courts: [
          {
            courtId: '033',
            courtDivisionCode: '033',
            courtName: 'Eastern District of New York',
            courtDivisionName: 'Manhattan',
          } as CourtDivisionDetails,
        ],
      });
      await mockDetailAndExpand();

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-2'));

      await waitFor(() => {
        const selected = screen.getByTestId('trustee-match-selected');
        expect(selected.textContent).toContain(
          'Eastern District of New York (Manhattan): Chap 7 - Active',
        );
        expect(selected.textContent).not.toContain('Stale Appointment-Supplied Name');
      });
    });

    test('passes a zero case count to the confirmation modal for a caseless task', async () => {
      // Wiring only: confirms the accordion no longer floors the case count to 1 before passing
      // it down. The modal's own zero-case sentence text is covered by its own tests.
      renderWithProps({ order: { ...sampleOrder, caseId: undefined, courtId: undefined } });
      await mockDetailAndExpand({
        ...sampleOrderDetail,
        caseId: undefined,
        courtId: undefined,
        affectedCaseIds: [],
      });

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-2'));

      expect(screen.getByTestId(`modal-trustee-match-modal-${sampleOrder.id}`)).toHaveTextContent(
        'No cases are affected yet.',
      );
    });

    test('confirming calls patchTrusteeVerificationOrderApproval with the chosen candidate', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockResolvedValue(undefined);
      renderWithProps();
      await mockDetailAndExpand();

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-2'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(Api2.patchTrusteeVerificationOrderApproval).toHaveBeenCalledWith(
          sampleOrder.id,
          'trustee-2',
          'Janet Smith',
        );
      });
    });

    test('approves the most recently previewed trustee after a cancelled preview', async () => {
      // Regression guard: a cancelled preview for one candidate must not leak into the next
      // approval, which should carry the id and name of the candidate chosen last.
      const approvalSpy = vi
        .spyOn(Api2, 'patchTrusteeVerificationOrderApproval')
        .mockResolvedValue(undefined);
      renderWithProps();
      await mockDetailAndExpand();

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      fireEvent.click(
        screen.getByTestId(`button-trustee-match-modal-${sampleOrder.id}-cancel-button`),
      );
      fireEvent.click(screen.getByTestId('approve-candidate-trustee-2'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(approvalSpy).toHaveBeenCalledTimes(1);
        expect(approvalSpy).toHaveBeenCalledWith(sampleOrder.id, 'trustee-2', 'Janet Smith');
      });
    });

    test('threads isProcessing=true into the confirmation modal while approval is in flight', async () => {
      // Wiring only: the modal's own rendering of isProcessing is covered by its own tests.
      let resolveApproval: () => void = () => {};
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockImplementation(
        () => new Promise<void>((resolve) => (resolveApproval = () => resolve())),
      );
      renderWithProps();
      await mockDetailAndExpand();

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      const modalSubmit = confirmModalSubmit();
      fireEvent.click(modalSubmit!);

      await waitFor(() => expect(modalSubmit).toBeDisabled());
      resolveApproval();
      await waitFor(() => expect(modalSubmit).not.toBeDisabled());
    });

    test('ignores a second rapid approval submit while the first is still in flight', async () => {
      let resolveApproval: () => void = () => {};
      const approvalSpy = vi
        .spyOn(Api2, 'patchTrusteeVerificationOrderApproval')
        .mockImplementation(() => new Promise<void>((resolve) => (resolveApproval = resolve)));
      renderWithProps();
      await mockDetailAndExpand();

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      clickTwiceInSameBatch(confirmModalSubmit());

      expect(approvalSpy).toHaveBeenCalledTimes(1);
      resolveApproval();
      await waitFor(() => expect(approvalSpy).toHaveBeenCalledTimes(1));
    });

    test('calls onOrderUpdate with a success alert and the approved order', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockResolvedValue(undefined);
      const onOrderUpdate = vi.fn();
      renderWithProps({ onOrderUpdate });
      await mockDetailAndExpand();

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(onOrderUpdate).toHaveBeenCalledWith(
          {
            message: 'Trustee Jane Smith matched to case 22-11111.',
            type: UswdsAlertStyle.Success,
            timeOut: 8,
          },
          {
            ...sampleOrder,
            status: 'approved',
            resolvedTrusteeId: 'trustee-1',
            resolvedTrusteeName: 'Jane Smith',
          },
        );
      });
    });

    test('moves focus to the resolved statement after a confirmed approval', async () => {
      // The Match Trustee button that opened the modal unmounts with the pending view, so
      // focus would otherwise fall to <body>.
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockResolvedValue(undefined);
      renderWithParentState();
      await mockDetailAndExpand();

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => expect(screen.getByTestId('resolved-statement')).toHaveFocus());
    });

    test('returns focus to the Match Trustee button that opened the preview after Cancel', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      const approveButton = screen.getByTestId('approve-candidate-trustee-1');
      approveButton.focus();
      fireEvent.click(approveButton);
      await waitFor(() =>
        expect(
          document.getElementById(`trustee-match-modal-${sampleOrder.id}-wrapper`),
        ).toHaveClass('is-visible'),
      );
      fireEvent.click(
        screen.getByTestId(`button-trustee-match-modal-${sampleOrder.id}-cancel-button`),
      );

      await waitFor(() => expect(approveButton).toHaveFocus());
    });

    test('reports every affected case in the success message', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockResolvedValue(undefined);
      const onOrderUpdate = vi.fn();
      const affectedCaseIds = ['081-22-11111', '081-22-22222'];
      renderWithProps({
        order: { ...sampleOrder, affectedCaseCount: 2, affectedCaseIds },
        onOrderUpdate,
      });
      await mockDetailAndExpand({ ...sampleOrderDetail, affectedCaseIds });

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(onOrderUpdate).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'Trustee Jane Smith matched to 2 cases.' }),
          expect.objectContaining({ status: 'approved' }),
        );
      });
    });

    test('reports no cases affected in the success message for a caseless task', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockResolvedValue(undefined);
      const onOrderUpdate = vi.fn();
      const order = { ...sampleOrder, caseId: undefined, courtId: undefined };
      renderWithProps({ order, onOrderUpdate });
      await mockDetailAndExpand({
        ...sampleOrderDetail,
        caseId: undefined,
        courtId: undefined,
        affectedCaseIds: [],
      });

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(onOrderUpdate).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'Trustee Jane Smith matched. No cases affected.' }),
          expect.objectContaining({ status: 'approved' }),
        );
      });
    });

    test('calls onOrderUpdate with the specific error message on failure', async () => {
      // Surfacing the caught error's own message is what lets a backend coverage rejection show
      // the user something actionable.
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockRejectedValue(
        new Error('Network error'),
      );
      const onOrderUpdate = vi.fn();
      renderWithProps({ onOrderUpdate });
      await mockDetailAndExpand();
      const confirmationWrapper = () =>
        document.getElementById(`trustee-match-modal-${sampleOrder.id}-wrapper`);

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      await waitFor(() => expect(confirmationWrapper()).toHaveClass('is-visible'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(onOrderUpdate).toHaveBeenCalledWith(
          { message: 'Network error', type: UswdsAlertStyle.Error, timeOut: 8 },
          sampleOrder,
        );
      });
      await waitFor(() => expect(confirmationWrapper()).toHaveClass('is-hidden'));
    });

    test('falls back to a generic message when the rejection is not an Error instance', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockRejectedValue('not an Error');
      const onOrderUpdate = vi.fn();
      renderWithProps({ onOrderUpdate });
      await mockDetailAndExpand();

      fireEvent.click(screen.getByTestId('approve-candidate-trustee-1'));
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(onOrderUpdate).toHaveBeenCalledWith(
          { message: 'Failed to confirm trustee match.', type: UswdsAlertStyle.Error, timeOut: 8 },
          sampleOrder,
        );
      });
    });
  });

  describe('manual trustee search flow', () => {
    const manualSearchMockData: TrusteeSearchResult[] = [
      { trusteeId: 'manual-trustee-1', name: 'Manual Match', appointments: [], matchType: 'exact' },
    ];

    function setupSearchMocks(results: TrusteeSearchResult[] = manualSearchMockData) {
      return vi.spyOn(Api2, 'searchTrustees').mockResolvedValue({ data: results });
    }

    function searchButton() {
      return screen.getByRole('button', { name: /Search for a trustee/, hidden: true });
    }

    async function openSearchModal() {
      fireEvent.click(searchButton());
      await waitFor(() => {
        const wrapper = document.getElementById(`trustee-match-modal-${sampleOrder.id}-wrapper`);
        expect(wrapper).toHaveClass('is-visible');
      });
    }

    async function selectFirstSearchResult() {
      const comboBoxId = `trustee-search-combobox-${sampleOrder.id}`;
      fireEvent.click(document.getElementById(`${comboBoxId}-expand`)!);
      fireEvent.change(
        document.getElementById(`${comboBoxId}-combo-box-input`) as HTMLInputElement,
        { target: { value: 'manual' } },
      );
      await waitFor(() => {
        expect(screen.getByTestId(`${comboBoxId}-option-item-0`)).toBeVisible();
      });
      fireEvent.click(screen.getByTestId(`${comboBoxId}-option-item-0`));

      const submitButton = screen.getByTestId(
        `button-trustee-match-modal-${sampleOrder.id}-submit-button`,
      );
      await waitFor(() => expect(submitButton).toBeEnabled());
      return submitButton;
    }

    /** Scores the manually-picked trustee: a plain success response (no findings.candidates
     * update of interest) unless a test cares about the specific scored cells. */
    function mockScoring(
      response: { data: Partial<EnrichedTrusteeMatchVerification> } = {
        data: {
          findings: {
            sourceRaw: { fullName: 'John Doe' },
            sourceNormalized: {},
            memo: {},
            candidates: [],
            match: null,
            skip: false,
            error: null,
          },
        },
      },
    ) {
      return vi
        .spyOn(Api2, 'patchTrusteeMatchManualCandidate')
        .mockResolvedValue(response as never);
    }

    /** Selects the first search result, clicks Match Trustee, and waits for the scoring call to
     * resolve and the SAME dialog to transition into its confirm phase. Also waits for the
     * confirm-phase submit button to report enabled: it's the same DOM node reused across both
     * phases, and Button.tsx only resyncs its internal disabled state via its own effect, one
     * render after the heading text itself updates - asserting on the heading alone can catch
     * that one-render-stale gap. */
    async function selectTrusteeFromSearch() {
      await openSearchModal();
      fireEvent.click(await selectFirstSearchResult());
      await waitFor(() => {
        expect(document.querySelector('.usa-modal__heading')).toHaveTextContent(
          'Confirm Trustee Match',
        );
        expect(confirmModalSubmit()).toBeEnabled();
      });
    }

    test('offers search as a button, not a link', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      expect(searchButton()).toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: /Search for a trustee/, hidden: true }),
      ).not.toBeInTheDocument();
    });

    test('clicking search opens the TrusteeSearchModal', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      await openSearchModal();

      expect(screen.getByRole('heading', { name: 'Search for Trustee' })).toBeVisible();
    });

    test('opens the search modal without throwing for a caseless pending task', async () => {
      renderWithProps({ order: { ...sampleOrder, caseId: undefined, courtId: undefined } });
      await mockDetailAndExpand({
        ...sampleOrderDetail,
        caseId: undefined,
        courtId: undefined,
        affectedCaseIds: [],
      });

      await openSearchModal();

      expect(screen.getByRole('heading', { name: 'Search for Trustee' })).toBeVisible();
    });

    test('passes the courts-matched courtId, not order.courtId, to the search modal', async () => {
      // courtDivisionCode matches sampleOrder.caseId's division ('081'); courtId deliberately
      // differs from sampleOrder.courtId ('0881') so the assertion can tell which one won.
      const matchedCourt: CourtDivisionDetails = {
        courtId: 'matched-court-id',
        courtName: 'Matched District Court',
        officeName: '',
        officeCode: '',
        courtDivisionCode: '081',
        courtDivisionName: 'Manhattan',
        groupDesignator: '',
        regionId: '',
        regionName: '',
      };
      vi.spyOn(Api2, 'getCourts').mockResolvedValue({ data: [matchedCourt] } as never);
      renderWithProps({ courts: [matchedCourt] });
      await mockDetailAndExpand();

      await openSearchModal();

      await waitFor(() => {
        const input = document.getElementById(
          `trustee-district-combobox-${sampleOrder.id}-combo-box-input`,
        ) as HTMLInputElement;
        expect(input.value).toBe('Matched District Court');
      });
    });

    test('falls back to order.courtId when no court matches by division', async () => {
      // No court in the accordion's own `courts` list matches sampleOrder.caseId's division
      // ('081'), so courtDetails is undefined and the accordion must fall back to
      // order.courtId ('0881'). The search modal does its own Api2.getCourts fetch to label
      // whatever courtId it's handed, so that fetch is mocked here with an entry matching
      // order.courtId - if the accordion wrongly passed undefined instead, this modal would
      // find no match and show no selection at all.
      const fallbackCourt: CourtDivisionDetails = {
        courtId: sampleOrder.courtId!,
        courtName: 'Fallback District Court',
        officeName: '',
        officeCode: '',
        courtDivisionCode: 'unrelated-division',
        courtDivisionName: '',
        groupDesignator: '',
        regionId: '',
        regionName: '',
      };
      vi.spyOn(Api2, 'getCourts').mockResolvedValue({ data: [fallbackCourt] } as never);
      renderWithProps({ courts: [] });
      await mockDetailAndExpand();

      await openSearchModal();

      await waitFor(() => {
        const input = document.getElementById(
          `trustee-district-combobox-${sampleOrder.id}-combo-box-input`,
        ) as HTMLInputElement;
        expect(input.value).toBe('Fallback District Court');
      });
    });

    // comparison (and so the modal's court column) is built from the fetched detail's own
    // findings - not order.sourceTrustee directly - via buildTrusteeComparison, which is already
    // exhaustively tested in trustee-comparison.test.ts. This only proves the accordion threads
    // that comparison.source through to the modal correctly.
    test("the search modal's court column shows the fetched detail's source record", async () => {
      renderWithProps();
      await mockDetailAndExpand();

      fireEvent.click(searchButton());

      await waitFor(() => {
        const details = screen.getByTestId('trustee-match-source');
        ['John Doe', '123 Main St', 'New York', 'NY', '10001', '212-555-0100'].forEach((text) =>
          expect(details.textContent).toContain(text),
        );
      });
    });

    test('does not crash the search modal when the detail has no legacy contact fields', async () => {
      renderWithProps();
      await mockDetailAndExpand({
        ...sampleOrderDetail,
        findings: { ...sampleOrderDetail.findings, sourceRaw: { fullName: 'John Doe' } },
      });

      fireEvent.click(searchButton());

      await waitFor(() => {
        expect(screen.getByTestId('trustee-match-source')).toBeInTheDocument();
      });
    });

    test('selecting a search result transitions the SAME dialog from search to Confirm Trustee Match', async () => {
      const approvalSpy = vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval');
      setupSearchMocks();
      mockScoring();
      renderWithProps();
      await mockDetailAndExpand();

      await selectTrusteeFromSearch();

      // Wiring only: this proves the selected search result (not some other trustee) reached the
      // modal. The modal's own href rendering is covered by TrusteeMatchModal.test.tsx.
      expect(
        within(screen.getByTestId('trustee-match-selected')).getByText('Manual Match'),
      ).toBeInTheDocument();
      // Still the same dialog - one wrapper, visible throughout, not closed and reopened.
      expect(document.getElementById(`trustee-match-modal-${sampleOrder.id}-wrapper`)).toHaveClass(
        'is-visible',
      );
      expect(approvalSpy).not.toHaveBeenCalled();
    });

    test('a trustee whose appointments cover none of the cases can still be selected', async () => {
      setupSearchMocks([
        {
          ...manualSearchMockData[0],
          appointments: [
            MockData.getTrusteeAppointment({ courtId: '999', divisionCode: '999', chapter: '13' }),
          ],
        },
      ]);
      mockScoring();
      renderWithProps();
      await mockDetailAndExpand();

      await selectTrusteeFromSearch();

      expect(
        within(screen.getByTestId('trustee-match-selected')).getByText('Manual Match'),
      ).toBeInTheDocument();
    });

    test("falls back to a candidate's own stored markers when scoring the manual pick fails", async () => {
      // Janet Smith (trustee-2) is already one of sampleOrderDetail's ranked candidates, with
      // doesStateMatch: fail - this proves the accordion's own comparison.candidates prop really
      // reaches the modal's fallback path (TrusteeMatchModal.test.tsx proves the fallback
      // mechanism itself against a fabricated candidates prop; this proves real wiring).
      setupSearchMocks([
        { trusteeId: 'trustee-2', name: 'Janet Smith', appointments: [], matchType: 'exact' },
      ]);
      vi.spyOn(Api2, 'patchTrusteeMatchManualCandidate').mockRejectedValue(new Error('down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      renderWithProps();
      await mockDetailAndExpand();

      await selectTrusteeFromSearch();

      const selectedColumn = screen.getByTestId('trustee-match-selected');
      expect(within(selectedColumn).getByText('Janet Smith')).toBeInTheDocument();
      expect(
        within(selectedColumn).getByRole('img', { name: 'State differs from the source record' }),
      ).toBeInTheDocument();
    });

    test('confirming a searched trustee calls the approval API and reports success', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockResolvedValue(undefined);
      setupSearchMocks();
      mockScoring();
      const onOrderUpdate = vi.fn();
      renderWithProps({ onOrderUpdate });
      await mockDetailAndExpand();

      await selectTrusteeFromSearch();
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(Api2.patchTrusteeVerificationOrderApproval).toHaveBeenCalledWith(
          sampleOrder.id,
          'manual-trustee-1',
          'Manual Match',
        );
        expect(onOrderUpdate).toHaveBeenCalledWith(
          expect.objectContaining({ type: UswdsAlertStyle.Success }),
          expect.objectContaining({
            status: 'approved',
            resolvedTrusteeId: 'manual-trustee-1',
            resolvedTrusteeName: 'Manual Match',
          }),
        );
      });
    });

    test('keeps focus in the preview when a search result opens it', async () => {
      setupSearchMocks();
      mockScoring();
      renderWithProps();
      await mockDetailAndExpand();

      searchButton().focus();
      await selectTrusteeFromSearch();

      const preview = document.getElementById(`trustee-match-modal-${sampleOrder.id}-wrapper`);
      await waitFor(() => expect(preview?.contains(document.activeElement)).toBe(true));
      expect(searchButton()).not.toHaveFocus();
    });

    test('returns focus to Search for a trustee when the search-selected preview is cancelled', async () => {
      setupSearchMocks();
      mockScoring();
      renderWithProps();
      await mockDetailAndExpand();

      searchButton().focus();
      await selectTrusteeFromSearch();
      fireEvent.click(
        screen.getByTestId(`button-trustee-match-modal-${sampleOrder.id}-cancel-button`),
      );

      await waitFor(() => expect(searchButton()).toHaveFocus());
    });

    test('moves focus to the resolved statement after a manual-match approval', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockResolvedValue(undefined);
      setupSearchMocks();
      mockScoring();
      renderWithParentState();
      await mockDetailAndExpand();

      await selectTrusteeFromSearch();
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => expect(screen.getByTestId('resolved-statement')).toHaveFocus());
    });

    test('ignores a second rapid manual-match submit while the first is still in flight', async () => {
      let resolveApproval: () => void = () => {};
      const approvalSpy = vi
        .spyOn(Api2, 'patchTrusteeVerificationOrderApproval')
        .mockImplementation(() => new Promise<void>((resolve) => (resolveApproval = resolve)));
      setupSearchMocks();
      mockScoring();
      renderWithProps();
      await mockDetailAndExpand();

      await selectTrusteeFromSearch();
      clickTwiceInSameBatch(confirmModalSubmit());

      expect(approvalSpy).toHaveBeenCalledTimes(1);
      resolveApproval();
      await waitFor(() => expect(approvalSpy).toHaveBeenCalledTimes(1));
    });

    test('a failed manual approval reports the specific error message', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockRejectedValue(
        new Error('Network error'),
      );
      setupSearchMocks();
      mockScoring();
      const onOrderUpdate = vi.fn();
      renderWithProps({ onOrderUpdate });
      await mockDetailAndExpand();

      await selectTrusteeFromSearch();
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(onOrderUpdate).toHaveBeenCalledWith(
          expect.objectContaining({ type: UswdsAlertStyle.Error, message: 'Network error' }),
          sampleOrder,
        );
      });
    });

    test('falls back to a generic message when the manual-match rejection is not an Error instance', async () => {
      vi.spyOn(Api2, 'patchTrusteeVerificationOrderApproval').mockRejectedValue('not an Error');
      setupSearchMocks();
      mockScoring();
      const onOrderUpdate = vi.fn();
      renderWithProps({ onOrderUpdate });
      await mockDetailAndExpand();

      await selectTrusteeFromSearch();
      fireEvent.click(confirmModalSubmit()!);

      await waitFor(() => {
        expect(onOrderUpdate).toHaveBeenCalledWith(
          expect.objectContaining({
            type: UswdsAlertStyle.Error,
            message: 'Failed to confirm trustee match.',
          }),
          sampleOrder,
        );
      });
    });
  });

  describe('affected case count/list display', () => {
    const threeCases = ['081-22-11111', '081-22-22222', '081-22-33333'];

    test('renders a single case link (not "1 cases") for a task affecting one case', async () => {
      renderWithProps();
      await mockDetailAndExpand();

      const problemStatement = screen
        .getByTestId(`accordion-content-${sampleOrder.id}`)
        .querySelector('.problem-statement');
      expect(problemStatement?.textContent).not.toContain('cases');
      expect(screen.getByRole('link', { name: /22-11111/, hidden: true })).toHaveAttribute(
        'href',
        `/case-detail/${sampleOrder.caseId}`,
      );
    });

    test('shows "No cases affected yet." and no case link when the live count is zero', async () => {
      renderWithProps();
      await mockDetailAndExpand({ ...sampleOrderDetail, affectedCaseIds: [] });

      const problemStatement = screen
        .getByTestId(`accordion-content-${sampleOrder.id}`)
        .querySelector('.problem-statement');
      expect(problemStatement?.textContent).toContain('No cases affected yet.');
      expect(problemStatement?.textContent).not.toContain('Affects');
      expect(
        screen.queryByRole('link', { name: /22-11111/, hidden: true }),
      ).not.toBeInTheDocument();
    });

    test('shows "No cases affected yet." for a caseless task', async () => {
      renderWithProps({ order: { ...sampleOrder, caseId: undefined, courtId: undefined } });
      await mockDetailAndExpand({
        ...sampleOrderDetail,
        caseId: undefined,
        courtId: undefined,
        affectedCaseIds: [],
      });

      const problemStatement = screen
        .getByTestId(`accordion-content-${sampleOrder.id}`)
        .querySelector('.problem-statement');
      const { sentence } = buildTrusteeExplanation(sampleOrderDetail.findings);
      expect(problemStatement?.textContent).toBe(`${sentence} No cases affected yet.`);
      expect(problemStatement?.textContent).not.toContain('Cases attach as appointments sync.');
      expect(
        screen.queryByRole('link', { name: /22-11111/, hidden: true }),
      ).not.toBeInTheDocument();
    });

    test('shows "No cases affected yet." for a caseless task even when the list response carries a stale nonzero count', async () => {
      // Caseless (no order.caseId) but affectedCaseCount is nonzero and detail never loads (fails
      // below), so affectedCaseCount falls back to this stale list-response value instead of 0.
      // Without the `!order.caseId` guard, `affectedCaseCount === 0` alone would be false here,
      // and the component would try to render a case link from `[order.caseId]` - i.e.
      // `[undefined]` - producing a broken link instead of the "no cases" message.
      vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockRejectedValue(
        new Error('Network error'),
      );
      renderWithProps({
        order: {
          ...sampleOrder,
          caseId: undefined,
          courtId: undefined,
          affectedCaseCount: 2,
        },
      });

      await expandAccordion(sampleOrder.id);

      const problemStatement = screen
        .getByTestId(`accordion-content-${sampleOrder.id}`)
        .querySelector('.problem-statement');
      expect(problemStatement?.textContent).toContain('No cases affected yet.');
      expect(problemStatement?.textContent).not.toContain('Affects');
      expect(problemStatement?.querySelector('a[href*="case-detail"]')).not.toBeInTheDocument();
    });

    test('shows no case count or links before expansion (the sentence needs findings)', () => {
      renderWithProps({
        order: { ...sampleOrder, affectedCaseCount: 3, affectedCaseIds: threeCases },
      });

      expect(screen.queryByTestId('affected-cases')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: /22-11111/, hidden: true }),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('affected-cases-loading')).toHaveTextContent('Loading…');
    });

    test('renders a link per affected case, sorted ascending, once detail loads', async () => {
      const unsorted = ['081-22-33333', '081-22-11111', '081-22-22222'];
      renderWithProps({
        order: { ...sampleOrder, affectedCaseCount: 3, affectedCaseIds: unsorted },
      });
      await mockDetailAndExpand({ ...sampleOrderDetail, affectedCaseIds: unsorted });

      const affectedCases = screen.getByTestId('affected-cases');
      expect(affectedCases.textContent).toMatch(/^3 cases:/);
      const links = within(affectedCases).getAllByRole('link', { hidden: true });
      expect(links.map((link) => link.textContent)).toEqual(['22-11111', '22-22222', '22-33333']);
    });

    test('shows only the candidate-detail spinner, not a duplicate loading line, while detail is being fetched', async () => {
      let resolveDetail: (value: { data: EnrichedTrusteeMatchVerification }) => void;
      const detailPromise = new Promise<{ data: EnrichedTrusteeMatchVerification }>((resolve) => {
        resolveDetail = resolve;
      });
      vi.spyOn(Api2, 'getTrusteeMatchVerificationDetail').mockReturnValue(detailPromise as never);
      renderWithProps();

      fireEvent.click(screen.getByTestId(`accordion-button-order-list-${sampleOrder.id}`));

      await waitFor(() => {
        // A stable, order-scoped id - not LoadingSpinner's Date.now() fallback - so two rows
        // loading in the same millisecond never collide on the same generated DOM id. Scoped
        // to this element (rather than a document-wide getByRole('status')) so the query can't
        // throw if another status region happens to render nearby.
        const spinner = screen.getByTestId(`candidate-detail-progress-${sampleOrder.id}`);
        // role="status" is LoadingSpinner's own external contract, not its internal markup -
        // this fails if the spinner graphic is ever dropped in favor of bare text.
        expect(spinner).toHaveAttribute('role', 'status');
        expect(spinner).toHaveTextContent('Loading task details...');
      });
      // The single fetch is already announced by the spinner above; a second, spinner-less
      // "Loading..." line for the same fetch would be a duplicate loading indicator.
      expect(screen.queryByTestId('affected-cases-loading')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: /22-11111/, hidden: true }),
      ).not.toBeInTheDocument();

      resolveDetail!({ data: { ...sampleOrderDetail, affectedCaseIds: threeCases } });

      await waitFor(() => {
        expect(screen.getByTestId('affected-cases').textContent).toContain('3 cases');
      });
    });

    test('does not render the case count in bold', async () => {
      renderWithProps({
        order: { ...sampleOrder, affectedCaseCount: 3, affectedCaseIds: threeCases },
      });
      await mockDetailAndExpand({ ...sampleOrderDetail, affectedCaseIds: threeCases });

      expect(screen.getByTestId('affected-cases').querySelector('strong')).not.toBeInTheDocument();
    });
  });

  describe('"Why CAMS needs you" explanation', () => {
    // Which sentence goes with which findings shape is trustee-explanation.test.ts's contract;
    // this only proves the accordion renders buildTrusteeExplanation's output.
    test('one candidate: renders its explanation sentence', async () => {
      renderWithProps();
      await mockDetailAndExpand({
        ...sampleOrderDetail,
        findings: MockData.getTrusteeMatchScenarioFindings('oneCandidateStateDiffers'),
      });

      expect(
        screen
          .getByTestId(`accordion-content-${sampleOrder.id}`)
          .querySelector('.problem-statement')?.textContent,
      ).toContain('Trustee state sent to CAMS does not exactly match a trustee in CAMS.');
    });
  });
});

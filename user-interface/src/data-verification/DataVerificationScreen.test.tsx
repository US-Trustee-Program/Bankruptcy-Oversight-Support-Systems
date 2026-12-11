import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import DataVerificationScreen, {
  TYPE_FILTER_SESSION_KEY,
  filterAndSortOrders,
} from './DataVerificationScreen';
import { BrowserRouter } from 'react-router-dom';
import {
  isTransferOrder,
  TransferOrder,
  ConsolidationOrder,
  isConsolidationOrder,
} from '@common/cams/orders';
import * as FeatureFlagHook from '@/lib/hooks/UseFeatureFlags';
import Api2 from '@/lib/models/api2';
import { TrusteeMatchVerificationListItem } from '@common/cams/trustee-match-verification';
import MockData from '@common/cams/test-utilities/mock-data';
import testingUtilities from '@/lib/testing/testing-utilities';
import { CamsRole } from '@common/cams/roles';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';
import * as transferOrderAccordionModule from './TransferOrderAccordion';
import * as consolidationOrderAccordionModule from './consolidation/ConsolidationOrderAccordion';
import * as trusteeVerificationAccordionModule from './trustee-verification/TrusteeMatchVerificationAccordion';
import * as trusteeAppointmentRowModule from './trustee-appointment-verification/TrusteeAppointmentVerificationRow';
import { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { CourtDivisionDetails } from '@common/cams/courts';
import { TrusteeAppointmentVerificationListItem } from '@common/cams/trustee-appointment-verification';

const allFlagsEnabled = {
  'transfer-orders-enabled': true,
  'consolidations-enabled': true,
  'trustee-verification-enabled': true,
};

describe('filterAndSortOrders', () => {
  test('hides every item when both the type and status filters are empty', () => {
    const pendingOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    const approvedOrder = MockData.getTransferOrder({ override: { status: 'approved' } });

    const { orderedItems, visibleItemCount } = filterAndSortOrders(
      [pendingOrder, approvedOrder],
      allFlagsEnabled,
      [],
      [],
    );

    expect(orderedItems).toHaveLength(2);
    expect(orderedItems.map((item) => item.order.id)).toEqual(
      expect.arrayContaining([pendingOrder.id, approvedOrder.id]),
    );
    expect(orderedItems.every((item) => item.isHidden)).toBe(true);
    expect(visibleItemCount).toBe(0);
  });

  test('shows items once either filter has a selection', () => {
    const pendingOrder = MockData.getTransferOrder({ override: { status: 'pending' } });

    const { orderedItems, visibleItemCount } = filterAndSortOrders(
      [pendingOrder],
      allFlagsEnabled,
      ['transfer'],
      [],
    );

    expect(orderedItems[0].isHidden).toBe(false);
    expect(visibleItemCount).toBe(1);
  });

  test('excludes trustee-match and trustee-appointment items when trustee verification is disabled', () => {
    const trusteeMatch: TrusteeMatchVerificationListItem = {
      id: 'case-001:johndoe',
      documentType: 'TRUSTEE_MATCH_VERIFICATION',
      taskType: 'trustee-match',
      caseId: '081-22-11111',
      courtId: '0881',
      status: 'pending',
      mismatchReason: 'no match',
      source: 'DXTR',
      sourceTrustee: { fullName: 'John Doe' },
      affectedCaseCount: 1,
      affectedCaseIds: ['081-22-11111'],
      taskDate: '2026-01-15T10:00:00.000Z',
    };
    const trusteeAppointment: TrusteeAppointmentVerificationListItem = {
      id: 'appointment-task-1',
      documentType: 'TRUSTEE_APPOINTMENT_VERIFICATION',
      taskType: 'trustee-appointment',
      trusteeId: 'trustee-1',
      courtId: '091',
      courtName: 'Eastern District of New York',
      divisionCode: '081',
      courtDivisionName: 'Brooklyn',
      chapter: '7',
      reason: 'no-appointment',
      status: 'pending',
      taskDate: '2026-01-15T10:00:00.000Z',
      caseCount: 1,
    };
    const transferOrder = MockData.getTransferOrder();

    const { orderedItems } = filterAndSortOrders(
      [trusteeMatch, trusteeAppointment, transferOrder],
      { ...allFlagsEnabled, 'trustee-verification-enabled': false },
      [],
      [],
    );

    expect(orderedItems.map((item) => item.order.id)).toEqual([transferOrder.id]);
  });

  function trusteeMatchItem(overrides: Partial<TrusteeMatchVerificationListItem> = {}) {
    const item: TrusteeMatchVerificationListItem = {
      id: 'case-001:johndoe',
      documentType: 'TRUSTEE_MATCH_VERIFICATION',
      taskType: 'trustee-match',
      caseId: '081-22-11111',
      courtId: '0881',
      status: 'pending',
      mismatchReason: 'no match',
      source: 'DXTR',
      sourceTrustee: { fullName: 'John Doe' },
      affectedCaseCount: 1,
      affectedCaseIds: ['081-22-11111'],
      taskDate: '2026-01-15T10:00:00.000Z',
      ...overrides,
    };
    return item;
  }

  test('sorts by taskDate ascending, with a missing taskDate sorting to the top', () => {
    const later = MockData.getTransferOrder({
      override: { taskDate: '2026-02-01T10:00:00.000Z' },
    });
    const earlier = MockData.getTransferOrder({
      override: { taskDate: '2026-01-01T10:00:00.000Z' },
    });
    const undated = MockData.getTransferOrder({ override: { taskDate: undefined } });

    const { orderedItems } = filterAndSortOrders(
      [later, earlier, undated],
      allFlagsEnabled,
      [],
      [],
    );

    expect(orderedItems.map((item) => item.order.id)).toEqual([undated.id, earlier.id, later.id]);
  });

  test('exempts trustee-match items from the status filter, unlike other order types', () => {
    const pendingMatch = trusteeMatchItem({ id: 'match-pending', status: 'pending' });
    const pendingTransfer = MockData.getTransferOrder({ override: { status: 'pending' } });

    const { orderedItems } = filterAndSortOrders(
      [pendingMatch, pendingTransfer],
      allFlagsEnabled,
      [],
      ['approved'], // Neither item's status is in this filter.
    );

    const hiddenById = new Map(orderedItems.map((item) => [item.order.id, item.isHidden]));
    expect(hiddenById.get(pendingMatch.id)).toBe(false);
    expect(hiddenById.get(pendingTransfer.id)).toBe(true);
  });

  test('counts only pending-status items in pendingItemCount, regardless of visibility', () => {
    const pending = MockData.getTransferOrder({ override: { status: 'pending' } });
    const approved = MockData.getTransferOrder({ override: { status: 'approved' } });
    const rejected = MockData.getTransferOrder({ override: { status: 'rejected' } });

    // Empty filters hide every item, but pendingItemCount counts status alone, not visibility.
    const { pendingItemCount } = filterAndSortOrders(
      [pending, approved, rejected],
      allFlagsEnabled,
      [],
      [],
    );

    expect(pendingItemCount).toBe(1);
  });
});

describe('Review Orders screen', () => {
  function setupFeatureFlags(overrides: Record<string, boolean> = {}) {
    vi.spyOn(FeatureFlagHook, 'default').mockReturnValue({
      'transfer-orders-enabled': true,
      'consolidations-enabled': true,
      'trustee-verification-enabled': false,
      ...overrides,
    });
  }

  /**
   * Mocks an order-list accordion component so that, once mounted, it fires onOrderUpdate with
   * the args getUpdateArgs returns for its order (or does nothing when getUpdateArgs returns
   * undefined) - mirroring how a real accordion raises onOrderUpdate from its own update
   * handlers, without re-implementing each accordion's own effect/mock boilerplate per test.
   */
  function mockAccordionOnOrderUpdate<
    P extends {
      onOrderUpdate: (...args: never[]) => void;
      order: { id?: string; status: string };
    },
  >(
    accordionModule: object,
    componentName: string,
    testIdPrefix: string,
    getUpdateArgs: (order: P['order']) => Parameters<P['onOrderUpdate']> | undefined,
  ) {
    const spy = vi.spyOn(accordionModule as never, componentName as never) as unknown as {
      mockImplementation: (impl: (props: P) => React.ReactElement) => void;
    };
    spy.mockImplementation((props: P) => {
      const { onOrderUpdate, order } = props;
      const updateArgs = getUpdateArgs(order);
      React.useEffect(() => {
        if (updateArgs) {
          (onOrderUpdate as (...args: unknown[]) => void)(...updateArgs);
        }
        // `updateArgs` is derived once, from the order this mock instance mounted with.
        // eslint-disable-next-line react-hooks/exhaustive-deps, @eslint-react/exhaustive-deps
      }, []);
      return <div data-testid={`${testIdPrefix}-${order.id}-${order.status}`}></div>;
    });
  }

  /**
   * Mocks an order-list accordion component so it never renders its own tree; instead it records
   * the exact props the screen passed it, keyed by order id, so a test can assert directly on
   * what the screen computed (hidden, order, taskType, ...) instead of depending on any child's
   * internal markup or test-ids. When `renderOrder` is given, each render also adds its order id
   * there, in mount order - letting a test that spans more than one mocked component type assert
   * relative sort order across them. It's a Set rather than an array so a rerender re-adding an
   * id already seen (e.g. a second commit after the data for other order types arrives
   * separately) doesn't change its position or duplicate it in the final assertion.
   */
  function mockAccordionCapturingProps<P extends { order: { id?: string }; hidden?: boolean }>(
    accordionModule: object,
    componentName: string,
    renderOrder?: Set<string>,
  ): Map<string, P> {
    const captured = new Map<string, P>();
    const spy = vi.spyOn(accordionModule as never, componentName as never) as unknown as {
      mockImplementation: (impl: (props: P) => React.ReactElement) => void;
    };
    spy.mockImplementation((props: P) => {
      captured.set(props.order.id!, props);
      renderOrder?.add(props.order.id!);
      return <></>;
    });
    return captured;
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionStorage.clear();
    testingUtilities.setUser({
      roles: [CamsRole.DataVerifier],
      offices: MOCKED_USTP_OFFICES_ARRAY,
    });
    vi.stubEnv('CAMS_USE_FAKE_API', 'true');
    vi.spyOn(Api2, 'getCourts').mockResolvedValue({ data: [] });
    vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockResolvedValue({ data: [] });
  });

  test('should sort courts by state and court before passing them to child components', async () => {
    setupFeatureFlags();
    const mockOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [mockOrder] });

    const seattle: CourtDivisionDetails = {
      officeName: 'Seattle',
      officeCode: 'USTP_CAMS_Region_18_Office_Seattle',
      courtId: '0981',
      courtName: 'Western District of Washington',
      courtDivisionCode: '981',
      courtDivisionName: 'Seattle',
      groupDesignator: 'WA',
      regionId: '18',
      regionName: 'SEATTLE',
      state: 'WA',
    };
    const montgomery: CourtDivisionDetails = {
      officeName: 'Montgomery',
      officeCode: 'USTP_CAMS_Region_7_Office_Montgomery',
      courtId: '0512',
      courtName: 'Middle District of Alabama',
      courtDivisionCode: '512',
      courtDivisionName: 'Montgomery',
      groupDesignator: 'AL',
      regionId: '7',
      regionName: 'ATLANTA',
      state: 'AL',
    };
    // Intentionally out of order (Washington before Alabama) to prove real sorting occurs.
    vi.spyOn(Api2, 'getCourts').mockResolvedValue({ data: [seattle, montgomery] });

    let capturedCourts: CourtDivisionDetails[] | undefined;
    vi.spyOn(transferOrderAccordionModule, 'TransferOrderAccordion').mockImplementation(
      (props: transferOrderAccordionModule.TransferOrderAccordionProps) => {
        capturedCourts = props.courts;
        return <></>;
      },
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(capturedCourts).toEqual([montgomery, seattle]);
    });
  });

  test('should filter on status when clicking status filter', async () => {
    setupFeatureFlags();
    const ordersResponse = {
      data: [
        MockData.getTransferOrder({ override: { status: 'approved' } }),
        MockData.getTransferOrder({ override: { status: 'pending' } }),
        MockData.getConsolidationOrder({
          override: { status: 'approved', leadCase: MockData.getCaseSummary() },
        }),
        MockData.getConsolidationOrder({
          override: { status: 'pending', leadCase: MockData.getCaseSummary() },
        }),
      ],
    };
    vi.spyOn(Api2, 'getOrders').mockResolvedValue(ordersResponse);
    const orders = ordersResponse.data;
    const approvedOrders = orders.filter((order) => order.status === 'approved');
    const pendingOrders = orders.filter((order) => order.status === 'pending');

    const transferProps =
      mockAccordionCapturingProps<transferOrderAccordionModule.TransferOrderAccordionProps>(
        transferOrderAccordionModule,
        'TransferOrderAccordion',
      );
    const consolidationProps =
      mockAccordionCapturingProps<consolidationOrderAccordionModule.ConsolidationOrderAccordionProps>(
        consolidationOrderAccordionModule,
        'ConsolidationOrderAccordion',
      );
    const hiddenOf = (id: string | undefined) =>
      (transferProps.get(id!) ?? consolidationProps.get(id!))?.hidden;

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(transferProps.size + consolidationProps.size).toBe(orders.length);
    });

    // Deselect Pending → only approved visible.
    const statusExpandBtn = document.getElementById('task-status-filter-expand');
    expect(statusExpandBtn).not.toBeNull();
    fireEvent.click(statusExpandBtn!);
    const pendingOption = screen.getByTestId('task-status-filter-option-item-0');
    fireEvent.click(pendingOption);

    await waitFor(() => {
      for (const order of approvedOrders) {
        expect(hiddenOf(order.id)).toBe(false);
      }
      for (const order of pendingOrders) {
        expect(hiddenOf(order.id)).toBe(true);
      }
    });

    // Deselect Approved, reselect Pending → only pending visible.
    const approvedOption = screen.getByTestId('task-status-filter-option-item-1');
    fireEvent.click(approvedOption);
    fireEvent.click(pendingOption);

    await waitFor(() => {
      for (const order of pendingOrders) {
        expect(hiddenOf(order.id)).toBe(false);
      }
      for (const order of approvedOrders) {
        expect(hiddenOf(order.id)).toBe(true);
      }
    });
  });

  // Full-render smoke test (transfer/consolidation family): confirms the screen actually wires a
  // real order through to a real rendered accordion end-to-end. The screen's own filter/sort/
  // visibility logic is covered elsewhere via mockAccordionCapturingProps, not here.
  test('should render a list of orders', async () => {
    setupFeatureFlags();
    const ordersResponse = {
      data: MockData.getSortedOrders(15),
    };
    vi.spyOn(Api2, 'getOrders').mockResolvedValue(ordersResponse);
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    expect(screen.getByTestId('data-verification-screen')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('accordion-group')).toBeInTheDocument();
    });

    for (const order of ordersResponse.data) {
      await waitFor(async () => {
        const heading = screen.getByTestId(`accordion-order-list-${order.id}`);
        expect(heading).toBeInTheDocument();
        expect(heading).toBeVisible();
      });
    }

    const transferOption = screen.queryByTestId('task-type-filter-option-item-0');
    expect(transferOption).toBeInTheDocument();

    const consolidationOption = screen.queryByTestId('task-type-filter-option-item-1');
    expect(consolidationOption).toBeInTheDocument();
  });

  test('should show "no tasks" alert when order list is empty', async () => {
    setupFeatureFlags();
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const spinner = document.querySelector('.loading-spinner');
      expect(spinner).not.toBeInTheDocument();
    });

    await waitFor(() => {
      const alert = screen.getByTestId('alert-no-pending-orders');
      expect(alert).toBeInTheDocument();
    });
  });

  test('should show "all cases reviewed" alert when order list does not contain pending orders', async () => {
    setupFeatureFlags();
    const ordersResponse = {
      data: [
        MockData.getTransferOrder({ override: { status: 'approved' } }),
        MockData.getConsolidationOrder({
          override: { status: 'approved', leadCase: MockData.getCaseSummary() },
        }),
      ],
    };
    vi.spyOn(Api2, 'getOrders').mockResolvedValue(ordersResponse);

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const spinner = document.querySelector('.loading-spinner');
      expect(spinner).not.toBeInTheDocument();
    });

    const expandBtn = document.querySelector('#task-type-filter-expand') as HTMLElement;
    fireEvent.click(expandBtn);
    fireEvent.click(screen.getByTestId('task-type-filter-option-item-0'));
    fireEvent.click(screen.getByTestId('task-type-filter-option-item-1'));

    await waitFor(() => {
      const alert = screen.getByTestId('alert-no-pending-orders');
      expect(alert).toBeInTheDocument();
    });
  });

  test('should show "select filters" alert when a list is empty because filters are applied', async () => {
    setupFeatureFlags();
    const ordersResponse = {
      data: [
        MockData.getTransferOrder({ override: { status: 'approved' } }),
        MockData.getTransferOrder({ override: { status: 'pending' } }),
        MockData.getConsolidationOrder({
          override: { status: 'approved', leadCase: MockData.getCaseSummary() },
        }),
        MockData.getConsolidationOrder({
          override: { status: 'pending', leadCase: MockData.getCaseSummary() },
        }),
      ],
    };
    vi.spyOn(Api2, 'getOrders').mockResolvedValue(ordersResponse);
    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );
    const loadingSpinner = document.querySelector('.loading-spinner-caption');
    await waitFor(() => {
      expect(loadingSpinner).not.toBeInTheDocument();
    });
    const statusExpandBtn = document.getElementById('task-status-filter-expand');
    expect(statusExpandBtn).not.toBeNull();
    fireEvent.click(statusExpandBtn!);
    fireEvent.click(screen.getByTestId('task-status-filter-option-item-0'));
    fireEvent.click(screen.getByTestId('task-status-filter-option-item-1'));

    await waitFor(() => {
      const alert = screen.queryByTestId('alert-too-many-filters');
      expect(alert).toBeInTheDocument();
    });

    const header = screen.queryByTestId('orders-header');
    expect(header).not.toBeInTheDocument();
  });

  test('should not show consolidation orders when consolidation feature flag is false', async () => {
    const ordersResponse = {
      data: MockData.getSortedOrders(15),
    };
    vi.spyOn(Api2, 'getOrders').mockResolvedValue(ordersResponse);
    const orders = ordersResponse.data;
    const transferOrders = orders.filter((order) => isTransferOrder(order)) as TransferOrder[];
    const consolidationOrders = orders.filter((order) =>
      isConsolidationOrder(order),
    ) as ConsolidationOrder[];

    setupFeatureFlags({ 'consolidations-enabled': false });

    const transferProps =
      mockAccordionCapturingProps<transferOrderAccordionModule.TransferOrderAccordionProps>(
        transferOrderAccordionModule,
        'TransferOrderAccordion',
      );
    const consolidationProps =
      mockAccordionCapturingProps<consolidationOrderAccordionModule.ConsolidationOrderAccordionProps>(
        consolidationOrderAccordionModule,
        'ConsolidationOrderAccordion',
      );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(transferProps.size).toBe(transferOrders.length);
    });

    const expandBtn = document.querySelector('#task-type-filter-expand') as HTMLElement;
    fireEvent.click(expandBtn);
    fireEvent.click(screen.getByTestId('task-type-filter-option-item-0'));

    for (const order of transferOrders) {
      expect(transferProps.has(order.id)).toBe(true);
    }

    // Excluded by the feature flag entirely - never passed to its accordion at all.
    expect(consolidationOrders.length).toBeGreaterThan(0);
    expect(consolidationProps.size).toBe(0);

    const transferOption = screen.queryByTestId('task-type-filter-option-item-0');
    expect(transferOption).toBeInTheDocument();

    const consolidationOption = screen.queryByTestId('task-type-filter-option-item-1');
    expect(consolidationOption).not.toBeInTheDocument();
  });

  test('should not show transfer orders when transfer feature flag is false', async () => {
    const ordersResponse = {
      data: MockData.getSortedOrders(15),
    };
    vi.spyOn(Api2, 'getOrders').mockResolvedValue(ordersResponse);
    const orders = ordersResponse.data;
    const transferOrders = orders.filter((order) => isTransferOrder(order)) as TransferOrder[];
    const consolidationOrders = orders.filter((order) =>
      isConsolidationOrder(order),
    ) as ConsolidationOrder[];

    setupFeatureFlags({ 'transfer-orders-enabled': false });

    const transferProps =
      mockAccordionCapturingProps<transferOrderAccordionModule.TransferOrderAccordionProps>(
        transferOrderAccordionModule,
        'TransferOrderAccordion',
      );
    const consolidationProps =
      mockAccordionCapturingProps<consolidationOrderAccordionModule.ConsolidationOrderAccordionProps>(
        consolidationOrderAccordionModule,
        'ConsolidationOrderAccordion',
      );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(consolidationProps.size).toBe(consolidationOrders.length);
    });

    const expandBtn = document.querySelector('#task-type-filter-expand') as HTMLElement;
    fireEvent.click(expandBtn);
    fireEvent.click(screen.getByTestId('task-type-filter-option-item-0'));

    for (const order of consolidationOrders) {
      expect(consolidationProps.has(order.id!)).toBe(true);
    }

    // Excluded by the feature flag entirely - never passed to its accordion at all.
    expect(transferOrders.length).toBeGreaterThan(0);
    expect(transferProps.size).toBe(0);

    const consolidationOption = screen.queryByTestId('task-type-filter-option-item-0');
    expect(consolidationOption).toBeInTheDocument();

    const transferOption = screen.queryByTestId('task-type-filter-option-item-1');
    expect(transferOption).not.toBeInTheDocument();
  });

  const sampleVerificationOrder: TrusteeMatchVerificationListItem = {
    id: 'case-001:johndoe',
    documentType: 'TRUSTEE_MATCH_VERIFICATION',
    taskType: 'trustee-match',
    caseId: '081-22-11111',
    courtId: '0881',
    status: 'pending',
    mismatchReason: 'no match',
    source: 'DXTR',
    sourceTrustee: { fullName: 'John Doe' },
    affectedCaseCount: 1,
    affectedCaseIds: ['081-22-11111'],
    taskDate: '2026-01-15T10:00:00.000Z',
  };

  test('should not call getTrusteeMatchVerifications when flag is off', async () => {
    setupFeatureFlags();
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
    const verificationSpy = vi.spyOn(Api2, 'getTrusteeMatchVerifications');

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(verificationSpy).not.toHaveBeenCalled();
    });
  });

  // Full-render smoke test (trustee-match family): see the comment on 'should render a list of
  // orders' above.
  test('should call getTrusteeMatchVerifications and render results when flag is on', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
    const verificationSpy = vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
      data: [sampleVerificationOrder],
    });

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const accordion = screen.getByTestId(`accordion-order-list-${sampleVerificationOrder.id}`);
      expect(accordion).toBeInTheDocument();
    });

    // Default status selections (Pending Review, Verified, Rejected) are joined
    // into the query param the API call actually receives.
    expect(verificationSpy).toHaveBeenCalledWith({ status: 'pending,approved,rejected' });
  });

  test('should call getTrusteeMatchVerifications with status: undefined when all status filters are deselected', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
    const verificationSpy = vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
      data: [],
    });

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(verificationSpy).toHaveBeenCalledWith({ status: 'pending,approved,rejected' });
    });

    const statusExpandBtn = document.getElementById('task-status-filter-expand');
    expect(statusExpandBtn).not.toBeNull();
    fireEvent.click(statusExpandBtn!);
    fireEvent.click(screen.getByTestId('task-status-filter-option-item-0'));
    fireEvent.click(screen.getByTestId('task-status-filter-option-item-1'));
    fireEvent.click(screen.getByTestId('task-status-filter-option-item-2'));

    await waitFor(() => {
      expect(verificationSpy).toHaveBeenCalledWith({ status: undefined });
    });
  });

  test('should still render orders when getTrusteeMatchVerifications API fails', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    const mockOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [mockOrder] });
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockRejectedValue(new Error('Network error'));
    const transferProps =
      mockAccordionCapturingProps<transferOrderAccordionModule.TransferOrderAccordionProps>(
        transferOrderAccordionModule,
        'TransferOrderAccordion',
      );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(transferProps.has(mockOrder.id)).toBe(true);
    });
    expect(transferProps.get(mockOrder.id)?.hidden).toBe(false);
  });

  test('should show "Trustee Match Verification" filter toggle only when flag is on', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const trusteeIdentityOption = screen.getByTestId('task-type-filter-option-item-3');
      expect(trusteeIdentityOption).toBeInTheDocument();
      expect(trusteeIdentityOption.textContent).toContain('Trustee Identity');
    });
  });

  test('should hide trustee verification accordion when filter is toggled off', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    const transferOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [transferOrder] });
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
      data: [sampleVerificationOrder],
    });
    const trusteeProps =
      mockAccordionCapturingProps<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
        trusteeVerificationAccordionModule,
        'TrusteeMatchVerificationAccordion',
      );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(trusteeProps.get(sampleVerificationOrder.id)?.hidden).toBe(false);
    });

    const expandBtn = document.querySelector('#task-type-filter-expand') as HTMLElement;
    fireEvent.click(expandBtn);
    fireEvent.click(screen.getByTestId('task-type-filter-option-item-3'));

    await waitFor(() => {
      expect(trusteeProps.get(sampleVerificationOrder.id)?.hidden).toBe(true);
    });
  });

  // The trustee-verification status-filter exemption itself is covered directly, at the pure
  // filterAndSortOrders level, by 'exempts trustee-match items from the status filter, unlike
  // other order types' above - a render-based version of this test previously lived here, but
  // once deselecting the only status hid the item, the AccordionGroup unmounted and the
  // prop-capturing mock never cleared its last-seen value, so the assertion kept passing even
  // with the exemption removed.

  test('should still render orders when getCourts API fails', async () => {
    setupFeatureFlags();
    const mockOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [mockOrder] });
    vi.spyOn(Api2, 'getCourts').mockRejectedValue(new Error('Network error'));
    const transferProps =
      mockAccordionCapturingProps<transferOrderAccordionModule.TransferOrderAccordionProps>(
        transferOrderAccordionModule,
        'TransferOrderAccordion',
      );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(transferProps.get(mockOrder.id)?.hidden).toBe(false);
    });
  });

  test('should display alert without updating order list when onOrderUpdate is called without an updated order', async () => {
    setupFeatureFlags();
    const mockOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    const mockAlertMessage = 'An error occurred.';

    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [mockOrder] });

    mockAccordionOnOrderUpdate<transferOrderAccordionModule.TransferOrderAccordionProps>(
      transferOrderAccordionModule,
      'TransferOrderAccordion',
      'mock-transfer-order',
      () => [{ message: mockAlertMessage, type: UswdsAlertStyle.Error, timeOut: 8 }],
    );

    sessionStorage.setItem(
      TYPE_FILTER_SESSION_KEY,
      JSON.stringify([{ value: 'transfer', label: 'Transfer' }]),
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const alertContainer = screen.getByTestId('alert-container-data-verification-alert');
      expect(alertContainer).toHaveClass('visible');
      expect(screen.getByTestId('alert-data-verification-alert')).toHaveTextContent(
        mockAlertMessage,
      );
    });

    // Order list is untouched: the same order, in its original status, still renders.
    expect(screen.getByTestId(`mock-transfer-order-${mockOrder.id}-pending`)).toBeInTheDocument();
  });

  test('should replace the updated order in the list when transfer onOrderUpdate is called with an updated order', async () => {
    setupFeatureFlags();
    const mockOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    const updatedOrder = { ...mockOrder, status: 'approved' as const };

    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [mockOrder] });

    mockAccordionOnOrderUpdate<transferOrderAccordionModule.TransferOrderAccordionProps>(
      transferOrderAccordionModule,
      'TransferOrderAccordion',
      'mock-transfer-order',
      (order) =>
        order.status === 'pending'
          ? [
              { message: 'Transfer order updated.', type: UswdsAlertStyle.Success, timeOut: 8 },
              updatedOrder,
            ]
          : undefined,
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId(`mock-transfer-order-${mockOrder.id}-pending`),
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId(`mock-transfer-order-${updatedOrder.id}-approved`),
      ).toBeInTheDocument();
    });
  });

  test('should leave other orders untouched when transfer onOrderUpdate is called with an updated order', async () => {
    setupFeatureFlags();
    const mockOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    const otherOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
    const updatedOrder = { ...mockOrder, status: 'approved' as const };

    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [mockOrder, otherOrder] });

    mockAccordionOnOrderUpdate<transferOrderAccordionModule.TransferOrderAccordionProps>(
      transferOrderAccordionModule,
      'TransferOrderAccordion',
      'mock-transfer-order',
      (order) =>
        order.id === mockOrder.id && order.status === 'pending'
          ? [
              { message: 'Transfer order updated.', type: UswdsAlertStyle.Success, timeOut: 8 },
              updatedOrder,
            ]
          : undefined,
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByTestId(`mock-transfer-order-${updatedOrder.id}-approved`),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId(`mock-transfer-order-${otherOrder.id}-pending`),
      ).toBeInTheDocument();
    });
  });

  test('should render permission invalid error when DataVerifier is not found in user roles', async () => {
    testingUtilities.setUserWithRoles([]);
    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    expect(screen.getByTestId('alert-container-forbidden-alert')).toBeInTheDocument();
  });

  test('should show no-office message when user has DataVerifier role but no offices assigned', () => {
    testingUtilities.setUser({ roles: [CamsRole.DataVerifier], offices: [] });
    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    expect(screen.getByTestId('alert-container-no-office')).toBeInTheDocument();
  });

  test('should sort trustee verification orders by taskDate', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });

    const firstVerification: TrusteeMatchVerificationListItem = {
      ...sampleVerificationOrder,
      id: 'verification-1',
      taskDate: '2026-01-10T10:00:00.000Z',
    };
    const secondVerification: TrusteeMatchVerificationListItem = {
      ...sampleVerificationOrder,
      id: 'verification-2',
      taskDate: '2026-01-20T10:00:00.000Z',
    };
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
      data: [secondVerification, firstVerification],
    });
    const renderOrder = new Set<string>();
    mockAccordionCapturingProps<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
      trusteeVerificationAccordionModule,
      'TrusteeMatchVerificationAccordion',
      renderOrder,
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    // Earlier taskDate renders (and so sorts) before later taskDate.
    await waitFor(() => {
      expect([...renderOrder]).toEqual([firstVerification.id, secondVerification.id]);
    });
  });

  test('should render and sort a verification order with no taskDate to the top', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });

    const verificationWithoutTaskDate: TrusteeMatchVerificationListItem = {
      ...sampleVerificationOrder,
      id: 'verification-no-taskdate',
      taskDate: undefined,
    };
    const verificationWithTaskDate: TrusteeMatchVerificationListItem = {
      ...sampleVerificationOrder,
      id: 'verification-with-taskdate',
      taskDate: '2026-01-10T10:00:00.000Z',
    };
    // API returns dated record first; missing-date record should sort to top
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
      data: [verificationWithTaskDate, verificationWithoutTaskDate],
    });
    const renderOrder = new Set<string>();
    mockAccordionCapturingProps<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
      trusteeVerificationAccordionModule,
      'TrusteeMatchVerificationAccordion',
      renderOrder,
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    // Missing taskDate sorts to top (MISSING_TASK_DATE_SORT_KEY = '' < any ISO date).
    await waitFor(() => {
      expect([...renderOrder]).toEqual([
        verificationWithoutTaskDate.id,
        verificationWithTaskDate.id,
      ]);
    });
  });

  test('falls back to an empty list, not a stuck loading state, when getOrders fails', async () => {
    setupFeatureFlags();
    const mock = vi.spyOn(Api2, 'getOrders');
    mock.mockRejectedValue(new Error('Network error'));

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    // The catch sets orders to [] and lets the rest of the load (courts, isOrderListLoading)
    // continue, rather than leaving the screen stuck on the spinner - distinct from the
    // already-empty-API-response case covered by 'should show "no tasks" alert...' above.
    await waitFor(() => {
      expect(document.querySelector('.loading-spinner')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('alert-task-load-failed')).toHaveTextContent(
      'Unable to load transfers and consolidations. Try again later.',
    );
    expect(screen.queryByTestId('alert-no-pending-orders')).not.toBeInTheDocument();
  });

  test('should filter on type when clicking type filter', async () => {
    setupFeatureFlags();
    const ordersResponse = {
      data: MockData.getSortedOrders(15),
    };
    vi.spyOn(Api2, 'getOrders').mockResolvedValue(ordersResponse);
    const orders = ordersResponse.data;
    const transferOrders = orders.filter((order) => isTransferOrder(order)) as TransferOrder[];
    const consolidationOrders = orders.filter((order) =>
      isConsolidationOrder(order),
    ) as ConsolidationOrder[];

    const transferProps =
      mockAccordionCapturingProps<transferOrderAccordionModule.TransferOrderAccordionProps>(
        transferOrderAccordionModule,
        'TransferOrderAccordion',
      );
    const consolidationProps =
      mockAccordionCapturingProps<consolidationOrderAccordionModule.ConsolidationOrderAccordionProps>(
        consolidationOrderAccordionModule,
        'ConsolidationOrderAccordion',
      );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(transferProps.size + consolidationProps.size).toBe(orders.length);
    });

    // Deselect Consolidation → only transfers visible.
    const expandBtn = document.querySelector('#task-type-filter-expand') as HTMLElement;
    fireEvent.click(expandBtn);
    const consolidationOption = screen.getByTestId('task-type-filter-option-item-0');
    fireEvent.click(consolidationOption);

    await waitFor(() => {
      for (const order of transferOrders) {
        expect(transferProps.get(order.id)?.hidden).toBe(false);
      }
      for (const order of consolidationOrders) {
        expect(consolidationProps.get(order.id!)?.hidden).toBe(true);
      }
    });

    // Deselect Transfer, reselect Consolidation → only consolidations visible.
    const transferOption = screen.getByTestId('task-type-filter-option-item-1');
    fireEvent.click(transferOption);
    fireEvent.click(consolidationOption);

    await waitFor(() => {
      for (const order of consolidationOrders) {
        expect(consolidationProps.get(order.id!)?.hidden).toBe(false);
      }
      for (const order of transferOrders) {
        expect(transferProps.get(order.id)?.hidden).toBe(true);
      }
    });
  });

  test('should show alert when trustee verification onOrderUpdate is called', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    const mockAlertMessage = 'Trustee match confirmed.';

    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
      data: [sampleVerificationOrder],
    });

    const updatedOrder: TrusteeMatchVerificationListItem = {
      ...sampleVerificationOrder,
      status: 'approved',
    };

    mockAccordionOnOrderUpdate<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
      trusteeVerificationAccordionModule,
      'TrusteeMatchVerificationAccordion',
      'mock-trustee-verification',
      () => [
        { message: mockAlertMessage, type: UswdsAlertStyle.Success, timeOut: 8 },
        updatedOrder,
      ],
    );

    sessionStorage.setItem(
      TYPE_FILTER_SESSION_KEY,
      JSON.stringify([{ value: 'trustee-match', label: 'Trustee Mismatch' }]),
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const alertContainer = screen.getByTestId('alert-container-data-verification-alert');
      expect(alertContainer).toHaveClass('visible');
      expect(screen.getByTestId('alert-data-verification-alert')).toHaveTextContent(
        mockAlertMessage,
      );
    });

    // Verification state actually updated, not just the alert fired.
    expect(
      screen.getByTestId(`mock-trustee-verification-${sampleVerificationOrder.id}-approved`),
    ).toBeInTheDocument();
  });

  test('should leave other trustee verifications untouched when onOrderUpdate is called', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    const otherVerification: TrusteeMatchVerificationListItem = {
      ...sampleVerificationOrder,
      id: 'case-002:janedoe',
    };
    const updatedOrder: TrusteeMatchVerificationListItem = {
      ...sampleVerificationOrder,
      status: 'approved',
    };

    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
      data: [sampleVerificationOrder, otherVerification],
    });

    mockAccordionOnOrderUpdate<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
      trusteeVerificationAccordionModule,
      'TrusteeMatchVerificationAccordion',
      'mock-trustee-verification',
      (order) =>
        order.id === sampleVerificationOrder.id
          ? [
              { message: 'Trustee match confirmed.', type: UswdsAlertStyle.Success, timeOut: 8 },
              updatedOrder,
            ]
          : undefined,
    );

    sessionStorage.setItem(
      TYPE_FILTER_SESSION_KEY,
      JSON.stringify([{ value: 'trustee-match', label: 'Trustee Mismatch' }]),
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByTestId(`mock-trustee-verification-${sampleVerificationOrder.id}-approved`),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId(`mock-trustee-verification-${otherVerification.id}-pending`),
      ).toBeInTheDocument();
    });
  });

  test('should replace the deleted order with the new orders when consolidation onOrderUpdate is called', async () => {
    setupFeatureFlags();
    const deletedOrder = MockData.getConsolidationOrder({
      override: { status: 'pending', leadCase: MockData.getCaseSummary() },
    });
    const newOrder = MockData.getConsolidationOrder({
      override: { status: 'approved', leadCase: MockData.getCaseSummary() },
    });

    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [deletedOrder] });

    mockAccordionOnOrderUpdate<consolidationOrderAccordionModule.ConsolidationOrderAccordionProps>(
      consolidationOrderAccordionModule,
      'ConsolidationOrderAccordion',
      'mock-consolidation-order',
      (order) =>
        order.id === deletedOrder.id
          ? [
              {
                message: 'Consolidation order updated.',
                type: UswdsAlertStyle.Success,
                timeOut: 8,
              },
              [newOrder],
              deletedOrder,
            ]
          : undefined,
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId(`mock-consolidation-order-${deletedOrder.id}-pending`),
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId(`mock-consolidation-order-${newOrder.id}-approved`),
      ).toBeInTheDocument();
    });
  });

  test('should display alert without updating order list when consolidation onOrderUpdate is called with only alert details', async () => {
    setupFeatureFlags();
    const existingOrder = MockData.getConsolidationOrder({
      override: { status: 'pending', leadCase: MockData.getCaseSummary() },
    });
    const mockAlertMessage = 'An error occurred processing the consolidation.';

    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [existingOrder] });

    mockAccordionOnOrderUpdate<consolidationOrderAccordionModule.ConsolidationOrderAccordionProps>(
      consolidationOrderAccordionModule,
      'ConsolidationOrderAccordion',
      'mock-consolidation-order',
      () => [{ message: mockAlertMessage, type: UswdsAlertStyle.Error, timeOut: 8 }],
    );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const alertContainer = screen.getByTestId('alert-container-data-verification-alert');
      expect(alertContainer).toHaveClass('visible');
      expect(screen.getByTestId('alert-data-verification-alert')).toHaveTextContent(
        mockAlertMessage,
      );
    });

    // Order list is untouched: the same order, in its original status, still renders.
    expect(
      screen.getByTestId(`mock-consolidation-order-${existingOrder.id}-pending`),
    ).toBeInTheDocument();
  });

  test('should not render a region heading, and should label the task list for screen readers', async () => {
    setupFeatureFlags();
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [MockData.getTransferOrder()] });

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('accordion-group')).toBeInTheDocument();
    });

    expect(screen.queryByText('Region 02')).not.toBeInTheDocument();
    expect(screen.queryByText(/Region/i)).not.toBeInTheDocument();
    const srOnlyHeading = screen.getByRole('heading', { level: 2 });
    expect(srOnlyHeading).toHaveClass('usa-sr-only');
    expect(srOnlyHeading.textContent).not.toMatch(/Region/i);
  });

  test('should render "Task Type" as the first column header and "Subject" (not "Court District")', async () => {
    setupFeatureFlags();
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [MockData.getTransferOrder()] });

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const header = screen.getByTestId('orders-header');
      expect(header.textContent).toContain('Subject');
      expect(header.textContent).not.toContain('Court District');
      expect(header.textContent?.indexOf('Task Type')).toBe(0);
    });
  });

  test('should list task type filter options alphabetically with no "Trustee Mismatch"', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    await waitFor(() => {
      const consolidationOption = screen.getByTestId('task-type-filter-option-item-0');
      const transferOption = screen.getByTestId('task-type-filter-option-item-1');
      const appointmentOption = screen.getByTestId('task-type-filter-option-item-2');
      const trusteeOption = screen.getByTestId('task-type-filter-option-item-3');
      expect(consolidationOption.textContent).toContain('Consolidation');
      expect(transferOption.textContent).toContain('Transfer');
      expect(appointmentOption.textContent).toContain('Trustee Appointment');
      expect(trusteeOption.textContent).toContain('Trustee Identity');
      expect(screen.queryByText('Trustee Mismatch')).not.toBeInTheDocument();
    });
  });

  test('should re-derive a stale session-stored "Trustee Mismatch" filter label as "Trustee Identity"', async () => {
    setupFeatureFlags({ 'trustee-verification-enabled': true });
    vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
    vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
      data: [sampleVerificationOrder],
    });

    sessionStorage.setItem(
      TYPE_FILTER_SESSION_KEY,
      JSON.stringify([{ value: 'trustee-match', label: 'Trustee Mismatch' }]),
    );
    const trusteeProps =
      mockAccordionCapturingProps<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
        trusteeVerificationAccordionModule,
        'TrusteeMatchVerificationAccordion',
      );

    render(
      <BrowserRouter>
        <DataVerificationScreen />
      </BrowserRouter>,
    );

    // The stale-labeled selection still matches 'trustee-match' by value, so the item stays shown.
    await waitFor(() => {
      expect(trusteeProps.get(sampleVerificationOrder.id)?.hidden).toBe(false);
    });

    await waitFor(() => {
      expect(screen.getByDisplayValue('Trustee Identity')).toBeInTheDocument();
    });
    expect(screen.queryByText('Trustee Mismatch')).not.toBeInTheDocument();
  });

  describe('trustee appointment tasks (CAMS-956)', () => {
    const appointmentTask: TrusteeAppointmentVerificationListItem = {
      id: 'appointment-task-1',
      documentType: 'TRUSTEE_APPOINTMENT_VERIFICATION',
      taskType: 'trustee-appointment',
      trusteeId: 'trustee-1',
      courtId: '091',
      courtName: 'Eastern District of New York',
      divisionCode: '081',
      courtDivisionName: 'Brooklyn',
      chapter: '7',
      reason: 'no-appointment',
      status: 'pending',
      taskDate: '2026-01-15T10:00:00.000Z',
      caseCount: 1,
    };
    const rowTestId = `accordion-heading-${appointmentTask.id}`;

    function renderScreen() {
      render(
        <BrowserRouter>
          <DataVerificationScreen />
        </BrowserRouter>,
      );
    }

    test('an update from an appointment task replaces its row and shows the alert at the top of the screen', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      const otherTask: TrusteeAppointmentVerificationListItem = {
        ...appointmentTask,
        id: 'appointment-task-2',
      };
      const message = "Trustee Jane Smith's appointment verified for 3 cases.";
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockResolvedValue({
        data: [appointmentTask, otherTask],
      });
      mockAccordionOnOrderUpdate<trusteeAppointmentRowModule.TrusteeAppointmentVerificationRowProps>(
        trusteeAppointmentRowModule,
        'TrusteeAppointmentVerificationRow',
        'mock-trustee-appointment',
        (order) =>
          order.id === appointmentTask.id && order.status === 'pending'
            ? [
                { message, type: UswdsAlertStyle.Success, timeOut: 8 },
                { ...appointmentTask, status: 'approved' },
              ]
            : undefined,
      );

      renderScreen();

      await waitFor(() => {
        expect(screen.getByTestId('alert-container-data-verification-alert')).toHaveClass(
          'visible',
        );
      });
      expect(screen.getByTestId('alert-data-verification-alert')).toHaveTextContent(message);
      expect(
        screen.getByTestId(`mock-trustee-appointment-${appointmentTask.id}-approved`),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId(`mock-trustee-appointment-${otherTask.id}-pending`),
      ).toBeInTheDocument();
    });

    // Full-render smoke test (trustee-appointment family): see the comment on 'should render a
    // list of orders' near the top of this file.
    test('lists each open appointment task as a row in the queue', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockResolvedValue({
        data: [appointmentTask],
      });

      renderScreen();

      expect(await screen.findByTestId(rowTestId)).toBeVisible();
    });

    test('neither fetches nor shows appointment tasks when trustee verification is off', async () => {
      setupFeatureFlags();
      const transferOrder = MockData.getTransferOrder({ override: { status: 'pending' } });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [transferOrder] });
      const appointmentSpy = vi
        .spyOn(Api2, 'getTrusteeAppointmentVerifications')
        .mockResolvedValue({ data: [appointmentTask] });
      const transferProps =
        mockAccordionCapturingProps<transferOrderAccordionModule.TransferOrderAccordionProps>(
          transferOrderAccordionModule,
          'TransferOrderAccordion',
        );
      const appointmentProps =
        mockAccordionCapturingProps<trusteeAppointmentRowModule.TrusteeAppointmentVerificationRowProps>(
          trusteeAppointmentRowModule,
          'TrusteeAppointmentVerificationRow',
        );

      renderScreen();

      await waitFor(() => {
        expect(transferProps.has(transferOrder.id)).toBe(true);
      });
      expect(appointmentSpy).not.toHaveBeenCalled();
      expect(appointmentProps.size).toBe(0);
    });

    test('the task type filter hides appointment tasks when "Trustee Appointment" is deselected', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
        data: [sampleVerificationOrder],
      });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockResolvedValue({
        data: [appointmentTask],
      });
      const appointmentProps =
        mockAccordionCapturingProps<trusteeAppointmentRowModule.TrusteeAppointmentVerificationRowProps>(
          trusteeAppointmentRowModule,
          'TrusteeAppointmentVerificationRow',
        );
      const trusteeProps =
        mockAccordionCapturingProps<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
          trusteeVerificationAccordionModule,
          'TrusteeMatchVerificationAccordion',
        );

      renderScreen();

      await waitFor(() => {
        expect(appointmentProps.get(appointmentTask.id)?.hidden).toBe(false);
      });
      fireEvent.click(document.querySelector('#task-type-filter-expand') as HTMLElement);
      const appointmentOption = screen.getByTestId('task-type-filter-option-item-2');
      expect(appointmentOption).toHaveTextContent('Trustee Appointment');
      fireEvent.click(appointmentOption);

      await waitFor(() => {
        expect(appointmentProps.get(appointmentTask.id)?.hidden).toBe(true);
      });
      expect(trusteeProps.get(sampleVerificationOrder.id)?.hidden).toBe(false);
    });

    test('sorts appointment tasks among the other task types by task date', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      const later: TrusteeMatchVerificationListItem = {
        ...sampleVerificationOrder,
        id: 'identity-later',
        taskDate: '2026-02-01T10:00:00.000Z',
      };
      const earlier: TrusteeMatchVerificationListItem = {
        ...sampleVerificationOrder,
        id: 'identity-earlier',
        taskDate: '2026-01-01T10:00:00.000Z',
      };
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [later, earlier] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockResolvedValue({
        data: [appointmentTask], // 2026-01-15, between the two
      });
      // One shared set: both mocked component types add to it in mount order, so the assertion
      // can check their relative order even though they're different components.
      const renderOrder = new Set<string>();
      mockAccordionCapturingProps<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
        trusteeVerificationAccordionModule,
        'TrusteeMatchVerificationAccordion',
        renderOrder,
      );
      mockAccordionCapturingProps<trusteeAppointmentRowModule.TrusteeAppointmentVerificationRowProps>(
        trusteeAppointmentRowModule,
        'TrusteeAppointmentVerificationRow',
        renderOrder,
      );

      renderScreen();

      await waitFor(() => {
        expect([...renderOrder]).toEqual([earlier.id, appointmentTask.id, later.id]);
      });
    });

    test('the status filter applies to appointment tasks', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
        data: [sampleVerificationOrder],
      });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockResolvedValue({
        data: [appointmentTask], // status: 'pending'
      });
      const appointmentProps =
        mockAccordionCapturingProps<trusteeAppointmentRowModule.TrusteeAppointmentVerificationRowProps>(
          trusteeAppointmentRowModule,
          'TrusteeAppointmentVerificationRow',
        );

      renderScreen();

      await waitFor(() => {
        expect(appointmentProps.get(appointmentTask.id)?.hidden).toBe(false);
      });
      fireEvent.click(document.getElementById('task-status-filter-expand')!);
      fireEvent.click(screen.getByTestId('task-status-filter-option-item-0')); // Pending Review

      await waitFor(() => {
        expect(appointmentProps.get(appointmentTask.id)?.hidden).toBe(true);
      });
    });

    test('fetches appointment tasks for the selected statuses', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      const appointmentSpy = vi
        .spyOn(Api2, 'getTrusteeAppointmentVerifications')
        .mockResolvedValue({ data: [] });

      renderScreen();

      await waitFor(() => {
        expect(appointmentSpy).toHaveBeenCalledWith({ status: 'pending,approved,rejected' });
      });
    });

    test('refetches appointment tasks when the status filter changes', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      const appointmentSpy = vi
        .spyOn(Api2, 'getTrusteeAppointmentVerifications')
        .mockResolvedValue({ data: [] });

      renderScreen();
      await waitFor(() => {
        expect(appointmentSpy).toHaveBeenCalledWith({ status: 'pending,approved,rejected' });
      });

      fireEvent.click(document.getElementById('task-status-filter-expand')!);
      fireEvent.click(screen.getByTestId('task-status-filter-option-item-0')); // Pending Review

      await waitFor(() => {
        expect(appointmentSpy).toHaveBeenLastCalledWith({ status: 'approved,rejected' });
      });
    });

    test('lists a verified appointment task when Verified is the only status selected', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      const verifiedTask: TrusteeAppointmentVerificationListItem = {
        ...appointmentTask,
        id: 'appointment-task-verified',
        status: 'approved',
      };
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockImplementation(async (params) => {
        const statuses = params?.status?.split(',') ?? ['pending'];
        return {
          data: [appointmentTask, verifiedTask].filter((task) => statuses.includes(task.status)),
        };
      });
      const appointmentProps =
        mockAccordionCapturingProps<trusteeAppointmentRowModule.TrusteeAppointmentVerificationRowProps>(
          trusteeAppointmentRowModule,
          'TrusteeAppointmentVerificationRow',
        );

      renderScreen();
      await waitFor(() => {
        expect(appointmentProps.has(appointmentTask.id)).toBe(true);
      });
      fireEvent.click(document.getElementById('task-status-filter-expand')!);
      fireEvent.click(screen.getByTestId('task-status-filter-option-item-0')); // Pending Review
      fireEvent.click(screen.getByTestId('task-status-filter-option-item-2')); // Rejected

      await waitFor(() => {
        expect(appointmentProps.get(verifiedTask.id)?.hidden).toBe(false);
      });
    });

    test('still shows the other tasks when appointment tasks fail to load', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({
        data: [sampleVerificationOrder],
      });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockRejectedValue(
        new Error('Network error'),
      );
      const trusteeProps =
        mockAccordionCapturingProps<trusteeVerificationAccordionModule.TrusteeMatchVerificationAccordionProps>(
          trusteeVerificationAccordionModule,
          'TrusteeMatchVerificationAccordion',
        );
      const appointmentProps =
        mockAccordionCapturingProps<trusteeAppointmentRowModule.TrusteeAppointmentVerificationRowProps>(
          trusteeAppointmentRowModule,
          'TrusteeAppointmentVerificationRow',
        );

      renderScreen();

      await waitFor(() => {
        expect(trusteeProps.get(sampleVerificationOrder.id)?.hidden).toBe(false);
      });
      expect(appointmentProps.size).toBe(0);
    });

    test('shows an error alert when appointment tasks fail to load', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockRejectedValue(
        new Error('Network error'),
      );

      renderScreen();

      const alert = await screen.findByTestId('alert-task-load-failed');
      expect(alert).toBeInTheDocument();
      expect(alert).toHaveTextContent('Unable to load trustee appointments. Try again later.');
      expect(screen.queryByTestId('alert-no-pending-orders')).not.toBeInTheDocument();
    });

    test('does not show the load-failed alert when appointment tasks load', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      const task: TrusteeAppointmentVerificationListItem = {
        id: 'appointment-task-loaded',
        documentType: 'TRUSTEE_APPOINTMENT_VERIFICATION',
        taskType: 'trustee-appointment',
        trusteeId: 'trustee-1',
        courtId: '091',
        divisionCode: '081',
        chapter: '7',
        reason: 'no-appointment',
        status: 'pending',
        taskDate: '2026-01-15T10:00:00.000Z',
        caseCount: 1,
      };
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockResolvedValue({ data: [task] });
      const appointmentProps =
        mockAccordionCapturingProps<trusteeAppointmentRowModule.TrusteeAppointmentVerificationRowProps>(
          trusteeAppointmentRowModule,
          'TrusteeAppointmentVerificationRow',
        );

      renderScreen();

      await waitFor(() => {
        expect(appointmentProps.has(task.id)).toBe(true);
      });
      expect(screen.queryByTestId('alert-task-load-failed')).not.toBeInTheDocument();
    });

    test('clears the load-failed alert after a successful reload', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications')
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValue({ data: [] });

      renderScreen();

      expect(await screen.findByTestId('alert-task-load-failed')).toBeInTheDocument();

      fireEvent.click(document.getElementById('task-status-filter-expand')!);
      fireEvent.click(screen.getByTestId('task-status-filter-option-item-0'));

      await waitFor(() => {
        expect(screen.queryByTestId('alert-task-load-failed')).not.toBeInTheDocument();
      });
    });

    test('shows the load-failed alert while the courts request is still pending', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockRejectedValue(new Error('Network error'));
      vi.spyOn(Api2, 'getCourts').mockReturnValue(new Promise(() => {}) as never);
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockResolvedValue({ data: [] });

      renderScreen();

      expect(await screen.findByTestId('alert-task-load-failed')).toHaveTextContent(
        'Unable to load transfers and consolidations. Try again later.',
      );
      expect(document.querySelector('.loading-spinner')).not.toBeInTheDocument();
    });

    test('names every task type that failed to load', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockRejectedValue(new Error('Network error'));
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockRejectedValue(
        new Error('Network error'),
      );

      renderScreen();

      const alert = await screen.findByTestId('alert-task-load-failed');
      expect(alert).toHaveTextContent(
        'Unable to load transfers, consolidations, and trustee appointments. Try again later.',
      );
    });

    test('joins two failed task types with "and"', async () => {
      setupFeatureFlags({ 'trustee-verification-enabled': true });
      vi.spyOn(Api2, 'getOrders').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockRejectedValue(new Error('Network error'));
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockRejectedValue(
        new Error('Network error'),
      );

      renderScreen();

      const alert = await screen.findByTestId('alert-task-load-failed');
      expect(alert).toHaveTextContent(
        'Unable to load trustee identities and trustee appointments. Try again later.',
      );
    });

    test('does not name a failed task type whose feature flag is off', async () => {
      setupFeatureFlags({
        'transfer-orders-enabled': false,
        'consolidations-enabled': false,
        'trustee-verification-enabled': true,
      });
      vi.spyOn(Api2, 'getOrders').mockRejectedValue(new Error('Network error'));
      vi.spyOn(Api2, 'getTrusteeMatchVerifications').mockResolvedValue({ data: [] });
      vi.spyOn(Api2, 'getTrusteeAppointmentVerifications').mockRejectedValue(
        new Error('Network error'),
      );

      renderScreen();

      const alert = await screen.findByTestId('alert-task-load-failed');
      expect(alert).toHaveTextContent('Unable to load trustee appointments. Try again later.');
      expect(alert).not.toHaveTextContent('transfers');
    });
  });
});

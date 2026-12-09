import './DataVerificationScreen.scss';
import { useEffect, useMemo, useRef, useState } from 'react';
import ComboBox, { ComboOption } from '@/lib/components/combobox/ComboBox';
import { useSessionState } from '@/lib/hooks/UseSessionState';
import { AccordionGroup } from '@/lib/components/uswds/Accordion';
import { TransferOrderAccordion } from './TransferOrderAccordion';
import Alert, { AlertDetails, AlertRefType, UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import { taskType, orderStatusType } from '@/lib/utils/labels';
import { ConsolidationOrderAccordion } from './consolidation/ConsolidationOrderAccordion';
import { ConsolidationOrder, Order, OrderStatus, TransferOrder } from '@common/cams/orders';
import {
  DataVerificationItem,
  DataVerificationItemType,
  isConsolidationOrder,
  isTransferOrder,
  isTrusteeAppointmentVerification,
  isTrusteeMatchVerification,
} from '@common/cams/data-verification';
import { CourtDivisionDetails } from '@common/cams/courts';
import useFeatureFlags, {
  CONSOLIDATIONS_ENABLED,
  TRANSFER_ORDERS_ENABLED,
  TRUSTEE_VERIFICATION_ENABLED,
} from '../lib/hooks/UseFeatureFlags';
import { FeatureFlagSet } from '@common/feature-flags';
import { TrusteeMatchVerificationListItem } from '@common/cams/trustee-match-verification';
import { TrusteeMatchVerificationAccordion } from './trustee-verification/TrusteeMatchVerificationAccordion';
import { TrusteeAppointmentVerificationListItem } from '@common/cams/trustee-appointment-verification';
import { TrusteeAppointmentVerificationRow } from './trustee-appointment-verification/TrusteeAppointmentVerificationRow';
import { sortByDate } from '@/lib/utils/datetime';
import Api2 from '@/lib/models/api2';
import DocumentTitle from '@/lib/components/cams/DocumentTitle/DocumentTitle';
import { MainContent } from '@/lib/components/cams/MainContent/MainContent';
import { ResponseBody } from '@common/api/response';
import { CamsRole } from '@common/cams/roles';
import LocalStorage from '@/lib/utils/local-storage';
import { sortByCourtLocation } from '@/lib/utils/court-utils';
import { Stop } from '@/lib/components/Stop';

export const TYPE_FILTER_SESSION_KEY = 'cams:filter:data-verification:type';

const ORDER_TYPES: DataVerificationItemType[] = ['transfer', 'consolidation'];

const loadFailureNames = new Map<DataVerificationItemType, string>([
  ['transfer', 'transfers'],
  ['consolidation', 'consolidations'],
  ['trustee-match', 'trustee identities'],
  ['trustee-appointment', 'trustee appointments'],
]);

function joinWithAnd(items: string[]): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

type FilteredOrder = { order: DataVerificationItem; isHidden: boolean };

type FilterAndSortResult = {
  orderedItems: FilteredOrder[];
  visibleItemCount: number;
  pendingItemCount: number;
};

/**
 * Pure: applies the feature-flag exclusions, the taskDate sort, and the type/status hidden
 * computation that the screen owns, independent of fetching or rendering. Exported so this
 * logic can be unit-tested directly, without mocking any child component.
 */
export function filterAndSortOrders(
  orderList: DataVerificationItem[],
  featureFlags: FeatureFlagSet,
  typeFilter: DataVerificationItemType[],
  statusFilter: OrderStatus[],
): FilterAndSortResult {
  let visibleItemCount = 0;
  let pendingItemCount = 0;

  const orderedItems = orderList
    .filter((o) => {
      if (isConsolidationOrder(o)) {
        return featureFlags[CONSOLIDATIONS_ENABLED];
      } else {
        return true;
      }
    })
    .filter((o) => {
      if (isTransferOrder(o)) {
        return featureFlags[TRANSFER_ORDERS_ENABLED];
      } else {
        return true;
      }
    })
    .filter((o) => {
      if (isTrusteeMatchVerification(o) || isTrusteeAppointmentVerification(o)) {
        return featureFlags[TRUSTEE_VERIFICATION_ENABLED];
      } else {
        return true;
      }
    })
    .sort((a, b) => {
      // Records missing taskDate sort to the TOP of the list ('' < any ISO date).
      // To sort them to the BOTTOM instead, change '' to '9999-12-31'.
      const MISSING_TASK_DATE_SORT_KEY = '';
      return sortByDate(
        a.taskDate ?? MISSING_TASK_DATE_SORT_KEY,
        b.taskDate ?? MISSING_TASK_DATE_SORT_KEY,
      );
    })
    .map((order) => {
      const noFiltersSelected = typeFilter.length === 0 && statusFilter.length === 0;
      const statusMismatch =
        statusFilter.length > 0 &&
        !isTrusteeMatchVerification(order) &&
        !statusFilter.includes(order.status);
      const isHidden =
        noFiltersSelected ||
        (typeFilter.length > 0 && !typeFilter.includes(order.taskType)) ||
        statusMismatch;
      if (!isHidden) {
        visibleItemCount++;
      }
      if (order.status === 'pending') {
        pendingItemCount++;
      }
      return { order, isHidden };
    });

  return { orderedItems, visibleItemCount, pendingItemCount };
}

export default function DataVerificationScreen() {
  const featureFlags = useFeatureFlags();
  const [typeSelections, setTypeSelections] = useSessionState<ComboOption[]>(
    TYPE_FILTER_SESSION_KEY,
    [],
  );
  const [statusSelections, setStatusSelections] = useSessionState<ComboOption[]>(
    'cams:filter:data-verification:status',
    [
      { value: 'pending', label: 'Pending Review' },
      { value: 'approved', label: 'Verified' },
      { value: 'rejected', label: 'Rejected' },
    ],
  );
  const typeFilter = useMemo(
    () => typeSelections.map((s) => s.value as DataVerificationItemType),
    [typeSelections],
  );
  const statusFilter = useMemo(
    () => statusSelections.map((s) => s.value as OrderStatus),
    [statusSelections],
  );
  const taskTypeOptions = getTaskTypeOptions(featureFlags);
  const typeSelectionsWithCurrentLabels = typeSelections.map((selection) => ({
    ...selection,
    label: taskType.get(selection.value as DataVerificationItemType) ?? selection.label,
  }));
  const [courts, setCourts] = useState<Array<CourtDivisionDetails>>([]);
  const [isOrderListLoading, setIsOrderListLoading] = useState(true);
  const alertRef = useRef<AlertRefType>(null);
  const [reviewOrderAlert, setReviewOrderAlert] = useState<AlertDetails>({
    message: '',
    type: UswdsAlertStyle.Success,
    timeOut: 8,
  });

  const session = LocalStorage.getSession();
  const hasValidPermissions = session?.user?.roles?.includes(CamsRole.DataVerifier);
  const hasOffices = session?.user?.offices && session?.user?.offices.length > 0;
  const showDataVerification = hasValidPermissions && hasOffices;

  // Shared top header row and the trustee-identity accordion both use "Subject" — a trustee
  // task's subject is the trustee, not a court. Transfer/consolidation orders keep "Court
  // District" for their own row-level aria-labels, since their first column is still a court.
  // Column order mirrors the Figma task list: Task Type, Subject, Task Created, Task Status.
  const accordionFieldHeaders = ['Task Type', 'Subject', 'Task Created', 'Task Status'];
  const orderAccordionFieldHeaders = ['Task Type', 'Court District', 'Task Created', 'Task Status'];

  function getTaskTypeOptions(flags: FeatureFlagSet): ComboOption[] {
    return [
      ...(flags[CONSOLIDATIONS_ENABLED]
        ? [{ value: 'consolidation', label: taskType.get('consolidation')! }]
        : []),
      ...(flags[TRANSFER_ORDERS_ENABLED]
        ? [{ value: 'transfer', label: taskType.get('transfer')! }]
        : []),
      ...(flags[TRUSTEE_VERIFICATION_ENABLED]
        ? [
            { value: 'trustee-appointment', label: taskType.get('trustee-appointment')! },
            { value: 'trustee-match', label: taskType.get('trustee-match')! },
          ]
        : []),
    ];
  }

  function handleTransferOrderUpdate(alertDetails: AlertDetails, updatedOrder?: TransferOrder) {
    if (updatedOrder) {
      setOrders((prev) => prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)));
    }

    setReviewOrderAlert(alertDetails);
    alertRef.current?.show();
  }

  function handleConsolidationOrderUpdate(
    alertDetails: AlertDetails,
    newOrders?: ConsolidationOrder[],
    deletedOrder?: ConsolidationOrder,
  ) {
    if (deletedOrder && newOrders) {
      setOrders((prev) => [...prev.filter((o) => o.id !== deletedOrder.id), ...newOrders]);
    }
    setReviewOrderAlert(alertDetails);
    alertRef.current?.show();
  }

  function handleTrusteeMatchVerificationUpdate(
    alertDetails: AlertDetails,
    updatedOrder: TrusteeMatchVerificationListItem,
  ) {
    setVerifications((prev) => prev.map((v) => (v.id === updatedOrder.id ? updatedOrder : v)));
    setReviewOrderAlert(alertDetails);
    alertRef.current?.show();
  }

  function handleTrusteeAppointmentVerificationUpdate(
    alertDetails: AlertDetails,
    updatedTask: TrusteeAppointmentVerificationListItem,
  ) {
    setAppointmentTasks((prev) => prev.map((t) => (t.id === updatedTask.id ? updatedTask : t)));
    setReviewOrderAlert(alertDetails);
    alertRef.current?.show();
  }

  function handleTypeFilter(selections: ComboOption[]) {
    setTypeSelections(selections);
  }

  function handleStatusFilter(selections: ComboOption[]) {
    setStatusSelections(selections);
  }

  useEffect(() => {
    if (typeSelections.length > 0) return;
    const defaults = getTaskTypeOptions(featureFlags);
    if (defaults.length > 0) setTypeSelections(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    featureFlags[TRANSFER_ORDERS_ENABLED],
    featureFlags[CONSOLIDATIONS_ENABLED],
    featureFlags[TRUSTEE_VERIFICATION_ENABLED],
  ]);

  const [orders, setOrders] = useState<Order[]>([]);
  const [verifications, setVerifications] = useState<TrusteeMatchVerificationListItem[]>([]);
  const [appointmentTasks, setAppointmentTasks] = useState<
    TrusteeAppointmentVerificationListItem[]
  >([]);
  const [failedLoadTypes, setFailedLoadTypes] = useState<DataVerificationItemType[]>([]);
  function setLoadFailed(types: DataVerificationItemType[], failed: boolean) {
    setFailedLoadTypes((prev) =>
      failed
        ? [...prev, ...types.filter((t) => !prev.includes(t))]
        : prev.filter((t) => !types.includes(t)),
    );
  }
  const enabledTaskTypes = getTaskTypeOptions(featureFlags).map((o) => o.value);
  const failedLoadLabels = failedLoadTypes
    .filter((t) => enabledTaskTypes.includes(t))
    .map((t) => loadFailureNames.get(t)!);
  const verificationStatusParam = statusFilter.length > 0 ? statusFilter.join(',') : undefined;

  useEffect(() => {
    if (!showDataVerification) return;

    let cancelled = false;
    setIsOrderListLoading(true);

    async function loadOrders() {
      try {
        const ordersResponse = await Api2.getOrders();
        if (cancelled) return;
        setOrders((ordersResponse as ResponseBody<Order[]>).data);
        setLoadFailed(ORDER_TYPES, false);
      } catch {
        if (cancelled) return;
        setOrders([]);
        setLoadFailed(ORDER_TYPES, true);
      }

      if (cancelled) return;

      try {
        const courtsResponse = await Api2.getCourts();
        if (cancelled) return;
        const courtList = (courtsResponse as ResponseBody<CourtDivisionDetails[]>).data;
        setCourts(sortByCourtLocation(courtList));
      } catch {
        // courts failure — orders still display, court names fall back to court IDs
      }

      if (!cancelled) setIsOrderListLoading(false);
    }

    loadOrders();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!showDataVerification || !featureFlags[TRUSTEE_VERIFICATION_ENABLED]) {
      setVerifications([]);
      setLoadFailed(['trustee-match'], false);
      return;
    }

    let cancelled = false;

    async function loadVerifications() {
      try {
        const response = await Api2.getTrusteeMatchVerifications({
          status: verificationStatusParam,
        });
        if (cancelled) return;
        const body = response as ResponseBody<TrusteeMatchVerificationListItem[]>;
        setVerifications(body.data);
        setLoadFailed(['trustee-match'], false);
      } catch {
        if (cancelled) return;
        setVerifications([]);
        setLoadFailed(['trustee-match'], true);
      }
    }

    loadVerifications();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [featureFlags[TRUSTEE_VERIFICATION_ENABLED], verificationStatusParam]);

  useEffect(() => {
    if (!showDataVerification || !featureFlags[TRUSTEE_VERIFICATION_ENABLED]) {
      setAppointmentTasks([]);
      setLoadFailed(['trustee-appointment'], false);
      return;
    }

    let cancelled = false;

    async function loadAppointmentTasks() {
      try {
        const response = await Api2.getTrusteeAppointmentVerifications({
          status: verificationStatusParam,
        });
        if (cancelled) return;
        setAppointmentTasks(
          (response as ResponseBody<TrusteeAppointmentVerificationListItem[]>).data,
        );
        setLoadFailed(['trustee-appointment'], false);
      } catch {
        if (cancelled) return;
        setAppointmentTasks([]);
        setLoadFailed(['trustee-appointment'], true);
      }
    }

    loadAppointmentTasks();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [featureFlags[TRUSTEE_VERIFICATION_ENABLED], verificationStatusParam]);

  const orderList = useMemo(
    () => [...orders, ...verifications, ...appointmentTasks],
    [orders, verifications, appointmentTasks],
  );

  const { orderedItems, visibleItemCount, pendingItemCount } = useMemo(
    () => filterAndSortOrders(orderList, featureFlags, typeFilter, statusFilter),
    [orderList, featureFlags, typeFilter, statusFilter],
  );
  const accordionItems = orderedItems.map(({ order, isHidden }) => {
    if (isTransferOrder(order)) {
      return (
        <TransferOrderAccordion
          key={`accordion-${order.id}`}
          order={order}
          courts={courts}
          taskType={taskType}
          statusType={orderStatusType}
          onOrderUpdate={handleTransferOrderUpdate}
          fieldHeaders={orderAccordionFieldHeaders}
          hidden={isHidden}
        ></TransferOrderAccordion>
      );
    } else if (isTrusteeAppointmentVerification(order)) {
      return (
        <TrusteeAppointmentVerificationRow
          key={`accordion-${order.id}`}
          order={order}
          taskType={taskType}
          statusType={orderStatusType}
          fieldHeaders={accordionFieldHeaders}
          hidden={isHidden}
          onOrderUpdate={handleTrusteeAppointmentVerificationUpdate}
        />
      );
    } else if (isTrusteeMatchVerification(order)) {
      return (
        <TrusteeMatchVerificationAccordion
          key={`accordion-${order.id}`}
          order={order}
          taskType={taskType}
          statusType={orderStatusType}
          fieldHeaders={accordionFieldHeaders}
          courts={courts}
          hidden={isHidden}
          onOrderUpdate={handleTrusteeMatchVerificationUpdate}
        ></TrusteeMatchVerificationAccordion>
      );
    } else {
      return (
        <ConsolidationOrderAccordion
          key={`accordion-${order.id}`}
          order={order}
          courts={courts}
          taskType={taskType}
          statusType={orderStatusType}
          onOrderUpdate={handleConsolidationOrderUpdate}
          fieldHeaders={orderAccordionFieldHeaders}
          hidden={isHidden}
        ></ConsolidationOrderAccordion>
      );
    }
  });

  return (
    <MainContent data-testid="data-verification-screen" className="data-verification-screen">
      <DocumentTitle name="Data Verification" />
      <Alert
        id="data-verification-alert"
        message={reviewOrderAlert.message}
        type={reviewOrderAlert.type}
        role="status"
        ref={alertRef}
        timeout={reviewOrderAlert.timeOut}
      />
      <div className="grid-row grid-gap-lg">
        <div className="grid-col-12">
          <h1>Data Verification</h1>
          {!hasValidPermissions && (
            <Stop
              id="forbidden-alert"
              title="Forbidden"
              message="You do not have permission to verify orders in CAMS."
              asError
            ></Stop>
          )}
          {hasValidPermissions && !hasOffices && (
            <Stop
              id="no-office"
              title="No Office Assigned"
              message="You cannot verify orders because you are not currently assigned to a USTP office in Active Directory."
              showHelpDeskContact
            ></Stop>
          )}
          {isOrderListLoading && showDataVerification && (
            <LoadingSpinner caption="Loading Data Verification tasks..." />
          )}
          {!isOrderListLoading && showDataVerification && (
            <>
              <section
                className="order-list-container"
                aria-labelledby="data-verification-tasks-heading"
              >
                <h2 id="data-verification-tasks-heading" className="usa-sr-only">
                  Data Verification Tasks
                </h2>
                <div className="filters">
                  <ComboBox
                    id="task-type-filter"
                    label="Task Type"
                    multiSelect={true}
                    options={taskTypeOptions}
                    selections={typeSelectionsWithCurrentLabels}
                    onUpdateSelection={handleTypeFilter}
                    singularLabel="type"
                    pluralLabel="types"
                    hideClearAllButton
                    placeholder="- Select one or more -"
                  />
                  <ComboBox
                    id="task-status-filter"
                    label="Task Status"
                    multiSelect={true}
                    options={[
                      { value: 'pending', label: 'Pending Review' },
                      { value: 'approved', label: 'Verified' },
                      { value: 'rejected', label: 'Rejected' },
                    ]}
                    selections={statusSelections}
                    onUpdateSelection={handleStatusFilter}
                    singularLabel="status"
                    pluralLabel="statuses"
                    hideClearAllButton
                    placeholder="- Select one or more -"
                  />
                </div>
                {failedLoadLabels.length > 0 && (
                  <Alert
                    id="task-load-failed"
                    type={UswdsAlertStyle.Error}
                    message={`Unable to load ${joinWithAnd(failedLoadLabels)}. Try again later.`}
                    show={true}
                    inline={true}
                    slim={true}
                    className="task-load-failed-alert"
                  ></Alert>
                )}
                {failedLoadLabels.length === 0 &&
                  (orderList.length === 0 || (pendingItemCount === 0 && visibleItemCount > 0)) && (
                    <Alert
                      id="no-pending-orders"
                      type={UswdsAlertStyle.Info}
                      title="No data verification tasks found"
                      message="There are no data verification tasks."
                      show={true}
                      inline={true}
                      className="measure-6 margin-left-0"
                    ></Alert>
                  )}
                {visibleItemCount === 0 && orderList.length > 0 && (
                  <Alert
                    id="too-many-filters"
                    type={UswdsAlertStyle.Info}
                    title="No data verification tasks found"
                    message="Please modify your search criteria to see tasks."
                    show={true}
                    inline={true}
                    className="measure-6 margin-left-0"
                  ></Alert>
                )}
                {visibleItemCount > 0 && (
                  <>
                    <div className="data-verification-accordion-header" data-testid="orders-header">
                      <div className="grid-row grid-gap-lg">
                        <h3 className="grid-col-3 text-no-wrap">{accordionFieldHeaders[0]}</h3>
                        <div className="grid-col-5 text-no-wrap">
                          <h3>{accordionFieldHeaders[1]}</h3>
                        </div>
                        <h3 className="grid-col-2 text-no-wrap">{accordionFieldHeaders[2]}</h3>
                        <h3 className="grid-col-2 text-no-wrap">{accordionFieldHeaders[3]}</h3>
                      </div>
                    </div>
                    <AccordionGroup>{...accordionItems}</AccordionGroup>
                  </>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </MainContent>
  );
}

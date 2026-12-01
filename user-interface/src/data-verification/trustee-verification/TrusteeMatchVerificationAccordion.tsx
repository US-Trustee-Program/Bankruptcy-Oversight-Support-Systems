import './TrusteeMatchVerificationAccordion.scss';
import { useMemo, useRef, useState } from 'react';
import { Accordion } from '@/lib/components/uswds/Accordion';
import useReentrancyGuard from '@/lib/hooks/UseReentrancyGuard';
import useFocusAfterOwnAction from '@/lib/hooks/UseFocusAfterOwnAction';
import { NewTabLink } from '@/lib/components/cams/NewTabLink/NewTabLink';
import Icon from '@/lib/components/uswds/Icon';
import {
  EnrichedTrusteeMatchVerification,
  TrusteeMatchVerificationListItem,
} from '@common/cams/trustee-match-verification';
import { CourtDivisionDetails } from '@common/cams/courts';
import { formatDate } from '@/lib/utils/datetime';
import { AlertDetails, UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { getCaseNumber, getCaseIdParts } from '@common/cams/cases';
import Api2 from '@/lib/models/api2';
import TrusteeMatchConfirmationModal, {
  TrusteeMatchConfirmationModalImperative,
} from './TrusteeMatchConfirmationModal';
import TrusteeSearchModal, { TrusteeSearchModalImperative } from './TrusteeSearchModal';
import { ModalShowOptions } from '@/lib/components/uswds/modal/Modal';
import TrusteeComparisonTable from './TrusteeComparisonTable';
import TrusteeInformationReceivedTable from './TrusteeInformationReceivedTable';
import {
  buildTrusteeComparison,
  SelectedTrustee,
  selectedTrusteeFromSearch,
} from './trustee-comparison';
import { buildTrusteeExplanation } from './trustee-explanation';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import { ResponseBody } from '@common/api/response';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';

type TrusteeSearchLinkProps = {
  linkLabel: string;
  linkMessage?: string;
  className?: string;
  buttonRef?: React.RefObject<HTMLButtonElement | null>;
  onClick: () => void;
};

function TrusteeSearchLink({
  linkLabel,
  linkMessage,
  className,
  buttonRef,
  onClick,
}: Readonly<TrusteeSearchLinkProps>) {
  const classes = ['search-link-container', className].filter(Boolean).join(' ');
  return (
    <div className={classes}>
      {linkMessage && <span className="link-message">{linkMessage}</span>}
      <button type="button" ref={buttonRef} onClick={onClick} className="search-trustee-link">
        <Icon name="search" />
        {linkLabel}
      </button>
    </div>
  );
}

export interface TrusteeMatchVerificationAccordionProps {
  order: TrusteeMatchVerificationListItem;
  statusType: Map<string, string>;
  taskType: Map<string, string>;
  fieldHeaders: string[];
  courts?: CourtDivisionDetails[];
  hidden?: boolean;
  onOrderUpdate: (alertDetails: AlertDetails, order: TrusteeMatchVerificationListItem) => void;
  onExpand?: (id: string) => void;
  onCollapse?: (id: string) => void;
  expandedId?: string;
}

export function TrusteeMatchVerificationAccordion(props: TrusteeMatchVerificationAccordionProps) {
  const {
    order,
    hidden,
    statusType,
    taskType,
    fieldHeaders,
    courts = [],
    onOrderUpdate,
    onExpand,
    onCollapse,
    expandedId,
  } = props;
  const [isProcessing, setIsProcessing] = useState(false);
  const [detail, setDetail] = useState<EnrichedTrusteeMatchVerification | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailLoadError, setDetailLoadError] = useState(false);
  const confirmationModalRef = useRef<TrusteeMatchConfirmationModalImperative>(null);
  const searchModalRef = useRef<TrusteeSearchModalImperative>(null);
  // The Search for a trustee button. Named explicitly as the return target of both the search
  // modal and any preview opened from its results, so focus comes back here on Cancel.
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const submittingGuard = useReentrancyGuard();
  const loadingDetailGuard = useReentrancyGuard();
  // Approving swaps the pending view for the resolved one, unmounting the button that opened the
  // modal, so focus is moved to the resolved statement instead of falling to <body>. Set only by
  // an approval made here, so a task that loads already approved never takes focus.
  const justApprovedRef = useRef(false);
  const resolvedStatementRef = useRef<HTMLParagraphElement>(null);

  // Facts come from the findings stored at match time (decision 6) - nothing is re-matched here.
  const comparison = useMemo(
    () => (detail ? buildTrusteeComparison(detail.findings, detail.source) : null),
    [detail],
  );
  const explanation = useMemo(
    () => (detail ? buildTrusteeExplanation(detail.findings) : null),
    [detail],
  );

  async function fetchDetail() {
    if (detail || detailLoadError) return;
    if (!loadingDetailGuard.tryEnter()) return;
    setIsLoadingDetail(true);
    try {
      const response = await Api2.getTrusteeMatchVerificationDetail(order.id);
      setDetail((response as ResponseBody<EnrichedTrusteeMatchVerification>).data);
    } catch {
      setDetailLoadError(true);
    } finally {
      loadingDetailGuard.exit();
      setIsLoadingDetail(false);
    }
  }

  // Resolved (approved) tasks render their case list and trustee name straight from the list
  // response (order.affectedCaseIds/resolvedTrusteeName) - no detail fetch needed, so skip it
  // even on manual expand rather than issuing a network call with no display benefit.
  async function handleExpand(id: string) {
    if (onExpand) onExpand(id);
    if (order.status === 'approved') return;
    await fetchDetail();
  }

  const divisionCode = order.caseId ? getCaseIdParts(order.caseId).divisionCode : undefined;
  const courtDetails = courts.find((c) => c.courtDivisionCode === divisionCode);
  const taskTypeLabel = taskType.get(order.taskType);
  const isResolved = order.status === 'approved';
  const canApprove = order.status === 'pending';

  useFocusAfterOwnAction(isResolved, justApprovedRef, resolvedStatementRef);

  const { legacy } = order.sourceTrustee;
  const addressLines = [
    legacy?.address1,
    legacy?.address2,
    legacy?.address3,
    legacy?.cityStateZipCountry,
  ].filter(Boolean) as string[];
  // For comparison only, never displayed: legacy.cityStateZipCountry is the raw, as-received
  // string, which can carry unreliable country text ("United States") and a "-0000" zip+4
  // placeholder that would make an identical real address compare unequal against CAMS's own
  // "City, State Zip" formatting. legacy.parsedCityStateZip is the same QC-parsed city/state/zip
  // buildTrusteeComparison already uses for its own source column, with that noise stripped out.
  const parsedCityStateZip = legacy?.parsedCityStateZip;
  const comparableAddressLines = [
    legacy?.address1,
    legacy?.address2,
    legacy?.address3,
    parsedCityStateZip
      ? [
          parsedCityStateZip.city,
          [parsedCityStateZip.state, parsedCityStateZip.zipCode].filter(Boolean).join(' '),
        ]
          .filter(Boolean)
          .join(', ')
      : legacy?.cityStateZipCountry,
  ].filter(Boolean) as string[];

  async function approveTrustee({
    trusteeId,
    trusteeName,
  }: {
    trusteeId: string;
    trusteeName: string;
  }) {
    await Api2.patchTrusteeVerificationOrderApproval(order.id, trusteeId, trusteeName);
    justApprovedRef.current = true;
    const approvalMessage =
      affectedCaseCount === 0
        ? `Trustee ${trusteeName} matched. No cases affected.`
        : affectedCaseCount > 1
          ? `Trustee ${trusteeName} matched to ${affectedCaseCount} cases.`
          : `Trustee ${trusteeName} matched to case ${getCaseNumber(affectedCaseIds[0])}.`;
    onOrderUpdate(
      {
        message: approvalMessage,
        type: UswdsAlertStyle.Success,
        timeOut: 8,
      },
      {
        ...order,
        status: 'approved',
        resolvedTrusteeId: trusteeId,
        resolvedTrusteeName: trusteeName,
      },
    );
  }

  async function handleApprove(selected: SelectedTrustee) {
    if (!submittingGuard.tryEnter()) return;
    setIsProcessing(true);
    try {
      await approveTrustee({ trusteeId: selected.trusteeId, trusteeName: selected.trusteeName });
    } catch (error) {
      onOrderUpdate(
        {
          message: error instanceof Error ? error.message : 'Failed to confirm trustee match.',
          type: UswdsAlertStyle.Error,
          timeOut: 8,
        },
        order,
      );
    } finally {
      confirmationModalRef.current?.hide();
      setIsProcessing(false);
      submittingGuard.exit();
    }
  }

  function openConfirmation(selected: SelectedTrustee, options?: ModalShowOptions) {
    confirmationModalRef.current?.show(selected, options);
  }

  function openSearch() {
    searchModalRef.current?.show({ openModalButtonRef: searchButtonRef });
  }

  function handleSearchSelection(result: TrusteeSearchResult) {
    searchModalRef.current?.hide();
    // The Search for a trustee button (the only way to reach this handler) only renders once
    // comparison is truthy (see renderDetailSection's `if (!comparison) return null`), and
    // comparison never reverts to null afterward.
    openConfirmation(selectedTrusteeFromSearch(result, comparison!.candidates), {
      openModalButtonRef: searchButtonRef,
    });
  }

  function getResolvedTrusteeDisplayName(): string {
    return order.resolvedTrusteeName ?? order.resolvedTrusteeId ?? '';
  }

  // The resolved view sources affectedCaseIds straight from the list response (already the
  // complete, snapshotted/derived array - see getVerifications), so it never needs detail.
  // Pending tasks use the list response until detail loads, then the detail's live list.
  // Resolved: affectedCaseCount and order.affectedCaseIds both come from the same server-side
  // snapshot, so they can't disagree - an empty snapshot is always rendered by the
  // affectedCaseCount === 0 branch below, never by this array.
  const affectedCaseIds = isResolved
    ? order.affectedCaseIds
    : detail?.affectedCaseIds?.length
      ? detail.affectedCaseIds
      : [order.caseId];
  const affectedCaseCount =
    isResolved || !detail ? order.affectedCaseCount : detail.affectedCaseIds.length;
  const hasFullCaseList = isResolved || !!detail;

  const singleCaseLink = (
    <NewTabLink
      to={`/case-detail/${affectedCaseIds[0]}`}
      label={getCaseNumber(affectedCaseIds[0])}
    />
  );

  const sortedAffectedCaseIds = [...affectedCaseIds].sort();

  // Without the full case list (detail failed to load), a multi-case task shows only its count.
  const caseLink =
    affectedCaseCount > 1 ? (
      <span data-testid="affected-cases">
        {affectedCaseCount} cases{hasFullCaseList ? ':' : ''}
        {hasFullCaseList && (
          <span className="affected-cases-list">
            {sortedAffectedCaseIds.map((caseId) => (
              <span key={caseId} className="affected-case-item">
                <NewTabLink to={`/case-detail/${caseId}`} label={getCaseNumber(caseId)} />
              </span>
            ))}
          </span>
        )}
      </span>
    ) : (
      singleCaseLink
    );

  function renderDetailSection() {
    if (isLoadingDetail) {
      return (
        <LoadingSpinner
          id={`candidate-detail-progress-${order.id}`}
          caption="Loading task details..."
        />
      );
    }
    if (detailLoadError) {
      return (
        <p className="text-error" role="alert">
          Unable to load task details. Please try again.
        </p>
      );
    }
    if (!comparison) return null;

    const hasCandidates = comparison.candidates.length > 0;
    const isSingleCandidate = comparison.candidates.length === 1;
    return (
      <div className="trustee-match-candidate-section" data-testid="candidate-info">
        <h3 id={`information-received-heading-${order.id}`}>Trustee Information Received</h3>
        <TrusteeInformationReceivedTable
          comparison={comparison}
          labelledBy={`information-received-heading-${order.id}`}
          reserveActionColumn={hasCandidates && canApprove}
        />
        {hasCandidates && (
          <>
            <h3 id={`potential-matches-heading-${order.id}`}>
              {isSingleCandidate ? 'CAMS Strongest Match' : 'Potential Matches'}
            </h3>
            <p className="other-matches-subtext">
              A{' '}
              <Icon
                name="warning"
                className="difference-icon-symbol subtext-icon"
                decorative={false}
                tooltip="warning"
              />{' '}
              icon marks information that differs from what was sent.
            </p>
            {!isSingleCandidate && (
              <p className="match-count">{comparison.candidates.length} matches</p>
            )}
            <TrusteeComparisonTable
              comparison={comparison}
              onApprove={canApprove ? openConfirmation : undefined}
              isProcessing={isProcessing}
              labelledBy={`potential-matches-heading-${order.id}`}
            />
          </>
        )}
        <TrusteeSearchLink
          className={hasCandidates ? undefined : 'no-candidates-message'}
          linkMessage={
            hasCandidates
              ? 'There are no other suggested matches in CAMS.'
              : 'There are no suggested matches in CAMS.'
          }
          linkLabel="Search for a trustee"
          buttonRef={searchButtonRef}
          onClick={openSearch}
        />
      </div>
    );
  }

  return (
    <>
      <Accordion
        key={order.id}
        id={`order-list-${order.id}`}
        hidden={hidden}
        expandedId={expandedId}
        onExpand={handleExpand}
        onCollapse={onCollapse}
      >
        <section
          className="accordion-heading grid-row grid-gap-lg"
          data-testid={`accordion-heading-${order.id}`}
        >
          <div
            className="accordion-header-field grid-col-2 order-type text-no-wrap"
            data-cell={fieldHeaders[0]}
          >
            <span
              className="event-type-label"
              aria-label={`${fieldHeaders[0]} - ${taskTypeLabel}.`}
            >
              {taskTypeLabel}
            </span>
          </div>
          <div
            className="accordion-header-field grid-col-6 text-no-wrap"
            aria-label={`${fieldHeaders[1]} – ${order.sourceTrustee.fullName}.`}
            data-cell={fieldHeaders[1]}
          >
            {order.sourceTrustee.fullName}
          </div>
          <div
            className="accordion-header-field grid-col-2 text-no-wrap"
            title="Event date"
            aria-label={`${fieldHeaders[2]} on ${formatDate(order.taskDate)}.`}
            data-cell={fieldHeaders[2]}
          >
            {formatDate(order.taskDate)}
          </div>
          <div
            className="accordion-header-field grid-col-2 order-status text-no-wrap"
            data-cell={fieldHeaders[3]}
          >
            <span
              className={`${order.status} event-status-label`}
              aria-label={`${fieldHeaders[3]} - ${statusType.get(order.status)}.`}
            >
              {statusType.get(order.status)}
            </span>
          </div>
        </section>
        <section
          className="accordion-content trustee-match-content"
          data-testid={`accordion-content-${order.id}`}
        >
          {isResolved ? (
            affectedCaseCount === 0 ? (
              <p
                className="resolved-statement"
                data-testid="resolved-statement"
                ref={resolvedStatementRef}
                tabIndex={-1}
              >
                Trustee {getResolvedTrusteeDisplayName()} was matched. No cases affected.
              </p>
            ) : (
              <p
                className="resolved-statement"
                data-testid="resolved-statement"
                ref={resolvedStatementRef}
                tabIndex={-1}
              >
                <span>
                  Trustee {getResolvedTrusteeDisplayName()} was matched to{' '}
                  {affectedCaseCount > 1 ? '' : 'case: '}
                </span>
                {caseLink}
              </p>
            )
          ) : (
            <>
              {isLoadingDetail ? null : explanation || detailLoadError ? (
                !order.caseId || affectedCaseCount === 0 ? (
                  <p className="problem-statement" data-testid="problem-statement">
                    {explanation ? `${explanation.sentence} ` : ''}No cases affected yet.
                  </p>
                ) : (
                  <p className="problem-statement" data-testid="problem-statement">
                    <span>
                      {explanation ? `${explanation.sentence} ` : ''}Affects{' '}
                      {affectedCaseCount > 1 ? '' : '1 case: '}
                    </span>
                    {caseLink}
                  </p>
                )
              ) : (
                <p className="problem-statement" data-testid="affected-cases-loading">
                  Loading&hellip;
                </p>
              )}
              {renderDetailSection()}
            </>
          )}
        </section>
      </Accordion>
      {comparison && (
        <TrusteeMatchConfirmationModal
          ref={confirmationModalRef}
          id={order.id}
          rows={comparison.rows}
          source={comparison.source}
          caseCount={affectedCaseCount}
          onConfirm={handleApprove}
          isProcessing={isProcessing}
          courts={courts}
        />
      )}
      <TrusteeSearchModal
        ref={searchModalRef}
        id={order.id}
        sourceTrusteeName={order.sourceTrustee.fullName}
        sourceTrusteeAddressLines={addressLines}
        sourceTrusteeAddressForComparison={comparableAddressLines}
        sourceTrusteePhone={legacy?.phone}
        sourceTrusteeEmail={legacy?.email}
        sourceSystem={order.source}
        courtId={courtDetails?.courtId ?? order.courtId}
        onConfirm={handleSearchSelection}
      />
    </>
  );
}

import './TrusteeComparisonTable.scss';
import { useMemo, useRef, useState } from 'react';
import { NewTabLink } from '@/lib/components/cams/NewTabLink/NewTabLink';
import { ModalShowOptions } from '@/lib/components/uswds/modal/Modal';
import {
  CamsTable,
  CamsTableBody,
  CamsTableCell,
  CamsTableHeader,
  CamsTableHeaderCell,
  CamsTableRow,
} from '@/lib/components/cams/CamsTable';
import Icon from '@/lib/components/uswds/Icon';
import { Pagination } from '@/lib/components/uswds/Pagination';
import { Pagination as PaginationModel } from '@common/api/pagination';
import {
  candidateAddress,
  ComparisonCandidate,
  ComparisonCell,
  NOT_PROVIDED,
  TrusteeComparison,
} from './trustee-comparison';
import { DifferenceIcon } from './DifferenceIcon';

const CANDIDATES_PAGE_SIZE = 5;

export type ComparisonActionColumn = 'none' | 'label' | 'spacer';

export function ComparisonHeader({
  showEmail,
  action,
}: Readonly<{ showEmail: boolean; action: ComparisonActionColumn }>) {
  return (
    <CamsTableHeader>
      <CamsTableHeaderCell className="comparison-col-name">Name</CamsTableHeaderCell>
      <CamsTableHeaderCell className="comparison-col-address">Address</CamsTableHeaderCell>
      <CamsTableHeaderCell className="comparison-col-phone">Phone</CamsTableHeaderCell>
      {showEmail && (
        <CamsTableHeaderCell className="comparison-col-email">Email</CamsTableHeaderCell>
      )}
      {action === 'label' && (
        <CamsTableHeaderCell className="comparison-col-action">Action</CamsTableHeaderCell>
      )}
      {action === 'spacer' && (
        <CamsTableHeaderCell className="comparison-col-action comparison-spacer" aria-hidden />
      )}
    </CamsTableHeader>
  );
}

function FieldCell({
  cell,
  label,
  className,
}: {
  cell: ComparisonCell;
  label: string;
  className: string;
}) {
  return (
    <CamsTableCell className={className} data-cell={label}>
      <span className="comparison-cell-value">
        {cell.value !== undefined && cell.differs && (
          <DifferenceIcon description={`${label} differs from the source record`} />
        )}
        {cell.value ?? NOT_PROVIDED}
      </span>
    </CamsTableCell>
  );
}

function AddressCell({ candidate }: { candidate: ComparisonCandidate }) {
  const { lines, differs } = candidateAddress(candidate.cells);
  return (
    <CamsTableCell className="comparison-col-address" data-cell="Address">
      <span className="comparison-cell-value">
        {lines.length > 0 && differs && (
          <DifferenceIcon description="Address differs from the source record" />
        )}
        <span className="address-lines">
          {lines.length > 0
            ? lines.map((line) => (
                <span className="address-line" key={line}>
                  {line}
                </span>
              ))
            : NOT_PROVIDED}
        </span>
      </span>
    </CamsTableCell>
  );
}

function CandidateRow({
  candidate,
  showEmail,
  onApprove,
  isProcessing,
}: {
  candidate: ComparisonCandidate;
  showEmail: boolean;
  onApprove?: (candidate: ComparisonCandidate, options?: ModalShowOptions) => void;
  isProcessing?: boolean;
}) {
  const { cells } = candidate;
  const approveButtonRef = useRef<HTMLButtonElement>(null);
  return (
    <CamsTableRow>
      <CamsTableCell className="comparison-col-name" data-cell="Name" rowHeader>
        <span className="comparison-cell-value">
          {cells.name.differs && (
            <DifferenceIcon description="Name differs from the source record" />
          )}
          <NewTabLink to={`/trustees/${candidate.trusteeId}`} label={candidate.trusteeName} />
        </span>
      </CamsTableCell>
      <AddressCell candidate={candidate} />
      <FieldCell cell={cells.phone} label="Phone" className="comparison-col-phone" />
      {showEmail && <FieldCell cell={cells.email} label="Email" className="comparison-col-email" />}
      {onApprove && (
        <CamsTableCell className="comparison-col-action text-no-wrap" data-cell="Action">
          <button
            type="button"
            ref={approveButtonRef}
            data-testid={`approve-candidate-${candidate.trusteeId}`}
            onClick={() => onApprove(candidate, { openModalButtonRef: approveButtonRef })}
            disabled={isProcessing}
            className="match-trustee-link"
            aria-label={`Match Trustee ${candidate.trusteeName}`}
          >
            <Icon name="check" />
            Match Trustee
          </button>
        </CamsTableCell>
      )}
    </CamsTableRow>
  );
}

export type TrusteeComparisonTableProps = {
  comparison: TrusteeComparison;
  onApprove?: (candidate: ComparisonCandidate, options?: ModalShowOptions) => void;
  isProcessing?: boolean;
  labelledBy: string;
};

export default function TrusteeComparisonTable({
  comparison,
  onApprove,
  isProcessing,
  labelledBy,
}: Readonly<TrusteeComparisonTableProps>) {
  const { rows, candidates } = comparison;
  const showEmail = rows.some((row) => row.key === 'email');
  const [offset, setOffset] = useState(0);
  // Reset to page 1 when a new candidate list arrives.
  const [prevCandidates, setPrevCandidates] = useState(candidates);
  if (candidates !== prevCandidates) {
    setPrevCandidates(candidates);
    setOffset(0);
  }

  const pagedCandidates = useMemo(
    () => candidates.slice(offset, offset + CANDIDATES_PAGE_SIZE),
    [candidates, offset],
  );

  const paginationValues = useMemo((): PaginationModel => {
    return {
      count: pagedCandidates.length,
      limit: CANDIDATES_PAGE_SIZE,
      currentPage: Math.floor(offset / CANDIDATES_PAGE_SIZE) + 1,
      totalPages: Math.ceil(candidates.length / CANDIDATES_PAGE_SIZE),
      totalCount: candidates.length,
    };
  }, [pagedCandidates, candidates, offset]);

  const hasMultiplePages = candidates.length > CANDIDATES_PAGE_SIZE;

  return (
    <div className="trustee-comparison-table-container">
      <CamsTable
        className="trustee-comparison-table"
        data-testid="trustee-comparison-table"
        aria-labelledby={labelledBy}
      >
        <ComparisonHeader showEmail={showEmail} action={onApprove ? 'label' : 'none'} />
        <CamsTableBody>
          {pagedCandidates.map((candidate) => (
            <CandidateRow
              key={candidate.trusteeId}
              candidate={candidate}
              showEmail={showEmail}
              onApprove={onApprove}
              isProcessing={isProcessing}
            />
          ))}
        </CamsTableBody>
      </CamsTable>
      {hasMultiplePages && (
        <Pagination<{ limit: number; offset: number }>
          paginationValues={paginationValues}
          searchPredicate={{ limit: CANDIDATES_PAGE_SIZE, offset }}
          retrievePage={(predicate) => setOffset(predicate.offset ?? 0)}
        />
      )}
    </div>
  );
}

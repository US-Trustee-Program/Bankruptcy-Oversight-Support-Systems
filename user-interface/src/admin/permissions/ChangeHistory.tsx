import './ChangeHistory.scss';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Api2 from '@/lib/models/api2';
import {
  CamsTable,
  CamsTableBody,
  CamsTableCell,
  CamsTableHeader,
  CamsTableHeaderCell,
  CamsTableRow,
} from '@/lib/components/cams/CamsTable';
import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import Button, { UswdsButtonStyle } from '@/lib/components/uswds/Button';
import { Pagination } from '@/lib/components/uswds/Pagination';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import PillBox, { PillBoxSelection } from '@/lib/components/PillBox';
import useDebounce from '@/lib/hooks/UseDebounce';
import { formatDate } from '@/lib/utils/datetime';
import { Pagination as PaginationModel } from '@common/api/pagination';
import { CamsRoleLabels } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import {
  isUnscopedRole,
  PermissionChange,
  PermissionChangesPredicate,
  PermissionSnapshot,
  scopeLabel,
} from '@common/cams/user-access';
import { PagePredicate, PERMISSIONS_PAGE_SIZE } from './permissions-paging';
import { PermissionsTextFilter } from './PermissionsTextFilter';
import { RegionOfficeFilter, RegionOfficeFilterRef } from './RegionOfficeFilter';
import { optionsFor, Scope, ScopeOption, toScopeOptions } from './scope-options';

// As on CAMS Users.
const MIN_FILTER_LENGTH = 2;
const FILTER_DEBOUNCE_MS = 300;

// The changes endpoint always counts the rows and pages; the shared Pagination type leaves them optional.
type ChangesPagination = PaginationModel &
  Required<Pick<PaginationModel, 'totalCount' | 'totalPages'>>;
type Filters = Pick<PermissionChangesPredicate, 'name' | 'scopes'>;
// The filters a page was loaded with.
type ChangesPage = { data: PermissionChange[]; pagination: ChangesPagination; filters: Filters };
const NO_FILTERS: Filters = {};

/** The text a filter applies: trimmed, and nothing until it is long enough. */
function effectiveFilter(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed.length >= MIN_FILTER_LENGTH ? trimmed : undefined;
}

function keepTogether(text: string) {
  return text.replaceAll(' ', '\u00A0');
}

function countLabel(totalCount: number) {
  return `${totalCount} ${totalCount === 1 ? 'permission change' : 'permission changes'}`;
}

export function ChangeHistory() {
  const [page, setPage] = useState<ChangesPage | null>(null);
  const [offset, setOffset] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [offices, setOffices] = useState<UstpOfficeDetails[]>([]);
  // Office names label each permission, so the table waits for them rather than flashing codes.
  const [officesLoaded, setOfficesLoaded] = useState(false);
  const [officesFailed, setOfficesFailed] = useState(false);
  const [nameText, setNameText] = useState('');
  const [scopes, setScopes] = useState<Scope[]>([]);
  const resultsRef = useRef<HTMLElement>(null);
  const scopeFilterRef = useRef<RegionOfficeFilterRef>(null);
  // Each load takes a ticket; only the latest load may update the table.
  const loadTicketRef = useRef(0);
  // The filters the current rows were loaded with; paging and Try Again reuse them.
  const filtersRef = useRef<Filters>(NO_FILTERS);
  const debounce = useDebounce();

  const loadPage = useCallback(async (pageOffset: number, focusResults = false) => {
    const ticket = ++loadTicketRef.current;
    const filters = filtersRef.current;
    // The table, its pagination and Try Again unmount while a page loads, so a page change or Try
    // Again moves focus to the results now rather than leaving it on a button that is going away.
    if (focusResults) resultsRef.current?.focus();
    setIsLoading(true);
    // The requested page, so Try Again asks for the page that failed.
    setOffset(pageOffset);
    setLoadFailed(false);
    try {
      // Api2 leaves out a filter that isn't set.
      const response = await Api2.getPermissionChanges({
        limit: PERMISSIONS_PAGE_SIZE,
        offset: pageOffset,
        ...filters,
      });
      if (ticket !== loadTicketRef.current) return;
      setPage({
        data: response.data,
        pagination: response.pagination as ChangesPagination,
        filters,
      });
    } catch {
      if (ticket === loadTicketRef.current) {
        // The table and pagination unmount on failure; the results stay, so focus lands there,
        // even from the name field: the error and Try Again sit inside them.
        setLoadFailed(true);
        resultsRef.current?.focus();
      }
    } finally {
      if (ticket === loadTicketRef.current) setIsLoading(false);
    }
  }, []);

  const applyFilters = useCallback(
    (filters: Filters) => {
      filtersRef.current = filters;
      loadPage(0);
    },
    [loadPage],
  );

  const nameFilter = effectiveFilter(nameText);

  useEffect(() => {
    // Re-arming cancels any pending change, including text deleted before typing stopped.
    debounce(() => {
      if (filtersRef.current.name === nameFilter) return;
      applyFilters({ ...filtersRef.current, name: nameFilter });
    }, FILTER_DEBOUNCE_MS);
  }, [nameFilter, debounce, applyFilters]);

  // A selection applies at once; a name still waiting for typing to stop applies when it does.
  function changeScopes(selected: Scope[]) {
    setScopes(selected);
    applyFilters({ ...filtersRef.current, scopes: selected.length ? selected : undefined });
  }

  useEffect(() => {
    loadPage(0);
    Api2.getOffices()
      .then((response) => setOffices(response.data))
      .catch(() => setOfficesFailed(true))
      .finally(() => setOfficesLoaded(true));
  }, [loadPage]);

  const officeNames = useMemo(
    () => new Map(offices.map((office) => [office.officeCode, office.officeName])),
    [offices],
  );

  const scopeOptions = useMemo(() => toScopeOptions(offices), [offices]);
  // One pill per selection, labelled as its option is.
  const scopePills = useMemo(() => optionsFor(scopes, scopeOptions), [scopes, scopeOptions]);

  function removeScopePills(remaining: PillBoxSelection[]) {
    changeScopes((remaining as ScopeOption[]).map((option) => option.scope));
    // PillBox moves focus to a neighbouring pill; with none left, return it to the filter.
    if (remaining.length === 0) {
      scopeFilterRef.current?.focus();
    }
  }

  // 'Trial Attorney, Region 2 - Manhattan' may wrap only after its comma or a dash, never inside a
  // role or office name: non-breaking spaces hold each piece together. One run of text, not a span
  // per piece, so a screen reader reads it as one line. Super User has no scope.
  function permissionText(permission: PermissionSnapshot): string {
    const role = CamsRoleLabels[permission.role];
    if (isUnscopedRole(permission.role)) return keepTogether(role);
    const office = permission.officeCode ? officeNames.get(permission.officeCode) : undefined;
    return [`${role},`, ...scopeLabel(permission, office).split(/(?<= -) /)]
      .map(keepTogether)
      .join(' ');
  }

  // A missing side - a grant's Previous, a removal's New - reads '(none)'.
  function sideText(permission: PermissionSnapshot | null) {
    return permission ? permissionText(permission) : '(none)';
  }

  const isReady = officesLoaded && page !== null;
  const isWorking = isLoading || !officesLoaded;
  // Only the spinner while a page loads: the old rows would read as results for the new request.
  const showResults = isReady && !isLoading && !loadFailed;
  let status = '';
  if (isWorking) status = 'Loading change history...';
  else if (isReady && !loadFailed) status = countLabel(page.pagination.totalCount);

  return (
    <div className="change-history" data-testid="change-history-panel">
      <div className="change-history__filters">
        <PermissionsTextFilter
          id="change-history-name-filter"
          label="CAMS User Name"
          placeholder="Search by name"
          value={nameText}
          onChange={setNameText}
        />
        <RegionOfficeFilter
          ref={scopeFilterRef}
          id="change-history-region-office-filter"
          offices={offices}
          selections={scopes}
          onChange={changeScopes}
          disabled={officesFailed}
        />
      </div>
      {scopePills.length > 0 && (
        <PillBox
          id="change-history-scope-pills"
          className="change-history__pills"
          ariaLabelPrefix="Region and Offices"
          selections={scopePills}
          onSelectionChange={removeScopePills}
        />
      )}
      <div className="usa-sr-only" role="status" data-testid="change-history-status">
        {status}
      </div>
      <section
        id="change-history-results"
        className="change-history__results"
        aria-label="Change History results"
        ref={resultsRef}
        tabIndex={-1}
      >
        {isWorking && (
          <LoadingSpinner
            id="change-history-loading"
            data-testid="change-history-loading"
            caption="Loading..."
            aria-hidden="true"
          />
        )}
        {loadFailed && (
          <>
            <Alert
              id="change-history-load-error"
              message="Unable to load change history. Please try again."
              type={UswdsAlertStyle.Error}
              show={true}
              inline={true}
            />
            <Button
              id="change-history-try-again"
              uswdsStyle={UswdsButtonStyle.Outline}
              onClick={() => loadPage(offset, true)}
            >
              Try Again
            </Button>
          </>
        )}
        {officesFailed && (
          <Alert
            id="change-history-offices-error"
            message="Unable to load office names. Offices are shown by code."
            type={UswdsAlertStyle.Warning}
            show={true}
            inline={true}
          />
        )}
        {showResults && page.data.length === 0 && (
          <p id="change-history-empty">
            {page.filters.name || page.filters.scopes
              ? 'No CAMS users match your search criteria.'
              : 'No permission changes yet.'}
          </p>
        )}
        {showResults && page.data.length > 0 && (
          <>
            <CamsTable
              id="change-history-table"
              className="change-history-table"
              aria-label="Change History"
            >
              <CamsTableHeader>
                <CamsTableHeaderCell className="col-user">User</CamsTableHeaderCell>
                <CamsTableHeaderCell className="col-previous">Previous</CamsTableHeaderCell>
                <CamsTableHeaderCell className="col-new">New</CamsTableHeaderCell>
                <CamsTableHeaderCell className="col-changed-by">Changed by</CamsTableHeaderCell>
                <CamsTableHeaderCell className="col-date">Date</CamsTableHeaderCell>
              </CamsTableHeader>
              <CamsTableBody>
                {page.data.map((change) => (
                  <CamsTableRow key={change.auditId} data-testid={`change-row-${change.auditId}`}>
                    <CamsTableCell className="col-user" data-cell="User">
                      {change.userName}
                    </CamsTableCell>
                    <CamsTableCell className="col-previous" data-cell="Previous">
                      {sideText(change.previous)}
                    </CamsTableCell>
                    <CamsTableCell className="col-new" data-cell="New">
                      {sideText(change.next)}
                    </CamsTableCell>
                    <CamsTableCell className="col-changed-by" data-cell="Changed by">
                      {change.performedByName}
                    </CamsTableCell>
                    <CamsTableCell className="col-date" data-cell="Date">
                      {formatDate(change.performedAt)}
                    </CamsTableCell>
                  </CamsTableRow>
                ))}
              </CamsTableBody>
            </CamsTable>
            {page.pagination.totalPages > 1 && (
              <Pagination<PagePredicate>
                paginationValues={page.pagination}
                searchPredicate={{ limit: PERMISSIONS_PAGE_SIZE, offset }}
                retrievePage={(predicate) => loadPage(predicate.offset, true)}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}

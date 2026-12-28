import './CamsUsers.scss';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Api2 from '@/lib/models/api2';
import LocalStorage from '@/lib/utils/local-storage';
import {
  CamsTable,
  CamsTableBody,
  CamsTableCell,
  CamsTableHeader,
  CamsTableHeaderCell,
  CamsTableRow,
} from '@/lib/components/cams/CamsTable';
import Button, { UswdsButtonStyle } from '@/lib/components/uswds/Button';
import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { Pagination } from '@/lib/components/uswds/Pagination';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import { IconLabel } from '@/lib/components/cams/IconLabel/IconLabel';
import useDebounce from '@/lib/hooks/UseDebounce';
import { Pagination as PaginationModel } from '@common/api/pagination';
import { CamsRole, CamsRoleLabels, CamsRoleType } from '@common/cams/roles';
import { CamsUserReference } from '@common/cams/users';
import { UstpOfficeDetails } from '@common/cams/offices';
import {
  CamsUsersPredicate,
  CamsUserWithPermissions,
  hasNoScopeToName,
  isNoRegion,
  scopeLabel,
  UserRoleAssignment,
} from '@common/cams/user-access';
import { RemovePermissionModal, RemovePermissionModalRef } from './RemovePermissionModal';
import { AddPermissionModal, AddPermissionModalRef } from './AddPermissionModal';
import { PagePredicate, PERMISSIONS_PAGE_SIZE } from './permissions-paging';
import { PermissionsTextFilter } from './PermissionsTextFilter';
import { MultiSelectFilter, MultiSelectFilterRef } from './MultiSelectFilter';
import { ROLE_OPTIONS, RoleOption } from './role-options';
import { RegionOfficeFilter, RegionOfficeFilterRef } from './RegionOfficeFilter';
import { optionsFor, Scope, ScopeOption, toFilterScopeOptions } from './scope-options';
import PillBox, { PillBoxSelection } from '@/lib/components/PillBox';

const ALL = 'All';
// Same as the data-verification searches (TrusteeMatchModal, TrusteesList).
const MIN_FILTER_LENGTH = 2;
const FILTER_DEBOUNCE_MS = 300;

type Filters = Pick<CamsUsersPredicate, 'name' | 'email' | 'scopes' | 'roles'>;
// The filters a page was loaded with.
type UsersPage = {
  data: CamsUserWithPermissions[];
  pagination: PaginationModel;
  filters: Filters;
};
const NO_FILTERS: Filters = {};

/** The text a filter applies: trimmed, and nothing until it is long enough. */
function effectiveFilter(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed.length >= MIN_FILTER_LENGTH ? trimmed : undefined;
}

function countLabel(totalCount: number) {
  return `${totalCount} ${totalCount === 1 ? 'CAMS User' : 'CAMS Users'}`;
}

export function CamsUsers() {
  // Super Users cannot remove their own Super User permission; the API refuses it too.
  const signedInUserId = LocalStorage.getSession()?.user.id;
  const [page, setPage] = useState<UsersPage | null>(null);
  const [offset, setOffset] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // The user whose Add Permission takes focus once the reload after a grant or removal is on screen.
  // A new object for each change, so changing the same user again still moves focus.
  const [focusAfterChange, setFocusAfterChange] = useState<{ userId: string } | null>(null);
  const [offices, setOffices] = useState<UstpOfficeDetails[]>([]);
  // Office names label each permission, so the table waits for them rather than flashing codes.
  const [officesLoaded, setOfficesLoaded] = useState(false);
  const [officesFailed, setOfficesFailed] = useState(false);
  const [nameText, setNameText] = useState('');
  const [emailText, setEmailText] = useState('');
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [roles, setRoles] = useState<CamsRoleType[]>([]);
  const scopeFilterRef = useRef<RegionOfficeFilterRef>(null);
  const roleFilterRef = useRef<MultiSelectFilterRef>(null);
  const countRef = useRef<HTMLParagraphElement>(null);
  const modalRef = useRef<AddPermissionModalRef>(null);
  const removeModalRef = useRef<RemovePermissionModalRef>(null);
  // The filters the current rows were loaded with; paging and reloads reuse them.
  const filtersRef = useRef<Filters>(NO_FILTERS);
  // Each load takes a ticket; only the latest load may update the table.
  const loadTicketRef = useRef(0);
  const debounce = useDebounce();

  /** Loads a page of users; resolves true only when that page is now shown. */
  const loadPage = useCallback(async (pageOffset: number, focusCount = false) => {
    const ticket = ++loadTicketRef.current;
    const filters = filtersRef.current;
    // The table and its pagination unmount while a page loads, so a page change moves focus to the
    // count now rather than leaving it on a button that is going away.
    if (focusCount) countRef.current?.focus();
    setIsLoading(true);
    setLoadFailed(false);
    try {
      // Api2 leaves out a filter that isn't set.
      const fetchPage = (offset: number) =>
        Api2.getCamsUsers({ limit: PERMISSIONS_PAGE_SIZE, offset, ...filters });
      let shownOffset = pageOffset;
      let response = await fetchPage(shownOffset);
      const totalCount = response.pagination?.totalCount ?? 0;
      // A removal can take the only user off the last page; show the page that is now last.
      if (response.data.length === 0 && shownOffset > 0 && totalCount > 0) {
        shownOffset = Math.floor((totalCount - 1) / PERMISSIONS_PAGE_SIZE) * PERMISSIONS_PAGE_SIZE;
        response = await fetchPage(shownOffset);
      }
      if (ticket !== loadTicketRef.current) return false;
      setPage({
        data: response.data,
        pagination: response.pagination!,
        filters,
      });
      setOffset(shownOffset);
      return true;
    } catch {
      if (ticket === loadTicketRef.current) {
        // The table, pagination and row buttons stay unmounted on failure, so nothing in them can
        // hold focus. The count stays mounted, so it's always a safe place to land focus.
        setLoadFailed(true);
        countRef.current?.focus();
      }
      return false;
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
  const emailFilter = effectiveFilter(emailText);

  useEffect(() => {
    // Re-arming cancels any pending change, including text deleted before typing stopped.
    debounce(() => {
      const applied = filtersRef.current;
      if (applied.name === nameFilter && applied.email === emailFilter) return;
      applyFilters({ ...applied, name: nameFilter, email: emailFilter });
    }, FILTER_DEBOUNCE_MS);
  }, [nameFilter, emailFilter, debounce, applyFilters]);

  // A selection applies at once; text still waiting for typing to stop applies when it does.
  function changeScopes(selected: Scope[]) {
    setScopes(selected);
    applyFilters({ ...filtersRef.current, scopes: selected.length ? selected : undefined });
  }

  function changeRoles(selected: CamsRoleType[]) {
    setRoles(selected);
    applyFilters({ ...filtersRef.current, roles: selected.length ? selected : undefined });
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

  const scopeOptions = useMemo(() => toFilterScopeOptions(offices), [offices]);
  // One pill per selection, labelled as its option is.
  const scopePills = useMemo(() => optionsFor(scopes, scopeOptions), [scopes, scopeOptions]);

  function removeScopePills(remaining: PillBoxSelection[]) {
    changeScopes((remaining as ScopeOption[]).map((option) => option.scope));
    // PillBox moves focus to a neighbouring pill; with none left, return it to the filter.
    if (remaining.length === 0) {
      scopeFilterRef.current?.focus();
    }
  }

  // In the order chosen, as the region and office pills are.
  const selectedRoles = useMemo(
    () => roles.map((role) => ROLE_OPTIONS.find((option) => option.value === role)!),
    [roles],
  );

  function removeRolePills(remaining: PillBoxSelection[]) {
    changeRoles((remaining as RoleOption[]).map((option) => option.value));
    if (remaining.length === 0) {
      roleFilterRef.current?.focus();
    }
  }

  function officeName(officeCode: string) {
    return officeNames.get(officeCode) ?? officeCode;
  }

  // Super User and No Region have no scope to name, so both cells stay visually empty. No Region
  // gets screen-reader-only text, so a screen reader says what the blank cell means.
  function regionLabel(permission: UserRoleAssignment) {
    if (isNoRegion(permission))
      return <span className="usa-sr-only">{scopeLabel(permission)}</span>;
    if (hasNoScopeToName(permission)) return '';
    return permission.regionId ?? ALL;
  }

  function officeLabel(permission: UserRoleAssignment) {
    if (hasNoScopeToName(permission)) return '';
    return permission.officeCode === null ? ALL : officeName(permission.officeCode);
  }

  // Starts with the visible text (WCAG 2.5.3 Label in Name) and names the permission, so a user's
  // Remove buttons can be told apart out of context: "...: Trial Attorney, Region 2 - Manhattan".
  function removeLabel(user: CamsUserReference, permission: UserRoleAssignment) {
    const role = CamsRoleLabels[permission.role];
    const name = `Remove Permission from ${user.name}: ${role}`;
    if (hasNoScopeToName(permission)) return name;
    const office = permission.officeCode ? officeNames.get(permission.officeCode) : undefined;
    return `${name}, ${scopeLabel(permission, office)}`;
  }

  function canRemove(user: CamsUserReference, permission: UserRoleAssignment) {
    return user.id !== signedInUserId || permission.role !== CamsRole.SuperUser;
  }

  async function afterChange(userId: string) {
    // Only when this reload's page is the one shown. If it failed, loadPage has already moved focus
    // to the count; if a newer load replaced it, that load decides where focus goes.
    if (await loadPage(offset)) setFocusAfterChange({ userId });
  }

  useEffect(() => {
    // Runs once the reloaded page is on screen: the table unmounts while it loads, taking the
    // button that opened the modal with it.
    if (!focusAfterChange) return;
    // The modal that made the change was closed before it finished and another one opened; focus
    // belongs to that modal (Modal checks the same way before returning focus).
    if (document.querySelector('.usa-modal-wrapper.is-visible')) return;
    const { userId } = focusAfterChange;
    // Focus the user's Add Permission shown in this layout, or the count when adding is
    // unavailable. The other layout's button is
    // `display: none`, so it has no boxes (getClientRects, unlike checkVisibility, works in every
    // supported browser).
    const add = [`add-permission-${userId}`, `add-permission-${userId}-last`]
      .map((id) => document.getElementById(id) as HTMLButtonElement | null)
      .find((button) => !!button && button.getClientRects().length > 0);
    if (add && !add.disabled) add.focus();
    else countRef.current?.focus();
  }, [focusAfterChange]);

  // Add Permission sits on a user's first row in columns (Figma) and after their last permission
  // in the stacked layout. A user with several rows gets one button for each layout; the stylesheet
  // hides the other layout's, which also takes it out of the tab order.
  function addPermissionButton(user: CamsUserReference, placement?: 'first-row' | 'last-row') {
    return (
      <Button
        id={
          placement === 'last-row' ? `add-permission-${user.id}-last` : `add-permission-${user.id}`
        }
        uswdsStyle={UswdsButtonStyle.Unstyled}
        className={
          placement
            ? `cams-users__add-permission cams-users__add-permission--${placement}`
            : 'cams-users__add-permission'
        }
        aria-label={`Add Permission to ${user.name}`}
        disabled={officesFailed}
        onClick={() => modalRef.current?.show({ id: user.id, name: user.name })}
      >
        <IconLabel icon="add_circle" label="Add Permission" />
      </Button>
    );
  }

  const isReady = officesLoaded && page !== null;
  const countText = isReady ? countLabel(page.pagination.totalCount ?? 0) : 'CAMS Users';
  const isWorking = isLoading || !officesLoaded;
  // Only the spinner while a page loads: the old rows would read as results for the new request.
  const showResults = isReady && !isLoading && !loadFailed;
  let status = '';
  if (isWorking) status = 'Loading CAMS users...';
  else if (isReady && !loadFailed) status = countText;

  return (
    <div className="cams-users" data-testid="cams-users-panel">
      <div className="cams-users__filters">
        <PermissionsTextFilter
          id="cams-users-name-filter"
          label="CAMS User Name"
          placeholder="Search by name"
          value={nameText}
          onChange={setNameText}
        />
        <PermissionsTextFilter
          id="cams-users-email-filter"
          label="Email"
          placeholder="Search by email"
          value={emailText}
          onChange={setEmailText}
        />
        <RegionOfficeFilter
          ref={scopeFilterRef}
          id="cams-users-region-office-filter"
          offices={offices}
          selections={scopes}
          onChange={changeScopes}
          disabled={officesFailed}
        />
        <MultiSelectFilter
          ref={roleFilterRef}
          id="cams-users-role-filter"
          label="Roles"
          singularLabel="role"
          pluralLabel="roles"
          options={ROLE_OPTIONS}
          selections={selectedRoles}
          onChange={(picked) => changeRoles((picked as RoleOption[]).map((option) => option.value))}
        />
      </div>
      {(scopePills.length > 0 || selectedRoles.length > 0) && (
        <div className="cams-users__pills">
          {scopePills.length > 0 && (
            <PillBox
              id="cams-users-scope-pills"
              className="cams-users__pill-group"
              ariaLabelPrefix="Region and Offices"
              selections={scopePills}
              onSelectionChange={removeScopePills}
            />
          )}
          {selectedRoles.length > 0 && (
            <PillBox
              id="cams-users-role-pills"
              className="cams-users__pill-group"
              ariaLabelPrefix="Roles"
              selections={selectedRoles}
              onSelectionChange={removeRolePills}
            />
          )}
        </div>
      )}
      <p id="cams-users-count" className="cams-users__count" ref={countRef} tabIndex={-1}>
        {countText}
      </p>
      <div className="usa-sr-only" role="status" data-testid="cams-users-status">
        {status}
      </div>
      {isWorking && (
        <LoadingSpinner
          id="cams-users-loading"
          data-testid="cams-users-loading"
          caption="Loading..."
          aria-hidden="true"
        />
      )}
      {loadFailed && !isLoading && (
        <Alert
          id="cams-users-load-error"
          message="Unable to load CAMS users. Please try again."
          type={UswdsAlertStyle.Error}
          show={true}
          inline={true}
        />
      )}
      {officesFailed && (
        <Alert
          id="cams-users-offices-error"
          message="Unable to load office names. Offices are shown by code, and permissions cannot be added."
          type={UswdsAlertStyle.Warning}
          show={true}
          inline={true}
        />
      )}
      {showResults && page.data.length === 0 && (
        <p id="cams-users-empty">
          {Object.values(page.filters).some(Boolean)
            ? 'No CAMS users match your search criteria.'
            : 'No CAMS users found.'}
        </p>
      )}
      {showResults && page.data.length > 0 && (
        <>
          <CamsTable id="cams-users-table" className="cams-users-table" aria-label="CAMS Users">
            <CamsTableHeader>
              <CamsTableHeaderCell className="col-name">Name</CamsTableHeaderCell>
              <CamsTableHeaderCell className="col-email">Email</CamsTableHeaderCell>
              <CamsTableHeaderCell className="col-role">Role</CamsTableHeaderCell>
              <CamsTableHeaderCell className="col-region">Region</CamsTableHeaderCell>
              <CamsTableHeaderCell className="col-office">Office</CamsTableHeaderCell>
              <CamsTableHeaderCell className="col-actions">
                <span className="usa-sr-only">Actions</span>
              </CamsTableHeaderCell>
            </CamsTableHeader>
            <CamsTableBody>
              {page.data.flatMap((user) => {
                // One row per permission, as on the Trustees list; a user with none still gets one.
                const rows: (UserRoleAssignment | null)[] =
                  user.permissions.length > 0 ? user.permissions : [null];
                return rows.map((permission, index) => {
                  const first = index === 0;
                  const last = index === rows.length - 1;
                  // Region and Office are labelled only when they show a scope, so the stacked
                  // layout has no bare "Region:" or "Office:" for No Region and Super User.
                  const showsScope = permission !== null && !hasNoScopeToName(permission);
                  const scopeCellClass = showsScope ? '' : ' cams-users__cell--no-scope';
                  return (
                    <CamsTableRow
                      // The first row keeps the user's key, so its Add Permission button survives
                      // a reload that removes the user's first permission, and can keep focus.
                      key={first ? user.id : permission!.id}
                      data-testid={
                        first ? `cams-user-row-${user.id}` : `cams-user-row-${user.id}-${index}`
                      }
                      className={[
                        first ? '' : 'cams-users__row--continued',
                        permission ? '' : 'cams-users__row--no-permissions',
                        last ? '' : 'cams-users__row--continues',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {first ? (
                        <>
                          <CamsTableCell className="col-name" data-cell="Name">
                            {user.name}
                          </CamsTableCell>
                          <CamsTableCell className="col-email" data-cell="Email">
                            <span data-testid="cams-user-email">{user.email}</span>
                          </CamsTableCell>
                        </>
                      ) : (
                        <>
                          <CamsTableCell className="col-name">
                            {/* Says whose permission this row is when moving through the table. */}
                            <span className="usa-sr-only">{user.name}</span>
                          </CamsTableCell>
                          <CamsTableCell className="col-email">
                            <span aria-hidden="true"></span>
                          </CamsTableCell>
                        </>
                      )}
                      <CamsTableCell className="col-role" data-cell="Role">
                        {permission ? CamsRoleLabels[permission.role] : ''}
                      </CamsTableCell>
                      <CamsTableCell
                        className={`col-region${scopeCellClass}`}
                        data-cell={showsScope ? 'Region' : undefined}
                      >
                        {permission ? regionLabel(permission) : ''}
                      </CamsTableCell>
                      <CamsTableCell
                        className={`col-office${scopeCellClass}`}
                        data-cell={showsScope ? 'Office' : undefined}
                      >
                        {permission ? officeLabel(permission) : ''}
                      </CamsTableCell>
                      <CamsTableCell className="col-actions" data-cell="">
                        <div className="cams-users__actions">
                          {permission && canRemove(user, permission) && (
                            <Button
                              id={`remove-permission-${permission.id}`}
                              uswdsStyle={UswdsButtonStyle.Unstyled}
                              className="cams-users__remove-permission"
                              aria-label={removeLabel(user, permission)}
                              onClick={() =>
                                removeModalRef.current?.show(
                                  { id: user.id, name: user.name },
                                  permission,
                                )
                              }
                            >
                              <IconLabel icon="close" label="Remove Permission" />
                            </Button>
                          )}
                          {first && addPermissionButton(user, last ? undefined : 'first-row')}
                          {last && !first && addPermissionButton(user, 'last-row')}
                        </div>
                      </CamsTableCell>
                    </CamsTableRow>
                  );
                });
              })}
            </CamsTableBody>
          </CamsTable>
          {(page.pagination.totalPages ?? 1) > 1 && (
            <Pagination<PagePredicate>
              paginationValues={page.pagination}
              searchPredicate={{ limit: PERMISSIONS_PAGE_SIZE, offset }}
              retrievePage={(predicate) => loadPage(predicate.offset ?? 0, true)}
            />
          )}
        </>
      )}
      <RemovePermissionModal
        ref={removeModalRef}
        modalId="remove-permission-modal"
        offices={offices}
        onSuccess={afterChange}
      />
      <AddPermissionModal
        ref={modalRef}
        modalId="add-permission-modal"
        offices={offices}
        onSuccess={afterChange}
      />
    </div>
  );
}

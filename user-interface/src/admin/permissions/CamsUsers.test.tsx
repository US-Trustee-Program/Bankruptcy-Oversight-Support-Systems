import { forwardRef, useImperativeHandle } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import Api2 from '@/lib/models/api2';
import LocalStorage from '@/lib/utils/local-storage';
import MockData from '@common/cams/test-utilities/mock-data';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { UstpOfficeDetails } from '@common/cams/offices';
import { CamsUserWithPermissions, NO_REGION, UserRoleAssignment } from '@common/cams/user-access';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import { pickComboOptions } from '@/lib/components/combobox/combobox-test-helpers';
import { CamsUsers } from './CamsUsers';
import type { AddPermissionModalProps } from './AddPermissionModal';
import type { RemovePermissionModalProps } from './RemovePermissionModal';

const MANHATTAN = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!;
const BUFFALO = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Buffalo')!;

const modalShow = vi.fn();
let modalProps: AddPermissionModalProps | undefined;
vi.mock('./AddPermissionModal', () => ({
  AddPermissionModal: forwardRef(function MockModal(props: AddPermissionModalProps, ref) {
    modalProps = props;
    useImperativeHandle(ref, () => ({ show: modalShow }));
    return <div data-testid="mocked-add-permission-modal" />;
  }),
}));

const removeModalShow = vi.fn();
let removeModalProps: RemovePermissionModalProps | undefined;

vi.mock('./RemovePermissionModal', () => ({
  RemovePermissionModal: forwardRef(function MockRemoveModal(
    props: RemovePermissionModalProps,
    ref,
  ) {
    removeModalProps = props;
    useImperativeHandle(ref, () => ({ show: removeModalShow }));
    return <div data-testid="mocked-remove-permission-modal" />;
  }),
}));

function permission(
  office: { regionId: string; officeCode: string } | null,
  role: CamsRoleType = CamsRole.TrialAttorney,
): UserRoleAssignment {
  return {
    documentType: 'USER_ROLE_ASSIGNMENT',
    id: `${role}-${office?.officeCode ?? 'national'}`,
    userId: 'user',
    userName: 'user',
    role,
    regionId: office?.regionId ?? null,
    officeCode: office?.officeCode ?? null,
    assignedBy: 'super',
    assignedByName: 'Super',
    assignedAt: '2026-11-01T00:00:00.000Z',
    active: true,
    activeKey: 'key',
  };
}

const SARAH: CamsUserWithPermissions = {
  id: 'okta-sarah',
  name: 'Sarah Williams',
  email: 'sarah.williams@example.com',
  permissions: [
    permission(BUFFALO, CamsRole.Auditor),
    permission(MANHATTAN),
    permission(null, CamsRole.SuperUser),
  ],
};
const ALEX: CamsUserWithPermissions = {
  id: 'okta-alex',
  name: 'Alex Brown',
  email: 'alex@example.com',
  permissions: [],
};

function usersResponse(data: CamsUserWithPermissions[], totalCount = data.length, offset = 0) {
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

const nameFilter = () => document.querySelector<HTMLInputElement>('#cams-users-name-filter')!;
const emailFilter = () => document.querySelector<HTMLInputElement>('#cams-users-email-filter')!;
const emptyState = () => document.querySelector('#cams-users-empty');

// A user's first row holds their name, email and Add Permission; each further permission has its own
// row (the Trustees list pattern).
const row = (user: CamsUserWithPermissions) => screen.getByTestId(`cams-user-row-${user.id}`);
const userRows = (user: CamsUserWithPermissions) =>
  Array.from(
    document.querySelectorAll<HTMLElement>(
      `[data-testid="cams-user-row-${user.id}"], [data-testid^="cams-user-row-${user.id}-"]`,
    ),
  );
// A cell's value, without the label CamsTable shows in the stacked layout.
const cellValue = (cell: Element | null) => {
  const copy = cell?.cloneNode(true) as Element | undefined;
  copy?.querySelector('.cams-table__cell-label')?.remove();
  return copy?.textContent ?? '';
};
// A cell's visible value: screen-reader-only text (usa-sr-only) is read aloud, not shown.
const visibleValue = (cell: Element | null) => {
  const copy = cell?.cloneNode(true) as Element | undefined;
  copy?.querySelectorAll('.usa-sr-only').forEach((node) => node.remove());
  return cellValue(copy ?? null);
};
// One value per permission row, in row order.
const lines = (user: CamsUserWithPermissions, column: 'Role' | 'Region' | 'Office') =>
  userRows(user)
    .map((r) => cellValue(r.querySelector(`.col-${column.toLowerCase()}`)))
    .filter((value) => value !== '');
const table = () => document.querySelector('#cams-users-table');
const count = () => document.querySelector('#cams-users-count');
const spinner = () => screen.queryByTestId('cams-users-loading');
// The spinner is hidden from screen readers; this status is what they hear.
const status = () => screen.getByTestId('cams-users-status');

// jsdom applies no stylesheet and lays nothing out, so getClientRects is always empty. Stand in for
// a layout that renders every element except those with the hidden class (as `display: none` does).
function layOut(hiddenClass?: string) {
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    const rendered = !hiddenClass || !this.classList.contains(hiddenClass);
    return (rendered ? [new DOMRect(0, 0, 1, 1)] : []) as unknown as DOMRectList;
  });
}

describe('CamsUsers', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    layOut();
    modalShow.mockReset();
    modalProps = undefined;
    removeModalShow.mockReset();
    removeModalProps = undefined;
    vi.spyOn(Api2, 'getOffices').mockResolvedValue({ data: [MANHATTAN, BUFFALO] });
  });

  test('should request the first page of 20 users', async () => {
    const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    expect(spy).toHaveBeenCalledWith({ limit: 20, offset: 0 });
  });

  test('should keep loading until the users arrive', async () => {
    const users = pending<ReturnType<typeof usersResponse>>();
    vi.spyOn(Api2, 'getCamsUsers').mockReturnValue(users.promise);
    const officesResponse = Promise.resolve({ data: [MANHATTAN, BUFFALO] });
    vi.spyOn(Api2, 'getOffices').mockReturnValue(officesResponse);

    render(<CamsUsers />);
    await act(() => officesResponse); // offices have loaded; users have not

    expect(spinner()).toBeInTheDocument();
    expect(table()).not.toBeInTheDocument();
    expect(count()).toHaveTextContent('CAMS Users');
    expect(screen.getByTestId('cams-users-status')).toHaveTextContent('Loading CAMS users...');
    await act(async () => users.resolve(usersResponse([ALEX])));
    expect(table()).toBeInTheDocument();
    expect(spinner()).not.toBeInTheDocument();
  });

  test('should keep loading until the office names arrive, so codes never show', async () => {
    const offices = pending<{ data: UstpOfficeDetails[] }>();
    vi.spyOn(Api2, 'getOffices').mockReturnValue(offices.promise);
    const usersCall = Promise.resolve(usersResponse([SARAH]));
    vi.spyOn(Api2, 'getCamsUsers').mockReturnValue(usersCall);

    render(<CamsUsers />);
    await act(() => usersCall); // users have loaded; offices have not

    expect(spinner()).toBeInTheDocument();
    expect(table()).not.toBeInTheDocument();
    await act(async () => offices.resolve({ data: [MANHATTAN, BUFFALO] }));
    expect(lines(SARAH, 'Office')).toEqual(['Buffalo', 'Manhattan']);
  });

  test.each([
    { totalCount: 607, label: '607 CAMS Users' },
    { totalCount: 1, label: '1 CAMS User' },
  ])('should head the table with the user count: $label', async ({ totalCount, label }) => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX], totalCount));

    render(<CamsUsers />);

    await waitFor(() => expect(count()).toHaveTextContent(label));
    expect(screen.getByTestId('cams-users-status')).toHaveTextContent(label);
  });

  // Kelly Diabagate, 2026-12-09: a paragraph, as TrusteesList's count is, not a heading.
  test('should show the user count as a paragraph, not a heading', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX], 1));

    render(<CamsUsers />);

    await waitFor(() => expect(count()).toHaveTextContent('1 CAMS User'));
    expect(count()!.tagName).toBe('P');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  test('should show one row per permission, with the name and email on the first row only', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX, SARAH]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Name',
      'Email',
      'Role',
      'Region',
      'Office',
      'Actions',
    ]);
    const rows = userRows(SARAH);
    expect(rows).toHaveLength(3);
    expect(cellValue(rows[0].querySelector('.col-name'))).toEqual(SARAH.name);
    expect(cellValue(rows[0].querySelector('.col-email'))).toEqual(SARAH.email);
    expect(lines(SARAH, 'Role')).toEqual(['Auditor', 'Trial Attorney', 'Super User']);
    expect(lines(SARAH, 'Region')).toEqual(['2', '2']);
    expect(lines(SARAH, 'Office')).toEqual(['Buffalo', 'Manhattan']);
  });

  test('should show each scope in the Region and Office cells, leaving them visually empty for No Region and Super User', async () => {
    const noRegion = { regionId: NO_REGION, officeCode: NO_REGION };
    const scoped: CamsUserWithPermissions = {
      ...SARAH,
      permissions: [
        permission(MANHATTAN),
        { ...permission(null), id: 'region-2', regionId: '2' },
        { ...permission(null), id: 'all-regions' },
        { ...permission(null, CamsRole.TrusteeAdmin), id: 'no-region', ...noRegion },
        permission(null, CamsRole.SuperUser),
      ],
    };
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([scoped]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    const cells = (column: string) =>
      userRows(scoped).map((r) => visibleValue(r.querySelector(`.col-${column}`)));
    expect(cells('region')).toEqual(['2', '2', 'All', '', '']);
    expect(cells('office')).toEqual(['Manhattan', 'All', 'All', '', '']);
  });

  test('should give a No Region permission a screen-reader-only Region of "No Region", and none for Super User', async () => {
    const scoped: CamsUserWithPermissions = {
      ...SARAH,
      permissions: [
        { ...permission(null, CamsRole.TrusteeAdmin), regionId: NO_REGION, officeCode: NO_REGION },
        permission(null, CamsRole.SuperUser),
      ],
    };
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([scoped]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    const [noRegionRow, superUserRow] = userRows(scoped);
    const noRegionRegion = noRegionRow.querySelector('.col-region')!;
    expect(noRegionRegion.querySelector('.usa-sr-only')).toHaveTextContent(/^No Region$/);
    expect(visibleValue(noRegionRegion)).toEqual('');
    expect(visibleValue(noRegionRow.querySelector('.col-office'))).toEqual('');
    expect(superUserRow.querySelector('.col-region .usa-sr-only')).toBeNull();
    expect(visibleValue(superUserRow.querySelector('.col-region'))).toEqual('');
  });

  test('should label the Region and Office cells only when they show a scope', async () => {
    const scoped: CamsUserWithPermissions = {
      ...SARAH,
      permissions: [
        permission(MANHATTAN),
        { ...permission(null, CamsRole.TrusteeAdmin), regionId: NO_REGION, officeCode: NO_REGION },
        permission(null, CamsRole.SuperUser),
      ],
    };
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([scoped]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    const labels = (column: string) =>
      userRows(scoped).map(
        (r) => r.querySelector(`.col-${column} .cams-table__cell-label`)?.textContent ?? null,
      );
    expect(labels('region')).toEqual(['Region: ', null, null]);
    expect(labels('office')).toEqual(['Office: ', null, null]);
  });

  test('should still show and offer to remove a Privileged Identity User permission, which can no longer be granted', async () => {
    const holder = { ...ALEX, permissions: [permission(null, CamsRole.PrivilegedIdentityUser)] };
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([holder]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    expect(lines(holder, 'Role')).toEqual(['Privileged Identity User']);
    expect(lines(holder, 'Region')).toEqual([]);
    expect(lines(holder, 'Office')).toEqual([]);
    expect(
      screen.getByRole('button', {
        name: 'Remove Permission from Alex Brown: Privileged Identity User',
      }),
    ).toBeInTheDocument();
  });

  test('should name only the role in the Remove Permission label for a No Region permission', async () => {
    const withNoRegion: CamsUserWithPermissions = {
      ...SARAH,
      permissions: [
        { ...permission(null, CamsRole.TrusteeAdmin), regionId: NO_REGION, officeCode: NO_REGION },
      ],
    };
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([withNoRegion]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    expect(
      row(withNoRegion).querySelector('.cams-users__remove-permission')!.getAttribute('aria-label'),
    ).toEqual('Remove Permission from Sarah Williams: Trustee Admin');
  });

  test("should show a user's name and email on their first row only, naming them on later rows for screen readers alone", async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([SARAH]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    for (const later of userRows(SARAH).slice(1)) {
      const nameCell = later.querySelector('.col-name')!;
      expect(nameCell.querySelector('.usa-sr-only')).toHaveTextContent(SARAH.name);
      expect(nameCell.textContent).toEqual(SARAH.name);
      const emailCell = later.querySelector('.col-email')!;
      expect(emailCell.textContent).toEqual('');
      expect(emailCell.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
    }
  });

  const emailText = (user: CamsUserWithPermissions) =>
    within(row(user)).getByTestId('cams-user-email');

  // Kelly Diabagate, 2026-12-09: one run of text, so a screen reader reads the email as one line
  // rather than stopping at the @, and a copied email has no hidden characters. CSS wraps a long one.
  test('should show an email as one run of text, unchanged', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([SARAH]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    const nodes = Array.from(emailText(SARAH).childNodes);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].nodeType).toBe(Node.TEXT_NODE);
    expect(nodes[0].textContent).toBe(SARAH.email);
  });

  test('should show a user with no permissions as one row with empty Role, Region and Office', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    expect(userRows(ALEX)).toHaveLength(1);
    for (const column of ['.col-role', '.col-region', '.col-office']) {
      const cell = row(ALEX).querySelector(column);
      expect(cell).toBeInTheDocument();
      expect(cellValue(cell)).toEqual('');
    }
  });

  test('should give every user an Add Permission action that opens the modal for that user', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX, SARAH]));

    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());

    const sarahButton = document.querySelector(`#add-permission-${SARAH.id}`)!;
    expect(sarahButton).toHaveAccessibleName('Add Permission to Sarah Williams');
    expect(sarahButton).toHaveTextContent('Add Permission');
    expect(document.querySelector(`#add-permission-${ALEX.id}`)).toBeInTheDocument();
    await userEvent.click(sarahButton);
    expect(modalShow).toHaveBeenCalledWith({ id: SARAH.id, name: SARAH.name });
    expect(modalProps!.offices).toEqual([MANHATTAN, BUFFALO]);
  });

  test("should place Add Permission on a user's first row for columns and after their last permission for the stacked layout", async () => {
    const ONE: CamsUserWithPermissions = {
      ...ALEX,
      id: 'okta-one',
      permissions: [permission(MANHATTAN)],
    };
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX, ONE, SARAH]));

    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());

    // First row for columns, none in between, last row for the stacked layout.
    const sarahRows = userRows(SARAH);
    expect(sarahRows.map((r) => r.querySelectorAll('.cams-users__add-permission').length)).toEqual([
      1, 0, 1,
    ]);
    const firstRowAdd = sarahRows[0].querySelector(`#add-permission-${SARAH.id}`)!;
    const lastRowAdd = sarahRows[2].querySelector(`#add-permission-${SARAH.id}-last`)!;
    expect(firstRowAdd).toHaveClass('cams-users__add-permission--first-row');
    expect(lastRowAdd).toHaveClass('cams-users__add-permission--last-row');
    expect(lastRowAdd).toHaveAccessibleName('Add Permission to Sarah Williams');
    // In the last row it comes after that row's Remove Permission.
    const lastRowButtons = Array.from(sarahRows[2].querySelectorAll('button'));
    expect(lastRowButtons.map((button) => button.className)).toEqual([
      expect.stringContaining('cams-users__remove-permission'),
      expect.stringContaining('cams-users__add-permission--last-row'),
    ]);
    await userEvent.click(lastRowAdd);
    expect(modalShow).toHaveBeenCalledWith({ id: SARAH.id, name: SARAH.name });

    // A user with one row has a single Add Permission, shown in both layouts.
    for (const user of [ALEX, ONE]) {
      const adds = userRows(user).flatMap((r) =>
        Array.from(r.querySelectorAll('.cams-users__add-permission')),
      );
      expect(adds).toHaveLength(1);
      expect(adds[0].className).not.toMatch(/--(first|last)-row/);
    }
  });

  test('should give each permission a Remove Permission action that opens the remove modal for it', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX, SARAH]));

    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());

    const removeButtons = userRows(SARAH).map((permissionRow) =>
      permissionRow.querySelector('.cams-users__remove-permission')!,
    );
    expect(removeButtons.map((button) => button.getAttribute('aria-label'))).toEqual([
      // Starts with the visible text, as Add Permission's does (WCAG 2.5.3 Label in Name), and names
      // the permission, so a list of a user's buttons tells them apart.
      'Remove Permission from Sarah Williams: Auditor, Region 2 - Buffalo',
      'Remove Permission from Sarah Williams: Trial Attorney, Region 2 - Manhattan',
      'Remove Permission from Sarah Williams: Super User',
    ]);
    removeButtons.forEach((button) => expect(button).toHaveTextContent('Remove Permission'));
    expect(row(ALEX).querySelectorAll('.cams-users__remove-permission')).toHaveLength(0);

    await userEvent.click(document.querySelector(`#remove-permission-${SARAH.permissions[1].id}`)!);
    expect(removeModalShow).toHaveBeenCalledWith(
      { id: SARAH.id, name: SARAH.name },
      SARAH.permissions[1],
    );
    expect(removeModalProps!.offices).toEqual([MANHATTAN, BUFFALO]);
  });

  test("should not offer removal of the signed-in Super User's own Super User permission, but offer their others", async () => {
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(
      MockData.getCamsSession({
        user: { id: SARAH.id, name: SARAH.name, roles: [CamsRole.SuperUser] },
      }),
    );
    // Another Super User's Super User permission stays removable: only your own is protected.
    const MARIA: CamsUserWithPermissions = {
      id: 'okta-maria',
      name: 'Maria Garcia',
      email: 'maria@example.com',
      permissions: [permission(MANHATTAN), permission(null, CamsRole.SuperUser)],
    };
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([MARIA, SARAH]));

    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());

    expect(lines(SARAH, 'Role')).toEqual(['Auditor', 'Trial Attorney', 'Super User']);
    expect(
      userRows(SARAH).map((r) => r.querySelectorAll('.cams-users__remove-permission').length),
    ).toEqual([1, 1, 0]);
    // Gherkin: her row still has an Add Permission action.
    expect(document.querySelector(`#add-permission-${SARAH.id}`)).toBeEnabled();
    expect(lines(MARIA, 'Role')).toEqual(['Trial Attorney', 'Super User']);
    expect(
      userRows(MARIA).map((r) => r.querySelectorAll('.cams-users__remove-permission').length),
    ).toEqual([1, 1]);
  });

  test("should reload the current page and move focus to the user's Add Permission after a removal", async () => {
    const pageOne = Array.from({ length: 20 }, (_, i) => ({
      ...ALEX,
      id: `p1-${i}`,
      name: `A ${i}`,
    }));
    // Another user comes first on page two, so focusing the page's first Add Permission would fail.
    const pageTwoAlex = { ...ALEX, id: 'p2-alex' };
    const pageTwoSarah = { ...SARAH, id: 'p2-sarah' };
    const spy = vi
      .spyOn(Api2, 'getCamsUsers')
      .mockImplementation(async ({ offset }) =>
        offset === 0
          ? usersResponse(pageOne, 22)
          : usersResponse([pageTwoAlex, pageTwoSarah], 22, 20),
      );
    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('pagination-button-next-results'));
    await waitFor(() => expect(row(pageTwoSarah)).toBeInTheDocument());

    const withoutManhattan = {
      ...pageTwoSarah,
      permissions: [SARAH.permissions[0], SARAH.permissions[2]],
    };
    spy.mockResolvedValueOnce(usersResponse([pageTwoAlex, withoutManhattan], 22, 20));
    await act(async () => removeModalProps!.onSuccess(pageTwoSarah.id));

    expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 });
    expect(lines(pageTwoSarah, 'Office')).toEqual(['Buffalo']);
    expect(document.querySelector(`#add-permission-${pageTwoSarah.id}`)).toHaveFocus();
  });

  test.each([
    {
      case: 'the first of their permissions',
      remaining: [SARAH.permissions[1], SARAH.permissions[2]],
    },
    { case: 'their only permission', remaining: [] },
  ])(
    "should move focus to the user's Add Permission after removing $case",
    async ({ remaining }) => {
      const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX, SARAH]));
      render(<CamsUsers />);
      await waitFor(() => expect(table()).toBeInTheDocument());

      spy.mockResolvedValueOnce(usersResponse([ALEX, { ...SARAH, permissions: remaining }]));
      await act(async () => removeModalProps!.onSuccess(SARAH.id));

      expect(document.querySelector(`#add-permission-${SARAH.id}`)).toHaveFocus();
    },
  );

  test("should move focus to the user's Add Permission again after a second removal from them", async () => {
    const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX, SARAH]));
    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());
    spy.mockResolvedValueOnce(
      usersResponse([ALEX, { ...SARAH, permissions: SARAH.permissions.slice(1) }]),
    );
    await act(async () => removeModalProps!.onSuccess(SARAH.id));
    (count() as HTMLElement).focus();

    spy.mockResolvedValueOnce(
      usersResponse([ALEX, { ...SARAH, permissions: SARAH.permissions.slice(2) }]),
    );
    await act(async () => removeModalProps!.onSuccess(SARAH.id));

    expect(document.querySelector(`#add-permission-${SARAH.id}`)).toHaveFocus();
  });

  test.each([
    // The last row survives, so its button does too.
    { case: 'the first', remaining: SARAH.permissions.slice(1) },
    // The regression: the last row goes away, so its button does too; focus must land on the one
    // the reloaded page shows on the new last row, not the one about to be removed.
    { case: 'the last', remaining: SARAH.permissions.slice(0, -1) },
  ])(
    "should move focus to the stacked layout's Add Permission after removing $case of a user's permissions",
    async ({ remaining }) => {
      // The stacked layout hides the first-row button (CamsUsers.scss, the container query below
      // $cams-users-columns-min-width).
      layOut('cams-users__add-permission--first-row');
      const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX, SARAH]));
      render(<CamsUsers />);
      await waitFor(() => expect(table()).toBeInTheDocument());

      spy.mockResolvedValueOnce(usersResponse([ALEX, { ...SARAH, permissions: remaining }]));
      await act(async () => removeModalProps!.onSuccess(SARAH.id));

      expect(userRows(SARAH)).toHaveLength(remaining.length);
      expect(document.querySelector(`#add-permission-${SARAH.id}-last`)).toHaveFocus();
    },
  );

  test('should move focus to the count after a removal when adding permissions is unavailable', async () => {
    vi.spyOn(Api2, 'getOffices').mockRejectedValue(new Error('500'));
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([SARAH]));
    render(<CamsUsers />);
    await waitFor(() =>
      expect(document.querySelector(`#add-permission-${SARAH.id}`)).toBeDisabled(),
    );

    await act(async () => removeModalProps!.onSuccess(SARAH.id));

    expect(count()).toHaveFocus();
  });

  test('should page 20 at a time and reload the current page after a grant', async () => {
    const pageOne = Array.from({ length: 20 }, (_, i) => ({
      ...ALEX,
      id: `p1-${i}`,
      name: `A ${i}`,
    }));
    const pageTwo = { ...ALEX, id: 'p2-0', name: 'Z 0' };
    const spy = vi
      .spyOn(Api2, 'getCamsUsers')
      .mockImplementation(async ({ offset }) =>
        offset === 0 ? usersResponse(pageOne, 21) : usersResponse([pageTwo], 21, 20),
      );
    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());

    await userEvent.click(screen.getByTestId('pagination-button-next-results'));

    await waitFor(() => expect(row(pageTwo)).toBeInTheDocument());
    expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 });

    spy.mockResolvedValueOnce(
      usersResponse([{ ...pageTwo, permissions: [permission(MANHATTAN)] }], 21, 20),
    );
    await act(async () => modalProps!.onSuccess(pageTwo.id));

    expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 });
    expect(lines(pageTwo, 'Office')).toEqual(['Manhattan']);
  });

  test.each([
    { change: 'a grant', reload: () => modalProps!.onSuccess(ALEX.id) },
    { change: 'a removal', reload: () => removeModalProps!.onSuccess(ALEX.id) },
  ])(
    "should show only the spinner while reloading after $change, then focus the user's Add Permission",
    async ({ reload }) => {
      const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX]));
      render(<CamsUsers />);
      await waitFor(() => expect(table()).toBeInTheDocument());
      const reloaded = pending<ReturnType<typeof usersResponse>>();
      spy.mockReturnValueOnce(reloaded.promise);

      act(() => void reload());

      expect(spinner()).toBeInTheDocument();
      // The status announces it; the spinner must not announce it again.
      expect(spinner()).toHaveAttribute('aria-hidden', 'true');
      expect(status()).toHaveTextContent('Loading CAMS users...');
      expect(table()).not.toBeInTheDocument();
      await act(async () => reloaded.resolve(usersResponse([ALEX])));
      expect(spinner()).not.toBeInTheDocument();
      expect(status()).toHaveTextContent('1 CAMS User');
      expect(document.querySelector(`#add-permission-${ALEX.id}`)).toHaveFocus();
    },
  );

  test.each([
    { change: 'a grant', reload: () => modalProps!.onSuccess(ALEX.id) },
    { change: 'a removal', reload: () => removeModalProps!.onSuccess(ALEX.id) },
  ])(
    'should leave focus in an open modal when the reload after $change finishes',
    async ({ reload }) => {
      const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX]));
      render(<CamsUsers />);
      await waitFor(() => expect(table()).toBeInTheDocument());
      const reloaded = pending<ReturnType<typeof usersResponse>>();
      spy.mockReturnValueOnce(reloaded.promise);
      act(() => void reload());
      // The user closed that modal before its change finished and opened another (as Modal renders it).
      const openModal = document.createElement('div');
      openModal.className = 'usa-modal-wrapper is-visible';
      const field = document.createElement('input');
      openModal.appendChild(field);
      document.body.appendChild(openModal);
      onTestFinished(() => openModal.remove());
      field.focus();

      await act(async () => reloaded.resolve(usersResponse([ALEX])));

      expect(field).toHaveFocus();
    },
  );

  test('should show only the spinner while another page loads, with focus on the count', async () => {
    const pageOne = Array.from({ length: 20 }, (_, i) => ({ ...ALEX, id: `p1-${i}` }));
    const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse(pageOne, 21));
    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());
    const nextPage = pending<ReturnType<typeof usersResponse>>();
    spy.mockReturnValueOnce(nextPage.promise);

    await userEvent.click(screen.getByTestId('pagination-button-next-results'));

    expect(spinner()).toBeInTheDocument();
    expect(spinner()).toHaveAttribute('aria-hidden', 'true');
    expect(status()).toHaveTextContent('Loading CAMS users...');
    expect(table()).not.toBeInTheDocument();
    expect(count()).toHaveFocus();
    await act(async () => nextPage.resolve(usersResponse([ALEX], 21, 20)));
    expect(table()).toBeInTheDocument();
    expect(status()).toHaveTextContent('21 CAMS Users');
  });

  test.each([
    { change: 'a grant', reload: () => modalProps!.onSuccess(SARAH.id) },
    { change: 'a removal', reload: () => removeModalProps!.onSuccess(SARAH.id) },
  ])('should move focus to the count when the reload after $change fails', async ({ reload }) => {
    const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([SARAH]));
    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());
    spy.mockRejectedValueOnce(new Error('500'));
    // Focus starts on a row button, which goes away with the table.
    const button = document.querySelector<HTMLElement>(`#add-permission-${SARAH.id}`)!;
    button.focus();

    await act(async () => reload());

    expect(document.querySelector('#cams-users-load-error')).toBeInTheDocument();
    expect(table()).not.toBeInTheDocument();
    expect(button).not.toBeInTheDocument();
    expect(count()).toHaveFocus();
  });

  test('should move focus to the count when a page change fails', async () => {
    const pageOne = Array.from({ length: 20 }, (_, i) => ({ ...ALEX, id: `p1-${i}` }));
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse(pageOne, 21));
    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());
    vi.spyOn(Api2, 'getCamsUsers').mockRejectedValueOnce(new Error('500'));

    await userEvent.click(screen.getByTestId('pagination-button-next-results'));

    await waitFor(() =>
      expect(document.querySelector('#cams-users-load-error')).toBeInTheDocument(),
    );
    expect(table()).not.toBeInTheDocument();
    expect(count()).toHaveFocus();
  });

  test('should not show pagination when everyone fits on one page', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([ALEX, SARAH]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    expect(screen.queryByTestId('pagination-button-next-results')).not.toBeInTheDocument();
  });

  test('should say so when there are no CAMS users', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([]));

    render(<CamsUsers />);

    await waitFor(() => expect(document.querySelector('#cams-users-empty')).toBeInTheDocument());
    expect(document.querySelector('#cams-users-empty')).toHaveTextContent('No CAMS users found.');
    expect(table()).not.toBeInTheDocument();
  });

  test('should explain when the users cannot be loaded', async () => {
    vi.spyOn(Api2, 'getCamsUsers').mockRejectedValue(new Error('500'));

    render(<CamsUsers />);

    await waitFor(() =>
      expect(document.querySelector('#cams-users-load-error')).toHaveTextContent(
        'Unable to load CAMS users. Please try again.',
      ),
    );
    expect(table()).not.toBeInTheDocument();
  });

  test('should show offices by code and disable adding when the office names cannot be loaded', async () => {
    vi.spyOn(Api2, 'getOffices').mockRejectedValue(new Error('500'));
    vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(usersResponse([SARAH]));

    render(<CamsUsers />);

    await waitFor(() => expect(table()).toBeInTheDocument());
    expect(document.querySelector('#cams-users-offices-error')).toHaveTextContent(
      'Unable to load office names.',
    );
    expect(lines(SARAH, 'Office')).toEqual([BUFFALO.officeCode, MANHATTAN.officeCode]);
    await waitFor(() =>
      expect(document.querySelector(`#add-permission-${SARAH.id}`)).toBeDisabled(),
    );
    expect(document.querySelector(`#add-permission-${SARAH.id}-last`)).toBeDisabled();
  });

  describe('filters', () => {
    const MIA: CamsUserWithPermissions = {
      id: 'okta-mia',
      name: 'Mia Sarahson',
      email: 'mia@example.com',
      permissions: [],
    };
    const DEBOUNCE_MS = 300;

    // The debounce runs on a fake clock, so these tests drive the inputs with fireEvent: userEvent
    // (through Testing Library's async wrapper) waits on a real-time setTimeout that a Vitest fake
    // clock never fires.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    /** Types one character at a time, as a user would, appending to what is there. */
    function typeInto(input: HTMLInputElement, text: string) {
      for (const character of text) {
        fireEvent.change(input, { target: { value: input.value + character } });
      }
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    const settle = (ms = DEBOUNCE_MS) => act(() => vi.advanceTimersByTimeAsync(ms));

    async function showUsers(response = usersResponse([ALEX, SARAH, MIA])) {
      const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(response);
      render(<CamsUsers />);
      await settle(0);
      expect(table()).toBeInTheDocument();
      return spy;
    }

    test('should leave focus in the filter when it loads after a removal reload failed', async () => {
      const spy = await showUsers();
      spy.mockRejectedValueOnce(new Error('500'));
      await act(async () => removeModalProps!.onSuccess(SARAH.id));
      expect(count()).toHaveFocus();
      spy.mockResolvedValue(usersResponse([SARAH]));
      nameFilter().focus();

      typeInto(nameFilter(), 'sarah');
      await settle();

      expect(table()).toBeInTheDocument();
      expect(nameFilter()).toHaveFocus();
    });

    /** Holds the next getCamsUsers call open until the returned function resolves it. */
    function holdNextLoad(spy: Awaited<ReturnType<typeof showUsers>>) {
      let resolve!: (response: ReturnType<typeof usersResponse>) => void;
      spy.mockReturnValueOnce(new Promise((r) => (resolve = r)));
      return resolve;
    }

    test('should leave focus in the filter when it loads before a pending removal reload', async () => {
      const spy = await showUsers();
      const finishRemovalReload = holdNextLoad(spy);
      act(() => void removeModalProps!.onSuccess(SARAH.id));
      spy.mockResolvedValue(usersResponse([SARAH]));
      nameFilter().focus();

      typeInto(nameFilter(), 'sarah');
      await settle();

      expect(userRows(SARAH)).toHaveLength(SARAH.permissions.length);
      expect(nameFilter()).toHaveFocus();
      await act(async () => finishRemovalReload(usersResponse([ALEX, SARAH, MIA])));
      expect(nameFilter()).toHaveFocus();
    });

    test('should focus the Add Permission of the latest removal when an earlier reload is overtaken', async () => {
      const spy = await showUsers();
      const finishFirstReload = holdNextLoad(spy);
      act(() => void removeModalProps!.onSuccess(SARAH.id));
      const finishSecondReload = holdNextLoad(spy);
      act(() => void removeModalProps!.onSuccess(ALEX.id));

      await act(async () => finishFirstReload(usersResponse([ALEX, SARAH, MIA])));
      await act(async () => finishSecondReload(usersResponse([ALEX, SARAH, MIA])));
      await settle(0);

      expect(document.querySelector(`#add-permission-${ALEX.id}`)).toHaveFocus();
    });

    test('should label the CAMS User Name and Email filters', async () => {
      await showUsers();

      expect(screen.getByLabelText('CAMS User Name')).toBe(nameFilter());
      expect(screen.getByLabelText('Email')).toBe(emailFilter());
    });

    test('should request page 1, 300 ms after typing stops, and show the filtered count', async () => {
      const spy = await showUsers();
      spy.mockResolvedValue(usersResponse([SARAH]));

      typeInto(nameFilter(), 'Sarah');
      await settle(DEBOUNCE_MS - 1);
      expect(spy).toHaveBeenCalledTimes(1);
      await settle(1);

      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'Sarah' });
      expect(count()).toHaveTextContent('1 CAMS User');
      expect(screen.getByTestId('cams-users-status')).toHaveTextContent('1 CAMS User');
      expect(row(SARAH)).toBeInTheDocument();
    });

    test('should send both filters together', async () => {
      const spy = await showUsers();

      typeInto(nameFilter(), 'sarah');
      typeInto(emailFilter(), 'sarah.williams@');
      await settle();

      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy).toHaveBeenLastCalledWith({
        limit: 20,
        offset: 0,
        name: 'sarah',
        email: 'sarah.williams@',
      });
    });

    test.each(['S', ' a '])(
      'should ignore a filter under 2 characters after trimming: "%s"',
      async (typed) => {
        const spy = await showUsers();

        typeInto(nameFilter(), typed);
        typeInto(emailFilter(), 'x');
        await settle();

        expect(spy).toHaveBeenCalledTimes(1);
        expect(nameFilter()).toHaveValue(typed);
      },
    );

    test('should send the trimmed text and leave the input as typed', async () => {
      const spy = await showUsers();

      typeInto(nameFilter(), '  sa ');
      await settle();

      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'sa' });
      expect(nameFilter()).toHaveValue('  sa ');
    });

    test('should not reload when only surrounding spaces change', async () => {
      const spy = await showUsers();
      typeInto(nameFilter(), 'sarah');
      await settle();
      expect(spy).toHaveBeenCalledTimes(2);

      typeInto(nameFilter(), '  ');
      await settle();

      expect(spy).toHaveBeenCalledTimes(2);
    });

    test('should not apply text that was deleted before typing stopped', async () => {
      const spy = await showUsers();

      typeInto(nameFilter(), 'sarah');
      fireEvent.change(nameFilter(), { target: { value: '' } });
      await settle();

      expect(spy).toHaveBeenCalledTimes(1);
    });

    test('should never let an older response replace a newer one', async () => {
      const spy = await showUsers();
      const older = pending<ReturnType<typeof usersResponse>>();
      const newer = pending<ReturnType<typeof usersResponse>>();
      spy.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

      typeInto(nameFilter(), 'sa');
      await settle();
      typeInto(nameFilter(), 'rah');
      await settle();
      expect(spy).toHaveBeenCalledTimes(3);

      await act(async () => newer.resolve(usersResponse([SARAH])));
      await act(async () => older.resolve(usersResponse([SARAH, MIA])));

      expect(count()).toHaveTextContent('1 CAMS User');
      expect(screen.queryByTestId(`cams-user-row-${MIA.id}`)).not.toBeInTheDocument();
    });

    test('should never let an older failure hide a newer result', async () => {
      const spy = await showUsers();
      const older = pending<ReturnType<typeof usersResponse>>();
      spy
        .mockReturnValueOnce(older.promise.then(() => Promise.reject(new Error('500'))))
        .mockResolvedValueOnce(usersResponse([SARAH]));

      typeInto(nameFilter(), 'sa');
      await settle();
      typeInto(nameFilter(), 'rah');
      await settle();
      await act(async () => older.resolve(usersResponse([])));

      expect(document.querySelector('#cams-users-load-error')).not.toBeInTheDocument();
      expect(spinner()).not.toBeInTheDocument();
      expect(row(SARAH)).toBeInTheDocument();
    });

    test('should say so when the filters match nobody', async () => {
      const spy = await showUsers();
      spy.mockResolvedValue(usersResponse([]));

      typeInto(nameFilter(), 'zz');
      await settle();

      expect(emptyState()).toHaveTextContent('No CAMS users match your search criteria.');
      expect(table()).not.toBeInTheDocument();
    });

    test('should hide an earlier "no match" message while the next filter loads', async () => {
      const spy = await showUsers();
      spy.mockResolvedValueOnce(usersResponse([]));
      typeInto(nameFilter(), 'zz');
      await settle();
      expect(emptyState()).toBeInTheDocument();
      const next = pending<ReturnType<typeof usersResponse>>();
      spy.mockReturnValueOnce(next.promise);

      fireEvent.change(nameFilter(), { target: { value: 'sarah' } });
      await settle();

      expect(spinner()).toBeInTheDocument();
      expect(emptyState()).not.toBeInTheDocument();
      await act(async () => next.resolve(usersResponse([SARAH])));
      expect(emptyState()).not.toBeInTheDocument();
      expect(table()).toBeInTheDocument();
    });

    // PermissionsTextFilter.test.tsx covers Clear itself (visibility, name, focus); here, only
    // that each filter reaches the API and that clearing it reloads everyone.
    test.each([
      { filter: 'CAMS User Name', input: nameFilter, field: 'name' },
      { filter: 'Email', input: emailFilter, field: 'email' },
    ])(
      'should filter by $filter and reload everyone when it is cleared',
      async ({ input, field }) => {
        const spy = await showUsers();
        typeInto(input(), 'sarah');
        await settle();
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, [field]: 'sarah' });

        fireEvent.click(document.querySelector(`#cams-users-${field}-filter-clear`)!);
        await settle();

        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0 });
      },
    );

    test('should show only the spinner from a filter change until its results arrive', async () => {
      const spy = await showUsers(usersResponse([ALEX, SARAH, MIA], 41));
      const filtered = pending<ReturnType<typeof usersResponse>>();
      spy.mockReturnValueOnce(filtered.promise);
      const pagination = () => screen.queryByTestId('pagination-button-next-results');
      expect(pagination()).toBeInTheDocument();
      emailFilter().focus();

      typeInto(emailFilter(), 'example');
      await settle();

      expect(spinner()).toBeInTheDocument();
      // The status announces it; the spinner must not announce it again.
      expect(spinner()).toHaveAttribute('aria-hidden', 'true');
      expect(status()).toHaveTextContent('Loading CAMS users...');
      expect(table()).not.toBeInTheDocument();
      expect(pagination()).not.toBeInTheDocument();
      expect(emailFilter()).toHaveFocus();
      await act(async () => filtered.resolve(usersResponse([ALEX, SARAH, MIA], 41)));
      expect(table()).toBeInTheDocument();
      expect(status()).toHaveTextContent('41 CAMS Users');
      expect(pagination()).toBeInTheDocument();
      expect(emailFilter()).toHaveFocus();
    });

    test('should return to page 1 on a filter change and keep the filters while paging and after a grant', async () => {
      const many = Array.from({ length: 20 }, (_, i) => ({
        ...ALEX,
        id: `u-${i}`,
        name: `A ${i}`,
      }));
      const spy = await showUsers(usersResponse(many, 41));

      fireEvent.click(screen.getByTestId('pagination-button-next-results'));
      await settle(0);
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 });

      typeInto(nameFilter(), 'al');
      await settle();
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'al' });

      fireEvent.click(screen.getByTestId('pagination-button-next-results'));
      await settle(0);
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20, name: 'al' });

      await act(async () => modalProps!.onSuccess('u-0'));
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20, name: 'al' });
    });

    test('should keep the filter values when loading fails', async () => {
      const spy = await showUsers();
      spy.mockRejectedValue(new Error('500'));

      typeInto(nameFilter(), 'sarah');
      await settle();

      expect(document.querySelector('#cams-users-load-error')).toBeInTheDocument();
      expect(nameFilter()).toHaveValue('sarah');
    });
  });

  async function showUsers(response = usersResponse([SARAH])) {
    const spy = vi.spyOn(Api2, 'getCamsUsers').mockResolvedValue(response);
    render(<CamsUsers />);
    await waitFor(() => expect(table()).toBeInTheDocument());
    return spy;
  }

  // Opening the list queues a focusInput on the next animation frame; let it land first.
  async function pickFrom(filterId: string, ...values: string[]) {
    await pickComboOptions(filterId, ...values);
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  }

  describe('filtering by Region and Offices', () => {
    const FILTER_ID = 'cams-users-region-office-filter';
    const MANHATTAN_SCOPE = { regionId: '2', officeCode: MANHATTAN.officeCode };
    const BUFFALO_SCOPE = { regionId: '2', officeCode: BUFFALO.officeCode };

    const scopeInput = () =>
      document.querySelector<HTMLInputElement>(`#${FILTER_ID}-combo-box-input`)!;
    const pillButtons = () => [
      ...document.querySelectorAll<HTMLButtonElement>('[id^="pill-cams-users-scope-pills-"]'),
    ];
    const pills = () => pillButtons().map((pill) => pill.textContent);
    const pillRow = () => document.querySelector('#cams-users-scope-pills');
    const pick = (...values: string[]) => pickFrom(FILTER_ID, ...values);

    test('should show the filter in the filter row, with no pills', async () => {
      await showUsers();

      expect(document.querySelector('.cams-users__filters')).toContainElement(scopeInput());
      expect(pillRow()).not.toBeInTheDocument();
    });

    test('should load page 1 for a selection and show it as a pill', async () => {
      const spy = await showUsers();

      await pick(MANHATTAN.officeCode);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, scopes: [MANHATTAN_SCOPE] }),
      );
      expect(pills()).toEqual(['Region 2 - Manhattan']);
    });

    test('should keep the name search with a selection', async () => {
      const spy = await showUsers();
      await userEvent.type(nameFilter(), 'sarah');
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'sarah' }),
      );

      await pick(MANHATTAN.officeCode);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          name: 'sarah',
          scopes: [MANHATTAN_SCOPE],
        }),
      );
    });

    test('should keep the selection when a name and email are searched afterwards', async () => {
      const spy = await showUsers();
      await pick(MANHATTAN.officeCode);

      await userEvent.type(nameFilter(), 'sarah');
      await userEvent.type(emailFilter(), 'example');

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          name: 'sarah',
          email: 'example',
          scopes: [MANHATTAN_SCOPE],
        }),
      );
    });

    test('should add a name still being typed to a selection once typing stops', async () => {
      const spy = await showUsers();

      fireEvent.change(nameFilter(), { target: { value: 'sarah' } });
      await pick(MANHATTAN.officeCode);

      expect(spy).toHaveBeenCalledWith({ limit: 20, offset: 0, scopes: [MANHATTAN_SCOPE] });
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          name: 'sarah',
          scopes: [MANHATTAN_SCOPE],
        }),
      );
    });

    test('should return to page 1 when the selection changes', async () => {
      const spy = await showUsers(usersResponse([SARAH], 21));
      await userEvent.click(screen.getByTestId('pagination-button-next-results'));
      await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 }));

      await pick(MANHATTAN.officeCode);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, scopes: [MANHATTAN_SCOPE] }),
      );
    });

    test('should send every selection and reload with the rest when a pill is removed', async () => {
      const spy = await showUsers();
      await pick(BUFFALO.officeCode, MANHATTAN.officeCode);
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          limit: 20,
          offset: 0,
          scopes: [BUFFALO_SCOPE, MANHATTAN_SCOPE],
        }),
      );

      await userEvent.click(pillButtons()[0]);

      await waitFor(() => expect(pills()).toEqual(['Region 2 - Manhattan']));
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, scopes: [MANHATTAN_SCOPE] });
      // Focusing the filter is queued on the next animation frame; let it land first.
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      expect(pillButtons()[0]).toHaveFocus();
    });

    test('should focus the filter when the last pill is removed', async () => {
      const spy = await showUsers();
      await pick(MANHATTAN.officeCode);
      await waitFor(() => expect(pills()).toHaveLength(1));

      await userEvent.click(pillButtons()[0]);

      await waitFor(() => expect(scopeInput()).toHaveFocus());
      expect(pillRow()).not.toBeInTheDocument();
      expect(spy.mock.lastCall![0].scopes).toBeUndefined();
    });

    test('should clear the selection and keep the name search', async () => {
      const spy = await showUsers();
      await userEvent.type(nameFilter(), 'sarah');
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 0, name: 'sarah' }),
      );
      await pick(MANHATTAN.officeCode);
      await waitFor(() => expect(pills()).toHaveLength(1));

      await userEvent.click(document.querySelector(`#${FILTER_ID}-clear`)!);

      await waitFor(() => expect(pillRow()).not.toBeInTheDocument());
      expect(spy.mock.lastCall![0]).toEqual({ limit: 20, offset: 0, name: 'sarah' });
      expect(spy.mock.lastCall![0].scopes).toBeUndefined();
    });

    test('should say nothing matches when a selection finds no users', async () => {
      const spy = await showUsers();
      spy.mockResolvedValue(usersResponse([]));

      await pick(MANHATTAN.officeCode);

      await waitFor(() =>
        expect(emptyState()).toHaveTextContent('No CAMS users match your search criteria.'),
      );
      expect(count()).toHaveTextContent('0 CAMS Users');
    });

    test('should drop a user whose last matching permission is removed', async () => {
      const spy = await showUsers();
      await pick(MANHATTAN.officeCode);
      await waitFor(() => expect(table()).toBeInTheDocument());
      spy.mockClear();
      spy.mockResolvedValue(usersResponse([]));

      await act(async () => removeModalProps!.onSuccess(SARAH.id));

      expect(spy).toHaveBeenCalledExactlyOnceWith({
        limit: 20,
        offset: 0,
        scopes: [MANHATTAN_SCOPE],
      });
      expect(table()).not.toBeInTheDocument();
      expect(count()).toHaveTextContent('0 CAMS Users');
    });

    test('should show the previous page when a removal empties the last page', async () => {
      const spy = await showUsers(usersResponse([SARAH], 41));
      await pick(MANHATTAN.officeCode);
      const next = () => screen.getByTestId('pagination-button-next-results');
      await waitFor(() => expect(next()).toBeInTheDocument());
      spy.mockResolvedValueOnce(usersResponse([SARAH], 41, 20));
      await userEvent.click(next());
      await waitFor(() => expect(next()).toBeInTheDocument());
      spy.mockResolvedValueOnce(usersResponse([ALEX], 41, 40));
      await userEvent.click(next());
      await waitFor(() => expect(row(ALEX)).toBeInTheDocument());
      spy.mockClear();
      spy.mockResolvedValueOnce(usersResponse([], 40, 40));
      spy.mockResolvedValueOnce(usersResponse([SARAH], 40, 20));

      await act(async () => removeModalProps!.onSuccess(ALEX.id));

      const scopes = [MANHATTAN_SCOPE];
      expect(spy.mock.calls).toEqual([
        [{ limit: 20, offset: 40, scopes }],
        [{ limit: 20, offset: 20, scopes }],
      ]);
      expect(row(SARAH)).toBeInTheDocument();
      expect(emptyState()).not.toBeInTheDocument();
      expect(count()).toHaveTextContent('40 CAMS Users');
      expect(count()).toHaveFocus();
    });

    test('should show the page that is now last when the list shrinks by several pages', async () => {
      const spy = await showUsers(usersResponse([SARAH], 61));
      const next = () => screen.getByTestId('pagination-button-next-results');
      for (const offset of [20, 40, 60]) {
        await waitFor(() => expect(next()).toBeInTheDocument());
        spy.mockResolvedValueOnce(usersResponse([SARAH], 61, offset));
        await userEvent.click(next());
        await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset }));
      }
      await waitFor(() => expect(table()).toBeInTheDocument());
      spy.mockClear();
      spy.mockResolvedValueOnce(usersResponse([], 25, 60));
      spy.mockResolvedValue(usersResponse([ALEX], 25, 20));

      await act(async () => removeModalProps!.onSuccess(SARAH.id));
      expect(spy.mock.calls.map(([{ offset }]) => offset)).toEqual([60, 20]);

      await act(async () => removeModalProps!.onSuccess(ALEX.id));
      expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 });
    });

    test('should not look for an earlier page when nobody is left', async () => {
      const spy = await showUsers(usersResponse([SARAH], 21));
      spy.mockResolvedValueOnce(usersResponse([SARAH], 21, 20));
      await userEvent.click(screen.getByTestId('pagination-button-next-results'));
      await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 }));
      await waitFor(() => expect(table()).toBeInTheDocument());
      spy.mockClear();
      spy.mockResolvedValue(usersResponse([], 0, 20));

      await act(async () => removeModalProps!.onSuccess(SARAH.id));

      expect(spy).toHaveBeenCalledExactlyOnceWith({ limit: 20, offset: 20 });
      expect(emptyState()).toBeInTheDocument();
    });

    test('should disable the filter when office names fail to load', async () => {
      vi.spyOn(Api2, 'getOffices').mockRejectedValue(new Error('offices failed'));

      await showUsers();

      // The combobox applies `disabled` in an effect, a render after the table appears.
      await waitFor(() => expect(scopeInput()).toBeDisabled());
    });
  });

  describe('filtering by Roles', () => {
    const FILTER_ID = 'cams-users-role-filter';
    const REGION_FILTER_ID = 'cams-users-region-office-filter';
    const MANHATTAN_SCOPE = { regionId: '2', officeCode: MANHATTAN.officeCode };
    const FIRST_PAGE = { limit: 20, offset: 0 };

    const roleInput = () =>
      document.querySelector<HTMLInputElement>(`#${FILTER_ID}-combo-box-input`)!;
    const rolePills = () => [
      ...document.querySelectorAll<HTMLButtonElement>('[id^="pill-cams-users-role-pills-"]'),
    ];
    const labels = () => rolePills().map((pill) => pill.textContent);
    const clear = (filterId: string) =>
      userEvent.click(document.querySelector(`#${filterId}-clear`)!);
    const pick = (...values: string[]) => pickFrom(FILTER_ID, ...values);

    test('should offer the roles Add Permission offers, in the same order', async () => {
      await showUsers();

      await userEvent.click(roleInput());

      expect(document.querySelector('.cams-users__filters')).toContainElement(roleInput());
      expect(roleInput()).toHaveAccessibleName('Roles');
      expect(
        [...document.querySelectorAll(`#${FILTER_ID}-item-list [role="option"]`)].map(
          (option) => option.textContent,
        ),
      ).toEqual([
        'Auditor',
        'Case Assignment Manager',
        'Data Verifier',
        'Lead Trial Attorney',
        'Paralegal',
        'Super User',
        'Trial Attorney',
        'Trustee Admin',
      ]);
    });

    test('should count the chosen roles as roles', async () => {
      await showUsers();

      await pick(CamsRole.SuperUser, CamsRole.Auditor);

      await waitFor(() => expect(roleInput()).toHaveValue('2 roles'));
    });

    test('should load page 1 for the chosen roles and show each as a pill', async () => {
      const spy = await showUsers(usersResponse([SARAH], 21));
      await userEvent.click(screen.getByTestId('pagination-button-next-results'));
      await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ limit: 20, offset: 20 }));

      await pick(CamsRole.SuperUser, CamsRole.Auditor);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          ...FIRST_PAGE,
          roles: [CamsRole.SuperUser, CamsRole.Auditor],
        }),
      );
      expect(labels()).toEqual(['Super User', 'Auditor']);
    });

    test('should combine with region and office, name and email', async () => {
      const spy = await showUsers();

      await pick(CamsRole.Auditor);
      await pickFrom(REGION_FILTER_ID, MANHATTAN.officeCode);
      await userEvent.type(nameFilter(), 'sarah');
      await userEvent.type(emailFilter(), 'example');

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          ...FIRST_PAGE,
          name: 'sarah',
          email: 'example',
          scopes: [MANHATTAN_SCOPE],
          roles: [CamsRole.Auditor],
        }),
      );
    });

    test('should add a name still being typed to a role once typing stops', async () => {
      const spy = await showUsers();

      fireEvent.change(nameFilter(), { target: { value: 'sarah' } });
      await pick(CamsRole.Auditor);

      expect(spy).toHaveBeenCalledWith({ ...FIRST_PAGE, roles: [CamsRole.Auditor] });
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({
          ...FIRST_PAGE,
          name: 'sarah',
          roles: [CamsRole.Auditor],
        }),
      );
    });

    test('should share one pill row with regions and offices, each named for its filter', async () => {
      await showUsers();

      await pickFrom(REGION_FILTER_ID, MANHATTAN.officeCode);
      await pick(CamsRole.Auditor);

      const pillRow = document.querySelector<HTMLElement>('.cams-users__pills')!;
      expect(document.querySelectorAll('.cams-users__pills')).toHaveLength(1);
      expect(
        within(pillRow)
          .getAllByRole('button')
          .map((pill) => pill.getAttribute('aria-label')),
      ).toEqual([
        expect.stringMatching(/^Region and Offices.*Region 2 - Manhattan/),
        expect.stringMatching(/^Roles.*Auditor/),
      ]);
    });

    test('should keep focus on a pill while roles remain, then return it to the filter', async () => {
      const spy = await showUsers();
      await pickFrom(REGION_FILTER_ID, MANHATTAN.officeCode);
      await pick(CamsRole.Auditor, CamsRole.SuperUser);
      await waitFor(() => expect(rolePills()).toHaveLength(2));

      await userEvent.click(rolePills()[0]);

      await waitFor(() => expect(labels()).toEqual(['Super User']));
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      expect(rolePills()[0]).toHaveFocus();
      expect(spy).toHaveBeenLastCalledWith({
        ...FIRST_PAGE,
        scopes: [MANHATTAN_SCOPE],
        roles: [CamsRole.SuperUser],
      });

      await userEvent.click(rolePills()[0]);

      await waitFor(() => expect(roleInput()).toHaveFocus());
      expect(rolePills()).toHaveLength(0);
      expect(spy).toHaveBeenLastCalledWith({ ...FIRST_PAGE, scopes: [MANHATTAN_SCOPE] });
    });

    test('should clear each filter on its own, then list everyone', async () => {
      const spy = await showUsers();
      await pickFrom(REGION_FILTER_ID, MANHATTAN.officeCode);
      await pick(CamsRole.Auditor);

      await clear(REGION_FILTER_ID);
      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ ...FIRST_PAGE, roles: [CamsRole.Auditor] }),
      );
      expect(labels()).toEqual(['Auditor']);

      expect(document.querySelector(`#${FILTER_ID}-clear`)).toHaveAccessibleName(
        'Clear Roles filter',
      );
      spy.mockResolvedValue(usersResponse([SARAH, ALEX]));
      await clear(FILTER_ID);
      await waitFor(() => expect(row(ALEX)).toBeInTheDocument());
      expect(spy).toHaveBeenLastCalledWith(FIRST_PAGE);
      expect(document.querySelector('.cams-users__pills')).not.toBeInTheDocument();
    });

    test('should say nothing matches when a role finds no users', async () => {
      const spy = await showUsers();
      spy.mockResolvedValue(usersResponse([]));

      await pick(CamsRole.Auditor);

      await waitFor(() =>
        expect(emptyState()).toHaveTextContent('No CAMS users match your search criteria.'),
      );
    });

    test.each([
      {
        change: 'a grant with a chosen role',
        changed: () => modalProps!.onSuccess(SARAH.id),
        users: [{ ...SARAH, permissions: [permission(BUFFALO, CamsRole.Auditor)] }],
      },
      {
        change: 'a grant with another role, which leaves the list unchanged',
        changed: () => modalProps!.onSuccess(ALEX.id),
        users: [SARAH],
      },
      {
        change: 'the removal of a last matching permission',
        changed: () => removeModalProps!.onSuccess(SARAH.id),
        users: [],
      },
    ])('should reload with the roles after $change', async ({ changed, users }) => {
      const spy = await showUsers(usersResponse([SARAH, ALEX]));
      await pick(CamsRole.Auditor);
      await waitFor(() => expect(table()).toBeInTheDocument());
      spy.mockClear();
      spy.mockResolvedValue(usersResponse(users));

      await act(async () => changed());

      expect(spy).toHaveBeenCalledExactlyOnceWith({ ...FIRST_PAGE, roles: [CamsRole.Auditor] });
      expect(screen.queryAllByTestId('cams-user-email')).toHaveLength(users.length);
      expect(count()).toHaveTextContent(`${users.length} CAMS User`);
    });

    test('should stay available when office names fail to load', async () => {
      vi.spyOn(Api2, 'getOffices').mockRejectedValue(new Error('offices failed'));
      const spy = await showUsers();

      await pick(CamsRole.Auditor);

      await waitFor(() =>
        expect(spy).toHaveBeenLastCalledWith({ ...FIRST_PAGE, roles: [CamsRole.Auditor] }),
      );
    });
  });
});

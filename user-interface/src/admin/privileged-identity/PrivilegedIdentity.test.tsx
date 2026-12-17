import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PrivilegedIdentity, sortUserList, toComboOption } from './PrivilegedIdentity';
import * as FeatureFlagHook from '@/lib/hooks/UseFeatureFlags';
import Api2 from '@/lib/models/api2';
import MockData from '@common/cams/test-utilities/mock-data';
import { CamsUserReference, PrivilegedIdentityUser } from '@common/cams/users';
import TestingUtilities, { CamsUserEvent } from '@/lib/testing/testing-utilities';
import { RoleAndOfficeGroupNames } from '@common/cams/privileged-identity';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';

async function expectItemToBeDisabled(selector: string) {
  let item;
  await waitFor(() => {
    item = document.querySelector(selector);
    expect(item).toBeInTheDocument();
  });
  expect(item!).toBeDisabled();
}

async function expectItemToBeEnabled(selector: string) {
  let item;
  await waitFor(() => {
    item = document.querySelector(selector);
    expect(item).toBeInTheDocument();
  });
  expect(item!).not.toBeDisabled();
}

describe('Privileged Identity screen tests', () => {
  const { env } = process;
  let mockUserList: CamsUserReference[];
  let mockGroups: RoleAndOfficeGroupNames;
  let officeListItemId: string;
  let roleListItemId: string;
  let mockUserRecord: PrivilegedIdentityUser;
  let userEvent: CamsUserEvent;

  const officeListComboBoxContainer = `#office-list .input-container`;
  const roleListComboBoxContainer = `#role-list .input-container`;
  const dateInputId = 'privileged-expiration-date';
  const mockDate1 = `${new Date().getFullYear() + 1}-01-01`;

  async function expectComboBoxToBeDisabled(selector: string) {
    expect(document.querySelector(selector)).toHaveClass('disabled');
  }

  async function expectComboBoxToBeEnabled(selector: string) {
    expect(document.querySelector(selector)).not.toHaveClass('disabled');
  }

  async function expectFormToBeDisabled() {
    await expectComboBoxToBeDisabled(`${officeListComboBoxContainer}`);
    await expectComboBoxToBeDisabled(`${roleListComboBoxContainer}`);
    await expectItemToBeDisabled(`#${dateInputId}`);
    await expectItemToBeDisabled(`#delete-button`);
    await expectItemToBeDisabled(`#save-button`);
    await expectItemToBeDisabled(`#cancel-button`);
  }

  async function expectFormToBeEnabled() {
    await expectComboBoxToBeEnabled(`${officeListComboBoxContainer}`);
    await expectComboBoxToBeEnabled(`${roleListComboBoxContainer}`);
    await expectItemToBeEnabled(`#${dateInputId}`);
    await expectItemToBeEnabled(`#cancel-button`);
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    process.env = {
      ...env,
      CAMS_USE_FAKE_API: 'true',
    };

    userEvent = TestingUtilities.setupUserEvent();
    mockUserList = MockData.buildArray(MockData.getCamsUserReference, 5);
    mockGroups = {
      offices: ['USTP CAMS Office A', 'USTP CAMS Office B', 'USTP CAMS Office C'],
      roles: ['USTP CAMS Role A', 'USTP CAMS Role B', 'USTP CAMS Role C'],
    };
    officeListItemId = `office-list-option-item-${mockGroups.offices.length - 1}`;
    roleListItemId = `role-list-option-item-${mockGroups.roles.length - 1}`;

    mockUserRecord = {
      id: mockUserList[0].id,
      documentType: 'PRIVILEGED_IDENTITY_USER',
      name: mockUserList[0].name,
      claims: {
        groups: [mockGroups.offices[0], mockGroups.roles[0]],
      },
      expires: mockDate1,
    };

    const mockFeatureFlags = {
      'privileged-identity-management': true,
    };
    vi.spyOn(FeatureFlagHook, 'default').mockReturnValue(mockFeatureFlags);

    vi.spyOn(Api2, 'getRoleAndOfficeGroupNames').mockResolvedValue({
      data: mockGroups,
    });
    vi.spyOn(Api2, 'getPrivilegedIdentityUsers').mockResolvedValue({
      data: MockData.buildArray(MockData.getCamsUserReference, 5),
    });
  });

  function renderWithoutProps() {
    render(<PrivilegedIdentity />);
  }

  test('should return a ComboOption for given groupName', async () => {
    const groupName = 'USTP CAMS test string';
    const expectedComboOption = {
      value: groupName,
      label: 'test string',
    };
    expect(toComboOption(groupName)).toEqual(expectedComboOption);
  });

  test('Should sort user', async () => {
    const userA: CamsUserReference = {
      id: '1',
      name: 'user A',
    };
    const userZ: CamsUserReference = {
      id: '1',
      name: 'user Z',
    };

    expect(sortUserList(userA, userZ)).toEqual(-1);
    expect(sortUserList(userZ, userA)).toEqual(1);
    expect(sortUserList(userA, { id: '2', name: 'user A' })).toEqual(0);
  });

  test('should display an error alert when initial data fails to load', async () => {
    const errorMessage = 'some server error';
    vi.spyOn(Api2, 'getRoleAndOfficeGroupNames').mockRejectedValue(new Error(errorMessage));
    const globalAlertSpy = TestingUtilities.spyOnGlobalAlert();

    renderWithoutProps();

    await waitFor(() => {
      expect(globalAlertSpy.error).toHaveBeenCalledWith(
        `Failed to load Privileged Identity data. ${errorMessage}`,
      );
    });
  });

  test('should clear the form when the selected user is deselected', async () => {
    vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockResolvedValue({ data: mockUserRecord });

    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    const userItem = screen.getByTestId('user-list-option-item-0');
    await userEvent.click(userItem);

    await expectItemToBeEnabled(`#delete-button`);

    // Clicking the already-selected item again deselects it (single-select toggle).
    await userEvent.click(userItem);

    await expectItemToBeDisabled(`#delete-button`);
    await expectItemToBeDisabled(`#save-button`);
  });

  test('should show alert if feature flag is not set', async () => {
    const mockFeatureFlags = {
      'privileged-identity-management': false,
    };
    vi.spyOn(FeatureFlagHook, 'default').mockReturnValue(mockFeatureFlags);

    renderWithoutProps();
    expect(
      screen.getByTestId('alert-container-privileged-identity-disabled-alert'),
    ).toBeInTheDocument();
  });

  test('should load form when feature flag resolves from false to true', async () => {
    vi.spyOn(FeatureFlagHook, 'default')
      .mockReturnValueOnce({ 'privileged-identity-management': false })
      .mockReturnValue({ 'privileged-identity-management': true });

    const { rerender } = render(<PrivilegedIdentity />);

    expect(
      screen.getByTestId('alert-container-privileged-identity-disabled-alert'),
    ).toBeInTheDocument();
    expect(Api2.getRoleAndOfficeGroupNames).not.toHaveBeenCalled();

    rerender(<PrivilegedIdentity />);

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    expect(Api2.getRoleAndOfficeGroupNames).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('user-list-option-item-4')).toBeInTheDocument();
  });

  test('should initially load screen with form disabled until a user is selected', async () => {
    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    await expectFormToBeDisabled();

    expect(screen.queryByTestId(officeListItemId)).not.toBeInTheDocument();
    expect(screen.queryByTestId(roleListItemId)).not.toBeInTheDocument();

    const userItem = screen.getByTestId('user-list-option-item-4');
    expect(userItem).toBeInTheDocument();

    await userEvent.click(userItem);

    await waitFor(() => {
      expectComboBoxToBeEnabled(`${officeListComboBoxContainer}`);
      expectComboBoxToBeEnabled(`${roleListComboBoxContainer}`);
      expect(document.querySelector(`#${dateInputId}`)).not.toBeDisabled();
      expect(document.querySelector('#cancel-button')).not.toBeDisabled();
    });

    expect(screen.getByTestId(officeListItemId)).toBeInTheDocument();
    expect(screen.getByTestId(roleListItemId)).toBeInTheDocument();
    expect(screen.getByTestId('privileged-expiration-date')).toBeInTheDocument();

    await expectItemToBeDisabled(`#delete-button`);
    await expectItemToBeDisabled(`#save-button`);
  });

  test('should enable cancel button after selecting a user and save button after filling everything out. Delete should always be disabled for a new entry.', async () => {
    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    const userItem = screen.getByTestId('user-list-option-item-4');
    expect(userItem).toBeInTheDocument();

    await userEvent.click(userItem);

    await waitFor(() => {
      expect(document.querySelector('#cancel-button')).not.toBeDisabled();
    });

    await expectItemToBeEnabled(`#cancel-button`);
    await expectItemToBeDisabled(`#delete-button`);
    await expectItemToBeDisabled(`#save-button`);

    const officeListItem = screen.getByTestId(officeListItemId);
    await userEvent.click(officeListItem);

    await expectItemToBeEnabled(`#cancel-button`);
    await expectItemToBeDisabled(`#delete-button`);
    await expectItemToBeDisabled(`#save-button`);

    const roleListItem = screen.getByTestId(roleListItemId);
    await userEvent.click(roleListItem);

    await expectItemToBeEnabled(`#cancel-button`);
    await expectItemToBeDisabled(`#delete-button`);
    await expectItemToBeDisabled(`#save-button`);

    const dateInput = document.querySelector(`#${dateInputId}`);
    // NOTE For some reason (known issue) a date input element cannot be changed by typing a date
    // in the format that the UI expects. The date may only be changed using a change event, and
    // the format must be in YYYY-DD-MM format.
    await userEvent.type(dateInput!, mockDate1);

    await expectItemToBeEnabled(`#cancel-button`);
    await expectItemToBeEnabled(`#save-button`);
    await expectItemToBeDisabled(`#delete-button`);
  });

  test('should enable delete button if user record was previously saved. Save button should be disabled until something is changed.', async () => {
    vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockResolvedValue({ data: mockUserRecord });

    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    const userItem = screen.getByTestId('user-list-option-item-0');
    expect(userItem).toBeInTheDocument();
    await userEvent.click(userItem);

    await expectItemToBeEnabled(`#cancel-button`);
    await expectItemToBeDisabled(`#save-button`);
    await expectItemToBeEnabled(`#delete-button`);
    // With cams-role-assignments off, an elevation saved as AD groups still applies.
    expect(document.querySelector('#privileged-identity-re-elevate-alert')).not.toBeInTheDocument();

    // Wait for role ComboBox to be enabled after user selection
    await waitFor(() => {
      expectComboBoxToBeEnabled(roleListComboBoxContainer);
    });

    // Expand the role list dropdown
    const roleExpandButton = document.querySelector('#role-list-expand') as HTMLButtonElement;
    expect(roleExpandButton).toBeInTheDocument();
    await userEvent.click(roleExpandButton);

    // Wait for dropdown to be visible
    await waitFor(() => {
      const dropdown = document.querySelector('#role-list-item-list');
      expect(dropdown).toBeInTheDocument();
    });

    const roleListItem = await screen.findByTestId(roleListItemId);
    await userEvent.click(roleListItem);

    // Verify the item was clicked by checking if it has the selected class
    await waitFor(() => {
      expect(roleListItem).toHaveClass('selected');
    });

    // Now the save button should be enabled
    await waitFor(() => {
      const saveButton = document.querySelector('#save-button') as HTMLButtonElement;
      expect(saveButton).not.toBeDisabled();
    });
    await expectItemToBeEnabled(`#cancel-button`);
    await expectItemToBeEnabled(`#delete-button`);

    // Re-expand dropdown for second click
    await userEvent.click(roleExpandButton);
    await waitFor(() => {
      expect(document.querySelector('#role-list-item-list')).toBeInTheDocument();
    });

    await userEvent.click(roleListItem);

    await expectItemToBeDisabled(`#save-button`);

    await expectItemToBeEnabled(`#cancel-button`);
    await expectItemToBeEnabled(`#delete-button`);
  });

  test('should clear form when clicking cancel button.', async () => {
    vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockResolvedValue({ data: mockUserRecord });

    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    await expectFormToBeDisabled();

    const userItem = screen.getByTestId('user-list-option-item-0');
    expect(userItem).not.toHaveClass('selected');
    await userEvent.click(userItem);
    expect(userItem).toHaveClass('selected');

    await expectFormToBeEnabled();

    const cancelButton = document.querySelector('#cancel-button');
    await userEvent.click(cancelButton!);

    await expectFormToBeDisabled();
    expect(userItem).not.toHaveClass('selected');
  });

  test('should save record when clicking save.', async () => {
    vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockResolvedValue({ data: mockUserRecord });
    const putSpy = vi.spyOn(Api2, 'putPrivilegedIdentityUser').mockResolvedValue();
    const globalAlertSpy = TestingUtilities.spyOnGlobalAlert();

    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    const userItem = screen.getByTestId('user-list-option-item-0');
    await userEvent.click(userItem);

    expectComboBoxToBeEnabled(`${roleListComboBoxContainer}`);

    // Expand the role list dropdown
    const roleExpandButton = document.querySelector('#role-list-expand') as HTMLButtonElement;
    await userEvent.click(roleExpandButton);

    const roleListItem = screen.getByTestId(roleListItemId);
    await userEvent.click(roleListItem);

    await waitFor(() => expectItemToBeEnabled(`#save-button`));

    const saveButton = document.querySelector('#save-button');
    await userEvent.click(saveButton!);

    expect(putSpy).toHaveBeenCalledWith(expect.any(String), {
      groups: [mockGroups.roles[0], mockGroups.roles[2], mockGroups.offices[0]],
      expires: mockDate1,
    });
    expect(globalAlertSpy.success).toHaveBeenCalled();
  });

  test('should display warning alert if save fails.', async () => {
    vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockResolvedValue({ data: mockUserRecord });
    const putSpy = vi.spyOn(Api2, 'putPrivilegedIdentityUser').mockRejectedValue(new Error());
    const globalAlertSpy = TestingUtilities.spyOnGlobalAlert();

    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    const userItem = screen.getByTestId('user-list-option-item-0');
    await userEvent.click(userItem);

    await expectComboBoxToBeEnabled(`${roleListComboBoxContainer}`);

    // Expand the role list dropdown
    const roleExpandButton = document.querySelector('#role-list-expand') as HTMLButtonElement;
    await userEvent.click(roleExpandButton);

    const roleListItem = screen.getByTestId(roleListItemId);
    await userEvent.click(roleListItem);

    await waitFor(() => expectItemToBeEnabled(`#save-button`));

    const saveButton = document.querySelector('#save-button');
    await userEvent.click(saveButton!);

    expect(putSpy).toHaveBeenCalled();
    expect(globalAlertSpy.warning).toHaveBeenCalled();
  });

  test('should delete record when clicking delete.', async () => {
    vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockResolvedValue({ data: mockUserRecord });
    const deleteSpy = vi.spyOn(Api2, 'deletePrivilegedIdentityUser').mockResolvedValue();
    const globalAlertSpy = TestingUtilities.spyOnGlobalAlert();

    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    const userItem = screen.getByTestId('user-list-option-item-0');
    await userEvent.click(userItem);

    const deleteButton = document.querySelector('#delete-button');
    expect(deleteButton!).toBeEnabled();
    await userEvent.click(deleteButton!);

    expect(deleteSpy).toHaveBeenCalled();
    expect(globalAlertSpy.success).toHaveBeenCalled();
  });

  test('should display warning alert if delete fails.', async () => {
    vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockResolvedValue({ data: mockUserRecord });
    const deleteSpy = vi.spyOn(Api2, 'deletePrivilegedIdentityUser').mockRejectedValue(new Error());
    const globalAlertSpy = TestingUtilities.spyOnGlobalAlert();

    renderWithoutProps();

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });

    const userItem = screen.getByTestId('user-list-option-item-0');
    await userEvent.click(userItem);

    const deleteButton = document.querySelector('#delete-button');
    expect(deleteButton!).toBeEnabled();
    await userEvent.click(deleteButton!);

    expect(deleteSpy).toHaveBeenCalled();
    expect(globalAlertSpy.warning).toHaveBeenCalled();
  });

  test('should let an elevation saved as CAMS roles and offices be deleted, and say it does not apply', async () => {
    vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockResolvedValue({
      data: {
        ...mockUserRecord,
        claims: { groups: [], roles: [CamsRole.Auditor], officeCodes: ['USTP_CAMS_Office_A'] },
      },
    });
    const deleteSpy = vi.spyOn(Api2, 'deletePrivilegedIdentityUser').mockResolvedValue();

    renderWithoutProps();
    await waitFor(() => {
      expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
    });
    await userEvent.click(screen.getByTestId('user-list-option-item-0'));

    await waitFor(() =>
      expect(document.querySelector('#privileged-identity-cams-format-alert')).toBeInTheDocument(),
    );
    await expectItemToBeEnabled('#delete-button');
    await userEvent.click(document.querySelector('#delete-button')!);

    expect(deleteSpy).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        document.querySelector('#privileged-identity-cams-format-alert'),
      ).not.toBeInTheDocument(),
    );
  });

  describe('with cams-role-assignments on', () => {
    const MANHATTAN = MOCKED_USTP_OFFICES_ARRAY.find((o) => o.officeName === 'Manhattan')!;
    const BUFFALO = MOCKED_USTP_OFFICES_ARRAY.find((o) => o.officeName === 'Buffalo')!;
    const HARPER: CamsUserReference = { id: 'okta-harper', name: 'Harper' };
    function optionItem(list: 'role-list' | 'office-list', label: string): Element {
      const item = [...document.querySelectorAll(`[data-testid^="${list}-option-item-"]`)].find(
        (option) => option.textContent?.trim() === label,
      );
      if (!item) throw new Error(`Option '${label}' not found in ${list}`);
      return item;
    }
    const roleItem = (label: string) => optionItem('role-list', label);
    const officeItem = (label: string) => optionItem('office-list', label);
    const reElevateAlert = () => document.querySelector('#privileged-identity-re-elevate-alert');
    const labels = (list: string) =>
      [...document.querySelectorAll(`[data-testid^="${list}-option-item-"]`)].map((item) =>
        item.textContent?.trim(),
      );

    beforeEach(() => {
      vi.spyOn(FeatureFlagHook, 'default').mockReturnValue({
        'privileged-identity-management': true,
        'cams-role-assignments': true,
      });
      vi.spyOn(Api2, 'getOffices').mockResolvedValue({ data: [MANHATTAN, BUFFALO] });
      vi.spyOn(Api2, 'getPrivilegedIdentityUsers').mockResolvedValue({ data: [HARPER] });
    });

    async function selectUserWith(record?: PrivilegedIdentityUser) {
      const read = vi.spyOn(Api2, 'getPrivilegedIdentityUser');
      if (record) read.mockResolvedValue({ data: record });
      else read.mockRejectedValue(new Error('Not found'));
      renderWithoutProps();
      await waitFor(() => {
        expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
      });
      await userEvent.click(screen.getByTestId('user-list-option-item-0'));
      await expectItemToBeEnabled('#cancel-button');
    }

    test('should offer CAMS roles and offices, and save the choice as roles and office codes', async () => {
      const putSpy = vi.spyOn(Api2, 'putPrivilegedIdentityUser').mockResolvedValue();
      await selectUserWith();

      expect(labels('role-list')).toEqual([
        'Case Assignment Manager',
        'Trial Attorney',
        'Lead Trial Attorney',
        'Data Verifier',
        'Trustee Admin',
        'Auditor',
        'Paralegal',
      ]);
      expect(labels('office-list')).toEqual(['Region 2 - Buffalo', 'Region 2 - Manhattan']);
      expect(Api2.getRoleAndOfficeGroupNames).not.toHaveBeenCalled();

      await userEvent.click(roleItem('Trial Attorney'));
      await userEvent.click(officeItem('Region 2 - Manhattan'));
      await userEvent.type(document.querySelector(`#${dateInputId}`)!, mockDate1);
      await expectItemToBeEnabled('#save-button');
      await userEvent.click(document.querySelector('#save-button')!);

      expect(putSpy).toHaveBeenCalledWith(HARPER.id, {
        roles: [CamsRole.TrialAttorney],
        officeCodes: [MANHATTAN.officeCode],
        expires: mockDate1,
      });
    });

    test("should show a saved elevation's roles and offices as selected", async () => {
      await selectUserWith({
        ...mockUserRecord,
        claims: { groups: [], roles: [CamsRole.Auditor], officeCodes: [BUFFALO.officeCode] },
      });

      await waitFor(() => expect(roleItem('Auditor')).toHaveClass('selected'));
      expect(officeItem('Region 2 - Buffalo')).toHaveClass('selected');
      expect(officeItem('Region 2 - Manhattan')).not.toHaveClass('selected');
      expect(reElevateAlert()).not.toBeInTheDocument();
      await expectItemToBeDisabled('#save-button');
      await expectItemToBeEnabled('#delete-button');
    });

    test('should need at least one role and one office to save', async () => {
      await selectUserWith();
      await userEvent.click(officeItem('Region 2 - Manhattan'));
      fireEvent.change(document.querySelector(`#${dateInputId}`)!, {
        target: { value: mockDate1 },
      });
      await expectItemToBeDisabled('#save-button');

      await userEvent.click(document.querySelector('#role-list-expand')!);
      await userEvent.click(roleItem('Trial Attorney'));
      await expectItemToBeEnabled('#save-button');

      await userEvent.click(document.querySelector('#office-list-expand')!);
      await userEvent.click(officeItem('Region 2 - Manhattan'));
      await expectItemToBeDisabled('#save-button');
    });

    describe('switching users', () => {
      const QUINN: CamsUserReference = { id: 'okta-quinn', name: 'Quinn' };
      const adFormat = (user: CamsUserReference): PrivilegedIdentityUser => ({
        ...mockUserRecord,
        ...user,
        claims: { groups: ['USTP CAMS Trial Attorney', MANHATTAN.idpGroupName] },
      });
      const camsFormat = (user: CamsUserReference, role: CamsRoleType, officeCode: string) => ({
        ...mockUserRecord,
        ...user,
        claims: { groups: [], roles: [role], officeCodes: [officeCode] },
      });
      const userItem = (name: string) =>
        [...document.querySelectorAll('[data-testid^="user-list-option-item-"]')].find(
          (item) => item.textContent?.trim() === name,
        )!;
      async function selectUser(name: string) {
        await userEvent.click(document.querySelector('#user-list-expand')!);
        await userEvent.click(userItem(name));
      }

      /** Each user's elevation read; a user with none gets the 404 the API returns. */
      async function renderWithElevations(
        reads: Record<string, () => Promise<{ data: PrivilegedIdentityUser }>>,
      ) {
        vi.spyOn(Api2, 'getPrivilegedIdentityUsers').mockResolvedValue({ data: [HARPER, QUINN] });
        vi.spyOn(Api2, 'getPrivilegedIdentityUser').mockImplementation(
          (userId: string) => reads[userId]?.() ?? Promise.reject(new Error('Not found')),
        );
        renderWithoutProps();
        await waitFor(() => {
          expect(document.querySelector('.loading-spinner-caption')).not.toBeInTheDocument();
        });
      }

      test('should clear the re-elevate alert when the next user selected has no elevation', async () => {
        await renderWithElevations({ [HARPER.id]: async () => ({ data: adFormat(HARPER) }) });
        await selectUser('Harper');
        await waitFor(() => expect(reElevateAlert()).toBeInTheDocument());

        await selectUser('Quinn');

        await waitFor(() => expect(Api2.getPrivilegedIdentityUser).toHaveBeenCalledWith(QUINN.id));
        await waitFor(() => expect(reElevateAlert()).not.toBeInTheDocument());
      });

      test('should clear the re-elevate alert on cancel', async () => {
        await renderWithElevations({ [HARPER.id]: async () => ({ data: adFormat(HARPER) }) });
        await selectUser('Harper');
        await waitFor(() => expect(reElevateAlert()).toBeInTheDocument());

        await userEvent.click(document.querySelector('#cancel-button')!);

        await waitFor(() => expect(reElevateAlert()).not.toBeInTheDocument());
      });

      test('should not offer Save for a user with no elevation after one with an elevation', async () => {
        await renderWithElevations({
          [HARPER.id]: async () => ({
            data: camsFormat(HARPER, CamsRole.Auditor, BUFFALO.officeCode),
          }),
        });
        await selectUser('Harper');
        await waitFor(() => expect(roleItem('Auditor')).toHaveClass('selected'));

        await selectUser('Quinn');

        await waitFor(() => expect(roleItem('Auditor')).not.toHaveClass('selected'));
        await expectItemToBeDisabled('#save-button');
      });

      test('should not offer Save for an elevation that does not apply after one that does', async () => {
        await renderWithElevations({
          [HARPER.id]: async () => ({
            data: camsFormat(HARPER, CamsRole.Auditor, BUFFALO.officeCode),
          }),
          [QUINN.id]: async () => ({ data: adFormat(QUINN) }),
        });
        await selectUser('Harper');
        await waitFor(() => expect(roleItem('Auditor')).toHaveClass('selected'));

        await selectUser('Quinn');

        await waitFor(() => expect(reElevateAlert()).toBeInTheDocument());
        await expectItemToBeDisabled('#save-button');
      });

      test('should not offer Save after an edit is discarded', async () => {
        await renderWithElevations({
          [HARPER.id]: async () => ({
            data: camsFormat(HARPER, CamsRole.Auditor, BUFFALO.officeCode),
          }),
        });
        await selectUser('Harper');
        await waitFor(() => expect(roleItem('Auditor')).toHaveClass('selected'));
        await userEvent.click(document.querySelector('#role-list-expand')!);
        await userEvent.click(roleItem('Trial Attorney'));
        await expectItemToBeEnabled('#save-button');

        await userEvent.click(document.querySelector('#cancel-button')!);

        await expectItemToBeDisabled('#save-button');
      });

      test('should ignore the elevation of a user who is no longer selected', async () => {
        let answerHarper!: (value: { data: PrivilegedIdentityUser }) => void;
        await renderWithElevations({
          [HARPER.id]: () => new Promise((resolve) => (answerHarper = resolve)),
          [QUINN.id]: async () => ({
            data: camsFormat(QUINN, CamsRole.Auditor, BUFFALO.officeCode),
          }),
        });
        await selectUser('Harper');
        await selectUser('Quinn');
        await waitFor(() => expect(roleItem('Auditor')).toHaveClass('selected'));

        await act(async () =>
          answerHarper({ data: camsFormat(HARPER, CamsRole.TrialAttorney, MANHATTAN.officeCode) }),
        );

        expect(roleItem('Auditor')).toHaveClass('selected');
        expect(roleItem('Trial Attorney')).not.toHaveClass('selected');
        expect(officeItem('Region 2 - Manhattan')).not.toHaveClass('selected');
      });
    });

    test('should say an elevation saved as AD groups must be re-elevated, and replace it on save', async () => {
      const putSpy = vi.spyOn(Api2, 'putPrivilegedIdentityUser').mockResolvedValue();
      await selectUserWith({
        ...mockUserRecord,
        claims: { groups: ['USTP CAMS Trial Attorney', MANHATTAN.idpGroupName] },
      });

      await waitFor(() => expect(reElevateAlert()).toBeInTheDocument());
      await expectItemToBeEnabled('#delete-button');

      await userEvent.click(roleItem('Trial Attorney'));
      await userEvent.click(officeItem('Region 2 - Manhattan'));
      await expectItemToBeEnabled('#save-button');
      await userEvent.click(document.querySelector('#save-button')!);

      expect(putSpy).toHaveBeenCalledWith(HARPER.id, {
        roles: [CamsRole.TrialAttorney],
        officeCodes: [MANHATTAN.officeCode],
        expires: mockUserRecord.expires,
      });
      await waitFor(() => expect(reElevateAlert()).not.toBeInTheDocument());
    });
  });
});

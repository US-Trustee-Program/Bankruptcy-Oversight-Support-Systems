import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import Api2 from '@/lib/models/api2';
import TestingUtilities from '@/lib/testing/testing-utilities';
import { CamsRole } from '@common/cams/roles';
import {
  ALL_SCOPE,
  NO_REGION,
  RoleAssignmentGrantResult,
  UserRoleAssignment,
} from '@common/cams/user-access';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import { AddPermissionModal, AddPermissionModalRef } from './AddPermissionModal';
import { toScopeOptions } from './scope-options';

const MODAL_ID = 'add-permission-modal';
const MODAL_WRAPPER = `modal-${MODAL_ID}`;
const SUBMIT_BTN = `button-${MODAL_ID}-submit-button`;
const CANCEL_BTN = `button-${MODAL_ID}-cancel-button`;
const ROLE_ID = `${MODAL_ID}-role`;
const OFFICE_ID = `${MODAL_ID}-office`;

const MANHATTAN = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!;
const BUFFALO = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Buffalo')!;
const SEATTLE = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_18_Office_Seattle')!;
const OFFICES = [SEATTLE, MANHATTAN, BUFFALO];

const SARAH = { id: 'okta-sarah', name: 'Sarah Williams' };

// scope-options.test.ts pins the order; the modal offers whatever toScopeOptions builds.
const SCOPE_LABELS_IN_ORDER = toScopeOptions(OFFICES).map((option) => option.label);
const MANHATTAN_INDEX = SCOPE_LABELS_IN_ORDER.indexOf('Region 2 - Manhattan');
const REGION_2_INDEX = SCOPE_LABELS_IN_ORDER.indexOf('Region 2 - All Offices');
const NATIONAL_INDEX = SCOPE_LABELS_IN_ORDER.indexOf('All Regions');
const ROLE_LABELS_IN_ORDER = [
  'Auditor',
  'Case Assignment Manager',
  'Data Verifier',
  'Lead Trial Attorney',
  'Paralegal',
  'Privileged Identity User',
  'Super User',
  'Trial Attorney',
  'Trustee Admin',
];
const TRIAL_ATTORNEY_INDEX = ROLE_LABELS_IN_ORDER.indexOf('Trial Attorney');
const SUPER_USER_INDEX = ROLE_LABELS_IN_ORDER.indexOf('Super User');
const PRIVILEGED_IDENTITY_INDEX = ROLE_LABELS_IN_ORDER.indexOf('Privileged Identity User');
// Ends with a period, as the other "try again" messages do (e.g. AddSoftwareModal's).
const SAVE_FAILED = 'Unable to save permission. Please try again.';
const GRANTED: { data: RoleAssignmentGrantResult } = {
  data: {
    permission: { regionId: '2', officeCode: MANHATTAN.officeCode } as UserRoleAssignment,
    replaced: [],
  },
};
const roleInput = () => document.querySelector(`#${ROLE_ID}-combo-box-input`);
const officeInput = () => document.querySelector(`#${OFFICE_ID}-combo-box-input`);

describe('AddPermissionModal', () => {
  let modalRef: React.RefObject<AddPermissionModalRef | null>;
  let onSuccess: (userId: string) => void;
  let globalAlert: ReturnType<typeof TestingUtilities.spyOnGlobalAlert>;

  beforeEach(() => {
    vi.restoreAllMocks();
    globalAlert = TestingUtilities.spyOnGlobalAlert();
    modalRef = React.createRef<AddPermissionModalRef>();
    onSuccess = vi.fn();
    render(
      <AddPermissionModal
        ref={modalRef}
        modalId={MODAL_ID}
        offices={OFFICES}
        onSuccess={onSuccess}
      />,
    );
  });

  async function openFor(user = SARAH) {
    act(() => modalRef.current?.show(user));
    await waitFor(() => expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-visible'));
  }

  function optionLabels(comboBoxId: string) {
    return Array.from(
      document.querySelectorAll(
        `#${comboBoxId}-item-list-container [data-testid^="${comboBoxId}-option-item-"]`,
      ),
      (item) => item.textContent,
    );
  }

  async function fillIn({ role = true, office = true } = {}) {
    if (role) await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, TRIAL_ATTORNEY_INDEX);
    if (office) {
      await TestingUtilities.toggleComboBoxItemSelection(OFFICE_ID, MANHATTAN_INDEX);
      // ComboBox returns focus to its input in a requestAnimationFrame after a selection. Until
      // then focus sits on the clicked option, whose keydown handler consumes Escape.
      await waitFor(() => expect(officeInput()).toHaveFocus());
    }
  }

  const submitButton = () => screen.getByTestId(SUBMIT_BTN);

  test('should be titled for the user it was opened for', async () => {
    await openFor();

    expect(screen.getByRole('heading', { name: 'Add Permission to Sarah Williams' })).toBeVisible();
  });

  test('should offer every role label, including Super User and Privileged Identity User', async () => {
    await openFor();

    expect(optionLabels(ROLE_ID)).toEqual(ROLE_LABELS_IN_ORDER);
  });

  test('should offer the scope options for the given offices', async () => {
    await openFor();

    expect(optionLabels(OFFICE_ID)).toEqual(SCOPE_LABELS_IN_ORDER);
  });

  test('should keep Save disabled with a region and office but no role until a role is chosen', async () => {
    await openFor();

    await fillIn({ role: false });
    expect(submitButton()).toBeDisabled();

    await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, TRIAL_ATTORNEY_INDEX);
    await waitFor(() => expect(submitButton()).toBeEnabled());
  });

  test('should enable Save once a role is chosen, with Region and Office left blank', async () => {
    await openFor();

    await fillIn({ office: false });

    expect(submitButton()).toBeEnabled();
  });

  test('should say which fields are required', async () => {
    await openFor();

    expect(screen.getByTestId(MODAL_WRAPPER)).toHaveTextContent('indicates a required field');
  });

  test.each([
    { field: 'Role', comboBoxId: ROLE_ID, required: true },
    { field: 'Region and Office', comboBoxId: OFFICE_ID, required: false },
  ])('should mark $field required: $required', async ({ comboBoxId, required }) => {
    await openFor();

    const marker = document.querySelector(`#${comboBoxId}-label .required-form-field`);
    expect(marker !== null).toBe(required);
  });

  test('should say that a blank Region and Office grants No Region, linked to the field', async () => {
    await openFor();

    const hint = document.querySelector(`#${OFFICE_ID}-hint`);
    expect(hint).toHaveTextContent(
      'Leave blank to grant the role with No Region: it applies to no office.',
    );
    const describedBy = officeInput()?.getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(describedBy).toContain(`${OFFICE_ID}-hint`);
  });

  test('should disable Save again when the role is cleared', async () => {
    await openFor();
    await fillIn();
    expect(submitButton()).toBeEnabled();

    await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, TRIAL_ATTORNEY_INDEX, false);

    await waitFor(() => expect(submitButton()).toBeDisabled());
  });

  test('should keep Save enabled when the region and office is cleared', async () => {
    await openFor();
    await fillIn();

    await TestingUtilities.toggleComboBoxItemSelection(OFFICE_ID, MANHATTAN_INDEX, false);

    await waitFor(() => expect(officeInput()).toHaveValue(''));
    expect(submitButton()).toBeEnabled();
  });

  test('should save the grant, close, announce success and tell the caller', async () => {
    const postSpy = vi.spyOn(Api2, 'grantPermission').mockResolvedValue(GRANTED);
    await openFor();
    await fillIn();

    await userEvent.click(submitButton());

    await waitFor(() => expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-hidden'));
    expect(postSpy).toHaveBeenCalledWith({
      userId: SARAH.id,
      role: CamsRole.TrialAttorney,
      regionId: MANHATTAN.regionId,
      officeCode: MANHATTAN.officeCode,
    });
    expect(globalAlert.success).toHaveBeenCalledWith(
      'New permission successfully added to Sarah Williams: Trial Attorney, Region 2 - Manhattan.',
    );
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith(SARAH.id);
  });

  test('should show progress and disable Save while saving', async () => {
    let finish: () => void = () => {};
    vi.spyOn(Api2, 'grantPermission').mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve(GRANTED);
      }),
    );
    await openFor();
    await fillIn();

    await userEvent.click(submitButton());

    const savingSpinner = () => screen.queryByTestId(`${MODAL_ID}-saving`);
    expect(savingSpinner()).toHaveTextContent('Adding permission...');
    // The status announces it; the spinner, a live region of its own, must not announce it again.
    expect(savingSpinner()).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId(`${MODAL_ID}-status`)).toHaveTextContent('Adding permission...');
    expect(submitButton()).toBeDisabled();
    await act(async () => finish());
    await waitFor(() => expect(savingSpinner()).not.toBeInTheDocument());
    expect(screen.getByTestId(`${MODAL_ID}-status`)).toBeEmptyDOMElement();
  });

  test('should keep the modal open with the entries and explain a failed save', async () => {
    vi.spyOn(Api2, 'grantPermission').mockRejectedValue(new Error('500'));
    await openFor();
    await fillIn();

    await userEvent.click(submitButton());

    const error = await screen.findByText(SAVE_FAILED);
    expect(error.closest('[role="alert"]')).toBeInTheDocument();
    expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-visible');
    await waitFor(() => expect(submitButton()).toBeEnabled());
    expect(roleInput()).toHaveValue('Trial Attorney');
    expect(officeInput()).toHaveValue('Region 2 - Manhattan');
    expect(globalAlert.success).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  // Kelly Diabagate, 2026-12-09: as CaseNoteFormModal's alert, announced (role="alert") without
  // taking focus; and, per Figma ("Add Permission - Error"), a full-size alert, not a slim one.
  test('should announce a failed save without moving focus to it, as a full-size alert', async () => {
    vi.spyOn(Api2, 'grantPermission').mockRejectedValue(new Error('500'));
    await openFor();
    await fillIn();

    await userEvent.click(submitButton());

    const alert = (await screen.findByText(SAVE_FAILED)).closest('.usa-alert')!;
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).not.toHaveClass('usa-alert--slim');
    // Neither the alert, anything in it, nor any wrapper around it inside the modal has focus.
    const focused = document.activeElement;
    expect(alert.contains(focused)).toBe(false);
    const modal = alert.closest('.usa-modal')!;
    for (let el = alert.parentElement; el && el !== modal; el = el.parentElement) {
      expect(el).not.toBe(focused);
    }
  });

  // Kelly Diabagate, 2026-12-09, per Figma: the error sits below the fields, above Save and Cancel.
  test('should show a failed save between the last field and the buttons', async () => {
    vi.spyOn(Api2, 'grantPermission').mockRejectedValue(new Error('500'));
    await openFor();
    await fillIn();

    await userEvent.click(submitButton());

    const error = await screen.findByText(SAVE_FAILED);
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(officeInput()!, error)).toBe(true);
    expect(follows(error, submitButton())).toBe(true);
  });

  test.each([
    { how: 'Cancel', close: () => userEvent.click(screen.getByTestId(CANCEL_BTN)) },
    {
      how: 'the close button',
      close: () => userEvent.click(screen.getByTestId(`modal-x-button-${MODAL_ID}`)),
    },
    { how: 'Escape', close: () => userEvent.keyboard('{Escape}') },
  ])('should close without saving on $how', async ({ close }) => {
    const postSpy = vi.spyOn(Api2, 'grantPermission');
    await openFor();
    await fillIn();

    await close();

    await waitFor(() => expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-hidden'));
    expect(postSpy).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test('should clear the error when retrying and close once the retry succeeds', async () => {
    let finishRetry: () => void = () => {};
    vi.spyOn(Api2, 'grantPermission')
      .mockRejectedValueOnce(new Error('500'))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishRetry = () => resolve(GRANTED);
        }),
      );
    await openFor();
    await fillIn();
    await userEvent.click(submitButton());
    await screen.findByText(SAVE_FAILED);
    await waitFor(() => expect(submitButton()).toBeEnabled());

    await userEvent.click(submitButton());

    expect(screen.queryByText(SAVE_FAILED)).not.toBeInTheDocument();
    await act(async () => finishRetry());
    await waitFor(() => expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-hidden'));
    expect(globalAlert.success).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith(SARAH.id);
  });

  test('should start empty each time it is opened', async () => {
    vi.spyOn(Api2, 'grantPermission').mockRejectedValue(new Error('500'));
    await openFor();
    await fillIn();
    await userEvent.click(submitButton());
    await screen.findByText(SAVE_FAILED);
    await userEvent.click(screen.getByTestId(CANCEL_BTN));

    await openFor({ id: 'okta-alex', name: 'Alex Brown' });

    expect(screen.getByRole('heading', { name: 'Add Permission to Alex Brown' })).toBeVisible();
    expect(roleInput()).toHaveValue('');
    expect(officeInput()).toHaveValue('');
    expect(screen.queryByText(SAVE_FAILED)).not.toBeInTheDocument();
    expect(submitButton()).toBeDisabled();
  });

  test('should report a failure as a global error when the modal was closed during the save', async () => {
    let fail: () => void = () => {};
    vi.spyOn(Api2, 'grantPermission').mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = () => reject(new Error('500'));
      }),
    );
    await openFor();
    await fillIn();
    await userEvent.click(submitButton());

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-hidden'));
    await act(async () => fail());

    expect(globalAlert.error).toHaveBeenCalledWith(
      'Unable to save permission for Sarah Williams. Please try again.',
    );
    expect(onSuccess).not.toHaveBeenCalled();
  });

  describe('a save that finishes after the modal was opened again', () => {
    const ALEX = { id: 'okta-alex', name: 'Alex Brown' };

    async function startSaveThenReopenForAlex() {
      let settle: { resolve: () => void; reject: () => void } = {
        resolve: () => {},
        reject: () => {},
      };
      vi.spyOn(Api2, 'grantPermission').mockReturnValue(
        new Promise((resolve, reject) => {
          settle = { resolve: () => resolve(GRANTED), reject: () => reject(new Error('500')) };
        }),
      );
      await openFor();
      await fillIn();
      await userEvent.click(submitButton());
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-hidden'));
      await openFor(ALEX);
      await fillIn();
      return settle;
    }

    test('should report the earlier success without closing or changing the new form', async () => {
      const settle = await startSaveThenReopenForAlex();

      await act(async () => settle.resolve());

      expect(globalAlert.success).toHaveBeenCalledWith(
        'New permission successfully added to Sarah Williams: Trial Attorney, Region 2 - Manhattan.',
      );
      // Sarah's, not Alex's: the caller refreshes the user the permission was added to.
      expect(onSuccess).toHaveBeenCalledExactlyOnceWith(SARAH.id);
      expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-visible');
      expect(screen.getByRole('heading', { name: 'Add Permission to Alex Brown' })).toBeVisible();
      expect(submitButton()).toBeEnabled();
    });

    test('should report the earlier failure as a global error, not on the new form', async () => {
      const settle = await startSaveThenReopenForAlex();

      await act(async () => settle.reject());

      expect(globalAlert.error).toHaveBeenCalledWith(
        'Unable to save permission for Sarah Williams. Please try again.',
      );
      expect(screen.queryByText(SAVE_FAILED)).not.toBeInTheDocument();
      expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-visible');
    });

    test('should leave the new form saving while its own save is in progress', async () => {
      const settle = await startSaveThenReopenForAlex();
      vi.spyOn(Api2, 'grantPermission').mockReturnValue(new Promise(() => {}));
      await userEvent.click(submitButton());

      await act(async () => settle.resolve());

      expect(submitButton()).toBeDisabled();
      expect(screen.getByTestId(`${MODAL_ID}-status`)).toHaveTextContent('Adding permission...');
    });
  });

  describe('broader scopes and replaced permissions', () => {
    const officeField = () => document.querySelector(`#${OFFICE_ID}`);

    // Answers with the permission the request asked for, as the server does.
    function grantSucceeds(replaced: Partial<UserRoleAssignment>[] = []) {
      const scopeValue = (value: string) => (value === ALL_SCOPE ? null : value);
      return vi.spyOn(Api2, 'grantPermission').mockImplementation(async (request) => ({
        data: {
          permission: {
            regionId: scopeValue(request.regionId),
            officeCode: scopeValue(request.officeCode),
          } as UserRoleAssignment,
          replaced: replaced as UserRoleAssignment[],
        },
      }));
    }

    async function save() {
      await userEvent.click(submitButton());
      await waitFor(() => expect(screen.getByTestId(MODAL_WRAPPER)).toHaveClass('is-hidden'));
    }

    test.each([
      {
        scope: 'every office in region 2',
        index: REGION_2_INDEX,
        regionId: '2',
        officeCode: 'all',
        message:
          'New permission successfully added to Sarah Williams: Trial Attorney, Region 2 - All Offices.',
      },
      {
        scope: 'every region',
        index: NATIONAL_INDEX,
        regionId: 'all',
        officeCode: 'all',
        message:
          'New permission successfully added to Sarah Williams: Trial Attorney, All Regions.',
      },
    ])('should grant $scope', async ({ index, regionId, officeCode, message }) => {
      const spy = grantSucceeds();
      await openFor();
      await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, TRIAL_ATTORNEY_INDEX);
      await TestingUtilities.toggleComboBoxItemSelection(OFFICE_ID, index);

      await save();

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ role: CamsRole.TrialAttorney, regionId, officeCode }),
      );
      expect(globalAlert.success).toHaveBeenCalledWith(message);
    });

    test('should grant No Region when Region and Office is left blank', async () => {
      const spy = grantSucceeds();
      await openFor();
      await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, TRIAL_ATTORNEY_INDEX);

      await save();

      expect(spy).toHaveBeenCalledWith({
        userId: SARAH.id,
        role: CamsRole.TrialAttorney,
        regionId: NO_REGION,
        officeCode: NO_REGION,
      });
      expect(globalAlert.success).toHaveBeenCalledWith(
        'New permission successfully added to Sarah Williams: Trial Attorney, No Region.',
      );
    });

    test('should grant No Region after the region and office is cleared', async () => {
      const spy = grantSucceeds();
      await openFor();
      await fillIn();
      await TestingUtilities.toggleComboBoxItemSelection(OFFICE_ID, MANHATTAN_INDEX, false);
      await waitFor(() => expect(officeInput()).toHaveValue(''));

      await save();

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ regionId: NO_REGION, officeCode: NO_REGION }),
      );
    });

    test('should hide Region and Office for Super User and grant it with no scope', async () => {
      const spy = grantSucceeds();
      await openFor();
      await TestingUtilities.toggleComboBoxItemSelection(OFFICE_ID, MANHATTAN_INDEX);

      await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, SUPER_USER_INDEX);

      expect(officeField()).not.toBeInTheDocument();
      expect(submitButton()).toBeEnabled();
      await save();
      expect(spy).toHaveBeenCalledWith({
        userId: SARAH.id,
        role: CamsRole.SuperUser,
        regionId: 'all',
        officeCode: 'all',
      });
      // Super User has no scope to name, so the message names the role alone.
      expect(globalAlert.success).toHaveBeenCalledWith(
        'New permission successfully added to Sarah Williams: Super User.',
      );
    });

    test('should hide Region and Office for Privileged Identity User and grant it with no scope', async () => {
      const spy = grantSucceeds();
      await openFor();
      await TestingUtilities.toggleComboBoxItemSelection(OFFICE_ID, MANHATTAN_INDEX);

      await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, PRIVILEGED_IDENTITY_INDEX);

      expect(officeField()).not.toBeInTheDocument();
      await save();
      expect(spy).toHaveBeenCalledWith({
        userId: SARAH.id,
        role: CamsRole.PrivilegedIdentityUser,
        regionId: 'all',
        officeCode: 'all',
      });
      expect(globalAlert.success).toHaveBeenCalledWith(
        'New permission successfully added to Sarah Williams: Privileged Identity User.',
      );
    });

    test('should show Region and Office again when Super User is cleared', async () => {
      await openFor();
      await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, SUPER_USER_INDEX);

      await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, SUPER_USER_INDEX, false);

      expect(officeField()).toBeInTheDocument();
      expect(submitButton()).toBeDisabled();
    });

    test('should show an empty Region and Office again after switching away from Super User, and grant No Region', async () => {
      const spy = grantSucceeds();
      await openFor();
      await TestingUtilities.toggleComboBoxItemSelection(OFFICE_ID, MANHATTAN_INDEX);
      await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, SUPER_USER_INDEX);

      await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, TRIAL_ATTORNEY_INDEX);

      expect(officeField()).toBeInTheDocument();
      expect(officeInput()).toHaveValue('');
      expect(submitButton()).toBeEnabled();
      // The Manhattan picked before Super User must not survive into the grant.
      await save();
      expect(spy).toHaveBeenCalledExactlyOnceWith({
        userId: SARAH.id,
        role: CamsRole.TrialAttorney,
        regionId: NO_REGION,
        officeCode: NO_REGION,
      });
    });

    test.each([
      {
        replaced: [],
        message:
          'New permission successfully added to Sarah Williams: Trial Attorney, Region 2 - All Offices.',
      },
      {
        replaced: [{ regionId: '2', officeCode: MANHATTAN.officeCode }],
        message:
          'New permission successfully added to Sarah Williams: Trial Attorney, Region 2 - All Offices. Their existing Region 2 - Manhattan permission was replaced.',
      },
      {
        replaced: [
          { regionId: '2', officeCode: BUFFALO.officeCode },
          { regionId: '2', officeCode: MANHATTAN.officeCode },
        ],
        message:
          'New permission successfully added to Sarah Williams: Trial Attorney, Region 2 - All Offices. Their existing Region 2 - Buffalo and Region 2 - Manhattan permissions were replaced.',
      },
      {
        // UX-confirmed wording for three or more, 2026-11-09: the same conjunction list.
        replaced: [
          { regionId: '2', officeCode: BUFFALO.officeCode },
          { regionId: '2', officeCode: MANHATTAN.officeCode },
          { regionId: '18', officeCode: SEATTLE.officeCode },
        ],
        message:
          'New permission successfully added to Sarah Williams: Trial Attorney, Region 2 - All Offices. Their existing Region 2 - Buffalo, Region 2 - Manhattan, and Region 18 - Seattle permissions were replaced.',
      },
    ])(
      'should name $replaced.length replaced permissions in the alert',
      async ({ replaced, message }) => {
        grantSucceeds(replaced);
        await openFor();
        await TestingUtilities.toggleComboBoxItemSelection(ROLE_ID, TRIAL_ATTORNEY_INDEX);
        await TestingUtilities.toggleComboBoxItemSelection(OFFICE_ID, REGION_2_INDEX);

        await save();

        expect(globalAlert.success).toHaveBeenCalledWith(message);
      },
    );
  });
});

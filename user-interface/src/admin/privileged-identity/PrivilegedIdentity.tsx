import './PrivilegedIdentity.scss';
import ComboBox, { ComboOption } from '@/lib/components/combobox/ComboBox';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import Button, { ButtonRef, UswdsButtonStyle } from '@/lib/components/uswds/Button';
import DatePicker from '@/lib/components/uswds/DatePicker';
import Api2 from '@/lib/models/api2';
import useFeatureFlags, {
  CAMS_ROLE_ASSIGNMENTS,
  PRIVILEGED_IDENTITY_MANAGEMENT,
} from '@/lib/hooks/UseFeatureFlags';
import { useGlobalAlert } from '@/lib/hooks/UseGlobalAlert';
import { ComboBoxRef, InputRef } from '@/lib/type-declarations/input-fields';
import {
  ELEVATABLE_ROLES,
  ElevatePrivilegedUserAction,
  isCamsFormatElevation,
} from '@common/cams/privileged-identity';
import { CamsRoleLabels, CamsRoleType } from '@common/cams/roles';
import { ALL_SCOPE } from '@common/cams/user-access';
import { CamsUserReference } from '@common/cams/users';
import { toScopeOptions } from '@/admin/permissions/scope-options';
import { symmetricDifference } from '@common/cams/utilities';
import DateHelper from '@common/date-helper';
import React, { useEffect, useRef, useState } from 'react';

const { getTodaysIsoDate, getIsoDate } = DateHelper;

export function toComboOption(groupName: string) {
  return {
    value: groupName,
    label: groupName.replace('USTP CAMS ', ''),
  };
}

export function sortUserList(a: CamsUserReference, b: CamsUserReference) {
  if (a.name > b.name) return 1;
  if (a.name < b.name) return -1;
  return 0;
}

type ElevationOptions = { roles: ComboOption[]; offices: ComboOption[] };

/** The AD role and office groups an elevation names while cams-role-assignments is off. */
async function loadGroupOptions(): Promise<ElevationOptions> {
  const groups = await Api2.getRoleAndOfficeGroupNames();

  // Sort the office names.
  const officeMap = new Map<string, string>();
  groups.data.offices.forEach((officeName) => {
    const parts = officeName.split(' ');
    parts[3] = parts[3].padStart(2, '0');
    const sortableOfficeName = parts.join(' ');

    officeMap.set(sortableOfficeName, officeName);
  });
  const offices = Array.from(officeMap.keys())
    .sort()
    .map((key) => officeMap.get(key)!);

  // Sort and filter the role names.
  const rolesToExclude = ['USTP CAMS Super User', 'USTP CAMS Privileged Identity Management'];
  const roles = groups.data.roles.filter((roleName) => !rolesToExclude.includes(roleName)).sort();

  return { roles: roles.map(toComboOption), offices: offices.map(toComboOption) };
}

/**
 * The CAMS roles and offices an elevation names while cams-role-assignments is on, labelled as on
 * the Permissions screen ("Region 2 - Manhattan").
 */
async function loadCamsOptions(): Promise<ElevationOptions> {
  const offices = await Api2.getOffices();
  return {
    roles: ELEVATABLE_ROLES.map((role) => ({ value: role, label: CamsRoleLabels[role] })),
    offices: toScopeOptions(offices.data)
      .filter((option) => option.scope.officeCode !== ALL_SCOPE)
      .map(({ value, label }) => ({ value, label })),
  };
}

export function PrivilegedIdentity() {
  const flags = useFeatureFlags();

  const [isLoaded, setIsLoaded] = useState(false);
  const [elevationOptions, setElevationOptions] = useState<ElevationOptions>({
    roles: [],
    offices: [],
  });
  // An elevation saved in the format the cams-role-assignments flag does not read: it does not
  // apply, but still counts as saved, so it can be deleted or replaced.
  const [inapplicableElevation, setInapplicableElevation] = useState<
    'ad-groups' | 'cams-roles' | null
  >(null);
  const [userList, setUserList] = useState<CamsUserReference[]>([]);
  const [existingGroupNameSet, setExistingGroupNameSet] = useState<Set<string>>(new Set());
  const [existingExpiration, setExistingExpiration] = useState<string | null>(null);
  const [updatedGroupNameSet, setUpdatedGroupNameSet] = useState<Set<string>>(new Set());
  const [hasRoleAndOffice, setHasRoleAndOffice] = useState(false);
  const [newExpiration, setNewExpiration] = useState<string | null>(null);

  const userListRef = useRef<ComboBoxRef>(null);
  const officeListRef = useRef<ComboBoxRef>(null);
  const roleListRef = useRef<ComboBoxRef>(null);
  const datePickerRef = useRef<InputRef>(null);
  const saveButtonRef = useRef<ButtonRef>(null);
  const cancelButtonRef = useRef<ButtonRef>(null);
  const deleteButtonRef = useRef<ButtonRef>(null);
  // The user whose elevation the form shows, so a late response for an earlier choice is ignored.
  const selectedUserIdRef = useRef<string | null>(null);

  const alert = useGlobalAlert();

  const privilegedIdentityEnabled = flags[PRIVILEGED_IDENTITY_MANAGEMENT];
  const camsPermissions = !!flags[CAMS_ROLE_ASSIGNMENTS];

  useEffect(() => {
    if (!privilegedIdentityEnabled) return;
    setIsLoaded(false);
    (async () => {
      try {
        setElevationOptions(camsPermissions ? await loadCamsOptions() : await loadGroupOptions());

        const res = await Api2.getPrivilegedIdentityUsers();
        setUserList(res.data.sort(sortUserList));
        setIsLoaded(true);
      } catch (e) {
        alert?.error(`Failed to load Privileged Identity data. ${(e as Error).message}`);
        setIsLoaded(true);
      }
    })();
  }, [privilegedIdentityEnabled, camsPermissions]);

  // Stop if the feature is disabled.
  if (!flags[PRIVILEGED_IDENTITY_MANAGEMENT]) {
    return (
      <div className="privileged-identity-admin-panel">
        <Alert
          id="privileged-identity-disabled-alert"
          type={UswdsAlertStyle.Info}
          inline={true}
          show={true}
          title="Disabled"
        >
          Privileged Identity Management is disabled in this environment.
        </Alert>
      </div>
    );
  }

  function disableForm(doDisable: boolean = true) {
    officeListRef.current?.disable(doDisable);
    roleListRef.current?.disable(doDisable);
    datePickerRef.current?.disable(doDisable);
    deleteButtonRef.current?.disableButton(doDisable);
    cancelButtonRef.current?.disableButton(doDisable);
  }

  function enableForm() {
    disableForm(false);
  }

  function isSavable() {
    return isFormDirty() && hasRoleAndOffice && !!newExpiration;
  }

  function isDeletable() {
    return !!existingExpiration && existingGroupNameSet.size > 0;
  }

  function isFormDirty() {
    return (
      symmetricDifference(existingGroupNameSet, updatedGroupNameSet).size > 0 ||
      existingExpiration !== newExpiration
    );
  }

  function handleGroupNameUpdate() {
    // Unreachable: this only fires from the office/role ComboBoxes' own onUpdateSelection,
    // which guarantees both refs are already mounted, and getSelections() never returns
    // null/undefined. The `?? []` fallbacks only guard a ref-not-yet-mounted state.
    const officeSelections = officeListRef.current?.getSelections() ?? [];
    const roleSelections = roleListRef.current?.getSelections() ?? [];
    // A role with no office still applies at sign-in, and offices with no role grant nothing.
    setEdits(
      [...officeSelections, ...roleSelections].map((option) => option.value),
      officeSelections.length > 0 && roleSelections.length > 0,
    );
  }

  function setEdits(groupNames: string[], roleAndOffice: boolean) {
    setUpdatedGroupNameSet(new Set<string>(groupNames));
    setHasRoleAndOffice(roleAndOffice);
  }

  function handleExpirationUpdate(ev: React.ChangeEvent<HTMLInputElement>) {
    setNewExpiration(ev.target.value);
  }

  function handleSelectUser(options: ComboOption[]) {
    if (options.length === 1) {
      const userId = options[0].value;
      selectedUserIdRef.current = userId;
      const isStillSelected = () => selectedUserIdRef.current === userId;
      Api2.getPrivilegedIdentityUser(userId)
        .then((response) => {
          if (!isStillSelected()) return;
          const { claims, expires } = response.data;
          // Each flag value reads one format (CAMS-943): AD groups with the flag off, CAMS roles
          // and office codes with it on.
          const isCamsFormat = isCamsFormatElevation(claims);
          const inapplicable =
            camsPermissions && !isCamsFormat
              ? 'ad-groups'
              : !camsPermissions && isCamsFormat
                ? 'cams-roles'
                : null;
          const saved = isCamsFormat ? [...claims.roles, ...claims.officeCodes] : claims.groups;
          const selected = inapplicable ? [] : saved;

          setInapplicableElevation(inapplicable);
          setExistingGroupNameSet(new Set<string>(saved));
          setExistingExpiration(expires);
          setNewExpiration(expires);

          const selectedOffices = elevationOptions.offices.filter((option) =>
            selected.includes(option.value),
          );
          const selectedRoles = elevationOptions.roles.filter((option) =>
            selected.includes(option.value),
          );
          officeListRef.current?.setSelections(selectedOffices);
          roleListRef.current?.setSelections(selectedRoles);
          // Set after setSelections: its onUpdateSelection reads the ComboBoxes' selections before
          // they re-render, so handleGroupNameUpdate still sees the previous user's choices.
          setEdits(
            [...selectedOffices, ...selectedRoles].map((option) => option.value),
            selectedOffices.length > 0 && selectedRoles.length > 0,
          );
          datePickerRef.current?.setValue(expires);
          enableForm();
        })
        .catch(() => {
          if (!isStillSelected()) return;
          setInapplicableElevation(null);
          setExistingGroupNameSet(new Set<string>(new Set<string>()));
          setExistingExpiration(null);
          setEdits([], false);
          setNewExpiration(null);

          officeListRef.current?.clearSelections();
          roleListRef.current?.clearSelections();
          datePickerRef.current?.clearValue();
          enableForm();
          deleteButtonRef.current?.disableButton(true);
        });
    } else {
      clearForm();
    }
  }

  async function handleSave() {
    // Unreachable: the Save button is only enabled (and thus clickable) once a user is
    // selected, which is also what attaches userListRef, so userId can't be falsy here.
    const userId = userListRef.current?.getSelections()[0].value;
    /* v8 ignore next */
    if (!userId) return;
    // Unreachable: same reasoning as above — role/office refs are mounted whenever
    // Save is clickable, and getSelections() never returns null/undefined. datePickerRef
    // is likewise always mounted, and getValue() always returns a string, never null/undefined.
    const roles = roleListRef.current?.getSelections().map((option) => option.value) || [];
    const offices = officeListRef.current?.getSelections().map((option) => option.value) || [];
    const expires = datePickerRef.current?.getValue() ?? getTodaysIsoDate();
    const permissions: ElevatePrivilegedUserAction = camsPermissions
      ? { roles: roles as CamsRoleType[], officeCodes: offices, expires }
      : { groups: [...roles, ...offices], expires };
    try {
      await Api2.putPrivilegedIdentityUser(userId, permissions).then(() => {
        setExistingExpiration(newExpiration);
        setExistingGroupNameSet(updatedGroupNameSet);
        setInapplicableElevation(null);
        alert?.success(
          'Privileged Identity saved successfully. User must log out and log back in to see the proper permissions' +
            ' reflected.',
        );
      });
    } catch (e) {
      alert?.warning(`Failed to save Privileged Identity. ${(e as Error).message}`);
    }
  }

  async function handleDelete() {
    // Unreachable: the Delete button is only enabled (and thus clickable) once a user is
    // selected, which is also what attaches userListRef, so userId can't be falsy here.
    const userId = userListRef.current?.getSelections()[0].value;
    /* v8 ignore next */
    if (!userId) return;
    Api2.deletePrivilegedIdentityUser(userId)
      .then(() => {
        alert?.success(
          'Privileged Identity deleted successfully. User must log out and log back in to see the proper permissions ' +
            'reflected.',
        );
        clearForm();
      })
      .catch((e) => {
        alert?.warning(`Failed to delete Privileged Identity. ${(e as Error).message}`);
      });
  }

  function discard() {
    clearForm();
    userListRef.current?.clearSelections();
  }

  function clearForm() {
    selectedUserIdRef.current = null;
    setInapplicableElevation(null);
    // clearSelections does not call onUpdateSelection, so the edits are reset here.
    setEdits([], false);
    setNewExpiration(null);
    officeListRef.current?.clearSelections();
    roleListRef.current?.clearSelections();
    datePickerRef.current?.clearValue();
    disableForm();
  }

  function getMaxDate() {
    const oneYearFromNow = new Date();
    oneYearFromNow.setUTCFullYear(oneYearFromNow.getUTCFullYear() + 1);
    return getIsoDate(oneYearFromNow);
  }

  return (
    <div className="privileged-identity-admin-panel">
      <h2>Privileged Identity</h2>
      {!isLoaded && <LoadingSpinner caption="Loading..."></LoadingSpinner>}
      {isLoaded && (
        <div className="privileged-identity-form">
          <div className="grid-row">
            <div className="user-list-container grid-col-5">
              <ComboBox
                id="user-list"
                label="User"
                options={userList.map((user) => {
                  return {
                    value: user.id,
                    label: user.name,
                  };
                })}
                onUpdateSelection={handleSelectUser}
                multiSelect={false}
                ref={userListRef}
              ></ComboBox>
            </div>
          </div>
          {inapplicableElevation === 'ad-groups' && (
            <div className="grid-row">
              <div className="grid-col-5">
                <Alert
                  id="privileged-identity-re-elevate-alert"
                  type={UswdsAlertStyle.Warning}
                  inline={true}
                  show={true}
                >
                  This elevation was saved as AD groups and no longer applies. Choose roles and
                  offices and save to elevate this user again.
                </Alert>
              </div>
            </div>
          )}
          {inapplicableElevation === 'cams-roles' && (
            <div className="grid-row">
              <div className="grid-col-5">
                <Alert
                  id="privileged-identity-cams-format-alert"
                  type={UswdsAlertStyle.Warning}
                  inline={true}
                  show={true}
                >
                  This elevation was saved as CAMS roles and offices and does not apply in this
                  environment. Delete it, or choose roles and offices and save to replace it.
                </Alert>
              </div>
            </div>
          )}
          <div className="grid-row">
            <div className="office-list-container grid-col-5">
              <ComboBox
                id="office-list"
                label="Offices"
                options={elevationOptions.offices}
                disabled={true}
                multiSelect={true}
                singularLabel="office"
                pluralLabel="offices"
                onUpdateSelection={handleGroupNameUpdate}
                ref={officeListRef}
              ></ComboBox>
            </div>
          </div>
          <div className="grid-row">
            <div className="role-list-container grid-col-5">
              <ComboBox
                id="role-list"
                label="Roles"
                options={elevationOptions.roles}
                disabled={true}
                multiSelect={true}
                singularLabel="role"
                pluralLabel="roles"
                onUpdateSelection={handleGroupNameUpdate}
                ref={roleListRef}
              ></ComboBox>
            </div>
          </div>
          <div className="grid-row">
            <div className="expiration-container grid-col-5">
              <DatePicker
                id="privileged-expiration-date"
                label="Expires on"
                disabled={true}
                min={getTodaysIsoDate()}
                max={getMaxDate()}
                onChange={handleExpirationUpdate}
                ref={datePickerRef}
              ></DatePicker>
            </div>
          </div>
          <div className="grid-row">
            <div className="button-bar grid-col-5">
              <div className="button-bar-left-side">
                <div className="delete-button button-container">
                  <Button
                    id="delete-button"
                    uswdsStyle={UswdsButtonStyle.Secondary}
                    onClick={handleDelete}
                    disabled={!isDeletable()}
                    ref={deleteButtonRef}
                  >
                    Delete Privilege
                  </Button>
                </div>
              </div>
              <div className="button-bar-right-side">
                <div className="save-button button-container">
                  <Button
                    id="save-button"
                    uswdsStyle={UswdsButtonStyle.Default}
                    onClick={handleSave}
                    disabled={!isSavable()}
                    ref={saveButtonRef}
                  >
                    Save
                  </Button>
                </div>
                <div className="cancel-button button-container">
                  <Button
                    id="cancel-button"
                    uswdsStyle={UswdsButtonStyle.Unstyled}
                    disabled={true}
                    onClick={discard}
                    ref={cancelButtonRef}
                  >
                    Discard
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

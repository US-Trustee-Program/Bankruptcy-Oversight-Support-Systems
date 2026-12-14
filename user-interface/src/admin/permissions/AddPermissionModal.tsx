import './AddPermissionModal.scss';
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import Modal from '@/lib/components/uswds/modal/Modal';
import { ModalRefType } from '@/lib/components/uswds/modal/modal-refs';
import ComboBox, { ComboOption } from '@/lib/components/combobox/ComboBox';
import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import { FormRequirementsNotice } from '@/lib/components/uswds/FormRequirementsNotice';
import { ComboBoxRef } from '@/lib/type-declarations/input-fields';
import { toScopeOptions } from './scope-options';
import { useGlobalAlert } from '@/lib/hooks/UseGlobalAlert';
import { getAppInsights } from '@/lib/hooks/UseApplicationInsights';
import Api2 from '@/lib/models/api2';
import { CamsRoleLabels, CamsRoles, CamsRoleType } from '@common/cams/roles';
import { CamsUserReference } from '@common/cams/users';
import { UstpOfficeDetails } from '@common/cams/offices';
import {
  ALL_SCOPE,
  isUnscopedRole,
  NO_REGION,
  PermissionScope,
  RoleAssignmentGrantRequest,
  scopeLabel,
  UserRoleAssignment,
} from '@common/cams/user-access';

export type AddPermissionModalRef = {
  show: (user: CamsUserReference) => void;
};

export type AddPermissionModalProps = {
  modalId: string;
  offices: UstpOfficeDetails[];
  onSuccess: (userId: string) => void;
};

const SAVE_FAILED_MESSAGE = 'Unable to save permission. Please try again.';

const ROLE_OPTIONS: ComboOption[] = CamsRoles.map((role) => ({
  value: role,
  label: CamsRoleLabels[role],
})).sort((a, b) => a.label.localeCompare(b.label));

function successMessage(
  userName: string,
  role: CamsRoleType,
  permission: PermissionScope,
  replaced: UserRoleAssignment[],
  officeNames: Map<string, string>,
) {
  const label = (scope: PermissionScope) =>
    scopeLabel(scope, scope.officeCode ? officeNames.get(scope.officeCode) : undefined);
  const added = `New permission successfully added to ${userName}`;
  if (replaced.length === 0) {
    // Super User has no scope to name, so the role alone says what was granted.
    const named = isUnscopedRole(role)
      ? CamsRoleLabels[role]
      : `${CamsRoleLabels[role]}, ${label(permission)}`;
    return `${added}: ${named}.`;
  }
  // The replacement sentence already names the new scope, so the role and scope are not repeated.
  const list = new Intl.ListFormat('en-US', { type: 'conjunction' }).format(replaced.map(label));
  const noun = replaced.length === 1 ? 'permission was' : 'permissions were';
  return `${added}. Their existing ${list} ${noun} replaced by ${label(permission)}.`;
}

export const AddPermissionModal = forwardRef<AddPermissionModalRef, AddPermissionModalProps>(
  function AddPermissionModal({ modalId, offices, onSuccess }, ref) {
    const modalRef = useRef<ModalRefType>(null);
    const roleRef = useRef<ComboBoxRef>(null);
    const officeRef = useRef<ComboBoxRef>(null);
    // Tracks whether the modal is still open when a save finishes; it can be closed mid-save.
    const isOpenRef = useRef(false);
    // Counts openings, so a save that finishes after the modal was opened again leaves it alone.
    const openingRef = useRef(0);
    const globalAlert = useGlobalAlert();

    const [user, setUser] = useState<CamsUserReference | null>(null);
    const [role, setRole] = useState<CamsRoleType | null>(null);
    const [scopeValue, setScopeValue] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [saveFailed, setSaveFailed] = useState(false);

    const scopeOptions = useMemo(() => toScopeOptions(offices), [offices]);
    const officeNames = useMemo(
      () => new Map(offices.map((office) => [office.officeCode, office.officeName])),
      [offices],
    );
    const unscoped = isUnscopedRole(role);
    // A blank Region and Office is No Region, never All Regions, which is an option of its own.
    const scope = unscoped
      ? { regionId: ALL_SCOPE, officeCode: ALL_SCOPE }
      : scopeValue === null
        ? { regionId: NO_REGION, officeCode: NO_REGION }
        : scopeOptions.find((option) => option.value === scopeValue)?.scope;
    const pending =
      user && role && scope
        ? {
            user,
            request: {
              userId: user.id,
              role,
              regionId: scope.regionId,
              officeCode: scope.officeCode,
            },
          }
        : null;

    function resetForm() {
      roleRef.current?.clearSelections();
      officeRef.current?.clearSelections();
      setRole(null);
      setScopeValue(null);
      setIsSaving(false);
      setSaveFailed(false);
    }

    useImperativeHandle(ref, () => ({
      show(userToGrant: CamsUserReference) {
        resetForm();
        setUser(userToGrant);
        isOpenRef.current = true;
        openingRef.current += 1;
        modalRef.current?.show({});
      },
    }));

    async function handleSave(grantee: CamsUserReference, request: RoleAssignmentGrantRequest) {
      const opening = openingRef.current;
      const isSameOpening = () => opening === openingRef.current;
      setIsSaving(true);
      setSaveFailed(false);
      try {
        const response = await Api2.grantPermission(request);
        if (isSameOpening()) {
          isOpenRef.current = false;
          modalRef.current?.hide();
        }
        const { permission, replaced } = response.data;
        globalAlert?.success(
          successMessage(grantee.name, request.role, permission, replaced, officeNames),
        );
        onSuccess(grantee.id);
      } catch (error) {
        getAppInsights()?.appInsights?.trackException({ exception: error as Error });
        if (isSameOpening() && isOpenRef.current) {
          setSaveFailed(true);
        } else {
          globalAlert?.error(`Unable to save permission for ${grantee.name}. Please try again.`);
        }
      } finally {
        if (isSameOpening()) setIsSaving(false);
      }
    }

    const actionButtonGroup = {
      modalId,
      modalRef,
      submitButton: {
        label: 'Save',
        onClick: pending ? () => handleSave(pending.user, pending.request) : undefined,
        closeOnClick: false,
        disabled: !pending || isSaving,
      },
      cancelButton: {
        label: 'Cancel',
      },
    };

    return (
      <Modal
        ref={modalRef}
        modalId={modalId}
        heading={`Add Permission to ${user?.name ?? ''}`}
        actionButtonGroup={actionButtonGroup}
        onClose={() => {
          isOpenRef.current = false;
        }}
        footerContent={
          <>
            {isSaving && (
              <LoadingSpinner
                id={`${modalId}-saving`}
                caption="Adding permission..."
                aria-hidden="true"
              />
            )}
            {/* Present before saving starts, so screen readers announce the change. */}
            <div className="usa-sr-only" role="status" data-testid={`${modalId}-status`}>
              {isSaving ? 'Adding permission...' : ''}
            </div>
          </>
        }
        content={
          <div>
            <FormRequirementsNotice />
            <ComboBox
              id={`${modalId}-role`}
              ref={roleRef}
              label="Role"
              required
              options={ROLE_OPTIONS}
              multiSelect={false}
              onUpdateSelection={(selections) => {
                const selected = (selections[0]?.value as CamsRoleType) ?? null;
                // The Region and Office field goes away for an unscoped role and comes back empty.
                if (isUnscopedRole(selected)) setScopeValue(null);
                setRole(selected);
              }}
            />
            {!unscoped && (
              <ComboBox
                id={`${modalId}-office`}
                ref={officeRef}
                label="Region and Office"
                ariaDescription="Leave blank to grant the role with No Region: it applies to no office."
                options={scopeOptions}
                multiSelect={false}
                onUpdateSelection={(selections) => setScopeValue(selections[0]?.value ?? null)}
              />
            )}
            {/* Figma "Add Permission - Error": below the fields, above Save and Cancel, full size.
                Announced (an error Alert's role is alert), not focused, as CaseNoteFormModal's. */}
            {saveFailed && (
              <Alert
                id={`${modalId}-error`}
                className="add-permission-modal__error"
                message={SAVE_FAILED_MESSAGE}
                type={UswdsAlertStyle.Error}
                show={true}
                inline={true}
              />
            )}
          </div>
        }
      />
    );
  },
);

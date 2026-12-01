import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import './TrusteeMatchConfirmationModal.scss';
import Modal, { ModalShowOptions } from '@/lib/components/uswds/modal/Modal';
import { ModalRefType } from '@/lib/components/uswds/modal/modal-refs';
import { NewTabLink } from '@/lib/components/cams/NewTabLink/NewTabLink';
import { AccessibleFieldValue } from '@/lib/components/cams/AccessibleFieldValue/AccessibleFieldValue';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import Api2 from '@/lib/models/api2';
import { AppointmentTaskPreviewGroup } from '@common/cams/trustee-match-verification';
import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { CourtDivisionDetails } from '@common/cams/courts';
import { formatChapterType } from '@common/cams/trustees';
import { formatAppointmentStatus } from '@common/cams/trustee-appointments';
import { DifferenceIcon } from './DifferenceIcon';
import {
  ComparisonRow,
  ComparisonRowKey,
  NOT_PROVIDED,
  SelectedTrustee,
} from './trustee-comparison';

interface TrusteeMatchConfirmationModalProps {
  id: string;
  rows: ComparisonRow[];
  source: Record<ComparisonRowKey, string | undefined>;
  caseCount: number;
  onConfirm: (selected: SelectedTrustee) => void;
  onCancel?: () => void;
  isProcessing?: boolean;
  courts?: CourtDivisionDetails[];
}

export type TrusteeMatchConfirmationModalImperative = {
  show: (selected: SelectedTrustee, options?: ModalShowOptions) => void;
  hide: () => void;
};

function caseAssignmentSentence(caseCount: number, trusteeName: string): string {
  if (caseCount === 0) {
    return `No cases are affected yet. Future cases sent with this information will be matched to ${trusteeName} automatically.`;
  }
  const cases = caseCount === 1 ? '1 case' : `${caseCount} cases`;
  return `${cases} will be assigned to ${trusteeName}.`;
}

type PreviewResult = {
  requestKey: string;
  groups: AppointmentTaskPreviewGroup[];
  failed: boolean;
};

type Outcome = { key: string; text: string };

function appointmentTaskSentence(group: AppointmentTaskPreviewGroup): string {
  const cases = group.caseCount === 1 ? '1 case' : `${group.caseCount} cases`;
  const court = group.courtDivisionName
    ? `${group.courtName} (${group.courtDivisionName})`
    : (group.courtName ?? 'this court');
  return `${cases} in ${court}, Chapter ${group.chapter} will become a Trustee Appointment task.`;
}

/** Email gets its own, field-named placeholder; every other row falls back to the generic one. */
function placeholderFor(key: ComparisonRowKey): string {
  return key === 'email' ? 'Email not provided' : NOT_PROVIDED;
}

/** Prefers the courts list's own courtName (kept current) over the appointment record's own
 * courtName/courtId (a point-in-time snapshot that can go stale), falling back down the chain
 * when the courts list has no match. Example: "Eastern District of New York (Manhattan): Chap 7
 * - Active". */
function formatAppointmentLine(
  appointment: TrusteeAppointment,
  courts: CourtDivisionDetails[],
): string {
  const courtName =
    courts.find((c) => c.courtId === appointment.courtId)?.courtName ??
    appointment.courtName ??
    appointment.courtId;
  const division = appointment.courtDivisionName ? ` (${appointment.courtDivisionName})` : '';
  return `${courtName}${division}: Chap ${formatChapterType(appointment.chapter)} - ${formatAppointmentStatus(appointment.status)}`;
}

function TrusteeMatchConfirmationModal_(
  props: TrusteeMatchConfirmationModalProps,
  ref: React.Ref<TrusteeMatchConfirmationModalImperative>,
) {
  const { id, rows, source, caseCount, onConfirm, onCancel, isProcessing, courts = [] } = props;
  const modalRef = useRef<ModalRefType>(null);
  const [selected, setSelected] = useState<SelectedTrustee | null>(null);
  // Bumped on every show() so reopening the modal refetches, even for the same trustee.
  const [showCount, setShowCount] = useState(0);
  // The preview belongs to the request key that produced it, so a result for a previous
  // trustee or showing is never rendered for the current one.
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  // Same requestKey convention as preview, kept in its own state since this is an independent
  // fetch - one failing doesn't affect the other.
  const [appointments, setAppointments] = useState<{
    requestKey: string;
    appointments: TrusteeAppointment[];
  } | null>(null);
  const processingRef = useRef<HTMLDivElement>(null);

  function show(trustee: SelectedTrustee, options?: ModalShowOptions) {
    setSelected(trustee);
    setShowCount((count) => count + 1);
    modalRef.current?.show(options ?? {});
  }

  const trusteeId = selected?.trusteeId;
  const requestKey = trusteeId ? `${trusteeId}:${showCount}` : undefined;

  // Ask which appointment tasks approving this trustee would open. The preview never blocks
  // confirmation: a failed fetch is logged and reported, and the case-assignment sentence
  // remains.
  useEffect(() => {
    if (!trusteeId || !requestKey) return;
    let isCurrent = true;
    Api2.getTrusteeMatchVerificationDetail(id, trusteeId)
      .then((response) => {
        if (isCurrent) {
          setPreview({
            requestKey,
            groups: response.data.appointmentTaskPreview ?? [],
            failed: false,
          });
        }
      })
      .catch((error) => {
        console.error('Could not load the appointment task preview', error);
        if (isCurrent) setPreview({ requestKey, groups: [], failed: true });
      });
    return () => {
      isCurrent = false;
    };
  }, [id, trusteeId, requestKey]);

  const currentPreview = preview?.requestKey === requestKey ? preview : null;
  const isLoadingPreview = !!requestKey && !currentPreview;

  // The trustee's own existing appointment(s), shown alongside the other selected-trustee
  // fields so the verifier can see it without leaving this dialog. Independent of the
  // appointment-task preview above (what approving would create) - this fetch never blocks
  // confirmation either.
  useEffect(() => {
    if (!trusteeId || !requestKey) return;
    let isCurrent = true;
    Api2.getTrusteeAppointments(trusteeId)
      .then((response) => {
        if (isCurrent) setAppointments({ requestKey, appointments: response.data ?? [] });
      })
      .catch((error) => {
        console.error("Could not load the trustee's existing appointments", error);
        if (isCurrent) setAppointments({ requestKey, appointments: [] });
      });
    return () => {
      isCurrent = false;
    };
  }, [trusteeId, requestKey]);

  const currentAppointments =
    appointments && appointments.requestKey === requestKey ? appointments.appointments : [];

  // Disabling the submit button drops focus, so move it to the processing status instead.
  useEffect(() => {
    if (isProcessing) {
      processingRef.current?.focus();
    }
  }, [isProcessing]);

  function hide() {
    modalRef.current?.hide();
  }

  useImperativeHandle(ref, () => ({ show, hide }));

  const outcomes: Outcome[] = selected
    ? [
        {
          key: 'case-assignment',
          text: caseAssignmentSentence(caseCount, selected.trusteeName),
        },
        ...(currentPreview?.groups ?? []).map((group) => ({
          key: `${group.courtId}-${group.courtDivisionCode}-${group.chapter}`,
          text: appointmentTaskSentence(group),
        })),
      ]
    : [];

  const actionButtonGroup = {
    modalId: `trustee-confirmation-modal-${id}`,
    modalRef,
    submitButton: {
      label: isProcessing ? 'Matching Trustee...' : 'Match Trustee',
      disabled: isProcessing,
      // Without this, Modal closes itself on click by default, before isProcessing can render.
      closeOnClick: false,
      onClick: () => {
        if (selected) {
          onConfirm(selected);
        }
      },
    },
    cancelButton: {
      label: 'Cancel',
      disabled: isProcessing,
      onClick: () => {
        if (onCancel) onCancel();
        hide();
      },
    },
  };

  return (
    <Modal
      ref={modalRef}
      modalId={`trustee-confirmation-modal-${id}`}
      className="confirm-trustee-match-modal"
      forceAction={isProcessing}
      heading="Confirm Trustee Match"
      data-testid={`trustee-confirmation-modal-${id}`}
      content={
        selected ? (
          <>
            <p>Is this the same trustee as the information sent to CAMS?</p>
            <div className="confirm-match-comparison">
              <section className="confirm-match-column" data-testid="confirm-match-source">
                <h3>Information Sent to CAMS</h3>
                {rows.map(({ key, label }) => (
                  <AccessibleFieldValue key={key} label={label}>
                    {source[key] ?? placeholderFor(key)}
                  </AccessibleFieldValue>
                ))}
              </section>
              <section className="confirm-match-column" data-testid="confirm-match-selected">
                <h3>Selected CAMS Trustee</h3>
                {rows.map(({ key, label }) => {
                  const { value, differs } = selected.cells[key];
                  return (
                    <AccessibleFieldValue key={key} label={label} className="confirm-match-field">
                      {value !== undefined && differs && (
                        <DifferenceIcon description={`${label} differs from the source record`} />
                      )}
                      {key === 'name' ? (
                        <NewTabLink
                          to={`/trustees/${selected.trusteeId}`}
                          label={selected.trusteeName}
                        />
                      ) : (
                        (value ?? placeholderFor(key))
                      )}
                    </AccessibleFieldValue>
                  );
                })}
                {currentAppointments.map((appointment) => (
                  <AccessibleFieldValue
                    key={appointment.id}
                    label="Appointment"
                    className="confirm-match-field"
                  >
                    {formatAppointmentLine(appointment, courts)}
                  </AccessibleFieldValue>
                ))}
              </section>
            </div>
            <h3>What Happens Next</h3>
            {outcomes.length === 1 ? (
              <p>{outcomes[0].text}</p>
            ) : (
              <ul>
                {outcomes.map(({ key, text }) => (
                  <li key={key}>{text}</li>
                ))}
              </ul>
            )}
            {currentPreview?.failed && (
              <p role="alert">Appointment outcomes could not be checked.</p>
            )}
            {isLoadingPreview && <LoadingSpinner caption="Checking appointments..." />}
          </>
        ) : null
      }
      footerContent={
        <div role="status" ref={processingRef} tabIndex={-1}>
          {isProcessing && (
            <>
              <LoadingSpinner aria-hidden="true" />
              <span>Matching trustee...</span>
            </>
          )}
        </div>
      }
      actionButtonGroup={actionButtonGroup}
    />
  );
}

const TrusteeMatchConfirmationModal = forwardRef(TrusteeMatchConfirmationModal_);
export default TrusteeMatchConfirmationModal;

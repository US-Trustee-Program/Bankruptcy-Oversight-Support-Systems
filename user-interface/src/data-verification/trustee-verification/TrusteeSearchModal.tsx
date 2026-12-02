import './TrusteeSearchModal.scss';
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import useDebounce from '@/lib/hooks/UseDebounce';
import Modal, { ModalShowOptions } from '@/lib/components/uswds/modal/Modal';
import { ModalRefType } from '@/lib/components/uswds/modal/modal-refs';
import ComboBox, { ComboOption } from '@/lib/components/combobox/ComboBox';
import { ComboBoxRef } from '@/lib/type-declarations/input-fields';
import Api2 from '@/lib/models/api2';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import { CourtDivisionDetails } from '@common/cams/courts';
import { NewTabLink } from '@/lib/components/cams/NewTabLink/NewTabLink';
import { formatChapterType } from '@common/cams/trustees';
import { formatAppointmentStatus } from '@common/cams/trustee-appointments';
import { formatPhoneWithExtension } from '@/lib/utils/phone-extension.utils';
import { AccessibleFieldValue } from '@/lib/components/cams/AccessibleFieldValue/AccessibleFieldValue';
import { DifferenceIcon } from './DifferenceIcon';
import {
  normalizeAddressLine,
  normalizeEmail,
  normalizeNameForMatching,
  normalizePhoneDigits,
} from '@common/cams/trustee-identity-normalization';
import { TrusteeMatchSource } from '@common/cams/trustee-match-verification';

interface TrusteeSearchModalProps {
  id: string;
  sourceTrusteeName: string;
  sourceTrusteeAddressLines?: string[];
  /** Used only to decide whether the Address field differs - never displayed. Defaults to
   * sourceTrusteeAddressLines when omitted. See its call site for why a separate, cleaner value
   * is worth passing here. */
  sourceTrusteeAddressForComparison?: string[];
  sourceTrusteePhone?: string;
  sourceTrusteeEmail?: string;
  /** Which legacy system produced this task's source record. ACMS's own professional record has
   * no email column at all, so an ACMS-sourced email is never a real value to compare against -
   * mirrors the same exclusion trustee-comparison.ts already applies to the main comparison table
   * for a ranked candidate. Omitted (e.g. no task context) defaults to comparing, same as DXTR. */
  sourceSystem?: TrusteeMatchSource;
  /** Pre-selects the Trustee District; the user can switch to any district or clear it. */
  courtId?: string;
  /** Receives the chosen trustee; the caller decides what selecting it means. */
  onConfirm: (result: TrusteeSearchResult) => void;
  onCancel?: () => void;
}

function fieldOrPlaceholder(label: string, value?: string): string {
  return value ? value : `${label} not provided`;
}

export type TrusteeSearchModalImperative = {
  show: (options?: ModalShowOptions) => void;
  hide: () => void;
};

function TrusteeSearchModal_(
  props: TrusteeSearchModalProps,
  ref: React.Ref<TrusteeSearchModalImperative>,
) {
  const {
    id,
    sourceTrusteeName,
    sourceTrusteeAddressLines,
    sourceTrusteeAddressForComparison,
    sourceTrusteePhone,
    sourceTrusteeEmail,
    sourceSystem,
    courtId,
    onConfirm,
    onCancel,
  } = props;
  const modalRef = useRef<ModalRefType>(null);
  const trusteeNameComboBoxRef = useRef<ComboBoxRef>(null);
  const [searchResults, setSearchResults] = useState<TrusteeSearchResult[]>([]);
  const [selectedTrustee, setSelectedTrustee] = useState<TrusteeSearchResult | null>(null);
  const [courts, setCourts] = useState<CourtDivisionDetails[]>([]);
  const [courtsLoading, setCourtsLoading] = useState(true);
  const [selectedCourtId, setSelectedCourtId] = useState<string | undefined>(courtId);
  const lastQueryRef = useRef('');
  const searchTicketRef = useRef(0);
  const debounce = useDebounce();

  useEffect(() => {
    Api2.getCourts()
      .then((response) => {
        const seen = new Set<string>();
        const unique = response.data.filter((c) => {
          if (seen.has(c.courtId)) return false;
          seen.add(c.courtId);
          return true;
        });
        setCourts(unique);
      })
      .catch(() => {
        // courts list is optional; search still works without it
      })
      .finally(() => {
        setCourtsLoading(false);
      });
  }, []);

  // A query typed while courts were loading was held, not searched. Run it once the list settles,
  // so it goes out with the normalized courtId. If courts failed to load, it runs unfiltered.
  useEffect(() => {
    if (!courtsLoading && lastQueryRef.current) {
      searchTrustees(lastQueryRef.current, findCourt(selectedCourtId)?.courtId);
    }
  }, [courtsLoading]);

  function show(options?: ModalShowOptions) {
    invalidateSearches();
    lastQueryRef.current = '';
    setSearchResults([]);
    setSelectedTrustee(null);
    setSelectedCourtId(courtId);
    trusteeNameComboBoxRef.current?.clearSelections();
    trusteeNameComboBoxRef.current?.clearFilter();
    modalRef.current?.show(options ?? {});
  }

  function hide() {
    modalRef.current?.hide();
  }

  useImperativeHandle(ref, () => ({ show, hide }));

  // Match the selected court by courtId first, then fall back to courtDivisionCode.
  // order.courtId may be stored in either format depending on the data source.
  function findCourt(id?: string): CourtDivisionDetails | undefined {
    if (!id) return undefined;
    return courts.find((c) => c.courtId === id) ?? courts.find((c) => c.courtDivisionCode === id);
  }

  const selectedCourtEntry = findCourt(selectedCourtId);

  // Each search takes a ticket; anything that invalidates in-flight or armed searches
  // (new query, district change, modal reopen) bumps it so late responses are discarded
  // instead of overwriting results for the current query and district.
  function invalidateSearches(): number {
    searchTicketRef.current += 1;
    return searchTicketRef.current;
  }

  function searchTrustees(value: string, searchCourtId: string | undefined) {
    const ticket = invalidateSearches();
    if (!value || value.length < 2) {
      setSearchResults([]);
      return;
    }
    debounce(async () => {
      let results: TrusteeSearchResult[] = [];
      try {
        const response = await Api2.searchTrustees(value, searchCourtId);
        results = response.data;
      } catch {
        // an unavailable search shows no candidates
      }
      if (ticket === searchTicketRef.current) setSearchResults(results);
    }, 300);
  }

  function handleFilterChange(value: string) {
    lastQueryRef.current = value;
    // Held until the courts list settles; the effect above runs the query then.
    if (courtsLoading) return;
    searchTrustees(value, selectedCourtEntry?.courtId);
  }

  function handleCourtSelection(options: ComboOption[]) {
    const nextCourtId = options.length > 0 ? options[0].value : undefined;
    setSelectedCourtId(nextCourtId);
    setSearchResults([]);
    // A trustee picked under the previous district is no longer a result of the current search.
    setSelectedTrustee(null);
    trusteeNameComboBoxRef.current?.clearSelections();
    // Rerun the typed query against the new district so switching districts doesn't force
    // the user to retype the trustee name.
    searchTrustees(lastQueryRef.current, findCourt(nextCourtId)?.courtId);
  }

  function handleSelection(options: ComboOption[]) {
    // The ComboBox clears its filter text on selection and on clear-all without notifying
    // onUpdateFilter, so the remembered query no longer matches what the input shows.
    lastQueryRef.current = '';
    if (options.length > 0) {
      const selected = searchResults.find((r) => r.trusteeId === options[0].value);
      setSelectedTrustee(selected ?? null);
    } else {
      setSelectedTrustee(null);
    }
  }

  const courtOptions: ComboOption[] = courts.map((c) => ({
    value: c.courtId,
    label: c.courtName,
  }));

  const courtSelection: ComboOption[] = selectedCourtEntry
    ? courtOptions.filter((o) => o.value === selectedCourtEntry.courtId)
    : [];

  const comboOptions: ComboOption[] = searchResults.map((r) => ({
    value: r.trusteeId,
    label: r.name,
  }));

  const addressLines = selectedTrustee?.address
    ? [
        selectedTrustee.address.address1,
        selectedTrustee.address.address2,
        selectedTrustee.address.address3,
        [
          selectedTrustee.address.city,
          [selectedTrustee.address.state, selectedTrustee.address.zipCode]
            .filter(Boolean)
            .join(' '),
        ]
          .filter(Boolean)
          .join(', '),
      ].filter(Boolean)
    : [];

  const selectedPhone = formatPhoneWithExtension(selectedTrustee?.phone);

  // These compare a legacy-system (DXTR/ACMS) value against a CAMS value - two systems with
  // different formatting conventions for the same real-world data (e.g. DXTR's "Albany NY 12207"
  // vs CAMS's "Albany, NY 12207"), so a raw equality check would flag a difference on nearly
  // every field. Normalizing only changes whether the icon lights up - the raw, unnormalized
  // values are always what gets displayed, so a real difference is never hidden from the
  // verifier. This trustee was never scored by the matching pipeline (it's a manual search
  // selection, not a ranked candidate), so there's no backend-computed verdict to reuse here the
  // way the candidate tables do - this is a simpler, display-only approximation of that same
  // intent.
  const nameDiffers =
    !!selectedTrustee &&
    normalizeNameForMatching(selectedTrustee.name) !== normalizeNameForMatching(sourceTrusteeName);
  const addressDiffers =
    addressLines.length > 0 &&
    normalizeAddressLine(addressLines.join(' ')) !==
      normalizeAddressLine(
        (sourceTrusteeAddressForComparison ?? sourceTrusteeAddressLines ?? []).join(' '),
      );
  const phoneDiffers =
    !!normalizePhoneDigits(selectedTrustee?.phone?.number) &&
    normalizePhoneDigits(selectedTrustee?.phone?.number) !==
      normalizePhoneDigits(sourceTrusteePhone);
  const emailDiffers =
    sourceSystem !== 'ACMS' &&
    !!normalizeEmail(selectedTrustee?.email) &&
    normalizeEmail(selectedTrustee?.email) !== normalizeEmail(sourceTrusteeEmail);

  const appointmentLines =
    selectedTrustee?.appointments.map((appt) => {
      const courtName =
        courts.find((c) => c.courtId === appt.courtId)?.courtName ?? appt.courtName ?? appt.courtId;
      const division = appt.courtDivisionName ? ` (${appt.courtDivisionName})` : '';
      return `${courtName}${division}: Chap ${formatChapterType(appt.chapter)} - ${formatAppointmentStatus(appt.status)}`;
    }) ?? [];

  const actionButtonGroup = {
    modalId: `trustee-search-modal-${id}`,
    modalRef,
    submitButton: {
      label: 'Match Trustee',
      disabled: !selectedTrustee,
      // The caller hides this modal once it has taken the selection.
      closeOnClick: false,
      onClick: () => {
        if (selectedTrustee) {
          onConfirm(selectedTrustee);
        }
      },
    },
    cancelButton: {
      label: 'Cancel',
      onClick: () => {
        if (onCancel) onCancel();
        hide();
      },
    },
  };

  return (
    <Modal
      ref={modalRef}
      modalId={`trustee-search-modal-${id}`}
      className="trustee-search-modal"
      heading="Search for Trustee"
      data-testid={`trustee-search-modal-${id}`}
      content={
        <>
          <ComboBox
            id={`trustee-district-combobox-${id}`}
            label="Trustee District"
            options={courtOptions}
            selections={courtSelection}
            onUpdateSelection={handleCourtSelection}
            autoComplete="off"
          />
          <ComboBox
            ref={trusteeNameComboBoxRef}
            id={`trustee-search-combobox-${id}`}
            label="Trustee Name"
            options={comboOptions}
            onUpdateFilter={handleFilterChange}
            onUpdateSelection={handleSelection}
            autoComplete="off"
            placeholder="- Search Trustee name -"
            disableFiltering={true}
            keepFilterOnClose={true}
          />
          {selectedTrustee && (
            <p id={`trustee-search-modal-${id}-comparison-question`}>
              Is this the same trustee as the information sent to CAMS?
            </p>
          )}
          <div
            className="trustee-comparison"
            aria-describedby={
              selectedTrustee ? `trustee-search-modal-${id}-comparison-question` : undefined
            }
          >
            <div className="court-trustee-details">
              <h4>Information Sent to CAMS</h4>
              <AccessibleFieldValue label="Name">{sourceTrusteeName}</AccessibleFieldValue>
              <AccessibleFieldValue label="Address">
                {sourceTrusteeAddressLines && sourceTrusteeAddressLines.length > 0 ? (
                  sourceTrusteeAddressLines.map((line, i) => <div key={i}>{line}</div>)
                ) : (
                  <div>{fieldOrPlaceholder('Address')}</div>
                )}
              </AccessibleFieldValue>
              <AccessibleFieldValue label="Phone">
                {fieldOrPlaceholder('Phone', sourceTrusteePhone)}
              </AccessibleFieldValue>
              <AccessibleFieldValue label="Email">
                {fieldOrPlaceholder('Email', sourceTrusteeEmail)}
              </AccessibleFieldValue>
            </div>
            <div className="trustee-details">
              <h4>Selected CAMS Trustee</h4>
              {selectedTrustee ? (
                <>
                  <AccessibleFieldValue label="Name">
                    {nameDiffers && (
                      <DifferenceIcon description="Name differs from the source record" />
                    )}
                    <NewTabLink
                      to={`/trustees/${selectedTrustee.trusteeId}`}
                      label={selectedTrustee.name}
                    />
                  </AccessibleFieldValue>
                  <AccessibleFieldValue label="Address">
                    {addressDiffers && (
                      <DifferenceIcon description="Address differs from the source record" />
                    )}
                    {addressLines.length > 0 ? (
                      addressLines.map((line, i) => <div key={i}>{line}</div>)
                    ) : (
                      <div>{fieldOrPlaceholder('Address')}</div>
                    )}
                  </AccessibleFieldValue>
                  <AccessibleFieldValue label="Phone">
                    {phoneDiffers && (
                      <DifferenceIcon description="Phone differs from the source record" />
                    )}
                    {fieldOrPlaceholder('Phone', selectedPhone)}
                  </AccessibleFieldValue>
                  <AccessibleFieldValue label="Email">
                    {emailDiffers && (
                      <DifferenceIcon description="Email differs from the source record" />
                    )}
                    {fieldOrPlaceholder('Email', selectedTrustee.email)}
                  </AccessibleFieldValue>
                  {appointmentLines.map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </>
              ) : (
                <div>Select a trustee</div>
              )}
            </div>
          </div>
        </>
      }
      actionButtonGroup={actionButtonGroup}
    />
  );
}

const TrusteeSearchModal = forwardRef(TrusteeSearchModal_);
export default TrusteeSearchModal;

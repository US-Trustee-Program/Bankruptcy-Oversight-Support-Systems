import './TrusteeMatchModal.scss';
import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import useDebounce from '@/lib/hooks/UseDebounce';
import Modal, { ModalShowOptions } from '@/lib/components/uswds/modal/Modal';
import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { ModalRefType } from '@/lib/components/uswds/modal/modal-refs';
import ComboBox, { ComboOption } from '@/lib/components/combobox/ComboBox';
import { ComboBoxRef } from '@/lib/type-declarations/input-fields';
import Api2 from '@/lib/models/api2';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import { CourtDivisionDetails } from '@common/cams/courts';
import { NewTabLink } from '@/lib/components/cams/NewTabLink/NewTabLink';
import { AccessibleFieldValue } from '@/lib/components/cams/AccessibleFieldValue/AccessibleFieldValue';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import { DifferenceIcon } from './DifferenceIcon';
import { formatAppointmentLine } from './appointment-line';
import {
  AppointmentTaskPreviewGroup,
  EnrichedTrusteeMatchVerification,
} from '@common/cams/trustee-match-verification';
import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { ResponseBody } from '@common/api/response';
import {
  ComparisonCandidate,
  ComparisonRow,
  ComparisonRowKey,
  NOT_PROVIDED,
  SelectedTrustee,
  selectedTrusteeFromSearch,
  toCandidate,
  trusteeRowValues,
} from './trustee-comparison';

interface TrusteeMatchModalProps {
  id: string;
  rows: ComparisonRow[];
  source: Record<ComparisonRowKey, string | undefined>;
  /** The pipeline-ranked candidates - used only as the fallback comparison if scoring a manual
   * pick fails (see handleMatch): the pick is shown with no differences marked, same as today,
   * rather than blocking the verifier on a failed, non-essential scoring call. */
  candidates: ComparisonCandidate[];
  caseCount: number;
  /** Pre-selects the Trustee District in the search phase; the user can switch or clear it. */
  courtId?: string;
  courts?: CourtDivisionDetails[];
  onConfirm: (selected: SelectedTrustee) => void;
  onCancel?: () => void;
  isProcessing?: boolean;
}

export type TrusteeMatchModalImperative = {
  /** Opens fresh, in the search phase - for "Search for a trustee". */
  showSearch: (options?: ModalShowOptions) => void;
  /** Opens directly in the confirm phase with an already-scored trustee - for approving a
   * pipeline-ranked candidate, which never needs the manual-search scoring call below. */
  showConfirm: (selected: SelectedTrustee, options?: ModalShowOptions) => void;
  hide: () => void;
};

/** Email gets its own, field-named placeholder; every other row falls back to the generic one. */
function placeholderFor(key: ComparisonRowKey): string {
  return key === 'email' ? 'Email not provided' : NOT_PROVIDED;
}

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

// Stable across renders so a caller that never passes `courts` doesn't retrigger the memo and
// effect below with a fresh [] on every render.
const EMPTY_COURTS: CourtDivisionDetails[] = [];

/** One entry per courtId: the district dropdown picks a court, not a division. */
function dedupeByCourtId(courts: CourtDivisionDetails[]): CourtDivisionDetails[] {
  const seen = new Set<string>();
  return courts.filter((c) => {
    if (seen.has(c.courtId)) return false;
    seen.add(c.courtId);
    return true;
  });
}

function TrusteeMatchModal_(
  props: TrusteeMatchModalProps,
  ref: React.Ref<TrusteeMatchModalImperative>,
) {
  const { id, rows, source, candidates, caseCount, courtId, onConfirm, onCancel, isProcessing } =
    props;
  const courts = props.courts ?? EMPTY_COURTS;
  const modalRef = useRef<ModalRefType>(null);
  const trusteeNameComboBoxRef = useRef<ComboBoxRef>(null);

  // Search phase
  const [searchResults, setSearchResults] = useState<TrusteeSearchResult[]>([]);
  const [pickedResult, setPickedResult] = useState<TrusteeSearchResult | null>(null);
  const [scoredPick, setScoredPick] = useState<{
    trusteeId: string;
    selection: SelectedTrustee;
  } | null>(null);
  const [isScoring, setIsScoring] = useState(false);
  // Set when a manual pick's scoring call fails, so the confirm phase can warn that differences
  // may be unmarked - without it, a failed score looked identical to a genuine clean match.
  const [scoringFailed, setScoringFailed] = useState(false);
  // Bumped by handleModalClose (Cancel/Escape/backdrop) and by every fresh showSearch/showConfirm,
  // so a scoring call still in flight when the modal closes (or reopens for something else) can
  // tell its own response is stale and skip reopening the dialog via showConfirm.
  const matchTicketRef = useRef(0);
  // courts is the parent's own already-fetched list (shared with the rest of the accordion), not
  // this modal's own fetch - one GET /courts per page, not one per pending row.
  const districtCourts = useMemo(() => dedupeByCourtId(courts), [courts]);
  const [selectedCourtId, setSelectedCourtId] = useState<string | undefined>(courtId);
  const lastQueryRef = useRef('');
  const searchTicketRef = useRef(0);
  const debounce = useDebounce();

  // Confirm phase - set once a manual pick is scored, or directly via showConfirm.
  const [confirmedSelection, setConfirmedSelection] = useState<SelectedTrustee | null>(null);
  // Bumped on every show*() so reopening the modal refetches, even for the same trustee.
  const [showCount, setShowCount] = useState(0);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [appointments, setAppointments] = useState<{
    requestKey: string;
    appointments: TrusteeAppointment[];
    failed: boolean;
  } | null>(null);
  const processingRef = useRef<HTMLDivElement>(null);

  // A query typed before the parent's courts list arrived went out unfiltered (see
  // handleFilterChange); rerun it once courts updates, so it ends up with the normalized
  // courtId rather than staying stuck unfiltered for the rest of this showing.
  useEffect(() => {
    if (lastQueryRef.current) {
      searchTrustees(lastQueryRef.current, findCourt(selectedCourtId)?.courtId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courts]);

  // Supersedes any scoring call in flight: its response is dropped by handleMatch's ticket check.
  function cancelScoring() {
    matchTicketRef.current += 1;
    setIsScoring(false);
  }

  function showSearch(options?: ModalShowOptions) {
    invalidateSearches();
    cancelScoring();
    lastQueryRef.current = '';
    setSearchResults([]);
    setPickedResult(null);
    setConfirmedSelection(null);
    setScoringFailed(false);
    setSelectedCourtId(courtId);
    trusteeNameComboBoxRef.current?.clearSelections();
    trusteeNameComboBoxRef.current?.clearFilter();
    setShowCount((count) => count + 1);
    modalRef.current?.show(options ?? {});
  }

  // scoringDidFail is set only by handleMatch's own catch branch below - never by an external
  // caller - so a single call here is the only place that writes scoringFailed, avoiding a batched
  // double-write race between handleMatch and this function.
  function showConfirm(
    selected: SelectedTrustee,
    options?: ModalShowOptions,
    scoringDidFail: boolean = false,
  ) {
    setConfirmedSelection(selected);
    setScoringFailed(scoringDidFail);
    setPickedResult(null);
    setShowCount((count) => count + 1);
    modalRef.current?.show(options ?? {});
  }

  function hide() {
    modalRef.current?.hide();
  }

  // Invalidates any manual-candidate scoring call still in flight (Cancel, Escape, and backdrop
  // click all close through Modal's onClose) so a late response can't reopen a dialog the
  // verifier already dismissed - see handleMatch's ticket check below. Also clears isScoring,
  // which handleMatch's own finally only clears once that same call settles: without this, a
  // scoring call abandoned by closing would leave the next showSearch stuck on "Checking
  // Trustee..." until the abandoned call happens to resolve on its own.
  function handleModalClose() {
    cancelScoring();
  }

  useImperativeHandle(ref, () => ({ showSearch, showConfirm, hide }));

  // Match the selected court by courtId first, then fall back to courtDivisionCode.
  // order.courtId may be stored in either format depending on the data source.
  function findCourt(lookupId?: string): CourtDivisionDetails | undefined {
    if (!lookupId) return undefined;
    return (
      districtCourts.find((c) => c.courtId === lookupId) ??
      districtCourts.find((c) => c.courtDivisionCode === lookupId)
    );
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
    searchTrustees(value, selectedCourtEntry?.courtId);
  }

  function handleCourtSelection(options: ComboOption[]) {
    // Supersedes any scoring call in flight for a pick made under the previous district - see
    // handleMatch's ticket check.
    cancelScoring();
    const nextCourtId = options.length > 0 ? options[0].value : undefined;
    setSelectedCourtId(nextCourtId);
    setSearchResults([]);
    // A trustee picked under the previous district is no longer a result of the current search.
    setPickedResult(null);
    trusteeNameComboBoxRef.current?.clearSelections();
    // Rerun the typed query against the new district so switching districts doesn't force
    // the user to retype the trustee name.
    searchTrustees(lastQueryRef.current, findCourt(nextCourtId)?.courtId);
  }

  function handleSelection(options: ComboOption[]) {
    // Supersedes any scoring call in flight for the previous pick - see handleMatch's ticket
    // check.
    cancelScoring();
    // The ComboBox clears its filter text on selection and on clear-all without notifying
    // onUpdateFilter, so the remembered query no longer matches what the input shows.
    lastQueryRef.current = '';
    if (options.length > 0) {
      const found = searchResults.find((r) => r.trusteeId === options[0].value);
      setPickedResult(found ?? null);
    } else {
      setPickedResult(null);
    }
  }

  // Scores the picked trustee with the real pipeline scorer (via the backend, never a frontend
  // approximation), then shows it in the confirm phase with its real cells - a preview only, not
  // saved until the verifier later confirms. A failed scoring call never blocks the verifier -
  // same non-blocking philosophy as the appointment-task preview and existing-appointments
  // fetches below: fall back to showing the pick with no differences marked, same as a candidate
  // the pipeline never scored at all.
  async function handleMatch(picked: TrusteeSearchResult) {
    // Claims this attempt's ticket; a later close (handleModalClose) or a fresh showSearch/
    // showConfirm bumps matchTicketRef past it, so a response that arrives after either knows
    // to skip reopening the dialog - see the two checks below.
    const ticket = ++matchTicketRef.current;
    setIsScoring(true);
    try {
      const response = await Api2.patchTrusteeMatchManualCandidate(id, picked.trusteeId);
      if (ticket !== matchTicketRef.current) return;
      const { data } = response as ResponseBody<EnrichedTrusteeMatchVerification>;
      const scoredCandidates = data.findings.candidates.map(toCandidate);
      showConfirm(selectedTrusteeFromSearch(picked, scoredCandidates));
    } catch (error) {
      console.error('Could not score the selected trustee', error);
      if (ticket !== matchTicketRef.current) return;
      showConfirm(selectedTrusteeFromSearch(picked, candidates), undefined, true);
    } finally {
      if (ticket === matchTicketRef.current) setIsScoring(false);
    }
  }

  const courtOptions: ComboOption[] = districtCourts.map((c) => ({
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

  // Computed once per render, not once per row: rows.map() below reads the same pickedResult on
  // every iteration, so calling trusteeRowValues() inside that loop would redo its phone
  // formatting and address-join work redundantly for every row.
  const pickedResultRowValues = pickedResult ? trusteeRowValues(pickedResult) : null;

  // Scores a picked trustee as soon as it is chosen, so the search step can mark differing fields
  // the same way the confirm step does. Non-blocking: if scoring fails, the picked values show
  // without markers.
  useEffect(() => {
    if (!pickedResult) return;
    let isCurrent = true;
    Api2.patchTrusteeMatchManualCandidate(id, pickedResult.trusteeId)
      .then((response) => {
        if (!isCurrent) return;
        const { data } = response as ResponseBody<EnrichedTrusteeMatchVerification>;
        const scoredCandidates = data.findings.candidates.map(toCandidate);
        setScoredPick({
          trusteeId: pickedResult.trusteeId,
          selection: selectedTrusteeFromSearch(pickedResult, scoredCandidates),
        });
      })
      .catch(() => {});
    return () => {
      isCurrent = false;
    };
  }, [pickedResult, id]);

  const scoredSearchSelection =
    pickedResult && scoredPick?.trusteeId === pickedResult.trusteeId ? scoredPick.selection : null;

  const trusteeId = confirmedSelection?.trusteeId;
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
        if (isCurrent) setAppointments({ requestKey, appointments: response.data, failed: false });
      })
      .catch((error) => {
        console.error("Could not load the trustee's existing appointments", error);
        if (isCurrent) setAppointments({ requestKey, appointments: [], failed: true });
      });
    return () => {
      isCurrent = false;
    };
  }, [trusteeId, requestKey]);

  const currentAppointmentsResult =
    appointments && appointments.requestKey === requestKey ? appointments : null;
  const currentAppointments = currentAppointmentsResult?.appointments ?? [];

  // Disabling the submit button drops focus, so move it to the processing status instead -
  // covers both phases that disable it: isProcessing (confirm phase, approving) and isScoring
  // (search phase, checking a manual pick).
  useEffect(() => {
    if (isProcessing || isScoring) {
      processingRef.current?.focus();
    }
  }, [isProcessing, isScoring]);

  const outcomes: Outcome[] = confirmedSelection
    ? [
        {
          key: 'case-assignment',
          text: caseAssignmentSentence(caseCount, confirmedSelection.trusteeName),
        },
        ...(currentPreview?.groups ?? []).map((group) => ({
          key: `${group.courtId}-${group.courtDivisionCode}-${group.chapter}`,
          text: appointmentTaskSentence(group),
        })),
      ]
    : [];

  const modalId = `trustee-match-modal-${id}`;

  const sourceColumn = (
    <section className="confirm-match-column" data-testid="trustee-match-source">
      <h3>Information Sent to CAMS</h3>
      {rows.map(({ key, label }) => (
        <AccessibleFieldValue key={key} label={label}>
          {source[key] ?? placeholderFor(key)}
        </AccessibleFieldValue>
      ))}
    </section>
  );

  function handleCancel() {
    if (onCancel) onCancel();
    hide();
  }

  function confirmActionButtonGroup(selection: SelectedTrustee) {
    return {
      modalId,
      modalRef,
      submitButton: {
        label: isProcessing ? 'Matching Trustee...' : 'Match Trustee',
        disabled: isProcessing,
        // Without this, Modal closes itself on click by default, before isProcessing can render.
        closeOnClick: false,
        onClick: () => onConfirm(selection),
      },
      cancelButton: {
        label: 'Cancel',
        disabled: isProcessing,
        onClick: handleCancel,
      },
    };
  }

  const actionButtonGroup = confirmedSelection
    ? confirmActionButtonGroup(confirmedSelection)
    : {
        modalId,
        modalRef,
        submitButton: {
          label: isScoring ? 'Checking Trustee...' : 'Match Trustee',
          disabled: !pickedResult || isScoring,
          // The confirm phase takes over this same dialog once scoring completes.
          closeOnClick: false,
          onClick: () => {
            if (pickedResult) handleMatch(pickedResult);
          },
        },
        cancelButton: {
          label: 'Cancel',
          onClick: handleCancel,
        },
      };

  return (
    <Modal
      ref={modalRef}
      modalId={modalId}
      className="trustee-match-modal"
      forceAction={!!confirmedSelection && isProcessing}
      heading={confirmedSelection ? 'Confirm Trustee Match' : 'Search for Trustee'}
      data-testid={modalId}
      onClose={handleModalClose}
      content={
        confirmedSelection ? (
          <>
            <p>Is this the same trustee as the information sent to CAMS?</p>
            {scoringFailed && (
              <p role="alert">
                Could not check this trustee against the information sent to CAMS. Differences may
                not be marked below.
              </p>
            )}
            <div className="trustee-match-comparison">
              {sourceColumn}
              <section className="confirm-match-column" data-testid="trustee-match-selected">
                <h3>Selected CAMS Trustee</h3>
                {rows.map(({ key, label }) => {
                  const { value, differs } = confirmedSelection.cells[key];
                  return (
                    <AccessibleFieldValue key={key} label={label} className="confirm-match-field">
                      <span className="difference-slot">
                        {value !== undefined && differs && (
                          <DifferenceIcon description={`${label} differs from the source record`} />
                        )}
                      </span>
                      {key === 'name' ? (
                        <NewTabLink
                          to={`/trustees/${confirmedSelection.trusteeId}`}
                          label={confirmedSelection.trusteeName}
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
                    <span className="difference-slot" />
                    {formatAppointmentLine(appointment, courts)}
                  </AccessibleFieldValue>
                ))}
                {currentAppointmentsResult?.failed && (
                  <Alert
                    id={`existing-appointments-load-alert-${id}`}
                    type={UswdsAlertStyle.Error}
                    message="Could not load existing appointments."
                    className="existing-appointments-load-alert flush-left"
                    inline
                    slim
                    show
                  />
                )}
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
              <Alert
                id={`preview-load-alert-${id}`}
                type={UswdsAlertStyle.Error}
                message="Unable to load appointment tasks."
                className="preview-load-alert flush-left"
                inline
                slim
                show
              />
            )}
            {isLoadingPreview && <LoadingSpinner caption="Checking appointments..." />}
          </>
        ) : (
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
            <div className="trustee-match-comparison">
              {sourceColumn}
              <section className="confirm-match-column" data-testid="trustee-match-selected">
                <h3>Selected CAMS Trustee</h3>
                {pickedResult ? (
                  <>
                    {rows.map(({ key, label }) => {
                      const cell = scoredSearchSelection?.cells[key];
                      return (
                        <AccessibleFieldValue
                          key={key}
                          label={label}
                          className="confirm-match-field"
                        >
                          <span className="difference-slot">
                            {cell?.value !== undefined && cell.differs && (
                              <DifferenceIcon
                                description={`${label} differs from the source record`}
                              />
                            )}
                          </span>
                          {/* pickedResultRowValues is computed from this same pickedResult just
                              above, so it's never null in this branch. */}
                          {pickedResultRowValues?.[key] ?? placeholderFor(key)}
                        </AccessibleFieldValue>
                      );
                    })}
                    {pickedResult.appointments.map((appointment, i) => (
                      <AccessibleFieldValue
                        key={i}
                        label="Appointment"
                        className="confirm-match-field"
                      >
                        <span className="difference-slot" />
                        {/* Divisions are not shown here, per product decision. */}
                        {formatAppointmentLine(
                          { ...appointment, courtDivisionName: undefined },
                          districtCourts,
                        )}
                      </AccessibleFieldValue>
                    ))}
                  </>
                ) : (
                  <div>Select a trustee</div>
                )}
              </section>
            </div>
          </>
        )
      }
      footerContent={
        <div role="status" ref={processingRef} tabIndex={-1}>
          {isProcessing && (
            <>
              <LoadingSpinner aria-hidden="true" />
              <span>Matching trustee...</span>
            </>
          )}
          {isScoring && (
            <>
              <LoadingSpinner aria-hidden="true" />
              <span>Checking trustee...</span>
            </>
          )}
        </div>
      }
      actionButtonGroup={actionButtonGroup}
    />
  );
}

const TrusteeMatchModal = forwardRef(TrusteeMatchModal_);
export default TrusteeMatchModal;

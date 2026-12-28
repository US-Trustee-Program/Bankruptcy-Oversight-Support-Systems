/**
 * Scenario catalog for the case-sync-appointments harness: what case sync (ExportAndLoadCase,
 * backend/lib/use-cases/dataflows/export-and-load-case.ts) does to a case's trustee appointment
 * rows when it loads the case from DXTR. Each scenario is a DXTR case, the CAMS state before the
 * load, and the appointment rows both collections must hold after it.
 *
 * Every scenario carries a `basis` so a guess is never mistaken for a requirement:
 *   bead      a requirement recorded in the issue tracker (summarized in `note`)
 *   decision  stated by a maintainer in review (summarized in `note`)
 *   code      read from production code, not a stated requirement
 */

export type Basis = 'bead' | 'decision' | 'code';

/** The one division the fixtures use (seed/01-seed-dxtr-offices.sql). */
export const DIVISION = {
  code: '081',
  court: '0208',
  group: 'NY',
  region: '02',
} as const;

/** What DXTR says about the case when case sync loads it. */
export type DxtrCaseSpec = {
  caseId: string;
  chapter?: string;
  filed?: string;
  /** ISO date of the court's closing transaction (AO_TX 'O'/'CBC'). */
  closedOn?: string;
  /** ISO date of the reopening transaction (AO_TX 'O'/'OCO'). */
  reopenedOn?: string;
};

/** The SYNCED_CASE document CAMS already holds for the case, before this load. */
export type SyncedCaseSpec = {
  chapter?: string;
  filed?: string;
  closedDate?: string;
  reopenedDate?: string;
};

/** An appointment row stored before the load, written to both collections with one id. */
export type StoredRow = {
  caseId: string;
  /** A trustee id, or a fingerprint when `isSurrogate`. */
  trusteeId: string;
  assignedOn: string;
  unassignedOn?: string;
  documentType: 'CASE_APPOINTMENT' | 'CASE_APPOINTMENT_UNATTACHED';
  isSurrogate?: boolean;
  /** Court fields the row carries; omitted fields are not stored. */
  court?: {
    chapter?: string;
    courtDivisionCode?: string;
    dateFiled?: string;
    closedDate?: string;
    reopenedDate?: string;
    caseStatus?: 'OPEN' | 'CLOSED';
  };
};

export type ExpectedRow = {
  /** A trustee id, or the fingerprint of a placeholder. */
  trusteeId: string;
  assignedOn: string;
  /** undefined = must be open; a date = closed on exactly that date. */
  unassignedOn?: string;
  isSurrogate?: boolean;
  chapter?: string;
  courtDivisionCode?: string;
  dateFiled?: string;
  /** A date = must equal; null = must be absent; omitted = not asserted. */
  closedDate?: string | null;
  /** A date = must equal; null = must be absent; omitted = not asserted. */
  reopenedDate?: string | null;
  caseStatus?: 'OPEN' | 'CLOSED';
};

export type Expect = {
  /** Exact set of placed rows (CASE_APPOINTMENT) per case, in both collections. */
  placed: Record<string, ExpectedRow[]>;
  /** Cases that must have no parked row (CASE_APPOINTMENT_UNATTACHED) left in either collection. */
  noParked?: string[];
  /** Cases whose stored rows must be byte-for-byte untouched (same updatedOn in both collections). */
  untouched?: string[];
  /**
   * Every read, update and delete case sync sends to case-trustee-appointments filters on caseId,
   * and every one sent to trustee-case-appointments filters on trusteeId (read from the Mongo
   * profiler while the load runs).
   */
  partitionKeyed?: boolean;
  /** Number of writes (update, insert, delete) case sync sends to the two collections. */
  appointmentWrites?: number;
};

export type Scenario = {
  key: string;
  title: string;
  basis: Basis;
  note: string;
  dxtrCase: DxtrCaseSpec;
  /** Omitted: the case is not in CAMS yet (its first load). */
  syncedCase?: SyncedCaseSpec;
  rows: StoredRow[];
  expect: Expect;
};

let caseSeq = 0;
function nextCase(): string {
  caseSeq += 1;
  return `${DIVISION.code}-26-${String(caseSeq).padStart(5, '0')}`;
}

const PARKED = 'CASE_APPOINTMENT_UNATTACHED' as const;
const PLACED = 'CASE_APPOINTMENT' as const;
const FILED = '2026-01-15';

export const SCENARIOS: Scenario[] = [];

{
  const c = nextCase();
  const other = nextCase();
  SCENARIOS.push({
    key: 'parked-rows-attach-on-load',
    title: 'Loading a case attaches its parked appointments and corrects them from the case',
    basis: 'bead',
    note:
      'CAMS-1007 (cams-8kz0k.5): when a case loads, each parked row is written as CASE_APPOINTMENT in ' +
      'both collections and deleted as parked from both. Its court fields come from the loaded case, ' +
      'and the active-trustee rule runs: the youngest open appointment stays active and an older open ' +
      'one closes the day before the next starts. The parked rows carry stale court fields, as rows ' +
      'parked from ACMS data could. Another case parked for the same trustee stays parked.',
    dxtrCase: { caseId: c, chapter: '7', filed: FILED, closedOn: '2026-06-01' },
    rows: [
      {
        caseId: c,
        trusteeId: 'T-1',
        assignedOn: '2026-02-01',
        documentType: PARKED,
        court: {
          chapter: '11',
          courtDivisionCode: '081',
          dateFiled: '2020-01-01',
          caseStatus: 'OPEN',
        },
      },
      {
        caseId: c,
        trusteeId: 'T-2',
        assignedOn: '2026-04-01',
        documentType: PARKED,
        court: {
          chapter: '11',
          courtDivisionCode: '081',
          dateFiled: '2020-01-01',
          caseStatus: 'OPEN',
        },
      },
      { caseId: other, trusteeId: 'T-1', assignedOn: '2026-03-01', documentType: PARKED },
    ],
    expect: {
      placed: {
        [c]: [
          {
            trusteeId: 'T-1',
            assignedOn: '2026-02-01',
            unassignedOn: '2026-03-31',
            chapter: '7',
            courtDivisionCode: '081',
            dateFiled: FILED,
            closedDate: '2026-06-01',
            reopenedDate: null,
            caseStatus: 'CLOSED',
          },
          {
            trusteeId: 'T-2',
            assignedOn: '2026-04-01',
            chapter: '7',
            courtDivisionCode: '081',
            dateFiled: FILED,
            closedDate: '2026-06-01',
            reopenedDate: null,
            caseStatus: 'CLOSED',
          },
        ],
        [other]: [],
      },
      noParked: [c],
      untouched: [other],
    },
  });
}

{
  const c = nextCase();
  SCENARIOS.push({
    key: 'parked-placeholder-attaches',
    title: 'A parked placeholder becomes a placed placeholder with the case court fields',
    basis: 'bead',
    note:
      'CAMS-1007 (cams-8kz0k.5): placeholders (isSurrogate, trusteeId a fingerprint) are attached like ' +
      'appointments and get the same court-field corrections. They take no part in the active-trustee ' +
      'rule, so the real appointment and the placeholder both stay open.',
    dxtrCase: { caseId: c, chapter: '13', filed: FILED },
    rows: [
      { caseId: c, trusteeId: 'T-1', assignedOn: '2026-02-01', documentType: PARKED },
      {
        caseId: c,
        trusteeId: 'fp-unknown-trustee',
        assignedOn: '2026-03-01',
        documentType: PARKED,
        isSurrogate: true,
      },
    ],
    expect: {
      placed: {
        [c]: [
          { trusteeId: 'T-1', assignedOn: '2026-02-01', chapter: '13', caseStatus: 'OPEN' },
          {
            trusteeId: 'fp-unknown-trustee',
            assignedOn: '2026-03-01',
            isSurrogate: true,
            chapter: '13',
            courtDivisionCode: '081',
            dateFiled: FILED,
            caseStatus: 'OPEN',
          },
        ],
      },
      noParked: [c],
    },
  });
}

{
  const c = nextCase();
  SCENARIOS.push({
    key: 'parked-row-merges-with-placed-twin',
    title: 'A parked row for an appointment already placed merges into the placed row',
    basis: 'code',
    note:
      'The placed write is a natural-key upsert (documentType + caseId + trusteeId + assignedOn), so a ' +
      'parked row for the same court appointment as a placed row leaves one placed row. A disposition ' +
      'already recorded on either is kept (sticky dates in the repository upsert).',
    dxtrCase: { caseId: c, chapter: '7', filed: FILED },
    syncedCase: { chapter: '7', filed: FILED },
    rows: [
      {
        caseId: c,
        trusteeId: 'T-1',
        assignedOn: '2026-02-01',
        unassignedOn: '2026-05-15',
        documentType: PLACED,
        court: { chapter: '7', courtDivisionCode: '081', dateFiled: FILED, caseStatus: 'OPEN' },
      },
      { caseId: c, trusteeId: 'T-1', assignedOn: '2026-02-01', documentType: PARKED },
    ],
    expect: {
      placed: {
        [c]: [
          { trusteeId: 'T-1', assignedOn: '2026-02-01', unassignedOn: '2026-05-15', chapter: '7' },
        ],
      },
      noParked: [c],
    },
  });
}

{
  const c = nextCase();
  SCENARIOS.push({
    key: 'queries-carry-partition-keys',
    title: 'Every appointment read and write during a case load carries its partition key',
    basis: 'bead',
    note:
      'CAMS-1007 (cams-8kz0k.5, .7): case-trustee-appointments is partitioned by caseId and ' +
      'trustee-case-appointments by trusteeId, so a query without its key fans out across every ' +
      'physical partition. The Mongo profiler records every operation the load sends to the two ' +
      'collections; each filter must name its key. The case is already in CAMS and changes, so the ' +
      'court-field update runs too, alongside the attach.',
    dxtrCase: { caseId: c, chapter: '7', filed: FILED, closedOn: '2026-06-01' },
    syncedCase: { chapter: '7', filed: FILED },
    rows: [
      {
        caseId: c,
        trusteeId: 'T-1',
        assignedOn: '2026-02-01',
        documentType: PLACED,
        court: { chapter: '7', courtDivisionCode: '081', dateFiled: FILED, caseStatus: 'OPEN' },
      },
      { caseId: c, trusteeId: 'T-2', assignedOn: '2026-04-01', documentType: PARKED },
    ],
    expect: {
      placed: {
        [c]: [
          {
            trusteeId: 'T-1',
            assignedOn: '2026-02-01',
            unassignedOn: '2026-03-31',
            closedDate: '2026-06-01',
            caseStatus: 'CLOSED',
          },
          {
            trusteeId: 'T-2',
            assignedOn: '2026-04-01',
            closedDate: '2026-06-01',
            caseStatus: 'CLOSED',
          },
        ],
      },
      noParked: [c],
      partitionKeyed: true,
    },
  });
}

{
  const c = nextCase();
  SCENARIOS.push({
    key: 'case-update-writes-dates-with-status',
    title: 'A case update writes closedDate and reopenedDate together with caseStatus',
    basis: 'bead',
    note:
      'CAMS-1007 requirement 6: updateCaseFields writes closedDate and reopenedDate with caseStatus to ' +
      'every placed row of the case, in both collections. The case was open in CAMS; DXTR now has it ' +
      'closed on 2026-06-01 and reopened on 2026-07-01, so it is open with both dates. Runs against ' +
      'real Mongo, so it also proves the update document is accepted (it must use $set).',
    dxtrCase: {
      caseId: c,
      chapter: '7',
      filed: FILED,
      closedOn: '2026-06-01',
      reopenedOn: '2026-07-01',
    },
    syncedCase: { chapter: '7', filed: FILED },
    rows: [
      {
        caseId: c,
        trusteeId: 'T-1',
        assignedOn: '2026-02-01',
        unassignedOn: '2026-03-31',
        documentType: PLACED,
        court: { chapter: '7', courtDivisionCode: '081', dateFiled: FILED, caseStatus: 'OPEN' },
      },
      {
        caseId: c,
        trusteeId: 'T-2',
        assignedOn: '2026-04-01',
        documentType: PLACED,
        court: { chapter: '7', courtDivisionCode: '081', dateFiled: FILED, caseStatus: 'OPEN' },
      },
    ],
    expect: {
      placed: {
        [c]: [
          {
            trusteeId: 'T-1',
            assignedOn: '2026-02-01',
            unassignedOn: '2026-03-31',
            closedDate: '2026-06-01',
            reopenedDate: '2026-07-01',
            caseStatus: 'OPEN',
          },
          {
            trusteeId: 'T-2',
            assignedOn: '2026-04-01',
            closedDate: '2026-06-01',
            reopenedDate: '2026-07-01',
            caseStatus: 'OPEN',
          },
        ],
      },
    },
  });
}

{
  const c = nextCase();
  SCENARIOS.push({
    key: 'case-update-unsets-dropped-date',
    title: 'A court date the case no longer has is removed from its appointments',
    basis: 'bead',
    note:
      'CAMS-1007 requirement 6 (cams-8kz0k.5): a date the case no longer has is unset, so a row never ' +
      'keeps a date that contradicts its status. CAMS had the case closed and reopened; DXTR now has ' +
      'only a later closing, so reopenedDate goes and the case is closed.',
    dxtrCase: { caseId: c, chapter: '7', filed: FILED, closedOn: '2026-08-01' },
    syncedCase: {
      chapter: '7',
      filed: FILED,
      closedDate: '2026-06-01',
      reopenedDate: '2026-07-01',
    },
    rows: [
      {
        caseId: c,
        trusteeId: 'T-1',
        assignedOn: '2026-02-01',
        documentType: PLACED,
        court: {
          chapter: '7',
          courtDivisionCode: '081',
          dateFiled: FILED,
          closedDate: '2026-06-01',
          reopenedDate: '2026-07-01',
          caseStatus: 'OPEN',
        },
      },
    ],
    expect: {
      placed: {
        [c]: [
          {
            trusteeId: 'T-1',
            assignedOn: '2026-02-01',
            closedDate: '2026-08-01',
            reopenedDate: null,
            caseStatus: 'CLOSED',
          },
        ],
      },
    },
  });
}

{
  const c = nextCase();
  SCENARIOS.push({
    key: 'no-parked-rows-writes-nothing-extra',
    title: 'A case with no parked rows and no field change writes nothing to its appointments',
    basis: 'bead',
    note:
      'CAMS-1007 (cams-8kz0k.7): the attach step reads the case partition by caseId, finds no parked ' +
      'rows and stops. With no court-field change either, the load sends no write to either ' +
      'appointment collection and the placed row is untouched.',
    dxtrCase: { caseId: c, chapter: '7', filed: FILED },
    syncedCase: { chapter: '7', filed: FILED },
    rows: [
      {
        caseId: c,
        trusteeId: 'T-1',
        assignedOn: '2026-02-01',
        documentType: PLACED,
        court: { chapter: '7', courtDivisionCode: '081', dateFiled: FILED, caseStatus: 'OPEN' },
      },
    ],
    expect: {
      placed: { [c]: [{ trusteeId: 'T-1', assignedOn: '2026-02-01' }] },
      untouched: [c],
      appointmentWrites: 0,
      partitionKeyed: true,
    },
  });
}

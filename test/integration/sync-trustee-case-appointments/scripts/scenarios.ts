/**
 * Scenario catalog for the sync-trustee-case-appointments harness.
 *
 * Each scenario is written once, source-neutral, and rendered by harness.ts into ACMS rows
 * (CMMAP/CMMDB/CMMPR/CMMKE), DXTR rows (AO_CS/AO_PY/AO_TX), or both. Scenarios are BDD in principle:
 * Given (cases, trustees, links, prior CAMS state) / When (a source read + sync pass) / Then
 * (expected CAMS state). Expectations describe DESIRED behavior; where production code does not
 * behave that way the scenario fails, and that failure is the harness doing its job.
 *
 * `basis` says where each expectation comes from, so nobody mistakes a guess for a requirement:
 *   feature     - scenario of the same name in test/bdd2/specs/CAMS-955-acms-case-appointment-sync.feature
 *   bead        - a requirement recorded in the issue tracker (summarized in `note`)
 *   code        - read from production code (referenced in `note`); not a stated requirement
 *   decision    - stated by a maintainer in review (summarized in `note`)
 *   provisional - a conceivable edge case with a reasonable but UNCONFIRMED expectation; confirm or
 *                 correct it with the owners of the behavior
 *
 * REGIONS. Region is a first-class axis: every case belongs to a division, every division to a group
 * and a region (DIVISIONS below), and the sync segments by region (per-region bookmarks,
 * per-region ACMS/DXTR source). Fixtures are therefore spread over three regions, and region 02 has
 * two divisions in two groups so one region exercises multi-division behavior.
 *
 * REALISM. Shapes were checked against retained staging exports (aggregates only; no real values are
 * stored here): ACMS names are upper-case (6,769 of 6,770), 4% have no address, 14% have phone 0,
 * every ZIP is ZIP+4, 304 last names carry a suffix or decoration, 511 first names are multi-word;
 * DXTR variants have generation (4%), address2 (40%), parenthesized phones (22%), and 5% upper-case
 * names. The ACMS renderer in harness.ts upper-cases every text field to match, so every ACMS scenario
 * also proves case-insensitive matching.
 *
 * This file is intentionally self-contained and not shared with any other harness.
 */

export type Lane = 'ACMS' | 'DXTR';
export type Basis = 'feature' | 'bead' | 'decision' | 'code' | 'provisional';

// ---------------------------------------------------------------------------
// Geography: region -> group -> division -> court. Region 02 uses real USTP codes (081 Manhattan /
// court 0208, 066 Utica / court 0206; note UT is the Utica NY group, NOT Utah). Regions 03 and 04 are
// synthetic and exist to prove isolation and routing.
// ---------------------------------------------------------------------------

export type Division = {
  code: string;
  region: string;
  regionName: string;
  group: string;
  court: string;
  courtName: string;
  officeCode: string;
  officeName: string;
  /** Two-letter state the division's trustees live in. */
  state: string;
  /** DXTR AO_CS.CS_DIV when it differs from the ACMS division code (AO_CS_DIV.CS_DIV_ACMS). */
  dxtrDivision?: string;
};

export const DIVISIONS: Record<string, Division> = {
  '081': {
    code: '081',
    region: '02',
    regionName: 'NEW YORK',
    group: 'NY',
    court: '0208',
    courtName: 'Southern District of New York',
    officeCode: '1',
    officeName: 'Manhattan',
    state: 'NY',
  },
  '066': {
    code: '066',
    region: '02',
    regionName: 'NEW YORK',
    group: 'UT',
    court: '0206',
    courtName: 'Northern District of New York',
    officeCode: '6',
    officeName: 'Utica',
    state: 'NY',
  },
  '301': {
    code: '301',
    region: '03',
    regionName: 'SYNTHETIC REGION 3',
    group: 'PA',
    court: '0301',
    courtName: 'Synthetic District 3',
    officeCode: '1',
    officeName: 'Synthetic Office 3',
    state: 'PA',
  },
  '401': {
    code: '401',
    region: '04',
    regionName: 'SYNTHETIC REGION 4',
    group: 'DA',
    court: '0401',
    courtName: 'Synthetic District 4',
    officeCode: '1',
    officeName: 'Synthetic Office 4',
    state: 'TX',
  },
  // Second division in region 04 whose DXTR CS_DIV (492) differs from its ACMS division code (402), so a
  // DXTR caseId built from the wrong column cannot go unnoticed.
  '402': {
    code: '402',
    region: '04',
    regionName: 'SYNTHETIC REGION 4',
    group: 'DB',
    court: '0402',
    courtName: 'Synthetic District 4B',
    officeCode: '2',
    officeName: 'Synthetic Office 4B',
    state: 'TX',
    dxtrDivision: '492',
  },
};

export const REGION = '02';
export const OTHER_REGION = '03';
export const THIRD_REGION = '04';
export const DIVISION = '081';
export const UTICA_DIVISION = '066';
export const OTHER_DIVISION = '301';
export const THIRD_DIVISION = '401';
export const DXTR_MISMATCH_DIVISION = '402';
export const GROUP = 'NY';
export const COURT_ID = '0208';

export const divisionOfCase = (caseId: string): Division => {
  const d = DIVISIONS[caseId.split('-')[0]];
  if (!d) throw new Error(`Case ${caseId} is not in a known division`);
  return d;
};
export const regionOfCase = (caseId: string): string => divisionOfCase(caseId).region;
export const regionOfDivision = (code: string): string => DIVISIONS[code].region;

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export type Person = {
  first: string;
  middle?: string;
  last: string;
  /** Generation suffix. DXTR: PY_GENERATION ('Jr.'). ACMS: carried inside the last name (', JR.'). CAMS: in the name. */
  generation?: string;
  /** Raw text appended to the ACMS last name, e.g. ' (NY)' (104 real records carry such a decoration). */
  acmsLastSuffix?: string;
  address1: string;
  address2?: string;
  city: string;
  state: string;
  zip: string;
  /** Last four of a ZIP+4. ACMS always has one (real data); DXTR only when dxtrZipPlus4. */
  zipPlus4?: string;
  dxtrZipPlus4?: boolean;
  /** 10 digits, no punctuation. Empty string = no phone (ACMS stores 0). */
  phone: string;
  /** DXTR phone punctuation. Default dashed '518-555-0100'. */
  phoneStyle?: 'dashed' | 'parens' | 'space';
  email?: string;
  /** ACMS rows with no street address / no city-state-zip (4% / 3.5% of real records). */
  noAddress?: boolean;
  noCityStateZip?: boolean;
  /** DXTR rows keep their natural case unless set (5% of real DXTR variants are upper-case). */
  dxtrUpper?: boolean;
};

/** A distinctive, internally consistent person. `last` is the scenario's lookup key: keep it unique. */
export function person(last: string, overrides: Partial<Person> = {}): Person {
  return {
    first: 'Fixture',
    middle: 'Q',
    last,
    address1: `1 ${last} Way`,
    city: 'Albany',
    state: 'NY',
    zip: '12207',
    zipPlus4: '4567',
    phone: '5185550100',
    email: `${last.toLowerCase().replace(/[^a-z]/g, '')}@example.com`,
    ...overrides,
  };
}

export type CamsAppointment = {
  court: string;
  division: string;
  chapter: string;
  status?: 'active' | 'voluntarily-suspended' | 'resigned';
};

export type CamsTrustee = {
  id: string;
  person: Person;
  /** Shorthand: an ACTIVE appointment covering court 0208 / division 081 / chapter 7. */
  covers?: boolean;
  /** Explicit appointments (use instead of `covers` to model other courts, divisions, chapters, statuses). */
  appointments?: CamsAppointment[];
  /** 40% of real trustees carry a company name. */
  companyName?: string;
};

export type CaseSpec = {
  caseId: string;
  /** CAMS chapter ('7', '11', '13', ...). ACMS CURR_CASE_CHAPT is rendered as the padded 2-char form. */
  chapter?: string;
  /** Raw ACMS CURR_CASE_CHAPT, overriding the rendering of `chapter` (e.g. '7A', '7N', 'AC'). */
  acmsChapterRaw?: string;
  filed?: string;
  /** ISO date the court closed the case (CMMDB.CLOSED_BY_COURT_DATE). */
  closedByCourt?: string;
  /** ISO date the UST closed the case (CMMDB.CLOSED_BY_UST_DATE). */
  closedByUst?: string;
  /** ISO date of a reopening key event (CMMKE OCO). */
  reopenedOn?: string;
  /** CMMDB.DELETE_CODE = 'D'. */
  cmmdbDeleted?: boolean;
  /** How the case exists in CAMS (SYNCED_CASE). Default 'synced'. */
  cams?: 'synced' | 'absent' | { movedTo: string };
};

export type ProfessionalSpec = {
  group: string;
  code: number;
  person: Person;
  /** CMMPR.DELETE_CODE = 'D'. */
  cmmprDeleted?: boolean;
  /** No CMMPR row at all for this professional (an orphaned CMMAP row; the production join is INNER). */
  cmmprMissing?: boolean;
};

export type Row = {
  caseId: string;
  prof: ProfessionalSpec;
  /** ISO date; ACMS APPT_DATE / DXTR REC aptDate. Empty = ACMS 0. */
  apptDate: string;
  /** ISO date; ACMS DISP_DATE. Not representable in DXTR. */
  dispDate?: string;
  /** CMMAP.DELETE_CODE = 'D'. */
  deleted?: boolean;
  /** CMMAP.APPT_TYPE (default 'TR'). */
  apptType?: string;
  /**
   * The date the source reports this row as changed (default: the pass's changeDate): DXTR TX_DATE;
   * ACMS CDB_UPDATE_DATE, or CDB_CREATE_DATE when `neverUpdated`.
   */
  changeDate?: string;
  /** ACMS only: ISO CDB_CREATE_DATE (default: the change date). */
  createDate?: string;
  /**
   * ACMS only: the row was created and never updated, so CDB_UPDATE_DATE is 0 and CDB_CREATE_DATE
   * is the change date. ACMS stores most rows this way (18,862 of one trustee's 19,664 rows).
   */
  neverUpdated?: boolean;
  /** CMMAP.REGION_CODE (default: the case's region). */
  region?: string;
  /** DXTR only: the professional code packed into the transaction record (REC[17..21]), e.g. '00000'. */
  dxtrProfCode?: string;
};

export type ExpectedAppointment = {
  /** A CamsTrustee.id from `cams.trustees`, or 'PLACEHOLDER' for an identity-task surrogate. */
  trustee: string;
  assignedOn: string;
  /** undefined = must be open; 'ANY' = must be closed on some date; a date = closed on exactly that date. */
  unassignedOn?: string | 'ANY';
  /** Exact checks.matchedBy, or 'PIPELINE' = present and neither 'professional-id' nor 'variation'. */
  matchedBy?: string;
  matchedTrusteeAppointment?: boolean;
  /** true = checks.acceptTrusteeAppointmentFromAcms must be true; false = must be absent. */
  acceptTrusteeAppointmentFromAcms?: boolean;
  chapter?: string;
  /** A date = must equal; null = must be absent; omitted = not asserted. */
  closedDate?: string | null;
  /** A date = must equal; null = must be absent; omitted = not asserted. */
  reopenedDate?: string | null;
  caseStatus?: 'OPEN' | 'CLOSED';
};

export type ExpectedTask = {
  /** Lookup key: the unique last name (any case) of the source trustee the task is about. */
  last: string;
  count: number;
  source?: Lane;
  reason?: 'no match' | 'ambiguous';
  /**
   * string = must equal; null = must be absent. Omitted = not asserted, except on a DXTR task,
   * where the harness always requires it absent (DXTR's copy of the ACMS professional code can be
   * wrong, so DXTR never carries one).
   */
  acmsProfessionalId?: string | null;
  /** The task's courtId, which carries the case's region (see DIVISIONS). */
  court?: string;
};

/**
 * What one pass must leave behind. A pass that expects nothing written (every asserted case has no
 * appointments) is also held to no new identity task, nothing parked and nothing dead-lettered,
 * unless it declares dlq, parked or parkedCount itself.
 */
export type Expect = {
  /** Exact set of CaseAppointment documents per case, after this pass. Omitted case = not asserted. */
  appointments?: Record<string, ExpectedAppointment[]>;
  tasks?: ExpectedTask[];
  /** Number of events the SOURCE returned for this pass (grounds query-level filtering). */
  sourceEvents?: number;
  /** Rows the ACMS query returns, when it differs from sourceEvents (rows the source cannot
   *  convert are reported as failures, not events). Defaults to sourceEvents. */
  sourceRows?: number;
  dlq?: number;
  /** Exact set of parked (CASE_APPOINTMENT_UNATTACHED) documents per case. Omitted case = not asserted. */
  parked?: Record<string, ExpectedAppointment[]>;
  /** The run's scenarioDistribution.parkedCount. */
  parkedCount?: number;
  /** Total identity tasks in the whole collection, so a task under any name is caught. */
  tasksTotal?: number;
  /** Total trustee appointment tasks (CAMS-956) in the whole collection. */
  appointmentTasks?: number;
  /** Existing seeded appointments for these caseIds must be byte-for-byte untouched (same updatedOn). */
  untouched?: string[];
  /**
   * Read-path check: calls CaseTrusteeAppointmentUseCase.getCaseTrusteeAppointmentHistory(caseId)
   * directly against whatever this pass actually wrote, and asserts history length and that the
   * first (most-recently-closed) entry's trustee name resolved correctly. The sort/history-vs-
   * current logic itself is exhaustively unit-tested (case-trustee-appointment.use-case.test.ts);
   * this proves only that it works end-to-end against real ACMS-sync-written documents.
   */
  historyRead?: { caseId: string; expectedLength: number; expectedFirstTrusteeName: string };
};

export type Pass = {
  /** Rows present in the source during this pass. Replaces the previous pass's rows. */
  rows: Row[];
  /** ISO date the source is asked for (ACMS CDB_UPDATE_DATE). */
  changeDate: string;
  /** Region the source is asked for. Default: the scenario's region. */
  region?: string;
  expect: Expect;
};

export type CamsState = {
  trustees?: CamsTrustee[];
  /** acms like 'NY-00063'. Default disposition 'linked'. */
  links?: { acms: string; trustee: string; disposition?: 'linked' | 'no-match' | 'ambiguous' }[];
  /** A saved variation: the source event whose trustee matches this key resolves to `trustee`. */
  variations?: { last: string; trustee: string }[];
  /** A pending identity task for the fingerprint of the source event whose trustee matches this key. */
  pendingTasks?: { last: string }[];
  existing?: {
    caseId: string;
    trustee: string;
    assignedOn: string;
    unassignedOn?: string;
    /**
     * Seeds the divergence left when a close wrote case-trustee-appointments but failed before
     * trustee-case-appointments: the trustee-partition copy stays open although unassignedOn
     * closes the case-partition copy. Requires unassignedOn.
     */
    strandedInTrusteePartition?: boolean;
    /**
     * Seeds the row with the case's court fields (courtId, courtDivisionCode, chapter, dateFiled
     * from its CaseSpec and division) and caseStatus, as a placed row written after the case was
     * enriched carries them, with these overrides. Omitted: the row has no court fields, like rows
     * from the original migration.
     */
    court?: { chapter?: string; closedDate?: string; reopenedDate?: string };
  }[];
};

export type Scenario = {
  key: string;
  /** Scenario title: the .feature scenario name when basis is 'feature', else a descriptive name. */
  title: string;
  basis: Basis;
  note?: string;
  lanes: Lane[];
  /** Default region for the scenario's passes. Default '02'. */
  region?: string;
  cases: CaseSpec[];
  cams?: CamsState;
  passes: Pass[];
  /** Per-lane expectation overrides for lanes whose source cannot express the same facts. */
  dxtrExpect?: Partial<Expect>;
};

// ---------------------------------------------------------------------------
// Helpers to keep the catalog readable
// ---------------------------------------------------------------------------

const D1 = '2026-07-01';
const D2 = '2026-07-02';

const caseSeqByDivision = new Map<string, number>();
/** Fresh {division}-26-nnnnn case id; deterministic by declaration order. */
function nextCase(division: string = DIVISION): string {
  const n = (caseSeqByDivision.get(division) ?? 0) + 1;
  caseSeqByDivision.set(division, n);
  return `${division}-26-${String(n).padStart(5, '0')}`;
}

/** A professional in the group of the given division (default Manhattan / NY). */
function prof(code: number, p: Person, division: string = DIVISION): ProfessionalSpec {
  return { group: DIVISIONS[division].group, code, person: p };
}
const nyProf = (code: number, p: Person): ProfessionalSpec => prof(code, p);

function tr(id: string, p: Person, covers = true): CamsTrustee {
  return { id, person: p, covers };
}
function trWith(
  id: string,
  p: Person,
  appointments: CamsAppointment[],
  companyName?: string,
): CamsTrustee {
  return { id, person: p, appointments, companyName };
}
const covering = (
  chapter: string,
  division: string = DIVISION,
  status: CamsAppointment['status'] = 'active',
): CamsAppointment => ({ court: DIVISIONS[division].court, division, chapter, status });

// ---------------------------------------------------------------------------
// Scenario catalog
// ---------------------------------------------------------------------------

export const SCENARIOS: Scenario[] = [];

function add(s: Scenario): void {
  SCENARIOS.push(s);
}

// ===== Known-trustee identification (steps 1 and 2 of the identification order) =====

{
  const c = nextCase();
  const t1 = person('Alder');
  add({
    key: 'known-by-professional-id',
    title: 'Known trustee with no active appointment on the case',
    basis: 'feature',
    note:
      'matchedBy is "professional-id" when the ACMS link resolves the trustee. ' +
      'The DXTR row carries the same group+code as the ACMS link (NY-00063) via dxtrProfCode, per the .feature ' +
      'scenario "A DXTR professional code does not link a trustee" -- DXTR never reads it for step 1, so it ' +
      'resolves the same trustee via the pipeline instead.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1, dxtrProfCode: '00063' }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: {
            [c]: [
              {
                trustee: 'T-1',
                assignedOn: D1,
                matchedBy: 'professional-id',
                matchedTrusteeAppointment: true,
              },
            ],
          },
          tasks: [{ last: 'Alder', count: 0 }],
        },
      },
    ],
    dxtrExpect: {
      appointments: {
        [c]: [
          {
            trustee: 'T-1',
            assignedOn: D1,
            matchedBy: 'PIPELINE',
            matchedTrusteeAppointment: true,
          },
        ],
      },
    },
  });
}

{
  const c = nextCase();
  // The CMMPR identity differs from the CAMS trustee on purpose: only the link can resolve it.
  const acmsPerson = person('Aldrin', { first: 'Alfred', address1: '9 Stale Rd' });
  const t1 = person('Alder');
  add({
    key: 'professional-id-beats-name-mismatch',
    title: 'A linked professional id resolves even when the ACMS name differs from the CAMS name',
    basis: 'provisional',
    note:
      'Step 1 (verified link) precedes the pipeline; the link is the identity signal, not the name. ' +
      'ACMS-only -- DXTR has no professional-id link to "beat" a name mismatch with; a ' +
      'DXTR row would just produce an ordinary no-match outcome, already covered elsewhere.',
    lanes: ['ACMS'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, acmsPerson), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'T-1', assignedOn: D1, matchedBy: 'professional-id' }] },
          tasks: [{ last: 'Aldrin', count: 0 }],
        },
      },
    ],
  });
}

{
  const cNy = nextCase();
  const cUt = nextCase(UTICA_DIVISION);
  const cPa = nextCase(OTHER_DIVISION);
  const linked = person('Alder');
  const add1 = person('Pelham', { first: 'Peter' });
  const add2 = person('Pierce', { first: 'Paula' });
  add({
    key: 'one-trustee-two-professional-ids',
    title: 'One CAMS trustee linked from several ACMS professional ids resolves from each',
    basis: 'bead',
    note:
      'One real person has several ACMS ids (e.g. NY-00063 and UT-05321). In a staging export ' +
      '1,227 CAMS trustees have more than one id (max 11). ACMS-only -- multiple ' +
      'ACMS professional ids per trustee is an ACMS-only concept; DXTR has none.',
    lanes: ['ACMS'],
    cases: [{ caseId: cNy }, { caseId: cUt }, { caseId: cPa }],
    cams: {
      trustees: [
        trWith('T-1', linked, [
          covering('7'),
          covering('7', UTICA_DIVISION),
          covering('7', OTHER_DIVISION),
        ]),
      ],
      links: [
        { acms: 'NY-00063', trustee: 'T-1' },
        { acms: 'UT-05321', trustee: 'T-1' },
        { acms: 'PA-00112', trustee: 'T-1' },
      ],
    },
    passes: [
      {
        rows: [
          { caseId: cNy, prof: prof(63, add1), apptDate: D1 },
          { caseId: cUt, prof: prof(5321, add2, UTICA_DIVISION), apptDate: D1 },
        ],
        changeDate: D2,
        expect: {
          sourceEvents: 2,
          appointments: {
            [cNy]: [{ trustee: 'T-1', assignedOn: D1, matchedBy: 'professional-id' }],
            [cUt]: [{ trustee: 'T-1', assignedOn: D1, matchedBy: 'professional-id' }],
          },
        },
      },
      {
        rows: [{ caseId: cPa, prof: prof(112, add1, OTHER_DIVISION), apptDate: D1 }],
        changeDate: D2,
        region: OTHER_REGION,
        expect: {
          sourceEvents: 1,
          appointments: {
            [cPa]: [{ trustee: 'T-1', assignedOn: D1, matchedBy: 'professional-id' }],
          },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const p = person('Birch');
  add({
    key: 'known-by-variation',
    title: 'Known trustee found by variation',
    basis: 'feature',
    note:
      'Variation is seeded from the fingerprint of the event the source actually returns, so the harness ' +
      'does not assume how a source formats its variant.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-2', person('Birchwood'))],
      variations: [{ last: 'Birch', trustee: 'T-2' }],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(70, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [{ trustee: 'T-2', assignedOn: D1, matchedBy: 'variation' }] },
          tasks: [{ last: 'Birch', count: 0 }],
        },
      },
    ],
  });
}

{
  const c = nextCase();
  // Two CAMS trustees are linked to the same ACMS professional (an ambiguous link). The ACMS name
  // matches neither, so the pipeline cannot rescue it either: no trustee appointment may be written.
  const acmsPerson = person('Cypress');
  add({
    key: 'ambiguous-link-not-used',
    title: 'An ambiguous professional-id link is not used',
    basis: 'feature',
    note:
      'An ambiguous link falls through to variation and the pipeline and never picks one, per the ' +
      '.feature. DISCREPANCY: another tracker requirement says 2+ links is an integrity error that ' +
      'goes straight to a "multiple linked trustees" identity task. Resolve which is intended; this ' +
      'scenario follows the .feature. ACMS-only -- an ambiguous ACMS professional-id link ' +
      'is an ACMS-only concept; DXTR has no links to be ambiguous.',
    lanes: ['ACMS'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-3a', person('Cedar')), tr('T-3b', person('Cedarwood'))],
      links: [
        { acms: 'NY-00064', trustee: 'T-3a' },
        { acms: 'NY-00064', trustee: 'T-3b' },
      ],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(64, acmsPerson), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [{ last: 'Cypress', count: 1, source: 'ACMS', reason: 'no match' }],
        },
      },
    ],
  });
}

{
  const cNy = nextCase();
  const cUt = nextCase(UTICA_DIVISION);
  const shared = person('Dogwood');
  const stranger = person('Dunmore');
  add({
    key: 'compound-professional-key',
    title: 'The same PROF_CODE in a different group is a different professional',
    basis: 'bead',
    note:
      'ACMS ids are (GROUP_DESIGNATOR, PROF_CODE), never PROF_CODE alone. ' +
      'NY-00063 is linked to T-1; UT-00063 (Utica, same region) is an unrelated professional and must not ' +
      'resolve to T-1. ACMS-only -- the compound ACMS link key is an ACMS-only concept; ' +
      'DXTR has no links at all.',
    lanes: ['ACMS'],
    cases: [{ caseId: cNy }, { caseId: cUt }],
    cams: { trustees: [tr('T-1', shared)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [
          { caseId: cNy, prof: nyProf(63, shared), apptDate: D1 },
          { caseId: cUt, prof: prof(63, stranger, UTICA_DIVISION), apptDate: D1 },
        ],
        changeDate: D2,
        expect: {
          sourceEvents: 2,
          appointments: {
            [cNy]: [{ trustee: 'T-1', assignedOn: D1, matchedBy: 'professional-id' }],
            [cUt]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }],
          },
          tasks: [{ last: 'Dunmore', count: 1, source: 'ACMS' }],
        },
      },
    ],
  });
}

{
  const cNy = nextCase();
  const cPa = nextCase(OTHER_DIVISION);
  const shared = person('Eucalyptus');
  const stranger = person('Everett', { state: 'PA', city: 'Harrisburg', zip: '17101' });
  add({
    key: 'compound-professional-key-across-regions',
    title: 'The same PROF_CODE in another region is a different professional',
    basis: 'bead',
    note:
      'Region-level variant of the compound-key rule: NY-00063 (region 02) is linked; PA-00063 (region 03) ' +
      'is not. ACMS-only -- same reason as compound-professional-key.',
    lanes: ['ACMS'],
    cases: [{ caseId: cNy }, { caseId: cPa }],
    cams: { trustees: [tr('T-1', shared)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: cNy, prof: nyProf(63, shared), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: {
            [cNy]: [{ trustee: 'T-1', assignedOn: D1, matchedBy: 'professional-id' }],
          },
        },
      },
      {
        rows: [{ caseId: cPa, prof: prof(63, stranger, OTHER_DIVISION), apptDate: D1 }],
        changeDate: D2,
        region: OTHER_REGION,
        expect: {
          appointments: { [cPa]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [
            { last: 'Everett', count: 1, source: 'ACMS', court: DIVISIONS[OTHER_DIVISION].court },
          ],
        },
      },
    ],
  });
}

// ===== Active-trustee rules =====

{
  const c = nextCase();
  const t1 = person('Elm');
  add({
    key: 'same-trustee-already-active',
    title: 'Same trustee already active writes nothing',
    basis: 'feature',
    note: 'the active-trustee rule is source-agnostic once a trustee is resolved; no matchedBy assertion, so DXTR (resolved via pipeline instead of a link) exercises the same rule.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-1', t1)],
      links: [{ acms: 'NY-00063', trustee: 'T-1' }],
      // The row already carries the case's court fields, so reconciling the case changes nothing.
      existing: [{ caseId: c, trustee: 'T-1', assignedOn: D1, court: {} }],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [{ trustee: 'T-1', assignedOn: D1 }] },
          untouched: [c],
          tasksTotal: 0,
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Fir');
  const t2 = person('Fennel');
  add({
    key: 'newer-different-trustee-closes-active',
    title: 'A newer appointment for a different trustee closes the active one',
    basis: 'feature',
    note: 'source-agnostic once resolved; no matchedBy assertion.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-1', t1), tr('T-2', t2)],
      links: [
        { acms: 'NY-00063', trustee: 'T-1' },
        { acms: 'NY-00071', trustee: 'T-2' },
      ],
      existing: [{ caseId: c, trustee: 'T-1', assignedOn: D1 }],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(71, t2), apptDate: '2026-08-10' }],
        changeDate: '2026-08-11',
        expect: {
          appointments: {
            [c]: [
              { trustee: 'T-1', assignedOn: D1, unassignedOn: '2026-08-09' },
              { trustee: 'T-2', assignedOn: '2026-08-10' },
            ],
          },
          // Proves the case-appointment history read works end-to-end against a real
          // ACMS-sync-written, closed appointment (T-1) -- T-2 is still open, so it's `current`,
          // not `history`.
          historyRead: { caseId: c, expectedLength: 1, expectedFirstTrusteeName: 'Fixture Q Fir' },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Ginkgo');
  const t2 = person('Gorse');
  add({
    key: 'same-day-replacement',
    title: 'A same-day replacement never closes before the active appointment starts',
    basis: 'feature',
    note: 'deriveUnassignedOn clamps to the existing assignedOn. source-agnostic once resolved.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-1', t1), tr('T-2', t2)],
      links: [
        { acms: 'NY-00063', trustee: 'T-1' },
        { acms: 'NY-00071', trustee: 'T-2' },
      ],
      existing: [{ caseId: c, trustee: 'T-1', assignedOn: '2026-08-10' }],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(71, t2), apptDate: '2026-08-10' }],
        changeDate: '2026-08-11',
        expect: {
          appointments: {
            [c]: [
              { trustee: 'T-1', assignedOn: '2026-08-10', unassignedOn: '2026-08-10' },
              { trustee: 'T-2', assignedOn: '2026-08-10' },
            ],
          },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t2 = person('Hazel');
  const t3 = person('Holly');
  add({
    key: 'older-appointment-written-closed',
    title: 'An older appointment is written already closed',
    basis: 'feature',
    note:
      'An out-of-order older row must not displace the active appointment. ' +
      'Source-agnostic once resolved.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-2', t2), tr('T-3', t3)],
      links: [
        { acms: 'NY-00071', trustee: 'T-2' },
        { acms: 'NY-00072', trustee: 'T-3' },
      ],
      existing: [{ caseId: c, trustee: 'T-2', assignedOn: '2026-08-10' }],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(72, t3), apptDate: '2026-07-15' }],
        changeDate: '2026-08-11',
        expect: {
          appointments: {
            [c]: [
              // Closed the day before the next appointment starts (CAMS-1007 active-trustee rule).
              { trustee: 'T-3', assignedOn: '2026-07-15', unassignedOn: '2026-08-09' },
              { trustee: 'T-2', assignedOn: '2026-08-10' },
            ],
          },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t2 = person('Linden');
  const t3 = person('Locust');
  add({
    key: 'open-prior-appointment-corrected',
    title: 'A prior appointment left open is closed the day before the next one starts',
    basis: 'bead',
    note:
      'CAMS-1007 active-trustee rule, applied to the whole case after every write: an appointment with ' +
      'an unassignedOn is inactive; of the rest, the youngest by assignedOn is active and each older one ' +
      'is closed the day before the next appointment starts. A recorded unassignedOn is never changed. ' +
      'The case starts with two open appointments, as data written before the rule could be. ' +
      'Source-agnostic once resolved.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-2', t2), tr('T-3', t3)],
      links: [
        { acms: 'NY-00073', trustee: 'T-2' },
        { acms: 'NY-00074', trustee: 'T-3' },
      ],
      existing: [
        { caseId: c, trustee: 'T-2', assignedOn: '2026-03-01', unassignedOn: '2026-04-15' },
        { caseId: c, trustee: 'T-2', assignedOn: '2026-05-01' },
        { caseId: c, trustee: 'T-3', assignedOn: '2026-06-01' },
      ],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(74, t3), apptDate: '2026-06-01' }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: {
            [c]: [
              { trustee: 'T-2', assignedOn: '2026-03-01', unassignedOn: '2026-04-15' },
              { trustee: 'T-2', assignedOn: '2026-05-01', unassignedOn: '2026-05-31' },
              { trustee: 'T-3', assignedOn: '2026-06-01' },
            ],
          },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t2 = person('Larkspur');
  const t3 = person('Mallow');
  add({
    key: 'stranded-old-trustee-row-repaired-on-reassignment',
    title:
      'A prior close that failed on the trustee partition is repaired when the case is reassigned',
    basis: 'code',
    note:
      "updateCaseAppointment closes the old trustee's row in the case partition, then the trustee " +
      'partition. If the second write failed, a retry finds no active appointment (it reads the case ' +
      "partition) and findStrandedActiveInTrusteePartition must locate the old trustee's still-open " +
      'trustee-partition row so it is closed too. The lookup was a caseId-only fan-out that timed ' +
      'out on Cosmos; it is now a point lookup by trusteeId (shard key). Local Mongo proves the ' +
      'result is correct, not that the Cosmos timeout is gone.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-2', t2), tr('T-3', t3)],
      links: [
        { acms: 'NY-00071', trustee: 'T-2' },
        { acms: 'NY-00072', trustee: 'T-3' },
      ],
      existing: [
        {
          caseId: c,
          trustee: 'T-2',
          assignedOn: '2026-05-01',
          unassignedOn: '2026-06-30',
          strandedInTrusteePartition: true,
        },
      ],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(72, t3), apptDate: '2026-07-15' }],
        changeDate: '2026-08-11',
        expect: {
          // The harness also asserts both partitions agree, which fails unless the stranded
          // trustee-partition row was closed.
          appointments: {
            [c]: [
              { trustee: 'T-2', assignedOn: '2026-05-01', unassignedOn: '2026-06-30' },
              { trustee: 'T-3', assignedOn: '2026-07-15' },
            ],
          },
          dlq: 0,
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Iris');
  add({
    key: 'disp-date-closes-matching',
    title: 'DISP_DATE closes the matching appointment',
    basis: 'feature',
    note:
      'Closes the appointment with no replacement. ' +
      'ACMS-only -- DISP_DATE is not representable in DXTR (Row.dispDate comment).',
    lanes: ['ACMS'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: { appointments: { [c]: [{ trustee: 'T-1', assignedOn: D1 }] } },
      },
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1, dispDate: '2026-09-01' }],
        changeDate: '2026-09-02',
        expect: {
          appointments: { [c]: [{ trustee: 'T-1', assignedOn: D1, unassignedOn: '2026-09-01' }] },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Juniper');
  add({
    key: 'reappointed-after-disposition',
    title: 'The same trustee reappointed after a disposition gets a second appointment',
    basis: 'provisional',
    note:
      'Two CMMAP rows (RECORD_SEQ_NBR 1 closed, 2 open) for one professional on one case. The 2026-09-14 ' +
      'export has one such case in 10,000. ACMS-only -- uses DISP_DATE, not representable in DXTR.',
    lanes: ['ACMS'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [
          { caseId: c, prof: nyProf(63, t1), apptDate: D1, dispDate: '2026-08-01' },
          { caseId: c, prof: nyProf(63, t1), apptDate: '2026-09-01' },
        ],
        changeDate: '2026-09-02',
        expect: {
          sourceEvents: 2,
          appointments: {
            [c]: [
              { trustee: 'T-1', assignedOn: D1, unassignedOn: '2026-08-01' },
              { trustee: 'T-1', assignedOn: '2026-09-01' },
            ],
          },
        },
      },
    ],
  });
}

// ===== Jurisdiction check (checks.matchedTrusteeAppointment). The sync writes the appointment either
// way. On the DXTR lane a `false` result turns into a "Trustee Appointment" task; on the ACMS lane
// the appointment is accepted as-is (checks.acceptTrusteeAppointmentFromAcms) and no task opens.
// These fixtures span the courts, divisions, chapters and statuses that task needs. =====

function jurisdictionScenario(args: {
  key: string;
  title: string;
  note: string;
  basis?: Basis;
  caseDivision?: string;
  chapter: string;
  appointments: CamsAppointment[];
  expectCovered: boolean;
  code: number;
  last: string;
}): void {
  const c = nextCase(args.caseDivision ?? DIVISION);
  const p = person(args.last, { state: DIVISIONS[args.caseDivision ?? DIVISION].state });
  const acms = `${DIVISIONS[args.caseDivision ?? DIVISION].group}-${String(args.code).padStart(5, '0')}`;
  add({
    key: args.key,
    title: args.title,
    basis: args.basis ?? 'bead',
    note:
      `${args.note} jurisdiction coverage is checked after a trustee is already ` +
      'resolved, source-agnostic, and no matchedBy is asserted, so DXTR exercises the same rule. ' +
      'Only the task differs by lane: ACMS is accepted as-is (no appointment task), DXTR is verified.',
    lanes: ['ACMS', 'DXTR'],
    region: regionOfDivision(args.caseDivision ?? DIVISION),
    cases: [{ caseId: c, chapter: args.chapter }],
    cams: { trustees: [trWith('T-J', p, args.appointments)], links: [{ acms, trustee: 'T-J' }] },
    passes: [
      {
        rows: [
          { caseId: c, prof: prof(args.code, p, args.caseDivision ?? DIVISION), apptDate: D1 },
        ],
        changeDate: D2,
        // ACMS appointments are accepted as-is: coverage is still recorded honestly, but the
        // appointment is flagged and never opens a trustee appointment task.
        expect: {
          appointments: {
            [c]: [
              {
                trustee: 'T-J',
                assignedOn: D1,
                matchedTrusteeAppointment: args.expectCovered,
                acceptTrusteeAppointmentFromAcms: true,
                chapter: args.chapter,
              },
            ],
          },
          tasks: [{ last: args.last, count: 0 }],
          appointmentTasks: 0,
        },
      },
    ],
    // DXTR appointments are verified: an uncovered one opens a trustee appointment task.
    dxtrExpect: {
      appointments: {
        [c]: [
          {
            trustee: 'T-J',
            assignedOn: D1,
            matchedTrusteeAppointment: args.expectCovered,
            acceptTrusteeAppointmentFromAcms: false,
            chapter: args.chapter,
          },
        ],
      },
      appointmentTasks: args.expectCovered ? 0 : 1,
    },
  });
}

jurisdictionScenario({
  key: 'jurisdiction-no-appointment',
  title: 'Jurisdiction check fails but the appointment is still written',
  basis: 'feature',
  note: 'Also covers "matchedTrusteeAppointment defaults to false": the field is present and false. No task.',
  chapter: '7',
  appointments: [],
  expectCovered: false,
  code: 73,
  last: 'Kestrel',
});
jurisdictionScenario({
  key: 'jurisdiction-inactive-appointment',
  title: 'A matching but inactive trustee appointment does not cover the case',
  note: 'Task reason "appointment inactive": a matching appointment exists but is not active.',
  chapter: '7',
  appointments: [covering('7', DIVISION, 'voluntarily-suspended')],
  expectCovered: false,
  code: 74,
  last: 'Lark',
});
jurisdictionScenario({
  key: 'jurisdiction-resigned-appointment',
  title: 'A resigned trustee appointment does not cover the case',
  note: 'Real appointment statuses include voluntarily-suspended and resigned (2026-08-25 verification export).',
  chapter: '7',
  appointments: [covering('7', DIVISION, 'resigned')],
  expectCovered: false,
  code: 75,
  last: 'Linden',
});
jurisdictionScenario({
  key: 'jurisdiction-wrong-chapter',
  title: 'A chapter 7 appointment does not cover a chapter 13 case',
  note: 'An appointment task covers one (trustee, court, division, chapter).',
  chapter: '13',
  appointments: [covering('7')],
  expectCovered: false,
  code: 76,
  last: 'Magnolia',
});
jurisdictionScenario({
  key: 'jurisdiction-covering-chapter-13',
  title: 'An active chapter 13 appointment covers a chapter 13 case',
  note: '33% of real unmatched appointments are chapter 13.',
  chapter: '13',
  appointments: [covering('13')],
  expectCovered: true,
  code: 77,
  last: 'Mulberry',
});
jurisdictionScenario({
  key: 'jurisdiction-covering-chapter-11',
  title: 'An active chapter 11 appointment covers a chapter 11 case',
  note: '1% of real unmatched appointments are chapter 11.',
  chapter: '11',
  appointments: [covering('11')],
  expectCovered: true,
  code: 78,
  last: 'Nettle',
});
jurisdictionScenario({
  key: 'jurisdiction-covering-chapter-12',
  title: 'An active chapter 12 appointment covers a chapter 12 case',
  note: 'Chapter 12 is rare (4 in 10,000) but present.',
  chapter: '12',
  appointments: [covering('12')],
  expectCovered: true,
  code: 79,
  last: 'Olive',
});
jurisdictionScenario({
  key: 'jurisdiction-other-division',
  title: 'An appointment in Manhattan does not cover a Utica case in the same region',
  note: 'Region 02 has two divisions; coverage is per court and division, not per region.',
  caseDivision: UTICA_DIVISION,
  chapter: '7',
  appointments: [covering('7', DIVISION)],
  expectCovered: false,
  code: 80,
  last: 'Persimmon',
});
jurisdictionScenario({
  key: 'jurisdiction-other-court',
  title: 'An appointment in another court and region does not cover the case',
  note: 'The trustee is appointed only in region 03; the case is in region 02.',
  chapter: '7',
  appointments: [covering('7', OTHER_DIVISION)],
  expectCovered: false,
  code: 81,
  last: 'Quillwort',
});
jurisdictionScenario({
  key: 'jurisdiction-one-of-several-covers',
  title: 'One active covering appointment among several is enough',
  note: 'A trustee with a suspended chapter 7 appointment and an active one in the same court and division.',
  chapter: '7',
  appointments: [covering('7', DIVISION, 'voluntarily-suspended'), covering('13'), covering('7')],
  expectCovered: true,
  code: 82,
  last: 'Rosemary',
  basis: 'provisional',
});

// ===== Unknown trustees: pipeline, placeholder, identity tasks =====

{
  const c = nextCase();
  const p = person('Larch');
  add({
    key: 'pipeline-links-unknown',
    title: 'The trustee-match pipeline links an unknown trustee',
    basis: 'feature',
    note: 'No link, no variation. The CAMS trustee is the same person, so the pipeline resolves it.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-4', p)] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(81, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'T-4', assignedOn: D1, matchedBy: 'PIPELINE' }] },
          tasks: [{ last: 'Larch', count: 0 }],
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const camsPerson = person('Maple');
  // Same name and address; the ACMS phone and email are stale. Stale ACMS contact data is the norm.
  const acmsPerson = person('Maple', { phone: '5185559999', email: 'old.maple@example.org' });
  add({
    key: 'acms-stale-phone-still-links',
    title: 'A stale ACMS phone or email does not veto a pipeline link',
    basis: 'bead',
    note:
      'An ACMS phone no-match is the absence of a strong signal, not a disqualifier: 431 of 539 state-only ' +
      'links had a phone/email no-match and were the same person. In a staging export 705 of 5,751 links have a ' +
      'phone mismatch. matchedBy is the PIPELINE sentinel already, so DXTR (no link to begin with) ' +
      'exercises the same tolerant-contact-data rule.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-4', camsPerson)] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(81, acmsPerson), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'T-4', assignedOn: D1, matchedBy: 'PIPELINE' }] },
          tasks: [{ last: 'Maple', count: 0 }],
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const p = person('Nutmeg');
  add({
    key: 'unknown-open-placeholder-and-task',
    title: 'Unknown trustee with an open appointment gets a placeholder and an identity task',
    basis: 'feature',
    note: 'The task is source ACMS with the case attached; the ACMS professional id is carried on it.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(82, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [
            {
              last: 'Nutmeg',
              count: 1,
              source: 'ACMS',
              reason: 'no match',
              acmsProfessionalId: 'NY-00082',
              court: COURT_ID,
            },
          ],
        },
      },
    ],
    dxtrExpect: {
      tasks: [{ last: 'Nutmeg', count: 1, source: 'DXTR', reason: 'no match', court: COURT_ID }],
    },
  });
}

{
  const c = nextCase();
  const p = person('Oak');
  add({
    key: 'unknown-closed-removes-placeholder',
    title: 'Unknown trustee with a closed appointment closes the open placeholder',
    basis: 'feature',
    note:
      'The disposition closes the placeholder as given; it is not deleted, and the identity ' +
      'task itself stays. ACMS-only. The closing input is ACMS DISP_DATE, which DXTR ' +
      'cannot represent (same reason as disp-date-closes-matching); on DXTR pass 2 would be a no-op ' +
      're-read, so the scenario could only pass there by asserting the opposite of its title. Placeholder ' +
      'replay on DXTR is covered by replay-placeholders-and-tasks.',
    lanes: ['ACMS'],
    cases: [{ caseId: c }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(82, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [{ last: 'Oak', count: 1, source: 'ACMS' }],
        },
      },
      {
        rows: [{ caseId: c, prof: nyProf(82, p), apptDate: D1, dispDate: '2026-09-01' }],
        changeDate: '2026-09-02',
        expect: {
          sourceEvents: 1,
          appointments: {
            [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1, unassignedOn: '2026-09-01' }],
          },
          tasks: [{ last: 'Oak', count: 1, source: 'ACMS' }],
          tasksTotal: 1,
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const p = person('Pine');
  add({
    key: 'pending-task-reused',
    title: 'A pending identity task for the same contact details is reused',
    basis: 'feature',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [], pendingTasks: [{ last: 'Pine' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(83, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          // The seeded task is the only one: no second task is created.
          tasks: [{ last: 'Pine', count: 1 }],
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const p = person('Quince');
  add({
    key: 'replay-placeholders-and-tasks',
    title: 'Replaying a date does not duplicate placeholders or tasks',
    basis: 'feature',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(84, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [{ last: 'Quince', count: 1 }],
        },
      },
      {
        rows: [{ caseId: c, prof: nyProf(84, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [{ last: 'Quince', count: 1 }],
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const p = person('Rowan');
  add({
    key: 'ambiguous-pipeline-task',
    title: 'Two indistinguishable CAMS trustees produce an ambiguous identity task',
    basis: 'code',
    note:
      'Pipeline outcome "ambiguous": 2+ candidates pass the name check and nothing separates them. Same ' +
      'shape as trustee-match-scenarios scenario 8. Real data: 57 last+first collisions among 5,320 CAMS trustees.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [
        tr(
          'T-6a',
          person('Rowan', {
            address1: '1 Tie Ave',
            city: 'Faraway',
            state: 'FA',
            zip: '99999',
            phone: '5185550001',
            email: 'a@example.org',
          }),
        ),
        tr(
          'T-6b',
          person('Rowan', {
            address1: '2 Tie Ave',
            city: 'Faraway',
            state: 'FA',
            zip: '99999',
            phone: '5185550002',
            email: 'b@example.org',
          }),
        ),
      ],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(85, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [{ last: 'Rowan', count: 1, reason: 'ambiguous' }],
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const same = {
    address1: '5 Twin Row',
    city: 'Albany',
    state: 'NY',
    zip: '12207',
    phone: '5185550777',
    email: 'dup@example.org',
  };
  add({
    key: 'duplicate-cams-trustee-records',
    title:
      'Two CAMS records for the same person (identical contact details) are ambiguous, not a tie-break',
    basis: 'provisional',
    note:
      'Suspected-duplicate CAMS trustees (8 of 20 real ambiguous professional-id records are flagged ' +
      'suspectDuplicateCamsTrustee). Both candidates match on everything, so no auto-link: an ambiguous task.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-7a', person('Sorrel', same)), tr('T-7b', person('Sorrel', same))] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(86, person('Sorrel', same)), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [{ last: 'Sorrel', count: 1, reason: 'ambiguous' }],
        },
      },
    ],
  });
}

// ===== Realistic ACMS name and contact shapes (staging profile, 6,770 records) =====

type NameVariant = {
  key: string;
  note: string;
  acms: Partial<Person>;
  cams: Partial<Person>;
  /** True when the shape is an ACMS rendering quirk with no DXTR equivalent at all (stays ACMS-only). */
  acmsOnly?: boolean;
};

const NAME_VARIANTS: NameVariant[] = [
  {
    key: 'hyphenated-last',
    note: '48 of 6,770 real last names are hyphenated.',
    acms: { last: 'Thorn-Whitlock' },
    cams: { last: 'Thorn-Whitlock' },
  },
  {
    key: 'apostrophe-last',
    note: "52 real last names contain an apostrophe (e.g. O'BRIEN).",
    acms: { last: "O'Tamarisk" },
    cams: { last: "O'Tamarisk" },
  },
  {
    key: 'multiword-last',
    note: '753 real last names contain a space (van der..., de la...).',
    acms: { last: 'Van Der Ulmus' },
    cams: { last: 'Van Der Ulmus' },
  },
  {
    key: 'generation-suffix',
    note: '304 real last names carry ", JR."/" JR." style suffixes inside CMMPR.',
    acms: { last: 'Vervain', generation: 'Jr.' },
    cams: { last: 'Vervain', generation: 'Jr.' },
  },
  {
    key: 'parenthetical-decoration',
    note:
      '104 real last names carry a trailing "(XX)" decoration. ACMS-only: acmsLastSuffix is purely an ACMS ' +
      "CMMPR last-name rendering quirk (harness.ts acmsLastName); DXTR's AO_PY has no equivalent decoration " +
      'to append, so there is nothing DXTR-specific to test here.',
    acms: { last: 'Walnut', acmsLastSuffix: ' (NY)' },
    cams: { last: 'Walnut' },
    acmsOnly: true,
  },
  {
    key: 'multiword-first',
    note: '511 real first names are multi-word (e.g. MARY ANN).',
    acms: { last: 'Xylosma', first: 'Mary Ann' },
    cams: { last: 'Xylosma', first: 'Mary Ann' },
  },
  {
    key: 'initial-first',
    note: '33 real first names are a bare initial.',
    acms: { last: 'Yewtree', first: 'J.' },
    cams: { last: 'Yewtree', first: 'J.' },
  },
  {
    key: 'no-middle-name',
    note: '40% of real records have no middle initial.',
    acms: { last: 'Zelkova', middle: undefined },
    cams: { last: 'Zelkova', middle: undefined },
  },
  {
    key: 'address-line-2',
    note: '45% of real records have an address line 2.',
    acms: { last: 'Acacia', address2: 'Suite 400' },
    cams: { last: 'Acacia' },
  },
];

for (const v of NAME_VARIANTS) {
  const c = nextCase();
  const acmsPerson = person(v.acms.last as string, v.acms);
  const camsPerson = person(v.cams.last as string, v.cams);
  add({
    key: v.acmsOnly ? `acms-name-shape-${v.key}` : `name-shape-${v.key}`,
    title: `${v.key.replace(/-/g, ' ')} matches the CAMS trustee through the pipeline`,
    basis: 'provisional',
    note: `${v.note} ACMS is upper-cased by the renderer; CAMS keeps natural case.`,
    lanes: v.acmsOnly ? ['ACMS'] : ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-N', camsPerson)] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(90, acmsPerson), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'T-N', assignedOn: D1, matchedBy: 'PIPELINE' }] },
          tasks: [{ last: acmsPerson.last, count: 0 }],
          tasksTotal: 0,
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const sparse = person('Ailanthus', {
    noAddress: true,
    noCityStateZip: true,
    phone: '',
    email: undefined,
  });
  add({
    key: 'sparse-contact-unique-name-links',
    title: 'A record with no address, city/state/zip or phone still links on a unique name',
    basis: 'provisional',
    note:
      '4% of real ACMS records have no address, 3.5% no city/state/zip, 14% phone 0; 126 real links resolved ' +
      'by name only. matchedBy is the PIPELINE sentinel already, so DXTR exercises the same rule.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-N', person('Ailanthus'))] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(91, sparse), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'T-N', assignedOn: D1, matchedBy: 'PIPELINE' }] },
          tasks: [{ last: 'Ailanthus', count: 0 }],
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const sparse = person('Baobab', {
    noAddress: true,
    noCityStateZip: true,
    phone: '',
    email: undefined,
  });
  add({
    key: 'sparse-contact-unknown-task',
    title: 'A record with no contact details and no CAMS trustee becomes an identity task',
    basis: 'provisional',
    note: '637 of 881 real ACMS no-match professional ids had no candidate at all.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(92, sparse), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [{ last: 'Baobab', count: 1, source: 'ACMS', reason: 'no match' }],
        },
      },
    ],
    dxtrExpect: {
      tasks: [{ last: 'Baobab', count: 1, source: 'DXTR', reason: 'no match' }],
    },
  });
}

// ===== Administrative / placeholder names (118 skipped professionals in the staging export) =====

const PLACEHOLDER_NAMES: {
  key: string;
  first: string;
  last: string;
  basis: Basis;
  note: string;
}[] = [
  {
    key: 'us-trustee-numbered',
    first: 'US',
    last: 'Trustee 11',
    basis: 'code',
    note:
      'Skipped by the matching pipeline (UST_STAFF_PATTERN / NON_PERSON_ONLY_WORDS in ' +
      'source-name-normalization.helpers.ts), not by isUnattributableBogusName.',
  },
  {
    key: 'do-not-use',
    first: 'Do Not',
    last: 'Use Duplicate',
    basis: 'provisional',
    note: '44 of 118 real skipped names contain "DO NOT". Which gate skips this shape on the DXTR path has not been traced.',
  },
  {
    key: 'no-trustee-assigned',
    first: 'No',
    last: 'Trustee Assigned',
    basis: 'code',
    note:
      '20 of 118 real skipped names contain "NO TRUSTEE". Skipped by the pipeline (NON_PERSON_ONLY_WORDS), ' +
      'not by isUnattributableBogusName.',
  },
  {
    key: 'united-states-trustee-bare',
    first: 'United States',
    last: 'Trustee',
    basis: 'code',
    note:
      'Real exports have "...UNITED STATES TRUSTEE" names among their 118 skipped professionals. Reviewer-verified: ' +
      'without a state suffix the pipeline skips this.',
  },
  {
    key: 'united-states-trustee',
    first: 'United States',
    last: 'Trustee (NY)',
    basis: 'decision',
    note:
      'MAINTAINER DECISION: this is a US Trustee, so the matching pipeline must filter it. ' +
      'UST_STAFF_PATTERN (source-name-normalization.helpers.ts) matches the spelled-out "United States Trustee" ' +
      'as well as "U.S. Trustee" and "(UST)", so the pipeline skips it as U.S. Trustee staff.',
  },
];

for (const n of PLACEHOLDER_NAMES) {
  const c = nextCase();
  const bogus: Person = { ...person(n.last), first: n.first, middle: undefined, email: undefined };
  add({
    key: `administrative-placeholder-${n.key}`,
    title: `An administrative placeholder name ("${n.first} ${n.last}") is not treated as a trustee`,
    basis: n.basis,
    note: `${n.note} Whether the ACMS source applies the same gate is what the ACMS lane of this scenario will tell us.`,
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(87, bogus), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [] },
          tasks: [{ last: n.last, count: 0 }],
          tasksTotal: 0,
        },
      },
    ],
  });
}

// ===== Skips, DLQ, parking behaviors =====

{
  const c = nextCase();
  const t1 = person('Sumac');
  add({
    key: 'moved-case-skipped',
    title: 'An appointment on a moved case is skipped',
    basis: 'feature',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c, cams: { movedTo: `${DIVISION}-26-90010` } }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [] },
          tasks: [{ last: 'Sumac', count: 0 }],
          tasksTotal: 0,
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Tamarack');
  add({
    key: 'case-not-yet-synced-parked',
    title: 'An appointment for a case not yet in CAMS is parked',
    basis: 'feature',
    note:
      'DXTR sets dateFiled from AO_CS.CS_DATE_FILED, so parking works on both ' +
      'lanes. The DXTR event carries no acmsProfessionalId (step 1 never fires), so it resolves via ' +
      'the pipeline instead of the professional-id link. Case sync attaches it when the case loads.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c, cams: 'absent' }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [] },
          parked: { [c]: [{ trustee: 'T-1', assignedOn: D1, matchedBy: 'professional-id' }] },
          parkedCount: 1,
        },
      },
    ],
    dxtrExpect: {
      parked: { [c]: [{ trustee: 'T-1', assignedOn: D1, matchedBy: 'PIPELINE' }] },
    },
  });
}

{
  const c = nextCase();
  const p = person('Tupelo');
  add({
    key: 'unknown-trustee-case-not-yet-synced-parked-placeholder',
    title: 'An unknown trustee on a case not yet in CAMS is parked as a placeholder',
    basis: 'feature',
    note:
      'The identity task lists the case even though the case is not in CAMS yet. ' +
      'DXTR sets dateFiled, so this also parks on the DXTR lane.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c, cams: 'absent' }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(93, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [] },
          parked: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          parkedCount: 1,
          tasks: [{ last: 'Tupelo', count: 1, source: 'ACMS', reason: 'no match' }],
        },
      },
    ],
    dxtrExpect: {
      tasks: [{ last: 'Tupelo', count: 1, source: 'DXTR', reason: 'no match' }],
    },
  });
}

{
  const cBad = nextCase();
  const cGood = nextCase();
  const t1 = person('Umber');
  const t2 = person('Urn');
  add({
    key: 'invalid-chapter-goes-to-dlq-alone',
    title: 'A record that fails on every attempt goes to the dead-letter queue alone',
    basis: 'feature',
    note:
      'CURR_CASE_CHAPT "AC" is not a chapter CAMS recognizes (acms-case-appointment.helpers.ts). ' +
      'The source reports the row as a conversion failure instead of an event, and the driver ' +
      'sends it to the DLQ alone. The other record on the page is still processed. ' +
      'ACMS-only -- acmsChapterRaw (CURR_CASE_CHAPT) is an ACMS-only field.',
    lanes: ['ACMS'],
    cases: [{ caseId: cBad, acmsChapterRaw: 'AC' }, { caseId: cGood }],
    cams: {
      trustees: [tr('T-1', t1), tr('T-2', t2)],
      links: [
        { acms: 'NY-00063', trustee: 'T-1' },
        { acms: 'NY-00071', trustee: 'T-2' },
      ],
    },
    passes: [
      {
        rows: [
          { caseId: cBad, prof: nyProf(63, t1), apptDate: D1 },
          { caseId: cGood, prof: nyProf(71, t2), apptDate: D1 },
        ],
        changeDate: D2,
        expect: {
          sourceRows: 2,
          sourceEvents: 1,
          dlq: 1,
          appointments: { [cBad]: [], [cGood]: [{ trustee: 'T-2', assignedOn: D1 }] },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Vetch');
  add({
    key: 'zero-appointment-date',
    title: 'A CMMAP row with no appointment date is not silently written',
    basis: 'provisional',
    note:
      'APPT_DATE 0 maps to a null apptDate (rawToAppointmentRecord) and assertAppointedDate rejects a ' +
      'missing appointedDate. Expectation: DLQ, nothing written. Confirm against the as-built source. ' +
      'ACMS-only -- DXTR always has an appointedDate: toTrusteeAppointmentEvent falls back ' +
      'to TX_DATE (a NOT NULL column) whenever the REC-embedded aptDate is blank or unparseable, so DXTR can ' +
      'never reproduce a missing-appointedDate DLQ the way an ACMS APPT_DATE of 0 does.',
    lanes: ['ACMS'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: '' }],
        changeDate: D2,
        expect: { sourceEvents: 1, dlq: 1, appointments: { [c]: [] } },
      },
    ],
  });
}

for (const chapter of ['9', '15']) {
  const c = nextCase();
  const p = person(chapter === '9' ? 'Willow' : 'Wisteria');
  add({
    key: `unappointable-chapter-${chapter}-skipped`,
    title: `Chapter ${chapter} cases never receive a trustee appointment`,
    basis: 'code',
    note: 'isUnappointableChapter: routing them to verification would create a permanently unapprovable task.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c, chapter }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(86, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [] },
          tasks: [{ last: p.last, count: 0 }],
          tasksTotal: 0,
        },
      },
    ],
  });
}

// ===== Case facts carried onto the appointment (CMMDB / CMMKE) =====

for (const raw of ['7A', '7N']) {
  const c = nextCase();
  const t1 = person(raw === '7A' ? 'Yarrow' : 'Yucca');
  add({
    key: `chapter-${raw.toLowerCase()}-normalized`,
    title: `ACMS chapter ${raw} is written as chapter 7`,
    basis: 'code',
    note:
      'normalizeAcmsCaseChapter (acms.gateway.helper). 7A and 7N both map to 7. ' +
      'ACMS-only -- acmsChapterRaw (CURR_CASE_CHAPT) is an ACMS-only field.',
    lanes: ['ACMS'],
    cases: [{ caseId: c, acmsChapterRaw: raw }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: { appointments: { [c]: [{ trustee: 'T-1', assignedOn: D1, chapter: '7' }] } },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Zinnia');
  add({
    key: 'closed-and-reopened-case-dates',
    title: 'Case closed and reopen dates are carried onto the appointment',
    basis: 'decision',
    note:
      'The ACMS row is the source. rawToTrusteeAppointmentSyncEvent ' +
      'takes closedDate from CLOSED_BY_COURT_DATE only and reopenedDate from the CMMKE OCO ' +
      'key event; the repository derives caseStatus from them. 78% of real appointments are on closed cases. ' +
      'ACMS-only -- toTrusteeAppointmentEvent (DXTR gateway) never sets closedDate or ' +
      'reopenedDate; DXTR has no equivalent fields.',
    lanes: ['ACMS'],
    cases: [{ caseId: c, closedByCourt: '2026-05-01', reopenedOn: '2026-06-10' }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: {
            [c]: [
              {
                trustee: 'T-1',
                assignedOn: D1,
                closedDate: '2026-05-01',
                reopenedDate: '2026-06-10',
              },
            ],
          },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Anemone');
  add({
    key: 'closed-by-ust-only',
    title: 'A case closed only by the UST stays open',
    basis: 'bead',
    note:
      'CAMS-1007: closedDate comes only from CLOSED_BY_COURT_DATE, never CLOSED_BY_UST_DATE, so a ' +
      'case the court has not closed is open. ACMS-only -- same reason as closed-and-reopened-case-dates.',
    lanes: ['ACMS'],
    cases: [{ caseId: c, closedByUst: '2026-06-15' }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: {
            [c]: [{ trustee: 'T-1', assignedOn: D1, closedDate: null, caseStatus: 'OPEN' }],
          },
        },
      },
    ],
  });
}

{
  const cBefore = nextCase();
  const cOnFloor = nextCase();
  const cUstOnly = nextCase();
  const cOpen = nextCase();
  const t1 = person('Hawthorn');
  add({
    key: 'court-closure-scope',
    title: 'Only cases the court has not closed, or closed on or after 2018-01-01, are read',
    basis: 'bead',
    note:
      'CAMS-1007: the ACMS read keeps a case when CLOSED_BY_COURT_DATE is 0 or on or after 20180101. A ' +
      'court closure the day before the floor is not read; one on the floor is, and is closed. A case the ' +
      'UST closed long ago but the court never closed is still read, and is open. ACMS-only -- ' +
      'CLOSED_BY_COURT_DATE and CLOSED_BY_UST_DATE are ACMS columns.',
    lanes: ['ACMS'],
    cases: [
      { caseId: cBefore, closedByCourt: '2017-12-31' },
      { caseId: cOnFloor, closedByCourt: '2018-01-01' },
      { caseId: cUstOnly, closedByUst: '2015-06-01' },
      { caseId: cOpen },
    ],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [cBefore, cOnFloor, cUstOnly, cOpen].map((caseId) => ({
          caseId,
          prof: nyProf(63, t1),
          apptDate: '2017-06-01',
        })),
        changeDate: D2,
        expect: {
          sourceEvents: 3,
          appointments: {
            [cBefore]: [],
            [cOnFloor]: [
              {
                trustee: 'T-1',
                assignedOn: '2017-06-01',
                closedDate: '2018-01-01',
                caseStatus: 'CLOSED',
              },
            ],
            [cUstOnly]: [
              { trustee: 'T-1', assignedOn: '2017-06-01', closedDate: null, caseStatus: 'OPEN' },
            ],
            [cOpen]: [{ trustee: 'T-1', assignedOn: '2017-06-01', caseStatus: 'OPEN' }],
          },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Hackberry');
  add({
    key: 'updating-upsert-court-fields',
    title: "A source row updates the court fields and status of the case's stored appointments",
    basis: 'bead',
    note:
      'CAMS-1007: the upsert updates the court fields and caseStatus of an existing appointment in both ' +
      'partitions. The stored row says chapter 11 and open; the source says chapter 7, closed by the court ' +
      'on 2026-06-01. ACMS-only -- DXTR sync events carry no closedDate (see dxtr-event-keeps-closed-date).',
    lanes: ['ACMS'],
    cases: [{ caseId: c, chapter: '7', closedByCourt: '2026-06-01' }],
    cams: {
      trustees: [tr('T-1', t1)],
      links: [{ acms: 'NY-00063', trustee: 'T-1' }],
      existing: [{ caseId: c, trustee: 'T-1', assignedOn: D1, court: { chapter: '11' } }],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: {
            [c]: [
              {
                trustee: 'T-1',
                assignedOn: D1,
                chapter: '7',
                closedDate: '2026-06-01',
                caseStatus: 'CLOSED',
              },
            ],
          },
          tasksTotal: 0,
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Hemlock');
  add({
    key: 'acms-court-date-zero-clears-closed-date',
    title: 'An ACMS row with no court closure clears a stored closed date',
    basis: 'bead',
    note:
      'CAMS-1007: an ACMS CLOSED_BY_COURT_DATE of 0 clears closedDate, so the appointment is open. ' +
      'ACMS-only -- the opposite rule holds for DXTR (dxtr-event-keeps-closed-date).',
    lanes: ['ACMS'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-1', t1)],
      links: [{ acms: 'NY-00063', trustee: 'T-1' }],
      existing: [
        { caseId: c, trustee: 'T-1', assignedOn: D1, court: { closedDate: '2026-05-01' } },
      ],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: {
            [c]: [{ trustee: 'T-1', assignedOn: D1, closedDate: null, caseStatus: 'OPEN' }],
          },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Hickory');
  add({
    key: 'dxtr-event-keeps-closed-date',
    title: 'A DXTR event keeps the stored closed date',
    basis: 'bead',
    note:
      'CAMS-1007: DXTR sync events carry no closedDate or reopenedDate, so the stored ones are kept and ' +
      'the appointment stays closed. DXTR-only.',
    lanes: ['DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-1', t1)],
      links: [{ acms: 'NY-00063', trustee: 'T-1' }],
      existing: [
        { caseId: c, trustee: 'T-1', assignedOn: D1, court: { closedDate: '2026-05-01' } },
      ],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: {
            [c]: [
              { trustee: 'T-1', assignedOn: D1, closedDate: '2026-05-01', caseStatus: 'CLOSED' },
            ],
          },
        },
      },
    ],
  });
}

{
  const c = nextCase();
  const t1 = person('Begonia');
  add({
    key: 'closed-before-appointed',
    title: 'An appointment dated after the case closed is still written',
    basis: 'provisional',
    note:
      'Data quality edge: 30 of 10,000 real appointments have a closedDate earlier than the appointed date. ' +
      'Expectation: written as-is with the closed date carried; confirm whether it should be flagged instead. ' +
      'ACMS-only -- same reason as closed-and-reopened-case-dates.',
    lanes: ['ACMS'],
    cases: [{ caseId: c, closedByCourt: '2026-05-01' }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(63, t1), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'T-1', assignedOn: D1, closedDate: '2026-05-01' }] },
        },
      },
    ],
  });
}

// ===== Source-level filtering (what the ACMS read returns at all) =====

{
  const cDel = nextCase();
  const cSent = nextCase();
  const cZero = nextCase();
  const cBoundary = nextCase();
  const cType = nextCase();
  const cProfDel = nextCase();
  const cCaseDel = nextCase();
  const cOld = nextCase();
  const cEdge = nextCase();
  const cOrphan = nextCase();
  const cOk = nextCase();
  const t1 = person('Aspen');
  const mk = (code: number, extra: Partial<ProfessionalSpec> = {}): ProfessionalSpec => ({
    group: GROUP,
    code,
    person: person(`Filter${code}`),
    ...extra,
  });
  add({
    key: 'source-filters',
    title: 'Deleted, sentinel, non-trustee, orphaned and long-closed rows are never read',
    basis: 'feature',
    note:
      'Grounds getCmmapAppointmentsRaw: DELETE_CODE "D" on CMMAP/CMMDB/CMMPR, PROF_CODE 0 and >= 98000 ' +
      '(97999 is the last real code and IS read), APPT_TYPE != TR, and cases the court closed before 2018-01-01 (see court-closure-scope). ' +
      '31 of 10,000 real migrated appointments carry sentinel codes 00000/99999. The sentinel rows deliberately ' +
      'keep a CMMPR row so the PROF_CODE filter is exercised independently of the INNER JOIN; the 96000 row has no ' +
      'CMMPR row at all, which only the join excludes. ACMS-only -- these are ACMS SQL-level ' +
      'read filters (getCmmapAppointmentsRaw); DXTR has its own, separately tested filter (REGION_TRUSTEE_APPOINTMENT_FILTER).',
    lanes: ['ACMS'],
    cases: [
      { caseId: cDel },
      { caseId: cSent },
      { caseId: cZero },
      { caseId: cBoundary },
      { caseId: cType },
      { caseId: cProfDel },
      { caseId: cCaseDel, cmmdbDeleted: true },
      { caseId: cOld, closedByCourt: '2015-06-01' },
      { caseId: cEdge },
      { caseId: cOrphan },
      { caseId: cOk },
    ],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows: [
          { caseId: cDel, prof: mk(11), apptDate: D1, deleted: true },
          { caseId: cSent, prof: mk(99999), apptDate: D1 },
          { caseId: cZero, prof: mk(0), apptDate: D1 },
          { caseId: cBoundary, prof: mk(98000), apptDate: D1 },
          { caseId: cType, prof: mk(13), apptDate: D1, apptType: 'AT' },
          { caseId: cProfDel, prof: mk(14, { cmmprDeleted: true }), apptDate: D1 },
          { caseId: cCaseDel, prof: mk(15), apptDate: D1 },
          { caseId: cOld, prof: mk(16), apptDate: D1 },
          { caseId: cEdge, prof: mk(97999), apptDate: D1 },
          { caseId: cOrphan, prof: mk(96000, { cmmprMissing: true }), apptDate: D1 },
          { caseId: cOk, prof: nyProf(63, t1), apptDate: D1 },
        ],
        changeDate: D2,
        expect: {
          sourceEvents: 2,
          appointments: {
            [cDel]: [],
            [cSent]: [],
            [cZero]: [],
            [cBoundary]: [],
            [cType]: [],
            [cProfDel]: [],
            [cCaseDel]: [],
            [cOld]: [],
            [cOrphan]: [],
            [cOk]: [{ trustee: 'T-1', assignedOn: D1 }],
          },
        },
      },
    ],
  });
}

{
  const cNew = nextCase();
  const cNewOtherDay = nextCase();
  const cUpdated = nextCase();
  const t1 = person('Hornbeam');
  const rows: Row[] = [
    { caseId: cNew, prof: nyProf(63, t1), apptDate: D1, changeDate: D2, neverUpdated: true },
    {
      caseId: cNewOtherDay,
      prof: nyProf(63, t1),
      apptDate: D1,
      changeDate: D1,
      neverUpdated: true,
    },
    { caseId: cUpdated, prof: nyProf(63, t1), apptDate: D1, createDate: D1, changeDate: D2 },
  ];
  add({
    key: 'never-updated-row-read-on-create-date',
    title: 'A row that was created and never updated is read on its create date',
    basis: 'bead',
    note:
      'cams-mtcmr. ACMS leaves CDB_UPDATE_DATE at 0 on a row it created and never updated; the creation ' +
      'date is CDB_CREATE_DATE. A read by CDB_UPDATE_DATE alone never returned such a row, so every new ' +
      "appointment was silently skipped (production: 124 of one trustee's 142 appointments since cutover). " +
      'A row that was updated is read on its update date only, never again on its create date. ' +
      'ACMS-only: CDB_CREATE_DATE/CDB_UPDATE_DATE are ACMS columns; DXTR reads its non-null TX_DATE.',
    lanes: ['ACMS'],
    cases: [{ caseId: cNew }, { caseId: cNewOtherDay }, { caseId: cUpdated }],
    cams: { trustees: [tr('T-1', t1)], links: [{ acms: 'NY-00063', trustee: 'T-1' }] },
    passes: [
      {
        rows,
        changeDate: D2,
        expect: {
          sourceEvents: 2,
          appointments: {
            [cNew]: [{ trustee: 'T-1', assignedOn: D1 }],
            [cUpdated]: [{ trustee: 'T-1', assignedOn: D1 }],
            [cNewOtherDay]: [],
          },
        },
      },
      {
        rows,
        changeDate: D1,
        expect: {
          sourceEvents: 1,
          appointments: {
            [cNewOtherDay]: [{ trustee: 'T-1', assignedOn: D1 }],
            [cNew]: [{ trustee: 'T-1', assignedOn: D1 }],
            [cUpdated]: [{ trustee: 'T-1', assignedOn: D1 }],
          },
        },
      },
    ],
  });
}

// ===== Region segmentation =====

{
  const c02 = nextCase(DIVISION);
  const c03 = nextCase(OTHER_DIVISION);
  const c04 = nextCase(THIRD_DIVISION);
  const cLate = nextCase(DIVISION);
  const t02 = person('Basswood');
  const t03 = person('Beech', { state: 'PA', city: 'Harrisburg', zip: '17101' });
  const t04 = person('Birchbark', { state: 'TX', city: 'Dallas', zip: '75201' });
  const rows: Row[] = [
    { caseId: c02, prof: prof(63, t02), apptDate: D1, changeDate: D2 },
    { caseId: c03, prof: prof(63, t03, OTHER_DIVISION), apptDate: D1, changeDate: D2 },
    { caseId: c04, prof: prof(63, t04, THIRD_DIVISION), apptDate: D1, changeDate: D2 },
    { caseId: cLate, prof: prof(64, t02), apptDate: D1, changeDate: '2026-07-03' },
  ];
  const links = [
    { acms: 'NY-00063', trustee: 'T-02' },
    { acms: 'PA-00063', trustee: 'T-03' },
    { acms: 'DA-00063', trustee: 'T-04' },
    { acms: 'NY-00064', trustee: 'T-02' },
  ];
  add({
    key: 'region-and-date-isolation',
    title: 'A read returns only the requested region and change date',
    basis: 'feature',
    note:
      'Per-region, per-day reads are the unit of the sync (TrusteeAppointmentSource.getEventsForDate). The same ' +
      'rows are present for every pass; only the requested region changes, and each region sees only its own. ' +
      'no matchedBy assertion, so DXTR exercises the same region/date filtering.',
    lanes: ['ACMS', 'DXTR'],
    cases: [{ caseId: c02 }, { caseId: c03 }, { caseId: c04 }, { caseId: cLate }],
    cams: {
      trustees: [
        trWith('T-02', t02, [covering('7')]),
        trWith('T-03', t03, [covering('7', OTHER_DIVISION)]),
        trWith('T-04', t04, [covering('7', THIRD_DIVISION)]),
      ],
      links,
    },
    passes: [
      {
        rows,
        changeDate: D2,
        region: REGION,
        expect: {
          sourceEvents: 1,
          appointments: {
            [c02]: [{ trustee: 'T-02', assignedOn: D1 }],
            [c03]: [],
            [c04]: [],
            [cLate]: [],
          },
        },
      },
      {
        rows,
        changeDate: D2,
        region: OTHER_REGION,
        expect: {
          sourceEvents: 1,
          appointments: {
            [c02]: [{ trustee: 'T-02', assignedOn: D1 }],
            [c03]: [{ trustee: 'T-03', assignedOn: D1 }],
            [c04]: [],
            [cLate]: [],
          },
        },
      },
      {
        rows,
        changeDate: D2,
        region: THIRD_REGION,
        expect: {
          sourceEvents: 1,
          appointments: {
            [c02]: [{ trustee: 'T-02', assignedOn: D1 }],
            [c03]: [{ trustee: 'T-03', assignedOn: D1 }],
            [c04]: [{ trustee: 'T-04', assignedOn: D1 }],
            [cLate]: [],
          },
        },
      },
      {
        rows,
        changeDate: '2026-07-03',
        region: REGION,
        expect: {
          sourceEvents: 1,
          appointments: { [cLate]: [{ trustee: 'T-02', assignedOn: D1 }] },
        },
      },
    ],
  });
}

{
  const c02 = nextCase(DIVISION);
  const c03 = nextCase(OTHER_DIVISION);
  const p02 = person('Cassia');
  const p03 = person('Catalpa', { state: 'PA', city: 'Harrisburg', zip: '17101' });
  add({
    key: 'identity-tasks-carry-their-region',
    title: 'Identity tasks created for unknown trustees carry the court of their own region',
    basis: 'bead',
    note:
      'A region produces its own Data Verification tasks to work by hand. ' +
      "Left ACMS-only -- this scenario's two passes target different regions with " +
      'different per-pass task shapes, which the single flat dxtrExpect override cannot express per pass. ' +
      "DXTR identity tasks carrying their own region's court is already proven by the region-03/04 " +
      '${tag}-unknown-open-placeholder-and-task scenarios and the driver-two-regions-twice-no-duplicates ' +
      'scenario, so there is no coverage gap.',
    lanes: ['ACMS'],
    cases: [{ caseId: c02 }, { caseId: c03 }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [
          { caseId: c02, prof: prof(95, p02), apptDate: D1 },
          { caseId: c03, prof: prof(95, p03, OTHER_DIVISION), apptDate: D1 },
        ],
        changeDate: D2,
        region: REGION,
        expect: {
          tasks: [
            { last: 'Cassia', count: 1, source: 'ACMS', court: DIVISIONS[DIVISION].court },
            { last: 'Catalpa', count: 0 },
          ],
        },
      },
      {
        rows: [
          { caseId: c02, prof: prof(95, p02), apptDate: D1 },
          { caseId: c03, prof: prof(95, p03, OTHER_DIVISION), apptDate: D1 },
        ],
        changeDate: D2,
        region: OTHER_REGION,
        expect: {
          tasks: [
            { last: 'Cassia', count: 1, court: DIVISIONS[DIVISION].court },
            { last: 'Catalpa', count: 1, source: 'ACMS', court: DIVISIONS[OTHER_DIVISION].court },
          ],
        },
      },
    ],
  });
}

// ===== DXTR-only shapes (792 real variants) =====

type DxtrVariant = { key: string; note: string; overrides: Partial<Person> };
const DXTR_VARIANTS: DxtrVariant[] = [
  {
    key: 'generation',
    note: '30 of 792 real variants carry a generation (Jr., III).',
    overrides: { last: 'Delphinium', generation: 'Jr.' },
  },
  {
    key: 'address-line-2',
    note: '321 of 792 have address line 2.',
    overrides: { last: 'Elderberry', address2: 'Suite 210' },
  },
  {
    key: 'parenthesized-phone',
    note: '22% of phones are (999) 999-9999.',
    overrides: { last: 'Forsythia', phoneStyle: 'parens' },
  },
  {
    key: 'space-phone',
    note: '2% of phones are "999 999-9999".',
    overrides: { last: 'Gardenia', phoneStyle: 'space' },
  },
  {
    key: 'zip-plus-4',
    note: '47 of 792 have ZIP+4.',
    overrides: { last: 'Hibiscus', dxtrZipPlus4: true },
  },
  {
    key: 'no-email',
    note: '4 of 792 have no email.',
    overrides: { last: 'Jasmine', email: undefined },
  },
  {
    key: 'upper-case-name',
    note: '47 of 792 real variants are upper-case.',
    overrides: { last: 'Kudzu', dxtrUpper: true },
  },
];

for (const v of DXTR_VARIANTS) {
  const c = nextCase();
  const p = person(v.overrides.last as string, v.overrides);
  add({
    key: `dxtr-shape-${v.key}`,
    title: `DXTR ${v.key.replace(/-/g, ' ')} variant resolves by variation`,
    basis: 'provisional',
    note: `${v.note} The variation is derived from the event the source returns, so the exact fingerprint shape is exercised.`,
    lanes: ['DXTR'],
    cases: [{ caseId: c }],
    cams: {
      trustees: [tr('T-V', person('Verbena'))],
      variations: [{ last: p.last, trustee: 'T-V' }],
    },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(88, p), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [{ trustee: 'T-V', assignedOn: D1, matchedBy: 'variation' }] },
        },
      },
    ],
  });
}

for (const [key, p, expectSkipped, note] of [
  [
    'sentinel-00000-no-identity',
    {
      ...person('Kale'),
      first: '',
      middle: undefined,
      last: '',
      address1: '',
      city: '',
      state: '',
      zip: '',
      phone: '',
      email: undefined,
    } as Person,
    true,
    'No name and no contact details at all: nothing can be attributed.',
  ],
  [
    'sentinel-99999-genuine-name-and-address',
    person('Lovage'),
    false,
    'A sentinel code on a record with a genuine name and address still reaches matching (an identity task).',
  ],
] as [string, Person, boolean, string][]) {
  const c = nextCase();
  add({
    key: `dxtr-${key}`,
    title: key.replace(/-/g, ' '),
    basis: 'code',
    note: `${note} (trustee-match-scenarios 15a-15d; DXTR events follow the same placeholder rules.)`,
    lanes: ['DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [
          {
            caseId: c,
            prof: nyProf(0, p),
            apptDate: D1,
            dxtrProfCode: key.includes('00000') ? '00000' : '99999',
          },
        ],
        changeDate: D2,
        expect: expectSkipped
          ? { sourceEvents: 1, appointments: { [c]: [] }, tasksTotal: 0 }
          : {
              sourceEvents: 1,
              appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
              tasks: [{ last: p.last, count: 1, source: 'DXTR', reason: 'no match' }],
              tasksTotal: 1,
            },
      },
    ],
  });
}

{
  const c = nextCase(DXTR_MISMATCH_DIVISION);
  const p = person('Mimosa', { state: 'TX', city: 'Dallas', zip: '75201' });
  add({
    key: 'dxtr-case-id-uses-acms-division-code',
    title: 'A DXTR case id is built from the ACMS division code, not the DXTR division code',
    basis: 'code',
    note:
      'cases.dxtr.gateway.ts builds caseId from AO_CS_DIV.CS_DIV_ACMS and joins on CS_DIV. This division has CS_DIV 492 ' +
      'but CS_DIV_ACMS 402, so a caseId built from the wrong column (492-26-...) would match no case. Real data ' +
      'mismatches were not confirmed by a repo grep; the coverage gap does not depend on it.',
    lanes: ['DXTR'],
    region: DIVISIONS[DXTR_MISMATCH_DIVISION].region,
    cases: [{ caseId: c }],
    cams: { trustees: [] },
    passes: [
      {
        rows: [{ caseId: c, prof: prof(95, p, DXTR_MISMATCH_DIVISION), apptDate: D1 }],
        changeDate: D2,
        expect: {
          sourceEvents: 1,
          appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
          tasks: [
            {
              last: 'Mimosa',
              count: 1,
              source: 'DXTR',
              court: DIVISIONS[DXTR_MISMATCH_DIVISION].court,
            },
          ],
          tasksTotal: 1,
        },
      },
    ],
  });
}

// ===== DXTR name shapes: pipeline matching under shape mismatches =====
// Shapes missing from NAME_VARIANTS (which run on both lanes) and DXTR_VARIANTS (variation-seeded).
// There is no retained staging DXTR export to confirm real counts, so every entry is basis
// 'provisional' and says so.

type DxtrNameShape = { key: string; note: string; dxtr: Partial<Person>; cams: Partial<Person> };
const DXTR_NAME_SHAPES: DxtrNameShape[] = [
  {
    key: 'first-middle-swapped',
    note:
      'Provisional, no staging access to confirm a real count: DXTR AO_PY may carry a two-word first name ' +
      'split into first+middle in the wrong order relative to the CAMS record.',
    dxtr: { first: 'Ann', middle: 'Mary', last: 'Nightshade' },
    cams: { first: 'Mary Ann', middle: undefined, last: 'Nightshade' },
  },
  {
    key: 'nickname-first-name',
    note:
      'Provisional, no staging access to confirm a real count: a common nickname (Bill/William) in the ' +
      'DXTR record where CAMS holds the formal name.',
    dxtr: { first: 'Bill', last: 'Oleander' },
    cams: { first: 'William', last: 'Oleander' },
  },
  {
    key: 'suffix-inside-last-name',
    note:
      'Provisional, no staging access to confirm a real count: the generation suffix embedded in the DXTR ' +
      'last-name field itself, unlike generation-suffix (NAME_VARIANTS), which carries it in a separate field.',
    dxtr: { last: 'Periwinkle III' },
    cams: { last: 'Periwinkle', generation: 'III' },
  },
  {
    key: 'hyphenated-surname-cams-has-half',
    note:
      'Provisional, no staging access to confirm a real count: the DXTR record carries a hyphenated surname ' +
      'but the CAMS trustee record holds only one half.',
    dxtr: { last: 'Thorn-Whitlock' },
    cams: { last: 'Whitlock' },
  },
  {
    key: 'trailing-role-text',
    note:
      "Provisional, no staging access to confirm a real count: a real trustee's name with trailing role " +
      'text in the DXTR record, unlike PLACEHOLDER_NAMES (entirely administrative names).',
    dxtr: { last: 'Rosewood, Trustee' },
    cams: { last: 'Rosewood' },
  },
];

for (const v of DXTR_NAME_SHAPES) {
  const c = nextCase();
  const dxtrPerson = person(v.dxtr.last as string, v.dxtr);
  const camsPerson = person(v.cams.last as string, v.cams);
  // person() derives address1 and email from the last name, so they differ when the shape changes it.
  const contact =
    dxtrPerson.last === camsPerson.last
      ? 'address, phone and email are identical'
      : 'phone, city, state and zip are identical, but street and email differ (person() derives both from the last name)';
  add({
    key: `dxtr-name-shape-${v.key}`,
    title: `DXTR ${v.key.replace(/-/g, ' ')} against the pipeline`,
    basis: 'provisional',
    note: `${v.note} Observed (2026-11-18): links via the pipeline. Every resolve stage requires a passing name check, so the name passes after normalization; ${contact}.`,
    lanes: ['DXTR'],
    cases: [{ caseId: c }],
    cams: { trustees: [tr('T-N', camsPerson)] },
    passes: [
      {
        rows: [{ caseId: c, prof: nyProf(93, dxtrPerson), apptDate: D1 }],
        changeDate: D2,
        expect: {
          appointments: { [c]: [{ trustee: 'T-N', assignedOn: D1, matchedBy: 'PIPELINE' }] },
          tasks: [{ last: dxtrPerson.last, count: 0 }],
          tasksTotal: 0,
        },
      },
    ],
  });
}

// ===== Core behaviors per region =====
// The same identification, active-trustee and placeholder rules must hold in every region, on that
// region's own group, division, court and state. Region 02 is covered above; this repeats the core
// set for the synthetic regions 03 and 04 so a region-specific bug (court lookup, group designator,
// per-region read) cannot hide behind region 02.

for (const division of [OTHER_DIVISION, THIRD_DIVISION]) {
  const d = DIVISIONS[division];
  const region = d.region;
  const loc = {
    state: d.state,
    city: d.state === 'PA' ? 'Harrisburg' : 'Dallas',
    zip: d.state === 'PA' ? '17101' : '75201',
  };
  const tag = `region-${region}`;
  const grp = d.group;
  const link = (code: number, trustee: string) => ({
    acms: `${grp}-${String(code).padStart(5, '0')}`,
    trustee,
  });

  {
    const c = nextCase(division);
    const t1 = person(`Core${region}Alpha`, loc);
    add({
      key: `${tag}-known-by-professional-id`,
      title: `Region ${region}: a linked professional id resolves the trustee`,
      basis: 'feature',
      note:
        'the DXTR row carries the same group+code as the ACMS link via dxtrProfCode; DXTR ' +
        'never reads it for step 1, so it resolves via the pipeline instead (same as top-level known-by-professional-id).',
      region,
      lanes: ['ACMS', 'DXTR'],
      cases: [{ caseId: c }],
      cams: { trustees: [trWith('T-1', t1, [covering('7', division)])], links: [link(63, 'T-1')] },
      passes: [
        {
          rows: [{ caseId: c, prof: prof(63, t1, division), apptDate: D1, dxtrProfCode: '00063' }],
          changeDate: D2,
          expect: {
            sourceEvents: 1,
            appointments: {
              [c]: [
                {
                  trustee: 'T-1',
                  assignedOn: D1,
                  matchedBy: 'professional-id',
                  matchedTrusteeAppointment: true,
                },
              ],
            },
          },
        },
      ],
      dxtrExpect: {
        appointments: {
          [c]: [
            {
              trustee: 'T-1',
              assignedOn: D1,
              matchedBy: 'PIPELINE',
              matchedTrusteeAppointment: true,
            },
          ],
        },
      },
    });
  }

  {
    const c = nextCase(division);
    const p = person(`Core${region}Beta`, loc);
    add({
      key: `${tag}-pipeline-links-unknown`,
      title: `Region ${region}: the pipeline links an unknown trustee`,
      basis: 'feature',
      note: 'matchedBy is the PIPELINE sentinel already, so DXTR exercises the same rule.',
      region,
      lanes: ['ACMS', 'DXTR'],
      cases: [{ caseId: c }],
      cams: { trustees: [trWith('T-4', p, [covering('7', division)])] },
      passes: [
        {
          rows: [{ caseId: c, prof: prof(81, p, division), apptDate: D1 }],
          changeDate: D2,
          expect: {
            appointments: { [c]: [{ trustee: 'T-4', assignedOn: D1, matchedBy: 'PIPELINE' }] },
          },
        },
      ],
    });
  }

  {
    const c = nextCase(division);
    const p = person(`Core${region}Gamma`, loc);
    add({
      key: `${tag}-unknown-open-placeholder-and-task`,
      title: `Region ${region}: an unknown trustee gets a placeholder and a task carrying the region's court`,
      basis: 'feature',
      note: 'DXTR carries no acmsProfessionalId (its copy of the ACMS professional code can be wrong); the task source differs by lane.',
      region,
      lanes: ['ACMS', 'DXTR'],
      cases: [{ caseId: c }],
      cams: { trustees: [] },
      passes: [
        {
          rows: [{ caseId: c, prof: prof(82, p, division), apptDate: D1 }],
          changeDate: D2,
          expect: {
            appointments: { [c]: [{ trustee: 'PLACEHOLDER', assignedOn: D1 }] },
            tasks: [
              {
                last: p.last,
                count: 1,
                source: 'ACMS',
                reason: 'no match',
                acmsProfessionalId: `${grp}-00082`,
                court: d.court,
              },
            ],
          },
        },
      ],
      dxtrExpect: {
        tasks: [{ last: p.last, count: 1, source: 'DXTR', reason: 'no match', court: d.court }],
      },
    });
  }

  {
    const c = nextCase(division);
    const t1 = person(`Core${region}Delta`, loc);
    const t2 = person(`Core${region}Epsilon`, loc);
    add({
      key: `${tag}-newer-different-trustee-closes-active`,
      title: `Region ${region}: a newer appointment for a different trustee closes the active one`,
      basis: 'feature',
      note: 'source-agnostic once resolved; no matchedBy assertion.',
      region,
      lanes: ['ACMS', 'DXTR'],
      cases: [{ caseId: c }],
      cams: {
        trustees: [
          trWith('T-1', t1, [covering('7', division)]),
          trWith('T-2', t2, [covering('7', division)]),
        ],
        links: [link(63, 'T-1'), link(71, 'T-2')],
        existing: [{ caseId: c, trustee: 'T-1', assignedOn: D1 }],
      },
      passes: [
        {
          rows: [{ caseId: c, prof: prof(71, t2, division), apptDate: '2026-08-10' }],
          changeDate: '2026-08-11',
          expect: {
            appointments: {
              [c]: [
                { trustee: 'T-1', assignedOn: D1, unassignedOn: '2026-08-09' },
                { trustee: 'T-2', assignedOn: '2026-08-10' },
              ],
            },
          },
        },
      ],
    });
  }

  {
    const c = nextCase(division);
    const t1 = person(`Core${region}Zeta`, loc);
    add({
      key: `${tag}-disp-date-closes-matching`,
      title: `Region ${region}: DISP_DATE closes the matching appointment`,
      basis: 'feature',
      note: 'ACMS-only -- DISP_DATE is not representable in DXTR (same reason as the top-level disp-date-closes-matching).',
      region,
      lanes: ['ACMS'],
      cases: [{ caseId: c }],
      cams: { trustees: [trWith('T-1', t1, [covering('7', division)])], links: [link(63, 'T-1')] },
      passes: [
        {
          rows: [{ caseId: c, prof: prof(63, t1, division), apptDate: D1 }],
          changeDate: D2,
          expect: { appointments: { [c]: [{ trustee: 'T-1', assignedOn: D1 }] } },
        },
        {
          rows: [{ caseId: c, prof: prof(63, t1, division), apptDate: D1, dispDate: '2026-09-01' }],
          changeDate: '2026-09-02',
          expect: {
            appointments: { [c]: [{ trustee: 'T-1', assignedOn: D1, unassignedOn: '2026-09-01' }] },
          },
        },
      ],
    });
  }
}

// ---------------------------------------------------------------------------
// Region driver scenarios (bookmark, catch-up, run-date exclusion, named regions, per-region source
// routing). They run through the per-region driver bound in bindings.ts and report
// "NOT IMPLEMENTED" if that binding cannot be resolved.
// ---------------------------------------------------------------------------

export type DriverRow = Row & { source: Lane };

/**
 * BOOKMARK RULE (maintainer decision): for BOTH sources, a date is complete only when a
 * later date exists, so the newest date is processed but never bookmarked and is read again on the next
 * run. The region driver holds back the newest date for DXTR as well as ACMS. Every bookmark
 * expectation below follows it: each region needs a row on a later date than the one it expects to be
 * bookmarked.
 */
export const BOOKMARK_RULE =
  'A date is complete only when a later date exists, for both ACMS and DXTR (maintainer decision).';

export type DriverScenario = {
  key: string;
  title: string;
  basis: Basis;
  note?: string;
  cases: CaseSpec[];
  cams?: CamsState;
  /** Rows present in ACMS (source 'ACMS') or DXTR (source 'DXTR'); each carries its own change date. */
  rows: DriverRow[];
  /** Region -> bookmark (lastSyncDate) present before the run. */
  bookmarks?: Record<string, string>;
  /** Regions switched to DXTR before the run (default: every region is on ACMS). */
  switchedToDxtr?: string[];
  runDate: string;
  regions: string[];
  /**
   * An operator's delete, run for `regions` before the driver: the appointments in
   * those regions assigned within the range are deleted and the bookmarks rewound.
   */
  delete?: { from?: string; to?: string };
  /**
   * A second driver run after the first, for the same `regions`. Expectations are checked only once,
   * after this run. The same runDate re-reads whatever the bookmark rule held back from the first
   * run, which proves the re-read is idempotent (no duplicate appointments or tasks). A later
   * runDate would instead exercise bookmark advancement across two runs.
   */
  secondRun?: { runDate: string };
  expect: {
    /** Exact appointments per case that must have been written (content, not just presence). */
    written: Record<string, ExpectedAppointment[]>;
    /** Cases that must NOT have been touched. */
    notWritten: string[];
    /** Region -> bookmark after the run. */
    bookmarks: Record<string, string>;
    /** Cases whose seeded appointments must still be present and untouched. */
    kept?: string[];
    /** Cases with no appointment left in either partition (deleted and not replaced). */
    deleted?: string[];
    tasks?: ExpectedTask[];
    tasksTotal?: number;
    /** Regions whose region.<id>.source must still say DXTR after the run. */
    stillSwitchedToDxtr?: string[];
  };
};

export const DRIVER_SCENARIOS: DriverScenario[] = (() => {
  const c0630 = nextCase();
  const c0701 = nextCase();
  const c0702 = nextCase();
  const c0703 = nextCase();
  const cRun = nextCase();
  const c02late = nextCase();
  const c03a = nextCase(OTHER_DIVISION);
  const c03b = nextCase(OTHER_DIVISION);
  const c03late = nextCase(OTHER_DIVISION);
  const c04 = nextCase(THIRD_DIVISION);
  const cUtica = nextCase(UTICA_DIVISION);
  const cZeroDate = nextCase();
  const c03old = nextCase(OTHER_DIVISION);
  const t1 = person('Cottonwood');
  const t3 = person('Cypresswood', { state: 'PA', city: 'Harrisburg', zip: '17101' });
  const t4 = person('Cedarbark', { state: 'TX', city: 'Dallas', zip: '75201' });
  const ACMS_ASSIGNED = '2026-06-15';
  const DXTR_ASSIGNED = '2026-07-01';
  const acmsRow = (caseId: string, changeDate: string, extra: Partial<Row> = {}): DriverRow => ({
    source: 'ACMS',
    caseId,
    prof: nyProf(63, t1),
    apptDate: ACMS_ASSIGNED,
    changeDate,
    ...extra,
  });
  const dxtrRow = (caseId: string, changeDate: string, p: ProfessionalSpec): DriverRow => ({
    source: 'DXTR',
    caseId,
    prof: p,
    apptDate: DXTR_ASSIGNED,
    changeDate,
  });
  const camsBase: CamsState = {
    trustees: [
      trWith('T-1', t1, [covering('7')]),
      trWith('T-3', t3, [covering('7', OTHER_DIVISION)]),
      trWith('T-4', t4, [covering('7', THIRD_DIVISION)]),
    ],
    links: [
      { acms: 'NY-00063', trustee: 'T-1' },
      { acms: 'PA-00063', trustee: 'T-3' },
      { acms: 'DA-00063', trustee: 'T-4' },
    ],
  };
  const casesAll: CaseSpec[] = [
    c0630,
    c0701,
    c0702,
    c0703,
    cRun,
    c02late,
    c03a,
    c03b,
    c03late,
    c04,
    cZeroDate,
    c03old,
  ].map((caseId) => ({ caseId }));
  const prof03 = prof(63, t3, OTHER_DIVISION);
  const by = (trustee: string, assignedOn: string): ExpectedAppointment[] => [
    { trustee, assignedOn },
  ];

  const list: DriverScenario[] = [
    {
      key: 'driver-first-run-catches-up',
      title:
        "A region's first run reads every older change on 2018-01-01, then catches up day by day",
      basis: 'bead',
      note:
        'CAMS-1007: one dataflow does the daily sync and the backfill. The first date is 2018-01-01 and ' +
        'reads every change on or before it, including a row whose change dates are both 0 (no ' +
        'CDB_UPDATE_DATE or CDB_CREATE_DATE). Then every later day is read. ' +
        `${BOOKMARK_RULE} The bookmark ends at 07-02 because 07-03 is the latest date in ` +
        'the replica; 07-03 is processed but not yet bookmarked.',
      cases: casesAll,
      cams: camsBase,
      rows: [
        acmsRow(cZeroDate, '', { neverUpdated: true }),
        acmsRow(c0630, '2016-03-01'),
        acmsRow(cRun, '2018-01-01'),
        acmsRow(c0701, '2026-07-01'),
        acmsRow(c0702, '2026-07-02'),
        acmsRow(c0703, '2026-07-03'),
      ],
      runDate: '2026-07-05',
      regions: [REGION],
      expect: {
        written: {
          [cZeroDate]: by('T-1', ACMS_ASSIGNED),
          [c0630]: by('T-1', ACMS_ASSIGNED),
          [cRun]: by('T-1', ACMS_ASSIGNED),
          [c0701]: by('T-1', ACMS_ASSIGNED),
          [c0702]: by('T-1', ACMS_ASSIGNED),
          [c0703]: by('T-1', ACMS_ASSIGNED),
        },
        notWritten: [],
        bookmarks: { [REGION]: '2026-07-02' },
      },
    },
    {
      key: 'driver-never-updated-rows-catch-up',
      title: 'Rows that were created and never updated are caught up and bookmarked by create date',
      basis: 'bead',
      note:
        `cams-mtcmr. ${BOOKMARK_RULE} Every row has CDB_UPDATE_DATE 0, as ACMS stores a row it never ` +
        'updated, so the dates exist only as CDB_CREATE_DATE. The latest-change-date read must see 07-03 ' +
        'for the bookmark to end at 07-02, and the per-date read must return each row on its create date. ' +
        'The row created in 2017 is read on the first date, 2018-01-01 (CAMS-1007).',
      cases: casesAll,
      cams: camsBase,
      rows: [
        acmsRow(c0630, '2017-06-30', { neverUpdated: true }),
        acmsRow(c0701, '2026-07-01', { neverUpdated: true }),
        acmsRow(c0702, '2026-07-02', { neverUpdated: true }),
        acmsRow(c0703, '2026-07-03', { neverUpdated: true }),
      ],
      runDate: '2026-07-05',
      regions: [REGION],
      expect: {
        written: {
          [c0630]: by('T-1', ACMS_ASSIGNED),
          [c0701]: by('T-1', ACMS_ASSIGNED),
          [c0702]: by('T-1', ACMS_ASSIGNED),
          [c0703]: by('T-1', ACMS_ASSIGNED),
        },
        notWritten: [],
        bookmarks: { [REGION]: '2026-07-02' },
      },
    },
    {
      key: 'driver-run-date-never-read',
      title: 'Rows changed on the run date are never read',
      basis: 'feature',
      note:
        `${BOOKMARK_RULE} The run-date row is never read, but it proves the days before it are complete, so ` +
        'the driver reads through 07-04 (the day before the run date). The bookmark advances through every ' +
        'date before that last date, empty ones included, so it ends at 07-03.',
      cases: casesAll,
      cams: camsBase,
      rows: [acmsRow(c0702, '2026-07-02'), acmsRow(cRun, '2026-07-05')],
      bookmarks: { [REGION]: '2026-07-01' },
      runDate: '2026-07-05',
      regions: [REGION],
      expect: {
        written: { [c0702]: by('T-1', ACMS_ASSIGNED) },
        notWritten: [cRun],
        bookmarks: { [REGION]: '2026-07-03' },
      },
    },
    {
      key: 'driver-named-regions-only',
      title: 'An operator starts the sync for named regions',
      basis: 'feature',
      note: `Only the named region is processed; regions 03 and 04 are left alone and get no bookmark. ${BOOKMARK_RULE}`,
      cases: casesAll,
      cams: camsBase,
      rows: [
        acmsRow(c0701, '2026-07-01'),
        acmsRow(c0702, '2026-07-02'),
        acmsRow(c03a, '2026-07-02', { prof: prof03 }),
        acmsRow(c04, '2026-07-02', { prof: prof(63, t4, THIRD_DIVISION) }),
      ],
      runDate: '2026-07-05',
      regions: [REGION],
      expect: {
        written: { [c0701]: by('T-1', ACMS_ASSIGNED), [c0702]: by('T-1', ACMS_ASSIGNED) },
        notWritten: [c03a, c04],
        bookmarks: { [REGION]: '2026-07-01' },
      },
    },
    {
      key: 'driver-bookmarks-are-per-region',
      title: 'Each region advances its own bookmark independently',
      basis: 'bead',
      note: `region.<regionId>.lastSyncDate, one per region, written with setField. ${BOOKMARK_RULE}`,
      cases: casesAll,
      cams: camsBase,
      rows: [
        acmsRow(c0702, '2026-07-02'),
        acmsRow(c0703, '2026-07-03'),
        acmsRow(c03a, '2026-07-04', { prof: prof03 }),
        acmsRow(c03b, '2026-07-05', { prof: prof03 }),
      ],
      bookmarks: { [REGION]: '2026-07-01', [OTHER_REGION]: '2026-07-03' },
      runDate: '2026-07-08',
      regions: [REGION, OTHER_REGION],
      expect: {
        written: {
          [c0702]: by('T-1', ACMS_ASSIGNED),
          [c0703]: by('T-1', ACMS_ASSIGNED),
          [c03a]: by('T-3', ACMS_ASSIGNED),
          [c03b]: by('T-3', ACMS_ASSIGNED),
        },
        notWritten: [],
        bookmarks: { [REGION]: '2026-07-02', [OTHER_REGION]: '2026-07-04' },
      },
    },
    {
      key: 'driver-switched-region-syncs-from-dxtr',
      title: 'A region switched to DXTR syncs from DXTR while the others stay on ACMS',
      basis: 'bead',
      note:
        'Switch one region to DXTR before its first run, every other region stays ' +
        `ACMS. ACMS rows for the switched region and DXTR rows for the unswitched region must be ignored. ${BOOKMARK_RULE}`,
      cases: casesAll,
      cams: camsBase,
      rows: [
        acmsRow(c0701, '2026-07-01'),
        acmsRow(c02late, '2026-07-02'),
        acmsRow(c03a, '2026-07-01', { prof: prof03 }),
        dxtrRow(c03b, '2026-07-01', prof03),
        dxtrRow(c03late, '2026-07-02', prof03),
        dxtrRow(c0702, '2026-07-01', nyProf(63, t1)),
      ],
      switchedToDxtr: [OTHER_REGION],
      runDate: '2026-07-05',
      regions: [REGION, OTHER_REGION],
      expect: {
        written: {
          [c0701]: by('T-1', ACMS_ASSIGNED),
          [c02late]: by('T-1', ACMS_ASSIGNED),
          [c03b]: by('T-3', DXTR_ASSIGNED),
          [c03late]: by('T-3', DXTR_ASSIGNED),
        },
        notWritten: [c03a, c0702],
        bookmarks: { [REGION]: '2026-07-01', [OTHER_REGION]: '2026-07-01' },
      },
    },
    {
      key: 'driver-switched-region-first-run-starts-at-2018-01-01',
      title:
        'A region switched to DXTR before its first run reads every older transaction on 2018-01-01',
      basis: 'bead',
      note:
        'A switched region continues from lastSyncDate, or from 2018-01-01 if switched before its first ' +
        'run. CAMS-1007: the first date reads every TX_DATE on or before it, for DXTR as for ACMS. ' +
        BOOKMARK_RULE,
      cases: casesAll,
      cams: camsBase,
      rows: [
        dxtrRow(c03old, '2015-04-01', prof03),
        dxtrRow(c03a, '2026-06-30', prof03),
        dxtrRow(c03b, '2026-07-01', prof03),
        dxtrRow(c03late, '2026-07-02', prof03),
      ],
      switchedToDxtr: [OTHER_REGION],
      runDate: '2026-07-05',
      regions: [OTHER_REGION],
      expect: {
        written: {
          [c03old]: by('T-3', DXTR_ASSIGNED),
          [c03a]: by('T-3', DXTR_ASSIGNED),
          [c03b]: by('T-3', DXTR_ASSIGNED),
          [c03late]: by('T-3', DXTR_ASSIGNED),
        },
        notWritten: [],
        bookmarks: { [OTHER_REGION]: '2026-07-01' },
      },
    },
    {
      key: 'driver-switch-keeps-existing-records',
      title: 'Switching a region to DXTR keeps the appointments ACMS already wrote',
      basis: 'bead',
      note: `Existing records are kept when a region switches (no data loss or rewrite). ${BOOKMARK_RULE}`,
      cases: casesAll,
      cams: { ...camsBase, existing: [{ caseId: c03a, trustee: 'T-3', assignedOn: '2026-06-15' }] },
      rows: [dxtrRow(c03b, '2026-07-01', prof03), dxtrRow(c03late, '2026-07-02', prof03)],
      switchedToDxtr: [OTHER_REGION],
      runDate: '2026-07-05',
      regions: [OTHER_REGION],
      expect: {
        written: { [c03b]: by('T-3', DXTR_ASSIGNED), [c03late]: by('T-3', DXTR_ASSIGNED) },
        notWritten: [],
        kept: [c03a],
        bookmarks: { [OTHER_REGION]: '2026-07-01' },
      },
    },
    {
      key: 'driver-switched-region-unknown-trustee-task',
      title: 'An unknown trustee in a DXTR-switched region becomes an identity task from DXTR',
      basis: 'bead',
      note:
        'DXTR events go through the same identity order and pipeline; unresolved ones become identity ' +
        `tasks. The second row is the same professional on a later date, so it reuses the pending task. ${BOOKMARK_RULE}`,
      cases: casesAll,
      cams: { trustees: [] },
      rows: [
        dxtrRow(
          c03a,
          '2026-07-01',
          prof(
            63,
            person('Dracaena', { state: 'PA', city: 'Harrisburg', zip: '17101' }),
            OTHER_DIVISION,
          ),
        ),
        dxtrRow(
          c03late,
          '2026-07-02',
          prof(
            63,
            person('Dracaena', { state: 'PA', city: 'Harrisburg', zip: '17101' }),
            OTHER_DIVISION,
          ),
        ),
      ],
      switchedToDxtr: [OTHER_REGION],
      runDate: '2026-07-05',
      regions: [OTHER_REGION],
      expect: {
        written: {
          [c03a]: by('PLACEHOLDER', DXTR_ASSIGNED),
          [c03late]: by('PLACEHOLDER', DXTR_ASSIGNED),
        },
        notWritten: [],
        bookmarks: { [OTHER_REGION]: '2026-07-01' },
        tasks: [
          {
            last: 'Dracaena',
            count: 1,
            source: 'DXTR',
            reason: 'no match',
            court: DIVISIONS[OTHER_DIVISION].court,
          },
        ],
        tasksTotal: 1,
      },
    },
    {
      key: 'driver-delete-region-date-range-replaces',
      title:
        "An operator's delete removes a region's appointments in a date range and the sync replaces them",
      basis: 'decision',
      note:
        'Operators delete by region and assignedOn range, whatever ' +
        'loaded the row. The seeded rows have no courtId, like rows from the pre-2026-07-01 migration. ' +
        `Region ${REGION} covers divisions 081 and 066, so both are deleted. Its bookmark (09-30) is rewound to ` +
        `07-31, so the run re-reads 08-01 onward; without the delete case ${c0630} would end with two rows. ` +
        BOOKMARK_RULE,
      cases: [...casesAll, { caseId: cUtica }],
      cams: {
        ...camsBase,
        existing: [
          { caseId: c0630, trustee: 'T-OLD', assignedOn: '2026-08-05' },
          { caseId: cUtica, trustee: 'T-OLD', assignedOn: '2026-08-20' },
          { caseId: c0701, trustee: 'T-1', assignedOn: '2026-06-15' },
          { caseId: c0702, trustee: 'T-1', assignedOn: '2026-10-05' },
          { caseId: c03a, trustee: 'T-3', assignedOn: '2026-08-15' },
        ],
      },
      rows: [
        acmsRow(c0630, '2026-08-10', { apptDate: '2026-08-10' }),
        acmsRow(c02late, '2026-08-12', { apptDate: '2026-08-12' }),
      ],
      bookmarks: { [REGION]: '2026-09-30', [OTHER_REGION]: '2026-09-30' },
      runDate: '2026-10-10',
      regions: [REGION],
      delete: { from: '2026-08-01', to: '2026-09-30' },
      expect: {
        written: {
          [c0630]: by('T-1', '2026-08-10'),
          [c02late]: by('T-1', '2026-08-12'),
        },
        notWritten: [],
        deleted: [cUtica],
        kept: [c0701, c0702, c03a],
        bookmarks: { [REGION]: '2026-08-11', [OTHER_REGION]: '2026-09-30' },
      },
    },
    {
      key: 'driver-delete-whole-region-replays-from-floor',
      title:
        "An operator's delete with no dates clears a region and the sync rebuilds it from 2018-01-01",
      basis: 'decision',
      note:
        `With no dates, every appointment in the region goes, and its bookmark is cleared so the run ` +
        `starts at 2018-01-01 (CAMS-1007). Region ${REGION} is untouched. ` +
        BOOKMARK_RULE,
      cases: casesAll,
      cams: {
        ...camsBase,
        existing: [
          { caseId: c03a, trustee: 'T-3', assignedOn: '2026-05-01' },
          { caseId: c03b, trustee: 'T-OLD', assignedOn: '2026-07-15' },
          { caseId: c0701, trustee: 'T-1', assignedOn: '2026-06-15' },
        ],
      },
      rows: [
        acmsRow(c03late, '2026-07-01', { prof: prof03 }),
        acmsRow(c03b, '2026-07-02', { prof: prof03 }),
      ],
      bookmarks: { [REGION]: '2026-07-20', [OTHER_REGION]: '2026-07-20' },
      runDate: '2026-07-25',
      regions: [OTHER_REGION],
      delete: {},
      expect: {
        written: {
          [c03late]: by('T-3', ACMS_ASSIGNED),
          [c03b]: by('T-3', ACMS_ASSIGNED),
        },
        notWritten: [],
        deleted: [c03a],
        kept: [c0701],
        bookmarks: { [OTHER_REGION]: '2026-07-01', [REGION]: '2026-07-20' },
      },
    },
    {
      key: 'driver-delete-switched-region-keeps-switch',
      title:
        "An operator's delete of a region switched to DXTR keeps the switch and rebuilds from DXTR",
      basis: 'decision',
      note:
        "Maintainer decision: any reset of a region's sync state keeps " +
        'its source record and clears only region.<id>.lastSyncDate. Run against real Mongo so the ' +
        `bookmark write is shown to leave the sibling source field in place. ${BOOKMARK_RULE}`,
      cases: casesAll,
      cams: { ...camsBase, existing: [{ caseId: c03a, trustee: 'T-3', assignedOn: '2026-05-01' }] },
      rows: [dxtrRow(c03late, '2026-07-01', prof03), dxtrRow(c03b, '2026-07-02', prof03)],
      bookmarks: { [OTHER_REGION]: '2026-07-20' },
      switchedToDxtr: [OTHER_REGION],
      runDate: '2026-07-25',
      regions: [OTHER_REGION],
      delete: {},
      expect: {
        written: {
          [c03late]: by('T-3', DXTR_ASSIGNED),
          [c03b]: by('T-3', DXTR_ASSIGNED),
        },
        notWritten: [],
        deleted: [c03a],
        bookmarks: { [OTHER_REGION]: '2026-07-01' },
        stillSwitchedToDxtr: [OTHER_REGION],
      },
    },
    (() => {
      const farAway = (tag: 'a' | 'b', phone: string): Partial<Person> => ({
        address1: `${tag === 'a' ? 1 : 2} Tie Ave`,
        city: 'Faraway',
        state: 'FA',
        zip: '99999',
        phone,
        email: `${tag}@example.org`,
      });
      const cAcmsNoMatch = nextCase();
      const cAcmsAmbiguous = nextCase();
      const cDxtrNoMatch = nextCase(OTHER_DIVISION);
      const cDxtrAmbiguous = nextCase(OTHER_DIVISION);
      const cAcmsIgnoredDxtrRow = nextCase();
      const cDxtrIgnoredAcmsRow = nextCase(OTHER_DIVISION);
      const RUN_DATE = '2026-07-05';
      const scenario: DriverScenario = {
        key: 'driver-two-regions-twice-no-duplicates',
        title:
          'A DXTR region and an ACMS region run together, twice, with no-match and ambiguous outcomes on both and no duplicates',
        basis: 'bead',
        note:
          `Region ${REGION} (NY, Manhattan) stays on ACMS; ` +
          `region ${OTHER_REGION} (PA, synthetic) is switched to DXTR. Each region gets a no-match and ` +
          `an ambiguous row, plus a cross-source row that must be ignored (an ACMS row in the DXTR ` +
          `region, a DXTR row in the ACMS region). Both runs use the same runDate (${RUN_DATE}) so the ` +
          `second run re-reads exactly what the bookmark rule held back from the first (the newest ` +
          `date, never bookmarked) and proves that re-read is idempotent: the same appointments and ` +
          `tasks exist after both runs, with no duplicates. ${BOOKMARK_RULE}`,
        cases: [
          cAcmsNoMatch,
          cAcmsAmbiguous,
          cDxtrNoMatch,
          cDxtrAmbiguous,
          cAcmsIgnoredDxtrRow,
          cDxtrIgnoredAcmsRow,
        ].map((caseId) => ({ caseId })),
        cams: {
          // Each pair is equally far from its source row (as in ambiguous-pipeline-task): no shared
          // street number, city, zip, phone or email, so no contact detail can break the tie.
          trustees: [
            tr('T-AMB-ACMS-a', person('Larchwood', farAway('a', '5185550011'))),
            tr('T-AMB-ACMS-b', person('Larchwood', farAway('b', '5185550012'))),
            tr('T-AMB-DXTR-a', person('Boxwood', farAway('a', '5185550021'))),
            tr('T-AMB-DXTR-b', person('Boxwood', farAway('b', '5185550022'))),
          ],
        },
        rows: [
          {
            source: 'ACMS',
            caseId: cAcmsNoMatch,
            prof: prof(71, person('Elmcrest')),
            apptDate: D1,
            changeDate: D1,
          },
          {
            source: 'ACMS',
            caseId: cAcmsAmbiguous,
            prof: prof(72, person('Larchwood')),
            apptDate: D2,
            changeDate: D2,
          },
          {
            source: 'DXTR',
            caseId: cDxtrNoMatch,
            prof: prof(73, person('Fircrest'), OTHER_DIVISION),
            apptDate: D1,
            changeDate: D1,
          },
          {
            source: 'DXTR',
            caseId: cDxtrAmbiguous,
            prof: prof(74, person('Boxwood'), OTHER_DIVISION),
            apptDate: D2,
            changeDate: D2,
          },
          {
            source: 'DXTR',
            caseId: cAcmsIgnoredDxtrRow,
            prof: prof(75, person('IgnoredInAcmsRegion')),
            apptDate: D1,
            changeDate: D1,
          },
          {
            source: 'ACMS',
            caseId: cDxtrIgnoredAcmsRow,
            prof: prof(76, person('IgnoredInDxtrRegion'), OTHER_DIVISION),
            apptDate: D1,
            changeDate: D1,
          },
        ],
        switchedToDxtr: [OTHER_REGION],
        runDate: RUN_DATE,
        secondRun: { runDate: RUN_DATE },
        regions: [REGION, OTHER_REGION],
        expect: {
          written: {
            [cAcmsNoMatch]: by('PLACEHOLDER', D1),
            [cAcmsAmbiguous]: by('PLACEHOLDER', D2),
            [cDxtrNoMatch]: by('PLACEHOLDER', D1),
            [cDxtrAmbiguous]: by('PLACEHOLDER', D2),
          },
          notWritten: [cAcmsIgnoredDxtrRow, cDxtrIgnoredAcmsRow],
          bookmarks: { [REGION]: D1, [OTHER_REGION]: D1 },
          tasks: [
            { last: 'Elmcrest', count: 1, source: 'ACMS', reason: 'no match', court: COURT_ID },
            { last: 'Larchwood', count: 1, source: 'ACMS', reason: 'ambiguous', court: COURT_ID },
            {
              last: 'Fircrest',
              count: 1,
              source: 'DXTR',
              reason: 'no match',
              court: DIVISIONS[OTHER_DIVISION].court,
              acmsProfessionalId: null,
            },
            {
              last: 'Boxwood',
              count: 1,
              source: 'DXTR',
              reason: 'ambiguous',
              court: DIVISIONS[OTHER_DIVISION].court,
              acmsProfessionalId: null,
            },
          ],
          tasksTotal: 4,
        },
      };
      return scenario;
    })(),
  ];
  return list;
})();

/** Behaviors the catalog cannot express yet, kept visible so they are not forgotten. */
export const PENDING_BEHAVIORS: { title: string; reason: string }[] = [
  {
    title: 'A transient error retries in place',
    reason:
      'Needs fault injection into the Mongo write path; a real-infrastructure harness cannot produce a ' +
      'transient Cosmos 429 on demand. Covered by unit tests.',
  },
  {
    title: 'A long date continues in a fresh message',
    reason:
      'Needs an invocation time budget the harness can shrink. The driver accepts startedAt and ' +
      'safeThresholdMs, but runRegionDriver in bindings.ts does not pass them through.',
  },
  {
    title: 'ACMS ambiguous link: integrity-error task vs fall-through',
    reason:
      'A tracker requirement says 2+ links goes straight to a "multiple linked trustees" identity task; the ' +
      '.feature says it falls through. The "ambiguous-link-not-used" scenario follows the .feature; revisit when decided.',
  },
  {
    title: 'Parked records attach when their case loads',
    reason:
      'CAMS-1007 removed the daily heal. Case sync attaches parked records when it loads the case; that ' +
      'is case sync behavior, covered by the case-sync-appointments harness. Parking itself is covered ' +
      'by the two parked scenarios here.',
  },
  {
    title: 'A runFrom before 2018-01-01 is rejected',
    reason:
      'Validated in the function app start handler (invalidRunFromRequest), which needs the queue ' +
      'storage this in-process harness does not run. Unit-tested in ' +
      'function-apps/dataflows/import/sync-trustee-case-appointments.test.ts.',
  },
  {
    title: 'Lane assignment and the Case Appointments admin page',
    reason:
      'Not driven by this harness. Lane assignment is unit-tested (lane-assignment.test.ts); the admin ' +
      'page is outside what a sync harness exercises.',
  },
  {
    title: 'Trustee Appointment task (placeholders and parked records never join)',
    reason:
      'The jurisdiction-* scenarios assert the appointment task count (ACMS 0, DXTR 1 when uncovered), ' +
      'but not the task documents themselves, and no scenario drives a placeholder or parked record to join one.',
  },
  {
    title: 'Gap report, SuperUser-only switch and rejecting a switch back to ACMS',
    reason:
      'API and admin behavior, not sync behavior; test at the API/BDD layer. Region routing itself is in the driver scenarios.',
  },
  {
    title: 'Empty first names (83 of 6,770 real ACMS records)',
    reason:
      'Expected outcome is unknown (mononymous or organization names); add once the pipeline rule is known.',
  },
];

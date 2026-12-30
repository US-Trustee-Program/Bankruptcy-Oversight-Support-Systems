/**
 * CAMS trustees and expected results for the trustee data report harness. The TOD side of each
 * scenario is in ../seed/01-seed-trustees.sql (rows) and 02-seed-chapter-details.sql (statuses),
 * and for the appointment scenarios (S48-S57) in 05-seed-appointments.sql.
 *
 * Expected values are written out, not computed with transformTrusteeRecord, so a change to the
 * migration's cleanup shows up here as a failure instead of moving the expectation with it.
 * All data is synthetic.
 */

import type { TypedPhoneNumber } from '../../../../common/src/cams/contact';

export type Field =
  'name' | 'companyName' | 'publicAddress' | 'internalAddress' | 'phone' | 'fax' | 'email';

export type AppointmentField = 'status' | 'appointedDate' | 'effectiveDate';

/** Which appointment a row is about: district, chapter and type. */
export type AppointmentIdentity = { courtId: string; chapter: string; appointmentType: string };

export type ExpectedDifference =
  | { kind: 'field'; field: Field; camsValue?: string; todValue?: string; todIds: string[] }
  | { kind: 'tod-only'; trusteeName: string; todIds: string[]; todStatusMissing?: true }
  | { kind: 'cams-only'; todIds: string[] }
  | {
      kind: 'appointment-tod-only' | 'appointment-cams-only';
      appointment: AppointmentIdentity;
      todIds: string[];
    }
  | {
      kind: 'appointment-field';
      field: AppointmentField;
      appointment: AppointmentIdentity;
      camsValue: string;
      todValue: string;
      todIds: string[];
    }
  | {
      /** reason is the cleanser's notes, so the harness checks only that one is given. */
      kind: 'tod-appointment-not-translated';
      todAppointment: { district: string; state?: string; chapter: string; status?: string };
      todIds: string[];
    }
  | {
      kind: 'appointment-divisions-narrowed';
      appointment: AppointmentIdentity;
      camsValue: string;
      todValue: string;
      todIds: string[];
    }
  | {
      /** A finding about TOD alone: the trustee's linked records hold different values. */
      kind: 'tod-records-disagree';
      disagreeingFields: Field[];
      todRecords: { todId: string; values: Partial<Record<Field, string>> }[];
      todIds: string[];
    };

export type CamsAppointmentFixture = AppointmentIdentity & {
  courtName: string;
  divisionCodes: string[];
  status: string;
  appointedDate: string;
  effectiveDate: string;
};

type Address = {
  address1: string;
  address2?: string;
  city: string;
  state: string;
  zipCode: string;
  countryCode: 'US';
};

export type CamsTrusteeFixture = {
  trusteeId: string;
  name: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  public: {
    address: Address;
    /** A trustee stored before CAMS-997 has one phone; one stored since has a typed list. */
    phone?: { number: string; extension?: string };
    phones?: TypedPhoneNumber[];
    email?: string;
    companyName?: string;
  };
  internal?: { address?: Address; phone?: { number: string }; email?: string };
  legacy?: { truIds: string[] };
};

export type Scenario = {
  id: string;
  title: string;
  /** The CAMS trustee, when the scenario has one. */
  cams?: CamsTrusteeFixture;
  /** TOD IDs whose TOD-only rows belong to this scenario. */
  todIds?: string[];
  /** Every difference the report should record for this scenario, and nothing else. */
  expected: ExpectedDifference[];
  /**
   * For a known gap: what the report records today instead of `expected`. The harness reports a
   * known gap only while the actual rows match this; any other mismatch fails.
   */
  knownGapActual?: ExpectedDifference[];
  /** Whether the run counts this CAMS trustee as compared. */
  compared?: boolean;
  /** The CAMS trustee's appointments. */
  camsAppointments?: CamsAppointmentFixture[];
};

export const TRUSTEE_ID_PREFIX = 'TDR-';

function address(
  address1: string,
  city: string,
  state: string,
  zipCode: string,
  address2?: string,
): Address {
  return { address1, ...(address2 ? { address2 } : {}), city, state, zipCode, countryCode: 'US' };
}

const springfield = (street: string, zip = '62701') => address(street, 'Springfield', 'IL', zip);

/** A merged trustee whose linked TOD records hold different public addresses, by TOD ID. */
function publicAddressDisagrees(
  todIds: string[],
  addressByTodId: Record<string, string>,
): ExpectedDifference {
  return {
    kind: 'tod-records-disagree',
    disagreeingFields: ['publicAddress'],
    todRecords: todIds.map((todId) => ({
      todId,
      values: { publicAddress: addressByTodId[todId] },
    })),
    todIds,
  };
}

function linked(
  id: string,
  firstName: string,
  lastName: string,
  todIds: string[],
  publicContact: CamsTrusteeFixture['public'],
  extra: Partial<CamsTrusteeFixture> = {},
): CamsTrusteeFixture {
  return {
    trusteeId: `${TRUSTEE_ID_PREFIX}${id}`,
    name: `${firstName} ${lastName}`,
    firstName,
    lastName,
    public: publicContact,
    legacy: { truIds: todIds },
    ...extra,
  };
}

const APPOINTED = '2015-03-01';

/** A CAMS appointment in the Southern District of New York (0208: divisions 081 and 087). */
function sdnyAppointment(
  chapter: string,
  appointmentType: string,
  change: Partial<CamsAppointmentFixture> = {},
): CamsAppointmentFixture {
  return {
    courtId: '0208',
    courtName: 'Southern District of New York',
    chapter,
    appointmentType,
    divisionCodes: ['081', '087'],
    status: 'active',
    appointedDate: APPOINTED,
    effectiveDate: APPOINTED,
    ...change,
  };
}

const ch7Panel = (change: Partial<CamsAppointmentFixture> = {}) =>
  sdnyAppointment('7', 'panel', change);
const ch13Standing = (change: Partial<CamsAppointmentFixture> = {}) =>
  sdnyAppointment('13', 'standing', change);
const identity = ({ courtId, chapter, appointmentType }: AppointmentIdentity) => ({
  courtId,
  chapter,
  appointmentType,
});

/** A trustee for an appointment scenario: its CAMS profile matches TOD ID `todId`'s row. */
function apptTrustee(scenarioId: string, firstName: string, lastName: string, todIds: string[]) {
  const id = todIds[0];
  return linked(scenarioId, firstName, lastName, todIds, {
    address: springfield(`${id}00 Appt St`),
    phone: { number: `217-555-01${id}` },
    email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com`,
  });
}

/** A trustee for a fax scenario: its CAMS profile, except fax, matches TOD ID `contactId`'s row. */
function faxTrustee(
  scenarioId: string,
  firstName: string,
  lastName: string,
  todIds: string[],
  fax?: string,
  contactId = todIds[0],
) {
  return linked(scenarioId, firstName, lastName, todIds, {
    address: springfield(`${contactId}00 Fax St`),
    phones: [
      { number: `217-555-01${contactId}`, type: 'office' },
      ...(fax ? [{ number: fax, type: 'fax' as const }] : []),
    ],
    email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com`,
  });
}

export const SCENARIOS: Scenario[] = [
  // ── Linked trustees whose profiles match ────────────────────────────────────
  {
    id: 'S01',
    title: 'Exact match reports nothing',
    cams: linked('S01', 'Avery', 'Exact', ['10'], {
      address: springfield('100 Main St'),
      phone: { number: '217-555-0110' },
      email: 'avery.exact@example.com',
    }),
    compared: true,
    expected: [],
  },
  {
    id: 'S02',
    title:
      'Formatting-only differences (padded and double-spaced values, phone punctuation, email case) are not reported',
    cams: linked('S02', 'Blake', 'Formatting', ['11'], {
      address: address('200 Oak Ave', 'Shelbyville', 'IL', '62565'),
      phone: { number: '217.555.0111' },
      email: 'blake.formatting@example.com',
    }),
    compared: true,
    expected: [],
  },
  {
    id: 'S03',
    title: 'Address line 2 and a separate ZIP_PLUS match the CAMS address',
    cams: linked('S03', 'Cameron', 'Suite', ['12'], {
      address: address('300 Elm Rd', 'Capital City', 'IL', '62702-1234', 'Suite 400'),
      phone: { number: '217-555-0112' },
      email: 'cameron.suite@example.com',
    }),
    compared: true,
    expected: [],
  },
  {
    id: 'S04',
    title: 'A ZIP with a leading zero and a ZIP_PLUS matches the formatted CAMS ZIP',
    cams: linked('S04', 'Dana', 'Zeroes', ['13'], {
      address: address('1 Harbor Way', 'Boston', 'MA', '02108-0001'),
      phone: { number: '617-555-0113' },
      email: 'dana.zeroes@example.com',
    }),
    compared: true,
    expected: [],
  },
  {
    id: 'S05',
    title: 'When only DISP_ON_WEB_A2 is y, the second address is the public one',
    cams: linked(
      'S05',
      'Emery',
      'Publictwo',
      ['14'],
      {
        address: address('401 Public Ave', 'Wilmington', 'DE', '19801', 'Suite 2'),
        phone: { number: '302-555-0114' },
        email: 'emery.publictwo@example.com',
      },
      { internal: { address: address('400 Private Rd', 'Dover', 'DE', '19901') } },
    ),
    compared: true,
    expected: [],
  },
  {
    id: 'S06',
    title: 'When both display flags are y, the first address stays public',
    cams: linked(
      'S06',
      'Finley',
      'Bothflags',
      ['15'],
      {
        address: address('500 First St', 'Madison', 'WI', '53703'),
        phone: { number: '608-555-0115' },
        email: 'finley.bothflags@example.com',
      },
      { internal: { address: address('502 Second St', 'Madison', 'WI', '53704') } },
    ),
    compared: true,
    expected: [],
  },
  {
    id: 'S07',
    title:
      'A TOD record with no name is compared as "Unknown", so a CAMS trustee with a real name gets a name difference',
    cams: {
      trusteeId: `${TRUSTEE_ID_PREFIX}S07`,
      name: 'Pat Noname',
      firstName: 'Pat',
      lastName: 'Noname',
      public: {
        address: address('600 Commerce Dr', 'Columbus', 'OH', '43215'),
        phone: { number: '614-555-0116' },
      },
      legacy: { truIds: ['16'] },
    },
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'name',
        camsValue: 'Pat Noname',
        todValue: 'Unknown',
        todIds: ['16'],
      },
    ],
  },
  {
    id: 'S08',
    title: 'A middle initial and a suffix in LAST_NAME match the CAMS name',
    cams: linked(
      'S08',
      'Mary',
      'Jones, Jr.',
      ['17'],
      {
        address: address('700 Maple Ln', 'Austin', 'TX', '78701'),
        phone: { number: '512-555-0117' },
        email: 'mary.jones@example.com',
      },
      { name: 'Mary K. Jones, Jr.', middleName: 'K.' },
    ),
    compared: true,
    expected: [],
  },
  {
    id: 'S09',
    title: 'Empty-string TOD columns match absent CAMS fields',
    cams: linked('S09', 'Gale', 'Blanks', ['18'], {
      address: address('800 Quiet Ct', 'Denver', 'CO', '80202'),
    }),
    compared: true,
    expected: [],
  },
  {
    id: 'S10',
    title:
      'A TOD phone with extension digits after the number matches the same number and extension in CAMS',
    cams: linked('S10', 'Harper', 'Extension', ['19'], {
      address: address('900 Dial Ave', 'Portland', 'OR', '97204'),
      phone: { number: '503-555-0119', extension: '204' },
      email: 'harper.extension@example.com',
    }),
    compared: true,
    expected: [],
    knownGapActual: [
      {
        kind: 'field',
        field: 'phone',
        camsValue: '503-555-0119',
        todValue: '503-555-0119 204',
        todIds: ['19'],
      },
    ],
  },
  {
    id: 'S11',
    title: 'An eleven-digit TOD phone with a country code matches the ten-digit CAMS phone',
    cams: linked('S11', 'Indigo', 'Country', ['20'], {
      address: address('1000 Coast Hwy', 'Seattle', 'WA', '98101'),
      phone: { number: '206-555-0120' },
      email: 'indigo.country@example.com',
    }),
    compared: true,
    expected: [],
  },

  // ── Linked trustees with one real difference each ───────────────────────────
  {
    id: 'S12',
    title: 'A different name is reported',
    cams: linked('S12', 'Robert', 'Brown', ['21'], {
      address: springfield('2100 Name St'),
      phone: { number: '217-555-0121' },
      email: 'robert.browne@example.com',
    }),
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'name',
        camsValue: 'Robert Brown',
        todValue: 'Robert Browne',
        todIds: ['21'],
      },
    ],
  },
  {
    id: 'S13',
    title: 'A different company name is reported',
    cams: linked('S13', 'Jamie', 'Firm', ['22'], {
      address: springfield('2200 Company St'),
      phone: { number: '217-555-0122' },
      email: 'jamie.firm@example.com',
      companyName: 'New Firm LLP',
    }),
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'companyName',
        camsValue: 'New Firm LLP',
        todValue: 'Old Firm LLP',
        todIds: ['22'],
      },
    ],
  },
  {
    id: 'S14',
    title: 'A different public address is reported',
    cams: linked('S14', 'Kai', 'Mover', ['23'], {
      address: springfield('501 Pine St'),
      phone: { number: '217-555-0123' },
      email: 'kai.mover@example.com',
    }),
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'publicAddress',
        camsValue: '501 Pine St\nSpringfield, IL 62701',
        todValue: '500 Pine St\nSpringfield, IL 62701',
        todIds: ['23'],
      },
    ],
  },
  {
    id: 'S15',
    title: 'A different internal address is reported',
    cams: linked(
      'S15',
      'Lane',
      'Backoffice',
      ['24'],
      {
        address: springfield('2400 Front St'),
        phone: { number: '217-555-0124' },
        email: 'lane.backoffice@example.com',
      },
      { internal: { address: springfield('601 Back St', '62703') } },
    ),
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'internalAddress',
        camsValue: '601 Back St\nSpringfield, IL 62703',
        todValue: '600 Back St\nSpringfield, IL 62703',
        todIds: ['24'],
      },
    ],
  },
  {
    id: 'S16',
    title: 'A different phone is reported',
    cams: linked('S16', 'Morgan', 'Caller', ['25'], {
      address: springfield('2500 Ring Rd'),
      phone: { number: '217-555-0199' },
      email: 'morgan.caller@example.com',
    }),
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'phone',
        camsValue: '217-555-0199',
        todValue: '217-555-0125',
        todIds: ['25'],
      },
    ],
  },
  {
    id: 'S17',
    title: 'A different email is reported',
    cams: linked('S17', 'Noel', 'Mailer', ['26'], {
      address: springfield('2600 Post Rd'),
      phone: { number: '217-555-0126' },
      email: 'noel.mailer@example.org',
    }),
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'email',
        camsValue: 'noel.mailer@example.org',
        todValue: 'noel.mailer@example.com',
        todIds: ['26'],
      },
    ],
  },

  // ── Links that only partly resolve ──────────────────────────────────────────
  {
    id: 'S18',
    title: 'A trustee linked to one existing and one missing TOD ID is compared, not CAMS only',
    cams: linked('S18', 'Oakley', 'Partial', ['27', '9998'], {
      address: springfield('2700 Half Way'),
      phone: { number: '217-555-0127' },
      email: 'oakley.partial@example.com',
    }),
    compared: true,
    expected: [],
  },
  {
    id: 'S19',
    title: 'A linked trustee with only inactive appointments is still compared',
    cams: linked('S19', 'Parker', 'Retired', ['28'], {
      address: springfield('2800 Rest Ave'),
      phone: { number: '217-555-0128' },
      email: 'parker.retired@example.com',
    }),
    compared: true,
    expected: [],
  },

  // ── TOD only ─────────────────────────────────────────────────────────────────
  {
    id: 'S20',
    title: 'An unlinked TOD trustee with an active appointment is TOD only',
    todIds: ['30'],
    expected: [{ kind: 'tod-only', trusteeName: 'Quinn Todonly', todIds: ['30'] }],
  },
  {
    id: 'S21',
    title: 'An unlinked TOD trustee with only inactive appointments is not reported',
    todIds: ['31'],
    expected: [],
  },
  {
    id: 'S22',
    title: 'An unlinked TOD trustee with no appointment rows is not reported',
    todIds: ['32'],
    expected: [],
  },
  {
    id: 'S23',
    title: 'The same person twice in TOD, neither record linked, is reported once per record',
    todIds: ['33', '34'],
    expected: [
      { kind: 'tod-only', trusteeName: 'Jordan Twin', todIds: ['33'] },
      { kind: 'tod-only', trusteeName: 'Jordan Twin', todIds: ['34'] },
    ],
  },
  {
    id: 'S24',
    title:
      'An unlinked TOD record for a person CAMS links to another record is TOD only; the linked one matches',
    cams: linked('S24', 'Casey', 'Namesake', ['36'], {
      address: springfield('3500 Same St'),
      phone: { number: '217-555-0135' },
      email: 'casey.namesake@example.com',
    }),
    todIds: ['35'],
    compared: true,
    expected: [{ kind: 'tod-only', trusteeName: 'Casey Namesake', todIds: ['35'] }],
  },
  {
    id: 'S25',
    title: "An unlinked TOD trustee active through a converted-case ('O') appointment is TOD only",
    todIds: ['37'],
    expected: [{ kind: 'tod-only', trusteeName: 'Tatum Converted', todIds: ['37'] }],
  },
  {
    id: 'S40',
    title: "An unlinked TOD trustee whose only status is inactive chapter 11 ('9') is not reported",
    todIds: ['50'],
    expected: [],
  },
  {
    id: 'S43',
    title: "An unlinked TOD trustee active through chapter 13 standing ('1') is TOD only",
    todIds: ['53'],
    expected: [{ kind: 'tod-only', trusteeName: 'Jade Standing', todIds: ['53'] }],
  },
  {
    id: 'S44',
    title: "An unlinked TOD trustee active through chapter 12 case-by-case ('2') is TOD only",
    todIds: ['54'],
    expected: [{ kind: 'tod-only', trusteeName: 'Kit Casebycase', todIds: ['54'] }],
  },
  {
    id: 'S41',
    title: 'An unlinked TOD trustee whose only status is empty is flagged for review as TOD only',
    todIds: ['51'],
    expected: [
      { kind: 'tod-only', trusteeName: 'Hale Emptystatus', todIds: ['51'], todStatusMissing: true },
    ],
  },

  // ── Merged trustees ──────────────────────────────────────────────────────────
  {
    id: 'S26',
    title:
      'A trustee merged from TOD records on different pages, holding the most complete record, is compared once with no profile difference; its records are listed as disagreeing',
    cams: linked('S26', 'Uma', 'Merged', ['40', '500'], {
      address: address('4000 Merge St', 'Springfield', 'IL', '62701-4000', 'Floor 3'),
      phone: { number: '217-555-0140' },
      email: 'uma.merged@example.com',
    }),
    compared: true,
    expected: [
      publicAddressDisagrees(['40', '500'], {
        '40': '4000 Merge St\nSpringfield, IL 62701',
        '500': '4000 Merge St\nFloor 3\nSpringfield, IL 62701-4000',
      }),
    ],
  },
  {
    id: 'S27',
    title:
      'A trustee merged across pages that holds the less complete record matches that record, so only the disagreeing records are listed',
    // A clean load keeps the record read last (501). CAMS holds 41 here to stand for any other way
    // a merged trustee ends up with an earlier record's contact, such as a TOD ID linked to the
    // trustee after the load or a contact edited back in CAMS: the report must handle it either way.
    cams: linked('S27', 'Vale', 'Pageorder', ['41', '501'], {
      address: springfield('4100 Merge St'),
      phone: { number: '217-555-0141' },
      email: 'vale.pageorder@example.com',
    }),
    compared: true,
    expected: [
      publicAddressDisagrees(['41', '501'], {
        '41': '4100 Merge St\nSpringfield, IL 62701',
        '501': '4100 Merge St\nFloor 4\nSpringfield, IL 62701-4100',
      }),
    ],
  },
  {
    id: 'S28',
    title:
      'A trustee merged from two records on the same page, holding the more complete one, has no profile difference; its records are listed as disagreeing',
    cams: linked('S28', 'Wren', 'Samepage', ['42', '43'], {
      address: address('4200 Merge St', 'Springfield', 'IL', '62701-4200', 'Floor 2'),
      phone: { number: '217-555-0142' },
      email: 'wren.samepage@example.com',
    }),
    compared: true,
    expected: [
      publicAddressDisagrees(['42', '43'], {
        '42': '4200 Merge St\nSpringfield, IL 62701',
        '43': '4200 Merge St\nFloor 2\nSpringfield, IL 62701-4200',
      }),
    ],
  },

  {
    id: 'S42',
    title:
      'A trustee merged from three TOD records, two of them on page 2, holding the most complete one, has no profile difference; its records are listed as disagreeing',
    cams: linked('S42', 'Iris', 'Triple', ['52', '502', '503'], {
      address: address('5200 Merge St', 'Springfield', 'IL', '62701-5200', 'Floor 5'),
      phone: { number: '217-555-0152' },
      email: 'iris.triple@example.com',
    }),
    compared: true,
    expected: [
      publicAddressDisagrees(['52', '502', '503'], {
        '52': '5200 Merge St\nSpringfield, IL 62701',
        '502': '5200 Merge St\nFloor 5\nSpringfield, IL 62701',
        '503': '5200 Merge St\nFloor 5\nSpringfield, IL 62701-5200',
      }),
    ],
  },

  {
    id: 'S74',
    title:
      "A merged trustee holding the later record's public contact and the earlier record's internal address matches, so only the disagreeing email is listed",
    // What a clean load leaves: 506, read last, has no A2 address, so the merge kept 55's
    // internal contact while taking 506's public contact.
    cams: linked(
      'S74',
      'Lark',
      'Mixed',
      ['55', '506'],
      {
        address: springfield('5500 Merge St'),
        phone: { number: '217-555-0156' },
        email: 'lark.mixed@example.com',
      },
      { internal: { address: springfield('5501 Back St', '62702') } },
    ),
    compared: true,
    expected: [
      {
        kind: 'tod-records-disagree',
        disagreeingFields: ['email'],
        todRecords: [
          { todId: '55', values: { email: 'lark.old@example.com' } },
          { todId: '506', values: { email: 'lark.mixed@example.com' } },
        ],
        todIds: ['55', '506'],
      },
    ],
  },
  {
    id: 'S75',
    title:
      'An edit to one of two records that matched CAMS is not a profile difference, because the untouched record still matches, but the records are listed as disagreeing',
    cams: linked('S75', 'Moss', 'Twin', ['57', '58'], {
      address: springfield('5700 Twin St'),
      phone: { number: '217-555-0157' },
      email: 'moss.twin@example.com',
    }),
    compared: true,
    expected: [
      {
        kind: 'tod-records-disagree',
        disagreeingFields: ['email'],
        todRecords: [
          { todId: '57', values: { email: 'moss.twin@example.com' } },
          { todId: '58', values: { email: 'moss.edited@example.com' } },
        ],
        todIds: ['57', '58'],
      },
    ],
  },
  {
    id: 'S76',
    title:
      'A trustee with a Chapter 7 record and a Subchapter V record holding different offices matches the one CAMS holds, and the records are listed as disagreeing',
    cams: linked('S76', 'Nell', 'Twooffice', ['59', '507'], {
      address: springfield('5070 Subv Ave'),
      phone: { number: '217-555-0177' },
      email: 'nell.twooffice@example.com',
    }),
    compared: true,
    expected: [
      {
        kind: 'tod-records-disagree',
        disagreeingFields: ['publicAddress', 'phone'],
        todRecords: [
          {
            todId: '59',
            values: {
              publicAddress: '5900 Panel St\nSpringfield, IL 62701',
              phone: '217-555-0159',
            },
          },
          {
            todId: '507',
            values: {
              publicAddress: '5070 Subv Ave\nSpringfield, IL 62701',
              phone: '217-555-0177',
            },
          },
        ],
        todIds: ['59', '507'],
      },
    ],
  },

  // ── Results written from TOD page 2 ──────────────────────────────────────────
  {
    id: 'S46',
    title: 'An unlinked active TOD trustee that is only on page 2 is TOD only',
    todIds: ['504'],
    expected: [{ kind: 'tod-only', trusteeName: 'Rowan Latepage', todIds: ['504'] }],
  },
  {
    id: 'S47',
    title: 'A field difference for a trustee linked to one TOD record on page 2 is reported',
    cams: linked('S47', 'Sage', 'Pagetwo', ['505'], {
      address: springfield('5050 Second Pg'),
      phone: { number: '217-555-0155' },
      email: 'sage.pagetwo@example.org',
    }),
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'email',
        camsValue: 'sage.pagetwo@example.org',
        todValue: 'sage.pagetwo@example.com',
        todIds: ['505'],
      },
    ],
  },

  // ── Shapes from the ATS_SUB profile ──────────────────────────────────────────
  {
    id: 'S34',
    title: "When both display flags are 'N', the first address stays public and A2 is internal",
    cams: linked(
      'S34',
      'Ash',
      'Bothno',
      ['44'],
      {
        address: springfield('4400 Usual St'),
        phone: { number: '217-555-0144' },
        email: 'ash.bothno@example.com',
      },
      { internal: { address: springfield('4401 Back Ln', '62704') } },
    ),
    compared: true,
    expected: [],
  },
  {
    id: 'S35',
    title: "When DISP_ON_WEB is missing and DISP_ON_WEB_A2 is 'Y', the second address is public",
    cams: linked(
      'S35',
      'Bay',
      'Nullflag',
      ['45'],
      {
        address: springfield('4501 Web Ave', '62705'),
        phone: { number: '217-555-0145' },
        email: 'bay.nullflag@example.com',
      },
      { internal: { address: springfield('4500 Home St') } },
    ),
    compared: true,
    expected: [],
  },
  {
    id: 'S36',
    title: 'A TOD trustee with no address matches the empty CAMS address the migration wrote',
    cams: linked('S36', 'Cove', 'Noaddress', ['46'], {
      address: address('', '', '', ''),
      phone: { number: '217-555-0146' },
      email: 'cove.noaddress@example.com',
    }),
    compared: true,
    expected: [],
  },
  {
    id: 'S37',
    title: 'When the public address has no state, the state comes from the second address',
    cams: linked(
      'S37',
      'Dell',
      'Stateless',
      ['47'],
      {
        address: address('4700 Lake Rd', 'Madison', 'WI', '53703'),
        phone: { number: '608-555-0147' },
        email: 'dell.stateless@example.com',
      },
      { internal: { address: address('4701 Shore Dr', 'Madison', 'WI', '53704') } },
    ),
    compared: true,
    expected: [],
  },
  {
    id: 'S38',
    title: 'A ZIP_PLUS that is not four digits is dropped, matching a five-digit CAMS ZIP',
    cams: linked('S38', 'Eden', 'Shortplus', ['48'], {
      address: springfield('4800 Plus Ct'),
      phone: { number: '217-555-0148' },
      email: 'eden.shortplus@example.com',
    }),
    compared: true,
    expected: [],
  },
  {
    id: 'S39',
    title: 'A TOD phone with punctuation and no digits matches a CAMS trustee with no phone',
    cams: linked('S39', 'Fern', 'Nodigits', ['49'], {
      address: springfield('4900 Mute Rd'),
      email: 'fern.nodigits@example.com',
    }),
    compared: true,
    expected: [],
  },

  // ── Appointments (Slice 2) ───────────────────────────────────────────────────
  {
    id: 'S48',
    title:
      'An appointment that matches TOD in district, chapter, type, status and dates reports nothing',
    cams: apptTrustee('S48', 'Ada', 'Apptexact', ['60']),
    camsAppointments: [ch7Panel()],
    compared: true,
    expected: [],
  },
  {
    id: 'S49',
    title:
      'A TOD appointment with no CAMS appointment of the same district, chapter and type is in TOD only',
    cams: apptTrustee('S49', 'Bram', 'Apptodonly', ['61']),
    camsAppointments: [ch7Panel()],
    compared: true,
    expected: [
      { kind: 'appointment-tod-only', appointment: identity(ch13Standing()), todIds: ['61'] },
    ],
  },
  {
    id: 'S50',
    title:
      'A CAMS appointment with no TOD appointment of the same district, chapter and type is in CAMS only',
    cams: apptTrustee('S50', 'Cleo', 'Apptcamsonly', ['62']),
    camsAppointments: [ch7Panel(), ch13Standing()],
    compared: true,
    expected: [
      { kind: 'appointment-cams-only', appointment: identity(ch13Standing()), todIds: ['62'] },
    ],
  },
  {
    id: 'S51',
    title:
      'A panel appointment that is off panel in CAMS is one appointment in TOD only and one in CAMS only',
    cams: apptTrustee('S51', 'Dov', 'Appttype', ['63']),
    camsAppointments: [ch7Panel({ appointmentType: 'off-panel', status: 'resigned' })],
    compared: true,
    expected: [
      { kind: 'appointment-tod-only', appointment: identity(ch7Panel()), todIds: ['63'] },
      {
        kind: 'appointment-cams-only',
        appointment: identity(ch7Panel({ appointmentType: 'off-panel' })),
        todIds: ['63'],
      },
    ],
  },
  {
    id: 'S52',
    title: 'A different appointment status is reported',
    cams: apptTrustee('S52', 'Esme', 'Apptstatus', ['64']),
    camsAppointments: [ch7Panel({ status: 'voluntarily-suspended' })],
    compared: true,
    expected: [
      {
        kind: 'appointment-field',
        field: 'status',
        appointment: identity(ch7Panel()),
        camsValue: 'voluntarily-suspended',
        todValue: 'active',
        todIds: ['64'],
      },
    ],
  },
  {
    id: 'S53',
    title: 'A different appointed date is reported',
    cams: apptTrustee('S53', 'Finn', 'Apptappointed', ['65']),
    camsAppointments: [ch7Panel({ appointedDate: '2016-04-02' })],
    compared: true,
    expected: [
      {
        kind: 'appointment-field',
        field: 'appointedDate',
        appointment: identity(ch7Panel()),
        camsValue: '2016-04-02',
        todValue: APPOINTED,
        todIds: ['65'],
      },
    ],
  },
  {
    id: 'S54',
    title: 'A different status effective date is reported',
    cams: apptTrustee('S54', 'Gia', 'Appteffective', ['66']),
    camsAppointments: [ch7Panel({ effectiveDate: '2020-01-15' })],
    compared: true,
    expected: [
      {
        kind: 'appointment-field',
        field: 'effectiveDate',
        appointment: identity(ch7Panel()),
        camsValue: '2020-01-15',
        todValue: APPOINTED,
        todIds: ['66'],
      },
    ],
  },
  {
    id: 'S55',
    title:
      'A CAMS appointment covering only some of its district divisions is noted, not counted as a difference',
    cams: apptTrustee('S55', 'Hugo', 'Apptnarrowed', ['67']),
    camsAppointments: [ch7Panel({ divisionCodes: ['081'] })],
    compared: true,
    expected: [
      {
        kind: 'appointment-divisions-narrowed',
        appointment: identity(ch7Panel()),
        camsValue: '081',
        todValue: '081, 087',
        todIds: ['67'],
      },
    ],
  },
  {
    id: 'S56',
    title:
      'A TOD appointment the load could not translate is listed as not translated, not as in TOD only',
    cams: apptTrustee('S56', 'Iris', 'Apptuntranslated', ['68']),
    camsAppointments: [ch7Panel()],
    compared: true,
    expected: [
      {
        kind: 'tod-appointment-not-translated',
        todAppointment: { district: 'Nowhere', state: 'Atlantis', chapter: '13', status: 'S' },
        todIds: ['68'],
      },
    ],
  },
  {
    id: 'S57',
    title:
      'A trustee merged from two TOD records is compared with both, keeping the first appointment per key in truIds order',
    cams: apptTrustee('S57', 'Jude', 'Apptmerged', ['69', '70']),
    camsAppointments: [
      ch7Panel({ appointedDate: '2019-01-01', effectiveDate: '2019-01-01' }),
      ch13Standing(),
    ],
    compared: true,
    expected: [],
  },

  // ── Fax (CAMS-998) ───────────────────────────────────────────────────────────
  {
    id: 'S77',
    title: 'A different fax number is reported',
    cams: faxTrustee('S77', 'Arlo', 'Faxdiffers', ['80'], '312-555-0100'),
    compared: true,
    expected: [
      {
        kind: 'field',
        field: 'fax',
        camsValue: '312-555-0100',
        todValue: '312-555-0180',
        todIds: ['80'],
      },
    ],
  },
  {
    id: 'S78',
    title: 'A fax number that only CAMS has is reported',
    cams: faxTrustee('S78', 'Bryn', 'Faxcamsonly', ['81'], '312-555-0181'),
    compared: true,
    expected: [{ kind: 'field', field: 'fax', camsValue: '312-555-0181', todIds: ['81'] }],
  },
  {
    id: 'S79',
    title: 'A fax number that only TOD has is reported',
    cams: faxTrustee('S79', 'Cleo', 'Faxtodonly', ['82']),
    compared: true,
    expected: [{ kind: 'field', field: 'fax', todValue: '312-555-0182', todIds: ['82'] }],
  },
  {
    id: 'S80',
    title: 'A TOD fax number written with parentheses matches the same number in CAMS',
    cams: faxTrustee('S80', 'Dale', 'Faxformat', ['83'], '312-555-0183'),
    compared: true,
    expected: [],
  },
  {
    id: 'S81',
    title: 'A TOD fax number written with no punctuation matches the same number in CAMS',
    cams: faxTrustee('S81', 'Ezra', 'Faxplain', ['84'], '312-555-0184'),
    compared: true,
    expected: [],
  },
  {
    id: 'S82',
    title: 'An eleven-digit TOD fax number with a leading 1 matches the ten-digit CAMS number',
    cams: faxTrustee('S82', 'Faye', 'Faxleadingone', ['85'], '312-555-0185'),
    compared: true,
    expected: [],
  },
  {
    id: 'S83',
    title: 'A TOD fax number of all zeros counts as none, so it matches a CAMS trustee with no fax',
    cams: faxTrustee('S83', 'Greer', 'Faxzeros', ['86']),
    compared: true,
    expected: [],
  },
  {
    id: 'S84',
    title: 'A TOD fax number with too few digits counts as none',
    cams: faxTrustee('S84', 'Hollis', 'Faxshort', ['87']),
    compared: true,
    expected: [],
  },
  {
    id: 'S85',
    title: 'A TOD fax number with extra digits counts as none; it is not shortened to ten',
    cams: faxTrustee('S85', 'Ira', 'Faxextra', ['88']),
    compared: true,
    expected: [],
  },
  {
    id: 'S86',
    title:
      'A merged trustee whose profile and fax match one TOD record has no difference, and the records are listed as disagreeing',
    cams: faxTrustee('S86', 'Joss', 'Faxoffices', ['89', '90'], '312-555-0190', '90'),
    compared: true,
    expected: [
      {
        kind: 'tod-records-disagree',
        disagreeingFields: ['publicAddress', 'phone', 'fax'],
        todRecords: [
          {
            todId: '89',
            values: {
              publicAddress: '8900 Fax St\nSpringfield, IL 62701',
              phone: '217-555-0189',
              fax: '312-555-0189',
            },
          },
          {
            todId: '90',
            values: {
              publicAddress: '9000 Fax St\nSpringfield, IL 62701',
              phone: '217-555-0190',
              fax: '312-555-0190',
            },
          },
        ],
        todIds: ['89', '90'],
      },
    ],
  },
  {
    id: 'S87',
    title:
      "When two TOD records match CAMS equally well except for fax, the one with CAMS's fax is compared",
    cams: faxTrustee('S87', 'Kerry', 'Faxtie', ['91', '92'], '312-555-0192'),
    compared: true,
    expected: [
      {
        kind: 'tod-records-disagree',
        disagreeingFields: ['fax'],
        todRecords: [
          { todId: '91', values: { fax: '312-555-0191' } },
          { todId: '92', values: { fax: '312-555-0192' } },
        ],
        todIds: ['91', '92'],
      },
    ],
  },
  {
    id: 'S88',
    title:
      'A CAMS trustee with no fax is not matched to a TOD record for having none, so the missing number is reported',
    cams: faxTrustee('S88', 'Lane', 'Faxmissing', ['93', '94']),
    compared: true,
    expected: [{ kind: 'field', field: 'fax', todValue: '312-555-0193', todIds: ['93', '94'] }],
  },

  // ── CAMS only ────────────────────────────────────────────────────────────────
  {
    id: 'S29',
    title: 'A CAMS-native trustee with no TOD IDs is CAMS only',
    cams: {
      trusteeId: `${TRUSTEE_ID_PREFIX}S29`,
      name: 'Xen Native',
      firstName: 'Xen',
      lastName: 'Native',
      public: { address: springfield('2900 New Rd') },
    },
    expected: [{ kind: 'cams-only', todIds: [] }],
  },
  {
    id: 'S30',
    title: 'A trustee whose only TOD ID no longer exists is CAMS only',
    cams: linked('S30', 'Yael', 'Gone', ['9999'], { address: springfield('3000 Gone Rd') }),
    expected: [{ kind: 'cams-only', todIds: ['9999'] }],
  },
  {
    id: 'S31',
    title:
      'A trustee whose only TOD ID is not a number is CAMS only (defensive: none in CAMS today)',
    cams: linked('S31', 'Zane', 'Malformed', ['not-a-number'], {
      address: springfield('3100 Odd Rd'),
    }),
    expected: [{ kind: 'cams-only', todIds: ['not-a-number'] }],
  },
];

export type ExpectedCause =
  | { type: 'changed-in-cams' | 'created-in-cams'; updatedBy: string; updatedOn: string }
  | { type: 'since-load' };

/** Kinds of row that carry a cause. The others exist only in TOD, so nothing in CAMS explains them. */
const KINDS_WITH_CAUSE: ExpectedDifference['kind'][] = [
  'field',
  'cams-only',
  'appointment-cams-only',
  'appointment-field',
  'appointment-divisions-narrowed',
];
export const hasCause = (kind: ExpectedDifference['kind']) => KINDS_WITH_CAUSE.includes(kind);

export const HARNESS_EDITOR = { id: 'harness-editor', name: 'Casey Clerk' };
const SYSTEM_USER = { id: 'SYSTEM', name: 'SYSTEM' };
export const EDITED_ON = '2026-11-25T15:30:00.000Z';
/** Before CAMS sent trustee change notification emails (2026-07-08). */
const EDITED_BEFORE_EMAILS_ON = '2026-05-15T15:30:00.000Z';

/** A trustee history document for a scenario's CAMS trustee; the harness adds its trusteeId. */
export type HistoryFixture = {
  documentType: 'AUDIT_NAME' | 'AUDIT_PUBLIC_CONTACT' | 'AUDIT_APPOINTMENT';
  /** AUDIT_APPOINTMENT only: which of the scenario's appointments (chapter and type). */
  appointment?: { chapter: string; appointmentType: string };
  before?: unknown;
  after?: unknown;
  updatedBy: { id: string; name: string };
  /** When the edit was made. Defaults to EDITED_ON. */
  updatedOn?: string;
};

/**
 * Trustee history for the cause scenarios, on a scenario above that already has the difference
 * (so no TOD rows are added), and the cause the report should give that scenario's rows.
 * Rows of those scenarios not named in `causes` read since-load.
 */
export type CauseScenario = {
  id: string;
  title: string;
  /** The scenario above whose trustee gets the history. */
  scenarioId: string;
  history: HistoryFixture[];
  causes: { kind: ExpectedDifference['kind']; field?: string; cause: ExpectedCause }[];
};

const scenarioCams = (id: string) => SCENARIOS.find((scenario) => scenario.id === id)!.cams!;
const changedByEditor = (updatedOn = EDITED_ON): ExpectedCause => ({
  type: 'changed-in-cams',
  updatedBy: HARNESS_EDITOR.name,
  updatedOn,
});

export const CAUSE_SCENARIOS: CauseScenario[] = [
  {
    id: 'S61',
    title: 'A user changed the phone that differs: changed in CAMS, naming the user and date',
    scenarioId: 'S16',
    history: [
      {
        documentType: 'AUDIT_PUBLIC_CONTACT',
        before: { ...scenarioCams('S16').public, phone: { number: '217-555-0125' } },
        after: scenarioCams('S16').public,
        updatedBy: HARNESS_EDITOR,
      },
    ],
    causes: [{ kind: 'field', field: 'phone', cause: changedByEditor() }],
  },
  {
    id: 'S62',
    title:
      'A user changed only the email, so the differing address is not blamed on that edit: since load',
    scenarioId: 'S14',
    history: [
      {
        documentType: 'AUDIT_PUBLIC_CONTACT',
        before: { ...scenarioCams('S14').public, email: 'kai.m@example.com' },
        after: scenarioCams('S14').public,
        updatedBy: HARNESS_EDITOR,
      },
    ],
    causes: [{ kind: 'field', field: 'publicAddress', cause: { type: 'since-load' } }],
  },
  {
    id: 'S63',
    title: 'The only edit to the differing email was made by the system: since load',
    scenarioId: 'S17',
    history: [
      {
        documentType: 'AUDIT_PUBLIC_CONTACT',
        before: { ...scenarioCams('S17').public, email: 'noel.mailer@example.com' },
        after: scenarioCams('S17').public,
        updatedBy: SYSTEM_USER,
      },
    ],
    causes: [{ kind: 'field', field: 'email', cause: { type: 'since-load' } }],
  },
  {
    id: 'S64',
    title: 'A user changed the status of the appointment whose status differs: changed in CAMS',
    scenarioId: 'S52',
    history: [
      {
        documentType: 'AUDIT_APPOINTMENT',
        appointment: { chapter: '7', appointmentType: 'panel' },
        before: ch7Panel(),
        after: ch7Panel({ status: 'voluntarily-suspended' }),
        updatedBy: HARNESS_EDITOR,
      },
    ],
    causes: [{ kind: 'appointment-field', field: 'status', cause: changedByEditor() }],
  },
  {
    id: 'S65',
    title: 'A user created the trustee that is in CAMS only: created in CAMS',
    scenarioId: 'S29',
    history: [{ documentType: 'AUDIT_NAME', after: 'Xen Native', updatedBy: HARNESS_EDITOR }],
    causes: [
      {
        kind: 'cams-only',
        cause: { type: 'created-in-cams', updatedBy: HARNESS_EDITOR.name, updatedOn: EDITED_ON },
      },
    ],
  },
  {
    id: 'S68',
    title:
      'A user changed the company name that differs in May 2026: changed in CAMS, naming the user and date',
    scenarioId: 'S13',
    history: [
      {
        documentType: 'AUDIT_PUBLIC_CONTACT',
        before: { ...scenarioCams('S13').public, companyName: 'Old Firm LLP' },
        after: scenarioCams('S13').public,
        updatedBy: HARNESS_EDITOR,
        updatedOn: EDITED_BEFORE_EMAILS_ON,
      },
    ],
    causes: [
      { kind: 'field', field: 'companyName', cause: changedByEditor(EDITED_BEFORE_EMAILS_ON) },
    ],
  },
];

export type EmailOutcome =
  | 'sent'
  | 'failed'
  | 'no-record'
  | 'before-emails'
  | 'older-than-records'
  | 'no-email-for-new-trustees'
  | 'no-email-for-internal-contact-changes';

/**
 * The notification email outcome of the rows a cause scenario names. The harness has no Log
 * Analytics workspace, so the run cannot read email records: only the outcomes that need none
 * are given, and rows whose outcome needs the records carry none. Every row not named here,
 * including every since-load row, carries none.
 */
export type EmailOutcomeScenario = {
  id: string;
  title: string;
  /** The cause scenarios whose named rows this checks. */
  causeScenarioIds: string[];
  /** The outcome each of those rows carries; absent for none. */
  emailOutcome?: EmailOutcome;
};

export const EMAIL_OUTCOME_SCENARIOS: EmailOutcomeScenario[] = [
  {
    id: 'S69',
    title: 'The May 2026 change (S68) came before CAMS sent notification emails: before emails',
    causeScenarioIds: ['S68'],
    emailOutcome: 'before-emails',
  },
  {
    id: 'S70',
    title: 'The trustee a user created in CAMS (S65): no email is sent for new trustees',
    causeScenarioIds: ['S65'],
    emailOutcome: 'no-email-for-new-trustees',
  },
  {
    id: 'S71',
    title:
      'With no log workspace the run records that email records were not available, and the November 2026 changes (S61, S64) have no outcome',
    causeScenarioIds: ['S61', 'S64'],
  },
];

/** Rows by email outcome, as the run summary counts them; rows without one are not counted. */
function emailOutcomeCounts(): Record<EmailOutcome, number> {
  const counts: Record<EmailOutcome, number> = {
    sent: 0,
    failed: 0,
    'no-record': 0,
    'before-emails': 0,
    'older-than-records': 0,
    'no-email-for-new-trustees': 0,
    'no-email-for-internal-contact-changes': 0,
  };
  for (const { causeScenarioIds, emailOutcome } of EMAIL_OUTCOME_SCENARIOS) {
    if (!emailOutcome) continue;
    counts[emailOutcome] += CAUSE_SCENARIOS.filter(({ id }) =>
      causeScenarioIds.includes(id),
    ).flatMap(({ causes }) => causes).length;
  }
  return counts;
}

/** The rows whose cause is changed or created in CAMS, from the cause scenarios. */
const changedOrCreatedCount = () =>
  CAUSE_SCENARIOS.flatMap(({ causes }) => causes).filter(({ cause }) => cause.type !== 'since-load')
    .length;

/** The TOD IDs of the trustees the report compares. */
export function comparedTodIds(): string[] {
  return SCENARIOS.filter((scenario) => scenario.compared).flatMap(
    (scenario) => scenario.cams?.legacy?.truIds ?? [],
  );
}

/**
 * The run summary the scenarios add up to. With `knownGaps`, the summary the report produces
 * today, using each known gap's `knownGapActual` in place of `expected`.
 *
 * @param rowsWithoutDistrict - compared trustees' CHAPTER_DETAILS rows with no district, counted
 * in ATS_INT. The Slice 1 rows (02-seed-chapter-details.sql) have none, so the load could not
 * translate them. Other untranslated rows are declared in their scenario's expected rows.
 */
export function expectedSummary(rowsWithoutDistrict: number, knownGaps = false) {
  const all = SCENARIOS.flatMap((scenario) =>
    knownGaps ? (scenario.knownGapActual ?? scenario.expected) : scenario.expected,
  );
  const fieldDifferencesByField: Record<Field, number> = {
    name: 0,
    companyName: 0,
    publicAddress: 0,
    internalAddress: 0,
    phone: 0,
    fax: 0,
    email: 0,
  };
  const appointmentFieldDifferencesByField: Record<AppointmentField, number> = {
    status: 0,
    appointedDate: 0,
    effectiveDate: 0,
  };
  for (const difference of all) {
    if (difference.kind === 'field') fieldDifferencesByField[difference.field]++;
    if (difference.kind === 'appointment-field') {
      appointmentFieldDifferencesByField[difference.field]++;
    }
  }
  const count = (kind: ExpectedDifference['kind']) =>
    all.filter((difference) => difference.kind === kind).length;
  return {
    trusteesCompared: SCENARIOS.filter((scenario) => scenario.compared).length,
    todOnly: all.filter((difference) => difference.kind === 'tod-only').length,
    todOnlyStatusMissing: all.filter(
      (difference) => difference.kind === 'tod-only' && difference.todStatusMissing,
    ).length,
    camsOnly: all.filter((difference) => difference.kind === 'cams-only').length,
    fieldDifferences: all.filter((difference) => difference.kind === 'field').length,
    fieldDifferencesByField,
    appointmentsTodOnly: count('appointment-tod-only'),
    appointmentsCamsOnly: count('appointment-cams-only'),
    appointmentFieldDifferences: count('appointment-field'),
    appointmentFieldDifferencesByField,
    appointmentsDivisionsNarrowed: count('appointment-divisions-narrowed'),
    todAppointmentsNotTranslated: rowsWithoutDistrict + count('tod-appointment-not-translated'),
    todRecordsDisagree: count('tod-records-disagree'),
    changedOrCreatedInCams: changedOrCreatedCount(),
    differedSinceLoad: all.filter(({ kind }) => hasCause(kind)).length - changedOrCreatedCount(),
    emailOutcomes: emailOutcomeCounts(),
  };
}

/** TOD IDs 200-299 (03-seed-filler.sql): read by the report, reported nowhere. */
export const FILLER_TOD_IDS = Array.from({ length: 100 }, (_, index) => String(200 + index));

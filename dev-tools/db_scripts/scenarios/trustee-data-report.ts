/**
 * Scenario: trustee-data-report
 * Databases: TOD (ATS: TRUSTEES, CHAPTER_DETAILS) and cams (trustees)
 *
 * Seeds linked CAMS and TOD trustees so the Admin → Trustee Data Report shows every kind of
 * result. The cases and their data come from the integration harness
 * (test/integration/trustee-data-report, scenario IDs in brackets), moved into the reserved TOD
 * ID range (lib/tod-seed-ids.ts) with the harness ID as the last digits. All data is invented.
 *
 * Expected results from these trustees alone (other TOD and CAMS trustees in the environment add
 * to the counts):
 *   - 21 trustees compared: 1 exact match [S01], 5 merged from two TOD records with no profile
 *     difference (one [S57]; one holding the less complete record's contact [S27]; one holding
 *     the later record's public contact and the earlier's internal address [S74]; one whose
 *     second record was edited in TOD [S75]; one with a record per chapter, each with its own
 *     office [S76]), 1 whose street is on one line in TOD (joined by a comma) and on two in CAMS,
 *     which is not a difference, and 6 that each differ in one field: name [S12], company name
 *     [S13], public address [S14], internal address [S15], phone [S16], email [S17]. The other 8
 *     are fax cases (CAMS-998): 4 fax differences, with a number in both [S77], only in CAMS [S78]
 *     and only in TOD ([S79] and fax-load-tied); and 4 with none, where TOD's fax has a leading 1
 *     [S82], is all zeros [S83], matches CAMS on one of two TOD records [S87], or is missing from
 *     the closest of two TOD records (fax-load-closest-none)
 *   - 10 profile differences in all: the 6 above and the 4 fax differences
 *   - 6 trustees whose linked TOD records disagree (a finding about TOD alone): email [S74],
 *     email [S75], public address and phone [S76], fax [S87], fax (fax-load-tied), email
 *     (fax-load-closest-none)
 *   - 3 in TOD only: active [S20], active only through 12CBC status 2 [S44], and an empty status,
 *     flagged "Status missing, needs review" [S41]
 *   - 1 in CAMS only: a CAMS trustee whose TOD ID does not exist in TOD
 *
 * Fax is compared only when the feature flag trustee-public-office-fax is on. With it off, the 4 fax
 * differences and the 2 fax disagreements are not reported: 6 profile differences, 4 trustees
 * whose records disagree and 9 rows that differed since load. The seed writes TRUSTEES.FAX, so the
 * environment's TOD must have that column.
 *
 * Fax load (LOAD-TOD-FAX-NUMBERS, docs/operations/load-tod-fax-numbers.md): run after this seed, it
 * loads fax-tod-only's number and lists fax-load-tied and fax-load-closest-none for review.
 * fax-unusable is counted as unusable, and trustees with a CAMS fax are left alone. fax-leading-one
 * gets a history entry by "TOD fax load": it holds the TOD number with no history saying who added
 * it, which looks like a load that could not write its history. Once the load has run, the report
 * no longer lists fax-tod-only's fax difference. Seeding again removes the loaded number but not
 * its history entry, so the next load lists fax-tod-only for review; unseed first to start over.
 *
 * Appointments (Slice 2), all in the Southern District of New York (0208, divisions 081, 084 and
 * 087 per the courts reference data), one case per linked trustee:
 *   - exact-match: chapter 7 panel matches exactly; chapter 13 standing covers only division 081
 *     in CAMS, so it is noted as "divisions narrowed in CAMS" (a finding, not a difference)
 *   - name: chapter 7 matches; chapter 13 standing is in TOD only
 *   - company: chapter 13 standing is in CAMS only; its TOD row has a district the load cannot
 *     map, so it counts as 1 TOD appointment not translated
 *   - public-address: chapter 7 panel in TOD is off-panel in CAMS, so one appointment in TOD only
 *     and one in CAMS only
 *   - internal-address, phone, email: chapter 7 panel differs in status, appointed date and
 *     status effective date respectively
 *   - merged [S57]: linked to two TOD records that both have chapter 7 panel. CAMS holds the
 *     first's (in truIds order), as the load kept it, so nothing is reported; comparing with the
 *     second's would report status and both dates. Chapter 13 standing comes from the second.
 *   - merged-less-complete [S27], merged-internal-address [S74], merged-twin-edited [S75],
 *     merged-two-offices [S76], and the fax cases: chapter 7 panel matches exactly
 * Totals: 2 appointments in TOD only, 2 in CAMS only, 3 field differences, 1 divisions narrowed,
 * 1 TOD appointment not translated. If dev's DXTR lists other divisions for 0208, the seeded
 * full-district appointments are also noted as narrowed.
 *
 * Causes (Slice 3): the load wrote no trustee history, so a difference has a CAMS cause only where
 * this scenario seeds history (see causeHistory). Seeded editor: Casey Clerk, 2026-11-25 unless
 * noted.
 *   - changed in CAMS (3): Morgan Caller's phone, Lane Backoffice's chapter 7 appointment status,
 *     and Jamie Firm's company name (2026-05-15)
 *   - created in CAMS (1): Xen Native, in CAMS only
 *   - differed since load (13): every other row that has a cause, including Kai Mover's address
 *     (the only edit was to the email), Noel Mailer's email (the only edit was the system's) and
 *     the 1 divisions-narrowed finding
 * So the summary shows 4 changed or created in CAMS and 13 differed since load. Rows only TOD has
 * (3 trustees, 2 appointments, 1 not translated) have no cause.
 *
 * Notification email outcomes (Slice 4), on rows changed or created in CAMS:
 *   - before emails existed (1): Jamie Firm's company name, changed 2026-05-15, before CAMS sent
 *     notification emails (2026-07-08)
 *   - no email is sent for new trustees (1): Xen Native
 *   - Morgan Caller's phone and Lane Backoffice's appointment status (2026-11-25) need the email
 *     records in Log Analytics. Where the run cannot read them (local, and Flexion dev, whose
 *     workspace holds no app logs) the run notes that email records were not available and these
 *     rows have no outcome. Rows that differed since load, and rows only TOD has, never have one.
 *
 * Unseed removes the TOD rows by ID range and the CAMS trustees and appointments by their seed-
 * ids.
 */

import type { SeedOperation } from '../../runner.js';
import type { TypedPhoneNumber } from '@common/cams/contact.js';
import { generateSearchTokens } from '../lib/phonetic-tokens.js';
import { TOD_SEED_ID_MIN } from '../lib/tod-seed-ids.js';

type Address = {
  address1: string;
  address2?: string;
  city: string;
  state: string;
  zipCode: string;
  countryCode: 'US';
};

type TodAppointment = {
  chapter: string;
  status: string;
  district?: string;
  servingState?: string;
  appointedDate?: string;
  effectiveDate?: string;
};

type CamsAppointment = {
  chapter: string;
  appointmentType: string;
  status: string;
  divisionCodes?: string[];
  appointedDate?: string;
  effectiveDate?: string;
};

type TodTrustee = {
  harnessId: number;
  lastName: string;
  firstName: string;
  company?: string;
  street: string;
  zip?: string;
  internalStreet?: string;
  internalZip?: string;
  phone: string;
  fax?: string;
  email: string;
  appointments: TodAppointment[];
};

type CamsProfile = {
  name: string;
  firstName: string;
  lastName: string;
  public: { address: Address; phones?: TypedPhoneNumber[]; email?: string; companyName?: string };
  internal?: { address: Address };
};

export const todId = (harnessId: number) => TOD_SEED_ID_MIN + harnessId;

const springfield = (address1: string, zipCode = '62701', address2?: string): Address => ({
  address1,
  ...(address2 ? { address2 } : {}),
  city: 'Springfield',
  state: 'IL',
  zipCode,
  countryCode: 'US',
});

const APPOINTED = '2015-03-01';
const SDNY = { courtId: '0208', courtName: 'Southern District of New York' };
const SDNY_DIVISIONS = ['081', '084', '087'];

/** A TOD appointment row in the Southern District of New York, which the load maps to 0208. */
const sdny = (chapter: string, status: string): TodAppointment => ({
  chapter,
  status,
  district: 'Southern',
  servingState: 'New York',
  appointedDate: APPOINTED,
  effectiveDate: APPOINTED,
});
const CH7_PANEL_ACTIVE = sdny('7', 'PA');
const CH13_STANDING_ACTIVE = sdny('13', 'S');

/** The CAMS appointment the load would create from CH7_PANEL_ACTIVE, changed as given. */
const camsCh7Panel = (change: Partial<CamsAppointment> = {}): CamsAppointment => ({
  chapter: '7',
  appointmentType: 'panel',
  status: 'active',
  ...change,
});
const camsCh13Standing = (change: Partial<CamsAppointment> = {}): CamsAppointment => ({
  chapter: '13',
  appointmentType: 'standing',
  status: 'active',
  ...change,
});

const linkedTod = (
  harnessId: number,
  firstName: string,
  lastName: string,
  contact: Partial<TodTrustee>,
): TodTrustee => ({
  harnessId,
  firstName,
  lastName,
  street: '',
  phone: '',
  email: '',
  appointments: [{ chapter: '7', status: 'PA' }],
  ...contact,
});

/**
 * The TOD record and the CAMS trustee linked to it, with the CAMS profile as stored. A merged
 * trustee is also linked to a second TOD record, after the first in truIds.
 */
const LINKED: {
  slug: string;
  tod: TodTrustee;
  alsoLinkedTo?: TodTrustee;
  cams: CamsProfile;
  camsAppointments: CamsAppointment[];
}[] = [
  {
    slug: 'exact-match',
    tod: linkedTod(10, 'Avery', 'Exact', {
      street: '100 Main St',
      phone: '217-555-0110',
      email: 'avery.exact@example.com',
      appointments: [CH7_PANEL_ACTIVE, CH13_STANDING_ACTIVE],
    }),
    cams: {
      name: 'Avery Exact',
      firstName: 'Avery',
      lastName: 'Exact',
      public: {
        address: springfield('100 Main St'),
        phones: [{ number: '217-555-0110', type: 'office' }],
        email: 'avery.exact@example.com',
      },
    },
    camsAppointments: [camsCh7Panel(), camsCh13Standing({ divisionCodes: ['081'] })],
  },
  {
    slug: 'name',
    tod: linkedTod(21, 'Robert', 'Browne', {
      street: '2100 Name St',
      phone: '217-555-0121',
      email: 'robert.browne@example.com',
      appointments: [CH7_PANEL_ACTIVE, CH13_STANDING_ACTIVE],
    }),
    cams: {
      name: 'Robert Brown',
      firstName: 'Robert',
      lastName: 'Brown',
      public: {
        address: springfield('2100 Name St'),
        phones: [{ number: '217-555-0121', type: 'office' }],
        email: 'robert.browne@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    slug: 'company',
    tod: linkedTod(22, 'Jamie', 'Firm', {
      company: 'Old Firm LLP',
      street: '2200 Company St',
      phone: '217-555-0122',
      email: 'jamie.firm@example.com',
      appointments: [{ ...CH7_PANEL_ACTIVE, district: 'Nowhere', servingState: 'Atlantis' }],
    }),
    cams: {
      name: 'Jamie Firm',
      firstName: 'Jamie',
      lastName: 'Firm',
      public: {
        address: springfield('2200 Company St'),
        phones: [{ number: '217-555-0122', type: 'office' }],
        email: 'jamie.firm@example.com',
        companyName: 'New Firm LLP',
      },
    },
    camsAppointments: [camsCh13Standing()],
  },
  {
    slug: 'public-address',
    tod: linkedTod(23, 'Kai', 'Mover', {
      street: '500 Pine St',
      phone: '217-555-0123',
      email: 'kai.mover@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Kai Mover',
      firstName: 'Kai',
      lastName: 'Mover',
      public: {
        address: springfield('501 Pine St'),
        phones: [{ number: '217-555-0123', type: 'office' }],
        email: 'kai.mover@example.com',
      },
    },
    camsAppointments: [camsCh7Panel({ appointmentType: 'off-panel', status: 'resigned' })],
  },
  {
    slug: 'internal-address',
    tod: linkedTod(24, 'Lane', 'Backoffice', {
      street: '2400 Front St',
      internalStreet: '600 Back St',
      internalZip: '62703',
      phone: '217-555-0124',
      email: 'lane.backoffice@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Lane Backoffice',
      firstName: 'Lane',
      lastName: 'Backoffice',
      public: {
        address: springfield('2400 Front St'),
        phones: [{ number: '217-555-0124', type: 'office' }],
        email: 'lane.backoffice@example.com',
      },
      internal: { address: springfield('601 Back St', '62703') },
    },
    camsAppointments: [camsCh7Panel({ status: 'voluntarily-suspended' })],
  },
  {
    slug: 'phone',
    tod: linkedTod(25, 'Morgan', 'Caller', {
      street: '2500 Ring Rd',
      phone: '217-555-0125',
      email: 'morgan.caller@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Morgan Caller',
      firstName: 'Morgan',
      lastName: 'Caller',
      public: {
        address: springfield('2500 Ring Rd'),
        phones: [{ number: '217-555-0199', type: 'office' }],
        email: 'morgan.caller@example.com',
      },
    },
    camsAppointments: [camsCh7Panel({ appointedDate: '2016-04-02' })],
  },
  {
    slug: 'email',
    tod: linkedTod(26, 'Noel', 'Mailer', {
      street: '2600 Post Rd',
      phone: '217-555-0126',
      email: 'noel.mailer@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Noel Mailer',
      firstName: 'Noel',
      lastName: 'Mailer',
      public: {
        address: springfield('2600 Post Rd'),
        phones: [{ number: '217-555-0126', type: 'office' }],
        email: 'noel.mailer@example.org',
      },
    },
    camsAppointments: [camsCh7Panel({ effectiveDate: '2020-01-15' })],
  },
  {
    // TOD has the street on one line, joined by a comma; CAMS has it on two. Not a difference.
    slug: 'split-street',
    tod: linkedTod(27, 'Sam', 'Splitstreet', {
      street: '2700 Split Ave, Suite 3',
      phone: '217-555-0127',
      email: 'sam.splitstreet@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Sam Splitstreet',
      firstName: 'Sam',
      lastName: 'Splitstreet',
      public: {
        address: springfield('2700 Split Ave', '62701', 'Suite 3'),
        phones: [{ number: '217-555-0127', type: 'office' }],
        email: 'sam.splitstreet@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    slug: 'merged',
    tod: linkedTod(69, 'Jude', 'Apptmerged', {
      street: '6900 Appt St',
      phone: '217-555-0169',
      email: 'jude.apptmerged@example.com',
      appointments: [
        { ...sdny('7', 'PA'), appointedDate: '2019-01-01', effectiveDate: '2019-01-01' },
      ],
    }),
    alsoLinkedTo: linkedTod(70, 'Jude', 'Apptmerged', {
      street: '6900 Appt St',
      phone: '217-555-0169',
      email: 'jude.apptmerged@example.com',
      appointments: [
        { ...sdny('7', 'PR'), appointedDate: '2010-01-01', effectiveDate: '2010-01-01' },
        CH13_STANDING_ACTIVE,
      ],
    }),
    cams: {
      name: 'Jude Apptmerged',
      firstName: 'Jude',
      lastName: 'Apptmerged',
      public: {
        address: springfield('6900 Appt St'),
        phones: [{ number: '217-555-0169', type: 'office' }],
        email: 'jude.apptmerged@example.com',
      },
    },
    camsAppointments: [
      camsCh7Panel({ appointedDate: '2019-01-01', effectiveDate: '2019-01-01' }),
      camsCh13Standing(),
    ],
  },
  {
    // [S27] CAMS holds the less complete, earlier record's contact. A clean load keeps the record
    // it read last (501), so this stands for any other way a merged trustee ends up with an
    // earlier record's contact, such as a TOD ID linked after the load. The report compares with
    // the linked record CAMS matches, so nothing is reported. The harness makes the second record
    // more complete with address line 2 and ZIP+4; this seed's TOD rows have neither column, so a
    // company name does it instead. A value on one record and none on another is not listed as
    // records that disagree.
    slug: 'merged-less-complete',
    tod: linkedTod(41, 'Vale', 'Pageorder', {
      street: '4100 Merge St',
      phone: '217-555-0141',
      email: 'vale.pageorder@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    alsoLinkedTo: linkedTod(501, 'Vale', 'Pageorder', {
      company: 'Pageorder Trustee LLC',
      street: '4100 Merge St',
      phone: '217-555-0141',
      email: 'vale.pageorder@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Vale Pageorder',
      firstName: 'Vale',
      lastName: 'Pageorder',
      public: {
        address: springfield('4100 Merge St'),
        phones: [{ number: '217-555-0141', type: 'office' }],
        email: 'vale.pageorder@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S74] The later record (on a later load page) has no A2 address, so the load took its public
    // contact and kept the earlier record's internal address. No profile difference; the records'
    // emails differ, so the trustee is listed as having records that disagree.
    slug: 'merged-internal-address',
    tod: linkedTod(55, 'Lark', 'Mixed', {
      street: '5500 Merge St',
      internalStreet: '5501 Back St',
      internalZip: '62702',
      phone: '217-555-0156',
      email: 'lark.old@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    alsoLinkedTo: linkedTod(506, 'Lark', 'Mixed', {
      street: '5500 Merge St',
      phone: '217-555-0156',
      email: 'lark.mixed@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Lark Mixed',
      firstName: 'Lark',
      lastName: 'Mixed',
      public: {
        address: springfield('5500 Merge St'),
        phones: [{ number: '217-555-0156', type: 'office' }],
        email: 'lark.mixed@example.com',
      },
      internal: { address: springfield('5501 Back St', '62702') },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S75] Both records matched CAMS; then the Office of Oversight edited the email on one of
    // them only. The untouched record still matches CAMS, so there is no profile difference, but
    // the trustee is listed as having records that disagree.
    slug: 'merged-twin-edited',
    tod: linkedTod(57, 'Moss', 'Twin', {
      street: '5700 Twin St',
      phone: '217-555-0157',
      email: 'moss.twin@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    alsoLinkedTo: linkedTod(58, 'Moss', 'Twin', {
      street: '5700 Twin St',
      phone: '217-555-0157',
      email: 'moss.edited@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Moss Twin',
      firstName: 'Moss',
      lastName: 'Twin',
      public: {
        address: springfield('5700 Twin St'),
        phones: [{ number: '217-555-0157', type: 'office' }],
        email: 'moss.twin@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S76] One record per chapter (a Chapter 7 record and a Subchapter V record), each with its
    // own office, as the Office of Oversight keeps them. CAMS holds the later record's contact,
    // so there is no profile difference; the records' address and phone are listed as disagreeing.
    // Only the contact is modelled: both records carry the same chapter 7 panel appointment.
    slug: 'merged-two-offices',
    tod: linkedTod(59, 'Nell', 'Twooffice', {
      street: '5900 Panel St',
      phone: '217-555-0159',
      email: 'nell.twooffice@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    alsoLinkedTo: linkedTod(507, 'Nell', 'Twooffice', {
      street: '5070 Subv Ave',
      phone: '217-555-0177',
      email: 'nell.twooffice@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Nell Twooffice',
      firstName: 'Nell',
      lastName: 'Twooffice',
      public: {
        address: springfield('5070 Subv Ave'),
        phones: [{ number: '217-555-0177', type: 'office' }],
        email: 'nell.twooffice@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S77]
    slug: 'fax',
    tod: linkedTod(80, 'Arlo', 'Faxdiffers', {
      street: '8000 Fax St',
      phone: '217-555-0180',
      fax: '312-555-0180',
      email: 'arlo.faxdiffers@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Arlo Faxdiffers',
      firstName: 'Arlo',
      lastName: 'Faxdiffers',
      public: {
        address: springfield('8000 Fax St'),
        phones: [
          { number: '217-555-0180', type: 'office' },
          { number: '312-555-0100', type: 'fax' },
        ],
        email: 'arlo.faxdiffers@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S78]
    slug: 'fax-cams-only',
    tod: linkedTod(81, 'Bryn', 'Faxcamsonly', {
      street: '8100 Fax St',
      phone: '217-555-0181',
      email: 'bryn.faxcamsonly@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Bryn Faxcamsonly',
      firstName: 'Bryn',
      lastName: 'Faxcamsonly',
      public: {
        address: springfield('8100 Fax St'),
        phones: [
          { number: '217-555-0181', type: 'office' },
          { number: '312-555-0181', type: 'fax' },
        ],
        email: 'bryn.faxcamsonly@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S79]
    slug: 'fax-tod-only',
    tod: linkedTod(82, 'Cleo', 'Faxtodonly', {
      street: '8200 Fax St',
      phone: '217-555-0182',
      fax: '312-555-0182',
      email: 'cleo.faxtodonly@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Cleo Faxtodonly',
      firstName: 'Cleo',
      lastName: 'Faxtodonly',
      public: {
        address: springfield('8200 Fax St'),
        phones: [{ number: '217-555-0182', type: 'office' }],
        email: 'cleo.faxtodonly@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S82] TOD has the same number with a leading 1. Not a difference.
    slug: 'fax-leading-one',
    tod: linkedTod(85, 'Faye', 'Faxleadingone', {
      street: '8500 Fax St',
      phone: '217-555-0185',
      fax: '1-312-555-0185',
      email: 'faye.faxleadingone@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Faye Faxleadingone',
      firstName: 'Faye',
      lastName: 'Faxleadingone',
      public: {
        address: springfield('8500 Fax St'),
        phones: [
          { number: '217-555-0185', type: 'office' },
          { number: '312-555-0185', type: 'fax' },
        ],
        email: 'faye.faxleadingone@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S83] A TOD fax of all zeros counts as no number. Not a difference.
    slug: 'fax-unusable',
    tod: linkedTod(86, 'Greer', 'Faxzeros', {
      street: '8600 Fax St',
      phone: '217-555-0186',
      fax: '000-000-0000',
      email: 'greer.faxzeros@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Greer Faxzeros',
      firstName: 'Greer',
      lastName: 'Faxzeros',
      public: {
        address: springfield('8600 Fax St'),
        phones: [{ number: '217-555-0186', type: 'office' }],
        email: 'greer.faxzeros@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // [S87] The records differ only in fax. CAMS holds the second's, so that record is compared and
    // there is no profile difference; the records' faxes are listed as disagreeing.
    slug: 'merged-fax',
    tod: linkedTod(91, 'Kerry', 'Faxtie', {
      street: '9100 Fax St',
      phone: '217-555-0191',
      fax: '312-555-0191',
      email: 'kerry.faxtie@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    alsoLinkedTo: linkedTod(92, 'Kerry', 'Faxtie', {
      street: '9100 Fax St',
      phone: '217-555-0191',
      fax: '312-555-0192',
      email: 'kerry.faxtie@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Kerry Faxtie',
      firstName: 'Kerry',
      lastName: 'Faxtie',
      public: {
        address: springfield('9100 Fax St'),
        phones: [
          { number: '217-555-0191', type: 'office' },
          { number: '312-555-0192', type: 'fax' },
        ],
        email: 'kerry.faxtie@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // The records differ only in fax and CAMS has none, so they match equally well. The report shows
    // a fax difference; the fax load lists the trustee for review.
    slug: 'fax-load-tied',
    tod: linkedTod(95, 'Linden', 'Faxundecided', {
      street: '9500 Fax St',
      phone: '217-555-0195',
      fax: '312-555-0195',
      email: 'linden.faxundecided@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    alsoLinkedTo: linkedTod(96, 'Linden', 'Faxundecided', {
      street: '9500 Fax St',
      phone: '217-555-0195',
      fax: '312-555-0196',
      email: 'linden.faxundecided@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Linden Faxundecided',
      firstName: 'Linden',
      lastName: 'Faxundecided',
      public: {
        address: springfield('9500 Fax St'),
        phones: [{ number: '217-555-0195', type: 'office' }],
        email: 'linden.faxundecided@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
  {
    // CAMS matches the first record, which has no fax. The second has one, but another email. No
    // profile difference; the fax load lists the trustee for review.
    slug: 'fax-load-closest-none',
    tod: linkedTod(97, 'Marlow', 'Faxelsewhere', {
      street: '9700 Fax St',
      phone: '217-555-0197',
      email: 'marlow.faxelsewhere@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    alsoLinkedTo: linkedTod(98, 'Marlow', 'Faxelsewhere', {
      street: '9700 Fax St',
      phone: '217-555-0197',
      fax: '312-555-0198',
      email: 'marlow.old@example.com',
      appointments: [CH7_PANEL_ACTIVE],
    }),
    cams: {
      name: 'Marlow Faxelsewhere',
      firstName: 'Marlow',
      lastName: 'Faxelsewhere',
      public: {
        address: springfield('9700 Fax St'),
        phones: [{ number: '217-555-0197', type: 'office' }],
        email: 'marlow.faxelsewhere@example.com',
      },
    },
    camsAppointments: [camsCh7Panel()],
  },
];

/** TOD trustees no CAMS trustee links to. */
const TOD_ONLY: TodTrustee[] = [
  linkedTod(30, 'Quinn', 'Todonly', {
    street: '3000 Lone Rd',
    phone: '217-555-0130',
    email: 'quinn.todonly@example.com',
  }),
  linkedTod(51, 'Hale', 'Emptystatus', {
    street: '5100 Code St',
    phone: '217-555-0151',
    email: 'hale.emptystatus@example.com',
    appointments: [{ chapter: '7', status: '' }],
  }),
  linkedTod(54, 'Kit', 'Casebycase', {
    street: '5400 Code St',
    phone: '217-555-0154',
    email: 'kit.casebycase@example.com',
    appointments: [{ chapter: '12CBC', status: '2' }],
  }),
];

/** A TOD ID in the reserved range that no TOD row uses, for the CAMS-only trustee. */
export const MISSING_TOD_ID = todId(99);

const CAMS_ONLY: { slug: string; cams: CamsProfile; truIds: string[] } = {
  slug: 'cams-only',
  truIds: [String(MISSING_TOD_ID)],
  cams: {
    name: 'Xen Native',
    firstName: 'Xen',
    lastName: 'Native',
    public: {
      address: springfield('2900 New Rd'),
      phones: [{ number: '217-555-0129', type: 'office' }],
    },
  },
};

function trusteeRow(tod: TodTrustee) {
  return {
    ID: todId(tod.harnessId),
    LAST_NAME: tod.lastName,
    FIRST_NAME: tod.firstName,
    MIDDLE: null,
    COMPANY: tod.company ?? null,
    STREET: tod.street,
    STREET1: null,
    CITY: 'Springfield',
    STATE: 'IL',
    ZIP: tod.zip ?? '62701',
    ZIP_PLUS: null,
    DISP_ON_WEB: 'Y',
    DISP_ON_WEB_A2: 'N',
    STREET_A2: tod.internalStreet ?? null,
    STREET1_A2: null,
    CITY_A2: tod.internalStreet ? 'Springfield' : null,
    STATE_A2: tod.internalStreet ? 'IL' : null,
    ZIP_A2: tod.internalZip ?? null,
    ZIP_PLUS_A2: null,
    TELEPHONE: tod.phone,
    FAX: tod.fax ?? null,
    EMAIL_ADDRESS: tod.email,
  };
}

const SEEDED_BY = { id: 'SEED', name: 'Seed Data' };
/** The CAMS user whose edits the seeded trustee history records. Fixed, so the catalog can name it. */
export const SEED_EDITOR = { id: 'seed-editor', name: 'Casey Clerk' };
const SYSTEM = { id: 'SYSTEM', name: 'SYSTEM' };
const EDITED_ON = '2026-11-25T15:30:00.000Z';
/** Before CAMS sent trustee change notification emails (2026-07-08). */
const EDITED_BEFORE_EMAILS_ON = '2026-05-15T15:30:00.000Z';
const SEEDED_ON = '2026-11-24T00:00:00.000Z';

function camsAppointment(slug: string, appointment: CamsAppointment) {
  const trusteeId = `seed-trustee-data-report-${slug}`;
  return {
    id: `${trusteeId}-ch${appointment.chapter}-${appointment.appointmentType}`,
    documentType: 'TRUSTEE_APPOINTMENT',
    trusteeId,
    chapter: appointment.chapter,
    appointmentType: appointment.appointmentType,
    ...SDNY,
    divisionCodes: appointment.divisionCodes ?? SDNY_DIVISIONS,
    appointedDate: appointment.appointedDate ?? APPOINTED,
    status: appointment.status,
    effectiveDate: appointment.effectiveDate ?? APPOINTED,
    updatedOn: SEEDED_ON,
    updatedBy: SEEDED_BY,
  };
}

function camsTrustee(slug: string, profile: CamsProfile, truIds: string[]) {
  const id = `seed-trustee-data-report-${slug}`;
  return {
    id,
    documentType: 'TRUSTEE',
    trusteeId: id,
    ...profile,
    phoneticTokens: generateSearchTokens(profile.name),
    status: 'active',
    legacy: { truIds },
    // The TOD fax load writes only to a trustee whose updatedOn is still the one it read.
    updatedOn: SEEDED_ON,
    updatedBy: SEEDED_BY,
  };
}

const slugId = (slug: string) => `seed-trustee-data-report-${slug}`;

function historyDoc(
  slug: string,
  documentType: string,
  name: string,
  user: { id: string; name: string },
  change: object,
  editedOn = EDITED_ON,
) {
  return {
    id: `seed-trustee-data-report-history-${slug}-${name}`,
    documentType,
    trusteeId: slugId(slug),
    ...change,
    updatedOn: editedOn,
    updatedBy: user,
    createdOn: editedOn,
    createdBy: user,
  };
}

const publicOf = (slug: string) => LINKED.find((l) => l.slug === slug)!.cams.public;

/**
 * Trustee history for the "cause" cases. The load wrote none, so only these differences have an
 * explanation in CAMS; every other difference has differed since the load.
 *   - phone: Casey Clerk changed Morgan Caller's phone. Changed in CAMS.
 *   - public-address: Casey Clerk changed only Kai Mover's email, so the address difference is
 *     not blamed on that edit. Differed since load.
 *   - email: the system changed Noel Mailer's email. Not a CAMS user change, so differed since load.
 *   - internal-address: Casey Clerk resigned Lane Backoffice's chapter 7 appointment status
 *     (the appointment difference) . Changed in CAMS.
 *   - cams-only: Casey Clerk created Xen Native. Created in CAMS.
 *   - company: Casey Clerk changed Jamie Firm's company name on 2026-05-15, before CAMS sent
 *     notification emails. Changed in CAMS; email outcome before emails existed.
 */
function causeHistory() {
  const withPhone = (slug: string, number: string) => ({
    ...publicOf(slug),
    phones: [{ number, type: 'office' as const }],
  });
  const lane = (status: string) => ({
    chapter: '7',
    appointmentType: 'panel',
    ...SDNY,
    divisionCode: SDNY_DIVISIONS[0],
    divisionCodes: SDNY_DIVISIONS,
    appointedDate: APPOINTED,
    effectiveDate: APPOINTED,
    status,
  });
  return [
    historyDoc('phone', 'AUDIT_PUBLIC_CONTACT', 'phone', SEED_EDITOR, {
      before: withPhone('phone', '217-555-0125'),
      after: publicOf('phone'),
    }),
    historyDoc('public-address', 'AUDIT_PUBLIC_CONTACT', 'email-only', SEED_EDITOR, {
      before: { ...publicOf('public-address'), email: 'kai.m@example.com' },
      after: publicOf('public-address'),
    }),
    historyDoc('email', 'AUDIT_PUBLIC_CONTACT', 'system-email', SYSTEM, {
      before: { ...publicOf('email'), email: 'noel.mailer@example.com' },
      after: publicOf('email'),
    }),
    historyDoc('internal-address', 'AUDIT_APPOINTMENT', 'status', SEED_EDITOR, {
      appointmentId: 'seed-trustee-data-report-internal-address-ch7-panel',
      before: lane('active'),
      after: lane('voluntarily-suspended'),
    }),
    historyDoc('cams-only', 'AUDIT_NAME', 'created', SEED_EDITOR, {
      after: CAMS_ONLY.cams.name,
    }),
    historyDoc(
      'company',
      'AUDIT_PUBLIC_CONTACT',
      'company-name',
      SEED_EDITOR,
      {
        before: { ...publicOf('company'), companyName: 'Old Firm LLP' },
        after: publicOf('company'),
      },
      EDITED_BEFORE_EMAILS_ON,
    ),
  ];
}

export async function generate(): Promise<SeedOperation[]> {
  const todTrustees = [
    ...LINKED.flatMap(({ tod, alsoLinkedTo }) => (alsoLinkedTo ? [tod, alsoLinkedTo] : [tod])),
    ...TOD_ONLY,
  ];

  return [
    {
      db: 'ats',
      collectionOrTable: 'TRUSTEES',
      primaryKey: 'ID',
      data: todTrustees.map(trusteeRow),
    },
    {
      db: 'ats',
      collectionOrTable: 'CHAPTER_DETAILS',
      primaryKey: ['TRU_ID', 'CHAPTER'],
      data: todTrustees.flatMap((tod) =>
        tod.appointments.map((appointment) => ({
          TRU_ID: todId(tod.harnessId),
          CHAPTER: appointment.chapter,
          STATUS: appointment.status,
          DISTRICT: appointment.district ?? null,
          SERVING_STATE: appointment.servingState ?? null,
          APPOINTED_DATE: appointment.appointedDate ?? null,
          STATUS_EFF_DATE: appointment.effectiveDate ?? null,
        })),
      ),
    },
    {
      db: 'cams',
      collectionOrTable: 'trustees',
      data: [
        ...LINKED.map(({ slug, tod, alsoLinkedTo, cams }) =>
          camsTrustee(
            slug,
            cams,
            [tod, alsoLinkedTo].flatMap((linked) =>
              linked ? [String(todId(linked.harnessId))] : [],
            ),
          ),
        ),
        camsTrustee(CAMS_ONLY.slug, CAMS_ONLY.cams, CAMS_ONLY.truIds),
      ],
    },
    { db: 'cams', collectionOrTable: 'trustees', data: causeHistory() },
    {
      db: 'cams',
      collectionOrTable: 'trustee-appointments',
      data: LINKED.flatMap(({ slug, camsAppointments }) =>
        camsAppointments.map((appointment) => camsAppointment(slug, appointment)),
      ),
    },
  ];
}

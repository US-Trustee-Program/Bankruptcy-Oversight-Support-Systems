/**
 * Scenario: daily-zoom-digest (CAMS-989, CAMS-990)
 * Database: cams only
 *
 * Seeds trustees with Zoom, name and contact history placed relative to the previous Eastern
 * calendar day (the day the daily digest covers), so the seed stays correct as dates move:
 *
 *   - seed-daily-zoom-one-change      one meeting ID change that day
 *   - seed-daily-zoom-two-changes     two changes that day (previous value comes from the first)
 *   - seed-daily-zoom-second-trustee  a change that day (a separate email)
 *   - seed-daily-zoom-older           a change two days earlier (must not be emailed)
 *   - seed-daily-zoom-mixed-status    a change that day
 *   - seed-daily-zoom-appointment-only an appointment change that day (inactive to active) and
 *                                     no Zoom change (emailed since CAMS-990 Slice 4)
 *   - seed-daily-zoom-added           passcode added that day (the email shows "None" as the
 *                                     previous passcode)
 *
 * Changes that cancel out (Slice 3: no email when every item ends the day where it started):
 *
 *   - seed-daily-zoom-added-removed   passcode added, then removed (must not be emailed)
 *   - seed-daily-zoom-changed-back    meeting ID changed, then changed back (must not be emailed)
 *   - seed-daily-zoom-partly-cancels  meeting ID changed and back, phone changed: the email shows
 *                                     only the phone as changed
 *
 * Appointments (Slice 2: the email lists USTP offices and chapters of active appointments):
 *
 *   - one-change      active ch 7 in '081' and active ch 13 in '111': Manhattan (Region 2) and
 *                     Wilmington (Region 3); chapters 7, 13
 *   - two-changes     active ch 7 in '081' and active ch 13 in '087': Manhattan listed once
 *   - second-trustee  none: office unknown, chapters None
 *   - mixed-status    active ch 7 in '091' (Buffalo, Region 2) and inactive ch 7 in '111': only
 *                     Buffalo listed
 *   - appointment-only active ch 7 in '081'
 *
 * Name and public contact changes (CAMS-990), each with one active ch 7 appointment in '081'
 * (Manhattan):
 *
 *   - seed-daily-zoom-contact-name              name changed (the email shows the previous name)
 *   - seed-daily-zoom-contact-phone-steps       public phone changed A, then B, then C (the email
 *                                               shows C, previous A)
 *   - seed-daily-zoom-contact-website-added     website added (the email shows "None" as the
 *                                               previous website)
 *   - seed-daily-zoom-contact-website-removed   website removed (blank current, previous shown)
 *   - seed-daily-zoom-contact-and-zoom          public address and Zoom meeting ID changed (one
 *                                               email showing both)
 *   - seed-daily-zoom-contact-changed-back      public phone changed, then changed back (must not
 *                                               be emailed)
 *   - seed-daily-zoom-contact-back-zoom-passcode public phone changed and back, Zoom passcode
 *                                               changed: the email shows only the passcode
 *   - seed-daily-zoom-contact-after-midnight    public phone changed A to B that day and B to C
 *                                               an hour after it ended (the email shows B,
 *                                               previous A; C waits for the next day)
 *   - seed-daily-zoom-contact-internal-only     internal contact change only (must not be
 *                                               emailed)
 *   - seed-daily-zoom-contact-fax-changed       only the public Fax number changed (emailed only
 *                                               when trustee-public-office-fax is on, CAMS-997)
 *
 * End-of-day values for groups with no change that day (CAMS-990 Slice 2), same appointment:
 *
 *   - seed-daily-zoom-email-after-midnight      Zoom meeting ID changed that day; public email
 *                                               changed an hour after it ended (the email shows
 *                                               the earlier public email, not as changed)
 *   - seed-daily-zoom-zoom-link-after-midnight  public address changed that day; Zoom link
 *                                               changed an hour after it ended (the email shows
 *                                               the earlier Zoom link, not as changed)
 *
 * Who made the changes, and several districts (CAMS-990 Slice 3):
 *
 *   - seed-daily-zoom-two-editors        public email changed by "Lee, Jordan", then public
 *                                        phone by "Natarajan, Priya" (the email names both, in
 *                                        that order); one active ch 7 appointment in '081'
 *   - seed-daily-zoom-several-districts  Zoom passcode changed by "Bell, Marcus"; active ch 7 in
 *                                        '081' and ch 11 Subchapter V in '087' (Southern District
 *                                        of New York) and ch 13 in '111' (District of Delaware)
 *
 * Appointment changes (CAMS-990 Slice 4: status, chapter, type, court or division changes send the
 * email; date-only changes do not). seed-daily-zoom-appointment-only (inactive to active) is now
 * emailed too. Each of these has no Zoom, name or public contact change:
 *
 *   - seed-daily-zoom-appt-added       ch 7 panel appointment in '081' added that day by "Bell,
 *                                      Marcus" (shown as added); unchanged ch 13 in '111'
 *   - seed-daily-zoom-appt-resigned    ch 11 Subchapter V in '087' resigned that day (pool/active
 *                                      to out-of-pool/resigned) by "Natarajan, Priya": shown with
 *                                      its previous values, and listed in that day's email only
 *   - seed-daily-zoom-appt-type        ch 7 in '081' type elected to converted case
 *   - seed-daily-zoom-appt-dates-only  appointment date changed only (must not be emailed)
 *   - seed-daily-zoom-appt-type-back   type changed and changed back (must not be emailed)
 *
 * The after-midnight changes are dated 01:00 Eastern today. Run the digest after 01:00, or it
 * reads them as not yet made and shows the live values.
 *
 * Division codes '081' and '087' (Manhattan), '091' (Buffalo) and '111' (Wilmington) are the
 * real ACMS codes in USTP_OFFICE_NAME_MAP (backend dxtr.constants.ts); dev offices come from
 * DXTR, not the backend mock.
 *
 * Recipients come from the '341-meeting-oversight' record in notification-routing.ts.
 *
 * The digest emails only days it has not yet processed, tracked in the DAILY_ZOOM_DIGEST_STATE
 * document in the runtime-state collection. Neither this seed nor unseed touches that document:
 *
 *   - Re-seeding on the same day sends nothing once the timer has processed the previous day.
 *     To retest the same day, delete DAILY_ZOOM_DIGEST_STATE; the next run then covers only the
 *     previous day. Every trustee with a name, public contact or Zoom change that day is emailed
 *     again, not only seeded ones.
 *   - "older (must not be emailed)" holds only while the state is current. If lastProcessedDay
 *     is three or more days old (for example, locally, where the timer never ran), the run
 *     catches up through that day and emails it. Delete the state document first.
 */

import type { SeedContext, SeedOperation } from '../../runner.js';
import { getOwedEasternDays } from '@common/eastern-day-windows.js';
import { createTrusteeBase } from '../lib/test-data-utils.js';

const SEEDER = { id: 'SEED', name: 'Test Data Seeder' };
const EDITORS = {
  jordan: { id: 'seed-daily-zoom-user-jordan', name: 'Lee, Jordan' },
  priya: { id: 'seed-daily-zoom-user-priya', name: 'Natarajan, Priya' },
  marcus: { id: 'seed-daily-zoom-user-marcus', name: 'Bell, Marcus' },
};
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type Zoom = {
  link: string;
  phone: string;
  meetingId: string;
  passcode?: string;
  accountEmail?: string;
};

function zoom(n: string): Zoom {
  return {
    link: `https://us02web.zoom.us/j/${n.repeat(10)}`,
    phone: `202-555-01${n}${n}`,
    meetingId: n.repeat(10),
    passcode: n.repeat(10),
    accountEmail: `zoom-${n}@example.com`,
  };
}

function after(start: string, offsetMs: number): string {
  return new Date(Date.parse(start) + offsetMs).toISOString();
}

function trustee(slug: string, firstName: string, zoomInfo: Zoom) {
  return {
    ...createTrusteeBase({
      id: `seed-daily-zoom-${slug}`,
      firstName,
      lastName: 'Zoomdigest',
      status: 'active',
      address1: '100 Meeting Way',
      city: 'Washington',
      state: 'DC',
      zipCode: '20001',
      phone: '202-555-0199',
      email: `${firstName.toLowerCase()}.zoomdigest@example.com`,
    }),
    zoomInfo,
    updatedOn: '2025-03-01T00:00:00.000Z',
    updatedBy: SEEDER,
  };
}

type Contact = {
  companyName?: string;
  address: {
    address1: string;
    city: string;
    state: string;
    zipCode: string;
    countryCode: string;
  };
  phones: { number: string; type: 'office' | 'fax' }[];
  email: string;
  website?: string;
};

function contact(n: string): Contact {
  return {
    companyName: `Contact Digest ${n} LLC`,
    address: {
      address1: `${n}00 Contact Way`,
      city: 'Washington',
      state: 'DC',
      zipCode: '20001',
      countryCode: 'US',
    },
    phones: [{ number: `202-555-02${n}${n}`, type: 'office' }],
    email: `contact-${n}@example.com`,
    website: `https://contact-${n}.example.com`,
  };
}

function withPhone(value: Contact, number: string): Contact {
  return { ...value, phones: [{ number, type: 'office' }] };
}

function withFax(value: Contact, number: string): Contact {
  return { ...value, phones: [...value.phones, { number, type: 'fax' }] };
}

/** A CAMS-990 trustee: one active ch 7 appointment in '081' and the given live card values. */
function cardTrustee(
  slug: string,
  firstName: string,
  card: { public: Contact; internal?: Record<string, unknown>; zoomInfo?: Zoom },
) {
  const base = createTrusteeBase({
    id: `seed-daily-zoom-${slug}`,
    firstName,
    lastName: 'Contactdigest',
    status: 'active',
    city: 'Washington',
    state: 'DC',
  });
  return {
    ...base,
    public: card.public,
    ...(card.internal ? { internal: card.internal } : {}),
    zoomInfo: card.zoomInfo ?? zoom('6'),
    updatedOn: '2025-03-01T00:00:00.000Z',
    updatedBy: SEEDER,
  };
}

function cardHistory(
  slug: string,
  documentType: 'AUDIT_NAME' | 'AUDIT_PUBLIC_CONTACT' | 'AUDIT_INTERNAL_CONTACT',
  n: number,
  updatedOn: string,
  before: unknown,
  afterValue: unknown,
  updatedBy: { id: string; name: string } = SEEDER,
) {
  const kind = {
    AUDIT_NAME: 'name',
    AUDIT_PUBLIC_CONTACT: 'public',
    AUDIT_INTERNAL_CONTACT: 'internal',
  }[documentType];
  return {
    id: `seed-daily-zoom-history-${slug}-${kind}-${n}`,
    documentType,
    trusteeId: `seed-daily-zoom-${slug}`,
    before,
    after: afterValue,
    updatedOn,
    updatedBy,
    createdOn: updatedOn,
    createdBy: updatedBy,
  };
}

const COURTS = {
  '081': { courtId: '0208', courtName: 'Southern District of New York', division: 'Manhattan' },
  '087': { courtId: '0208', courtName: 'Southern District of New York', division: 'Manhattan' },
  '091': { courtId: '0209', courtName: 'Western District of New York', division: 'Buffalo' },
  '111': { courtId: '0311', courtName: 'District of Delaware', division: 'Wilmington' },
} as const;

type AppointmentSpec = {
  divisionCode: keyof typeof COURTS;
  chapter: '7' | '11-subchapter-v' | '13';
  status?: 'active' | 'inactive' | 'resigned';
};

function appointmentData({ divisionCode, chapter, status = 'active' }: AppointmentSpec) {
  const court = COURTS[divisionCode];
  return {
    chapter,
    appointmentType: { '7': 'panel', '11-subchapter-v': 'pool', '13': 'standing' }[chapter],
    courtId: court.courtId,
    courtName: court.courtName,
    courtDivisionName: court.division,
    divisionCodes: [divisionCode],
    appointedDate: '2020-01-01',
    effectiveDate: '2020-01-01',
    status,
  };
}

type AppointmentFields = Partial<ReturnType<typeof appointmentData>>;

function appointment(slug: string, spec: AppointmentSpec, fields: AppointmentFields = {}) {
  return {
    id: `seed-daily-zoom-appt-${slug}-${spec.divisionCode}-ch${spec.chapter}`,
    documentType: 'TRUSTEE_APPOINTMENT',
    trusteeId: `seed-daily-zoom-${slug}`,
    ...appointmentData(spec),
    ...fields,
    updatedOn: '2025-03-01T00:00:00.000Z',
    updatedBy: SEEDER,
  };
}

/** AUDIT_APPOINTMENT history; before and after are the appointment's fields at each point. */
function appointmentHistory(
  slug: string,
  spec: AppointmentSpec,
  n: number,
  updatedOn: string,
  before: AppointmentFields | undefined,
  afterFields: AppointmentFields,
  updatedBy: { id: string; name: string } = SEEDER,
) {
  const snapshot = (fields: AppointmentFields) => ({
    ...appointmentData(spec),
    divisionCode: spec.divisionCode,
    ...fields,
  });
  return {
    id: `seed-daily-zoom-history-${slug}-appt-${n}`,
    documentType: 'AUDIT_APPOINTMENT',
    trusteeId: `seed-daily-zoom-${slug}`,
    appointmentId: appointment(slug, spec).id,
    before: before ? snapshot(before) : undefined,
    after: snapshot(afterFields),
    updatedOn,
    updatedBy,
    createdOn: updatedOn,
    createdBy: updatedBy,
  };
}

function zoomHistory(
  slug: string,
  n: number,
  updatedOn: string,
  before: Zoom | undefined,
  afterValue: Zoom,
  updatedBy: { id: string; name: string } = SEEDER,
) {
  return {
    id: `seed-daily-zoom-history-${slug}-${n}`,
    documentType: 'AUDIT_ZOOM_INFO',
    trusteeId: `seed-daily-zoom-${slug}`,
    before,
    after: afterValue,
    updatedOn,
    updatedBy,
    createdOn: updatedOn,
    createdBy: updatedBy,
  };
}

export async function generate(
  _ctx?: SeedContext,
  now: Date = new Date(),
): Promise<SeedOperation[]> {
  const { start, end } = getOwedEasternDays(undefined, now)[0];

  const oneChange = { ...zoom('1'), meetingId: '1212121212' };
  const twoChangesFirst = { ...zoom('2'), passcode: '2323232323' };
  const twoChangesSecond = { ...twoChangesFirst, phone: '202-555-0123', passcode: '2424242424' };
  const secondTrustee = { ...zoom('3'), link: 'https://us02web.zoom.us/j/3434343434' };
  const older = { ...zoom('4'), meetingId: '4545454545' };
  const mixedStatus = { ...zoom('5'), passcode: '5656565656' };
  const appointmentOnlySpec: AppointmentSpec = { divisionCode: '081', chapter: '7' };
  const appointmentOnlyChange = after(start, 12 * HOUR);
  const { passcode: _unused, ...noPasscode } = zoom('7');
  const changedBackMid = { ...zoom('8'), meetingId: '8989898989' };
  const partlyMid = { ...zoom('9'), meetingId: '9090909090' };
  const partlyFinal = { ...zoom('9'), phone: '202-555-0190' };
  const { passcode: _none, ...addedStart } = zoom('0');

  // CAMS-990: name and public contact changes.
  const phoneA = contact('1');
  const phoneB = withPhone(phoneA, '202-555-0212');
  const phoneC = withPhone(phoneA, '202-555-0213');
  const { website: _noWebsite, ...websiteAddedStart } = contact('2');
  const { website: _removed, ...websiteRemovedEnd } = contact('3');
  const addressStart = contact('4');
  const addressEnd = {
    ...addressStart,
    address: { ...addressStart.address, address1: '401 Moved Ave' },
  };
  const meetingIdEnd = { ...zoom('6'), meetingId: '6767676767' };
  const changedBackStart = contact('5');
  const contactChangedBackMid = withPhone(changedBackStart, '202-555-0256');
  const backPasscodeStart = contact('7');
  const backPasscodeMid = withPhone(backPasscodeStart, '202-555-0278');
  const passcodeEnd = { ...zoom('6'), passcode: '6868686868' };
  const midnightA = contact('8');
  const midnightB = withPhone(midnightA, '202-555-0289');
  const midnightC = withPhone(midnightA, '202-555-0290');
  // CAMS-990 Slice 2: one group changed that day, another only after the day ended.
  const emailLaterZoomEnd = { ...zoom('2'), meetingId: '2323232323' };
  const emailLaterStart = contact('6');
  const emailLaterEnd = { ...emailLaterStart, email: 'contact-6-later@example.com' };
  const linkLaterAddressStart = contact('6');
  const linkLaterAddressEnd = {
    ...linkLaterAddressStart,
    address: { ...linkLaterAddressStart.address, address1: '601 Moved Ave' },
  };
  const linkLaterZoomEnd = { ...zoom('3'), link: 'https://us02web.zoom.us/j/3434343434' };
  // CAMS-997: a Fax-only change.
  const faxStart = withFax(contact('3'), '202-555-0241');
  const faxEnd = withFax(contact('3'), '202-555-0242');
  // CAMS-990 Slice 3: two editors on one card; appointments in several districts.
  const twoEditorsStart = contact('1');
  const twoEditorsMid = { ...twoEditorsStart, email: 'contact-1-new@example.com' };
  const twoEditorsEnd = withPhone(twoEditorsMid, '202-555-0219');
  const severalDistrictsEnd = { ...zoom('5'), passcode: '5757575757' };
  // CAMS-990 Slice 4: appointment changes.
  const addedSpec: AppointmentSpec = { divisionCode: '081', chapter: '7' };
  const resignedSpec: AppointmentSpec = { divisionCode: '087', chapter: '11-subchapter-v' };
  const resignedEnd = {
    appointmentType: 'out-of-pool',
    status: 'resigned' as const,
    effectiveDate: getOwedEasternDays(undefined, now)[0].day,
  };
  const typeSpec: AppointmentSpec = { divisionCode: '081', chapter: '7' };
  const elected = { appointmentType: 'elected' };
  const convertedCase = { appointmentType: 'converted-case' };
  const datesSpec: AppointmentSpec = { divisionCode: '081', chapter: '7' };
  const datesEnd = { appointedDate: '2021-06-01' };
  const internalStart = { email: 'internal-9@example.com' };
  const internalEnd = { email: 'internal-9-new@example.com' };
  const cardSlugs = [
    'contact-name',
    'contact-phone-steps',
    'contact-website-added',
    'contact-website-removed',
    'contact-and-zoom',
    'contact-changed-back',
    'contact-back-zoom-passcode',
    'contact-after-midnight',
    'contact-internal-only',
    'contact-fax-changed',
    'email-after-midnight',
    'zoom-link-after-midnight',
    'two-editors',
  ];

  return [
    {
      db: 'cams',
      collectionOrTable: 'trustees',
      data: [
        trustee('one-change', 'Olive', oneChange),
        trustee('two-changes', 'Tobias', twoChangesSecond),
        trustee('second-trustee', 'Sasha', secondTrustee),
        trustee('older', 'Oren', older),
        trustee('mixed-status', 'Mira', mixedStatus),
        trustee('appointment-only', 'Abel', zoom('6')),
        trustee('added-removed', 'Ada', noPasscode),
        trustee('changed-back', 'Cole', zoom('8')),
        trustee('partly-cancels', 'Pia', partlyFinal),
        trustee('added', 'Addie', zoom('0')),
        cardTrustee('contact-name', 'Nora', { public: contact('0') }),
        cardTrustee('contact-phone-steps', 'Percy', { public: phoneC }),
        cardTrustee('contact-website-added', 'Wade', { public: contact('2') }),
        cardTrustee('contact-website-removed', 'Wren', { public: websiteRemovedEnd }),
        cardTrustee('contact-and-zoom', 'Alma', { public: addressEnd, zoomInfo: meetingIdEnd }),
        cardTrustee('contact-changed-back', 'Cora', { public: changedBackStart }),
        cardTrustee('contact-back-zoom-passcode', 'Basil', {
          public: backPasscodeStart,
          zoomInfo: passcodeEnd,
        }),
        cardTrustee('contact-after-midnight', 'Milo', { public: midnightC }),
        cardTrustee('contact-fax-changed', 'Faye', { public: faxEnd }),
        cardTrustee('email-after-midnight', 'Ezra', {
          public: emailLaterEnd,
          zoomInfo: emailLaterZoomEnd,
        }),
        cardTrustee('zoom-link-after-midnight', 'Lena', {
          public: linkLaterAddressEnd,
          zoomInfo: linkLaterZoomEnd,
        }),
        cardTrustee('two-editors', 'Tess', { public: twoEditorsEnd }),
        trustee('several-districts', 'Seth', severalDistrictsEnd),
        cardHistory(
          'two-editors',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 9 * HOUR),
          twoEditorsStart,
          twoEditorsMid,
          EDITORS.jordan,
        ),
        cardHistory(
          'two-editors',
          'AUDIT_PUBLIC_CONTACT',
          2,
          after(start, 14 * HOUR),
          twoEditorsMid,
          twoEditorsEnd,
          EDITORS.priya,
        ),
        zoomHistory(
          'several-districts',
          1,
          after(start, 11 * HOUR),
          zoom('5'),
          severalDistrictsEnd,
          EDITORS.marcus,
        ),
        trustee('appt-added', 'Ansel', zoom('6')),
        trustee('appt-resigned', 'Reed', zoom('6')),
        trustee('appt-type', 'Tate', zoom('6')),
        trustee('appt-dates-only', 'Dale', zoom('6')),
        trustee('appt-type-back', 'Bram', zoom('6')),
        appointmentHistory(
          'appt-added',
          addedSpec,
          1,
          after(start, 9 * HOUR),
          undefined,
          {},
          EDITORS.marcus,
        ),
        appointmentHistory(
          'appt-resigned',
          resignedSpec,
          1,
          after(start, 10 * HOUR),
          {},
          resignedEnd,
          EDITORS.priya,
        ),
        appointmentHistory(
          'appt-type',
          typeSpec,
          1,
          after(start, 11 * HOUR),
          elected,
          convertedCase,
        ),
        appointmentHistory('appt-dates-only', datesSpec, 1, after(start, 12 * HOUR), {}, datesEnd),
        appointmentHistory(
          'appt-type-back',
          typeSpec,
          1,
          after(start, 13 * HOUR),
          elected,
          convertedCase,
        ),
        appointmentHistory(
          'appt-type-back',
          typeSpec,
          2,
          after(start, 15 * HOUR),
          convertedCase,
          elected,
        ),
        cardTrustee('contact-internal-only', 'Ivy', {
          public: contact('9'),
          internal: internalEnd,
        }),
        zoomHistory('one-change', 1, after(start, 9 * HOUR), zoom('1'), oneChange),
        zoomHistory('two-changes', 1, after(start, 10 * HOUR), zoom('2'), twoChangesFirst),
        zoomHistory('two-changes', 2, after(start, 15 * HOUR), twoChangesFirst, twoChangesSecond),
        zoomHistory('second-trustee', 1, after(start, 11 * HOUR), zoom('3'), secondTrustee),
        zoomHistory('older', 1, after(start, -2 * DAY + 9 * HOUR), zoom('4'), older),
        zoomHistory('mixed-status', 1, after(start, 13 * HOUR), zoom('5'), mixedStatus),
        zoomHistory('added-removed', 1, after(start, 9 * HOUR), noPasscode, zoom('7')),
        zoomHistory('added-removed', 2, after(start, 14 * HOUR), zoom('7'), noPasscode),
        zoomHistory('changed-back', 1, after(start, 10 * HOUR), zoom('8'), changedBackMid),
        zoomHistory('changed-back', 2, after(start, 16 * HOUR), changedBackMid, zoom('8')),
        zoomHistory('partly-cancels', 1, after(start, 11 * HOUR), zoom('9'), partlyMid),
        zoomHistory('partly-cancels', 2, after(start, 17 * HOUR), partlyMid, partlyFinal),
        zoomHistory('added', 1, after(start, 12 * HOUR), addedStart, zoom('0')),
        cardHistory(
          'contact-name',
          'AUDIT_NAME',
          1,
          after(start, 9 * HOUR),
          'Nell Contactdigest',
          'Nora Contactdigest',
        ),
        cardHistory(
          'contact-phone-steps',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 9 * HOUR),
          phoneA,
          phoneB,
        ),
        cardHistory(
          'contact-phone-steps',
          'AUDIT_PUBLIC_CONTACT',
          2,
          after(start, 15 * HOUR),
          phoneB,
          phoneC,
        ),
        cardHistory(
          'contact-website-added',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 10 * HOUR),
          websiteAddedStart,
          contact('2'),
        ),
        cardHistory(
          'contact-website-removed',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 11 * HOUR),
          contact('3'),
          websiteRemovedEnd,
        ),
        cardHistory(
          'contact-and-zoom',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 9 * HOUR),
          addressStart,
          addressEnd,
        ),
        zoomHistory('contact-and-zoom', 1, after(start, 10 * HOUR), zoom('6'), meetingIdEnd),
        cardHistory(
          'contact-changed-back',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 10 * HOUR),
          changedBackStart,
          contactChangedBackMid,
        ),
        cardHistory(
          'contact-changed-back',
          'AUDIT_PUBLIC_CONTACT',
          2,
          after(start, 16 * HOUR),
          contactChangedBackMid,
          changedBackStart,
        ),
        cardHistory(
          'contact-back-zoom-passcode',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 11 * HOUR),
          backPasscodeStart,
          backPasscodeMid,
        ),
        cardHistory(
          'contact-back-zoom-passcode',
          'AUDIT_PUBLIC_CONTACT',
          2,
          after(start, 17 * HOUR),
          backPasscodeMid,
          backPasscodeStart,
        ),
        zoomHistory(
          'contact-back-zoom-passcode',
          1,
          after(start, 12 * HOUR),
          zoom('6'),
          passcodeEnd,
        ),
        cardHistory(
          'contact-after-midnight',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 20 * HOUR),
          midnightA,
          midnightB,
        ),
        cardHistory(
          'contact-fax-changed',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 11 * HOUR),
          faxStart,
          faxEnd,
        ),
        // One hour after the day ends: belongs to the next day's email.
        cardHistory(
          'contact-after-midnight',
          'AUDIT_PUBLIC_CONTACT',
          2,
          after(end, HOUR),
          midnightB,
          midnightC,
        ),
        zoomHistory(
          'email-after-midnight',
          1,
          after(start, 9 * HOUR),
          zoom('2'),
          emailLaterZoomEnd,
        ),
        // One hour after the day ends: the email shows the public email before this change.
        cardHistory(
          'email-after-midnight',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(end, HOUR),
          emailLaterStart,
          emailLaterEnd,
        ),
        cardHistory(
          'zoom-link-after-midnight',
          'AUDIT_PUBLIC_CONTACT',
          1,
          after(start, 10 * HOUR),
          linkLaterAddressStart,
          linkLaterAddressEnd,
        ),
        // One hour after the day ends: the email shows the Zoom link before this change.
        zoomHistory('zoom-link-after-midnight', 1, after(end, HOUR), zoom('3'), linkLaterZoomEnd),
        cardHistory(
          'contact-internal-only',
          'AUDIT_INTERNAL_CONTACT',
          1,
          after(start, 13 * HOUR),
          internalStart,
          internalEnd,
        ),
        {
          id: 'seed-daily-zoom-history-appointment-only-1',
          documentType: 'AUDIT_APPOINTMENT',
          trusteeId: 'seed-daily-zoom-appointment-only',
          appointmentId: appointment('appointment-only', appointmentOnlySpec).id,
          before: { ...appointmentData(appointmentOnlySpec), status: 'inactive' },
          after: appointmentData(appointmentOnlySpec),
          updatedOn: appointmentOnlyChange,
          updatedBy: SEEDER,
          createdOn: appointmentOnlyChange,
          createdBy: SEEDER,
        },
      ],
    },
    {
      db: 'cams',
      collectionOrTable: 'trustee-appointments',
      data: [
        appointment('one-change', { divisionCode: '081', chapter: '7' }),
        appointment('one-change', { divisionCode: '111', chapter: '13' }),
        appointment('two-changes', { divisionCode: '081', chapter: '7' }),
        appointment('two-changes', { divisionCode: '087', chapter: '13' }),
        appointment('mixed-status', { divisionCode: '091', chapter: '7' }),
        appointment('mixed-status', { divisionCode: '111', chapter: '7', status: 'inactive' }),
        appointment('appointment-only', appointmentOnlySpec),
        ...cardSlugs.map((slug) => appointment(slug, { divisionCode: '081', chapter: '7' })),
        appointment('several-districts', { divisionCode: '081', chapter: '7' }),
        appointment('several-districts', { divisionCode: '087', chapter: '11-subchapter-v' }),
        appointment('several-districts', { divisionCode: '111', chapter: '13' }),
        appointment('appt-added', addedSpec),
        appointment('appt-added', { divisionCode: '111', chapter: '13' }),
        appointment('appt-resigned', resignedSpec, resignedEnd),
        appointment('appt-type', typeSpec, convertedCase),
        appointment('appt-dates-only', datesSpec, datesEnd),
        appointment('appt-type-back', typeSpec, elected),
      ],
    },
  ];
}

/**
 * Scenario: daily-zoom-digest (CAMS-989)
 * Database: cams only
 *
 * Seeds trustees with AUDIT_ZOOM_INFO history placed relative to the previous Eastern calendar
 * day (the day the daily Zoom digest covers), so the seed stays correct as dates move:
 *
 *   - seed-daily-zoom-one-change      one meeting ID change that day
 *   - seed-daily-zoom-two-changes     two changes that day (previous value comes from the first)
 *   - seed-daily-zoom-second-trustee  a change that day (a separate email)
 *   - seed-daily-zoom-older           a change two days earlier (must not be emailed)
 *   - seed-daily-zoom-mixed-status    a change that day
 *   - seed-daily-zoom-appointment-only an appointment change that day and no Zoom change
 *                                     (must not be emailed)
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
 *     previous day. Every trustee with a Zoom change that day is emailed again, not only seeded
 *     ones.
 *   - "older (must not be emailed)" holds only while the state is current. If lastProcessedDay
 *     is three or more days old (for example, locally, where the timer never ran), the run
 *     catches up through that day and emails it. Delete the state document first.
 */

import type { SeedContext, SeedOperation } from '../../runner.js';
import { getOwedEasternDays } from '@common/eastern-day-windows.js';
import { createTrusteeBase } from '../lib/test-data-utils.js';

const SEEDER = { id: 'SEED', name: 'Test Data Seeder' };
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

const COURTS = {
  '081': { courtId: '0208', courtName: 'Southern District of New York', division: 'Manhattan' },
  '087': { courtId: '0208', courtName: 'Southern District of New York', division: 'Manhattan' },
  '091': { courtId: '0209', courtName: 'Western District of New York', division: 'Buffalo' },
  '111': { courtId: '0311', courtName: 'District of Delaware', division: 'Wilmington' },
} as const;

type AppointmentSpec = {
  divisionCode: keyof typeof COURTS;
  chapter: '7' | '13';
  status?: 'active' | 'inactive';
};

function appointmentData({ divisionCode, chapter, status = 'active' }: AppointmentSpec) {
  const court = COURTS[divisionCode];
  return {
    chapter,
    appointmentType: chapter === '7' ? 'panel' : 'standing',
    courtId: court.courtId,
    courtName: court.courtName,
    courtDivisionName: court.division,
    divisionCodes: [divisionCode],
    appointedDate: '2020-01-01',
    effectiveDate: '2020-01-01',
    status,
  };
}

function appointment(slug: string, spec: AppointmentSpec) {
  return {
    id: `seed-daily-zoom-appt-${slug}-${spec.divisionCode}-ch${spec.chapter}`,
    documentType: 'TRUSTEE_APPOINTMENT',
    trusteeId: `seed-daily-zoom-${slug}`,
    ...appointmentData(spec),
    updatedOn: '2025-03-01T00:00:00.000Z',
    updatedBy: SEEDER,
  };
}

function zoomHistory(
  slug: string,
  n: number,
  updatedOn: string,
  before: Zoom | undefined,
  afterValue: Zoom,
) {
  return {
    id: `seed-daily-zoom-history-${slug}-${n}`,
    documentType: 'AUDIT_ZOOM_INFO',
    trusteeId: `seed-daily-zoom-${slug}`,
    before,
    after: afterValue,
    updatedOn,
    updatedBy: SEEDER,
    createdOn: updatedOn,
    createdBy: SEEDER,
  };
}

export async function generate(
  _ctx?: SeedContext,
  now: Date = new Date(),
): Promise<SeedOperation[]> {
  const { start } = getOwedEasternDays(undefined, now)[0];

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
      ],
    },
  ];
}

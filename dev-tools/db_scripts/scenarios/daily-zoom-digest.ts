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
 *
 * Recipients come from the '341-meeting-oversight' record in notification-routing.ts.
 * Re-seeding on a later day moves the history into the new previous day; the digest only emails
 * days it has not yet processed.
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
  passcode: string;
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

  return [
    {
      db: 'cams',
      collectionOrTable: 'trustees',
      data: [
        trustee('one-change', 'Olive', oneChange),
        trustee('two-changes', 'Tobias', twoChangesSecond),
        trustee('second-trustee', 'Sasha', secondTrustee),
        trustee('older', 'Oren', older),
        zoomHistory('one-change', 1, after(start, 9 * HOUR), zoom('1'), oneChange),
        zoomHistory('two-changes', 1, after(start, 10 * HOUR), zoom('2'), twoChangesFirst),
        zoomHistory('two-changes', 2, after(start, 15 * HOUR), twoChangesFirst, twoChangesSecond),
        zoomHistory('second-trustee', 1, after(start, 11 * HOUR), zoom('3'), secondTrustee),
        zoomHistory('older', 1, after(start, -2 * DAY + 9 * HOUR), zoom('4'), older),
      ],
    },
  ];
}

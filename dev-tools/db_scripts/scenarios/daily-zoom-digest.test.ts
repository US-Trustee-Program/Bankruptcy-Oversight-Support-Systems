import { describe, test, expect } from 'vitest';
import { getOwedEasternDays } from '@common/eastern-day-windows.js';
import type { SeedOperation } from '../../runner.js';
import { generate } from './daily-zoom-digest.js';

type Doc = Record<string, unknown> & { id: string; documentType: string; trusteeId: string };

function docsOf(ops: SeedOperation[], collection = 'trustees'): Doc[] {
  return ops.filter((op) => op.collectionOrTable === collection).flatMap((op) => op.data) as Doc[];
}

type Appointment = Doc & { chapter: string; status: string; divisionCodes: string[] };

async function appointmentsByTrustee(): Promise<Record<string, Appointment[]>> {
  const appointments = docsOf(
    await generate(undefined, NOW),
    'trustee-appointments',
  ) as Appointment[];
  return appointments.reduce<Record<string, Appointment[]>>(
    (byTrustee, appt) => ({
      ...byTrustee,
      [appt.trusteeId]: [...(byTrustee[appt.trusteeId] ?? []), appt],
    }),
    {},
  );
}

function summarize(appointments: Appointment[] = []) {
  return appointments
    .map((appt) => `${appt.status} ch${appt.chapter} ${appt.divisionCodes.join('+')}`)
    .sort();
}

const NOW = new Date('2026-12-08T15:00:00.000Z');
const PREVIOUS_DAY = getOwedEasternDays(undefined, NOW)[0];

function zoomHistoryInPreviousDay(docs: Doc[]) {
  return docs.filter(
    (doc) =>
      doc.documentType === 'AUDIT_ZOOM_INFO' &&
      String(doc.updatedOn) >= PREVIOUS_DAY.start &&
      String(doc.updatedOn) < PREVIOUS_DAY.end,
  );
}

describe('daily-zoom-digest scenario', () => {
  test('seeds Zoom history for the previous Eastern day: one change, two changes, and a second trustee', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    const countsByTrustee = zoomHistoryInPreviousDay(docs).reduce<Record<string, number>>(
      (counts, doc) => ({ ...counts, [doc.trusteeId]: (counts[doc.trusteeId] ?? 0) + 1 }),
      {},
    );
    expect(countsByTrustee).toEqual({
      'seed-daily-zoom-one-change': 1,
      'seed-daily-zoom-two-changes': 2,
      'seed-daily-zoom-second-trustee': 1,
      'seed-daily-zoom-mixed-status': 1,
      'seed-daily-zoom-added-removed': 2,
      'seed-daily-zoom-changed-back': 2,
      'seed-daily-zoom-partly-cancels': 2,
      'seed-daily-zoom-added': 1,
    });
  });

  test('seeds a Zoom change two days earlier that the digest must not include', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    const outside = docs.filter(
      (doc) => doc.documentType === 'AUDIT_ZOOM_INFO' && doc.trusteeId === 'seed-daily-zoom-older',
    );
    expect(outside).toHaveLength(1);
    expect(String(outside[0].updatedOn) < PREVIOUS_DAY.start).toBe(true);
  });

  test("each trustee's current Zoom info is the last change's after value", async () => {
    const docs = docsOf(await generate(undefined, NOW));

    // The appointment-only trustee has no Zoom history by design; its own test covers it.
    const withZoomHistory = docs.filter(
      (doc) =>
        doc.documentType === 'TRUSTEE' && doc.trusteeId !== 'seed-daily-zoom-appointment-only',
    );
    for (const trustee of withZoomHistory) {
      const history = docs
        .filter(
          (doc) => doc.documentType === 'AUDIT_ZOOM_INFO' && doc.trusteeId === trustee.trusteeId,
        )
        .sort((a, b) => String(a.updatedOn).localeCompare(String(b.updatedOn)));
      expect(trustee.zoomInfo).toEqual(history[history.length - 1].after);
    }
  });

  test("the second same-day change starts from the first change's result", async () => {
    const docs = docsOf(await generate(undefined, NOW));

    const [first, second] = zoomHistoryInPreviousDay(docs)
      .filter((doc) => doc.trusteeId === 'seed-daily-zoom-two-changes')
      .sort((a, b) => String(a.updatedOn).localeCompare(String(b.updatedOn)));
    expect(second.before).toEqual(first.after);
    expect(first.before).not.toEqual(first.after);
  });

  test('every id starts with seed- so unseed removes it', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    expect(docs.every((doc) => doc.id.startsWith('seed-'))).toBe(true);
  });

  test('seeds active appointments in two offices, chapters 7 and 13, for the one-change trustee', async () => {
    expect(summarize((await appointmentsByTrustee())['seed-daily-zoom-one-change'])).toEqual([
      'active ch13 111',
      'active ch7 081',
    ]);
  });

  test('seeds two active appointments in Manhattan divisions for the two-changes trustee', async () => {
    expect(summarize((await appointmentsByTrustee())['seed-daily-zoom-two-changes'])).toEqual([
      'active ch13 087',
      'active ch7 081',
    ]);
  });

  test('seeds no appointments for the second trustee, so the office is unknown', async () => {
    expect((await appointmentsByTrustee())['seed-daily-zoom-second-trustee']).toBeUndefined();
  });

  test('seeds one active and one inactive appointment in different offices', async () => {
    expect(summarize((await appointmentsByTrustee())['seed-daily-zoom-mixed-status'])).toEqual([
      'active ch7 091',
      'inactive ch7 111',
    ]);
  });

  test('seeds an appointment change, and no Zoom change, on the previous day for one trustee', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    const history = docs.filter((doc) => doc.trusteeId === 'seed-daily-zoom-appointment-only');
    expect(history.filter((doc) => doc.documentType === 'AUDIT_ZOOM_INFO')).toEqual([]);
    const appointmentChanges = history.filter((doc) => doc.documentType === 'AUDIT_APPOINTMENT');
    expect(appointmentChanges).toHaveLength(1);
    expect(String(appointmentChanges[0].updatedOn) >= PREVIOUS_DAY.start).toBe(true);
    expect(String(appointmentChanges[0].updatedOn) < PREVIOUS_DAY.end).toBe(true);
    expect((await appointmentsByTrustee())['seed-daily-zoom-appointment-only']).toHaveLength(1);
  });

  test('every appointment id starts with seed- so unseed removes it', async () => {
    const appointments = docsOf(await generate(undefined, NOW), 'trustee-appointments');

    expect(appointments.length).toBeGreaterThan(0);
    expect(appointments.every((doc) => doc.id.startsWith('seed-'))).toBe(true);
  });

  /** Zoom items whose value after the day's last change differs from before its first change. */
  function netChangedItems(docs: Doc[], trusteeId: string): string[] {
    const history = zoomHistoryInPreviousDay(docs)
      .filter((doc) => doc.trusteeId === trusteeId)
      .sort((a, b) => String(a.updatedOn).localeCompare(String(b.updatedOn)));
    const start = (history[0].before ?? {}) as Record<string, unknown>;
    const end = (history[history.length - 1].after ?? {}) as Record<string, unknown>;
    return ['link', 'phone', 'meetingId', 'passcode', 'accountEmail'].filter(
      (key) => start[key] !== end[key],
    );
  }

  test('seeds two trustees whose Zoom changes that day cancel out', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    expect(netChangedItems(docs, 'seed-daily-zoom-added-removed')).toEqual([]);
    expect(netChangedItems(docs, 'seed-daily-zoom-changed-back')).toEqual([]);
    const addedRemoved = zoomHistoryInPreviousDay(docs).filter(
      (doc) => doc.trusteeId === 'seed-daily-zoom-added-removed',
    );
    expect(addedRemoved.some((doc) => (doc.after as Record<string, unknown>)?.passcode)).toBe(true);
  });

  test('seeds a trustee whose meeting ID cancels out while the phone really changes', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    expect(netChangedItems(docs, 'seed-daily-zoom-partly-cancels')).toEqual(['phone']);
    const meetingIds = zoomHistoryInPreviousDay(docs)
      .filter((doc) => doc.trusteeId === 'seed-daily-zoom-partly-cancels')
      .map((doc) => (doc.after as Record<string, unknown>).meetingId);
    expect(new Set(meetingIds).size).toBe(2);
  });

  test('seeds a trustee whose passcode was added that day', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    expect(netChangedItems(docs, 'seed-daily-zoom-added')).toEqual(['passcode']);
    const [record] = zoomHistoryInPreviousDay(docs).filter(
      (doc) => doc.trusteeId === 'seed-daily-zoom-added',
    );
    expect((record.before as Record<string, unknown>).passcode).toBeUndefined();
  });
});

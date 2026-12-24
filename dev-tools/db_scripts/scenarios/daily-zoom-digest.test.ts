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
      'seed-daily-zoom-contact-and-zoom': 1,
      'seed-daily-zoom-contact-back-zoom-passcode': 1,
      'seed-daily-zoom-email-after-midnight': 1,
      'seed-daily-zoom-several-districts': 1,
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

    // Trustees with no Zoom history (appointment-only, most CAMS-990 trustees) are covered by
    // their own tests.
    const withZoomHistory = docs.filter(
      (doc) =>
        doc.documentType === 'TRUSTEE' &&
        docs.some(
          (other) => other.documentType === 'AUDIT_ZOOM_INFO' && other.trusteeId === doc.trusteeId,
        ),
    );
    expect(withZoomHistory.map((trustee) => trustee.trusteeId).sort()).toEqual([
      'seed-daily-zoom-added',
      'seed-daily-zoom-added-removed',
      'seed-daily-zoom-changed-back',
      'seed-daily-zoom-contact-and-zoom',
      'seed-daily-zoom-contact-back-zoom-passcode',
      'seed-daily-zoom-email-after-midnight',
      'seed-daily-zoom-mixed-status',
      'seed-daily-zoom-older',
      'seed-daily-zoom-one-change',
      'seed-daily-zoom-partly-cancels',
      'seed-daily-zoom-second-trustee',
      'seed-daily-zoom-several-districts',
      'seed-daily-zoom-two-changes',
      'seed-daily-zoom-zoom-link-after-midnight',
    ]);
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

  test('no two seeded documents share an id', async () => {
    const ops = await generate(undefined, NOW);
    const ids = [...docsOf(ops), ...docsOf(ops, 'trustee-appointments')].map((doc) => doc.id);

    expect(new Set(ids).size).toBe(ids.length);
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

  describe('name and public contact changes (CAMS-990)', () => {
    const CARD_TRUSTEES = [
      'seed-daily-zoom-contact-name',
      'seed-daily-zoom-contact-phone-steps',
      'seed-daily-zoom-contact-website-added',
      'seed-daily-zoom-contact-website-removed',
      'seed-daily-zoom-contact-and-zoom',
      'seed-daily-zoom-contact-changed-back',
      'seed-daily-zoom-contact-back-zoom-passcode',
      'seed-daily-zoom-contact-after-midnight',
      'seed-daily-zoom-contact-internal-only',
      'seed-daily-zoom-contact-fax-changed',
      'seed-daily-zoom-email-after-midnight',
      'seed-daily-zoom-zoom-link-after-midnight',
    ];

    function historyOf(docs: Doc[], trusteeId: string, documentType: string): Doc[] {
      return docs
        .filter((doc) => doc.trusteeId === trusteeId && doc.documentType === documentType)
        .sort((a, b) => String(a.updatedOn).localeCompare(String(b.updatedOn)));
    }

    function inPreviousDay(doc: Doc): boolean {
      return (
        String(doc.updatedOn) >= PREVIOUS_DAY.start && String(doc.updatedOn) < PREVIOUS_DAY.end
      );
    }

    /** Name and public contact items whose end-of-day value differs from their start-of-day value. */
    function netChangedCardItems(docs: Doc[], trusteeId: string): string[] {
      const changed: string[] = [];
      const names = historyOf(docs, trusteeId, 'AUDIT_NAME').filter(inPreviousDay);
      if (names.length && names[0].before !== names[names.length - 1].after) changed.push('name');
      const contacts = historyOf(docs, trusteeId, 'AUDIT_PUBLIC_CONTACT').filter(inPreviousDay);
      if (contacts.length) {
        const start = (contacts[0].before ?? {}) as Record<string, unknown>;
        const end = (contacts[contacts.length - 1].after ?? {}) as Record<string, unknown>;
        for (const key of ['companyName', 'address', 'phones', 'email', 'website']) {
          if (JSON.stringify(start[key]) !== JSON.stringify(end[key])) changed.push(key);
        }
      }
      return changed;
    }

    function trusteeDoc(docs: Doc[], trusteeId: string): Doc {
      return docs.find((doc) => doc.documentType === 'TRUSTEE' && doc.trusteeId === trusteeId)!;
    }

    test('seeds each trustee with one active chapter 7 appointment in Manhattan', async () => {
      const byTrustee = await appointmentsByTrustee();

      for (const trusteeId of CARD_TRUSTEES) {
        expect(summarize(byTrustee[trusteeId])).toEqual(['active ch7 081']);
      }
    });

    test("each trustee's live name, public and internal contact are the last change's after value", async () => {
      const docs = docsOf(await generate(undefined, NOW));

      const pairs = CARD_TRUSTEES.flatMap((trusteeId) =>
        [
          ['AUDIT_NAME', 'name'],
          ['AUDIT_PUBLIC_CONTACT', 'public'],
          ['AUDIT_INTERNAL_CONTACT', 'internal'],
        ]
          .map(([documentType, field]) => ({
            trusteeId,
            live: trusteeDoc(docs, trusteeId)[field],
            history: historyOf(docs, trusteeId, documentType),
          }))
          .filter(({ history }) => history.length > 0),
      );

      // Every trustee has at least one name, public or internal contact change.
      expect([...new Set(pairs.map(({ trusteeId }) => trusteeId))]).toEqual(CARD_TRUSTEES);
      expect(pairs.map(({ live }) => live)).toEqual(
        pairs.map(({ history }) => history[history.length - 1].after),
      );
    });

    test('a name change that day changes only the name', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-contact-name';

      expect(netChangedCardItems(docs, trusteeId)).toEqual(['name']);
      expect(historyOf(docs, trusteeId, 'AUDIT_NAME').every(inPreviousDay)).toBe(true);
    });

    test('a public phone changed A to B to C that day starts at A and ends at C', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const history = historyOf(
        docs,
        'seed-daily-zoom-contact-phone-steps',
        'AUDIT_PUBLIC_CONTACT',
      );

      expect(history).toHaveLength(2);
      expect(history.every(inPreviousDay)).toBe(true);
      expect(history[1].before).toEqual(history[0].after);
      const phones = [history[0].before, history[0].after, history[1].after].map(
        (contact) => (contact as { phones: { number: string }[] }).phones[0].number,
      );
      expect(new Set(phones).size).toBe(3);
      expect(netChangedCardItems(docs, 'seed-daily-zoom-contact-phone-steps')).toEqual(['phones']);
    });

    test('a public Fax number changed that day leaves the Office number alone', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-contact-fax-changed';
      const [record] = historyOf(docs, trusteeId, 'AUDIT_PUBLIC_CONTACT');
      const phonesOf = (contact: unknown) =>
        (contact as { phones: { number: string; type: string }[] }).phones;

      expect(netChangedCardItems(docs, trusteeId)).toEqual(['phones']);
      const [officeBefore, faxBefore] = phonesOf(record.before);
      const [officeAfter, faxAfter] = phonesOf(record.after);
      expect(officeAfter).toEqual(officeBefore);
      expect([faxBefore.type, faxAfter.type]).toEqual(['fax', 'fax']);
      expect(faxAfter.number).not.toBe(faxBefore.number);
    });

    test('a website added that day has no website before', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const [record] = historyOf(
        docs,
        'seed-daily-zoom-contact-website-added',
        'AUDIT_PUBLIC_CONTACT',
      );

      expect(inPreviousDay(record)).toBe(true);
      expect((record.before as Record<string, unknown>).website).toBeUndefined();
      expect(netChangedCardItems(docs, 'seed-daily-zoom-contact-website-added')).toEqual([
        'website',
      ]);
    });

    test('a website removed that day has no website after', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const [record] = historyOf(
        docs,
        'seed-daily-zoom-contact-website-removed',
        'AUDIT_PUBLIC_CONTACT',
      );

      expect(inPreviousDay(record)).toBe(true);
      expect((record.after as Record<string, unknown>).website).toBeUndefined();
      expect(netChangedCardItems(docs, 'seed-daily-zoom-contact-website-removed')).toEqual([
        'website',
      ]);
    });

    test('an address change and a Zoom meeting ID change on the same trustee that day', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-contact-and-zoom';

      expect(netChangedCardItems(docs, trusteeId)).toEqual(['address']);
      expect(netChangedItems(docs, trusteeId)).toEqual(['meetingId']);
    });

    test('a public phone changed and changed back that day, with no Zoom change', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-contact-changed-back';

      expect(historyOf(docs, trusteeId, 'AUDIT_PUBLIC_CONTACT').filter(inPreviousDay)).toHaveLength(
        2,
      );
      expect(netChangedCardItems(docs, trusteeId)).toEqual([]);
      expect(historyOf(docs, trusteeId, 'AUDIT_ZOOM_INFO')).toEqual([]);
    });

    test('a public phone changed back beside a real Zoom passcode change that day', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-contact-back-zoom-passcode';

      expect(historyOf(docs, trusteeId, 'AUDIT_PUBLIC_CONTACT').filter(inPreviousDay)).toHaveLength(
        2,
      );
      expect(netChangedCardItems(docs, trusteeId)).toEqual([]);
      expect(netChangedItems(docs, trusteeId)).toEqual(['passcode']);
    });

    test('a public phone changed that day and again one hour after the day ends', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const [during, afterDay] = historyOf(
        docs,
        'seed-daily-zoom-contact-after-midnight',
        'AUDIT_PUBLIC_CONTACT',
      );

      expect(inPreviousDay(during)).toBe(true);
      expect(afterDay.updatedOn).toBe(
        new Date(Date.parse(PREVIOUS_DAY.end) + 60 * 60 * 1000).toISOString(),
      );
      expect(afterDay.before).toEqual(during.after);
      expect(netChangedCardItems(docs, 'seed-daily-zoom-contact-after-midnight')).toEqual([
        'phones',
      ]);
    });

    const ONE_HOUR_AFTER_DAY = new Date(
      Date.parse(PREVIOUS_DAY.end) + 60 * 60 * 1000,
    ).toISOString();

    test('a Zoom meeting ID changed that day and the public email changed only after it ended', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-email-after-midnight';
      const [contactChange] = historyOf(docs, trusteeId, 'AUDIT_PUBLIC_CONTACT');

      expect(netChangedItems(docs, trusteeId)).toEqual(['meetingId']);
      expect(historyOf(docs, trusteeId, 'AUDIT_PUBLIC_CONTACT')).toHaveLength(1);
      expect(contactChange.updatedOn).toBe(ONE_HOUR_AFTER_DAY);
      expect((contactChange.before as Record<string, unknown>).email).not.toEqual(
        (contactChange.after as Record<string, unknown>).email,
      );
    });

    test('a public address changed that day and the Zoom link changed only after it ended', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-zoom-link-after-midnight';
      const [zoomChange] = historyOf(docs, trusteeId, 'AUDIT_ZOOM_INFO');

      expect(netChangedCardItems(docs, trusteeId)).toEqual(['address']);
      expect(historyOf(docs, trusteeId, 'AUDIT_ZOOM_INFO')).toHaveLength(1);
      expect(zoomChange.updatedOn).toBe(ONE_HOUR_AFTER_DAY);
      expect((zoomChange.before as Record<string, unknown>).link).not.toEqual(
        (zoomChange.after as Record<string, unknown>).link,
      );
    });

    test('an internal contact change that day is the only history for its trustee', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const history = docs.filter(
        (doc) =>
          doc.trusteeId === 'seed-daily-zoom-contact-internal-only' &&
          doc.documentType !== 'TRUSTEE',
      );

      expect(history.map((doc) => doc.documentType)).toEqual(['AUDIT_INTERNAL_CONTACT']);
      expect(inPreviousDay(history[0])).toBe(true);
      expect(history[0].before).not.toEqual(history[0].after);
    });
  });

  describe('who made the changes, and several districts (CAMS-990 Slice 3)', () => {
    function historyOf(docs: Doc[], trusteeId: string, documentType: string): Doc[] {
      return docs
        .filter((doc) => doc.trusteeId === trusteeId && doc.documentType === documentType)
        .sort((a, b) => String(a.updatedOn).localeCompare(String(b.updatedOn)));
    }

    function inPreviousDay(doc: Doc): boolean {
      return (
        String(doc.updatedOn) >= PREVIOUS_DAY.start && String(doc.updatedOn) < PREVIOUS_DAY.end
      );
    }

    test("two different people change one trustee's public contact that day", async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-two-editors';
      const history = historyOf(docs, trusteeId, 'AUDIT_PUBLIC_CONTACT');
      const live = docs.find(
        (doc) => doc.documentType === 'TRUSTEE' && doc.trusteeId === trusteeId,
      )!;

      expect(history.every(inPreviousDay)).toBe(true);
      expect(history.map((doc) => (doc.updatedBy as { name: string }).name)).toEqual([
        'Lee, Jordan',
        'Natarajan, Priya',
      ]);
      expect(history[0].before).not.toEqual(history[history.length - 1].after);
      expect(live.public).toEqual(history[history.length - 1].after);
    });

    test('a trustee with a Zoom change has chapters 7 and 11 Subchapter V in one district and chapter 13 in another', async () => {
      const docs = docsOf(await generate(undefined, NOW));
      const trusteeId = 'seed-daily-zoom-several-districts';
      const history = historyOf(docs, trusteeId, 'AUDIT_ZOOM_INFO');
      const live = docs.find(
        (doc) => doc.documentType === 'TRUSTEE' && doc.trusteeId === trusteeId,
      )!;

      expect(summarize((await appointmentsByTrustee())[trusteeId])).toEqual([
        'active ch11-subchapter-v 087',
        'active ch13 111',
        'active ch7 081',
      ]);
      expect(history.map(inPreviousDay)).toEqual([true]);
      expect(live.zoomInfo).toEqual(history[0].after);
    });
  });

  describe('appointment changes (CAMS-990 Slice 4)', () => {
    async function appointmentHistory(slug: string) {
      const ops = await generate(undefined, NOW);
      const history = docsOf(ops)
        .filter(
          (doc) =>
            doc.trusteeId === `seed-daily-zoom-${slug}` && doc.documentType === 'AUDIT_APPOINTMENT',
        )
        .sort((a, b) => String(a.updatedOn).localeCompare(String(b.updatedOn)));
      const live = docsOf(ops, 'trustee-appointments').filter(
        (doc) => doc.trusteeId === `seed-daily-zoom-${slug}`,
      );
      return { history, live };
    }

    /** The fields that differ, or ['(added)'] when there was no appointment before. */
    function changedKeys(before: unknown, afterValue: unknown): string[] {
      if (before === undefined) return ['(added)'];
      const start = (before ?? {}) as Record<string, unknown>;
      const end = (afterValue ?? {}) as Record<string, unknown>;
      return [...new Set([...Object.keys(start), ...Object.keys(end)])]
        .filter((key) => JSON.stringify(start[key]) !== JSON.stringify(end[key]))
        .sort();
    }

    test.each([
      ['appt-added', ['(added)']],
      ['appt-resigned', ['appointmentType', 'effectiveDate', 'status']],
      ['appt-type', ['appointmentType']],
      ['appt-dates-only', ['appointedDate']],
      ['appt-type-back', []],
    ])(
      '%s: appointment history that day, ending at the live appointment, changes %j',
      async (slug, expectedKeys) => {
        const { history, live } = await appointmentHistory(slug);

        expect(history.length).toBeGreaterThan(0);
        expect(
          history.every(
            (doc) =>
              String(doc.updatedOn) >= PREVIOUS_DAY.start &&
              String(doc.updatedOn) < PREVIOUS_DAY.end,
          ),
        ).toBe(true);
        const last = history[history.length - 1];
        const appointment = live.find((doc) => doc.id === last.appointmentId)!;
        // History snapshots also carry the legacy divisionCode; live seeded appointments do not.
        const { divisionCode: _legacy, ...afterFields } = last.after as Record<string, unknown>;
        expect(appointment).toEqual(expect.objectContaining(afterFields));
        expect(changedKeys(history[0].before, last.after)).toEqual(expectedKeys);
      },
    );

    test('the trustee with an added appointment also has an unchanged one in another district', async () => {
      expect(summarize((await appointmentsByTrustee())['seed-daily-zoom-appt-added'])).toEqual([
        'active ch13 111',
        'active ch7 081',
      ]);
    });

    test('the resignation is a chapter 11 Subchapter V appointment', async () => {
      expect(summarize((await appointmentsByTrustee())['seed-daily-zoom-appt-resigned'])).toEqual([
        'resigned ch11-subchapter-v 087',
      ]);
    });
  });
});

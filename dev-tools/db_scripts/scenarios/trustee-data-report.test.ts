import { describe, test, expect } from 'vitest';
import type { SeedOperation } from '../../runner.js';
import { generate, MISSING_TOD_ID, SEED_EDITOR } from './trustee-data-report.js';
import { TOD_SEED_ID_MAX, TOD_SEED_ID_MIN } from '../lib/tod-seed-ids.js';

type Row = Record<string, unknown>;
type CamsTrustee = { id: string; trusteeId: string; legacy: { truIds: string[] } };
type CamsAppointment = {
  id: string;
  trusteeId: string;
  chapter: string;
  appointmentType: string;
  courtId: string;
  divisionCodes: string[];
  status: string;
  appointedDate: string;
  effectiveDate: string;
};

/** The rows of every operation on the table, as the scenario splits one table across operations. */
function rowsOf(ops: SeedOperation[], table: string): Row[] {
  return ops.filter((op) => op.collectionOrTable === table).flatMap((op) => op.data);
}

/** The trustee documents, without the history documents seeded into the same collection. */
function trusteesOf(ops: SeedOperation[]): CamsTrustee[] {
  return (rowsOf(ops, 'trustees') as (CamsTrustee & { documentType: string })[]).filter(
    (doc) => doc.documentType === 'TRUSTEE',
  );
}

describe('trustee-data-report scenario', () => {
  test('should keep every TOD row inside the reserved seed ID range, so unseed removes it', async () => {
    const ops = await generate();
    const ids = [
      ...rowsOf(ops, 'TRUSTEES').map((row) => row.ID as number),
      ...rowsOf(ops, 'CHAPTER_DETAILS').map((row) => row.TRU_ID as number),
    ];

    expect(ids.length).toBeGreaterThan(0);
    ids.forEach((id) => {
      expect(id).toBeGreaterThanOrEqual(TOD_SEED_ID_MIN);
      expect(id).toBeLessThanOrEqual(TOD_SEED_ID_MAX);
    });
  });

  test('should give every TOD trustee at least one appointment row, and no trustee two rows for a chapter', async () => {
    const ops = await generate();
    const trusteeIds = rowsOf(ops, 'TRUSTEES').map((row) => row.ID);
    const rows = rowsOf(ops, 'CHAPTER_DETAILS');

    expect(new Set(rows.map((row) => row.TRU_ID))).toEqual(new Set(trusteeIds));
    expect(new Set(rows.map((row) => `${row.TRU_ID}-${row.CHAPTER}`)).size).toBe(rows.length);
  });

  describe('appointment cases', () => {
    // How the load translates the seed's TOD rows: Southern New York maps to 0208, whose
    // divisions are 081, 084 and 087; any other district cannot be translated.
    const LOAD: Record<string, { appointmentType: string; status: string }> = {
      '7 PA': { appointmentType: 'panel', status: 'active' },
      '7 PR': { appointmentType: 'panel', status: 'resigned' },
      '13 S': { appointmentType: 'standing', status: 'active' },
    };
    const SDNY_DIVISION_COUNT = 3;

    /** What the report finds for a seeded trustee, its linked TOD records read in the given order. */
    async function findings(slug: string, todOrder = (ids: string[]) => ids): Promise<string[]> {
      const ops = await generate();
      const trustee = trusteesOf(ops).find(
        (t) => t.trusteeId === `seed-trustee-data-report-${slug}`,
      )!;
      const todRows = todOrder(trustee.legacy.truIds).flatMap((id) =>
        rowsOf(ops, 'CHAPTER_DETAILS').filter((row) => String(row.TRU_ID) === id),
      );
      const result: string[] = [];
      const expected = new Map<
        string,
        { status: string; appointed: unknown; effective: unknown }
      >();
      for (const row of todRows) {
        if (row.DISTRICT !== 'Southern' || row.SERVING_STATE !== 'New York') {
          result.push('not translated');
          continue;
        }
        const { appointmentType, status } = LOAD[`${row.CHAPTER} ${row.STATUS}`];
        const key = `${row.CHAPTER} ${appointmentType}`;
        if (!expected.has(key)) {
          expected.set(key, {
            status,
            appointed: row.APPOINTED_DATE,
            effective: row.STATUS_EFF_DATE,
          });
        }
      }
      const cams = (rowsOf(ops, 'trustee-appointments') as CamsAppointment[]).filter(
        (a) => a.trusteeId === trustee.trusteeId,
      );
      const camsKeys = new Set(cams.map((a) => `${a.chapter} ${a.appointmentType}`));
      expected.forEach((_, key) => {
        if (!camsKeys.has(key)) result.push(`tod-only ${key}`);
      });
      for (const appointment of cams) {
        const key = `${appointment.chapter} ${appointment.appointmentType}`;
        const tod = expected.get(key);
        if (!tod) {
          result.push(`cams-only ${key}`);
          continue;
        }
        if (appointment.status !== tod.status) result.push('status');
        if (appointment.appointedDate !== tod.appointed) result.push('appointedDate');
        if (appointment.effectiveDate !== tod.effective) result.push('effectiveDate');
        if (appointment.divisionCodes.length < SDNY_DIVISION_COUNT) result.push(`narrowed ${key}`);
      }
      return result;
    }

    test.each([
      ['exact-match', ['narrowed 13 standing']],
      ['name', ['tod-only 13 standing']],
      ['company', ['not translated', 'cams-only 13 standing']],
      ['public-address', ['tod-only 7 panel', 'cams-only 7 off-panel']],
      ['internal-address', ['status']],
      ['phone', ['appointedDate']],
      ['email', ['effectiveDate']],
      ['split-street', []],
      ['merged', []],
      ['merged-less-complete', []],
      ['merged-internal-address', []],
    ])('should give the %s trustee exactly the findings %j', async (slug, expected) => {
      expect(await findings(slug)).toEqual(expected);
    });

    test('should seed a merged trustee whose second TOD record would differ, so it shows that the first wins', async () => {
      expect(await findings('merged', (ids) => [...ids].reverse())).toEqual([
        'status',
        'appointedDate',
        'effectiveDate',
      ]);
    });

    test('should put CAMS appointments in Southern New York, on seeded trustees only', async () => {
      const ops = await generate();
      const trusteeIds = new Set(trusteesOf(ops).map((t) => t.trusteeId));
      const appointments = rowsOf(ops, 'trustee-appointments') as CamsAppointment[];

      expect(appointments.length).toBeGreaterThan(0);
      appointments.forEach((appointment) => {
        expect(trusteeIds.has(appointment.trusteeId)).toBe(true);
        expect(appointment.courtId).toBe('0208');
      });
    });
  });

  describe('merged trustees whose CAMS contact is not the most complete record', () => {
    type Profile = {
      trusteeId: string;
      legacy: { truIds: string[] };
      public: { companyName?: string; email?: string };
      internal?: { address: { address1: string } };
    };

    async function seeded(slug: string) {
      const ops = await generate();
      const trustee = (trusteesOf(ops) as unknown as Profile[]).find(
        (t) => t.trusteeId === `seed-trustee-data-report-${slug}`,
      )!;
      const [first, second] = trustee.legacy.truIds.map((id) =>
        rowsOf(ops, 'TRUSTEES').find((row) => String(row.ID) === id)!,
      );
      return { trustee, first, second };
    }

    test('should hold the less complete record: the other record has a company, CAMS has none', async () => {
      const { trustee, first, second } = await seeded('merged-less-complete');
      expect(first.COMPANY).toBeNull();
      expect(second.COMPANY).toBeTruthy();
      expect(trustee.public.companyName).toBeUndefined();
    });

    test("should hold the second record's public email and the first record's internal address", async () => {
      const { trustee, first, second } = await seeded('merged-internal-address');
      expect(trustee.public.email).toBe(second.EMAIL_ADDRESS);
      expect(trustee.public.email).not.toBe(first.EMAIL_ADDRESS);
      expect(second.STREET_A2).toBeNull();
      expect(trustee.internal?.address.address1).toBe(first.STREET_A2);
    });
  });

  test('should link 11 CAMS trustees to TOD, leave 3 TOD trustees unlinked, and add 1 CAMS-only trustee', async () => {
    const ops = await generate();
    const todIds = new Set(rowsOf(ops, 'TRUSTEES').map((row) => String(row.ID)));
    const cams = trusteesOf(ops);
    const linked = cams.filter((trustee) => trustee.legacy.truIds.some((id) => todIds.has(id)));
    const camsOnly = cams.filter((trustee) => !linked.includes(trustee));
    const linkedTodIds = new Set(linked.flatMap((trustee) => trustee.legacy.truIds));

    expect(linked).toHaveLength(11);
    expect([...todIds].filter((id) => !linkedTodIds.has(id))).toHaveLength(3);
    expect(camsOnly.map((trustee) => trustee.legacy.truIds)).toEqual([[String(MISSING_TOD_ID)]]);
  });

  test('should include unlinked TOD trustees that are active, active only on 12CBC, and with an empty status', async () => {
    const ops = await generate();
    const cams = trusteesOf(ops);
    const linkedTodIds = new Set(cams.flatMap((trustee) => trustee.legacy.truIds));
    const unlinked = rowsOf(ops, 'CHAPTER_DETAILS').filter(
      (row) => !linkedTodIds.has(String(row.TRU_ID)),
    );

    expect(unlinked.map(({ CHAPTER, STATUS }) => ({ CHAPTER, STATUS }))).toEqual([
      { CHAPTER: '7', STATUS: 'PA' },
      { CHAPTER: '7', STATUS: '' },
      { CHAPTER: '12CBC', STATUS: '2' },
    ]);
  });

  test.each(['trustees', 'trustee-appointments'])(
    'should give every %s document a unique seed- id, so unseed removes it',
    async (collection) => {
      const docs = (await generate())
        .filter((op) => op.collectionOrTable === collection)
        .flatMap((op) => op.data) as { id: string }[];

      expect(docs.length).toBeGreaterThan(0);
      docs.forEach((doc) => expect(doc.id).toMatch(/^seed-/));
      expect(new Set(docs.map((doc) => doc.id)).size).toBe(docs.length);
    },
  );

  test('should seed TOD before CAMS, with keys for the SQL upserts', async () => {
    const ops = await generate();

    expect(
      ops.map(({ db, collectionOrTable, primaryKey }) => [db, collectionOrTable, primaryKey]),
    ).toEqual([
      ['ats', 'TRUSTEES', 'ID'],
      ['ats', 'CHAPTER_DETAILS', ['TRU_ID', 'CHAPTER']],
      ['cams', 'trustees', undefined],
      ['cams', 'trustees', undefined],
      ['cams', 'trustee-appointments', undefined],
    ]);
  });

  describe('cause history', () => {
    type History = {
      id: string;
      documentType: string;
      trusteeId: string;
      appointmentId?: string;
      before?: Record<string, unknown>;
      after?: Record<string, unknown>;
      updatedBy: { id: string; name: string };
      updatedOn: string;
    };
    const historyOf = async () => {
      const ops = await generate();
      return ops
        .filter((op) => op.collectionOrTable === 'trustees')
        .flatMap((op) => op.data)
        .filter((doc) => String(doc.documentType).startsWith('AUDIT_')) as History[];
    };
    const forTrustee = async (slug: string) =>
      (await historyOf()).filter((h) => h.trusteeId === `seed-trustee-data-report-${slug}`);

    test('should seed history only for the six cause cases, all for seeded trustees', async () => {
      const ops = await generate();
      const trusteeIds = new Set(trusteesOf(ops).map((t) => t.trusteeId));
      const history = await historyOf();

      expect(
        history.map((h) => h.trusteeId.replace('seed-trustee-data-report-', '')).sort(),
      ).toEqual(['cams-only', 'company', 'email', 'internal-address', 'phone', 'public-address']);
      history.forEach((h) => expect(trusteeIds.has(h.trusteeId)).toBe(true));
    });

    test("should record a user's change to Morgan Caller's phone, and nothing else changed", async () => {
      const [edit] = await forTrustee('phone');
      expect(edit.updatedBy).toEqual(SEED_EDITOR);
      expect(edit.before).toEqual({
        ...edit.after,
        phone: { number: '217-555-0125' },
      });
    });

    test('should record an email-only change for Kai Mover, whose address differs', async () => {
      const [edit] = await forTrustee('public-address');
      expect(edit.updatedBy).toEqual(SEED_EDITOR);
      expect({ ...edit.before, email: undefined }).toEqual({ ...edit.after, email: undefined });
      expect(edit.before?.email).not.toEqual(edit.after?.email);
    });

    test("should record the system's change to Noel Mailer's email", async () => {
      const [edit] = await forTrustee('email');
      expect(edit.updatedBy.id).toBe('SYSTEM');
    });

    test("should record a status change on Lane Backoffice's seeded chapter 7 appointment", async () => {
      const [edit] = await forTrustee('internal-address');
      const ops = await generate();
      const appointment = (rowsOf(ops, 'trustee-appointments') as CamsAppointment[]).find(
        (a) => a.id === edit.appointmentId,
      )!;

      expect(edit.documentType).toBe('AUDIT_APPOINTMENT');
      expect(edit.before?.status).toBe('active');
      expect(edit.after?.status).toBe(appointment.status);
    });

    test("should record a user's change to Jamie Firm's company name before notification emails began", async () => {
      const [edit] = await forTrustee('company');
      expect(edit.updatedBy).toEqual(SEED_EDITOR);
      expect(edit.updatedOn < '2026-07-08').toBe(true);
      expect(edit.before).toEqual({ ...edit.after, companyName: 'Old Firm LLP' });
      expect(edit.after?.companyName).toBe('New Firm LLP');
    });

    test('should record the creation of the CAMS-only trustee with no before value', async () => {
      const [edit] = await forTrustee('cams-only');
      expect(edit).toEqual(
        expect.objectContaining({ documentType: 'AUDIT_NAME', after: 'Xen Native' }),
      );
      expect(edit).not.toHaveProperty('before');
      expect(edit.updatedBy).toEqual(SEED_EDITOR);
    });
  });
});

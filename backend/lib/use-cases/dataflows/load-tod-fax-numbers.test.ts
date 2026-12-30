import { beforeEach, describe, expect, test, vi } from 'vitest';
import MockData from '@common/cams/test-utilities/mock-data';
import { TOD_FAX_LOAD_USER_REFERENCE } from '@common/cams/auditable';
import { PublicContactInformation, TypedPhoneNumber } from '@common/cams/contact';
import { Trustee, TrusteeHistory, TrusteePublicContactHistory } from '@common/cams/trustees';
import { publicContactSpec } from '@common/cams/trustees-validators';
import { validateObject } from '@common/cams/validation';
import { ApplicationContext } from '../../adapters/types/basic';
import { AtsTrusteeRecord } from '../../adapters/types/ats.types';
import { MockAtsGateway } from '../../adapters/gateways/ats/ats.mock.gateway';
import { transformTrusteeRecord } from '../../adapters/gateways/ats/cleansing/ats-mappings';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';
import factory from '../../factory';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { ObjectStorageGateway } from '../gateways.types';
import LoadTodFaxNumbers, {
  FaxLoadPassOutcome,
  FaxLoadState,
  INITIAL_FAX_LOAD_STATE,
} from './load-tod-fax-numbers';

const FAX = '212-555-0199';
const OTHER_FAX = '212-555-0144';
const OFFICE: TypedPhoneNumber = { number: '212-555-0100', type: 'office' };
const USER = { id: 'alex', name: 'Alex Admin' };

function todRecord(ID: number, override: Partial<AtsTrusteeRecord> = {}): AtsTrusteeRecord {
  return {
    ID,
    FIRST_NAME: 'Pat',
    LAST_NAME: 'Example',
    STREET: '100 Main St',
    CITY: 'Springfield',
    STATE: 'IL',
    ZIP: '62701',
    TELEPHONE: OFFICE.number,
    EMAIL_ADDRESS: 'pat@example.com',
    ...override,
  };
}

/** A CAMS trustee as the original load built it from a TOD record, so that record matches exactly. */
function camsTrustee(
  trusteeId: string,
  truIds: number[],
  publicOverride: Partial<PublicContactInformation> = {},
): Trustee {
  const input = transformTrusteeRecord(todRecord(0));
  return MockData.getTrustee({
    trusteeId,
    firstName: input.firstName,
    middleName: input.middleName,
    lastName: input.lastName,
    name: input.name,
    public: { ...input.public, ...publicOverride },
    internal: input.internal,
    legacy: truIds.length > 0 ? { truIds: truIds.map(String) } : undefined,
    updatedOn: '2026-01-01T00:00:00.000Z',
  });
}

const withStoredFax = (number: string) => ({
  phones: [OFFICE, { number, type: 'fax' as const }],
});

describe('LoadTodFaxNumbers use case', () => {
  let context: ApplicationContext;
  let repo: MockMongoRepository;
  let trustees: Trustee[];
  let todRecords: AtsTrusteeRecord[];
  let history: TrusteeHistory[];

  const options = { baseDelayMs: 1, safeThresholdMs: 60_000 };
  const throttled = () => new TooManyRequestsError('TEST', { message: 'throttled' });

  const run = async (state: FaxLoadState = INITIAL_FAX_LOAD_STATE) =>
    LoadTodFaxNumbers.runLoadPass(context, state, options);

  const complete = async (state?: FaxLoadState) => {
    const { data } = await run(state);
    expect(data?.kind).toEqual('complete');
    return data as Extract<FaxLoadPassOutcome, { kind: 'complete' }>;
  };

  const stored = (trusteeId: string) => trustees.find((t) => t.trusteeId === trusteeId)!;
  const loadHistory = () =>
    history.filter((h) => h.updatedBy.id === TOD_FAX_LOAD_USER_REFERENCE.id);

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    trustees = [];
    todRecords = [];
    history = [];

    // In-memory CAMS and TOD, so that a second run sees what the first one wrote.
    repo = new MockMongoRepository();
    vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(repo);
    vi.spyOn(repo, 'listTrustees').mockImplementation(async () => structuredClone(trustees));
    vi.spyOn(repo, 'listTrusteeHistoryForTrustees').mockImplementation(async (ids, types) =>
      history.filter((h) => ids.includes(h.trusteeId) && types.includes(h.documentType)),
    );
    vi.spyOn(repo, 'createTrusteeHistory').mockImplementation(async (entry) => {
      history.push(entry as TrusteeHistory);
    });
    vi.spyOn(repo, 'setPublicContactIfUnchanged').mockImplementation(
      async (trusteeId, updatedOn, contact) => {
        const trustee = stored(trusteeId);
        if (trustee.updatedOn !== updatedOn) return false;
        trustee.public = contact;
        return true;
      },
    );
    const ats = MockAtsGateway.getInstance();
    vi.spyOn(factory, 'getAtsGateway').mockReturnValue(ats);
    vi.spyOn(ats, 'getTrusteesByIds').mockImplementation(async (_context, ids) =>
      todRecords.filter((record) => ids.includes(record.ID)),
    );
  });

  test.each([['212-555-0199'], ['(212) 555-0199'], ['2125550199'], ['1-212-555-0199']])(
    'should fill in an empty Fax number from "%s" and change nothing else',
    async (todFax) => {
      const before = camsTrustee('t1', [1]);
      trustees = [structuredClone(before)];
      todRecords = [todRecord(1, { FAX: todFax })];

      const { counts } = await complete();

      expect(counts.loaded).toEqual(1);
      expect(stored('t1')).toEqual({
        ...before,
        public: { ...before.public, phones: [OFFICE, { number: FAX, type: 'fax' }] },
      });
      expect(validateObject(publicContactSpec, stored('t1').public).valid).toEqual(true);
    },
  );

  test('should record history by "TOD fax load" with the contact before and after', async () => {
    const before = camsTrustee('t1', [1]);
    trustees = [structuredClone(before)];
    todRecords = [todRecord(1, { FAX })];

    await complete();

    expect(history).toEqual([
      expect.objectContaining({
        documentType: 'AUDIT_PUBLIC_CONTACT',
        trusteeId: 't1',
        before: before.public,
        after: stored('t1').public,
        updatedBy: { id: 'TOD-FAX-LOAD', name: 'TOD fax load' },
        updatedOn: expect.any(String),
      }),
    ]);
  });

  test('should not notify the Office of Oversight', async () => {
    // Every notification is sent through this gateway.
    const getGateway = vi.spyOn(factory, 'getApiToDataflowsGateway');
    trustees = [camsTrustee('t1', [1])];
    todRecords = [todRecord(1, { FAX })];

    expect((await complete()).counts.loaded).toEqual(1);

    expect(getGateway).not.toHaveBeenCalled();
  });

  test('should load a number for a trustee that has no Office number', async () => {
    trustees = [camsTrustee('t1', [1], { phones: [] })];
    todRecords = [todRecord(1, { FAX })];

    expect((await complete()).counts.loaded).toEqual(1);
    expect(stored('t1').public.phones).toEqual([{ number: FAX, type: 'fax' }]);
  });

  test('should keep a Fax number a user entered, even one equal to the number in TOD', async () => {
    trustees = [
      camsTrustee('different', [1], withStoredFax(OTHER_FAX)),
      camsTrustee('same', [1], withStoredFax(FAX)),
    ];
    todRecords = [todRecord(1, { FAX })];
    history = [
      {
        documentType: 'AUDIT_PUBLIC_CONTACT',
        trusteeId: 'same',
        before: camsTrustee('same', [1]).public,
        after: stored('same').public,
        updatedBy: USER,
        updatedOn: '2026-02-01T00:00:00.000Z',
      } as TrusteePublicContactHistory,
    ];
    const before = structuredClone(trustees);

    const { counts } = await complete();

    expect(counts.alreadyHadFax).toEqual(2);
    expect(trustees).toEqual(before);
    expect(loadHistory()).toEqual([]);
  });

  test.each([
    ['unusable', '000-000-0000'],
    ['unusable', '555-0199'],
    ['unusable', '212-555-0199 204'],
    ['noTodFax', undefined],
    ['noTodFax', '  '],
  ] as const)('should count a trustee as %s when the TOD fax is "%s"', async (outcome, todFax) => {
    trustees = [camsTrustee('t1', [1])];
    todRecords = [todRecord(1, { FAX: todFax })];

    const { counts } = await complete();

    expect(counts[outcome]).toEqual(1);
    expect(stored('t1').public.phones).toEqual([OFFICE]);
  });

  test('should skip a trustee added in CAMS and one whose TOD record no longer exists', async () => {
    trustees = [camsTrustee('added-in-cams', []), camsTrustee('record-gone', [99])];

    const { counts } = await complete();

    expect(counts).toMatchObject({ notFromTod: 1, todRecordMissing: 1, loaded: 0 });
    expect(history).toEqual([]);
  });

  describe('when a trustee is linked to several TOD records', () => {
    test('should use the closest record even though none matches exactly', async () => {
      trustees = [camsTrustee('t1', [1, 2])];
      todRecords = [
        todRecord(1, { FAX: OTHER_FAX, EMAIL_ADDRESS: 'old@example.com', TELEPHONE: '2125550111' }),
        todRecord(2, { FAX, EMAIL_ADDRESS: 'old@example.com' }),
      ];

      await complete();

      expect(stored('t1').public.phones).toEqual([OFFICE, { number: FAX, type: 'fax' }]);
    });

    test.each([
      ['they hold the same number written differently', '(212) 555-0199'],
      ['only one of them holds a number', undefined],
    ])('should load from records that match equally well when %s', async (_reason, secondFax) => {
      trustees = [camsTrustee('t1', [1, 2])];
      todRecords = [todRecord(1, { FAX }), todRecord(2, { FAX: secondFax })];

      expect((await complete()).counts.loaded).toEqual(1);
      expect(stored('t1').public.phones).toEqual([OFFICE, { number: FAX, type: 'fax' }]);
    });

    test('should list a trustee for review when the closest records hold different numbers', async () => {
      trustees = [camsTrustee('t1', [2, 1])];
      todRecords = [todRecord(2, { FAX: OTHER_FAX }), todRecord(1, { FAX })];

      const { results } = await complete();

      expect(results).toEqual([
        {
          trusteeId: 't1',
          outcome: 'review',
          trusteeName: 'Pat Example',
          reason: 'The closest TOD records have different fax numbers.',
          todFaxNumbers: `TOD ID 1: ${FAX}; TOD ID 2: ${OTHER_FAX}`,
        },
      ]);
      expect(stored('t1').public.phones).toEqual([OFFICE]);
    });

    test('should list a trustee for review when only a record that is not the closest has a number', async () => {
      trustees = [camsTrustee('t1', [1, 2])];
      todRecords = [todRecord(1), todRecord(2, { FAX, EMAIL_ADDRESS: 'old@example.com' })];

      const { results } = await complete();

      expect(results).toEqual([
        expect.objectContaining({
          outcome: 'review',
          reason:
            'The closest TOD record has no usable fax number, but another linked record has one.',
          todFaxNumbers: `TOD ID 1: none; TOD ID 2: ${FAX}`,
        }),
      ]);
      expect(stored('t1').public.phones).toEqual([OFFICE]);
    });
  });

  test('should change nothing on a second run and count the numbers as loaded earlier', async () => {
    trustees = [camsTrustee('t1', [1])];
    todRecords = [todRecord(1, { FAX })];
    await complete();
    const afterFirst = structuredClone({ trustees, history });
    todRecords = [todRecord(1, { FAX: OTHER_FAX })];

    const { counts } = await complete();

    expect(counts).toMatchObject({ loaded: 0, loadedEarlier: 1, alreadyHadFax: 0 });
    expect({ trustees, history }).toEqual(afterFirst);
  });

  test('should credit a stored number to whoever added it last, not to later edits of other fields', async () => {
    const userEdit = (
      trusteeId: string,
      updatedOn: string,
      before: PublicContactInformation,
      after: PublicContactInformation,
    ) =>
      ({
        documentType: 'AUDIT_PUBLIC_CONTACT',
        trusteeId,
        before,
        after,
        updatedBy: USER,
        updatedOn,
      }) as TrusteePublicContactHistory;
    trustees = [camsTrustee('email-edited', [1]), camsTrustee('fax-retyped', [1])];
    todRecords = [todRecord(1, { FAX })];
    await complete();
    const withFax = stored('email-edited').public;
    const noFax = { ...withFax, phones: [OFFICE] };
    history.push(
      userEdit('email-edited', '2999-01-01T00:00:00.000Z', withFax, {
        ...withFax,
        email: 'new@example.com',
      }),
      userEdit('fax-retyped', '2999-01-01T00:00:00.000Z', withFax, noFax),
      userEdit('fax-retyped', '2999-01-02T00:00:00.000Z', noFax, withFax),
    );

    const { results } = await complete();

    expect(results).toEqual([
      { trusteeId: 'email-edited', outcome: 'loadedEarlier' },
      { trusteeId: 'fax-retyped', outcome: 'alreadyHadFax' },
    ]);
  });

  test('should list a trustee for review, not load again, when a loaded number was removed', async () => {
    trustees = [camsTrustee('t1', [1])];
    todRecords = [todRecord(1, { FAX })];
    await complete();
    stored('t1').public.phones = [OFFICE];

    const { results } = await complete();

    expect(results).toEqual([
      expect.objectContaining({
        outcome: 'review',
        reason: 'The fax number loaded from TOD was later removed in CAMS.',
      }),
    ]);
    expect(stored('t1').public.phones).toEqual([OFFICE]);
  });

  test('should keep an edit a user saved during the load, and load the number on the next run', async () => {
    trustees = [camsTrustee('t1', [1])];
    todRecords = [todRecord(1, { FAX })];
    vi.spyOn(repo, 'listTrustees').mockImplementationOnce(async () => {
      const read = structuredClone(trustees);
      stored('t1').public.email = 'new@example.com';
      stored('t1').updatedOn = '2026-03-01T00:00:00.000Z';
      return read;
    });

    expect((await complete()).counts).toMatchObject({ savedMeanwhile: 1, loaded: 0 });
    expect(stored('t1').public).toMatchObject({ email: 'new@example.com', phones: [OFFICE] });
    expect(history).toEqual([]);

    expect((await complete()).counts.loaded).toEqual(1);
    expect(stored('t1').public.email).toEqual('new@example.com');
  });

  test('should count a trustee as failed when history cannot be written, and add the entry on the next run', async () => {
    const before = camsTrustee('t1', [1]);
    trustees = [structuredClone(before), camsTrustee('t2', [2])];
    todRecords = [todRecord(1, { FAX }), todRecord(2, { FAX })];
    const logError = vi.spyOn(context.logger, 'error');
    vi.spyOn(repo, 'createTrusteeHistory').mockRejectedValueOnce(new Error('Insert failed'));

    expect((await complete()).counts).toMatchObject({ failed: 1, loaded: 1 });
    expect(logError).toHaveBeenCalledWith(
      'LOAD-TOD-FAX-NUMBERS-USE-CASE',
      'Failed to load the fax number for trustee t1: Insert failed',
    );

    expect((await complete()).counts).toMatchObject({ historyAdded: 1, loadedEarlier: 1 });
    expect(loadHistory().find((h) => h.trusteeId === 't1')).toMatchObject({
      before: before.public,
      after: stored('t1').public,
    });
  });

  test('should change nothing while any trustee still has a phone stored without a type', async () => {
    const oldShape = camsTrustee('old', []);
    oldShape.public = {
      ...oldShape.public,
      phones: undefined,
      phone: { number: OFFICE.number },
    } as PublicContactInformation;
    trustees = [camsTrustee('t1', [1]), oldShape];
    todRecords = [todRecord(1, { FAX })];
    const before = structuredClone(trustees);

    const { error } = await run();

    expect(error?.message).toEqual(
      '1 trustee(s) still have a public phone with no type. Run the CAMS-997 public contact phone migration first. Loaded before it stopped: 0.',
    );
    expect(trustees).toEqual(before);
  });

  test('should load when a trustee has typed phones and a leftover untyped one', async () => {
    trustees = [camsTrustee('t1', [1], { phone: { number: '212-555-0111' } } as object)];
    todRecords = [todRecord(1, { FAX })];

    expect((await complete()).counts.loaded).toEqual(1);
  });

  test('should say why it stopped and how many it had loaded when TOD cannot be read', async () => {
    trustees = Array.from({ length: 101 }, (_, i) => camsTrustee(`t${i}`, [i + 1]));
    todRecords = trustees.map((_, i) => todRecord(i + 1, { FAX }));
    const readTod = vi.spyOn(factory.getAtsGateway(context), 'getTrusteesByIds');
    readTod.mockResolvedValueOnce(todRecords.slice(0, 100));
    readTod.mockRejectedValueOnce(new Error('TOD timed out.'));

    const { error } = await run();
    expect(error?.message).toEqual('TOD timed out. Loaded before it stopped: 100.');

    readTod
      .mockResolvedValueOnce(todRecords.slice(0, 100))
      .mockResolvedValueOnce(todRecords.slice(100));
    expect((await complete()).counts).toMatchObject({ loaded: 1, loadedEarlier: 100 });
  });

  test('should wait and retry when CAMS is throttled', async () => {
    trustees = [camsTrustee('t1', [1])];
    todRecords = [todRecord(1, { FAX })];
    vi.spyOn(repo, 'listTrustees').mockRejectedValueOnce(throttled());
    vi.spyOn(repo, 'setPublicContactIfUnchanged').mockRejectedValueOnce(throttled());
    vi.spyOn(repo, 'createTrusteeHistory').mockRejectedValueOnce(throttled());

    expect((await complete()).counts).toMatchObject({ loaded: 1, failed: 0 });
    expect(loadHistory()).toHaveLength(1);
  });

  test('should hand over to a continuation whose final counts cover the whole run', async () => {
    trustees = ['t1', 't2', 't3'].map((id, i) => camsTrustee(id, [i + 1]));
    todRecords = [1, 2, 3].map((id) => todRecord(id, { FAX }));
    const write = vi.spyOn(repo, 'setPublicContactIfUnchanged');
    const original = write.getMockImplementation()!;
    write.mockImplementation(async (id, ...rest) => {
      if (id === 't3') throw throttled();
      return original(id, ...rest);
    });

    const first = await LoadTodFaxNumbers.runLoadPass(context, INITIAL_FAX_LOAD_STATE, {
      baseDelayMs: 120_000,
      safeThresholdMs: 60_000,
    });
    expect(first.data).toEqual({
      kind: 'escape',
      state: { loaded: 2, historyAdded: 0 },
      backoffSeconds: 240,
    });

    write.mockImplementation(original);
    const { counts } = await complete(first.data?.kind === 'escape' ? first.data.state : undefined);
    expect(counts).toMatchObject({ loaded: 3, loadedEarlier: 0 });
  });

  test('should add to what earlier passes did when it hands over again', async () => {
    trustees = [camsTrustee('t1', [1]), camsTrustee('t2', [2], withStoredFax(FAX))];
    trustees.push(camsTrustee('t3', [3]));
    todRecords = [1, 2, 3].map((id) => todRecord(id, { FAX }));
    const write = vi.spyOn(repo, 'setPublicContactIfUnchanged');
    const original = write.getMockImplementation()!;
    write.mockImplementation(async (id, ...rest) => {
      if (id === 't3') throw throttled();
      return original(id, ...rest);
    });

    const { data } = await LoadTodFaxNumbers.runLoadPass(
      context,
      { loaded: 10, historyAdded: 5 },
      { baseDelayMs: 120_000, safeThresholdMs: 60_000 },
    );

    expect(data).toMatchObject({ kind: 'escape', state: { loaded: 11, historyAdded: 6 } });
  });

  test('should not count more numbers for this run than are stored', async () => {
    trustees = ['t1', 't2', 't3'].map((id, i) => camsTrustee(id, [i + 1]));
    todRecords = [1, 2, 3].map((id) => todRecord(id, { FAX }));
    await complete();

    const { counts } = await complete({ loaded: 2, historyAdded: 5 });

    expect(counts).toMatchObject({ loaded: 2, historyAdded: 1, loadedEarlier: 0 });
  });

  test('should finish on the next pass when throttled between the number and its history', async () => {
    trustees = [camsTrustee('t1', [1])];
    todRecords = [todRecord(1, { FAX })];
    vi.spyOn(repo, 'createTrusteeHistory').mockRejectedValueOnce(throttled());

    const { data } = await LoadTodFaxNumbers.runLoadPass(context, INITIAL_FAX_LOAD_STATE, {
      baseDelayMs: 120_000,
      safeThresholdMs: 60_000,
    });
    expect(data).toMatchObject({ kind: 'escape', state: { loaded: 0 } });

    expect((await complete()).counts).toMatchObject({ historyAdded: 1 });
    expect(loadHistory()).toHaveLength(1);
  });

  test('should stop at once when the invocation budget is already spent', async () => {
    const { data } = await LoadTodFaxNumbers.runLoadPass(context, INITIAL_FAX_LOAD_STATE, {
      startedAt: Date.now() - 120_000,
      safeThresholdMs: 60_000,
    });

    expect(data).toMatchObject({ kind: 'escape', backoffSeconds: 0 });
    expect(repo.listTrustees).not.toHaveBeenCalled();
  });

  test('should write a review list with only the header when there is nothing to review', async () => {
    const writeObject = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(factory, 'getObjectStorageGateway').mockReturnValue({
      writeObject,
    } as unknown as ObjectStorageGateway);

    await LoadTodFaxNumbers.writeReviewReport(context, [{ trusteeId: 't1', outcome: 'loaded' }]);

    expect(writeObject).toHaveBeenCalledWith(
      expect.any(String),
      'load-tod-fax-numbers-review.csv',
      'trusteeId,trusteeName,reason,todFaxNumbers',
    );
  });

  test('should write the review list so that a spreadsheet does not run a name as a formula', async () => {
    trustees = [camsTrustee('t1', [1, 2]), camsTrustee('t2', [3])];
    trustees[0].name = '=Pat, "PJ"';
    todRecords = [todRecord(1, { FAX }), todRecord(2, { FAX: OTHER_FAX }), todRecord(3, { FAX })];
    const writeObject = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(factory, 'getObjectStorageGateway').mockReturnValue({
      writeObject,
    } as unknown as ObjectStorageGateway);

    const { results } = await complete();
    const location = await LoadTodFaxNumbers.writeReviewReport(context, results);

    expect(location).toMatch(/\/load-tod-fax-numbers-review\.csv$/);
    expect(writeObject).toHaveBeenCalledWith(
      expect.any(String),
      'load-tod-fax-numbers-review.csv',
      'trusteeId,trusteeName,reason,todFaxNumbers\n' +
        `t1,"'=Pat, ""PJ""",The closest TOD records have different fax numbers.,TOD ID 1: ${FAX}; TOD ID 2: ${OTHER_FAX}`,
    );
  });
});

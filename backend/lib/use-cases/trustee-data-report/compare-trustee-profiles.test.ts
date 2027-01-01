import { describe, expect, test } from 'vitest';
import MockData from '@common/cams/test-utilities/mock-data';
import { Trustee } from '@common/cams/trustees';
import { TrusteeDataDifference } from '@common/cams/trustee-data-report';
import { AtsTrusteeRecord } from '../../adapters/types/ats.types';
import { transformTrusteeRecord } from '../../adapters/gateways/ats/cleansing/ats-mappings';
import {
  compareTrusteeProfile,
  findCamsOnly,
  findDisagreeingTodRecords,
  findTodOnly,
  normalizeForComparison,
  summarize,
} from './compare-trustee-profiles';

function todRecord(override: Partial<AtsTrusteeRecord> = {}): AtsTrusteeRecord {
  return {
    ID: 101,
    FIRST_NAME: 'Pat',
    MIDDLE: 'Q',
    LAST_NAME: 'Example',
    COMPANY: 'Example Trustee Services',
    STREET: '100 Main St',
    STREET1: 'Suite 200',
    CITY: 'Springfield',
    STATE: 'IL',
    ZIP: '62701',
    STREET_A2: '200 Back St',
    CITY_A2: 'Springfield',
    STATE_A2: 'IL',
    ZIP_A2: '62702',
    TELEPHONE: '555-010-0100',
    EMAIL_ADDRESS: 'pat@example.com',
    ...override,
  };
}

/** A CAMS trustee exactly as the migration would have built it from the given TOD records' primary. */
function migratedTrustee(
  primary: AtsTrusteeRecord,
  truIds: string[],
  override: Partial<Trustee> = {},
) {
  const input = transformTrusteeRecord(primary);
  return MockData.getTrustee({
    firstName: input.firstName,
    middleName: input.middleName,
    lastName: input.lastName,
    name: input.name,
    public: input.public,
    internal: input.internal,
    legacy: { truIds },
    ...override,
  });
}

describe('compareTrusteeProfile', () => {
  test('should report no differences when CAMS matches the TOD record', () => {
    const tod = todRecord();
    expect(compareTrusteeProfile(migratedTrustee(tod, ['101']), [tod])).toEqual([]);
  });

  test.each([
    {
      side: 'TOD',
      joiner: 'a space',
      tod: { STREET: '206 West Liberty Street P.O. Box 386', STREET1: '' },
      camsStreet: { address1: '206 West Liberty Street', address2: 'P.O. Box 386' },
    },
    {
      side: 'CAMS',
      joiner: 'a space',
      tod: { STREET: '206 West Liberty Street', STREET1: 'P.O. Box 386' },
      camsStreet: { address1: '206 West Liberty Street P.O. Box 386', address2: undefined },
    },
    {
      side: 'TOD',
      joiner: 'a comma',
      tod: { STREET: '206 West Liberty Street, P.O. Box 386', STREET1: '' },
      camsStreet: { address1: '206 West Liberty Street', address2: 'P.O. Box 386' },
    },
    {
      side: 'CAMS',
      joiner: 'a comma',
      tod: { STREET: '206 West Liberty Street', STREET1: 'P.O. Box 386' },
      camsStreet: { address1: '206 West Liberty Street, P.O. Box 386', address2: undefined },
    },
  ])(
    'should not report an address difference when only $side has the whole street on line 1, joined by $joiner',
    ({ tod, camsStreet }) => {
      const todWithSplit = todRecord(tod);
      const base = migratedTrustee(todWithSplit, ['101']);
      const cams: Trustee = {
        ...base,
        public: { ...base.public, address: { ...base.public.address, ...camsStreet } },
      };

      expect(compareTrusteeProfile(cams, [todWithSplit])).toEqual([]);
    },
  );

  test('should report nothing when only a Fax number was added in CAMS', () => {
    const tod = todRecord();
    const base = migratedTrustee(tod, ['101']);
    const cams: Trustee = {
      ...base,
      public: {
        ...base.public,
        phones: [{ number: '555-010-0177', type: 'fax' }, ...base.public.phones!],
      },
    };

    expect(compareTrusteeProfile(cams, [tod])).toEqual([]);
  });

  test('should still report a street that differs, even when split differently', () => {
    const tod = todRecord({ STREET: '206 West Liberty Street P.O. Box 386', STREET1: '' });
    const base = migratedTrustee(tod, ['101']);
    const cams: Trustee = {
      ...base,
      public: {
        ...base.public,
        address: {
          ...base.public.address,
          address1: '206 East Liberty Street',
          address2: 'P.O. Box 386',
        },
      },
    };

    expect(compareTrusteeProfile(cams, [tod])).toEqual([
      expect.objectContaining({
        field: 'publicAddress',
        camsValue: '206 East Liberty Street\nP.O. Box 386\nSpringfield, IL 62701',
        todValue: '206 West Liberty Street P.O. Box 386\nSpringfield, IL 62701',
      }),
    ]);
  });

  test.each([
    {
      field: 'name',
      camsChange: { name: 'Pat Q Changed' },
      camsValue: 'Pat Q Changed',
      todValue: 'Pat Q Example',
    },
    {
      field: 'companyName',
      camsChange: { public: { companyName: 'New Co' } },
      camsValue: 'New Co',
      todValue: 'Example Trustee Services',
    },
    {
      field: 'publicAddress',
      camsChange: {
        public: {
          address: {
            address1: '999 Other Rd',
            city: 'Springfield',
            state: 'IL',
            zipCode: '62701',
            countryCode: 'US',
          },
        },
      },
      camsValue: '999 Other Rd\nSpringfield, IL 62701',
      todValue: '100 Main St\nSuite 200\nSpringfield, IL 62701',
    },
    {
      field: 'internalAddress',
      camsChange: {
        internal: {
          address: {
            address1: '1 New Way',
            city: 'Peoria',
            state: 'IL',
            zipCode: '61602',
            countryCode: 'US',
          },
        },
      },
      camsValue: '1 New Way\nPeoria, IL 61602',
      todValue: '200 Back St\nSpringfield, IL 62702',
    },
    {
      field: 'phone',
      camsChange: { public: { phones: [{ number: '555-010-0199', type: 'office' }] } },
      camsValue: '555-010-0199',
      todValue: '555-010-0100',
    },
    {
      field: 'email',
      camsChange: { public: { email: 'pat.new@example.com' } },
      camsValue: 'pat.new@example.com',
      todValue: 'pat@example.com',
    },
  ])(
    'should report a $field difference with original display values',
    ({ field, camsChange, camsValue, todValue }) => {
      const tod = todRecord();
      const base = migratedTrustee(tod, ['101']);
      const change = camsChange as Partial<Trustee>;
      const cams: Trustee = {
        ...base,
        ...change,
        public: { ...base.public, ...change.public },
      };

      expect(compareTrusteeProfile(cams, [tod])).toEqual<TrusteeDataDifference[]>([
        {
          kind: 'field',
          camsTrusteeId: cams.trusteeId,
          todIds: ['101'],
          trusteeName: cams.name,
          field: field as TrusteeDataDifference['field'],
          comparedTodId: '101',
          camsValue,
          todValue,
        },
      ]);
    },
  );

  test.each([
    {
      side: 'only CAMS',
      tod: todRecord({ COMPANY: undefined }),
      camsCompany: 'New Co',
      expected: { camsValue: 'New Co', todValue: undefined },
    },
    {
      side: 'only TOD',
      tod: todRecord(),
      camsCompany: undefined,
      expected: { camsValue: undefined, todValue: 'Example Trustee Services' },
    },
  ])(
    'should report a value filled in on $side, leaving the blank side empty',
    ({ tod, camsCompany, expected }) => {
      const base = migratedTrustee(tod, ['101']);
      const cams: Trustee = { ...base, public: { ...base.public, companyName: camsCompany } };

      expect(compareTrusteeProfile(cams, [tod])).toEqual([
        expect.objectContaining({ field: 'companyName', ...expected }),
      ]);
    },
  );

  test('should report nothing for case, whitespace, phone-punctuation and email-case differences', () => {
    const tod = todRecord();
    const base = migratedTrustee(tod, ['101']);
    const cams: Trustee = {
      ...base,
      name: '  pat   q EXAMPLE ',
      public: {
        ...base.public,
        companyName: 'EXAMPLE trustee  services',
        address: { ...base.public.address, address1: '100 MAIN  ST ' },
        phones: [{ number: '(555) 010.0100', type: 'office' }],
        email: 'PAT@Example.COM',
      },
    };

    expect(compareTrusteeProfile(cams, [tod])).toEqual([]);
  });

  test('should report nothing for a TOD value the original load cleaned up', () => {
    // transformTrusteeRecord trims names and formats raw phone and zip values
    const tod = todRecord({ FIRST_NAME: '  Pat ', TELEPHONE: '15550100100', ZIP: '627011234' });
    expect(compareTrusteeProfile(migratedTrustee(tod, ['101']), [tod])).toEqual([]);
  });

  test.each([
    ['nothing when the numbers match', '555-010-0100', []],
    ['a phone difference when they do not', '555-010-0199', ['phone']],
  ])('should report, for an untyped CAMS phone, %s', (_description, number, expected) => {
    const tod = todRecord();
    const base = migratedTrustee(tod, ['101']);
    const { phones: _phones, ...contact } = base.public;
    const cams: Trustee = {
      ...base,
      public: { ...contact, phone: { number } } as Trustee['public'],
    };

    expect(compareTrusteeProfile(cams, [tod]).map(({ field }) => field)).toEqual(expected);
  });

  test('should report nothing when only the CAMS phone carries a leading country-code digit', () => {
    // Unlike the TOD side above (cleaned by transformTrusteeRecord before comparison), nothing
    // upstream normalizes the CAMS side's own stored phone number - normalizeForComparison must
    // do that truncation itself, the same way normalizePhoneDigits does for trustee-match.
    const tod = todRecord();
    const base = migratedTrustee(tod, ['101']);
    const cams: Trustee = {
      ...base,
      public: { ...base.public, phones: [{ number: '1-555-010-0100', type: 'office' }] },
    };

    expect(compareTrusteeProfile(cams, [tod])).toEqual([]);
  });

  test('should treat empty, null and undefined as equal', () => {
    const tod = todRecord({
      COMPANY: undefined,
      STREET_A2: undefined,
      CITY_A2: undefined,
      STATE_A2: undefined,
      ZIP_A2: undefined,
    });
    const base = migratedTrustee(tod, ['101']);
    const cams: Trustee = {
      ...base,
      public: { ...base.public, companyName: '' },
      internal: undefined,
    };

    expect(compareTrusteeProfile(cams, [tod])).toEqual([]);
  });

  describe('a CAMS trustee linked to several TOD records', () => {
    const NO_A2 = {
      STREET_A2: undefined,
      CITY_A2: undefined,
      STATE_A2: undefined,
      ZIP_A2: undefined,
    };
    /** Less complete than `complete()` (no address line 2), with a different email. */
    const incomplete = () =>
      todRecord({ ID: 101, STREET1: undefined, EMAIL_ADDRESS: 'old@example.com' });
    const complete = () => todRecord({ ID: 102 });
    const withEmail = (trustee: Trustee, email: string) => ({
      ...trustee,
      public: { ...trustee.public, email },
    });

    test('should compare against the primary record when CAMS is closest to it', () => {
      const cams = migratedTrustee(complete(), ['101', '102']);

      expect(compareTrusteeProfile(cams, [incomplete(), complete()])).toEqual([]);
      expect(
        compareTrusteeProfile(withEmail(cams, 'x@example.com'), [incomplete(), complete()]),
      ).toEqual([
        expect.objectContaining({
          field: 'email',
          todIds: ['101', '102'],
          todValue: 'pat@example.com',
        }),
      ]);
    });

    test('should report no differences when CAMS matches a linked record that is not the primary one', () => {
      const cams = migratedTrustee(incomplete(), ['101', '102']);

      expect(compareTrusteeProfile(cams, [incomplete(), complete()])).toEqual([]);
    });

    test('should report differences against the linked record closest to CAMS when none matches', () => {
      // The farther record comes first both as given and in selectPrimaryRecord's order, and each
      // record has its own phone, so the row shows which record was chosen.
      const farther = todRecord({
        ID: 101,
        EMAIL_ADDRESS: 'farther@example.com',
        TELEPHONE: '555-010-0101',
      });
      const closer = todRecord({ ID: 102, TELEPHONE: '555-010-0102' });
      const base = migratedTrustee(closer, ['101', '102']);
      const cams = {
        ...base,
        public: {
          ...base.public,
          phones: [{ number: '555-010-0199', type: 'office' as const }],
        },
      };

      expect(compareTrusteeProfile(cams, [farther, closer])).toEqual([
        expect.objectContaining({
          field: 'phone',
          todIds: ['101', '102'],
          comparedTodId: '102',
          camsValue: '555-010-0199',
          todValue: '555-010-0102',
        }),
      ]);
    });

    test('should keep the closest record found so far when a later record is closer than the first but not the best', () => {
      const twoOff = todRecord({
        ID: 101,
        EMAIL_ADDRESS: 'two@example.com',
        TELEPHONE: '555-010-0101',
      });
      const exact = todRecord({ ID: 102 });
      const oneOff = todRecord({ ID: 103, EMAIL_ADDRESS: 'one@example.com' });
      const cams = migratedTrustee(exact, ['101', '102', '103']);

      expect(compareTrusteeProfile(cams, [twoOff, exact, oneOff])).toEqual([]);
    });

    test('should prefer the record whose internal address matches when every other field ties', () => {
      const lower = todRecord({ ID: 101 });
      const higher = todRecord({ ID: 102, STREET_A2: '300 Other St' });
      const cams = migratedTrustee(higher, ['101', '102']);

      expect(compareTrusteeProfile(cams, [lower, higher])).toEqual([]);
    });

    test('should not report an edit to one of two records that were identical when CAMS was loaded', () => {
      // The trade-off of comparing with the closest record: the untouched twin still matches
      // CAMS. findDisagreeingTodRecords lists this trustee instead, so the edit is not lost.
      const untouched = todRecord({ ID: 101 });
      const edited = todRecord({ ID: 102, EMAIL_ADDRESS: 'new@example.com' });
      const cams = migratedTrustee(untouched, ['101', '102']);

      expect(compareTrusteeProfile(cams, [untouched, edited])).toEqual([]);
      expect(findDisagreeingTodRecords(cams, [untouched, edited])).toEqual([
        expect.objectContaining({ kind: 'tod-records-disagree', disagreeingFields: ['email'] }),
      ]);
    });

    test('should prefer the lower TOD ID between equally close and equally complete records, whatever their order', () => {
      const first = todRecord({
        ID: 101,
        EMAIL_ADDRESS: 'first@example.com',
        TELEPHONE: '555-010-0101',
      });
      const second = todRecord({
        ID: 102,
        EMAIL_ADDRESS: 'second@example.com',
        TELEPHONE: '555-010-0102',
      });
      const cams = withEmail(migratedTrustee(first, ['101', '102']), 'second@example.com');

      const expected = [
        expect.objectContaining({
          field: 'email',
          camsValue: 'second@example.com',
          todValue: 'first@example.com',
        }),
      ];
      expect(compareTrusteeProfile(cams, [first, second])).toEqual(expected);
      expect(compareTrusteeProfile(cams, [second, first])).toEqual(expected);
    });

    test('should prefer the more complete record between equally close records, even with a higher TOD ID', () => {
      // CAMS has address line 2 like complete() and the email of incomplete(): one field off each.
      const cams = withEmail(migratedTrustee(complete(), ['101', '102']), 'old@example.com');

      expect(compareTrusteeProfile(cams, [incomplete(), complete()])).toEqual([
        expect.objectContaining({ field: 'email', todValue: 'pat@example.com' }),
      ]);
    });

    test('should count the other fields before the internal address when choosing the closest record', () => {
      // Off by the email from 101 but matching its internal address; matching 102 on every
      // public field but not its own internal address. 102 wins: public fields count first.
      const first = todRecord({ ID: 101, EMAIL_ADDRESS: 'old@example.com' });
      const second = todRecord({ ID: 102, STREET_A2: '300 Other St' });
      const cams = migratedTrustee(second, ['101', '102'], {
        internal: transformTrusteeRecord(first).internal,
      });

      expect(compareTrusteeProfile(cams, [first, second])).toEqual([
        expect.objectContaining({
          field: 'internalAddress',
          camsValue: '200 Back St\nSpringfield, IL 62702',
          todValue: '300 Other St\nSpringfield, IL 62702',
        }),
      ]);
    });

    test('should accept an internal address from another linked record when the closest record has none', () => {
      const withA2 = todRecord({ ID: 101, EMAIL_ADDRESS: 'old@example.com' });
      const withoutA2 = todRecord({ ID: 102, ...NO_A2 });
      const cams = migratedTrustee(withoutA2, ['101', '102'], {
        internal: transformTrusteeRecord(withA2).internal,
      });

      expect(compareTrusteeProfile(cams, [withA2, withoutA2])).toEqual([]);
    });

    test("should not accept another linked record's internal address when the closest record has its own", () => {
      const closest = todRecord({ ID: 101 });
      const other = todRecord({
        ID: 102,
        EMAIL_ADDRESS: 'other@example.com',
        TELEPHONE: '555-010-0102',
        STREET_A2: '300 Other St',
      });
      const cams = migratedTrustee(closest, ['101', '102'], {
        internal: transformTrusteeRecord(other).internal,
      });

      expect(compareTrusteeProfile(cams, [closest, other])).toEqual([
        expect.objectContaining({
          field: 'internalAddress',
          camsValue: '300 Other St\nSpringfield, IL 62702',
          todValue: '200 Back St\nSpringfield, IL 62702',
        }),
      ]);
    });

    test('should still report an internal address that matches no linked record', () => {
      const withA2 = todRecord({ ID: 101, EMAIL_ADDRESS: 'old@example.com' });
      const withoutA2 = todRecord({ ID: 102, ...NO_A2 });
      const cams = migratedTrustee(withoutA2, ['101', '102'], {
        internal: {
          address: { ...transformTrusteeRecord(withA2).internal!.address, city: 'Elsewhere' },
        },
      });

      expect(compareTrusteeProfile(cams, [withA2, withoutA2])).toEqual([
        expect.objectContaining({ field: 'internalAddress', todValue: undefined }),
      ]);
    });
  });
});

describe('compareTrusteeProfile with fax compared', () => {
  const CAMS_FAX = '212-555-0199';

  function withFax(trustee: Trustee, number: string | undefined): Trustee {
    if (!number) return trustee;
    return {
      ...trustee,
      public: { ...trustee.public, phones: [...trustee.public.phones!, { number, type: 'fax' }] },
    };
  }

  test.each([
    ['both systems differ', CAMS_FAX, '2125550188', CAMS_FAX, '212-555-0188'],
    ['only CAMS has one', CAMS_FAX, undefined, CAMS_FAX, undefined],
    ['only TOD has one', undefined, '2125550188', undefined, '212-555-0188'],
    ['TOD has an unusable one', CAMS_FAX, '000-000-0000', CAMS_FAX, undefined],
  ])(
    'should report only a fax difference when %s',
    (_description, camsFax, todFax, camsValue, todValue) => {
      const tod = todRecord({ FAX: todFax });
      const cams = withFax(migratedTrustee(tod, ['101']), camsFax);

      expect(compareTrusteeProfile(cams, [tod], true)).toEqual([
        expect.objectContaining({
          kind: 'field',
          field: 'fax',
          comparedTodId: '101',
          camsValue,
          todValue,
        }),
      ]);
    },
  );

  test.each(['(212) 555-0199', '2125550199', '1-212-555-0199'])(
    'should report nothing when the TOD fax "%s" differs only in how it is written',
    (todFax) => {
      const tod = todRecord({ FAX: todFax });
      const cams = withFax(migratedTrustee(tod, ['101']), CAMS_FAX);

      expect(compareTrusteeProfile(cams, [tod], true)).toEqual([]);
    },
  );

  test.each([undefined, '', '000-000-0000', '555-0199', '212-555-0199 204'])(
    'should report nothing for the unusable TOD fax "%s" when CAMS has none',
    (todFax) => {
      const tod = todRecord({ FAX: todFax });

      expect(compareTrusteeProfile(migratedTrustee(tod, ['101']), [tod], true)).toEqual([]);
    },
  );

  test('should report a TOD fax for a trustee with no phone in either system', () => {
    const tod = todRecord({ TELEPHONE: undefined, FAX: '2125550188' });

    expect(compareTrusteeProfile(migratedTrustee(tod, ['101']), [tod], true)).toEqual([
      expect.objectContaining({ field: 'fax', todValue: '212-555-0188' }),
    ]);
  });

  test('should not let a matching fax outweigh a closer record', () => {
    // The closest record has the higher TOD ID, so it would lose a tie.
    const faxMatches = todRecord({ ID: 101, FAX: CAMS_FAX, EMAIL_ADDRESS: 'other@example.com' });
    const closest = todRecord({ ID: 102, FAX: '2125550188' });
    const cams = withFax(migratedTrustee(closest, ['101', '102']), CAMS_FAX);

    expect(compareTrusteeProfile(cams, [faxMatches, closest], true)).toEqual([
      expect.objectContaining({ field: 'fax', comparedTodId: '102' }),
    ]);
  });

  test('should prefer a matching internal address to a matching fax', () => {
    const faxMatches = todRecord({ ID: 101, FAX: CAMS_FAX, STREET_A2: '300 Other St' });
    const internalMatches = todRecord({ ID: 102, FAX: '2125550188' });
    const cams = withFax(migratedTrustee(internalMatches, ['101', '102']), CAMS_FAX);

    expect(compareTrusteeProfile(cams, [faxMatches, internalMatches], true)).toEqual([
      expect.objectContaining({ field: 'fax', comparedTodId: '102' }),
    ]);
  });

  describe('between equally close records', () => {
    const lower = todRecord({ ID: 101, FAX: '2125550188', EMAIL_ADDRESS: 'lower@example.com' });
    const higher = todRecord({ ID: 102, FAX: CAMS_FAX, EMAIL_ADDRESS: 'higher@example.com' });
    const base = migratedTrustee(todRecord({ EMAIL_ADDRESS: 'cams@example.com' }), ['101', '102']);

    test('should prefer the record whose fax matches CAMS, whatever their order', () => {
      const cams = withFax(base, CAMS_FAX);
      const expected = [expect.objectContaining({ field: 'email', comparedTodId: '102' })];

      expect(compareTrusteeProfile(cams, [lower, higher], true)).toEqual(expected);
      expect(compareTrusteeProfile(cams, [higher, lower], true)).toEqual(expected);
    });

    test('should not favor a record without a fax when CAMS has none', () => {
      const withoutFax = todRecord({ ID: 102, EMAIL_ADDRESS: 'higher@example.com' });

      expect(compareTrusteeProfile(base, [lower, withoutFax], true)).toEqual([
        expect.objectContaining({ field: 'fax', comparedTodId: '101', todValue: '212-555-0188' }),
        expect.objectContaining({ field: 'email', comparedTodId: '101' }),
      ]);
    });

    test('should ignore fax in the choice, and list no fax row, when fax is not compared', () => {
      expect(compareTrusteeProfile(withFax(base, CAMS_FAX), [lower, higher], false)).toEqual([
        expect.objectContaining({ field: 'email', comparedTodId: '101' }),
      ]);
    });
  });
});

describe('findDisagreeingTodRecords', () => {
  const cams = (truIds: string[]) =>
    MockData.getTrustee({ trusteeId: 'trustee-1', name: 'Pat Q Example', legacy: { truIds } });

  test('should list nothing for a trustee with one TOD record', () => {
    expect(findDisagreeingTodRecords(cams(['101']), [todRecord()])).toEqual([]);
  });

  test('should list nothing when the records differ only in formatting', () => {
    const first = todRecord({ ID: 101, TELEPHONE: '(555) 010-0100' });
    const second = todRecord({ ID: 102, EMAIL_ADDRESS: 'PAT@example.com ' });

    expect(findDisagreeingTodRecords(cams(['101', '102']), [first, second])).toEqual([]);
  });

  test('should not count a value on one record and none on another as disagreeing', () => {
    const full = todRecord({ ID: 101 });
    const sparse = todRecord({
      ID: 102,
      COMPANY: undefined,
      STREET_A2: undefined,
      ZIP_A2: undefined,
      CITY_A2: undefined,
      STATE_A2: undefined,
    });

    expect(findDisagreeingTodRecords(cams(['101', '102']), [full, sparse])).toEqual([]);
  });

  test("should list a trustee once with the fields that disagree and each record's values, in TOD ID order", () => {
    const first = todRecord({ ID: 101 });
    const second = todRecord({
      ID: 102,
      TELEPHONE: '555-010-0102',
      EMAIL_ADDRESS: 'second@example.com',
      STREET_A2: undefined,
      CITY_A2: undefined,
      STATE_A2: undefined,
      ZIP_A2: undefined,
    });
    const third = todRecord({ ID: 103 });

    const expected: TrusteeDataDifference[] = [
      {
        kind: 'tod-records-disagree',
        camsTrusteeId: 'trustee-1',
        todIds: ['103', '101', '102'],
        trusteeName: 'Pat Q Example',
        disagreeingFields: ['phone', 'email'],
        todRecords: [
          { todId: '101', values: { phone: '555-010-0100', email: 'pat@example.com' } },
          { todId: '102', values: { phone: '555-010-0102', email: 'second@example.com' } },
          { todId: '103', values: { phone: '555-010-0100', email: 'pat@example.com' } },
        ],
      },
    ];
    expect(findDisagreeingTodRecords(cams(['103', '101', '102']), [third, first, second])).toEqual(
      expected,
    );
  });

  test.each([
    { comparesFax: true, expected: [['phone', 'fax']] },
    { comparesFax: false, expected: [['phone']] },
  ])(
    'should list a fax disagreement only when fax is compared: $comparesFax',
    ({ comparesFax, expected }) => {
      const first = todRecord({ ID: 101, FAX: '2125550188' });
      const second = todRecord({ ID: 102, FAX: '2125550199', TELEPHONE: '555-010-0102' });

      expect(
        findDisagreeingTodRecords(cams(['101', '102']), [first, second], comparesFax).map(
          ({ disagreeingFields }) => disagreeingFields,
        ),
      ).toEqual(expected);
    },
  );

  test('should count an unusable fax as no value', () => {
    const first = todRecord({ ID: 101, FAX: '2125550188' });
    const second = todRecord({ ID: 102, FAX: '000-000-0000' });

    expect(findDisagreeingTodRecords(cams(['101', '102']), [first, second], true)).toEqual([]);
  });

  test('should leave out a value a record does not have', () => {
    const first = todRecord({ ID: 101, COMPANY: 'First LLC' });
    const second = todRecord({ ID: 102, COMPANY: 'Second LLC' });
    const third = todRecord({ ID: 103, COMPANY: undefined });

    expect(findDisagreeingTodRecords(cams(['101', '102', '103']), [first, second, third])).toEqual([
      expect.objectContaining({
        disagreeingFields: ['companyName'],
        todRecords: [
          { todId: '101', values: { companyName: 'First LLC' } },
          { todId: '102', values: { companyName: 'Second LLC' } },
          { todId: '103', values: {} },
        ],
      }),
    ]);
  });
});

describe('normalizeForComparison', () => {
  test.each([
    ['name', '  Pat   Q  Example ', 'pat q example'],
    ['phone', '(555) 010-0100', '5550100100'],
    ['phone', '555-1234', '5551234'],
    ['phone', '555-9999', '5559999'],
    ['fax', '1 (212) 555-0199', '2125550199'],
    ['email', ' PAT@Example.COM ', 'pat@example.com'],
    ['name', null, ''],
    ['email', undefined, ''],
    // Shares its last-10-digit truncation with the trustee-match pipeline's own
    // normalizePhoneDigits (@common/cams/trustee-identity-normalization), so a CAMS phone number
    // stored with a leading country-code digit normalizes the same way here as it would there.
    ['phone', '1-555-010-0100', '5550100100'],
    // A comma in an address separates parts the same way a line break does.
    [
      'publicAddress',
      '100 Main St, Suite 200\nSpringfield, IL 62701',
      '100 main st suite 200 springfield il 62701',
    ],
    [
      'internalAddress',
      '100 Main St\nSuite 200\nSpringfield, IL 62701',
      '100 main st suite 200 springfield il 62701',
    ],
  ] as const)('should normalize %s %j to %j', (field, value, expected) => {
    expect(normalizeForComparison(field, value)).toBe(expected);
  });
});

describe('findTodOnly', () => {
  test('should list only in-scope TOD records that no CAMS trustee links to', () => {
    const records = [
      { record: todRecord({ ID: 1 }), inScope: true, statusMissing: false },
      // Linked, so not listed even though its status is missing.
      { record: todRecord({ ID: 2 }), inScope: true, statusMissing: true },
      { record: todRecord({ ID: 3 }), inScope: false },
    ];

    // Strict: an active record has no todStatusMissing key at all, not false.
    expect(findTodOnly(records, new Set(['2']))).toStrictEqual<TrusteeDataDifference[]>([
      { kind: 'tod-only', todIds: ['1'], trusteeName: 'Pat Q Example' },
    ]);
  });

  test('should flag a record in scope only because its TOD status is empty', () => {
    const records = [{ record: todRecord({ ID: 1 }), inScope: true, statusMissing: true }];

    expect(findTodOnly(records, new Set())).toStrictEqual<TrusteeDataDifference[]>([
      { kind: 'tod-only', todIds: ['1'], trusteeName: 'Pat Q Example', todStatusMissing: true },
    ]);
  });
});

describe('findCamsOnly', () => {
  test('should list CAMS trustees with no truIds or with no truId that exists in TOD', () => {
    const noTruIds = MockData.getTrustee({ legacy: undefined });
    const emptyTruIds = MockData.getTrustee({ legacy: { truIds: [] } });
    const unmatched = MockData.getTrustee({ legacy: { truIds: ['9'] } });
    const matched = MockData.getTrustee({ legacy: { truIds: ['9', '1'] } });

    const result = findCamsOnly([noTruIds, emptyTruIds, unmatched, matched], new Set(['1']));

    expect(result).toEqual<TrusteeDataDifference[]>([
      {
        kind: 'cams-only',
        camsTrusteeId: noTruIds.trusteeId,
        todIds: [],
        trusteeName: noTruIds.name,
      },
      {
        kind: 'cams-only',
        camsTrusteeId: emptyTruIds.trusteeId,
        todIds: [],
        trusteeName: emptyTruIds.name,
      },
      {
        kind: 'cams-only',
        camsTrusteeId: unmatched.trusteeId,
        todIds: ['9'],
        trusteeName: unmatched.name,
      },
    ]);
  });
});

describe('summarize', () => {
  test('should count differences by kind, field and missing TOD status, without names or contact details', () => {
    const differences: TrusteeDataDifference[] = [
      { kind: 'tod-only', todIds: ['1'], trusteeName: 'A' },
      { kind: 'tod-only', todIds: ['2'], trusteeName: 'A2', todStatusMissing: true },
      { kind: 'cams-only', todIds: [], trusteeName: 'B' },
      { kind: 'cams-only', todIds: [], trusteeName: 'C' },
      {
        kind: 'field',
        todIds: ['4'],
        trusteeName: 'D',
        field: 'email',
        camsValue: 'a',
        todValue: 'b',
      },
      {
        kind: 'field',
        todIds: ['4'],
        trusteeName: 'D',
        field: 'phone',
        camsValue: 'a',
        todValue: 'b',
      },
      {
        kind: 'field',
        todIds: ['5'],
        trusteeName: 'E',
        field: 'email',
        camsValue: 'a',
        todValue: 'b',
      },
      {
        kind: 'tod-records-disagree',
        todIds: ['6', '7'],
        trusteeName: 'F',
        disagreeingFields: ['email', 'phone'],
        todRecords: [],
      },
    ];

    expect(summarize(differences, 10)).toEqual({
      trusteesCompared: 10,
      todOnly: 2,
      todOnlyStatusMissing: 1,
      camsOnly: 2,
      fieldDifferences: 3,
      fieldDifferencesByField: {
        name: 0,
        companyName: 0,
        publicAddress: 0,
        internalAddress: 0,
        phone: 1,
        fax: 0,
        email: 2,
      },
      appointmentsTodOnly: 0,
      appointmentsCamsOnly: 0,
      appointmentFieldDifferences: 0,
      appointmentFieldDifferencesByField: { status: 0, appointedDate: 0, effectiveDate: 0 },
      appointmentsDivisionsNarrowed: 0,
      todAppointmentsNotTranslated: 0,
      todRecordsDisagree: 1,
      changedOrCreatedInCams: 0,
      differedSinceLoad: 0,
      emailOutcomes: {
        sent: 0,
        failed: 0,
        'no-record': 0,
        'before-emails': 0,
        'older-than-records': 0,
        'no-email-for-new-trustees': 0,
        'no-email-for-internal-contact-changes': 0,
      },
    });
  });

  test('should count appointment differences by kind and field, narrowed divisions apart from differences, and TOD appointments not translated', () => {
    const appointment = {
      courtId: '0752',
      chapter: '7',
      appointmentType: 'panel',
    } as const;
    const row = { camsTrusteeId: 't1', todIds: ['1'], trusteeName: 'A', appointment };
    const differences: TrusteeDataDifference[] = [
      { kind: 'appointment-tod-only', ...row },
      { kind: 'appointment-tod-only', ...row },
      { kind: 'appointment-cams-only', ...row },
      { kind: 'appointment-field', ...row, field: 'status', camsValue: 'a', todValue: 'b' },
      { kind: 'appointment-field', ...row, field: 'effectiveDate', camsValue: 'a', todValue: 'b' },
      { kind: 'appointment-field', ...row, field: 'status', camsValue: 'a', todValue: 'b' },
      { kind: 'appointment-field', ...row, field: 'appointedDate', camsValue: 'a', todValue: 'b' },
      { kind: 'appointment-field', ...row, field: 'effectiveDate', camsValue: 'a', todValue: 'b' },
      { kind: 'appointment-field', ...row, field: 'effectiveDate', camsValue: 'a', todValue: 'b' },
      { kind: 'appointment-divisions-narrowed', ...row, camsValue: '081', todValue: '081, 082' },
      ...Array.from({ length: 4 }, () => ({
        kind: 'tod-appointment-not-translated' as const,
        camsTrusteeId: 't1',
        todIds: ['1'],
        trusteeName: 'A',
        todAppointment: { district: 'Middle', chapter: '7' },
        reason: 'Skipped by the override file',
      })),
    ];

    expect(summarize(differences, 1)).toEqual(
      expect.objectContaining({
        trusteesCompared: 1,
        todOnly: 0,
        camsOnly: 0,
        fieldDifferences: 0,
        appointmentsTodOnly: 2,
        appointmentsCamsOnly: 1,
        appointmentFieldDifferences: 6,
        appointmentFieldDifferencesByField: { status: 2, appointedDate: 1, effectiveDate: 3 },
        appointmentsDivisionsNarrowed: 1,
        todAppointmentsNotTranslated: 4,
      }),
    );
  });
  test('should count rows with a cause, and none of the rows without one', () => {
    const row = (override: Partial<TrusteeDataDifference>): TrusteeDataDifference => ({
      kind: 'field',
      field: 'phone',
      todIds: ['1'],
      trusteeName: 'Pat',
      ...override,
    });
    const differences = [
      row({ cause: { type: 'changed-in-cams', updatedBy: 'Alex', updatedOn: '2026-06-01' } }),
      row({
        kind: 'cams-only',
        cause: { type: 'created-in-cams', updatedBy: 'Alex', updatedOn: '2026-06-01' },
      }),
      row({ cause: { type: 'since-load' } }),
      row({ kind: 'tod-only' }),
    ];

    expect(summarize(differences, 1)).toEqual(
      expect.objectContaining({ changedOrCreatedInCams: 2, differedSinceLoad: 1 }),
    );
  });

  test('should count rows by email outcome, and none of the rows without one', () => {
    const cause = { type: 'changed-in-cams', updatedBy: 'Alex', updatedOn: '2026-11-01' } as const;
    const row = (override: Partial<TrusteeDataDifference>): TrusteeDataDifference => ({
      kind: 'field',
      field: 'phone',
      todIds: ['1'],
      trusteeName: 'Pat',
      cause,
      ...override,
    });
    const differences = [
      row({ emailOutcome: 'sent' }),
      row({ emailOutcome: 'sent' }),
      row({ emailOutcome: 'failed' }),
      row({ emailOutcome: 'no-record' }),
      row({ emailOutcome: 'before-emails' }),
      row({ emailOutcome: 'older-than-records' }),
      row({ kind: 'cams-only', emailOutcome: 'no-email-for-new-trustees' }),
      row({ field: 'internalAddress', emailOutcome: 'no-email-for-internal-contact-changes' }),
      row({}),
    ];

    expect(summarize(differences, 1).emailOutcomes).toEqual({
      sent: 2,
      failed: 1,
      'no-record': 1,
      'before-emails': 1,
      'older-than-records': 1,
      'no-email-for-new-trustees': 1,
      'no-email-for-internal-contact-changes': 1,
    });
  });
});

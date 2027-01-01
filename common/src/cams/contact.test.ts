import { describe, test, expect } from 'vitest';
import {
  getFaxPhone,
  getOfficePhone,
  getPhonesToDisplay,
  normalizeContactPhones,
  normalizePublicContact,
  normalizePublicPhones,
  sortPublicPhones,
  TypedPhoneNumber,
} from './contact';

describe('normalizeContactPhones', () => {
  test('returns an empty array when contact is undefined', () => {
    expect(normalizeContactPhones(undefined)).toEqual([]);
  });

  test('returns an empty array when contact has neither phones nor phone', () => {
    expect(normalizeContactPhones({ email: 'jane@example.com' })).toEqual([]);
  });

  test('returns the phones array when present', () => {
    const phones = [
      { number: '555-111-2222', type: 'direct' as const },
      { number: '555-333-4444', type: 'personalMobile' as const },
    ];
    expect(normalizeContactPhones({ phones })).toEqual(phones);
  });

  test('synthesizes a direct-type phone from a legacy single phone field', () => {
    expect(normalizeContactPhones({ phone: { number: '555-111-2222', extension: '42' } })).toEqual([
      { number: '555-111-2222', extension: '42', type: 'direct' },
    ]);
  });

  test('ignores a legacy phone field with no number', () => {
    expect(normalizeContactPhones({ phone: { extension: '42' } })).toEqual([]);
  });

  test('prefers the phones array over a legacy phone field when both are present', () => {
    const phones = [{ number: '555-111-2222', type: 'direct' as const }];
    expect(normalizeContactPhones({ phones, phone: { number: '555-999-9999' } })).toEqual(phones);
  });

  test('falls back to the legacy phone field when phones is an empty array', () => {
    expect(normalizeContactPhones({ phones: [], phone: { number: '555-999-9999' } })).toEqual([
      { number: '555-999-9999', type: 'direct' },
    ]);
  });
});

describe('getPhonesToDisplay', () => {
  const phones = [
    { number: '555-333-3333', type: 'home' as const },
    { number: '555-111-1111', type: 'direct' as const },
    { number: '555-222-2222', type: 'personalMobile' as const },
  ];

  test('returns only the first direct-type phone when typedPhonesEnabled is false', () => {
    expect(getPhonesToDisplay(false, phones)).toEqual([{ number: '555-111-1111', type: 'direct' }]);
  });

  test('returns an empty array when typedPhonesEnabled is false and there is no direct phone', () => {
    const noDirect = [{ number: '555-222-2222', type: 'personalMobile' as const }];
    expect(getPhonesToDisplay(false, noDirect)).toEqual([]);
  });

  test('returns all phones sorted by type when typedPhonesEnabled is true', () => {
    expect(getPhonesToDisplay(true, phones)).toEqual([
      { number: '555-111-1111', type: 'direct' },
      { number: '555-333-3333', type: 'home' },
      { number: '555-222-2222', type: 'personalMobile' },
    ]);
  });

  test('returns an empty array when given no phones', () => {
    expect(getPhonesToDisplay(true, [])).toEqual([]);
    expect(getPhonesToDisplay(false, [])).toEqual([]);
  });
});

describe('public contact phones', () => {
  const office: TypedPhoneNumber = { number: '202-555-0100', extension: '12', type: 'office' };
  const fax: TypedPhoneNumber = { number: '202-555-0101', type: 'fax' };
  const untypedPhone = { number: '202-555-0100', extension: '12' };

  test.each([
    ['no contact', undefined, []],
    ['a contact with no phone', {}, []],
    ['an untyped phone', { phone: untypedPhone }, [office]],
    ['an untyped phone with no number', { phone: { extension: '12' } }, []],
    ['typed phones', { phones: [fax, office] }, [fax, office]],
    ['both shapes', { phones: [fax], phone: untypedPhone }, [fax]],
  ])('should read the public numbers of %s', (_description, contact, expected) => {
    expect(normalizePublicPhones(contact)).toEqual(expected);
  });

  test.each([
    ['an untyped phone', { phone: untypedPhone }, untypedPhone],
    ['typed phones', { phones: [fax, office] }, untypedPhone],
    ['a fax only', { phones: [fax] }, undefined],
    ['no contact', undefined, undefined],
  ])(
    'should read the Office number, without its type, of %s',
    (_description, contact, expected) => {
      expect(getOfficePhone(contact)).toStrictEqual(expected);
    },
  );

  test.each([
    ['typed phones', { phones: [office, fax] }, { number: '202-555-0101' }],
    ['an office only', { phones: [office] }, undefined],
    ['an untyped phone', { phone: untypedPhone }, undefined],
    ['no contact', undefined, undefined],
  ])('should read the Fax number, without its type, of %s', (_description, contact, expected) => {
    expect(getFaxPhone(contact)).toStrictEqual(expected);
  });

  test('should put the Office number first without changing the stored list', () => {
    const stored = [fax, office];

    expect(sortPublicPhones(stored)).toEqual([office, fax]);
    expect(stored).toEqual([fax, office]);
  });

  test('should replace an untyped phone with an Office entry and keep the other fields', () => {
    expect(
      normalizePublicContact({ email: 'jane@example.com', phone: untypedPhone }),
    ).toStrictEqual({ email: 'jane@example.com', phones: [office] });
  });
});

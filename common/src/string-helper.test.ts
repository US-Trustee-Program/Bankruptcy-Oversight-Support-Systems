import {
  escapeRegex,
  includesAllWordsIgnoringCase,
  includesIgnoringCase,
  parseYesNo,
  searchWords,
} from './string-helper';

describe('parseYesNo', () => {
  test('should normalize y/n values case-insensitively', () => {
    expect(parseYesNo('Y')).toBe('y');
    expect(parseYesNo('N')).toBe('n');
    expect(parseYesNo('  y  ')).toBe('y');
  });

  test('should return undefined for undefined input', () => {
    expect(parseYesNo(undefined)).toBeUndefined();
  });

  test('should return undefined for a non-y/n value', () => {
    expect(parseYesNo('x')).toBeUndefined();
  });
});

describe('escapeRegex', () => {
  test('should escape all special regex characters', () => {
    expect(escapeRegex('a.b*c+d?e^f$g{h}i(j)k[l]m\\n|o')).toBe(
      'a\\.b\\*c\\+d\\?e\\^f\\$g\\{h\\}i\\(j\\)k\\[l\\]m\\\\n\\|o',
    );
  });

  test('should return unchanged string when no special characters', () => {
    expect(escapeRegex('John Doe')).toBe('John Doe');
  });
});

describe('includesIgnoringCase', () => {
  test.each([
    { value: 'Bob Baker', search: 'BAKER', expected: true },
    { value: 'Bob Baker', search: 'carter', expected: false },
    { value: 'Bob Baker', search: undefined, expected: true },
    { value: 'Bob Baker', search: '', expected: true },
    { value: undefined, search: 'bob', expected: false },
    { value: undefined, search: undefined, expected: true },
  ])('should return $expected for "$value" containing "$search"', ({ value, search, expected }) => {
    expect(includesIgnoringCase(value, search)).toBe(expected);
  });
});

describe('searchWords', () => {
  test.each([
    { search: 'james brooks', expected: ['james', 'brooks'] },
    { search: 'Brooks, James', expected: ['Brooks', 'James'] },
    { search: 'brooks,james', expected: ['brooks', 'james'] },
    { search: '  james \t brooks  ', expected: ['james', 'brooks'] },
    { search: ' , ', expected: [] },
    { search: undefined, expected: [] },
  ])('should split "$search" into $expected', ({ search, expected }) => {
    expect(searchWords(search)).toEqual(expected);
  });
});

describe('includesAllWordsIgnoringCase', () => {
  test.each([
    { value: 'Brooks, James', search: 'james brooks', expected: true },
    { value: 'Brooks, James', search: 'Brooks, James', expected: true },
    { value: 'Brooks, James', search: 'brooks,james', expected: true },
    { value: 'Brooks, James', search: 'jam bro', expected: true },
    { value: 'Brooks, James', search: 'james smith', expected: false },
    { value: 'Brooks, James', search: '  ', expected: true },
    { value: 'Brooks, James', search: undefined, expected: true },
    { value: undefined, search: 'james', expected: false },
    { value: undefined, search: undefined, expected: true },
  ])('should return $expected for "$value" matching "$search"', ({ value, search, expected }) => {
    expect(includesAllWordsIgnoringCase(value, search)).toBe(expected);
  });
});

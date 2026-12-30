/**
 * TOD records, CAMS trustees and expected results for the TOD fax load harness. Expected values are
 * written out, not computed with the load's own code. All data is synthetic.
 */

import type { TypedPhoneNumber } from '../../../../common/src/cams/contact';

export type TodRow = { id: number; fax: string | null; email?: string; phone?: string };

/** The counts in the load's completion log entry, by their labels there. */
export type CountLabel =
  | 'Loaded'
  | 'History added'
  | 'Loaded earlier'
  | 'Already had a fax'
  | 'To review'
  | 'Unusable in TOD'
  | 'No fax in TOD'
  | 'TOD record missing'
  | 'Not from TOD'
  | 'Saved during the load'
  | 'Failed';

export type Scenario = {
  id: string;
  title: string;
  /** TOD records linked to the trustee. Each matches the CAMS profile except where given. */
  tod: TodRow[];
  /** Linked TOD IDs that do not exist in TOD. */
  missingTodIds?: number[];
  /** The trustee's Fax in CAMS before the load, entered by a user. */
  camsFax?: string;
  /** The count the trustee falls in on the first run. */
  countedAs: CountLabel;
  /** The trustee's public Fax after the load. */
  expectedFax?: string;
  /** The reason and TOD numbers on the review list. */
  review?: { reason: string; todFaxNumbers: string };
};

export const OFFICE: TypedPhoneNumber = { number: '217-555-0100', type: 'office' };

const TIED = 'The closest TOD records have different fax numbers.';
const CLOSEST_HAS_NONE =
  'The closest TOD record has no usable fax number, but another linked record has one.';

export const SCENARIOS: Scenario[] = [
  {
    id: 'F01',
    title: 'Empty Fax, one TOD record',
    tod: [{ id: 1, fax: '312-555-0101' }],
    countedAs: 'Loaded',
    expectedFax: '312-555-0101',
  },
  {
    id: 'F02',
    title: 'TOD fax with parentheses',
    tod: [{ id: 2, fax: '(312) 555-0102' }],
    countedAs: 'Loaded',
    expectedFax: '312-555-0102',
  },
  {
    id: 'F03',
    title: 'TOD fax with a leading 1',
    tod: [{ id: 3, fax: '1-312-555-0103' }],
    countedAs: 'Loaded',
    expectedFax: '312-555-0103',
  },
  {
    id: 'F04',
    title: 'Two TOD records, neither an exact match; the second is closer',
    tod: [
      { id: 4, fax: '312-555-0104', email: 'old@example.com', phone: '217-555-0199' },
      { id: 5, fax: '312-555-0105', email: 'old@example.com' },
    ],
    countedAs: 'Loaded',
    expectedFax: '312-555-0105',
  },
  {
    id: 'F05',
    title: 'Two TOD records match equally well with the same number, written differently',
    tod: [
      { id: 6, fax: '312-555-0106' },
      { id: 7, fax: '3125550106' },
    ],
    countedAs: 'Loaded',
    expectedFax: '312-555-0106',
  },
  {
    id: 'F06',
    title: 'Two TOD records match equally well with different numbers',
    tod: [
      { id: 8, fax: '312-555-0108' },
      { id: 9, fax: '312-555-0109' },
    ],
    countedAs: 'To review',
    review: { reason: TIED, todFaxNumbers: 'TOD ID 8: 312-555-0108; TOD ID 9: 312-555-0109' },
  },
  {
    id: 'F07',
    title: 'The closest TOD record has no fax, another linked one does',
    tod: [
      { id: 10, fax: null },
      { id: 11, fax: '312-555-0111', email: 'old@example.com' },
    ],
    countedAs: 'To review',
    review: { reason: CLOSEST_HAS_NONE, todFaxNumbers: 'TOD ID 10: none; TOD ID 11: 312-555-0111' },
  },
  {
    id: 'F08',
    title: 'A user already entered a different Fax in CAMS',
    tod: [{ id: 12, fax: '312-555-0112' }],
    camsFax: '312-555-0188',
    countedAs: 'Already had a fax',
    expectedFax: '312-555-0188',
  },
  {
    id: 'F09',
    title: 'A user already entered the same Fax in CAMS',
    tod: [{ id: 13, fax: '312-555-0113' }],
    camsFax: '312-555-0113',
    countedAs: 'Already had a fax',
    expectedFax: '312-555-0113',
  },
  {
    id: 'F10',
    title: 'TOD fax is all zeros',
    tod: [{ id: 14, fax: '000-000-0000' }],
    countedAs: 'Unusable in TOD',
  },
  {
    id: 'F11',
    title: 'TOD fax is too short',
    tod: [{ id: 15, fax: '555-0115' }],
    countedAs: 'Unusable in TOD',
  },
  {
    id: 'F12',
    title: 'TOD fax has extra digits',
    tod: [{ id: 16, fax: '312-555-0116 204' }],
    countedAs: 'Unusable in TOD',
  },
  {
    id: 'F13',
    title: 'TOD fax is null',
    tod: [{ id: 17, fax: null }],
    countedAs: 'No fax in TOD',
  },
  {
    id: 'F14',
    title: 'TOD fax is blank',
    tod: [{ id: 18, fax: '  ' }],
    countedAs: 'No fax in TOD',
  },
  {
    id: 'F15',
    title: 'Not linked to TOD',
    tod: [],
    countedAs: 'Not from TOD',
  },
  {
    id: 'F16',
    title: 'The only linked TOD record no longer exists',
    tod: [],
    missingTodIds: [999],
    countedAs: 'TOD record missing',
  },
  {
    id: 'F17',
    title: 'One linked TOD record no longer exists; the other has a fax',
    tod: [{ id: 19, fax: '312-555-0119' }],
    missingTodIds: [998],
    countedAs: 'Loaded',
    expectedFax: '312-555-0119',
  },
];

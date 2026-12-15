import { ALL_SCOPE, NO_REGION } from '@common/cams/user-access';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import { optionsFor, toFilterScopeOptions, toScopeOptions } from './scope-options';

const MANHATTAN = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!;
const BUFFALO = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Buffalo')!;
const SEATTLE = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_18_Office_Seattle')!;

describe('toScopeOptions', () => {
  test('should list All Regions, then each region in number order with its offices by name', () => {
    // Region 18 has one office, so it gets no "All Offices" option; region 2 has two, so it does.
    const options = toScopeOptions([SEATTLE, MANHATTAN, BUFFALO]);

    expect(options).toEqual([
      {
        value: ALL_SCOPE,
        label: 'All Regions',
        scope: { regionId: ALL_SCOPE, officeCode: ALL_SCOPE },
      },
      {
        value: 'region-2',
        label: 'Region 2 - All Offices',
        scope: { regionId: '2', officeCode: ALL_SCOPE },
      },
      {
        value: BUFFALO.officeCode,
        label: 'Region 2 - Buffalo',
        scope: { regionId: '2', officeCode: BUFFALO.officeCode },
      },
      {
        value: MANHATTAN.officeCode,
        label: 'Region 2 - Manhattan',
        scope: { regionId: '2', officeCode: MANHATTAN.officeCode },
      },
      {
        value: SEATTLE.officeCode,
        label: 'Region 18 - Seattle',
        scope: { regionId: '18', officeCode: SEATTLE.officeCode },
      },
    ]);
  });

  test('should leave out "All Offices" for a region with only one office', () => {
    expect(toScopeOptions([SEATTLE]).map((option) => option.label)).toEqual([
      'All Regions',
      'Region 18 - Seattle',
    ]);
  });

  test('should offer All Regions alone when there are no offices', () => {
    expect(toScopeOptions([])).toEqual([
      {
        value: ALL_SCOPE,
        label: 'All Regions',
        scope: { regionId: ALL_SCOPE, officeCode: ALL_SCOPE },
      },
    ]);
  });
});

describe('toFilterScopeOptions', () => {
  test('should offer No Region right after All Regions, then the Add Permission options', () => {
    const options = toFilterScopeOptions([SEATTLE, MANHATTAN, BUFFALO]);

    expect(options[1]).toEqual({
      value: NO_REGION,
      label: 'No Region',
      scope: { regionId: NO_REGION, officeCode: NO_REGION },
    });
    expect(options.filter((option) => option.value !== NO_REGION)).toEqual(
      toScopeOptions([SEATTLE, MANHATTAN, BUFFALO]),
    );
  });

  test('should offer No Region even when there are no offices', () => {
    expect(toFilterScopeOptions([]).map((option) => option.label)).toEqual([
      'All Regions',
      'No Region',
    ]);
  });
});

describe('toScopeOptions for the Add Permission picker', () => {
  // A blank Region and Office already grants No Region, so the picker never lists it.
  test('should not offer No Region', () => {
    expect(
      toScopeOptions([SEATTLE, MANHATTAN, BUFFALO]).map((option) => option.value),
    ).not.toContain(NO_REGION);
  });
});

describe('optionsFor', () => {
  const options = toScopeOptions([SEATTLE, MANHATTAN, BUFFALO]);
  const label = (scope: { regionId: string; officeCode: string }) =>
    optionsFor([scope], options).map((option) => option.label);

  test('should return the option for each scope, in the order given', () => {
    const picked = optionsFor(
      [
        { regionId: '2', officeCode: MANHATTAN.officeCode },
        { regionId: ALL_SCOPE, officeCode: ALL_SCOPE },
      ],
      options,
    );

    expect(picked.map((option) => option.label)).toEqual(['Region 2 - Manhattan', 'All Regions']);
  });

  test('should leave out a scope that is not an option', () => {
    expect(label({ regionId: '9', officeCode: 'gone' })).toEqual([]);
    // Same office code, other region: not an option.
    expect(label({ regionId: '18', officeCode: MANHATTAN.officeCode })).toEqual([]);
  });
});

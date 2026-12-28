import { forwardRef, useMemo } from 'react';
import { UstpOfficeDetails } from '@common/cams/offices';
import { MultiSelectFilter, MultiSelectFilterRef } from './MultiSelectFilter';
import { optionsFor, Scope, ScopeOption, toFilterScopeOptions } from './scope-options';

type RegionOfficeFilterProps = Readonly<{
  id: string;
  offices: UstpOfficeDetails[];
  selections: Scope[];
  onChange: (selections: Scope[]) => void;
  disabled?: boolean;
}>;

export type RegionOfficeFilterRef = MultiSelectFilterRef;

/**
 * The "Region and Offices" filter for the Permissions tabs, offering the Add Permission picker's
 * options and "No Region" (toFilterScopeOptions).
 */
export const RegionOfficeFilter = forwardRef<RegionOfficeFilterRef, RegionOfficeFilterProps>(
  function RegionOfficeFilter({ id, offices, selections, onChange, disabled }, ref) {
    const options = useMemo(() => toFilterScopeOptions(offices), [offices]);
    const selectedOptions = useMemo(() => optionsFor(selections, options), [options, selections]);

    return (
      <MultiSelectFilter
        ref={ref}
        id={id}
        label="Region and Offices"
        options={options}
        selections={selectedOptions}
        onChange={(picked) => onChange((picked as ScopeOption[]).map((option) => option.scope))}
        disabled={disabled}
      />
    );
  },
);

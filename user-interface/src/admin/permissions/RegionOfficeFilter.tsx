import './PermissionsFilter.scss';
import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import ComboBox, { ComboOption } from '@/lib/components/combobox/ComboBox';
import { ComboBoxRef } from '@/lib/type-declarations/input-fields';
import { UstpOfficeDetails } from '@common/cams/offices';
import { optionsFor, Scope, ScopeOption, toFilterScopeOptions } from './scope-options';

const LABEL = 'Region and Offices';

type RegionOfficeFilterProps = Readonly<{
  id: string;
  offices: UstpOfficeDetails[];
  selections: Scope[];
  onChange: (selections: Scope[]) => void;
  disabled?: boolean;
}>;

/** Lets a screen return focus to the filter, e.g. after its last pill is removed. */
export type RegionOfficeFilterRef = { focus: () => void };

/**
 * A multi-select "Region and Offices" filter for the Permissions tabs, offering the Add Permission
 * picker's options and "No Region" (toFilterScopeOptions). It holds no selections of its own and
 * renders no pills: the screen keeps the selections and shows them in its one pill row below all of
 * its filters.
 */
export const RegionOfficeFilter = forwardRef<RegionOfficeFilterRef, RegionOfficeFilterProps>(
  function RegionOfficeFilter({ id, offices, selections, onChange, disabled }, ref) {
    const comboBoxRef = useRef<ComboBoxRef>(null);
    useImperativeHandle(ref, () => ({ focus: () => comboBoxRef.current?.focusInput() }), []);
    const options = useMemo(() => toFilterScopeOptions(offices), [offices]);
    const selectedOptions = useMemo(() => optionsFor(selections, options), [options, selections]);

    // ComboBox reports back the option objects it was given, so every pick is a ScopeOption.
    const reportSelections = (picked: ComboOption[]) =>
      onChange((picked as ScopeOption[]).map((option) => option.scope));

    return (
      <div className="permissions-filter permissions-filter--multi-select">
        <div className="permissions-filter__header">
          <label className="usa-label permissions-filter__label" htmlFor={`${id}-combo-box-input`}>
            {LABEL}
          </label>
          {selectedOptions.length > 0 && (
            <button
              id={`${id}-clear`}
              type="button"
              className="usa-button usa-button--unstyled permissions-filter__clear"
              aria-label={`Clear ${LABEL} filter`}
              onClick={() => {
                onChange([]);
                // The button unmounts once nothing is selected, so keep focus in the filter.
                comboBoxRef.current?.focusInput();
              }}
            >
              Clear
            </button>
          )}
        </div>
        <ComboBox
          ref={comboBoxRef}
          id={id}
          label={LABEL}
          hideInternalLabel={true}
          options={options}
          selections={selectedOptions}
          onUpdateSelection={reportSelections}
          multiSelect={true}
          disabled={disabled}
          hideClearAllButton={true}
          singularLabel="item"
          pluralLabel="items"
          placeholder="- Select one or more -"
        />
      </div>
    );
  },
);

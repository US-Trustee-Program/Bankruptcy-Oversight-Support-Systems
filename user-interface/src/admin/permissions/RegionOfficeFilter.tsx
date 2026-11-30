import './PermissionsFilter.scss';
import { useMemo, useRef } from 'react';
import ComboBox, { ComboOption } from '@/lib/components/combobox/ComboBox';
import { ComboBoxRef } from '@/lib/type-declarations/input-fields';
import { UstpOfficeDetails } from '@common/cams/offices';
import { Scope, ScopeOption, toScopeOptions } from './scope-options';

const LABEL = 'Region and Offices';

type RegionOfficeFilterProps = Readonly<{
  id: string;
  offices: UstpOfficeDetails[];
  selections: Scope[];
  onChange: (selections: Scope[]) => void;
  disabled?: boolean;
}>;

const sameScope = (a: Scope, b: Scope) =>
  a.regionId === b.regionId && a.officeCode === b.officeCode;

/**
 * A multi-select "Region and Offices" filter for the Permissions tabs, offering the Add Permission
 * picker's options. It holds no selections of its own and renders no pills: the screen keeps the
 * selections and shows them in its one pill row below all of its filters.
 */
export function RegionOfficeFilter({
  id,
  offices,
  selections,
  onChange,
  disabled,
}: RegionOfficeFilterProps) {
  const comboBoxRef = useRef<ComboBoxRef>(null);
  const options = useMemo(() => toScopeOptions(offices), [offices]);
  const selectedOptions = useMemo(
    () =>
      selections
        .map((scope) => options.find((option) => sameScope(option.scope, scope)))
        .filter((option): option is ScopeOption => option !== undefined),
    [options, selections],
  );

  // ComboBox reports back the option objects it was given, so every pick is a ScopeOption.
  const reportSelections = (picked: ComboOption[]) =>
    onChange((picked as ScopeOption[]).map((option) => option.scope));

  return (
    <div className="permissions-filter permissions-filter--multi-select">
      <div className="permissions-filter__header">
        <span className="usa-label permissions-filter__label">{LABEL}</span>
        {selectedOptions.length > 0 && (
          <button
            id={`${id}-clear`}
            type="button"
            className="usa-button usa-button--unstyled permissions-filter__clear"
            aria-label={`Clear ${LABEL} filter`}
            onClick={() => {
              onChange([]);
              // The button unmounts once nothing is selected, so keep focus in the filter.
              comboBoxRef.current!.focusInput();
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
}

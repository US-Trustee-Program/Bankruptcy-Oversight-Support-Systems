import './PermissionsFilter.scss';
import { forwardRef, useImperativeHandle, useRef } from 'react';
import ComboBox, { ComboOption } from '@/lib/components/combobox/ComboBox';
import { ComboBoxRef } from '@/lib/type-declarations/input-fields';

type MultiSelectFilterProps = Readonly<{
  id: string;
  label: string;
  options: ComboOption[];
  /** The selected options, taken from `options`. */
  selections: ComboOption[];
  /** Receives the option objects given in `options`. */
  onChange: (selections: ComboOption[]) => void;
  disabled?: boolean;
  /** How the collapsed box names its selections, e.g. "1 role" or "2 roles". */
  singularLabel?: string;
  pluralLabel?: string;
}>;

/** Lets a screen return focus to the filter, e.g. after its last pill is removed. */
export type MultiSelectFilterRef = { focus: () => void };

/**
 * A multi-select filter for the Permissions tabs. It holds no selections of its own and renders no
 * pills: the screen keeps the selections and shows them in its one pill row below all of its
 * filters.
 */
export const MultiSelectFilter = forwardRef<MultiSelectFilterRef, MultiSelectFilterProps>(
  function MultiSelectFilter(
    {
      id,
      label,
      options,
      selections,
      onChange,
      disabled,
      singularLabel = 'item',
      pluralLabel = 'items',
    },
    ref,
  ) {
    const comboBoxRef = useRef<ComboBoxRef>(null);
    useImperativeHandle(ref, () => ({ focus: () => comboBoxRef.current?.focusInput() }), []);

    return (
      <div className="permissions-filter permissions-filter--multi-select">
        <div className="permissions-filter__header">
          <label className="usa-label permissions-filter__label" htmlFor={`${id}-combo-box-input`}>
            {label}
          </label>
          {selections.length > 0 && (
            <button
              id={`${id}-clear`}
              type="button"
              className="usa-button usa-button--unstyled permissions-filter__clear"
              aria-label={`Clear ${label} filter`}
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
          label={label}
          hideInternalLabel={true}
          options={options}
          selections={selections}
          onUpdateSelection={onChange}
          multiSelect={true}
          disabled={disabled}
          hideClearAllButton={true}
          singularLabel={singularLabel}
          pluralLabel={pluralLabel}
          placeholder="- Select one or more -"
        />
      </div>
    );
  },
);

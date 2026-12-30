import './PhoneEntryList.scss';
import { useEffect, useId, useRef } from 'react';
import Input from '@/lib/components/uswds/Input';
import Button, { UswdsButtonStyle } from '@/lib/components/uswds/Button';
import Icon from '@/lib/components/uswds/Icon';
import PhoneNumberInput from '@/lib/components/PhoneNumberInput';
import {
  PhoneType,
  PHONE_TYPES,
  PHONE_TYPE_LABELS,
  TypedPhoneNumber,
  MAX_PHONE_NUMBERS,
} from '@common/cams/contact';
import { InputRef } from '@/lib/type-declarations/input-fields';
import { sanitizeExtensionInput } from '@/lib/utils/phone-extension.utils';

export type PhoneRowErrors = {
  type?: string[];
  number?: string[];
  extension?: string[];
};

export type PhoneEntryListProps = {
  phones: TypedPhoneNumber[];
  onChange: (phones: TypedPhoneNumber[]) => void;
  errors?: Record<number, PhoneRowErrors>;
  /** Limits the list to these types, one number of each. By default any type can repeat. */
  oneOfEachType?: PhoneType[];
  /** Marks the number of this type as required. */
  requiredType?: PhoneType;
  /** An error about the list as a whole, such as a missing or repeated type. */
  errorMessage?: string;
};

export default function PhoneEntryList(props: Readonly<PhoneEntryListProps>) {
  const { phones, onChange, errors, oneOfEachType, requiredType, errorMessage } = props;
  const baseId = useId();
  const listErrorId = `${baseId}-list-error`;
  const extensionRefs = useRef<(InputRef | null)[]>([]);
  const typeRefs = useRef<(HTMLSelectElement | null)[]>([]);
  const rowToFocus = useRef<number | null>(null);

  // Adding or removing a row can remove the button that had focus, which would send keyboard and
  // screen reader users back to the top of the page.
  useEffect(() => {
    if (rowToFocus.current === null) return;
    typeRefs.current[rowToFocus.current]?.focus();
    rowToFocus.current = null;
  }, [phones]);

  function handleTypeChange(index: number, type: PhoneType) {
    onChange(phones.map((p, i) => (i === index ? { ...p, type } : p)));
  }

  function handleNumberChange(index: number, number: string) {
    onChange(phones.map((p, i) => (i === index ? { ...p, number } : p)));
  }

  function handleExtensionChange(index: number, extension: string) {
    const digits = sanitizeExtensionInput(extension);
    extensionRefs.current[index]?.setValue(digits);
    onChange(phones.map((p, i) => (i === index ? { ...p, extension: digits || undefined } : p)));
  }

  function handleRemove(index: number) {
    rowToFocus.current = Math.min(index, phones.length - 2);
    onChange(phones.filter((_, i) => i !== index));
  }

  function handleAdd() {
    const type = oneOfEachType?.find((t) => !phones.some((phone) => phone.type === t)) ?? 'direct';
    rowToFocus.current = phones.length;
    onChange([...phones, { type, number: '' }]);
  }

  const showRemove = phones.length > 1;
  const showAdd = phones.length < (oneOfEachType?.length ?? MAX_PHONE_NUMBERS);

  return (
    <div className="phone-entry-list">
      {phones.map((phone, index) => {
        const rowErrors = errors?.[index];
        const rowId = `${baseId}-phone-${index}`;

        return (
          <div key={index} className="phone-entry-list__entry" data-testid={`phone-entry-${index}`}>
            <div className="phone-entry-list__type-row">
              <div className="usa-form-group">
                <label className="usa-label" htmlFor={`${rowId}-type`}>
                  Phone Type
                </label>
                {rowErrors?.type && (
                  <div className="cams-field-error-message" id={`${rowId}-type-error`} role="alert">
                    {rowErrors.type.join(' ')}
                  </div>
                )}
                <select
                  ref={(el) => {
                    typeRefs.current[index] = el;
                  }}
                  id={`${rowId}-type`}
                  data-testid={`${rowId}-type`}
                  className={`usa-select phone-entry-list__type-select${rowErrors?.type ? ' usa-input--error' : ''}`}
                  value={phone.type}
                  onChange={(e) => handleTypeChange(index, e.target.value as PhoneType)}
                  aria-label={`Phone type for entry ${index + 1}`}
                  aria-invalid={errorMessage ? true : undefined}
                  aria-describedby={errorMessage ? listErrorId : undefined}
                >
                  {(oneOfEachType ?? PHONE_TYPES).map((type) => (
                    <option key={type} value={type}>
                      {PHONE_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="phone-entry-list__number-row">
              <PhoneNumberInput
                id={`${rowId}-number`}
                className="phone-entry-list__phone-input"
                value={phone.number}
                name={`phone-number-${index}`}
                label="Phone Number"
                onChange={(e) => handleNumberChange(index, e.target.value)}
                errorMessage={rowErrors?.number?.join(' ')}
                autoComplete="off"
                aria-label={`Phone number for entry ${index + 1}`}
                required={phone.type === requiredType}
              />

              <Input
                ref={(el) => {
                  extensionRefs.current[index] = el;
                }}
                id={`${rowId}-extension`}
                className="phone-entry-list__extension-input"
                value={phone.extension ?? ''}
                name={`phone-extension-${index}`}
                label="Extension"
                onChange={(e) => handleExtensionChange(index, e.target.value)}
                errorMessage={rowErrors?.extension?.join(' ')}
                autoComplete="off"
                ariaDescription="Up to 6 digits"
                inputMode="numeric"
                aria-label={`Extension for entry ${index + 1}`}
              />

              {showRemove && (
                <Button
                  id={`${rowId}-remove`}
                  className="phone-entry-list__remove-button"
                  uswdsStyle={UswdsButtonStyle.Unstyled}
                  type="button"
                  onClick={() => handleRemove(index)}
                  aria-label={`Remove phone entry ${index + 1}`}
                >
                  <Icon name="close" decorative={true} />
                  Remove
                </Button>
              )}
            </div>

            <hr className="phone-entry-list__divider" />
          </div>
        );
      })}

      {errorMessage && (
        <div
          id={listErrorId}
          className="cams-field-error-message phone-entry-list__error"
          role="alert"
        >
          {errorMessage}
        </div>
      )}

      {showAdd && (
        <Button
          id={`${baseId}-add-phone`}
          className="phone-entry-list__add-button"
          uswdsStyle={UswdsButtonStyle.Unstyled}
          type="button"
          onClick={handleAdd}
        >
          <Icon name="add" decorative={true} />
          Add Another Phone
        </Button>
      )}
    </div>
  );
}

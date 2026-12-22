import './forms.scss';
import './DatePicker.scss';
import { InputRef } from '@/lib/type-declarations/input-fields';
import React, {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  useEffect,
  type JSX,
} from 'react';
import Validators from '@common/cams/validators';
import { ValidatorFunction } from '@common/cams/validation';
import DateHelper, { DEFAULT_MIN_DATE, MAX_ISO_DATE } from '@common/date-helper';
import Icon from './Icon';

export type DatePickerProps = JSX.IntrinsicElements['input'] & {
  id: string;
  onChange?: (ev: React.ChangeEvent<HTMLInputElement>) => void;
  onBlur?: (ev: React.FocusEvent<HTMLInputElement>) => void;
  label?: string;
  hint?: string;
  disabled?: boolean;
  name?: string;
  value?: string;
  required?: boolean;
  disableMax?: boolean;
  customErrorMessage?: string;
  validators?: ValidatorFunction[];
  onValidationChange?: (hasError: boolean) => void;
};

export type ValidateDateValueOptions = {
  min?: string;
  max?: string;
  validators?: ValidatorFunction[];
};

// Pure validation logic, extracted so it can be unit-tested directly without
// going through a native <input type="date">, which silently sanitizes
// syntactically-invalid values to '' before any DOM event fires.
export function validateDateValue(
  value: string | null,
  options: ValidateDateValueOptions = {},
): string[] {
  if (!value) return [];

  const min = options.min ?? DEFAULT_MIN_DATE;
  const max = options.max ?? DateHelper.getTodaysIsoDate();

  const errors: string[] = [];

  const yearPart = value.split('-')[0];
  if (yearPart.length > 4) return ['Year must be 4 digits.'];

  const isCompleteDate = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!isCompleteDate) return errors;

  const date = new Date(value);
  if (isNaN(date.getTime())) return errors;

  // Min/max validation
  const minMaxValidator = Validators.dateMinMax(min, max);
  const minMaxResult = minMaxValidator(value);
  if (!minMaxResult.valid && minMaxResult.reasons) {
    errors.push(...minMaxResult.reasons);
  }

  // Custom validators
  if (options.validators) {
    options.validators.forEach((validator) => {
      const result = validator(value);
      if (!result.valid && result.reasons) {
        errors.push(...result.reasons);
      }
    });
  }

  return [...new Set(errors)];
}

function DatePicker_(props: DatePickerProps, ref: React.Ref<InputRef>) {
  const { id, label, hint = 'mm/dd/yyyy' } = props;

  const inputRef = useRef<HTMLInputElement>(null);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const validationTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const [errorMessage, setErrorMessage] = useState<string>('');

  // Use custom error message from parent if provided
  const displayErrorMessage = props.customErrorMessage || errorMessage;
  const [isDisabled, setIsDisabled] = useState<boolean>(!!props.disabled);
  const [dateValue, setDateValue] = useState<string | null>(props.value ?? null);

  // Helper functions to compute min/max with defaults
  const getMin = () => (typeof props.min === 'string' ? props.min : undefined) ?? DEFAULT_MIN_DATE;

  function getMax(): string {
    if (props.disableMax) return MAX_ISO_DATE;
    if (typeof props.max === 'string') return props.max;
    return DateHelper.getTodaysIsoDate();
  }

  // Runs the pure validateDateValue with this instance's current min/max/validators
  function runValidation(value: string | null): string[] {
    return validateDateValue(value, { min: getMin(), max: getMax(), validators: props.validators });
  }

  // Reset value helper
  function getResetValue(): string | null {
    if (props.value) return props.value;

    const min = getMin();
    return min || null;
  }

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      if (validationTimeoutRef.current) {
        clearTimeout(validationTimeoutRef.current);
      }
    };
  }, []);

  // Re-validate when min/max constraints change
  useEffect(() => {
    const errors = runValidation(dateValue);
    setErrorMessage(errors.join(' '));
  }, [props.min, props.max, dateValue]);

  // Notify parent of the current effective error state
  useEffect(() => {
    props.onValidationChange?.(!!displayErrorMessage);
    // onValidationChange intentionally omitted: callers wrap a stable registerFieldError
    // (useCallback), so parent error state stays correct across re-renders without
    // re-firing when only the callback reference changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayErrorMessage]);

  function setClassName() {
    return `usa-input ${props.className} ${displayErrorMessage.length ? 'usa-input--error' : ''}`;
  }

  // A value set or entered after clearValue() must outlive its deferred clear.
  function cancelPendingClear() {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
  }

  function clearDateValue() {
    cancelPendingClear();

    // This is one wierd trick to make the DatePicker work. The data value must be set to '' then a moment later set to null.
    setDateValue('');
    timeoutRef.current = setTimeout(() => {
      setDateValue(null);
    }, 100);
  }

  function clearValue() {
    setErrorMessage('');
    clearDateValue();
  }

  function resetValue() {
    cancelPendingClear();
    setErrorMessage('');
    const resetTo = getResetValue();
    setDateValue(resetTo);
  }

  function setValue(value: string) {
    if (value.length > 0) {
      cancelPendingClear();
      setDateValue(value);
    } else {
      clearDateValue();
    }
  }

  function getValue(): string {
    return dateValue ?? '';
  }

  function disable(value: boolean) {
    setIsDisabled(value);
  }

  function handleChange(ev: React.ChangeEvent<HTMLInputElement>) {
    const rawValue = ev.target.value;
    cancelPendingClear();

    setDateValue(rawValue || null);

    if (props.onChange) {
      props.onChange(ev);
    }

    if (validationTimeoutRef.current) {
      clearTimeout(validationTimeoutRef.current);
    }

    if (!rawValue) {
      setErrorMessage('');
      return;
    }

    // Debounce validation to avoid showing errors while user is typing
    validationTimeoutRef.current = setTimeout(() => {
      const errors = runValidation(rawValue);
      setErrorMessage(errors.join(' '));
    }, 500);
  }

  function handleBlur(ev: React.FocusEvent<HTMLInputElement>) {
    if (validationTimeoutRef.current) {
      clearTimeout(validationTimeoutRef.current);
    }

    const errors: string[] = [];

    const invalidDateMessage = 'Must be a valid date mm/dd/yyyy.';
    if (inputRef.current && inputRef.current.validity.badInput) {
      errors.push(invalidDateMessage);
    } else {
      errors.push(...runValidation(dateValue));
    }

    setErrorMessage([...new Set(errors)].join(' '));

    if (props.onBlur) {
      props.onBlur(ev);
    }
  }

  function focus() {
    inputRef?.current?.focus();
  }

  useImperativeHandle(ref, () => {
    return {
      clearValue,
      resetValue,
      getValue,
      setValue,
      disable,
      focus,
    };
  });

  const getAriaDescribedBy = () => {
    const ids: string[] = [];

    if (hint) {
      ids.push(`${id}-hint`);
    }

    if (dateValue) {
      ids.push(`${id}-current-value`);
    }

    if (props['aria-describedby']) {
      ids.push(props['aria-describedby']);
    }

    if (displayErrorMessage) {
      ids.push(`${id}-error`);
    }

    return ids.length > 0 ? ids.join(' ') : undefined;
  };

  const formatDateForAnnouncement = (dateString: string): string => {
    const [year, month, day] = dateString.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    // Check if date is invalid or if the date components don't match the input
    // (JavaScript Date auto-corrects invalid dates like Feb 31 -> Mar 2)
    if (
      Number.isNaN(date.getTime()) ||
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return dateString;
    }

    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  };

  const handleCalendarButtonClick = () => {
    if (!inputRef.current) return;
    const { current } = inputRef;

    if (typeof current.showPicker === 'function') {
      current.showPicker();
    } else {
      current.focus();
    }
  };

  return (
    <div className={`usa-form-group date-picker ${props.className ?? ''}`}>
      <label className="usa-label" id={id + '-label'} htmlFor={id}>
        {label || ''}
      </label>
      <span id={`${id}-hint`} className="usa-hint">
        {hint}
      </span>
      <div className="usa-date-picker">
        <input
          type="date"
          className={setClassName()}
          id={id}
          name={props.name ?? ''}
          aria-labelledby={id + '-label'}
          aria-describedby={getAriaDescribedBy()}
          aria-invalid={displayErrorMessage ? 'true' : undefined}
          aria-live={props['aria-live'] ?? undefined}
          onChange={handleChange}
          onBlur={handleBlur}
          data-testid={id}
          min={getMin()}
          max={getMax()}
          value={dateValue ?? ''}
          disabled={isDisabled}
          required={props.required}
          ref={inputRef}
        />
        <button
          type="button"
          className="calendar-picker-button"
          onClick={handleCalendarButtonClick}
          disabled={isDisabled}
          title="Show calendar to select date"
          aria-label="Show calendar to select date"
          aria-controls={id}
        >
          <Icon name="calendar_today"></Icon>
        </button>
      </div>
      {dateValue && (
        <span id={`${id}-current-value`} className="usa-sr-only">
          Currently selected: {formatDateForAnnouncement(dateValue)}
        </span>
      )}
      {displayErrorMessage && (
        <div id={`${id}-error`} className="date-error cams-field-error-message" aria-live="polite">
          {displayErrorMessage}
        </div>
      )}
    </div>
  );
}

const DatePicker = forwardRef(DatePicker_);
export default DatePicker;

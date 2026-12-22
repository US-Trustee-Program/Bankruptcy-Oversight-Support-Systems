import React, { act } from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import DatePicker, { DatePickerProps, validateDateValue } from './DatePicker';
import { InputRef } from '@/lib/type-declarations/input-fields';
import { ValidatorFunction } from '@common/cams/validation';
import { MAX_ISO_DATE } from '@common/date-helper';

// NOTE For some reason (known issue) a date input element can not be changed by typing a date
// in the formation that the UI expects. The date may only be changed using a change event and
// the format must be in YYYY-DD-MM format.

const DEFAULT_ID = 'test-datepicker';
const DEBOUNCE_MS = 600;
const IMMEDIATE_MS = 100;
const mockOnChange = vi.fn();

function getErrorText() {
  return document.getElementById(`${DEFAULT_ID}-error`)?.textContent ?? '';
}

function getInput(id: string) {
  return screen.getByTestId(id) as HTMLInputElement;
}

function renderWithProps(props?: Partial<DatePickerProps>): InputRef {
  const ref = React.createRef<InputRef>();
  const defaultProps: DatePickerProps = { id: DEFAULT_ID, onChange: mockOnChange };
  const renderProps = { ...defaultProps, ...props };

  render(
    <React.StrictMode>
      <BrowserRouter>
        <DatePicker {...renderProps} ref={ref} />
      </BrowserRouter>
    </React.StrictMode>,
  );

  return ref.current!;
}

async function waitForValidation(ms = DEBOUNCE_MS) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe('validateDateValue (pure function)', () => {
  test('returns no errors for null or empty value', () => {
    expect(validateDateValue(null)).toEqual([]);
    expect(validateDateValue('')).toEqual([]);
  });

  test('returns a 4-digit-year error for a year longer than 4 digits', () => {
    expect(validateDateValue('11111-11-11')).toEqual(['Year must be 4 digits.']);
  });

  test('returns no errors for an incomplete date (year-month only)', () => {
    expect(validateDateValue('2024-06')).toEqual([]);
  });

  test('returns no errors for a calendar-invalid month (month 13) since Date parsing rejects it before min/max runs', () => {
    expect(validateDateValue('2024-13-01', { min: '2024-01-01', max: '2024-12-31' })).toEqual([]);
  });

  test('returns an error for a calendar-invalid day (Feb 31) since dateMinMax round-trips through toISOString', () => {
    expect(validateDateValue('2024-02-31', { min: '2024-01-01', max: '2024-12-31' })).toEqual([
      'Must be a valid date',
    ]);
  });

  test('returns a "must be on or after" error when the date is before min', () => {
    expect(validateDateValue('2023-12-31', { min: '2024-01-01', max: '2024-12-31' })).toEqual([
      'Must be on or after 01/01/2024.',
    ]);
  });

  test('returns a "must be on or before" error when the date is after max', () => {
    expect(validateDateValue('2025-01-01', { min: '2024-01-01', max: '2024-12-31' })).toEqual([
      'Must be on or before 12/31/2024.',
    ]);
  });

  test('includes custom validator failure reasons', () => {
    const failingValidator: ValidatorFunction = () => ({
      reasons: ['Custom reason.'],
    });
    expect(
      validateDateValue('2024-06-15', {
        min: '2024-01-01',
        max: '2024-12-31',
        validators: [failingValidator],
      }),
    ).toEqual(['Custom reason.']);
  });
});

describe('Test DatePicker component', async () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('should clear when clearValue() is called', async () => {
    const initialValue = '2024-01-01';

    const view = renderWithProps({ value: initialValue });

    const datePicker = screen.getByTestId(DEFAULT_ID);
    const step1 = datePicker.attributes.getNamedItem('value')?.value;
    expect(step1).toEqual(initialValue);

    act(() => view.clearValue());
    await waitFor(() => {
      const step2 = datePicker.attributes.getNamedItem('value')?.value;
      expect(step2).toEqual('');
    });
  });

  test('should keep a date entered right after clearValue() is called', async () => {
    const view = renderWithProps({ value: '2024-01-01' });

    act(() => view.clearValue());
    fireEvent.change(getInput(DEFAULT_ID), { target: { value: '2024-02-02' } });
    await waitForValidation(IMMEDIATE_MS * 2);

    expect(getInput(DEFAULT_ID).value).toEqual('2024-02-02');
  });

  test('should keep a date set right after clearValue() is called', async () => {
    const view = renderWithProps({ value: '2024-01-01' });

    act(() => view.clearValue());
    act(() => view.setValue('2024-02-02'));
    await waitForValidation(IMMEDIATE_MS * 2);

    expect(getInput(DEFAULT_ID).value).toEqual('2024-02-02');
  });

  test('should keep the reset date when resetValue() is called right after clearValue()', async () => {
    const view = renderWithProps({ value: '2024-01-01' });

    act(() => view.clearValue());
    act(() => view.resetValue());
    await waitForValidation(IMMEDIATE_MS * 2);

    expect(getInput(DEFAULT_ID).value).toEqual('2024-01-01');
  });

  test('should set the value when setValue() is called', async () => {
    const initialValue = '2024-01-01';
    const updatedValue = '2024-01-02';

    const view = renderWithProps({ value: initialValue });

    const datePicker = screen.getByTestId(DEFAULT_ID);
    const step1 = datePicker.attributes.getNamedItem('value')?.value;
    expect(step1).toEqual(initialValue);

    act(() => view.setValue(updatedValue));
    await waitFor(() => {
      const step2 = datePicker.attributes.getNamedItem('value')?.value;
      expect(step2).toEqual(updatedValue);
    });
  });

  test('should reset when resetValue() is called', async () => {
    const initialValue = '2024-01-01';
    const updatedValue = '2024-01-02';
    const view = renderWithProps({ value: initialValue });

    const datePicker = screen.getByTestId(DEFAULT_ID);
    const step1 = datePicker.attributes.getNamedItem('value')?.value;
    expect(step1).toEqual(initialValue);

    act(() => view.setValue(updatedValue));
    await waitFor(() => {
      const step2 = datePicker.attributes.getNamedItem('value')?.value;
      expect(step2).toEqual(updatedValue);
    });

    act(() => view.resetValue());
    await waitFor(() => {
      const step3 = datePicker.attributes.getNamedItem('value')?.value;
      expect(step3).toEqual(initialValue);
    });
  });

  test('should be disabled when disable() is called', async () => {
    const view = renderWithProps();

    const datePicker = screen.getByTestId(DEFAULT_ID);
    expect(datePicker).toBeEnabled();

    act(() => view.disable(true));
    await waitFor(() => {
      expect(datePicker).not.toBeEnabled();
    });

    act(() => view.disable(false));
    await waitFor(() => {
      expect(datePicker).toBeEnabled();
    });
  });
});

describe('DatePicker additional coverage tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('should handle className prop on form group and input', () => {
    const customClass = 'my-custom-class';
    renderWithProps({ className: customClass });

    const formGroup = document.querySelector('.usa-form-group.date-picker');
    const inputEl = screen.getByTestId(DEFAULT_ID);

    expect(formGroup).toHaveClass(customClass);
    expect(inputEl).toHaveClass('usa-input', customClass);
  });

  test('should handle label prop', () => {
    const labelText = 'Select a date';
    renderWithProps({ label: labelText });

    const label = document.getElementById(`${DEFAULT_ID}-label`);
    expect(label).toBeInTheDocument();
    expect(label).toHaveTextContent(labelText);
  });

  test('should render default mm/dd/yyyy hint when no hint prop is provided', () => {
    renderWithProps();

    const hint = document.querySelector('.usa-hint');
    expect(hint).toBeInTheDocument();
    expect(hint).toHaveTextContent('mm/dd/yyyy');
  });

  test('should render custom hint text when hint prop is provided', () => {
    renderWithProps({ hint: 'mm/yyyy' });

    const hint = document.querySelector('.usa-hint');
    expect(hint).toBeInTheDocument();
    expect(hint).toHaveTextContent('mm/yyyy');
  });

  test('should handle min and max attributes', () => {
    const min = '2024-01-01';
    const max = '2024-12-31';
    renderWithProps({ min, max });

    const inputEl = screen.getByTestId(DEFAULT_ID);
    expect(inputEl).toHaveAttribute('min', min);
    expect(inputEl).toHaveAttribute('max', max);
  });

  test('should handle required prop', () => {
    renderWithProps({ required: true });

    const inputEl = screen.getByTestId(DEFAULT_ID);
    expect(inputEl).toHaveAttribute('required');
  });

  test('should handle name prop', () => {
    const name = 'test-date-name';
    renderWithProps({ name });

    const inputEl = screen.getByTestId(DEFAULT_ID);
    expect(inputEl).toHaveAttribute('name', name);
  });

  test('should handle aria attributes', () => {
    renderWithProps({ 'aria-describedby': 'custom-description', 'aria-live': 'polite' });

    const inputEl = screen.getByTestId(DEFAULT_ID);
    expect(inputEl).toHaveAttribute('aria-describedby', `${DEFAULT_ID}-hint custom-description`);
    expect(inputEl).toHaveAttribute('aria-live', 'polite');
  });

  test('should show error message when date is invalid', async () => {
    const min = '2024-01-01';
    const max = '2024-12-31';
    renderWithProps({ min, max, onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2023-12-31' } });

    await waitFor(() => {
      const errorElement = document.querySelector('.date-error');
      expect(errorElement).toHaveTextContent('Must be on or after 01/01/2024.');
    });
  });

  test('should call onValidationChange(true) when an invalid date is entered and onValidationChange(false) once corrected', async () => {
    const min = '2024-01-01';
    const max = '2024-12-31';
    const onValidationChange = vi.fn();
    renderWithProps({ min, max, onChange: mockOnChange, onValidationChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2023-12-31' } });

    await waitFor(() => {
      expect(onValidationChange).toHaveBeenCalledWith(true);
    });

    fireEvent.change(inputEl, { target: { value: '2024-06-15' } });

    await waitFor(() => {
      expect(onValidationChange).toHaveBeenCalledWith(false);
    });
  });

  test('should not throw when rendered without onValidationChange', () => {
    expect(() => renderWithProps()).not.toThrow();
  });

  test('should handle empty setValue gracefully', () => {
    const initialValue = '2024-01-01';
    const view = renderWithProps({ value: initialValue });

    view.setValue('');

    const inputEl = screen.getByTestId(DEFAULT_ID);
    expect(inputEl).toHaveValue(initialValue);
  });

  test('should reset to min when no initial value and min exists', async () => {
    const min = '2024-01-01';
    const view = renderWithProps({ min, onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2024-02-15' } });

    act(() => view.resetValue());

    await waitFor(() => {
      expect(inputEl).toHaveValue('2024-01-01');
    });
  });

  test('should handle focus method', async () => {
    const view = renderWithProps();

    const inputEl = screen.getByTestId(DEFAULT_ID);
    expect(inputEl).not.toHaveFocus();

    view.focus();
    await waitFor(() => {
      expect(inputEl).toHaveFocus();
    });
  });

  test('should handle change event with valid date within range', async () => {
    const min = '2024-01-01';
    const max = '2024-12-31';
    renderWithProps({ min, max, onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2024-06-15' } });

    await waitFor(() => {
      expect(mockOnChange).toHaveBeenCalled();
    });
  });

  test('should handle initial disabled state', () => {
    renderWithProps({ disabled: true });

    const inputEl = screen.getByTestId(DEFAULT_ID);
    expect(inputEl).toBeDisabled();
  });

  test('should apply error styling when error exists', async () => {
    renderWithProps({ min: '2024-01-01', max: '2024-12-31', onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2023-12-31' } });

    await waitFor(() => {
      expect(inputEl).toHaveClass('usa-input--error');
    });
  });

  test('should set error message when date is above max threshold', async () => {
    renderWithProps({ min: '2024-01-01', max: '2024-12-31', onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2025-01-01' } });

    await waitFor(() => {
      const errorElement = document.querySelector('.date-error');
      expect(errorElement).toHaveTextContent('Must be on or before 12/31/2024.');
    });
  });

  test('should handle change without minDate or maxDate validation', () => {
    renderWithProps({ onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2024-06-15' } });

    expect(mockOnChange).toHaveBeenCalled();
  });

  test('should set aria-invalid when there is an error', async () => {
    renderWithProps({ min: '2024-01-01', max: '2024-12-31', onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    expect(inputEl).not.toHaveAttribute('aria-invalid');

    fireEvent.change(inputEl, { target: { value: '2023-12-31' } });

    await waitFor(() => {
      expect(inputEl).toHaveAttribute('aria-invalid', 'true');
    });

    expect(inputEl.getAttribute('aria-describedby')).toContain(`${DEFAULT_ID}-error`);
  });

  test('should include error ID in aria-describedby when custom error is provided', () => {
    const customError = 'Custom error message';
    renderWithProps({ customErrorMessage: customError });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    expect(inputEl).toHaveAttribute('aria-invalid', 'true');
    expect(inputEl.getAttribute('aria-describedby')).toContain(`${DEFAULT_ID}-error`);

    const errorDiv = document.getElementById(`${DEFAULT_ID}-error`);
    expect(errorDiv).toHaveTextContent(customError);
  });

  test('should reset to default min when no initial value provided', async () => {
    const view = renderWithProps({ onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2024-02-15' } });

    act(() => view.resetValue());

    await waitFor(() => {
      expect(inputEl).toHaveValue('1979-10-01');
    });
  });

  test('should handle invalid date input gracefully', async () => {
    const initialValue = '2024-01-15';
    const mockChangeSpy = vi.fn();
    renderWithProps({
      value: initialValue,
      min: '2024-01-01',
      max: '2024-12-31',
      onChange: mockChangeSpy,
    });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: 'invalid-date' } });

    await waitFor(() => {
      expect(mockChangeSpy).toHaveBeenCalled();
    });
  });

  test('clearValue clears the input value', async () => {
    const ref = React.createRef<InputRef>();
    render(<DatePicker id="test-clear-value" ref={ref} value="2024-01-01" />);

    const inputEl = screen.getByTestId('test-clear-value') as HTMLInputElement;
    expect(inputEl.value).toBe('2024-01-01');

    act(() => ref.current?.clearValue());

    await waitFor(() => {
      expect(inputEl.value).toBe('');
    });
  });

  test('should test getValue method through ref', () => {
    const ref = React.createRef<InputRef>();
    render(<DatePicker id="test-date-picker" ref={ref} value="2024-01-15" />);

    act(() => expect(ref.current?.getValue()).toBe('2024-01-15'));
  });

  test('should return empty string from getValue when no value', () => {
    const ref = React.createRef<InputRef>();
    render(<DatePicker id="test-date-picker-empty" ref={ref} />);

    act(() => expect(ref.current?.getValue()).toBe(''));
  });

  test.each([
    ['empty value', ''],
    ['incomplete date', '2024-06'],
    ['invalid date (Feb 31)', '2024-02-31'],
  ])('should clear errors when follow-up value is %s', async (_label, followUpValue) => {
    renderWithProps({ min: '2024-01-01', max: '2024-12-31', onChange: mockOnChange });

    const inputEl = screen.getByTestId(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2023-12-15' } });

    await waitForValidation();

    expect(getErrorText()).toContain('Must be on or after');

    fireEvent.change(inputEl, { target: { value: followUpValue } });

    await waitFor(() => {
      expect(getErrorText()).toBe('');
    });
  });

  test('should clear error message when resetValue() is called', async () => {
    const ref = React.createRef<InputRef>();

    render(
      <DatePicker
        id="test-reset-error"
        ref={ref}
        value="2024-06-15"
        min="2024-01-01"
        max="2024-12-31"
        onChange={mockOnChange}
      />,
    );

    const inputEl = screen.getByTestId('test-reset-error');

    fireEvent.change(inputEl, { target: { value: '2025-12-31' } });

    await waitFor(() => {
      expect(document.getElementById('test-reset-error-error')?.textContent).toContain(
        'Must be on or before',
      );
    });

    act(() => ref.current?.resetValue());

    await waitFor(() => {
      expect(document.getElementById('test-reset-error-error')).toBeNull();
      expect(inputEl).toHaveValue('2024-06-15');
    });
  });
});

describe('DatePicker edge case coverage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllTimers();
  });

  describe('invalid date handling', () => {
    // NOTE: jsdom (like real browsers) sanitizes these syntactically-invalid/incomplete
    // values to '' at the native <input type="date"> before any change event fires, so
    // these tests exercise the empty-value-clears-error path, not validateDateValue's
    // invalid-date branches directly. See the `validateDateValue (pure function)` describe
    // block above for direct, non-DOM coverage of validateDateValue's actual behavior for
    // these exact strings.
    test.each([
      ['incomplete date (year-month only)', '2024-06'],
      ['invalid date like Feb 31', '2024-02-31'],
      ['truly invalid date like month 13', '2024-13-01'],
      ['invalid day like day 32', '2024-12-32'],
    ])('should not show error for %s', async (_label, value) => {
      renderWithProps({ min: '2024-01-01', max: '2024-12-31', onChange: mockOnChange });

      fireEvent.change(getInput(DEFAULT_ID), { target: { value } });

      await waitForValidation();
      expect(getErrorText()).toBe('');
    });

    test.each([
      ['incomplete date', '2024-06', IMMEDIATE_MS],
      ['invalid date Feb 31', '2024-02-31', IMMEDIATE_MS],
      ['truly invalid date month 13', '2024-13-01', IMMEDIATE_MS],
    ])(
      'should clear error when entering %s after error exists',
      async (_label, followUpValue, delay) => {
        renderWithProps({ min: '2024-01-01', max: '2024-12-31', onChange: mockOnChange });

        const input = getInput(DEFAULT_ID);
        fireEvent.change(input, { target: { value: '2023-12-15' } });

        await waitFor(() => {
          expect(getErrorText()).toContain('Must be on or after');
        });

        fireEvent.change(input, { target: { value: followUpValue } });

        await waitForValidation(delay);
        expect(getErrorText()).toBe('');
      },
    );
  });

  describe('year must be 4 digits', () => {
    test('5-digit year value shows inline year error after debounce', async () => {
      renderWithProps({ onChange: mockOnChange });
      const input = getInput(DEFAULT_ID);

      fireEvent.change(input, { target: { value: '11111-11-11' } });

      await waitFor(() => {
        expect(getErrorText()).toBe('Year must be 4 digits.');
      });
    });

    test('5-digit year value shows inline year error on blur', async () => {
      renderWithProps({ onChange: mockOnChange });
      const input = getInput(DEFAULT_ID);

      fireEvent.change(input, { target: { value: '11111-11-11' } });
      fireEvent.blur(input);

      expect(getErrorText()).toBe('Year must be 4 digits.');
    });

    test('normal 4-digit year does not trigger year error', async () => {
      renderWithProps({ onChange: mockOnChange });
      const input = getInput(DEFAULT_ID);

      fireEvent.change(input, { target: { value: '2024-06-15' } });

      await waitFor(() => {
        expect(getErrorText()).toBe('');
      });
    });
  });

  test('should allow dates with years before 1900 when within min/max range', async () => {
    renderWithProps({ min: '1800-01-01', max: '2024-12-31', onChange: mockOnChange });

    fireEvent.change(getInput(DEFAULT_ID), { target: { value: '1850-06-15' } });

    await waitForValidation();

    expect(getErrorText()).toBe('');
  });

  test('should clear error when entering valid date after error', async () => {
    renderWithProps({ min: '2024-01-01', max: '2024-12-31', onChange: mockOnChange });

    const inputEl = getInput(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2023-12-15' } });

    await waitFor(() => {
      expect(getErrorText()).toContain('Must be on or after');
    });

    fireEvent.change(inputEl, { target: { value: '2024-06-15' } });

    await waitForValidation();

    expect(getErrorText()).toBe('');
  });

  test('should handle onBlur callback', () => {
    const onBlurSpy = vi.fn();
    renderWithProps({ onBlur: onBlurSpy });

    const inputEl = getInput(DEFAULT_ID);

    fireEvent.blur(inputEl);

    expect(onBlurSpy).toHaveBeenCalledTimes(1);
  });

  test('should have default max attribute set to today', () => {
    renderWithProps({ onChange: mockOnChange });

    const inputEl = getInput(DEFAULT_ID);

    const today = new Date().toISOString().split('T')[0];
    expect(inputEl).toHaveAttribute('max', today);
  });

  test('should respect custom max over default max', () => {
    const customMax = '2025-12-31';
    renderWithProps({ max: customMax, onChange: mockOnChange });

    const inputEl = getInput(DEFAULT_ID);

    expect(inputEl).toHaveAttribute('max', customMax);
  });

  test('should set max attribute to MAX_ISO_DATE when disableMax is set', () => {
    renderWithProps({ disableMax: true, onChange: mockOnChange });

    const inputEl = getInput(DEFAULT_ID);

    expect(inputEl).toHaveAttribute('max', MAX_ISO_DATE);
  });

  test('should run multiple custom validators and concatenate error messages', async () => {
    const blackoutDateValidator = vi.fn((value: unknown) => {
      if (typeof value !== 'string') return { reasons: ['Must be a string'] };
      const blackoutDates = ['2024-12-25', '2024-07-04'];
      return blackoutDates.includes(value)
        ? { reasons: ['Date is not available.'] }
        : { valid: true as const };
    });

    const specialFormatValidator = vi.fn((value: unknown) => {
      if (typeof value !== 'string') return { reasons: ['Must be a string'] };
      // Example: reject dates on the 13th
      return value.endsWith('-13')
        ? { reasons: ['Date cannot be on the 13th.'] }
        : { valid: true as const };
    });

    renderWithProps({
      validators: [blackoutDateValidator, specialFormatValidator],
      onChange: mockOnChange,
    });

    const inputEl = getInput(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2024-12-25' } });
    fireEvent.blur(inputEl);

    await waitFor(() => {
      expect(getErrorText()).toBe('Date is not available.');
    });

    expect(blackoutDateValidator).toHaveBeenCalledWith('2024-12-25');
    expect(specialFormatValidator).toHaveBeenCalledWith('2024-12-25');
  });

  test('should clear custom validator errors on valid input', async () => {
    const blackoutDateValidator = (value: unknown) => {
      if (typeof value !== 'string') return { reasons: ['Must be a string'] };
      const blackoutDates = ['2024-12-25', '2024-07-04'];
      return blackoutDates.includes(value)
        ? { reasons: ['Date is not available.'] }
        : { valid: true as const };
    };

    renderWithProps({ validators: [blackoutDateValidator], onChange: mockOnChange });

    const inputEl = getInput(DEFAULT_ID);

    fireEvent.change(inputEl, { target: { value: '2024-12-25' } });
    fireEvent.blur(inputEl);

    await waitFor(() => {
      expect(getErrorText()).toBe('Date is not available.');
    });

    fireEvent.change(inputEl, { target: { value: '2024-12-26' } });
    fireEvent.blur(inputEl);

    await waitFor(() => {
      expect(getErrorText()).toBe('');
    });
  });

  test('should show badInput error message on blur when input has invalid format', async () => {
    const ref = React.createRef<InputRef>();
    render(
      <React.StrictMode>
        <BrowserRouter>
          <DatePicker id={DEFAULT_ID} onChange={mockOnChange} ref={ref} />
        </BrowserRouter>
      </React.StrictMode>,
    );

    const inputEl = getInput(DEFAULT_ID) as HTMLInputElement;

    Object.defineProperty(inputEl, 'validity', {
      writable: true,
      value: {
        badInput: true,
        customError: false,
        patternMismatch: false,
        rangeOverflow: false,
        rangeUnderflow: false,
        stepMismatch: false,
        tooLong: false,
        tooShort: false,
        typeMismatch: false,
        valid: false,
        valueMissing: false,
      },
    });

    fireEvent.blur(inputEl);

    await waitFor(() => {
      expect(getErrorText()).toContain('Must be a valid date mm/dd/yyyy.');
    });
  });

  test('should handle resetValue when value prop exists', async () => {
    const initialValue = '2024-05-10';
    const view = renderWithProps({ value: initialValue });

    const datePicker = screen.getByTestId(DEFAULT_ID);

    act(() => view.setValue('2024-12-25'));
    await waitFor(() => {
      expect(datePicker.attributes.getNamedItem('value')?.value).toEqual('2024-12-25');
    });

    act(() => view.resetValue());
    await waitFor(() => {
      expect(datePicker.attributes.getNamedItem('value')?.value).toEqual(initialValue);
    });
  });

  test('should handle resetValue when min prop exists but no value prop', async () => {
    const minDate = '2020-01-01';
    const view = renderWithProps({ min: minDate });

    const datePicker = screen.getByTestId(DEFAULT_ID);

    act(() => view.setValue('2024-12-25'));
    await waitFor(() => {
      expect(datePicker.attributes.getNamedItem('value')?.value).toEqual('2024-12-25');
    });

    act(() => view.resetValue());
    await waitFor(() => {
      expect(datePicker.attributes.getNamedItem('value')?.value).toEqual(minDate);
    });
  });
});

describe('DatePicker announcement formatting', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('should format valid date for screen reader announcement', () => {
    renderWithProps({ value: '2024-06-15' });

    const announcement = document.getElementById(`${DEFAULT_ID}-current-value`);
    expect(announcement).toBeInTheDocument();
    expect(announcement?.textContent).toContain('Currently selected: June 15, 2024');
  });

  test('should show announcement only when date value exists', async () => {
    const view = renderWithProps();

    let announcement = document.getElementById(`${DEFAULT_ID}-current-value`);
    expect(announcement).not.toBeInTheDocument();

    act(() => view.setValue('2024-12-25'));

    await waitFor(() => {
      announcement = document.getElementById(`${DEFAULT_ID}-current-value`);
      expect(announcement).toBeInTheDocument();
    });
  });

  test('should handle invalid date gracefully in announcement', () => {
    renderWithProps({ value: '2024-13-45' });

    const announcement = document.getElementById(`${DEFAULT_ID}-current-value`);
    expect(announcement).toBeInTheDocument();
    // Should return original string for invalid date, not "Invalid Date"
    expect(announcement?.textContent).toContain('Currently selected: 2024-13-45');
    expect(announcement?.textContent).not.toContain('Invalid Date');
  });

  test('should handle invalid February date in announcement', () => {
    renderWithProps({ value: '2024-02-31' });

    const announcement = document.getElementById(`${DEFAULT_ID}-current-value`);
    expect(announcement).toBeInTheDocument();
    // Should return original string, not "Invalid Date"
    expect(announcement?.textContent).toContain('Currently selected: 2024-02-31');
    expect(announcement?.textContent).not.toContain('Invalid Date');
  });

  test('should format edge case dates correctly', async () => {
    const view = renderWithProps({ value: '2024-01-01' });

    let announcement = document.getElementById(`${DEFAULT_ID}-current-value`);
    expect(announcement?.textContent).toContain('Currently selected: January 1, 2024');

    act(() => view.setValue('2024-12-31'));

    await waitFor(() => {
      announcement = document.getElementById(`${DEFAULT_ID}-current-value`);
      expect(announcement?.textContent).toContain('Currently selected: December 31, 2024');
    });
  });

  test('should have sr-only class for accessibility', () => {
    renderWithProps({ value: '2024-06-15' });

    const announcement = document.getElementById(`${DEFAULT_ID}-current-value`);
    expect(announcement).toHaveClass('usa-sr-only');
  });
});

describe('DatePicker calendar button', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('should open date picker when calendar button is clicked', () => {
    renderWithProps();

    const inputEl = screen.getByTestId(DEFAULT_ID) as HTMLInputElement;

    // Mock showPicker method
    const showPickerMock = vi.fn();
    Object.defineProperty(inputEl, 'showPicker', {
      value: showPickerMock,
      writable: true,
    });

    const calendarButton = document.querySelector('.calendar-picker-button') as HTMLButtonElement;
    expect(calendarButton).toBeInTheDocument();

    fireEvent.click(calendarButton);

    expect(showPickerMock).toHaveBeenCalledTimes(1);
  });

  test('should disable calendar button when input is disabled', async () => {
    const view = renderWithProps();

    const calendarButton = document.querySelector('.calendar-picker-button') as HTMLButtonElement;
    expect(calendarButton).toBeEnabled();

    act(() => view.disable(true));

    await waitFor(() => {
      expect(calendarButton).toBeDisabled();
    });
  });

  test('should enable calendar button when input is enabled', async () => {
    const view = renderWithProps({ disabled: true });

    const calendarButton = document.querySelector('.calendar-picker-button') as HTMLButtonElement;
    expect(calendarButton).toBeDisabled();

    act(() => view.disable(false));

    await waitFor(() => {
      expect(calendarButton).toBeEnabled();
    });
  });

  test('should focus input when showPicker is not available', () => {
    renderWithProps();

    const inputEl = screen.getByTestId(DEFAULT_ID) as HTMLInputElement;
    // Remove showPicker to simulate older browsers
    Object.defineProperty(inputEl, 'showPicker', {
      value: undefined,
      writable: true,
    });

    const calendarButton = document.querySelector('.calendar-picker-button') as HTMLButtonElement;

    // Input should not be focused initially
    expect(inputEl).not.toHaveFocus();

    // Click the calendar button
    fireEvent.click(calendarButton);

    // Input should be focused as fallback
    expect(inputEl).toHaveFocus();
  });
});

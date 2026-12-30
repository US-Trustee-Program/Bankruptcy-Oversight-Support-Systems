import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PhoneEntryList, { PhoneEntryListProps, PhoneRowErrors } from './PhoneEntryList';
import {
  PHONE_TYPES,
  PHONE_TYPE_LABELS,
  TypedPhoneNumber,
  MAX_PHONE_NUMBERS,
} from '@common/cams/contact';

function getTypeSelect(index: number): HTMLSelectElement {
  return document.querySelector(`[data-testid$="-phone-${index}-type"]`) as HTMLSelectElement;
}

function getNumberInput(index: number): HTMLInputElement {
  return document.querySelector(`[data-testid$="-phone-${index}-number"]`) as HTMLInputElement;
}

function getExtensionInput(index: number): HTMLInputElement {
  return document.querySelector(`[data-testid$="-phone-${index}-extension"]`) as HTMLInputElement;
}

function getAddButton() {
  return screen.getByRole('button', { name: /add another phone/i });
}

function getRemoveButton(index: number) {
  return screen.getByRole('button', { name: `Remove phone entry ${index + 1}` });
}

function setup(
  phones: TypedPhoneNumber[] = [],
  options: {
    onChange?: (phones: TypedPhoneNumber[]) => void;
    errors?: Record<number, PhoneRowErrors>;
    listProps?: Partial<PhoneEntryListProps>;
  } = {},
) {
  const user = userEvent.setup();
  const onChange = options.onChange ?? vi.fn();
  render(
    <PhoneEntryList
      phones={phones}
      onChange={onChange}
      errors={options.errors}
      {...options.listProps}
    />,
  );
  return { user, onChange };
}

describe('PhoneEntryList', () => {
  test('renders one row per phone, populated with number and extension', () => {
    const phones: TypedPhoneNumber[] = [
      { type: 'direct', number: '555-111-2222' },
      { type: 'home', number: '555-333-4444', extension: '99' },
    ];
    setup(phones);

    expect(getTypeSelect(0)).toHaveValue('direct');
    expect(getNumberInput(0)).toHaveValue('555-111-2222');
    expect(getExtensionInput(0)).toHaveValue('');

    expect(getTypeSelect(1)).toHaveValue('home');
    expect(getNumberInput(1)).toHaveValue('555-333-4444');
    expect(getExtensionInput(1)).toHaveValue('99');
  });

  test('offers every phone type as a select option, in canonical order', () => {
    setup([{ type: 'direct', number: '' }]);

    const options = Array.from(getTypeSelect(0).options).map((o) => o.value);
    expect(options).toEqual([...PHONE_TYPES]);

    const labels = Array.from(getTypeSelect(0).options).map((o) => o.textContent);
    expect(labels).toEqual(PHONE_TYPES.map((type) => PHONE_TYPE_LABELS[type]));
  });

  test('changing the type calls onChange with the updated type for that row only', async () => {
    const onChange = vi.fn();
    const phones: TypedPhoneNumber[] = [
      { type: 'direct', number: '555-111-2222' },
      { type: 'home', number: '555-333-4444' },
    ];
    const { user } = setup(phones, { onChange });

    await user.selectOptions(getTypeSelect(0), 'fax');

    expect(onChange).toHaveBeenCalledWith([
      { type: 'fax', number: '555-111-2222' },
      { type: 'home', number: '555-333-4444' },
    ]);
  });

  test('editing the number updates only that row, leaving others untouched', async () => {
    // The exact formatted value (e.g. dash placement) is PhoneNumberInput's own
    // contract, covered by PhoneNumberInput.test.tsx. This only confirms
    // PhoneEntryList passes the value through to the correct row and no other.
    const onChange = vi.fn();
    const phones: TypedPhoneNumber[] = [
      { type: 'direct', number: '' },
      { type: 'home', number: '555-333-4444' },
    ];
    const { user } = setup(phones, { onChange });

    await user.type(getNumberInput(0), '5551112222');

    const lastCall = onChange.mock.calls.at(-1)![0] as TypedPhoneNumber[];
    expect(lastCall[0].number.replace(/\D/g, '')).toBe('5551112222');
    expect(lastCall[1]).toEqual({ type: 'home', number: '555-333-4444' });
  });

  test('editing the extension updates only that row, leaving others untouched', async () => {
    const onChange = vi.fn();
    const phones: TypedPhoneNumber[] = [
      { type: 'direct', number: '555-111-2222' },
      { type: 'home', number: '555-333-4444', extension: '99' },
    ];
    const { user } = setup(phones, { onChange });

    await user.type(getExtensionInput(0), '42');

    const lastCall = onChange.mock.calls.at(-1)![0] as TypedPhoneNumber[];
    expect(lastCall[0].extension).toBe('42');
    expect(lastCall[1]).toEqual({ type: 'home', number: '555-333-4444', extension: '99' });
  });

  test('clearing the extension results in undefined rather than an empty string', async () => {
    const onChange = vi.fn();
    const phones: TypedPhoneNumber[] = [
      { type: 'direct', number: '555-111-2222', extension: '42' },
    ];
    const { user } = setup(phones, { onChange });

    await user.clear(getExtensionInput(0));

    const lastCall = onChange.mock.calls.at(-1)![0] as TypedPhoneNumber[];
    expect(lastCall[0].extension).toBeUndefined();
  });

  test('does not show a remove button when there is only one row', () => {
    setup([{ type: 'direct', number: '555-111-2222' }]);

    expect(screen.queryByRole('button', { name: /remove phone entry/i })).not.toBeInTheDocument();
  });

  test('shows a remove button for each row when there is more than one', () => {
    setup([
      { type: 'direct', number: '555-111-2222' },
      { type: 'home', number: '555-333-4444' },
    ]);

    expect(getRemoveButton(0)).toBeInTheDocument();
    expect(getRemoveButton(1)).toBeInTheDocument();
  });

  test('clicking remove calls onChange with that row removed', async () => {
    const onChange = vi.fn();
    const phones: TypedPhoneNumber[] = [
      { type: 'direct', number: '555-111-2222' },
      { type: 'home', number: '555-333-4444' },
    ];
    const { user } = setup(phones, { onChange });

    await user.click(getRemoveButton(0));

    expect(onChange).toHaveBeenCalledWith([{ type: 'home', number: '555-333-4444' }]);
  });

  test('clicking add another phone appends a new blank direct-type row', async () => {
    const onChange = vi.fn();
    const phones: TypedPhoneNumber[] = [{ type: 'direct', number: '555-111-2222' }];
    const { user } = setup(phones, { onChange });

    await user.click(getAddButton());

    expect(onChange).toHaveBeenCalledWith([
      { type: 'direct', number: '555-111-2222' },
      { type: 'direct', number: '' },
    ]);
  });

  describe('keyboard focus', () => {
    const direct: TypedPhoneNumber = { type: 'direct', number: '555-111-2222' };
    const home: TypedPhoneNumber = { type: 'home', number: '555-333-4444' };
    const office: TypedPhoneNumber = { type: 'office', number: '555-555-6666' };
    const fax: TypedPhoneNumber = { type: 'fax', number: '555-777-8888' };

    function StatefulList(props: Readonly<Partial<PhoneEntryListProps>>) {
      const [phones, setPhones] = useState(props.phones ?? []);
      return <PhoneEntryList {...props} phones={phones} onChange={setPhones} />;
    }

    test.each<[string, Partial<PhoneEntryListProps>]>([
      ['the add button stays', { phones: [direct] }],
      ['the add button goes away', { phones: [office], oneOfEachType: ['office', 'fax'] }],
    ])('moves to the new row after adding, when %s', async (_description, props) => {
      render(<StatefulList {...props} />);

      await userEvent.click(getAddButton());

      expect(getTypeSelect(1)).toHaveFocus();
    });

    test.each([
      ['the row that takes its place', [direct, home, fax], 1, 1, 'fax'],
      ['the last row when the last one is removed', [direct, home, fax], 2, 1, 'home'],
      ['the only row left', [office, fax], 0, 0, 'fax'],
    ])('moves to %s after removing', async (_description, phones, removed, focused, type) => {
      render(<StatefulList phones={phones} />);

      await userEvent.click(getRemoveButton(removed));

      expect(getTypeSelect(focused)).toHaveFocus();
      expect(getTypeSelect(focused)).toHaveValue(type);
    });

    test('stays put when the list first shows and while typing', async () => {
      render(<StatefulList phones={[direct, home]} />);
      expect(document.body).toHaveFocus();

      await userEvent.type(getNumberInput(1), '5');

      expect(getNumberInput(1)).toHaveFocus();
    });
  });

  test('shows the add button below the maximum of 20 phones', () => {
    const phones: TypedPhoneNumber[] = Array.from({ length: MAX_PHONE_NUMBERS - 1 }, (_, i) => ({
      type: 'direct' as const,
      number: `555-000-${String(i).padStart(4, '0')}`,
    }));
    setup(phones);

    expect(getAddButton()).toBeInTheDocument();
  });

  test('hides the add button once the maximum of 20 phones is reached', () => {
    const phones: TypedPhoneNumber[] = Array.from({ length: MAX_PHONE_NUMBERS }, (_, i) => ({
      type: 'direct' as const,
      number: `555-000-${String(i).padStart(4, '0')}`,
    }));
    setup(phones);

    expect(screen.queryByRole('button', { name: /add another phone/i })).not.toBeInTheDocument();
  });

  test('extension input is numeric-only', () => {
    setup([{ type: 'direct', number: '555-111-2222', extension: '42' }]);

    expect(getExtensionInput(0)).toHaveAttribute('inputMode', 'numeric');
  });

  test('extension input strips non-digit characters on change', async () => {
    const onChange = vi.fn();
    const phones: TypedPhoneNumber[] = [{ type: 'direct', number: '555-111-2222' }];
    const { user } = setup(phones, { onChange });

    await user.type(getExtensionInput(0), 'ab12cd');

    const lastCall = onChange.mock.calls.at(-1)![0] as TypedPhoneNumber[];
    expect(lastCall[0].extension).toBe('12');
  });

  test('extension input caps at 6 digits even when pasted text has non-digit noise', async () => {
    const onChange = vi.fn();
    const phones: TypedPhoneNumber[] = [{ type: 'direct', number: '555-111-2222' }];
    const { user } = setup(phones, { onChange });

    await user.click(getExtensionInput(0));
    await user.paste('x-1234567890');

    const lastCall = onChange.mock.calls.at(-1)![0] as TypedPhoneNumber[];
    expect(lastCall[0].extension).toBe('123456');
  });

  test('renders per-row type, number, and extension errors', () => {
    setup([{ type: 'direct', number: 'bad' }], {
      errors: {
        0: { type: ['Type error'], number: ['Number error'], extension: ['Extension error'] },
      },
    });

    expect(screen.getByText('Type error')).toBeInTheDocument();
    expect(screen.getByText('Number error')).toBeInTheDocument();
    expect(screen.getByText('Extension error')).toBeInTheDocument();
  });

  describe('limited to one number of each type', () => {
    const office: TypedPhoneNumber = { type: 'office', number: '202-555-0100' };
    const fax: TypedPhoneNumber = { type: 'fax', number: '202-555-0101' };
    const listProps: Partial<PhoneEntryListProps> = { oneOfEachType: ['office', 'fax'] };

    test('offers only those types', () => {
      setup([office], { listProps });

      expect([...getTypeSelect(0).options].map((option) => option.text)).toEqual(['Office', 'Fax']);
    });

    test.each([
      ['fax', office],
      ['office', fax],
    ])('adds a blank %s row when that type is missing', async (missing, existing) => {
      const { user, onChange } = setup([existing], { listProps });

      await user.click(getAddButton());

      expect(onChange).toHaveBeenCalledWith([existing, { type: missing, number: '' }]);
    });

    test('hides the add button once every type is present', () => {
      setup([office, fax], { listProps });

      expect(screen.queryByRole('button', { name: /add another phone/i })).not.toBeInTheDocument();
    });
  });

  test('marks only the number of the required type as required', () => {
    setup(
      [
        { type: 'office', number: '' },
        { type: 'fax', number: '' },
      ],
      { listProps: { requiredType: 'office' } },
    );

    expect(getNumberInput(0)).toBeRequired();
    expect(getNumberInput(1)).not.toBeRequired();
  });

  test('announces an error about the whole list', () => {
    setup([], { listProps: { errorMessage: 'Only one Fax number is allowed' } });

    expect(screen.getByRole('alert')).toHaveTextContent('Only one Fax number is allowed');
  });
});

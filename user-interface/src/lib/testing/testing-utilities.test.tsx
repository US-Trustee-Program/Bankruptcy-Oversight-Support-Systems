import { render, screen } from '@testing-library/react';
import ComboBox from '@/lib/components/combobox/ComboBox';
import TestingUtilities from '@/lib/testing/testing-utilities';

describe('toggleComboBoxItemSelection', () => {
  test('should return only after a single-select ComboBox restores focus to its input', async () => {
    render(
      <ComboBox
        id="state"
        label="State"
        options={[
          { label: 'Alabama', value: 'AL' },
          { label: 'California', value: 'CA' },
        ]}
        multiSelect={false}
      />,
    );

    await TestingUtilities.toggleComboBoxItemSelection('state', 1);

    expect(screen.getByRole('combobox')).toHaveFocus();
  });

  test('should select an item when the id is not a valid CSS identifier', async () => {
    const id = 'state-case-001:john doe';
    render(
      <ComboBox
        id={id}
        label="State"
        options={[
          { label: 'Alabama', value: 'AL' },
          { label: 'California', value: 'CA' },
        ]}
        multiSelect={false}
      />,
    );

    await TestingUtilities.toggleComboBoxItemSelection(id, 1);

    expect(screen.getByRole('combobox')).toHaveValue('California');
  });
});

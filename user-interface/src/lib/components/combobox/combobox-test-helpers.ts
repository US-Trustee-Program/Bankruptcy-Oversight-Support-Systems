import { userEvent } from '@testing-library/user-event';

/** Opens the ComboBox with this id and clicks each option by its value, in order. */
export async function pickComboOptions(comboBoxId: string, ...values: string[]) {
  await userEvent.click(document.getElementById(`${comboBoxId}-combo-box-input`)!);
  for (const value of values) {
    await userEvent.click(
      document
        .getElementById(`${comboBoxId}-item-list`)!
        .querySelector(`li[data-value="${value}"]`)!,
    );
  }
}

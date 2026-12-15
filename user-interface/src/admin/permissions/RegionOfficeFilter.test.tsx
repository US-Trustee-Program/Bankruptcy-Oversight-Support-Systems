import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { ALL_SCOPE, NO_REGION } from '@common/cams/user-access';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import { createRef } from 'react';
import { pickComboOptions } from '@/lib/components/combobox/combobox-test-helpers';
import { RegionOfficeFilter, RegionOfficeFilterRef } from './RegionOfficeFilter';
import { Scope } from './scope-options';

const MANHATTAN = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!;
const BUFFALO = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Buffalo')!;
const SEATTLE = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_18_Office_Seattle')!;
const OFFICES = [SEATTLE, MANHATTAN, BUFFALO];

const ALL_REGIONS: Scope = { regionId: ALL_SCOPE, officeCode: ALL_SCOPE };
const REGION_2: Scope = { regionId: '2', officeCode: ALL_SCOPE };
const MANHATTAN_SCOPE: Scope = { regionId: '2', officeCode: MANHATTAN.officeCode };
const NO_REGION_SCOPE: Scope = { regionId: NO_REGION, officeCode: NO_REGION };

const ID = 'region-office-filter';

function renderFilter(
  selections: Scope[] = [],
  offices = OFFICES,
  disabled?: boolean,
  ref?: React.Ref<RegionOfficeFilterRef>,
) {
  const onChange = vi.fn();
  const view = render(
    <RegionOfficeFilter
      ref={ref}
      id={ID}
      offices={offices}
      selections={selections}
      onChange={onChange}
      disabled={disabled}
    />,
  );
  const rerender = (next: Scope[], nextOffices = OFFICES) =>
    view.rerender(
      <RegionOfficeFilter id={ID} offices={nextOffices} selections={next} onChange={onChange} />,
    );
  return { onChange, rerender };
}

const input = () => document.querySelector<HTMLInputElement>(`#${ID}-combo-box-input`)!;
const clearLink = () => document.querySelector<HTMLButtonElement>(`#${ID}-clear`);
const optionLabels = () =>
  [...document.querySelectorAll(`#${ID}-item-list [role="option"]`)].map(
    (option) => option.textContent,
  );

describe('RegionOfficeFilter', () => {
  test('should label the combobox "Region and Offices"', () => {
    renderFilter();

    expect(
      screen.getByText('Region and Offices', { selector: '.permissions-filter__label' }),
    ).toBeInTheDocument();
    expect(input()).toHaveAccessibleName('Region and Offices');
    // The header text is the input's visible label (axe label-title-only fails on a hidden label
    // alone), not just text beside it.
    expect(
      document.querySelector(`label.permissions-filter__label[for="${ID}-combo-box-input"]`),
    ).toHaveTextContent('Region and Offices');
    // The header shows the label, so the combobox's own copy is hidden from screen readers too;
    // otherwise they read "Region and Offices" twice.
    expect(document.querySelector(`#${ID}-label`)).toHaveAttribute('aria-hidden', 'true');
  });

  test('should disable the combobox when disabled', () => {
    renderFilter([], OFFICES, true);

    expect(input()).toBeDisabled();
  });

  test('should move focus to the combobox through its ref', async () => {
    const ref = createRef<RegionOfficeFilterRef>();
    renderFilter([], OFFICES, false, ref);

    ref.current!.focus();

    // ComboBox focuses on the next animation frame.
    await waitFor(() => expect(input()).toHaveFocus());
  });

  test('should offer the Add Permission picker options, in the same order, with No Region after All Regions', async () => {
    renderFilter();

    await userEvent.click(input());

    expect(optionLabels()).toEqual([
      'All Regions',
      'No Region',
      'Region 2 - All Offices',
      'Region 2 - Buffalo',
      'Region 2 - Manhattan',
      'Region 18 - Seattle',
    ]);
  });

  test('should report the selected scopes when an option is selected', async () => {
    const { onChange } = renderFilter([ALL_REGIONS]);

    await pickComboOptions(ID, 'region-2');

    expect(onChange).toHaveBeenLastCalledWith([ALL_REGIONS, REGION_2]);
  });

  test('should report No Region when it is selected', async () => {
    const { onChange } = renderFilter([MANHATTAN_SCOPE]);

    await pickComboOptions(ID, NO_REGION);

    expect(onChange).toHaveBeenLastCalledWith([MANHATTAN_SCOPE, NO_REGION_SCOPE]);
  });

  test('should report the remaining scopes when an option is deselected', async () => {
    const { onChange } = renderFilter([REGION_2, MANHATTAN_SCOPE]);

    await pickComboOptions(ID, 'region-2');

    expect(onChange).toHaveBeenLastCalledWith([MANHATTAN_SCOPE]);
  });

  test('should show the selections it is given, and follow them when they change', async () => {
    const { rerender } = renderFilter([MANHATTAN_SCOPE]);
    expect(input()).toHaveValue('Region 2 - Manhattan');

    rerender([MANHATTAN_SCOPE, REGION_2]);
    await waitFor(() => expect(input()).toHaveValue('2 items'));

    rerender([]);
    await waitFor(() => expect(input()).toHaveValue(''));
  });

  // A screen can render the filter before its offices load, with selections already chosen.
  test('should show selections given before the offices load once they arrive', async () => {
    const { rerender } = renderFilter([MANHATTAN_SCOPE], []);
    expect(input()).toHaveValue('');

    rerender([MANHATTAN_SCOPE], OFFICES);

    await waitFor(() => expect(input()).toHaveValue('Region 2 - Manhattan'));
  });

  test('should not report a change when only the given selections change', () => {
    const { onChange, rerender } = renderFilter([MANHATTAN_SCOPE]);

    rerender([]);

    expect(onChange).not.toHaveBeenCalled();
  });

  test('should show Clear only while something is selected', () => {
    const { rerender } = renderFilter();
    expect(clearLink()).not.toBeInTheDocument();

    rerender([REGION_2]);
    expect(clearLink()).toHaveAccessibleName('Clear Region and Offices filter');
  });

  // The filter shows only selections it has an option for; Clear would otherwise sit above an
  // empty combobox.
  test('should not show Clear when none of the given selections is an option', () => {
    renderFilter([{ regionId: '99', officeCode: 'USTP_CAMS_Region_99_Office_Gone' }]);

    expect(input()).toHaveValue('');
    expect(clearLink()).not.toBeInTheDocument();
  });

  test('should clear every selection and keep focus in the filter when Clear is clicked', async () => {
    const { onChange } = renderFilter([REGION_2, MANHATTAN_SCOPE]);

    await userEvent.click(clearLink()!);

    expect(onChange).toHaveBeenCalledWith([]);
    await waitFor(() => expect(input()).toHaveFocus());
  });

  test("should not show the combobox's own clear-all button", () => {
    renderFilter([REGION_2]);

    // The filter's Clear is the only clear control; ComboBox's would be a second ("Clear all ...").
    expect(screen.getAllByRole('button', { name: /clear/i })).toEqual([clearLink()]);
  });
});

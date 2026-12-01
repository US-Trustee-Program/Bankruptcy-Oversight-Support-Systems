import React, { createRef } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import DistrictDivisionComboBox, { DistrictDivisionComboBoxRef } from './DistrictDivisionComboBox';
import Api2 from '@/lib/models/api2';
import { CourtDivisionDetails } from '@common/cams/courts';
import LocalStorage from '@/lib/utils/local-storage';
import MockData from '@common/cams/test-utilities/mock-data';
import { ComboOption } from '@/lib/components/combobox/ComboBox';
import { ALL_DISTRICTS_VALUE } from '@/lib/utils/court-utils';

const mockCourts: CourtDivisionDetails[] = [
  {
    officeName: 'Manhattan',
    officeCode: '081',
    courtId: 'NYSB',
    courtName: 'Southern District of New York',
    courtDivisionCode: '081',
    courtDivisionName: 'Manhattan',
    groupDesignator: 'NY',
    regionId: '02',
    regionName: 'New York Region',
  },
  {
    officeName: 'White Plains',
    officeCode: '087',
    courtId: 'NYSB',
    courtName: 'Southern District of New York',
    courtDivisionCode: '087',
    courtDivisionName: 'White Plains',
    groupDesignator: 'NY',
    regionId: '02',
    regionName: 'New York Region',
  },
  {
    officeName: 'Rutland',
    officeCode: '088',
    courtId: 'VTB',
    courtName: 'District of Vermont',
    courtDivisionCode: '088',
    courtDivisionName: 'Rutland',
    groupDesignator: 'VT',
    regionId: '01',
    regionName: 'Boston Region',
  },
];

function renderComboBox(
  onDivisionCodesChange = vi.fn(),
  initialDivisionCodes?: string[],
  onSelectionsChange = vi.fn(),
  divisionCodeAllowList?: string[],
) {
  return render(
    <DistrictDivisionComboBox
      id="test-district-division"
      onDivisionCodesChange={onDivisionCodesChange}
      initialDivisionCodes={initialDivisionCodes}
      onSelectionsChange={onSelectionsChange}
      divisionCodeAllowList={divisionCodeAllowList}
    />,
  );
}

function renderComboBoxWithProps(
  props: Partial<React.ComponentProps<typeof DistrictDivisionComboBox>> = {},
  ref?: React.Ref<DistrictDivisionComboBoxRef>,
) {
  return render(
    <DistrictDivisionComboBox
      id="test-district-division"
      onDivisionCodesChange={vi.fn()}
      onSelectionsChange={vi.fn()}
      ref={ref}
      {...props}
    />,
  );
}

describe('DistrictDivisionComboBox', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.spyOn(Api2, 'getCourts').mockResolvedValue({ data: mockCourts, meta: { self: '' } });
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(null);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });

  describe('initialization', () => {
    test('renders District (Division) combobox when courts are loaded', async () => {
      renderComboBox();
      await waitFor(() => {
        expect(
          screen.getByRole('combobox', { name: /district \(division\)/i }),
        ).toBeInTheDocument();
      });
    });

    test('does not render combobox and shows error message when courts fetch fails', async () => {
      vi.spyOn(Api2, 'getCourts').mockRejectedValue(new Error('network error'));
      renderComboBox();
      await waitFor(() => {
        expect(
          screen.queryByRole('combobox', { name: /district \(division\)/i }),
        ).not.toBeInTheDocument();
        expect(
          screen.getByText(
            'Unable to load district filter options. Please try refreshing the page.',
          ),
        ).toBeInTheDocument();
      });
    });
  });

  describe('callback props', () => {
    test('calls onCourtsLoaded with the fetched courts', async () => {
      const onCourtsLoaded = vi.fn();
      renderComboBoxWithProps({ onCourtsLoaded });
      await screen.findByRole('combobox', { name: /district \(division\)/i });
      expect(onCourtsLoaded).toHaveBeenCalledWith(mockCourts);
    });

    test('calls onDefaultsApplied after defaults are computed', async () => {
      const onDefaultsApplied = vi.fn();
      renderComboBoxWithProps({ onDefaultsApplied });
      await screen.findByRole('combobox', { name: /district \(division\)/i });
      await waitFor(() => expect(onDefaultsApplied).toHaveBeenCalled());
    });

    test('calls onDefaultsApplied even when disableDefaultDivisionCodes is true', async () => {
      const onDefaultsApplied = vi.fn();
      renderComboBoxWithProps({ onDefaultsApplied, disableDefaultDivisionCodes: true });
      await screen.findByRole('combobox', { name: /district \(division\)/i });
      expect(onDefaultsApplied).toHaveBeenCalled();
    });
  });

  describe('imperative ref API', () => {
    test('setSelections updates the combobox to reflect the given selections', async () => {
      const ref = createRef<DistrictDivisionComboBoxRef>();
      renderComboBoxWithProps({}, ref);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });

      ref.current?.setSelections([
        { value: 'NYSB|081', label: 'Southern District of New York (Manhattan)' },
      ]);

      await waitFor(() => {
        expect(combo).toHaveValue('Southern District of New York (Manhattan)');
      });
    });

    test('disable toggles the combobox disabled state', async () => {
      const ref = createRef<DistrictDivisionComboBoxRef>();
      renderComboBoxWithProps({}, ref);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      expect(combo).not.toBeDisabled();

      ref.current?.disable(true);
      await waitFor(() => expect(combo).toBeDisabled());

      ref.current?.disable(false);
      await waitFor(() => expect(combo).not.toBeDisabled());
    });
  });

  describe('default selections', () => {
    test('applies user default divisions from session when no initialDivisionCodes', async () => {
      const session = {
        ...MockData.getCamsSession(),
        user: {
          ...MockData.getCamsSession().user,
          offices: [
            {
              officeCode: '081',
              officeName: 'Manhattan',
              idpGroupName: 'Manhattan',
              regionId: '02',
              regionName: 'New York Region',
              groups: [
                {
                  groupDesignator: 'NY',
                  divisions: [
                    {
                      divisionCode: '081',
                      court: { courtId: 'NYSB', courtName: 'Southern District of New York' },
                      courtOffice: { courtOfficeCode: '081', courtOfficeName: 'Manhattan' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      };
      vi.spyOn(LocalStorage, 'getSession').mockReturnValue(session);
      const onDivisionCodesChange = vi.fn();
      renderComboBox(onDivisionCodesChange);
      await waitFor(() => {
        expect(onDivisionCodesChange).toHaveBeenCalledWith(expect.arrayContaining(['081']));
      });
    });

    test('does not apply user defaults when initialDivisionCodes already provided', async () => {
      const session = {
        ...MockData.getCamsSession(),
        user: {
          ...MockData.getCamsSession().user,
          offices: [
            {
              officeCode: '081',
              officeName: 'Manhattan',
              idpGroupName: 'Manhattan',
              regionId: '02',
              regionName: 'New York Region',
              groups: [
                {
                  groupDesignator: 'NY',
                  divisions: [
                    {
                      divisionCode: '081',
                      court: { courtId: 'NYSB', courtName: 'Southern District of New York' },
                      courtOffice: { courtOfficeCode: '081', courtOfficeName: 'Manhattan' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      };
      vi.spyOn(LocalStorage, 'getSession').mockReturnValue(session);
      const onDivisionCodesChange = vi.fn();
      renderComboBox(onDivisionCodesChange, ['088']);
      await waitFor(() =>
        expect(onDivisionCodesChange).not.toHaveBeenCalledWith(expect.arrayContaining(['081'])),
      );
    });

    test('restores selected divisions from initialDivisionCodes and calls onSelectionsChange', async () => {
      const onSelectionsChange = vi.fn();
      renderComboBox(vi.fn(), ['081'], onSelectionsChange);
      await waitFor(() => {
        expect(
          screen.getByRole('combobox', { name: /district \(division\)/i }),
        ).toBeInTheDocument();
      });
      // initialDivisionCodes restores state internally — combobox should reflect it
      const combo = screen.getByRole('combobox', { name: /district \(division\)/i });
      expect(combo).toHaveValue('Southern District of New York (Manhattan)');
      expect(onSelectionsChange).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ value: 'NYSB|081' })]),
      );
    });

    test('collapses preselected divisions to the district All option when they cover every division in the district', async () => {
      const onSelectionsChange = vi.fn();
      renderComboBox(vi.fn(), ['081', '087'], onSelectionsChange);
      await waitFor(() => expect(onSelectionsChange).toHaveBeenCalled());
      const selections = onSelectionsChange.mock.calls[0][0] as ComboOption[];
      expect(selections.map((s) => s.value)).toEqual(['NYSB|ALL']);
    });

    test('collapses preselected divisions to All Districts when they cover every district', async () => {
      const onDivisionCodesChange = vi.fn();
      const onSelectionsChange = vi.fn();
      renderComboBox(onDivisionCodesChange, ['081', '087', '088'], onSelectionsChange);
      await waitFor(() => expect(onSelectionsChange).toHaveBeenCalled());
      const selections = onSelectionsChange.mock.calls[0][0] as ComboOption[];
      expect(selections.map((s) => s.value)).toEqual([ALL_DISTRICTS_VALUE]);
      expect([...onDivisionCodesChange.mock.calls[0][0]].sort()).toEqual(['081', '087', '088']);
    });

    test('keeps preselected divisions in options order when a district collapses to All', async () => {
      const westernNewYork: CourtDivisionDetails = {
        ...mockCourts[0],
        officeName: 'Buffalo',
        officeCode: '091',
        courtId: 'NYWB',
        courtName: 'Western District of New York',
        courtDivisionCode: '091',
        courtDivisionName: 'Buffalo',
      };
      vi.spyOn(Api2, 'getCourts').mockResolvedValue({
        data: [...mockCourts, westernNewYork],
        meta: { self: '' },
      });
      const onSelectionsChange = vi.fn();
      renderComboBox(vi.fn(), ['081', '087', '091'], onSelectionsChange);
      await waitFor(() => expect(onSelectionsChange).toHaveBeenCalled());
      const selections = onSelectionsChange.mock.calls[0][0] as ComboOption[];
      expect(selections.map((s) => s.value)).toEqual(['NYSB|ALL', 'NYWB|091']);
    });

    test('reports every preselected division code when preselected divisions collapse to All', async () => {
      const onDivisionCodesChange = vi.fn();
      renderComboBox(onDivisionCodesChange, ['081', '087']);
      await waitFor(() => expect(onDivisionCodesChange).toHaveBeenCalled());
      expect([...onDivisionCodesChange.mock.calls[0][0]].sort()).toEqual(['081', '087']);
    });

    test('does not announce a district upgrade when preselected divisions collapse to All', async () => {
      const onSelectionsChange = vi.fn();
      renderComboBox(vi.fn(), ['081', '087'], onSelectionsChange);
      await waitFor(() => expect(onSelectionsChange).toHaveBeenCalled());
      const liveRegion = document.querySelector('[aria-live="polite"][aria-atomic="true"]');
      expect(liveRegion).toHaveTextContent('');
    });

    test('does not call onDivisionCodesChange on mount when session has no offices', async () => {
      const onDivisionCodesChange = vi.fn();
      renderComboBox(onDivisionCodesChange);
      await screen.findByRole('combobox', { name: /district \(division\)/i });
      expect(onDivisionCodesChange).not.toHaveBeenCalled();
    });
  });

  describe('disableDefaultDivisionCodes', () => {
    function sessionWithManhattanOffice() {
      const base = MockData.getCamsSession();
      return {
        ...base,
        user: {
          ...base.user,
          offices: [
            {
              officeCode: '081',
              officeName: 'Manhattan',
              idpGroupName: 'Manhattan',
              regionId: '02',
              regionName: 'New York Region',
              groups: [
                {
                  groupDesignator: 'NY',
                  divisions: [
                    {
                      divisionCode: '081',
                      court: { courtId: 'NYSB', courtName: 'Southern District of New York' },
                      courtOffice: { courtOfficeCode: '081', courtOfficeName: 'Manhattan' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      };
    }

    test('does not apply default division codes when disableDefaultDivisionCodes is true', async () => {
      vi.spyOn(LocalStorage, 'getSession').mockReturnValue(sessionWithManhattanOffice());
      const onDivisionCodesChange = vi.fn();
      const onSelectionsChange = vi.fn();
      renderComboBoxWithProps({
        onDivisionCodesChange,
        onSelectionsChange,
        disableDefaultDivisionCodes: true,
      });
      await screen.findByRole('combobox', { name: /district \(division\)/i });
      expect(onDivisionCodesChange).not.toHaveBeenCalled();
      expect(onSelectionsChange).not.toHaveBeenCalled();
    });

    test('applies default division codes when disableDefaultDivisionCodes is false', async () => {
      vi.spyOn(LocalStorage, 'getSession').mockReturnValue(sessionWithManhattanOffice());
      const onDivisionCodesChange = vi.fn();
      const onSelectionsChange = vi.fn();
      renderComboBoxWithProps({
        onDivisionCodesChange,
        onSelectionsChange,
        disableDefaultDivisionCodes: false,
      });
      await waitFor(() => {
        expect(onDivisionCodesChange).toHaveBeenCalledWith(expect.arrayContaining(['081']));
        expect(onSelectionsChange).toHaveBeenCalledWith(
          expect.arrayContaining([expect.objectContaining({ value: 'NYSB|081' })]),
        );
      });
    });
  });

  describe('default options separator', () => {
    test('places user default divisions at the top of the options list with a divider', async () => {
      const session = {
        ...MockData.getCamsSession(),
        user: {
          ...MockData.getCamsSession().user,
          offices: [
            {
              officeCode: '088',
              officeName: 'Rutland',
              idpGroupName: 'Rutland',
              regionId: '01',
              regionName: 'Boston Region',
              groups: [
                {
                  groupDesignator: 'VT',
                  divisions: [
                    {
                      divisionCode: '088',
                      court: { courtId: 'VTB', courtName: 'District of Vermont' },
                      courtOffice: { courtOfficeCode: '088', courtOfficeName: 'Rutland' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      };
      vi.spyOn(LocalStorage, 'getSession').mockReturnValue(session);
      const user = userEvent.setup();
      renderComboBox();
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      const options = await screen.findAllByRole('option');
      // Vermont (Rutland) is the user's default — it should appear first
      expect(options[0]).toHaveTextContent(/rutland/i);
    });

    test('places a collapsed district All default at the top of the options list', async () => {
      const user = userEvent.setup();
      renderComboBox(vi.fn(), ['081', '087']);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      const options = await screen.findAllByRole('option');
      expect(options[0]).toHaveTextContent('Southern District of New York (All)');
    });
  });

  describe('All Districts', () => {
    test('lists All Districts as the first option', async () => {
      const user = userEvent.setup();
      renderComboBox();
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      const options = await screen.findAllByRole('option');
      expect(options[0]).toHaveTextContent('All Districts');
    });

    test('selecting All Districts reports every division code', async () => {
      const onDivisionCodesChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(onDivisionCodesChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /all districts/i }));
      await waitFor(() => {
        expect([...onDivisionCodesChange.mock.calls.at(-1)![0]].sort()).toEqual([
          '081',
          '087',
          '088',
        ]);
      });
    });

    test('announces All Districts when a selection comes to cover every district', async () => {
      const user = userEvent.setup();
      renderComboBox();
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(
        await screen.findByRole('option', { name: /southern district of new york \(all\)/i }),
      );
      await user.click(await screen.findByRole('option', { name: /rutland/i }));
      await waitFor(() => {
        const liveRegion = document.querySelector('[aria-live="polite"][aria-atomic="true"]');
        expect(liveRegion).toHaveTextContent('All Districts');
      });
    });
  });

  describe('selection behavior', () => {
    test('calls onDivisionCodesChange with specific code when a division is selected', async () => {
      const onDivisionCodesChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(onDivisionCodesChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      expect(onDivisionCodesChange).toHaveBeenCalledWith(expect.arrayContaining(['081']));
    });

    test('calls onSelectionsChange with ComboOption when a division is selected', async () => {
      const onSelectionsChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, onSelectionsChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      expect(onSelectionsChange).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ value: 'NYSB|081' })]),
      );
    });

    test('calls onDivisionCodesChange with all division codes when All is selected for a court', async () => {
      const onDivisionCodesChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(onDivisionCodesChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(
        await screen.findByRole('option', { name: /southern district of new york \(all\)/i }),
      );
      expect(onDivisionCodesChange).toHaveBeenCalledWith(expect.arrayContaining(['081', '087']));
    });

    test('calls onDivisionCodesChange with undefined when all divisions are cleared', async () => {
      const onDivisionCodesChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(onDivisionCodesChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      onDivisionCodesChange.mockClear();
      const clearAll = screen.getByRole('button', { name: /Clear all District \(Division\)/i });
      await user.click(clearAll);
      expect(onDivisionCodesChange).toHaveBeenCalledWith(undefined);
    });

    test('selecting All removes specific divisions for that court (resolveCombinedSelections)', async () => {
      const onSelectionsChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, onSelectionsChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      onSelectionsChange.mockClear();
      await user.click(
        await screen.findByRole('option', { name: /southern district of new york \(all\)/i }),
      );
      const lastCall = onSelectionsChange.mock.calls.at(-1)![0] as ComboOption[];
      expect(lastCall.find((s) => s.value === 'NYSB|081')).toBeUndefined();
      expect(lastCall.find((s) => s.value === 'NYSB|ALL')).toBeDefined();
    });

    test('selecting a specific division removes All for that court', async () => {
      const onSelectionsChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, onSelectionsChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(
        await screen.findByRole('option', { name: /southern district of new york \(all\)/i }),
      );
      onSelectionsChange.mockClear();
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      const lastCall = onSelectionsChange.mock.calls.at(-1)![0] as ComboOption[];
      expect(lastCall.find((s) => s.value === 'NYSB|ALL')).toBeUndefined();
      expect(lastCall.find((s) => s.value === 'NYSB|081')).toBeDefined();
    });

    test('mutual exclusion applies per-court only — selecting All for one court does not affect another court', async () => {
      // A third, unselected district keeps the two selections from covering every district.
      vi.spyOn(Api2, 'getCourts').mockResolvedValue({
        data: [
          ...mockCourts,
          {
            ...mockCourts[2],
            courtId: 'NYWB',
            courtName: 'Western District of New York',
            courtDivisionCode: '091',
            courtDivisionName: 'Buffalo',
          },
        ],
        meta: { self: '' },
      });
      const onSelectionsChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, onSelectionsChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /rutland/i }));
      await user.click(
        await screen.findByRole('option', { name: /southern district of new york \(all\)/i }),
      );
      const lastCall = onSelectionsChange.mock.calls.at(-1)![0] as ComboOption[];
      // Vermont is a single-division district, so it has no All option and stays as its division
      expect(lastCall.find((s) => s.value === 'VTB|088')).toBeDefined();
      expect(lastCall.find((s) => s.value === 'NYSB|ALL')).toBeDefined();
    });

    test('auto-upgrades to All when all divisions in a court are individually selected', async () => {
      const onSelectionsChange = vi.fn();
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, onSelectionsChange);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      await user.click(await screen.findByRole('option', { name: /white plains/i }));
      await waitFor(() => {
        const lastCall = onSelectionsChange.mock.calls.at(-1)![0] as ComboOption[];
        expect(lastCall.find((s) => s.value === 'NYSB|081')).toBeUndefined();
        expect(lastCall.find((s) => s.value === 'NYSB|087')).toBeUndefined();
        expect(lastCall.find((s) => s.value === 'NYSB|ALL')).toBeDefined();
      });
    });
  });

  describe('divisionCodeAllowList (opt-in restriction)', () => {
    test('restricts rendered options to only allow-listed divisions', async () => {
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, vi.fn(), ['081']);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      expect(await screen.findByRole('option', { name: /manhattan/i })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: /white plains/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('option', { name: /rutland/i })).not.toBeInTheDocument();
    });

    test('excludes the district "All" option when the allow list does not cover every division in that district', async () => {
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, vi.fn(), ['081']);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await screen.findByRole('option', { name: /manhattan/i });
      expect(
        screen.queryByRole('option', { name: /southern district of new york \(all\)/i }),
      ).not.toBeInTheDocument();
    });

    test('includes the district "All" option when the allow list covers every division in that district', async () => {
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, vi.fn(), ['081', '087']);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      expect(
        await screen.findByRole('option', { name: /southern district of new york \(all\)/i }),
      ).toBeInTheDocument();
    });

    test('excludes All Districts when the allow list does not cover every division', async () => {
      const user = userEvent.setup();
      renderComboBox(vi.fn(), undefined, vi.fn(), ['081', '087']);
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await screen.findByRole('option', { name: /manhattan/i });
      expect(screen.queryByRole('option', { name: /all districts/i })).not.toBeInTheDocument();
    });

    test('includes All Districts when the allow list covers every division', async () => {
      const user = userEvent.setup();
      renderComboBoxWithProps({
        divisionCodeAllowList: ['081', '087', '088'],
        disableDefaultDivisionCodes: true,
      });
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      expect(await screen.findByRole('option', { name: /all districts/i })).toBeInTheDocument();
    });

    test('defaults selection to every allow-listed division when initialDivisionCodes is empty', async () => {
      const onDivisionCodesChange = vi.fn();
      renderComboBox(onDivisionCodesChange, undefined, vi.fn(), ['081', '088']);
      await waitFor(() => {
        expect(onDivisionCodesChange).toHaveBeenCalledWith(expect.arrayContaining(['081', '088']));
      });
    });

    test('renders nothing (no error) when divisionCodeAllowList is an empty array', async () => {
      renderComboBox(vi.fn(), undefined, vi.fn(), []);
      await waitFor(() => {
        expect(
          screen.queryByRole('combobox', { name: /district \(division\)/i }),
        ).not.toBeInTheDocument();
        expect(
          screen.queryByText(
            'Unable to load district filter options. Please try refreshing the page.',
          ),
        ).not.toBeInTheDocument();
      });
    });

    test('does not fall through to user-office defaults when divisionCodeAllowList is provided', async () => {
      const session = {
        ...MockData.getCamsSession(),
        user: {
          ...MockData.getCamsSession().user,
          offices: [
            {
              officeCode: '088',
              officeName: 'Rutland',
              idpGroupName: 'Rutland',
              regionId: '01',
              regionName: 'Boston Region',
              groups: [
                {
                  groupDesignator: 'VT',
                  divisions: [
                    {
                      divisionCode: '088',
                      court: { courtId: 'VTB', courtName: 'District of Vermont' },
                      courtOffice: { courtOfficeCode: '088', courtOfficeName: 'Rutland' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      };
      vi.spyOn(LocalStorage, 'getSession').mockReturnValue(session);
      const onDivisionCodesChange = vi.fn();
      renderComboBox(onDivisionCodesChange, undefined, vi.fn(), ['081']);
      await waitFor(() => {
        expect(onDivisionCodesChange).toHaveBeenCalledWith(expect.arrayContaining(['081']));
      });
      expect(onDivisionCodesChange).not.toHaveBeenCalledWith(expect.arrayContaining(['088']));
    });
  });

  describe('screen reader accessibility', () => {
    test('aria-live region is initially empty', async () => {
      renderComboBox();
      await screen.findByRole('combobox', { name: /district \(division\)/i });
      const liveRegion = document.querySelector('[aria-live="polite"][aria-atomic="true"]');
      expect(liveRegion).toHaveTextContent('');
    });

    test('announces the specific district label when auto-upgrade to All occurs', async () => {
      const user = userEvent.setup();
      renderComboBox();
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      await user.click(await screen.findByRole('option', { name: /white plains/i }));
      await waitFor(() => {
        const liveRegion = document.querySelector('[aria-live="polite"][aria-atomic="true"]');
        expect(liveRegion).toHaveTextContent('Southern District of New York (All)');
      });
    });

    test('aria-live region is empty when a division is selected but no upgrade occurs', async () => {
      const user = userEvent.setup();
      renderComboBox();
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      const liveRegion = document.querySelector('[aria-live="polite"][aria-atomic="true"]');
      expect(liveRegion).toHaveTextContent('');
    });

    test('aria-live region resets to empty before re-announcing so NVDA sees a change when the same district upgrades twice', async () => {
      const announcements: string[] = [];
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        const liveRegion = document.querySelector('[aria-live="polite"][aria-atomic="true"]');
        if (liveRegion) announcements.push(liveRegion.textContent ?? '');
        cb(0);
        if (liveRegion) announcements.push(liveRegion.textContent ?? '');
        return 0;
      });
      const user = userEvent.setup();
      renderComboBox();
      const combo = await screen.findByRole('combobox', { name: /district \(division\)/i });

      // First upgrade: select both NYSB divisions
      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      await user.click(await screen.findByRole('option', { name: /white plains/i }));
      await waitFor(() =>
        expect(
          document.querySelector('[aria-live="polite"][aria-atomic="true"]'),
        ).toHaveTextContent('Southern District of New York (All)'),
      );

      // Clear all to reset, then upgrade again
      const clearAll = screen.getByRole('button', { name: /Clear all District \(Division\)/i });
      await user.click(clearAll);

      await user.click(combo);
      await user.click(await screen.findByRole('option', { name: /manhattan/i }));
      await user.click(await screen.findByRole('option', { name: /white plains/i }));

      // The empty-then-set pattern must have occurred
      expect(announcements).toContain('');
      await waitFor(() =>
        expect(
          document.querySelector('[aria-live="polite"][aria-atomic="true"]'),
        ).toHaveTextContent('Southern District of New York (All)'),
      );
    });

    test('ComboBox label is visible and provides the accessible name', async () => {
      renderComboBox();
      // Confirms the accessible name comes from a real, visible label element
      await screen.findByRole('combobox', { name: /district \(division\)/i });
      const label = document.querySelector('#test-district-division-label');
      expect(label).toBeInTheDocument();
      expect(label).not.toHaveAttribute('aria-hidden', 'true');
    });
  });
});

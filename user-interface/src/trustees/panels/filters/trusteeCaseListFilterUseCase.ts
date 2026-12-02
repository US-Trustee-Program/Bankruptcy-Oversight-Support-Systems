import { ComboOption } from '@/lib/components/combobox/ComboBox';
import {
  formatCaseStatus,
  TrusteeCaseListFilterStore,
  TrusteeCaseListFilterUseCase,
  TrusteeCaseListFilterValue,
  TrusteeCaseStatus,
} from './trusteeCaseListFilter.types';
import { encodeDivisionCodes } from '@/lib/utils/court-utils';

export const CASE_CHAPTER_OPTIONS: ComboOption[] = [
  { value: '7', label: 'Chapter 7', selectedLabel: 'Chapter 7' },
  { value: '11', label: 'Chapter 11', selectedLabel: 'Chapter 11' },
  { value: '12', label: 'Chapter 12', selectedLabel: 'Chapter 12' },
  { value: '13', label: 'Chapter 13', selectedLabel: 'Chapter 13' },
  { value: '15', label: 'Chapter 15', selectedLabel: 'Chapter 15' },
];

const buildFilterFromStore = (
  store: TrusteeCaseListFilterStore,
  overrides?: Partial<TrusteeCaseListFilterValue>,
): TrusteeCaseListFilterValue => ({
  caseStatus: store.selectedStatus,
  chapters: store.selectedChapters.map((c) => c.value),
  filedDateFrom: store.filedDateFrom || undefined,
  filedDateTo: store.filedDateTo || undefined,
  ...(store.resolvedDivisionCodes ? { divisionCodes: store.resolvedDivisionCodes } : {}),
  ...overrides,
});

const trusteeCaseListFilterUseCase = (
  store: TrusteeCaseListFilterStore,
  onFilterChange: (filter: TrusteeCaseListFilterValue) => void,
): TrusteeCaseListFilterUseCase => {
  const chaptersToComboOptions = (): ComboOption[] => CASE_CHAPTER_OPTIONS;

  const announce = (message: string) => {
    store.setFilterAnnouncement('');
    requestAnimationFrame(() => store.setFilterAnnouncement(message));
  };

  const handleStatusChange = (status: TrusteeCaseStatus) => {
    store.setSelectedStatus(status);
    onFilterChange(buildFilterFromStore(store, { caseStatus: status }));
    const label = formatCaseStatus(status);
    announce(`Case status filter set to ${label}`);
  };

  const handleChapterChange = (chapters: ComboOption[]) => {
    store.setSelectedChapters(chapters);
    onFilterChange(buildFilterFromStore(store, { chapters: chapters.map((c) => c.value) }));
    if (chapters.length === 0) {
      announce('Chapter filter cleared');
    } else {
      announce(`Chapter filter: ${chapters.map((c) => c.label).join(', ')}`);
    }
  };

  const handleFiledDateChange = (from: string, to: string) => {
    // Defense-in-depth: DateRangePicker already gates its onStartDateChange/onEndDateChange
    // callbacks so this only fires with a valid range, but a future caller invoking this
    // directly (bypassing DateRangePicker) should not be able to push an inverted range
    // through to onFilterChange and the backend's unguarded date-range query.
    if (from && to && to < from) return;

    store.setFiledDateFrom(from);
    store.setFiledDateTo(to);
    onFilterChange(
      buildFilterFromStore(store, {
        filedDateFrom: from || undefined,
        filedDateTo: to || undefined,
      }),
    );
    if (from || to) {
      announce(`Filed date filter applied`);
    } else {
      announce('Filed date filter cleared');
    }
  };

  const handleDivisionChange = (divisions: ComboOption[]) => {
    const codes = encodeDivisionCodes(divisions, store.courts);
    store.setSelectedDivisions(divisions);
    store.setResolvedDivisionCodes(codes);
    onFilterChange(buildFilterFromStore({ ...store, resolvedDivisionCodes: codes }));
    if (divisions.length === 0) {
      announce('District filter cleared');
    } else {
      // Count encoded codes, not pills: an (All) pill or All Districts covers many divisions.
      announce(`District filter: ${codes?.length ?? 0} division(s) selected`);
    }
  };

  return {
    chaptersToComboOptions,
    handleStatusChange,
    handleChapterChange,
    handleFiledDateChange,
    handleDivisionChange,
  };
};

export default trusteeCaseListFilterUseCase;

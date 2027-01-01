import MockData from '@common/cams/test-utilities/mock-data';
import { CasesPagination, SyncedCase } from '@common/cams/cases';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import SearchScreen, { validateFormData } from '@/search/SearchScreen';
import { CasesSearchPredicate, DEFAULT_SEARCH_LIMIT } from '@common/api/search';
import TestingUtilities, { CamsUserEvent } from '@/lib/testing/testing-utilities';
import { MockInstance } from 'vitest';
import { ResponseBody } from '@common/api/response';
import Api2 from '@/lib/models/api2';
import LocalStorage from '@/lib/utils/local-storage';
import { REGION_02_GROUP_NY } from '@common/cams/test-utilities/mock-user';
import { getCourtDivisionCodes } from '@common/cams/users';
import * as UseLandingPageAnalyticsModule from '@/lib/hooks/UseLandingPageAnalytics';
import * as AppInsightsModule from '@/lib/hooks/UseApplicationInsights';
import { CamsHttpError } from '@/lib/models/api';

const getResultsTable = () => document.querySelector('.search-results .cams-table');
const getResultRows = () =>
  document.querySelectorAll('.search-results .cams-table__body .cams-table__row');
const getSearchButton = () => screen.getByTestId('button-search-submit');
const getCaseNumberInput = (): HTMLInputElement =>
  screen.getByTestId('basic-search-field') as HTMLInputElement;

describe('search screen', () => {
  const userOffices = [REGION_02_GROUP_NY];
  const user = MockData.getCamsUser({ offices: userOffices });
  const userDivisions = getCourtDivisionCodes(user);
  const session = MockData.getCamsSession({ user });
  const caseList = MockData.buildArray(MockData.getSyncedCase, 2);
  const searchResponseBody: ResponseBody<SyncedCase[]> = {
    meta: { self: 'self-url' },
    pagination: {
      count: caseList.length,
      currentPage: 1,
      limit: DEFAULT_SEARCH_LIMIT,
    },
    data: caseList,
  };
  const emptySearchResponseBody: ResponseBody<SyncedCase[]> = {
    meta: { self: 'self-url' },
    pagination: {
      count: 0,
      currentPage: 0,
      limit: DEFAULT_SEARCH_LIMIT,
    },
    data: [],
  };
  const includeAssignments = { includeAssignments: true };
  let searchCasesSpy: MockInstance;
  let userEvent: CamsUserEvent;

  beforeEach(async () => {
    vi.stubEnv('CAMS_USE_FAKE_API', 'true');
    searchCasesSpy = vi.spyOn(Api2, 'searchCases').mockResolvedValue(searchResponseBody);
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(session);
    userEvent = TestingUtilities.setupUserEvent();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function renderWithoutProps() {
    render(
      <BrowserRouter>
        <SearchScreen></SearchScreen>
      </BrowserRouter>,
    );
  }

  // The error alert can render before the search ends, but the no-results alerts wait for the end.
  async function waitForFailedSearchToEnd() {
    await waitFor(() => {
      expect(document.querySelector('#search-error-alert')).toBeInTheDocument();
      expect(document.querySelector('.loading-spinner')).not.toBeInTheDocument();
    });
  }

  test('should render a list of cases by chapter number', async () => {
    const pagination = { limit: 25, offset: 0 };

    renderWithoutProps();

    const searchButton = getSearchButton();

    await waitFor(() => {
      expect(getResultsTable()).not.toBeInTheDocument();
    });
    const expandButton = screen.getByTestId('button-case-chapter-search-expand');

    await TestingUtilities.toggleComboBoxItemSelection('case-chapter-search', 2);
    await userEvent.click(expandButton!);
    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(document.querySelector('#default-state-alert')).not.toBeInTheDocument();
    });

    await waitFor(() => {
      expect(getResultsTable()).toBeInTheDocument();
    });

    const rows = getResultRows();

    expect(rows).toHaveLength(caseList.length);
    expect(searchCasesSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ ...pagination, chapters: ['11'] }),
      includeAssignments,
    );

    await TestingUtilities.toggleComboBoxItemSelection('case-chapter-search', 3);
    await userEvent.click(expandButton!);

    expect(document.querySelectorAll('#case-chapter-search-item-list li.selected')).toHaveLength(2);
    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner')).not.toBeInTheDocument();
    });
    const table = getResultsTable();
    expect(table).toBeVisible();

    expect(searchCasesSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ ...pagination, chapters: ['11', '12'] }),
      includeAssignments,
    );
  });

  test('should leave chapters out of the search after they are cleared', async () => {
    renderWithoutProps();

    await TestingUtilities.toggleComboBoxItemSelection('case-chapter-search', 2);
    await userEvent.click(document.querySelector('#case-chapter-search .clear-all-button')!);
    await waitFor(() => {
      expect(
        document.querySelector('#case-chapter-search-item-list li.selected'),
      ).not.toBeInTheDocument();
    });

    await userEvent.click(getSearchButton());

    await waitFor(() => {
      expect(searchCasesSpy).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ chapters: expect.anything() }),
        includeAssignments,
      );
    });
  });

  test('should add a selected division to the search', async () => {
    const courts = MockData.getCourts();
    vi.spyOn(Api2, 'getCourts').mockResolvedValue({ meta: { self: '' }, data: courts });
    const division = courts.find((c) => !userDivisions.includes(c.courtDivisionCode))!;

    renderWithoutProps();

    const expandButton = await screen.findByTestId('button-court-selections-search-expand');
    await userEvent.click(expandButton);
    const option = await screen.findByRole('option', {
      name: `${division.courtName} (${division.courtDivisionName})`,
    });
    await userEvent.click(option);
    await waitFor(() => expect(option).toHaveAttribute('aria-selected', 'true'));
    await userEvent.click(expandButton);

    await userEvent.click(getSearchButton());

    await waitFor(() => {
      expect(searchCasesSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          divisionCodes: expect.arrayContaining([...userDivisions, division.courtDivisionCode]),
        }),
        includeAssignments,
      );
    });
  });

  test('should leave divisions out of the search after they are cleared', async () => {
    vi.spyOn(Api2, 'getCourts').mockResolvedValue({
      meta: { self: '' },
      data: MockData.getCourts(),
    });
    const caseNumber = '00-11111';
    const selectedDivisions = () =>
      document.querySelectorAll('#court-selections-search-item-list li.selected');

    renderWithoutProps();

    // The user's own divisions start selected.
    await waitFor(() => expect(selectedDivisions().length).toBeGreaterThan(0));

    // Clearing leaves no criteria, so enter a case number to make the search valid. Type it before
    // clearing: Clear moves focus back to the division combobox on the next animation frame.
    await userEvent.type(getCaseNumberInput(), caseNumber);
    await userEvent.click(document.querySelector('#court-selections-search .clear-all-button')!);
    await waitFor(() => expect(selectedDivisions()).toHaveLength(0));

    await userEvent.click(getSearchButton());

    await waitFor(() => {
      expect(searchCasesSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ caseNumber }),
        includeAssignments,
      );
    });
    expect(searchCasesSpy).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ divisionCodes: expect.anything() }),
      includeAssignments,
    );
  });

  test('should render a list of cases by case number', async () => {
    const caseNumber = '00-11111';
    const casesSearchPredicate: CasesSearchPredicate = {
      caseNumber,
      limit: 25,
      offset: 0,
      excludeMemberConsolidations: false,
      excludeClosedCases: true,
      divisionCodes: expect.arrayContaining([...userDivisions]) as string[],
    };

    renderWithoutProps();

    searchCasesSpy.mockClear();

    const caseNumberInput = getCaseNumberInput();
    expect(caseNumberInput).toBeInTheDocument();

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.type(caseNumberInput, caseNumber);
    const searchButton = getSearchButton();
    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(getResultsTable()).toBeVisible();
    });

    const rows = getResultRows();
    expect(rows).toHaveLength(caseList.length);

    expect(searchCasesSpy).toHaveBeenCalledWith(casesSearchPredicate, includeAssignments);
  });

  test('should disable Search when a full case number is replaced by an incomplete one', async () => {
    const incompleteCaseNumber = '12123';
    renderWithoutProps();

    searchCasesSpy.mockClear();

    const caseNumberInput = getCaseNumberInput();
    expect(caseNumberInput).toBeInTheDocument();

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.type(caseNumberInput, '00-00000');
    const searchButton = getSearchButton();
    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(getResultsTable()).toBeVisible();
    });

    const rows = getResultRows();
    expect(rows).toHaveLength(caseList.length);

    expect(searchButton).toBeEnabled();

    await userEvent.clear(caseNumberInput);
    await userEvent.type(caseNumberInput, incompleteCaseNumber);

    expect(searchButton).toBeDisabled();
  });

  test('should show the no results alert when no results are available', async () => {
    const emptySpy = vi.spyOn(Api2, 'searchCases').mockResolvedValue(emptySearchResponseBody);
    vi.spyOn(Api2, 'getCourts').mockResolvedValue({
      meta: { self: '' },
      data: MockData.getCourts(),
    });
    renderWithoutProps();

    let table = getResultsTable();
    expect(table).not.toBeInTheDocument();

    let searchButton = getSearchButton();
    await userEvent.click(searchButton);

    let noResultsAlert = document.querySelector('#no-results-alert');

    await waitFor(() => {
      table = getResultsTable();
      expect(table).not.toBeInTheDocument();

      noResultsAlert = document.querySelector('#no-results-alert');
      expect(noResultsAlert).toBeVisible();
      expect(noResultsAlert).toHaveTextContent('No Open cases found');
      expect(noResultsAlert).toHaveTextContent(
        'There may be closed cases that match your search filters.',
      );
    });

    emptySpy.mockResolvedValue(searchResponseBody);

    const caseNumberInput = getCaseNumberInput();
    await userEvent.type(caseNumberInput, '00-11111');
    await waitFor(() => {
      expect(caseNumberInput['value']).toEqual('00-11111');
    });
    searchButton = getSearchButton();
    await userEvent.click(searchButton);

    await waitFor(() => {
      noResultsAlert = document.querySelector('#no-results-alert');
      expect(noResultsAlert).not.toBeInTheDocument();
    });
  });

  test('should show the error alert when an error is encountered', async () => {
    const caseNumber = '00-00000';
    vi.spyOn(Api2, 'searchCases').mockImplementation(
      (predicate: CasesSearchPredicate, _options?: unknown) => {
        if (predicate.caseNumber === caseNumber) {
          return Promise.reject({
            message: 'some error',
          });
        }
        return Promise.resolve(searchResponseBody);
      },
    );

    renderWithoutProps();

    const caseNumberInput = getCaseNumberInput();
    const searchButton = getSearchButton();
    expect(document.querySelector('#search-error-alert')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.type(caseNumberInput, caseNumber);
    await waitFor(() => {
      expect(caseNumberInput['value']).toEqual(caseNumber);
    });

    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(getResultsTable()).not.toBeInTheDocument();

      const searchErrorAlert = document.querySelector('#search-error-alert');
      expect(searchErrorAlert).toBeVisible();
      expect(searchErrorAlert).toHaveTextContent('Search results not available');
    });

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.clear(caseNumberInput);
    await userEvent.type(caseNumberInput, '00-11111');
    await userEvent.click(searchButton);
    await waitFor(() => {
      const searchErrorAlert = document.querySelector('#search-error-alert');
      expect(searchErrorAlert).not.toBeInTheDocument();
    });
    expect(getResultsTable()).toBeInTheDocument();
  });

  test('should suggest narrowing the search when it times out', async () => {
    searchCasesSpy.mockRejectedValue(new CamsHttpError(504, 'timeout'));

    renderWithoutProps();

    await userEvent.click(getSearchButton());

    await waitFor(() => {
      const alert = document.querySelector('#search-error-alert');
      expect(alert).toHaveTextContent('Unable to display search results');
      expect(alert).toHaveTextContent('Try narrowing your search filters and try again.');
    });
  });

  test('search button should be disabled until search criteria is entered', async () => {
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(
      MockData.getCamsSession({ user: MockData.getCamsUser({ offices: [] }) }),
    );

    renderWithoutProps();
    await TestingUtilities.waitForDocumentBody();

    const searchButton = getSearchButton();
    expect(searchButton).toBeDisabled();
  });

  test('should show the default prompt before any search', async () => {
    renderWithoutProps();

    await waitFor(() => {
      const alert = screen.getByTestId('alert-default-state-alert');
      expect(alert).toBeVisible();
      expect(alert).toHaveTextContent('Enter search terms');
      expect(alert).toHaveTextContent('Use the Search Filters to find cases.');
    });
  });

  test('Include Closed Cases checkbox is the first field in the search form', async () => {
    renderWithoutProps();

    const form = screen.getByTestId('filter-and-search-panel');
    await waitFor(() => {
      expect(form).toBeInTheDocument();
    });

    const formFields = form.querySelectorAll('.form-field');
    expect(formFields.length).toBeGreaterThan(0);
    expect(formFields[0]).toContainElement(document.querySelector('#checkbox-include-closed'));
  });

  test('shows closed cases hint alert after a non-case-number search returns results', async () => {
    renderWithoutProps();

    const expandButton = screen.getByTestId('button-case-chapter-search-expand');
    await TestingUtilities.toggleComboBoxItemSelection('case-chapter-search', 2);
    await userEvent.click(expandButton);

    const searchButton = getSearchButton();
    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(getResultsTable()).toBeInTheDocument();
      expect(document.querySelector('#closed-cases-hint-alert')).toHaveTextContent(
        'There may be closed cases that match your search filters.',
      );
    });
  });

  test('clicking Include Closed Cases link re-runs search with excludeClosedCases: false', async () => {
    renderWithoutProps();

    const expandButton = screen.getByTestId('button-case-chapter-search-expand');
    await TestingUtilities.toggleComboBoxItemSelection('case-chapter-search', 2);
    await userEvent.click(expandButton);

    const searchButton = getSearchButton();
    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(document.querySelector('#closed-cases-hint-alert')).toBeInTheDocument();
    });

    searchCasesSpy.mockClear();
    const link = screen.getByRole('button', { name: 'Include Closed Cases' });
    fireEvent.click(link);

    await waitFor(() => {
      expect(searchCasesSpy).toHaveBeenCalledWith(
        expect.objectContaining({ excludeClosedCases: false }),
        { includeAssignments: true },
      );
    });
  });

  test('Include Closed Cases link checks the checkbox', async () => {
    renderWithoutProps();

    const expandButton = screen.getByTestId('button-case-chapter-search-expand');
    await TestingUtilities.toggleComboBoxItemSelection('case-chapter-search', 2);
    await userEvent.click(expandButton);

    await userEvent.click(getSearchButton());

    await waitFor(() => {
      expect(document.querySelector('#closed-cases-hint-alert')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Include Closed Cases' }));

    await waitFor(() => {
      expect(screen.getByTestId('checkbox-include-closed')).toBeChecked();
    });
  });

  test.each([
    { closedCasesCount: 1, message: '1 closed case matches your search filters.' },
    { closedCasesCount: 3, message: '3 closed cases match your search filters.' },
  ])(
    'shows "$message" when a case number search finds $closedCasesCount closed',
    async ({ closedCasesCount, message }) => {
      vi.spyOn(Api2, 'searchCases').mockResolvedValue({
        ...searchResponseBody,
        pagination: {
          count: caseList.length,
          currentPage: 1,
          limit: DEFAULT_SEARCH_LIMIT,
          closedCasesCount,
        } as CasesPagination,
      });

      renderWithoutProps();

      await userEvent.type(getCaseNumberInput(), '00-11111');
      await userEvent.click(getSearchButton());

      await waitFor(() => {
        const hint = document.querySelector('#closed-cases-hint-alert');
        expect(hint).toBeInTheDocument();
        expect(hint).toHaveTextContent(message);
        expect(hint).toHaveTextContent('Include Closed Cases');
      });
    },
  );

  test('does not show count-specific hint when closedCasesCount is 0', async () => {
    vi.spyOn(Api2, 'searchCases').mockResolvedValue({
      ...searchResponseBody,
      pagination: {
        count: caseList.length,
        currentPage: 1,
        limit: DEFAULT_SEARCH_LIMIT,
        closedCasesCount: 0,
      } as CasesPagination,
    });

    renderWithoutProps();

    const caseNumberInput = getCaseNumberInput();
    await userEvent.type(caseNumberInput, '00-11111');
    await userEvent.click(getSearchButton());

    await waitFor(() => {
      expect(getResultsTable()).toBeInTheDocument();
    });

    expect(document.querySelector('#closed-cases-hint-alert')).not.toBeInTheDocument();
  });

  test('shows "No Open cases found" with count when caseNumber search returns no open results but closed cases exist', async () => {
    vi.spyOn(Api2, 'searchCases').mockResolvedValue({
      meta: { self: 'self-url' },
      pagination: {
        count: 0,
        currentPage: 0,
        limit: DEFAULT_SEARCH_LIMIT,
        closedCasesCount: 4,
      } as CasesPagination,
      data: [],
    });

    renderWithoutProps();

    const caseNumberInput = getCaseNumberInput();
    await userEvent.type(caseNumberInput, '00-11111');
    await userEvent.click(getSearchButton());

    await waitFor(() => {
      const alert = document.querySelector('#no-results-alert');
      expect(alert).toBeInTheDocument();
      expect(alert).toHaveTextContent('No Open cases found');
      expect(alert).toHaveTextContent('4 closed cases match your search filters.');
      expect(alert).toHaveTextContent('Include Closed Cases');
    });
  });

  test('should not show a no-results alert when a search without a case number fails', async () => {
    searchCasesSpy.mockRejectedValue(new Error('some error'));

    renderWithoutProps();

    await userEvent.click(getSearchButton());

    await waitForFailedSearchToEnd();
    expect(document.querySelector('#no-results-alert')).not.toBeInTheDocument();
  });

  test('should not show the closed case count from an earlier search when a case number search fails', async () => {
    searchCasesSpy
      .mockResolvedValueOnce({
        ...emptySearchResponseBody,
        pagination: { ...emptySearchResponseBody.pagination, closedCasesCount: 4 },
      })
      .mockRejectedValueOnce(new Error('some error'));

    renderWithoutProps();

    const caseNumberInput = getCaseNumberInput();
    await userEvent.type(caseNumberInput, '00-11111');
    await userEvent.click(getSearchButton());
    await waitFor(() => {
      expect(document.querySelector('#no-results-alert')).toHaveTextContent(
        '4 closed cases match your search filters.',
      );
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.clear(caseNumberInput);
    await userEvent.type(caseNumberInput, '00-22222');
    await userEvent.click(getSearchButton());

    await waitForFailedSearchToEnd();
    expect(document.querySelector('#no-results-alert')).not.toBeInTheDocument();
  });

  test('shows "No cases found" when a search that includes closed cases finds nothing', async () => {
    searchCasesSpy.mockResolvedValue(emptySearchResponseBody);

    renderWithoutProps();

    await userEvent.click(document.querySelector('#checkbox-include-closed-click-target')!);
    await userEvent.click(getSearchButton());

    await waitFor(() => {
      expect(document.querySelector('#no-results-alert')).toHaveTextContent('No cases found');
    });
  });

  test('should update search predicate when Include Closed Cases checkbox is toggled', async () => {
    renderWithoutProps();
    const caseNumberInput = getCaseNumberInput();
    await userEvent.type(caseNumberInput, '1100000');

    const initialCheckbox = screen.getByTestId('checkbox-include-closed');
    expect(initialCheckbox).not.toBeChecked();

    await userEvent.click(document.querySelector('#checkbox-include-closed-click-target')!);

    const searchButton = getSearchButton();
    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner')).not.toBeInTheDocument();
    });

    const checkedCheckbox = screen.getByTestId('checkbox-include-closed');
    expect(checkedCheckbox).toBeChecked();

    expect(searchCasesSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        excludeClosedCases: false,
      }),
      includeAssignments,
    );

    await userEvent.click(document.querySelector('#checkbox-include-closed-click-target')!);

    await userEvent.click(searchButton);

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner')).not.toBeInTheDocument();
    });

    const uncheckedCheckbox = screen.getByTestId('checkbox-include-closed');
    expect(uncheckedCheckbox).not.toBeChecked();

    expect(searchCasesSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        excludeClosedCases: true,
      }),
      includeAssignments,
    );
  });

  test('should search when the form is submitted with a case number', async () => {
    const caseNumber = '00-11111';

    renderWithoutProps();

    searchCasesSpy.mockClear();

    const caseNumberInput = getCaseNumberInput();
    expect(caseNumberInput).toBeInTheDocument();

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.type(caseNumberInput, caseNumber);

    const form = screen.getByTestId('filter-and-search-panel');
    fireEvent.submit(form);

    await waitFor(() => {
      expect(getResultsTable()).toBeVisible();
    });

    const rows = getResultRows();
    expect(rows).toHaveLength(caseList.length);

    expect(searchCasesSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        caseNumber,
        excludeMemberConsolidations: false,
        excludeClosedCases: true,
      }),
      includeAssignments,
    );
  });

  test('should search when the form is submitted with a chapter', async () => {
    renderWithoutProps();

    await waitFor(() => {
      expect(getResultsTable()).not.toBeInTheDocument();
    });

    await TestingUtilities.toggleComboBoxItemSelection('case-chapter-search', 2);

    const expandButton = screen.getByTestId('button-case-chapter-search-expand');
    await userEvent.click(expandButton!);

    const filterAndSearchPanel = screen.getByTestId('filter-and-search-panel');
    expect(filterAndSearchPanel).toBeInTheDocument();

    fireEvent.submit(filterAndSearchPanel);

    await waitFor(() => {
      expect(document.querySelector('#default-state-alert')).not.toBeInTheDocument();
    });

    await waitFor(() => {
      expect(getResultsTable()).toBeInTheDocument();
    });

    const rows = getResultRows();

    expect(rows).toHaveLength(caseList.length);
    expect(searchCasesSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        chapters: ['11'],
      }),
      includeAssignments,
    );
  });

  test('should not trigger search when Enter key is pressed with invalid search criteria', async () => {
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(
      MockData.getCamsSession({ user: MockData.getCamsUser({ offices: [] }) }),
    );

    renderWithoutProps();
    await TestingUtilities.waitForDocumentBody();

    searchCasesSpy.mockClear();

    const caseNumberInput = getCaseNumberInput();

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.type(caseNumberInput, '12345');
    await userEvent.keyboard('{Enter}');

    expect(getSearchButton()).toBeDisabled();
    expect(searchCasesSpy).not.toHaveBeenCalled();
  });

  test('should search again when the form is submitted with a different case number', async () => {
    const firstCaseNumber = '00-11111';
    const secondCaseNumber = '00-22222';

    renderWithoutProps();

    searchCasesSpy.mockClear();

    const caseNumberInput = getCaseNumberInput();

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.type(caseNumberInput, firstCaseNumber);
    const form = screen.getByTestId('filter-and-search-panel');
    fireEvent.submit(form);

    await waitFor(() => {
      expect(getResultsTable()).toBeVisible();
    });

    expect(searchCasesSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        caseNumber: firstCaseNumber,
      }),
      includeAssignments,
    );

    const firstCallCount = searchCasesSpy.mock.calls.length;

    await userEvent.clear(caseNumberInput);
    await userEvent.type(caseNumberInput, secondCaseNumber);
    fireEvent.submit(form);

    await waitFor(() => {
      expect(searchCasesSpy.mock.calls.length).toBeGreaterThan(firstCallCount);
    });

    await waitFor(() => {
      expect(document.querySelector('.loading-spinner')).not.toBeInTheDocument();
    });

    expect(searchCasesSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        caseNumber: secondCaseNumber,
      }),
      includeAssignments,
    );
  });

  test('should show error when invalid case number is entered', async () => {
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(
      MockData.getCamsSession({ user: MockData.getCamsUser({ offices: [] }) }),
    );

    renderWithoutProps();
    await TestingUtilities.waitForDocumentBody();

    const caseNumberInput = getCaseNumberInput();

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.type(caseNumberInput, '55');

    await waitFor(
      () => {
        const errorMessage = screen.queryByText(/Must be 7 digits/i);
        expect(errorMessage).toBeInTheDocument();
      },
      { timeout: 1000 },
    );

    const searchButton = getSearchButton();
    expect(searchButton).toBeDisabled();
  });

  test('should clear error when valid case number is entered after invalid one', async () => {
    renderWithoutProps();

    searchCasesSpy.mockClear();

    const caseNumberInput = getCaseNumberInput();

    await waitFor(() => {
      expect(caseNumberInput).toBeEnabled();
    });

    await userEvent.type(caseNumberInput, '55');

    await waitFor(
      () => {
        const errorMessage = screen.queryByText(/Must be 7 digits/i);
        expect(errorMessage).toBeInTheDocument();
      },
      { timeout: 1000 },
    );

    await userEvent.clear(caseNumberInput);
    await userEvent.type(caseNumberInput, '12-34567');

    await waitFor(
      () => {
        const errorMessage = screen.queryByText(/Must be 7 digits/i);
        expect(errorMessage).not.toBeInTheDocument();
      },
      { timeout: 1000 },
    );

    const searchButton = getSearchButton();
    expect(searchButton).not.toBeDisabled();
  });

  test('should ask for a criterion when all criteria are cleared after a search', async () => {
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue(
      MockData.getCamsSession({ user: MockData.getCamsUser({ offices: [] }) }),
    );

    renderWithoutProps();
    expect(screen.queryByTestId('search-validation-alert')).not.toBeInTheDocument();

    const caseNumberInput = getCaseNumberInput();
    await userEvent.type(caseNumberInput, '00-11111');
    await userEvent.click(getSearchButton());
    await waitFor(() => {
      expect(getResultsTable()).toBeInTheDocument();
    });
    expect(screen.queryByTestId('search-validation-alert')).not.toBeInTheDocument();

    await userEvent.clear(caseNumberInput);

    expect(await screen.findByTestId('search-validation-alert')).toHaveTextContent(
      'Please enter at least one search criterion',
    );
  });

  describe('debtor name search', () => {
    test('should search by debtor name', async () => {
      renderWithoutProps();

      searchCasesSpy.mockClear();

      const debtorNameInput = await screen.findByLabelText(/debtor name/i);
      expect(debtorNameInput).toBeInTheDocument();

      await waitFor(() => {
        expect(debtorNameInput).toBeEnabled();
      });

      const debtorName = 'John Smith';
      await userEvent.type(debtorNameInput, debtorName);

      const searchButton = getSearchButton();
      await userEvent.click(searchButton);

      await waitFor(() => {
        expect(getResultsTable()).toBeVisible();
      });

      expect(searchCasesSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          debtorName,
          excludeMemberConsolidations: false,
          excludeClosedCases: true,
        }),
        includeAssignments,
      );
    });

    test('should show an error and not search when the debtor name is too short', async () => {
      renderWithoutProps();

      const debtorNameInput = await screen.findByLabelText(/debtor name/i);
      await waitFor(() => {
        expect(debtorNameInput).toBeEnabled();
      });
      searchCasesSpy.mockClear();

      await userEvent.type(debtorNameInput, 'J');
      await userEvent.click(getSearchButton());

      expect(await screen.findByText('Must be at least 2 characters')).toBeInTheDocument();
      expect(searchCasesSpy).not.toHaveBeenCalled();
    });

    test('should allow searching with both debtor name and case number', async () => {
      renderWithoutProps();

      searchCasesSpy.mockClear();

      const debtorNameInput = await screen.findByLabelText(/debtor name/i);
      const caseNumberInput = getCaseNumberInput();

      await waitFor(() => {
        expect(debtorNameInput).toBeEnabled();
        expect(caseNumberInput).toBeEnabled();
      });

      const debtorName = 'Jane Doe';
      const caseNumber = '00-12345';

      await userEvent.type(debtorNameInput, debtorName);
      await userEvent.type(caseNumberInput, caseNumber);

      const searchButton = getSearchButton();
      await userEvent.click(searchButton);

      await waitFor(() => {
        expect(getResultsTable()).toBeVisible();
      });

      expect(searchCasesSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          debtorName,
          caseNumber,
        }),
        includeAssignments,
      );
    });

    test('should allow searching by debtor name and chapter', async () => {
      renderWithoutProps();

      searchCasesSpy.mockClear();

      const debtorNameInput = await screen.findByLabelText(/debtor name/i);
      await waitFor(() => {
        expect(debtorNameInput).toBeEnabled();
      });

      await userEvent.type(debtorNameInput, 'Michael Johnson');

      await TestingUtilities.toggleComboBoxItemSelection('case-chapter-search', 2);
      const expandButton = screen.getByTestId('button-case-chapter-search-expand');
      await userEvent.click(expandButton);

      const searchButton = getSearchButton();
      await userEvent.click(searchButton);

      await waitFor(() => {
        expect(getResultsTable()).toBeVisible();
      });

      expect(searchCasesSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          debtorName: 'Michael Johnson',
          chapters: ['11'],
        }),
        includeAssignments,
      );
    });

    test('should search when the form is submitted with a debtor name', async () => {
      renderWithoutProps();

      searchCasesSpy.mockClear();

      const debtorNameInput = await screen.findByLabelText(/debtor name/i);
      await waitFor(() => {
        expect(debtorNameInput).toBeEnabled();
      });

      const debtorName = 'Sarah Connor';
      await userEvent.type(debtorNameInput, debtorName);

      const form = screen.getByTestId('filter-and-search-panel');
      fireEvent.submit(form);

      await waitFor(() => {
        expect(getResultsTable()).toBeVisible();
      });

      expect(searchCasesSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          debtorName,
        }),
        includeAssignments,
      );
    });

    test('should leave the debtor name out of the search after it is cleared', async () => {
      renderWithoutProps();

      const debtorNameInput = await screen.findByLabelText(/debtor name/i);
      await userEvent.type(debtorNameInput, 'John Smith');
      await userEvent.clear(debtorNameInput);
      await userEvent.click(getSearchButton());

      await waitFor(() => {
        expect(searchCasesSpy).toHaveBeenLastCalledWith(
          expect.not.objectContaining({ debtorName: expect.anything() }),
          includeAssignments,
        );
      });
    });

    test('should preserve single character input while typing', async () => {
      renderWithoutProps();

      const debtorNameInput = await screen.findByLabelText(/debtor name/i);

      await userEvent.type(debtorNameInput, 'J');

      await waitFor(() => {
        expect((debtorNameInput as HTMLInputElement).value).toBe('J');
      });

      await userEvent.type(debtorNameInput, 'o');

      await waitFor(() => {
        expect((debtorNameInput as HTMLInputElement).value).toBe('Jo');
      });

      await userEvent.type(debtorNameInput, 'hn');

      await waitFor(() => {
        expect((debtorNameInput as HTMLInputElement).value).toBe('John');
      });
    });
  });

  describe('SearchScreen analytics integration', () => {
    let trackNavigationMock: ReturnType<typeof vi.fn>;
    let trackFirstSearchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      trackNavigationMock = vi.fn();
      trackFirstSearchMock = vi.fn();

      vi.spyOn(UseLandingPageAnalyticsModule, 'useLandingPageAnalytics').mockReturnValue({
        trackNavigation: trackNavigationMock as (toPage: string) => void,
        trackFirstSearch: trackFirstSearchMock as (
          searchType: 'case-number' | 'debtor-name' | 'ssn' | 'other',
        ) => void,
      });
    });

    test('should call analytics hook with correct landing page parameter', async () => {
      renderWithoutProps();

      await waitFor(() => {
        expect(UseLandingPageAnalyticsModule.useLandingPageAnalytics).toHaveBeenCalledWith(
          'case-search',
        );
      });
    });

    test('should track a case number search', async () => {
      renderWithoutProps();

      await userEvent.type(getCaseNumberInput(), '00-11111');
      await userEvent.click(getSearchButton());

      expect(trackFirstSearchMock).toHaveBeenCalledWith('case-number');
    });

    test('should track a debtor name search', async () => {
      renderWithoutProps();

      await userEvent.type(await screen.findByLabelText(/debtor name/i), 'John Smith');
      await userEvent.click(getSearchButton());

      expect(trackFirstSearchMock).toHaveBeenCalledWith('debtor-name');
    });

    test('should track a search by division alone as other', async () => {
      renderWithoutProps();

      await userEvent.click(getSearchButton());

      expect(trackFirstSearchMock).toHaveBeenCalledWith('other');
    });
  });

  describe('Include Closed Cases telemetry', () => {
    const checkboxEvent = { name: 'Include Closed Cases Checkbox Checked' };
    const linkEvent = { name: 'Include Closed Cases Link Clicked' };
    let trackEventMock: ReturnType<typeof vi.fn>;
    let now: number;

    beforeEach(() => {
      now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      trackEventMock = vi.fn();
      const { reactPlugin } = AppInsightsModule.getAppInsights();
      vi.spyOn(AppInsightsModule, 'getAppInsights').mockReturnValue({
        reactPlugin,
        appInsights: { trackEvent: trackEventMock },
      } as unknown as ReturnType<typeof AppInsightsModule.getAppInsights>);
    });

    async function searchAndWaitForHint() {
      await userEvent.click(getSearchButton());
      await waitFor(() => {
        expect(document.querySelector('#closed-cases-hint-alert')).toBeInTheDocument();
      });
    }

    test('should send no elapsed time when the checkbox is checked before any search', async () => {
      renderWithoutProps();

      await userEvent.click(document.querySelector('#checkbox-include-closed-click-target')!);

      expect(trackEventMock).toHaveBeenCalledWith(checkboxEvent, { msFromFirstSearch: undefined });
    });

    test('should send nothing when the checkbox is unchecked', async () => {
      renderWithoutProps();
      const checkbox = document.querySelector('#checkbox-include-closed-click-target')!;

      await userEvent.click(checkbox);
      await userEvent.click(checkbox);

      expect(screen.getByTestId('checkbox-include-closed')).not.toBeChecked();
      expect(trackEventMock).toHaveBeenCalledTimes(1);
    });

    test('should send the time since the first of two searches when the checkbox is checked', async () => {
      renderWithoutProps();
      await searchAndWaitForHint();
      now = 5000;
      await searchAndWaitForHint();
      now = 9000;

      await userEvent.click(document.querySelector('#checkbox-include-closed-click-target')!);

      expect(trackEventMock).toHaveBeenCalledWith(checkboxEvent, { msFromFirstSearch: 8000 });
    });

    test('should send the time since the first search when the link is clicked', async () => {
      renderWithoutProps();
      await searchAndWaitForHint();
      now = 4000;

      await userEvent.click(screen.getByRole('button', { name: 'Include Closed Cases' }));

      expect(trackEventMock).toHaveBeenCalledWith(linkEvent, { msFromFirstSearch: 3000 });
    });
  });
  describe('screen reader announcements', () => {
    const resultCount = () => screen.getByTestId('search-result-count');
    const alertRole = (id: string) => screen.getByTestId(`alert-${id}`).getAttribute('role');

    async function searchByCaseNumber(caseNumber: string) {
      const caseNumberInput = getCaseNumberInput();
      await waitFor(() => expect(caseNumberInput).toBeEnabled());
      await userEvent.type(caseNumberInput, caseNumber);
      await userEvent.click(getSearchButton());
    }

    test('should not make the whole results panel a live region', () => {
      renderWithoutProps();

      const panel = document.querySelector('.search-results-panel');
      expect(panel).not.toHaveAttribute('role');
      expect(panel).not.toHaveAttribute('aria-live');
    });

    test('should announce only the result count once results load', async () => {
      renderWithoutProps();

      expect(resultCount()).toHaveAttribute('role', 'status');
      expect(resultCount()).toHaveClass('usa-sr-only');
      expect(resultCount()).toBeEmptyDOMElement();

      await userEvent.click(getSearchButton());

      await waitFor(() => expect(resultCount().textContent).toBe('2 cases found'));
    });

    test('should announce the total count across pages, not the count on this page', async () => {
      searchCasesSpy.mockResolvedValue({
        ...searchResponseBody,
        pagination: { ...searchResponseBody.pagination!, totalCount: 1234 },
      });
      renderWithoutProps();

      await userEvent.click(getSearchButton());

      await waitFor(() => expect(resultCount().textContent).toBe('1,234 cases found'));
    });

    test('should clear the announcement while a new search is running', async () => {
      renderWithoutProps();
      await userEvent.click(getSearchButton());
      await waitFor(() => expect(resultCount().textContent).toBe('2 cases found'));

      searchCasesSpy.mockReturnValue(new Promise(() => {}));
      await searchByCaseNumber('00-11111');

      await waitFor(() => expect(resultCount()).toBeEmptyDOMElement());
    });

    test('should announce "No Open cases found" from the persistent status region', async () => {
      searchCasesSpy.mockResolvedValue(emptySearchResponseBody);
      renderWithoutProps();
      const region = resultCount();

      await userEvent.click(getSearchButton());

      await waitFor(() => expect(region.textContent).toBe('No Open cases found'));
    });

    test('should announce "No cases found" from the persistent status region', async () => {
      searchCasesSpy.mockResolvedValue(emptySearchResponseBody);
      renderWithoutProps();
      const region = resultCount();

      await searchByCaseNumber('00-11111');

      await waitFor(() => expect(region.textContent).toBe('No cases found'));
    });

    test('should not announce a result message when a search fails', async () => {
      searchCasesSpy.mockRejectedValue({ message: 'some error' });
      renderWithoutProps();

      await searchByCaseNumber('00-00000');

      await waitForFailedSearchToEnd();
      expect(resultCount()).toBeEmptyDOMElement();
    });

    test('should announce "Enter search terms" politely', () => {
      renderWithoutProps();

      expect(alertRole('default-state-alert')).toBe('status');
    });

    test('should announce "No Open cases found" politely', async () => {
      searchCasesSpy.mockResolvedValue(emptySearchResponseBody);
      renderWithoutProps();

      await userEvent.click(getSearchButton());

      await waitFor(() =>
        expect(screen.getByTestId('alert-no-results-alert')).toHaveTextContent(
          'No Open cases found',
        ),
      );
      expect(alertRole('no-results-alert')).toBe('status');
    });

    test('should announce "No cases found" politely', async () => {
      searchCasesSpy.mockResolvedValue(emptySearchResponseBody);
      renderWithoutProps();

      await searchByCaseNumber('00-11111');

      await waitFor(() =>
        expect(screen.getByTestId('alert-no-results-alert')).toHaveTextContent('No cases found'),
      );
      expect(alertRole('no-results-alert')).toBe('status');
    });

    test('should still announce a search error assertively', async () => {
      searchCasesSpy.mockRejectedValue({ message: 'some error' });
      renderWithoutProps();

      await searchByCaseNumber('00-00000');

      await waitForFailedSearchToEnd();
      expect(alertRole('search-error-alert')).toBe('alert');
    });
  });
});

describe('validateFormData function', () => {
  test('should return valid for valid case number', () => {
    const result = validateFormData({ caseNumber: '12-34567' });
    expect(result.isValid).toBe(true);
    expect(result.fieldErrors.caseNumber).toBeUndefined();
  });

  test('should return error for a case number with fewer than 7 digits', () => {
    const result = validateFormData({ caseNumber: '12345' });
    expect(result.isValid).toBe(false);
    expect(result.fieldErrors.caseNumber?.reasons).toEqual(['Must be 7 digits']);
  });

  test.each([
    { criterion: 'division', formData: { divisionCodes: ['081'] } },
    { criterion: 'chapter', formData: { chapters: ['11'] } },
  ])('should return valid with only a $criterion', ({ formData }) => {
    const result = validateFormData(formData);
    expect(result.isValid).toBe(true);
    expect(result.fieldErrors.caseNumber).toBeUndefined();
  });

  test('should return form validation error when no search criteria provided', () => {
    const result = validateFormData({});
    expect(result.isValid).toBe(false);
    expect(result.formValidationError).toBe('Please enter at least one search criterion');
  });

  test('should return error for a debtor name shorter than 2 characters', () => {
    const result = validateFormData({ debtorName: 'J' });
    expect(result.isValid).toBe(false);
    expect(result.fieldErrors.debtorName?.reasons).toEqual(['Must be at least 2 characters']);
  });

  test('should return valid for a debtor name of 2 characters', () => {
    const result = validateFormData({ debtorName: 'Jo' });
    expect(result.isValid).toBe(true);
    expect(result.fieldErrors.debtorName).toBeUndefined();
  });

  test('should treat a whitespace-only debtor name as no search criteria', () => {
    const result = validateFormData({ debtorName: '   ' });
    expect(result.isValid).toBe(false);
    expect(result.formValidationError).toBe('Please enter at least one search criterion');
  });
});

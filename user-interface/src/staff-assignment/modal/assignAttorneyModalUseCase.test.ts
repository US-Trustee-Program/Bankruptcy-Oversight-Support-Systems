import { ModalRefType } from '@/lib/components/uswds/modal/modal-refs';
import { AssignAttorneyModalControls, AssignAttorneyModalStore } from './assignAttorneyModal.types';
import assignAttorneyModalUseCase from './assignAttorneyModalUseCase';
import { ChangeEvent } from 'react';
import Api2 from '@/lib/models/api2';
import { AttorneyUser, CamsUserReference } from '@common/cams/users';

type RectProps = {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  toJSON?: () => void;
};

const screenTop = 100;
const screenBottom = 500;
const initialScrollTop = 0;

const buildBoundingClientRect = (props: RectProps = {}): DOMRect => {
  return {
    top: screenTop,
    bottom: screenBottom,
    left: 100,
    right: 500,
    width: 400,
    height: 400,
    x: 100,
    y: 100,
    toJSON: () => '',
    ...props,
  };
};

function useAssignAttorneyModalControlsMock(): AssignAttorneyModalControls {
  const modalRef: React.RefObject<ModalRefType | null> = {
    current: {
      show: () => {},
      hide: () => {},
      buttons: {
        current: {
          disableSubmitButton: (_state: boolean) => {},
        },
      },
    },
  };

  const tableContainerRef: React.RefObject<HTMLDivElement | null> = {
    current: {
      getBoundingClientRect: () => buildBoundingClientRect(),
      scrollTop: initialScrollTop,
    } as Partial<HTMLDivElement> as HTMLDivElement,
  };

  return {
    modalRef,
    tableContainerRef,
  };
}

const mockControls = useAssignAttorneyModalControlsMock();
const mockStore: AssignAttorneyModalStore = {
  bCase: null,
  setBCase: vi.fn(),
  checkListValues: [],
  setCheckListValues: vi.fn(),
  previouslySelectedList: [],
  setPreviouslySelectedList: vi.fn(),
  isUpdatingAssignment: false,
  setIsUpdatingAssignment: vi.fn(),
  attorneyList: [],
  setAttorneyList: vi.fn(),
  isLoadingAttorneys: false,
  setIsLoadingAttorneys: vi.fn(),
  submissionCallback: null,
  setSubmissionCallback: vi.fn(),
  globalAlertError: undefined,
  setGlobalAlertError: vi.fn(),
};

const useCase = assignAttorneyModalUseCase(mockStore, mockControls);

function buildLocalUseCase(overrides: Record<string, unknown> = {}) {
  const localStore = { ...mockStore, ...overrides } as unknown as AssignAttorneyModalStore;
  return assignAttorneyModalUseCase(localStore, mockControls);
}

// Runs fetchAttorneys against a stubbed office list and returns the list the modal would hold.
async function fetchAttorneysForCase(
  bCase: Record<string, unknown>,
  officeAttorneys: AttorneyUser[],
): Promise<AttorneyUser[]> {
  vi.spyOn(Api2, 'getOfficeAttorneys').mockResolvedValue({ data: officeAttorneys } as never);
  let loaded: AttorneyUser[] = [];
  await buildLocalUseCase({
    bCase,
    setAttorneyList: (list: AttorneyUser[]) => {
      loaded = list;
    },
  }).fetchAttorneys();
  return loaded;
}

describe('assignAttorneyModalUseCase tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('test handleFocus', () => {
    test('handleFocus should scroll input element into view if the input is above the visible screen', async () => {
      const mockInput = document.createElement('input');
      mockInput.getBoundingClientRect = () =>
        buildBoundingClientRect({
          top: screenTop - 150,
          bottom: screenTop - 120,
        });

      const mockEvent = {
        target: mockInput,
      };

      mockControls.tableContainerRef.current!.scrollTop = 100;

      useCase.handleFocus(
        mockEvent as Partial<React.FocusEvent<HTMLElement>> as React.FocusEvent<HTMLElement>,
      );

      expect(mockControls.tableContainerRef.current!.scrollTop).toEqual(150);
    });

    test('handleFocus should scroll input element into view if the input is below the visible screen', async () => {
      const mockInput = document.createElement('input');
      mockInput.getBoundingClientRect = () =>
        buildBoundingClientRect({
          top: screenBottom + 100,
          bottom: screenBottom + 130,
        });

      const mockEvent = {
        target: mockInput,
      };

      mockControls.tableContainerRef.current!.scrollTop = 0;

      useCase.handleFocus(
        mockEvent as Partial<React.FocusEvent<HTMLElement>> as React.FocusEvent<HTMLElement>,
      );

      expect(mockControls.tableContainerRef.current!.scrollTop).toEqual(140);
    });

    test('handleFocus should not scroll if input element is within the visible screen', async () => {
      const mockInput = document.createElement('input');
      mockInput.getBoundingClientRect = () =>
        buildBoundingClientRect({
          top: screenTop + 100,
          bottom: screenBottom - 100,
        });

      const mockEvent = {
        target: mockInput,
      };

      mockControls.tableContainerRef.current!.scrollTop = 50;

      useCase.handleFocus(
        mockEvent as Partial<React.FocusEvent<HTMLElement>> as React.FocusEvent<HTMLElement>,
      );

      expect(mockControls.tableContainerRef.current!.scrollTop).toEqual(50);
    });
  });

  test('sortAttorneys should return -1 if a < b, 1 if a > b, and 0 if they are equal', () => {
    const a = {
      id: '1',
      name: 'a',
    };

    const b = {
      id: '0',
      name: 'b',
    };

    expect(useCase.sortAttorneys(a, a)).toEqual(0);
    expect(useCase.sortAttorneys(a, b)).toEqual(-1);
    expect(useCase.sortAttorneys(b, a)).toEqual(1);
  });

  test('submitValues should throw an error when no case is supplied.', async () => {
    await expect(
      useCase.submitValues(() => {}, { id: 'att-1', name: 'Test Attorney' }),
    ).rejects.toThrow('No bankruptcy case was supplied. Can not set attorneys without a case.');
  });

  test('updateCheckList should throw an error when no case is supplied.', async () => {
    const mockInput = document.createElement('input');
    const mockEvent = {
      target: mockInput,
    } as Partial<ChangeEvent<HTMLInputElement>> as ChangeEvent<HTMLInputElement>;
    const mockUser = {
      id: '0',
      name: 'bob',
    };

    expect(() => useCase.updateCheckList(mockEvent, mockUser)).toThrow(
      'No bankruptcy case was supplied. Can not update checklist without a case.',
    );
  });

  const tabTestProps = [
    {
      _label: 'should',
      shouldHaveFocus: true,
      keyName: 'Tab',
      shiftKey: false,
      isVisible: true,
      className: 'usa-modal__close',
    },
    {
      _label: 'should not',
      shouldHaveFocus: false,
      keyName: 'Enter',
      shiftKey: false,
      isVisible: true,
      className: 'usa-modal__close',
    },
    {
      _label: 'should not',
      shouldHaveFocus: false,
      keyName: 'Tab',
      shiftKey: true,
      isVisible: true,
      className: 'usa-modal__close',
    },
    {
      _label: 'should not',
      shouldHaveFocus: false,
      keyName: 'Tab',
      shiftKey: false,
      isVisible: false,
      className: 'usa-modal__close',
    },
    {
      _label: 'should not',
      shouldHaveFocus: false,
      keyName: 'Tab',
      shiftKey: false,
      isVisible: true,
      className: 'bad_button',
    },
  ];

  test.each(tabTestProps)(
    'pressing the tab key %s focus on the next element in a list of attorneys',
    async ({ _label, shouldHaveFocus, keyName, shiftKey, isVisible, className }) => {
      const modalId = 'test-id';

      // Setup the DOM
      document.body.innerHTML = `
      <button class="bad_button" />
      <button class="usa-modal__close" />
      <button id="${modalId}-description" />
    `;

      const closeButton: HTMLButtonElement = document.querySelector(
        `.${className}`,
      ) as HTMLButtonElement;
      const descriptionButton: HTMLButtonElement = document.querySelector(
        `#${modalId}-description`,
      ) as HTMLButtonElement;

      // Initially focus on the close button
      closeButton!.focus();

      // Create the native tab event
      const tabEvent = new KeyboardEvent('keydown', {
        key: keyName,
        shiftKey,
        keyCode: 9,
        code: keyName,
        which: 9,
        altKey: false, // No Alt key
        ctrlKey: false, // No Ctrl key
        metaKey: false, // No Meta key
        bubbles: true, // Event can bubble up
        cancelable: true, // Event can be cancelled
      });

      // Mock React's KeyboardEvent and extend the native event
      const reactTabEvent = {
        ...tabEvent, // Spread the tab event properties from native event
        target: closeButton, // Set the target element
        nativeEvent: tabEvent, // Set nativeEvent as the original tabEvent
        isDefaultPrevented: () => false, // Mock method to return false (no default action prevented)
        isPropagationStopped: () => false, // Mock method to return false (event not stopped)
        persist: () => {}, // Mock persist method (no-op)
        locale: '',
        key: keyName,
        shiftKey,
      } as unknown as React.KeyboardEvent; // Cast to React's KeyboardEvent type

      // Call handleTab with the mocked React.KeyboardEvent
      useCase.handleTab(reactTabEvent, isVisible, modalId);

      if (shouldHaveFocus) {
        expect(descriptionButton).toHaveFocus();
      } else {
        expect(descriptionButton).not.toHaveFocus();
      }
    },
    10000,
  );

  test('handleFocus should do nothing when event target is not an HTMLInputElement', () => {
    const mockDiv = document.createElement('div');
    mockControls.tableContainerRef.current!.scrollTop = 50;
    useCase.handleFocus({ target: mockDiv } as unknown as React.FocusEvent<HTMLElement>);
    expect(mockControls.tableContainerRef.current!.scrollTop).toEqual(50);
  });

  test('handleTab should not throw when the description element does not exist in the DOM', () => {
    document.body.innerHTML = '<button class="usa-modal__close" />';
    const closeButton = document.querySelector('.usa-modal__close') as HTMLButtonElement;
    const reactTabEvent = {
      key: 'Tab',
      shiftKey: false,
      target: closeButton,
    } as unknown as React.KeyboardEvent;
    expect(() => useCase.handleTab(reactTabEvent, true, 'nonexistent-modal-id')).not.toThrow();
  });

  test('handleTab should focus the description when the modal id is not a valid CSS identifier', () => {
    const modalId = 'assignment-modal-case-001:john doe';
    document.body.innerHTML =
      `<button class="usa-modal__close"></button>` +
      `<div tabindex="0" id="${modalId}-description"></div>`;
    const closeButton = document.querySelector('.usa-modal__close') as HTMLButtonElement;
    const reactTabEvent = {
      key: 'Tab',
      shiftKey: false,
      target: closeButton,
    } as unknown as React.KeyboardEvent;

    useCase.handleTab(reactTabEvent, true, modalId);

    expect(document.getElementById(`${modalId}-description`)).toHaveFocus();
  });

  test('fetchAttorneys should populate the attorney list when bCase is set', async () => {
    const mockAttorneys = [{ id: 'att-1', name: 'Attorney One' }];
    vi.spyOn(Api2, 'getOfficeAttorneys').mockResolvedValue({ data: mockAttorneys } as never);
    const localSetAttorneyList = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', officeCode: 'OFF' },
      setAttorneyList: localSetAttorneyList,
    });
    await localUseCase.fetchAttorneys();
    expect(localSetAttorneyList).toHaveBeenCalledWith(mockAttorneys);
  });

  test.each([
    {
      case: 'has no assignments field',
      assignments: undefined,
      expected: 'Unable to load the attorney list.',
    },
    {
      case: 'has an empty assignments array',
      assignments: [],
      expected: 'Unable to load the attorney list.',
    },
    {
      case: 'has assignees',
      assignments: [{ userId: 'att-retained', name: 'Retained Attorney' }],
      expected:
        'Unable to load the attorney list. Only attorneys currently assigned to this case are shown.',
    },
  ])(
    'fetchAttorneys should set the global alert error to "$expected" when the API call fails and the case $case',
    async ({ assignments, expected }) => {
      vi.spyOn(Api2, 'getOfficeAttorneys').mockRejectedValue(new Error('Network error'));
      const localSetGlobalAlertError = vi.fn();
      const localUseCase = buildLocalUseCase({
        bCase: { caseId: 'c1', officeCode: 'OFF', assignments },
        setGlobalAlertError: localSetGlobalAlertError,
      });
      await localUseCase.fetchAttorneys();
      expect(localSetGlobalAlertError).toHaveBeenCalledWith(expected);
    },
  );

  test.each([
    { case: 'loads', mock: () => Promise.resolve({ data: [] } as never) },
    { case: 'fails', mock: () => Promise.reject(new Error('Network error')) },
  ])(
    'fetchAttorneys should mark attorneys as loading until the request $case',
    async ({ mock }) => {
      vi.spyOn(Api2, 'getOfficeAttorneys').mockImplementation(mock);
      const setIsLoadingAttorneys = vi.fn();
      const localUseCase = buildLocalUseCase({
        bCase: { caseId: 'c1', officeCode: 'OFF' },
        setIsLoadingAttorneys,
      });

      const fetching = localUseCase.fetchAttorneys();
      expect(setIsLoadingAttorneys).toHaveBeenLastCalledWith(true);
      await fetching;

      expect(setIsLoadingAttorneys).toHaveBeenLastCalledWith(false);
    },
  );

  test('fetchAttorneys should do nothing when no case is supplied', async () => {
    const getOfficeAttorneysSpy = vi.spyOn(Api2, 'getOfficeAttorneys');
    const localUseCase = buildLocalUseCase({ bCase: null });
    await localUseCase.fetchAttorneys();
    expect(getOfficeAttorneysSpy).not.toHaveBeenCalled();
  });

  test('fetchAttorneys should keep a current assignee who is missing from the fetched list', async () => {
    const fetched = [{ id: 'att-1', name: 'Attorney One' }];
    vi.spyOn(Api2, 'getOfficeAttorneys').mockResolvedValue({ data: fetched } as never);
    const localSetAttorneyList = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: {
        caseId: 'c1',
        officeCode: 'OFF',
        assignments: [{ userId: 'att-retained', name: 'Retained Attorney' }],
      },
      setAttorneyList: localSetAttorneyList,
    });
    await localUseCase.fetchAttorneys();
    expect(localSetAttorneyList).toHaveBeenLastCalledWith([
      ...fetched,
      { id: 'att-retained', name: 'Retained Attorney', isIneligible: true },
    ]);
  });

  test('fetchAttorneys should not duplicate a current assignee already in the fetched list', async () => {
    const fetched = [{ id: 'att-1', name: 'Attorney One' }];
    vi.spyOn(Api2, 'getOfficeAttorneys').mockResolvedValue({ data: fetched } as never);
    const localSetAttorneyList = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: {
        caseId: 'c1',
        officeCode: 'OFF',
        assignments: [{ userId: 'att-1', name: 'Attorney One' }],
      },
      setAttorneyList: localSetAttorneyList,
    });
    await localUseCase.fetchAttorneys();
    expect(localSetAttorneyList).toHaveBeenLastCalledWith(fetched);
  });

  test('fetchAttorneys should list a retained assignee only once when they appear in assignments more than once', async () => {
    vi.spyOn(Api2, 'getOfficeAttorneys').mockResolvedValue({ data: [] } as never);
    const localSetAttorneyList = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: {
        caseId: 'c1',
        officeCode: 'OFF',
        assignments: [
          { userId: 'att-retained', name: 'Retained Attorney' },
          { userId: 'att-retained', name: 'Retained Attorney' },
        ],
      },
      setAttorneyList: localSetAttorneyList,
    });
    await localUseCase.fetchAttorneys();
    expect(localSetAttorneyList).toHaveBeenLastCalledWith([
      { id: 'att-retained', name: 'Retained Attorney', isIneligible: true },
    ]);
  });

  test('fetchAttorneys should keep current assignees without marking them ineligible when the fetch fails', async () => {
    vi.spyOn(Api2, 'getOfficeAttorneys').mockRejectedValue(new Error('Network error'));
    const localSetAttorneyList = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: {
        caseId: 'c1',
        officeCode: 'OFF',
        assignments: [{ userId: 'att-retained', name: 'Retained Attorney' }],
      },
      setAttorneyList: localSetAttorneyList,
    });
    await localUseCase.fetchAttorneys();
    expect(localSetAttorneyList).toHaveBeenLastCalledWith([
      { id: 'att-retained', name: 'Retained Attorney' },
    ]);
  });

  test('submitValues should post a retained assignee who remains checked', async () => {
    const retained = { id: 'att-retained', name: 'Retained Attorney' };
    const bCase = {
      caseId: 'c1',
      officeCode: 'OFF',
      assignments: [{ userId: retained.id, name: retained.name }],
    };
    const loadedAttorneys = await fetchAttorneysForCase(bCase, []);

    const postSpy = vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({} as never);
    const localUseCase = buildLocalUseCase({
      bCase,
      attorneyList: loadedAttorneys,
      checkListValues: [retained],
      submissionCallback: vi.fn(),
      setCheckListValues: vi.fn(),
      setIsUpdatingAssignment: vi.fn(),
    });
    await localUseCase.submitValues(vi.fn(), retained);

    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'TrialAttorney', attorneyList: [retained] }),
    );
  });

  test('submitValues should exclude a retained assignee who has been unchecked', async () => {
    const retained = { id: 'att-retained', name: 'Retained Attorney' };
    const remaining = { id: 'att-1', name: 'Attorney One' };
    const bCase = {
      caseId: 'c1',
      officeCode: 'OFF',
      assignments: [{ userId: retained.id, name: retained.name }],
    };
    const loadedAttorneys = await fetchAttorneysForCase(bCase, [remaining]);

    let checkedAfterUncheck: CamsUserReference[] = [];
    const uncheckUseCase = buildLocalUseCase({
      bCase,
      attorneyList: loadedAttorneys,
      checkListValues: [retained, remaining],
      setCheckListValues: (list: CamsUserReference[]) => {
        checkedAfterUncheck = list;
      },
    });
    uncheckUseCase.updateCheckList(
      { target: { checked: false } } as unknown as ChangeEvent<HTMLInputElement>,
      retained,
    );

    const postSpy = vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({} as never);
    const localUseCase = buildLocalUseCase({
      bCase,
      attorneyList: loadedAttorneys,
      checkListValues: checkedAfterUncheck,
      submissionCallback: vi.fn(),
      setCheckListValues: vi.fn(),
      setIsUpdatingAssignment: vi.fn(),
    });
    await localUseCase.submitValues(vi.fn(), remaining);

    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'TrialAttorney', attorneyList: [remaining] }),
    );
  });

  test('submitValues should call submissionCallback with success and invoke the assignment change callback', async () => {
    vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({} as never);
    const mockSubmissionCallback = vi.fn();
    const mockAssignmentChangeCallback = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', officeCode: 'OFF', assignments: [] },
      checkListValues: [],
      attorneyList: [],
      submissionCallback: mockSubmissionCallback,
      setCheckListValues: vi.fn(),
      setIsUpdatingAssignment: vi.fn(),
    });
    await localUseCase.submitValues(mockAssignmentChangeCallback, {
      id: 'att-1',
      name: 'Test Attorney',
    });
    expect(mockSubmissionCallback).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'success' }),
    );
    expect(mockAssignmentChangeCallback).toHaveBeenCalled();
  });

  test('submitValues should call submissionCallback with error status when the API call fails', async () => {
    vi.spyOn(Api2, 'postStaffAssignments').mockRejectedValue(new Error('API error'));
    const mockSubmissionCallback = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', officeCode: 'OFF', assignments: [] },
      checkListValues: [],
      attorneyList: [],
      submissionCallback: mockSubmissionCallback,
      setCheckListValues: vi.fn(),
      setIsUpdatingAssignment: vi.fn(),
    });
    await localUseCase.submitValues(() => {}, { id: 'att-1', name: 'Test Attorney' });
    expect(mockSubmissionCallback).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'error' }),
    );
  });

  test('submitValues should complete successfully when no submissionCallback is set', async () => {
    vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({} as never);
    const localSetCheckListValues = vi.fn();
    const localSetIsUpdatingAssignment = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', officeCode: 'OFF', assignments: [] },
      checkListValues: [],
      attorneyList: [],
      submissionCallback: null,
      setCheckListValues: localSetCheckListValues,
      setIsUpdatingAssignment: localSetIsUpdatingAssignment,
    });
    await localUseCase.submitValues(() => {}, { id: 'att-1', name: 'Test Attorney' });
    expect(localSetCheckListValues).toHaveBeenCalledWith([]);
    expect(localSetIsUpdatingAssignment).toHaveBeenLastCalledWith(false);
  });

  test('submitValues should complete without a submissionCallback when the API call fails', async () => {
    vi.spyOn(Api2, 'postStaffAssignments').mockRejectedValue(new Error('API error'));
    const localSetCheckListValues = vi.fn();
    const localSetIsUpdatingAssignment = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', officeCode: 'OFF', assignments: [] },
      checkListValues: [],
      attorneyList: [],
      submissionCallback: null,
      setCheckListValues: localSetCheckListValues,
      setIsUpdatingAssignment: localSetIsUpdatingAssignment,
    });
    await localUseCase.submitValues(() => {}, { id: 'att-1', name: 'Test Attorney' });
    expect(localSetCheckListValues).toHaveBeenCalledWith([]);
    expect(localSetIsUpdatingAssignment).toHaveBeenLastCalledWith(false);
  });

  test('updateCheckList should remove attorney from checklist when unchecked', () => {
    const mockAttorney: AttorneyUser = { id: 'att-1', name: 'Attorney One' };
    const localSetCheckListValues = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', assignments: [] },
      checkListValues: [mockAttorney],
      setCheckListValues: localSetCheckListValues,
    });
    const mockInput = document.createElement('input');
    mockInput.checked = false;
    const mockEvent = { target: mockInput } as unknown as ChangeEvent<HTMLInputElement>;
    localUseCase.updateCheckList(mockEvent, mockAttorney);
    expect(localSetCheckListValues).toHaveBeenCalledWith([]);
  });

  test('updateCheckList should add attorney to checklist when checked', () => {
    const mockAttorney: AttorneyUser = { id: 'att-1', name: 'Attorney One' };
    const localSetCheckListValues = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', assignments: [] },
      checkListValues: [],
      setCheckListValues: localSetCheckListValues,
    });
    const mockInput = document.createElement('input');
    mockInput.checked = true;
    const mockEvent = { target: mockInput } as unknown as ChangeEvent<HTMLInputElement>;
    localUseCase.updateCheckList(mockEvent, mockAttorney);
    expect(localSetCheckListValues).toHaveBeenCalledWith([mockAttorney]);
  });

  test('updateCheckList should not add a duplicate attorney already in the checklist', () => {
    const mockAttorney: AttorneyUser = { id: 'att-1', name: 'Attorney One' };
    const localSetCheckListValues = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', assignments: [] },
      checkListValues: [mockAttorney],
      setCheckListValues: localSetCheckListValues,
    });
    const mockInput = document.createElement('input');
    mockInput.checked = true;
    const mockEvent = { target: mockInput } as unknown as ChangeEvent<HTMLInputElement>;
    localUseCase.updateCheckList(mockEvent, mockAttorney);
    expect(localSetCheckListValues).toHaveBeenCalledWith([mockAttorney]);
  });

  describe('attorneyIsInCheckList', () => {
    test('should return true when the attorney is already in the checklist', () => {
      const mockAttorney: AttorneyUser = { id: 'att-1', name: 'Attorney One' };
      const localUseCase = buildLocalUseCase({ checkListValues: [mockAttorney] });
      expect(localUseCase.attorneyIsInCheckList(mockAttorney)).toBe(true);
    });

    test('should return false when the attorney is not in the checklist', () => {
      const mockAttorney: AttorneyUser = { id: 'att-1', name: 'Attorney One' };
      const localUseCase = buildLocalUseCase({ checkListValues: [] });
      expect(localUseCase.attorneyIsInCheckList(mockAttorney)).toBe(false);
    });
  });

  test('cancelModal should clear checkListValues', () => {
    const localSetCheckListValues = vi.fn();
    const localUseCase = buildLocalUseCase({ setCheckListValues: localSetCheckListValues });
    localUseCase.cancelModal();
    expect(localSetCheckListValues).toHaveBeenCalledWith([]);
  });

  test('hide should call modalRef.hide', () => {
    const mockHide = vi.fn();
    const localControls: AssignAttorneyModalControls = {
      ...mockControls,
      modalRef: {
        current: { ...mockControls.modalRef.current, hide: mockHide },
      } as React.RefObject<ModalRefType | null>,
    };
    const localUseCase = assignAttorneyModalUseCase(mockStore, localControls);
    localUseCase.hide();
    expect(mockHide).toHaveBeenCalled();
  });

  test('show should pre-populate checkListValues from leadTrialAttorney when not already in assignments', () => {
    const leadAttorney = { id: 'lead-1', name: 'Lead Attorney' };
    const localSetCheckListValues = vi.fn();
    const localUseCase = buildLocalUseCase({
      setBCase: vi.fn(),
      setCheckListValues: localSetCheckListValues,
      setPreviouslySelectedList: vi.fn(),
      setSubmissionCallback: vi.fn(),
    });

    localUseCase.show({
      bCase: { caseId: 'c1', assignments: [], leadTrialAttorney: leadAttorney },
      callback: vi.fn(),
    } as never);

    expect(localSetCheckListValues).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: leadAttorney.id, name: leadAttorney.name }),
      ]),
    );
  });

  test('show should not duplicate attorney who is both in assignments and leadTrialAttorney', () => {
    const attorney = { id: 'att-1', name: 'Attorney One' };
    const localSetCheckListValues = vi.fn();
    const localUseCase = buildLocalUseCase({
      setBCase: vi.fn(),
      setCheckListValues: localSetCheckListValues,
      setPreviouslySelectedList: vi.fn(),
      setSubmissionCallback: vi.fn(),
    });

    localUseCase.show({
      bCase: {
        caseId: 'c1',
        assignments: [{ userId: attorney.id, name: attorney.name }],
        leadTrialAttorney: attorney,
      },
      callback: vi.fn(),
    } as never);

    const calledWith = localSetCheckListValues.mock.calls[0][0];
    expect(calledWith.filter((a: { id: string }) => a.id === attorney.id)).toHaveLength(1);
  });

  test('submitValues should post to both TrialAttorney and LeadTrialAttorney roles', async () => {
    const postSpy = vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({} as never);
    const leadAttorney = { id: 'lead-1', name: 'Lead Attorney' };
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', officeCode: 'OFF', assignments: [] },
      checkListValues: [leadAttorney],
      attorneyList: [leadAttorney],
      submissionCallback: vi.fn(),
      setCheckListValues: vi.fn(),
      setIsUpdatingAssignment: vi.fn(),
    });

    await localUseCase.submitValues(vi.fn(), leadAttorney);

    expect(postSpy).toHaveBeenCalledTimes(2);
    expect(postSpy).toHaveBeenCalledWith(expect.objectContaining({ role: 'TrialAttorney' }));
    expect(postSpy).toHaveBeenCalledWith(expect.objectContaining({ role: 'LeadTrialAttorney' }));
  });

  test('submitValues should roll back TrialAttorney assignments when the LeadTrialAttorney call fails', async () => {
    const leadAttorney = { id: 'lead-1', name: 'Lead Attorney' };
    const previousAssignment = { userId: 'att-prev', name: 'Previous Attorney' };
    const postSpy = vi
      .spyOn(Api2, 'postStaffAssignments')
      .mockResolvedValueOnce({} as never) // TrialAttorney succeeds
      .mockRejectedValueOnce(new Error('Lead API error')) // LeadTrialAttorney fails
      .mockResolvedValueOnce({} as never); // rollback succeeds
    const mockSubmissionCallback = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', officeCode: 'OFF', assignments: [previousAssignment] },
      checkListValues: [leadAttorney],
      attorneyList: [leadAttorney],
      submissionCallback: mockSubmissionCallback,
      setCheckListValues: vi.fn(),
      setIsUpdatingAssignment: vi.fn(),
    });

    await localUseCase.submitValues(vi.fn(), leadAttorney);

    expect(postSpy).toHaveBeenCalledTimes(3);
    expect(postSpy).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        role: 'TrialAttorney',
        attorneyList: [{ id: previousAssignment.userId, name: previousAssignment.name }],
      }),
    );
    expect(mockSubmissionCallback).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'error' }),
    );
  });

  test('submitValues should include leadTrialAttorney in the success callback', async () => {
    vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({} as never);
    const leadAttorney = { id: 'lead-1', name: 'Lead Attorney' };
    const mockSubmissionCallback = vi.fn();
    const localUseCase = buildLocalUseCase({
      bCase: { caseId: 'c1', officeCode: 'OFF', assignments: [] },
      checkListValues: [leadAttorney],
      attorneyList: [leadAttorney],
      submissionCallback: mockSubmissionCallback,
      setCheckListValues: vi.fn(),
      setIsUpdatingAssignment: vi.fn(),
    });

    await localUseCase.submitValues(vi.fn(), leadAttorney);

    expect(mockSubmissionCallback).toHaveBeenCalledWith(
      expect.objectContaining({ leadTrialAttorney: leadAttorney, status: 'success' }),
    );
  });

  test('show should deduplicate assignments with the same userId', () => {
    const duplicateAssignment = { userId: 'att-1', name: 'Attorney One' };
    const localSetCheckListValues = vi.fn();
    const localUseCase = buildLocalUseCase({
      setBCase: vi.fn(),
      setCheckListValues: localSetCheckListValues,
      setPreviouslySelectedList: vi.fn(),
      setSubmissionCallback: vi.fn(),
    });

    localUseCase.show({
      bCase: {
        caseId: 'c1',
        assignments: [duplicateAssignment, duplicateAssignment],
      },
      callback: vi.fn(),
    } as never);

    const calledWith = localSetCheckListValues.mock.calls[0][0];
    expect(calledWith.filter((a: { id: string }) => a.id === 'att-1')).toHaveLength(1);
  });

  test('show should call setSubmissionCallback when a callback is provided', () => {
    const mockCallback = vi.fn();
    const localSetSubmissionCallback = vi.fn();
    const localUseCase = buildLocalUseCase({
      setBCase: vi.fn(),
      setCheckListValues: vi.fn(),
      setPreviouslySelectedList: vi.fn(),
      setSubmissionCallback: localSetSubmissionCallback,
    });
    localUseCase.show({
      bCase: { caseId: 'c1', assignments: [{ userId: 'u1', name: 'Alice' }] },
      callback: mockCallback,
    } as never);
    expect(localSetSubmissionCallback).toHaveBeenCalled();
  });

  test('show should open the modal without populating the checklist when no props are supplied', () => {
    const mockShow = vi.fn();
    const localControls: AssignAttorneyModalControls = {
      ...mockControls,
      modalRef: {
        current: { ...mockControls.modalRef.current, show: mockShow },
      } as React.RefObject<ModalRefType | null>,
    };
    const localSetBCase = vi.fn();
    const localSetCheckListValues = vi.fn();
    const localStore = {
      ...mockStore,
      setBCase: localSetBCase,
      setCheckListValues: localSetCheckListValues,
    };
    const localUseCase = assignAttorneyModalUseCase(localStore, localControls);

    localUseCase.show(undefined);

    expect(localSetBCase).not.toHaveBeenCalled();
    expect(localSetCheckListValues).not.toHaveBeenCalled();
    expect(mockShow).toHaveBeenCalledWith({ openModalButtonRef: undefined });
  });
});

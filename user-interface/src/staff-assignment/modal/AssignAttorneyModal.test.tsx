import { render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import type { MockInstance } from 'vitest';
import { AssignAttorneyModalProps, AssignAttorneyModalRef } from './assignAttorneyModal.types';
import React, { act } from 'react';
import MockData from '@common/cams/test-utilities/mock-data';
import { CaseBasics } from '@common/cams/cases';
import { CaseAssignment } from '@common/cams/assignments';
import OpenModalButton from '@/lib/components/uswds/modal/OpenModalButton';
import { AttorneyUser, CamsUserReference } from '@common/cams/users';
import { ResponseBody } from '@common/api/response';
import TestingUtilities, { CamsUserEvent } from '@/lib/testing/testing-utilities';
import Api2 from '@/lib/models/api2';
import { REGION_02_GROUP_NY } from '@common/cams/test-utilities/mock-user';
import AssignAttorneyModal from './AssignAttorneyModal';

const offices = [REGION_02_GROUP_NY!];
const susan = MockData.getAttorneyUser({ name: 'Susan Arbeit', offices });
const mark = MockData.getAttorneyUser({ name: 'Mark Bruh', offices });
const shara = MockData.getAttorneyUser({ name: 'Shara Cornell', offices });
const brian = MockData.getAttorneyUser({ name: 'Brian Masumoto', offices });
const joe = MockData.getAttorneyUser({ name: 'Joe Cornell', offices });
const bob = MockData.getAttorneyUser({ name: 'Bob Cornell', offices });
const frank = MockData.getAttorneyUser({ name: 'Frank Cornell', offices });
const sally = MockData.getAttorneyUser({ name: 'Sally Cornell', offices });
const may = MockData.getAttorneyUser({ name: 'May Cornell', offices });
const mobnext = MockData.getAttorneyUser({ name: 'Mobnext Cornell', offices });
const attorneyList = [susan, mark, shara, brian, joe, bob, frank, sally, may, mobnext];
// Still assigned to the case, but no longer a Trial Attorney permission holder, so absent from attorneyList.
const retired = MockData.getAttorneyUser({ name: 'Retired Attorney', offices });

const modalId = 'some-modal-id';

describe('Test Assign Attorney Modal Component', () => {
  let callback = vi.fn();
  let userEvent: CamsUserEvent;

  const attorneyListResponse: ResponseBody<AttorneyUser[]> = {
    meta: { self: 'self-url' },
    data: attorneyList,
  };

  function renderWithProps(
    modalRef: React.RefObject<AssignAttorneyModalRef | null>,
    props: Partial<AssignAttorneyModalProps> = {},
  ) {
    const defaults: AssignAttorneyModalProps = {
      modalId,
      assignmentChangeCallback: vi.fn(),
    };

    const propsToRender: AssignAttorneyModalProps = {
      ...defaults,
      ...props,
    };

    render(
      <React.StrictMode>
        <BrowserRouter>
          <>
            <OpenModalButton modalId={propsToRender.modalId} modalRef={modalRef}>
              Open Modal
            </OpenModalButton>
            <AssignAttorneyModal {...propsToRender} ref={modalRef}></AssignAttorneyModal>
          </>
        </BrowserRouter>
      </React.StrictMode>,
    );
  }

  beforeEach(() => {
    vi.spyOn(Api2, 'getOfficeAttorneys').mockResolvedValue(attorneyListResponse);
    callback = vi.fn();
    userEvent = TestingUtilities.setupUserEvent();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('Should show that attorneys are loading until the office attorneys arrive', async () => {
    let respond: (response: ResponseBody<AttorneyUser[]>) => void = () => {};
    vi.spyOn(Api2, 'getOfficeAttorneys').mockReturnValue(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );
    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef);

    act(() => modalRef.current?.show({ bCase: MockData.getCaseBasics(), callback }));

    expect(await screen.findByText('Loading attorneys...')).toBeVisible();

    await act(async () => respond(attorneyListResponse));

    expect(screen.queryByText('Loading attorneys...')).not.toBeInTheDocument();
    expect(screen.getByText(susan.name)).toBeInTheDocument();
  });

  test('Should enable the submit button if changes are selected, otherwise disabled if no change.', async () => {
    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef);

    const bCase: CaseBasics = MockData.getCaseBasics({
      override: {
        caseId: '081-23-00001',
        caseTitle: 'Test Case',
        dateFiled: '2024-01-01',
      },
    });
    bCase.assignments = [];

    act(() =>
      modalRef.current?.show({
        bCase,
        callback,
      }),
    );

    const button = screen.getByTestId('open-modal-button');
    const modal = screen.getByTestId(`modal-${modalId}`);
    const submitButton = screen.getByTestId(`button-${modalId}-submit-button`);

    await userEvent.click(button);

    await waitFor(() => {
      expect(modal).toHaveClass('is-visible');
      expect(submitButton).toBeDisabled();
    });

    // Attorneys are sorted alphabetically: Bob, Brian, Frank, Joe, Mark, May, Mobnext, Sally, Shara, Susan
    // Selecting Brian (index 1 after sort)
    const sortedAttorneys = [...attorneyList].sort((a, b) => a.name.localeCompare(b.name));
    const checkbox1 = await TestingUtilities.selectCheckbox(
      `attorney-${sortedAttorneys[1].id}-checkbox`,
    );

    await waitFor(() => {
      expect(checkbox1).toBeChecked();
      expect(submitButton).toBeEnabled();
    });

    const checkbox2 = await TestingUtilities.selectCheckbox(
      `attorney-${sortedAttorneys[2].id}-checkbox`,
    );

    await waitFor(() => {
      expect(checkbox2).toBeChecked();
      expect(submitButton).toBeEnabled();
    });

    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[1].id}-checkbox`);

    await waitFor(() => {
      expect(checkbox1).not.toBeChecked();
      expect(submitButton).toBeEnabled();
    });

    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[2].id}-checkbox`);

    await waitFor(() => {
      expect(checkbox2).not.toBeChecked();
      expect(submitButton).toBeDisabled();
    });
  });

  test('Should call POST with list of attorneys when assign button is clicked and call callback with expected data.', async () => {
    const assignmentChangeCallback = vi.fn();
    const postSpy = vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({
      data: undefined,
    });
    const mockCase = MockData.getCaseBasics({
      override: {
        caseId: '081-23-00001',
        caseTitle: 'Test Case',
        dateFiled: '2024-01-01',
      },
    });

    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef, { assignmentChangeCallback });

    act(() =>
      modalRef.current?.show({
        callback,
        bCase: mockCase,
      }),
    );
    const button = screen.getByTestId('open-modal-button');
    const modal = screen.getByTestId(`modal-${modalId}`);

    const submitButton = screen.getByTestId(`button-${modalId}-submit-button`);
    await userEvent.click(button);

    await waitFor(() => {
      expect(modal).toHaveClass('is-visible');
    });

    const sortedAttorneys = [...attorneyList].sort((a, b) => {
      if (a.name < b.name) {
        return -1;
      }
      if (a.name > b.name) {
        return 1;
      }
      return 0;
    });

    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[1].id}-checkbox`);
    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[2].id}-checkbox`);
    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[3].id}-checkbox`);
    await userEvent.click(submitButton);

    const expectedAttorneys = sortedAttorneys.slice(1, 4).map((attorney) => {
      return { id: attorney.id, name: attorney.name };
    });

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          attorneyList: expectedAttorneys,
          caseId: '081-23-00001',
          role: 'TrialAttorney',
        }),
      );
    });

    await waitFor(() => {
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          bCase: mockCase,
          selectedAttorneyList: expectedAttorneys,
          previouslySelectedList: [],
          status: 'success',
          apiResult: {},
        }),
      );
    });

    await waitFor(() => {
      expect(assignmentChangeCallback).toHaveBeenCalledWith(expectedAttorneys);
    });
  });

  test('should show and hide from the imperative api', async () => {
    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef);

    act(() =>
      modalRef.current?.show({
        callback,
        bCase: MockData.getCaseBasics({
          override: {
            caseId: '081-23-00001',
            caseTitle: 'Test Case',
            dateFiled: '2024-01-01',
          },
        }),
      }),
    );

    const modal = screen.getByTestId(`modal-${modalId}`);
    await waitFor(() => {
      expect(modal).toHaveClass('is-visible');
    });

    act(() => modalRef.current?.hide());
    await waitFor(() => {
      expect(modal).not.toHaveClass('is-visible');
    });
  });

  test('should call callback with error information if API caseAssignments POST returns error', async () => {
    const error = new Error('API Rejection');
    vi.spyOn(Api2, 'postStaffAssignments').mockRejectedValue(error);

    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef, {});

    act(() =>
      modalRef.current?.show({
        callback,
        bCase: MockData.getCaseBasics({
          override: {
            caseId: '081-23-00001',
            caseTitle: 'Test Case',
            dateFiled: '2024-01-01',
          },
        }),
      }),
    );
    const modal = screen.getByTestId(`modal-${modalId}`);

    const submitButton = screen.getByTestId(`button-${modalId}-submit-button`);

    await waitFor(() => {
      expect(modal).toHaveClass('is-visible');
    });

    const sortedAttorneys = [...attorneyList].sort((a, b) => a.name.localeCompare(b.name));
    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[1].id}-checkbox`);
    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[2].id}-checkbox`);
    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[3].id}-checkbox`);
    await userEvent.click(submitButton);

    await waitFor(() => {
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          apiResult: error,
          status: 'error',
        }),
      );
    });
  });

  test('should post LeadTrialAttorney assignment when submitting', async () => {
    const postSpy = vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({ data: undefined });
    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef);

    const bCase: CaseBasics = MockData.getCaseBasics({
      override: { caseId: '081-23-00003', caseTitle: 'Test Case', dateFiled: '2024-01-01' },
    });
    bCase.assignments = [];

    act(() => modalRef.current?.show({ bCase, callback }));
    await userEvent.click(screen.getByTestId('open-modal-button'));

    await waitFor(() => expect(screen.getByTestId(`modal-${modalId}`)).toHaveClass('is-visible'));

    const sortedAttorneys = [...attorneyList].sort((a, b) => a.name.localeCompare(b.name));
    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[0].id}-checkbox`);

    const submitButton = screen.getByTestId(`button-${modalId}-submit-button`);
    await waitFor(() => expect(submitButton).toBeEnabled());
    await userEvent.click(submitButton);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(expect.objectContaining({ role: 'LeadTrialAttorney' }));
    });
  });

  test('should pre-check and enable submit when bCase has leadTrialAttorney', async () => {
    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef);

    const sortedAttorneys = [...attorneyList].sort((a, b) => a.name.localeCompare(b.name));
    const preSelectedAttorney = sortedAttorneys[0];

    const bCase: CaseBasics = MockData.getCaseBasics({
      override: { caseId: '081-23-00004', caseTitle: 'Test Case', dateFiled: '2024-01-01' },
    });
    bCase.assignments = [];
    bCase.leadTrialAttorney = { id: preSelectedAttorney.id, name: preSelectedAttorney.name };

    act(() => modalRef.current?.show({ bCase, callback }));
    await userEvent.click(screen.getByTestId('open-modal-button'));

    const submitButton = screen.getByTestId(`button-${modalId}-submit-button`);
    await waitFor(() => expect(submitButton).toBeEnabled());

    await waitFor(() => {
      const checkbox = screen.getByTestId(`checkbox-attorney-${preSelectedAttorney.id}-checkbox`);
      expect(checkbox).toBeChecked();
    });
  });

  test('should enable submit when lead attorney is selected from dropdown with multiple attorneys checked', async () => {
    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef);

    const bCase: CaseBasics = MockData.getCaseBasics({
      override: { caseId: '081-23-00006', caseTitle: 'Test Case', dateFiled: '2024-01-01' },
    });
    bCase.assignments = [];

    act(() => modalRef.current?.show({ bCase, callback }));
    await userEvent.click(screen.getByTestId('open-modal-button'));

    const submitButton = screen.getByTestId(`button-${modalId}-submit-button`);
    const sortedAttorneys = [...attorneyList].sort((a, b) => a.name.localeCompare(b.name));

    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[0].id}-checkbox`);
    await TestingUtilities.selectCheckbox(`attorney-${sortedAttorneys[1].id}-checkbox`);

    const leadSelect = screen.getByLabelText('Lead Trial Attorney');
    await userEvent.selectOptions(leadSelect, '');
    await waitFor(() => expect(submitButton).toBeDisabled());

    await userEvent.selectOptions(leadSelect, sortedAttorneys[0].id);
    await waitFor(() => expect(submitButton).toBeEnabled());
  });

  describe('current assignees missing from the office attorney list', () => {
    // Opens the modal for a case with the given assignments and waits for the office list to load.
    // Returns the spy on the staff assignment POST, which is stubbed for every test in this block.
    async function openModalWithAssignments(assignments: CaseAssignment[]) {
      const postSpy = vi.spyOn(Api2, 'postStaffAssignments').mockResolvedValue({ data: undefined });
      const modalRef = React.createRef<AssignAttorneyModalRef>();
      renderWithProps(modalRef);

      const bCase: CaseBasics = MockData.getCaseBasics({
        override: { caseId: '081-23-00007', caseTitle: 'Test Case', dateFiled: '2024-01-01' },
      });
      bCase.assignments = assignments;

      act(() => modalRef.current?.show({ bCase, callback }));
      await userEvent.click(screen.getByTestId('open-modal-button'));
      await waitFor(() => expect(screen.getByTestId(`modal-${modalId}`)).toHaveClass('is-visible'));
      await screen.findByTestId(`checkbox-attorney-${retired.id}-checkbox`);
      return postSpy;
    }

    async function submitAndExpectPost(postSpy: MockInstance, attorneyList: CamsUserReference[]) {
      const submitButton = screen.getByTestId(`button-${modalId}-submit-button`);
      await waitFor(() => expect(submitButton).toBeEnabled());
      await userEvent.click(submitButton);

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          expect.objectContaining({ role: 'TrialAttorney', attorneyList }),
        );
      });
    }

    const retiredAssignment = MockData.getAttorneyAssignment({
      userId: retired.id,
      name: retired.name,
    });

    test('should list a retained assignee as checked', async () => {
      await openModalWithAssignments([retiredAssignment]);

      expect(screen.getByTestId(`checkbox-attorney-${retired.id}-checkbox`)).toBeChecked();
    });

    test('should mark a retained assignee as not eligible', async () => {
      await openModalWithAssignments([retiredAssignment]);

      expect(screen.getByTestId(`tag-attorney-${retired.id}-ineligible-tag`)).toHaveTextContent(
        'Not eligible',
      );
    });

    test('should not mark an eligible assignee as not eligible', async () => {
      const keptAssignment = MockData.getAttorneyAssignment({ userId: susan.id, name: susan.name });
      await openModalWithAssignments([retiredAssignment, keptAssignment]);

      expect(
        screen.queryByTestId(`tag-attorney-${susan.id}-ineligible-tag`),
      ).not.toBeInTheDocument();
    });

    test('should keep a retained assignee selectable as lead trial attorney', async () => {
      const postSpy = await openModalWithAssignments([retiredAssignment]);

      const leadSelect = screen.getByTestId('lead-trial-attorney-select');
      await userEvent.selectOptions(leadSelect, retired.id);

      expect(leadSelect).toHaveValue(retired.id);
      expect(screen.getByTestId(`button-${modalId}-submit-button`)).toBeEnabled();
      expect(postSpy).not.toHaveBeenCalled();
    });

    test('should post a retained assignee who remains checked', async () => {
      const postSpy = await openModalWithAssignments([retiredAssignment]);

      await submitAndExpectPost(postSpy, [{ id: retired.id, name: retired.name }]);
    });

    test('should tell the manager the list is incomplete when the fetch fails with a retained assignee', async () => {
      vi.spyOn(Api2, 'getOfficeAttorneys').mockRejectedValue(new Error('API Rejection'));
      const alertSpy = TestingUtilities.spyOnGlobalAlert();

      await openModalWithAssignments([retiredAssignment]);

      await waitFor(() =>
        expect(alertSpy.error).toHaveBeenCalledWith(
          'Unable to load the attorney list. Only attorneys currently assigned to this case are shown.',
        ),
      );
      expect(screen.getByTestId(`checkbox-attorney-${retired.id}-checkbox`)).toBeChecked();
      expect(
        screen.queryByTestId(`tag-attorney-${retired.id}-ineligible-tag`),
      ).not.toBeInTheDocument();
    });

    test('should remove a retained assignee from the posted list when unchecked', async () => {
      const kept = susan;
      const keptAssignment = MockData.getAttorneyAssignment({ userId: kept.id, name: kept.name });
      const postSpy = await openModalWithAssignments([retiredAssignment, keptAssignment]);

      const retiredCheckbox = screen.getByTestId(`checkbox-attorney-${retired.id}-checkbox`);
      expect(retiredCheckbox).toBeChecked();
      await TestingUtilities.selectCheckbox(`attorney-${retired.id}-checkbox`);
      expect(retiredCheckbox).not.toBeChecked();

      await submitAndExpectPost(postSpy, [{ id: kept.id, name: kept.name }]);
    });
  });

  test('should display error alert when call to getAttorneys throws an error', async () => {
    const error = new Error('API Rejection');
    vi.spyOn(Api2, 'getOfficeAttorneys').mockRejectedValue(error);
    const alertSpy = TestingUtilities.spyOnGlobalAlert();

    const modalRef = React.createRef<AssignAttorneyModalRef>();
    renderWithProps(modalRef, {});

    act(() =>
      modalRef.current?.show({
        callback,
        bCase: MockData.getCaseBasics({
          override: {
            caseId: '081-23-00001',
            caseTitle: 'Test Case',
            dateFiled: '2024-01-01',
          },
        }),
      }),
    );

    await waitFor(() => {
      expect(alertSpy.error).toHaveBeenCalledWith('Unable to load the attorney list.');
    });
  });
});

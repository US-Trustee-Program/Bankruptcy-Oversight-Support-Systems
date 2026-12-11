import { AttorneyUser, CamsUserReference } from '@common/cams/users';
import Api2 from '@/lib/models/api2';
import { ResponseBody } from '@common/api/response';
import { CamsRole, AssignableRole } from '@common/cams/roles';
import { getCamsUserReference } from '@common/cams/session';
import {
  AssignAttorneyModalStore,
  AssignAttorneyModalControls,
  AssignAttorneyModalUseCase,
  AssignAttorneyModalOpenProps,
  AttorneyListEntry,
} from './assignAttorneyModal.types';

const ATTORNEY_LIST_LOAD_ERROR_MESSAGE = 'Unable to load the attorney list.';
const ATTORNEY_LIST_INCOMPLETE_MESSAGE = `${ATTORNEY_LIST_LOAD_ERROR_MESSAGE} Only attorneys currently assigned to this case are shown.`;

function buildInitialAttorneyChecklist(
  bCase: AssignAttorneyModalOpenProps['bCase'],
): AttorneyUser[] {
  const attorneys: AttorneyUser[] = [];
  // A userId uniquely identifies a person — duplicate entries for the same userId
  // represent the same attorney (e.g. assigned under multiple roles) and are intentionally
  // collapsed to a single checklist entry. The first occurrence's name is used.
  const seen = new Set<string>();
  bCase.assignments?.forEach((assignment) => {
    if (!seen.has(assignment.userId)) {
      seen.add(assignment.userId);
      attorneys.push({ id: assignment.userId, name: assignment.name } as AttorneyUser);
    }
  });
  const lta = bCase.leadTrialAttorney;
  if (lta && !attorneys.find((a) => a.id === lta.id)) {
    attorneys.push({ id: lta.id, name: lta.name } as AttorneyUser);
  }
  return attorneys;
}

// Removing a user's Trial Attorney permission does not revoke their existing case assignments,
// so the office attorney list may omit current assignees. Keep them listed (and therefore
// submittable) so that only an explicit uncheck removes them from the case. They are marked
// ineligible only when the list loaded; after a failed fetch their eligibility is unknown.
function withRetainedAssignees(
  fetched: AttorneyUser[],
  bCase: AssignAttorneyModalOpenProps['bCase'],
  fetchSucceeded: boolean,
): AttorneyListEntry[] {
  const listedIds = new Set(fetched.map((attorney) => attorney.id));
  const retained: AttorneyListEntry[] = [];
  bCase.assignments?.forEach((assignment) => {
    if (!listedIds.has(assignment.userId)) {
      listedIds.add(assignment.userId);
      const entry = { id: assignment.userId, name: assignment.name } as AttorneyListEntry;
      retained.push(fetchSucceeded ? { ...entry, isIneligible: true } : entry);
    }
  });
  return [...fetched, ...retained];
}

const assignAttorneyModalUseCase = (
  store: AssignAttorneyModalStore,
  controls: AssignAttorneyModalControls,
): AssignAttorneyModalUseCase => {
  const uiActions = {
    handleFocus: (event: React.FocusEvent<HTMLElement>) => {
      if (controls.tableContainerRef?.current && event.target instanceof HTMLInputElement) {
        // Get the position of the focused input element
        const inputRect = event.target.getBoundingClientRect();
        const divRect = controls.tableContainerRef.current.getBoundingClientRect();

        // Check if the input element is below the visible area
        if (inputRect.bottom > divRect.bottom + controls.tableContainerRef.current.scrollTop) {
          // Scroll the div to bring the input element into view
          controls.tableContainerRef.current.scrollTop += inputRect.bottom - divRect.bottom + 10;
        } else if (inputRect.top < divRect.top + controls.tableContainerRef.current.scrollTop) {
          // Check if the input element is above the visible area
          // Scroll the div to bring the input element into view
          //tableContainer.current.scrollTop -= divRect.top - inputRect.top;
          controls.tableContainerRef.current.scrollTop -= inputRect.top;
        }
      }
    },

    handleTab: (ev: React.KeyboardEvent, isVisible: boolean, modalId: string) => {
      if (
        ev.key == 'Tab' &&
        !ev.shiftKey &&
        isVisible &&
        (ev.target as Element).classList.contains('usa-modal__close')
      ) {
        const attorneyList = document.getElementById(`${modalId}-description`);
        if (attorneyList) {
          (attorneyList as HTMLElement).focus();
        }
      }
    },
  };

  const apiActions = {
    fetchAttorneys: async () => {
      if (!store.bCase) {
        return;
      }
      const bCase = store.bCase;
      let fetched: AttorneyUser[] = [];
      let fetchSucceeded = false;
      // Fetched when the modal opens, so show that the list is loading rather than empty.
      store.setIsLoadingAttorneys(true);
      try {
        const response = await Api2.getOfficeAttorneys(bCase.officeCode ?? '');
        fetched = (response as ResponseBody<AttorneyUser[]>).data;
        fetchSucceeded = true;
      } catch {
        // Only the retained current assignees are listed after a failure, so say the list is incomplete.
        store.setGlobalAlertError(
          bCase.assignments?.length
            ? ATTORNEY_LIST_INCOMPLETE_MESSAGE
            : ATTORNEY_LIST_LOAD_ERROR_MESSAGE,
        );
      } finally {
        store.setAttorneyList(withRetainedAssignees(fetched, bCase, fetchSucceeded));
        store.setIsLoadingAttorneys(false);
      }
    },

    submitValues: async (
      assignmentChangeCallback: (val: CamsUserReference[]) => void,
      leadTrialAttorney: CamsUserReference,
    ) => {
      if (!store.bCase) {
        throw Error('No bankruptcy case was supplied. Can not set attorneys without a case.');
      }
      let finalAttorneyList: CamsUserReference[] = [];

      controls.modalRef.current?.buttons?.current?.disableSubmitButton(true);

      const ids = store.checkListValues.map((item) => item.id);
      finalAttorneyList = store.attorneyList
        .filter((attorney) => ids.includes(attorney.id))
        .map((attorney) => {
          return getCamsUserReference(attorney);
        });

      // send attorney IDs to API
      store.setIsUpdatingAssignment(true);

      try {
        await Api2.postStaffAssignments({
          caseId: store.bCase?.caseId,
          attorneyList: finalAttorneyList,
          role: CamsRole.TrialAttorney,
        });
        try {
          await Api2.postStaffAssignments({
            caseId: store.bCase?.caseId,
            attorneyList: [leadTrialAttorney],
            role: AssignableRole.LeadTrialAttorney,
          });
        } catch (leadError) {
          const rollbackList: CamsUserReference[] = (store.bCase.assignments ?? []).map((a) => ({
            id: a.userId,
            name: a.name,
          }));
          await Api2.postStaffAssignments({
            caseId: store.bCase.caseId,
            attorneyList: rollbackList,
            role: CamsRole.TrialAttorney,
          });
          throw leadError;
        }
        if (store.submissionCallback) {
          store.submissionCallback({
            bCase: store.bCase,
            selectedAttorneyList: finalAttorneyList,
            leadTrialAttorney: leadTrialAttorney,
            previouslySelectedList: store.previouslySelectedList,
            status: 'success',
            apiResult: {},
          });
          assignmentChangeCallback(finalAttorneyList);
        }
        store.setCheckListValues([]);
        store.setIsUpdatingAssignment(false);
      } catch (e) {
        if (store.submissionCallback) {
          store.submissionCallback({
            bCase: store.bCase,
            selectedAttorneyList: finalAttorneyList,
            leadTrialAttorney: leadTrialAttorney,
            previouslySelectedList: store.previouslySelectedList,
            status: 'error',
            apiResult: e as Error,
          });
        }
        store.setCheckListValues([]);
        store.setIsUpdatingAssignment(false);
      }
    },
  };

  const checkListActions = {
    attorneyIsInCheckList: (attorney: AttorneyUser): boolean => {
      const result = store.checkListValues.find((theAttorney) => theAttorney.id === attorney.id);
      return result !== undefined;
    },

    updateCheckList: (ev: React.ChangeEvent<HTMLInputElement>, attorney: AttorneyUser) => {
      if (!store.bCase) {
        throw Error('No bankruptcy case was supplied. Can not update checklist without a case.');
      }
      let localCheckListValues = [...store.checkListValues];
      if (ev.target.checked && !checkListActions.attorneyIsInCheckList(attorney)) {
        localCheckListValues.push(attorney);
      } else if (!ev.target.checked && checkListActions.attorneyIsInCheckList(attorney)) {
        localCheckListValues = store.checkListValues.filter(
          (theAttorney) => theAttorney.id !== attorney.id,
        );
      }
      store.setCheckListValues(localCheckListValues);
    },

    sortAttorneys: (a: AttorneyUser, b: AttorneyUser) => {
      if (a.name < b.name) {
        return -1;
      }
      if (a.name > b.name) {
        return 1;
      }
      return 0;
    },
  };

  const cancelModal = () => {
    store.setCheckListValues([]);
  };

  const hide = () => {
    if (controls.modalRef.current?.hide) {
      controls.modalRef.current?.hide();
    }
  };

  const show = (showProps: AssignAttorneyModalOpenProps | undefined) => {
    if (showProps && showProps.bCase) {
      store.setBCase(showProps.bCase);
      const attorneys = buildInitialAttorneyChecklist(showProps.bCase);
      store.setCheckListValues(attorneys);
      store.setPreviouslySelectedList(attorneys);
      if (showProps.callback) {
        store.setSubmissionCallback(() => showProps.callback);
      }
    }
    if (controls.modalRef.current?.show) {
      const showOptions = {
        openModalButtonRef: showProps?.openModalButtonRef ?? undefined,
      };
      controls.modalRef.current?.show(showOptions);
    }
  };

  return {
    ...uiActions,
    ...apiActions,
    ...checkListActions,
    cancelModal,
    hide,
    show,
  };
};

export default assignAttorneyModalUseCase;

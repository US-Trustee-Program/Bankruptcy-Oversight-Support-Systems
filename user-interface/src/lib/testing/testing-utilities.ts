/* eslint-disable @typescript-eslint/no-explicit-any */
import { CamsRoleType } from '@common/cams/roles';
import MockData from '@common/cams/test-utilities/mock-data';
import LocalStorage from '../utils/local-storage';
import { GlobalAlertRef } from '../components/cams/GlobalAlert/GlobalAlert';
import * as globalAlertHook from '@/lib/hooks/UseGlobalAlert';
import { CamsUser } from '@common/cams/users';
import * as UseStateModule from '@/lib/hooks/UseState';
import { act, waitFor, fireEvent, screen } from '@testing-library/react';
import userEvent, { UserEvent } from '@testing-library/user-event';
import { delay } from '@common/delay';

export type CamsUserEvent = Omit<UserEvent, 'setup'>;

async function nonReactWaitFor(
  condition: () => boolean,
  timeout = 5000,
  interval = 50,
): Promise<void> {
  const startTime = Date.now();

  return new Promise((resolve, reject) => {
    const checkCondition = () => {
      if (condition()) {
        resolve();
      } else if (Date.now() - startTime >= timeout) {
        reject(new Error('waitFor timed out'));
      } else {
        delay(interval, checkCondition);
      }
    };

    checkCondition();
  });
}

function setUser(override: Partial<CamsUser> = {}) {
  const user = MockData.getCamsUser(override);
  LocalStorage.setSession(MockData.getCamsSession({ user }));
  return user;
}

function setUserWithRoles(roles: CamsRoleType[]) {
  const user = MockData.getCamsUser({ roles });
  LocalStorage.setSession(MockData.getCamsSession({ user }));
  return user;
}

function spyOnGlobalAlert() {
  const hookFunctions: GlobalAlertRef = {
    show: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    success: vi.fn(),
  };
  vi.spyOn(globalAlertHook, 'useGlobalAlert').mockReturnValue(hookFunctions);
  return hookFunctions;
}

const useStateMock: any = (initialValue: any) => {
  // Credit: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Set#implementing_basic_set_operations
  function difference(setA: Set<string>, setB: Set<string>) {
    const _difference = new Set(setA);
    for (const elem of setB) {
      _difference.delete(elem);
    }
    return _difference as Set<string>;
  }

  let value = typeof initialValue === 'object' ? { ...initialValue } : initialValue;
  return [
    value,
    <T = any>(newValue: T) => {
      if (typeof value === 'object') {
        const existingKeys = new Set([...Object.keys(value)]);
        const newKeys = new Set([...Object.keys(value)]);
        difference(existingKeys, newKeys).forEach((key) => {
          delete value[key];
        });
        Object.keys(newValue as object).forEach((key) => {
          value[key] = (newValue as Record<string, any>)[key];
        });
      } else {
        value = newValue;
      }
    },
  ];
};

function spyOnUseState() {
  return vi.spyOn(UseStateModule, 'useState').mockImplementation(useStateMock);
}

async function selectCheckbox(id: string) {
  const checkbox = document.querySelector(`#checkbox-${id}`);
  if (checkbox) {
    const checkboxLabelButton = document.querySelector(`#checkbox-${id}-click-target`);
    if (checkboxLabelButton) {
      await userEvent.click(checkboxLabelButton);
    }
  }
  return checkbox;
}

function selectRadio(id: string) {
  const radio = document.querySelector(`#radio-${id}`);
  if (radio) {
    const radioLabelButton = document.querySelector(`#radio-${id}-click-target`);
    if (radioLabelButton) {
      fireEvent.click(radioLabelButton);
    }
  }
  return radio;
}

async function clearComboBoxSelection(id: string) {
  const clearButton = document.querySelector(`#${id}-clear-all`);
  if (clearButton) {
    await userEvent.click(clearButton);
  } else {
    throw new Error(`Clear button not found for ComboBox with id: ${id}`);
  }
}

async function toggleComboBoxItemSelection(id: string, itemIndex: number = 0, selected = true) {
  // Wait for the ComboBox container to be available
  await vi.waitFor(() => {
    const itemListContainer = document.querySelector(`#${id}-item-list-container`);
    expect(itemListContainer).not.toBeNull();
  });

  const itemListContainer = document.querySelector(`#${id}-item-list-container`);
  if (!itemListContainer!.classList.contains('expanded')) {
    const expandButton = document.querySelector(`#${id}-expand`);
    if (!expandButton) {
      throw new Error(`Expand button not found for ComboBox with id: ${id}`);
    }
    await userEvent.click(expandButton);
  }

  const testId = `${id}-option-item-${itemIndex}`;

  await vi.waitFor(() => {
    expect(screen.getByTestId(testId)).toBeVisible();
  });

  const listItem = screen.getByTestId(testId);
  const itemLabel = listItem.textContent ?? '';

  await userEvent.click(listItem);
  // Whether this ComboBox is single- or multi-select isn't known up front, and which
  // final state applies isn't reliable to snapshot mid-transition (the combo-box-input
  // update and the dropdown-closing/'selected'-class update don't necessarily land in
  // the same tick) -- so wait for EITHER definitive end state on every retry, rather
  // than picking a branch from a possibly-still-settling snapshot and asserting deeper
  // into it. Picking the wrong branch early made this helper flaky under slower CI
  // runners: it could observe a single-select ComboBox mid-update, assume multi-select,
  // and spin until timeout asserting a 'selected' class that single-select never sets.
  await waitFor(() => {
    const input = document.querySelector(`#${id}-combo-box-input`) as HTMLInputElement | null;
    const singleSelectDone = selected ? input?.value === itemLabel : input?.value === '';

    const currentItem = document.querySelector(`[data-testid="${testId}"]`);
    const multiSelectDone =
      currentItem !== null &&
      (selected
        ? currentItem.classList.contains('selected')
        : !currentItem.classList.contains('selected'));

    expect(singleSelectDone || multiSelectDone).toBe(true);
  });
  // A single-select pick refocuses the ComboBox input in a requestAnimationFrame. Let that
  // frame run before returning, or it can steal focus from whatever the caller types next.
  await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
}

async function waitForDocumentBody() {
  await waitFor(() => expect(document.body).toBeDefined());
}

function setupUserEvent(): CamsUserEvent {
  const { setup: _, ...camsUserEvent } = userEvent.setup();
  return camsUserEvent;
}

const TestingUtilities = {
  nonReactWaitFor,
  setUser,
  setUserWithRoles,
  spyOnGlobalAlert,
  spyOnUseState,
  selectCheckbox,
  selectRadio,
  toggleComboBoxItemSelection,
  clearComboBoxSelection,
  waitForDocumentBody,
  setupUserEvent,
};

export default TestingUtilities;

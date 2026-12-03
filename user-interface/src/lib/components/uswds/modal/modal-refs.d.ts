import { RefObject } from 'react';

export interface ModalRefType {
  show: (object) => void;
  hide: () => void;
  buttons?: RefObject<SubmitCancelButtonGroupRef | null>;
  /** Rebuilds the focus trap from the modal's current contents: call this after an internal
   * content swap that doesn't close and reopen the modal (isVisible never toggles), so Tab no
   * longer traps against now-unmounted elements from before the swap. Optional because the many
   * wrapper modals across the app that re-expose their own narrower ref type (show/hide only)
   * would otherwise all have to add it, whether or not they have this problem - only Modal's own
   * ref actually provides it. */
  refreshFocusTrap?: () => void;
  /** Moves focus to the modal's heading - for announcing an internal phase change to screen
   * readers once refreshFocusTrap has rebuilt the trap around the new content. Optional for the
   * same reason as refreshFocusTrap above. */
  focusHeading?: () => void;
}

export interface SubmitCancelButtonGroupRef {
  disableSubmitButton: (state: boolean) => void;
}

export interface OpenModalButtonRef {
  focus: () => void;
  disableButton: (state: boolean) => void;
}

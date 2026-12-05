import './Modal.scss';
import React, {
  forwardRef,
  RefObject,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import SubmitCancelButtonGroup, { SubmitCancelBtnProps } from './SubmitCancelButtonGroup';
import { UswdsButtonStyle } from '@/lib/components/uswds/Button';
import useComponent from '@/lib/hooks/UseComponent';
import { ModalRefType, SubmitCancelButtonGroupRef, OpenModalButtonRef } from './modal-refs';

export type ModalShowOptions = {
  /** Focused when the modal closes. Wins over the element that had focus when show() was called. */
  openModalButtonRef?: RefObject<Pick<OpenModalButtonRef, 'focus'> | null>;
};

const visibleModalIds: string[] = [];

type ReturnFocus = () => void;

function resolveReturnFocus(options: ModalShowOptions): ReturnFocus | undefined {
  if (options.openModalButtonRef) {
    const openRef = options.openModalButtonRef;
    return () => openRef.current?.focus();
  }

  const opener = document.activeElement;
  if (!(opener instanceof HTMLElement) || opener === document.body) {
    return undefined;
  }
  return () => {
    if (opener.isConnected && !opener.matches(':disabled')) {
      opener.focus();
    }
  };
}

interface ModalProps {
  modalId: string;
  className?: string;
  heading: React.ReactNode;
  headingTooltip?: string;
  content: React.ReactNode;
  /** Rendered inside the footer, after the submit/cancel buttons (e.g. a processing spinner). */
  footerContent?: React.ReactNode;
  forceAction?: boolean;
  actionButtonGroup: SubmitCancelBtnProps;
  onOpen?: () => void;
  onClose?: () => void;
  onTabKey?: (ev: React.KeyboardEvent, isVisible: boolean) => void;
}

function Modal_(props: ModalProps, ref: React.Ref<ModalRefType>) {
  const modalClassNames = `usa-modal ${props.className}`;
  const closeIcon = `/assets/styles/img/sprite.svg#close`;
  const data = { 'data-force-action': false };
  const { isVisible, show, hide } = useComponent();
  const headingTooltip = props.headingTooltip ?? undefined;
  const [firstElement, setFirstElement] = useState<HTMLElement | null>(null);

  const modalShellRef = useRef<HTMLInputElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const submitCancelButtonGroupRef = useRef<SubmitCancelButtonGroupRef>(null);
  const returnFocusRef = useRef<ReturnFocus | null>(null);
  const lastInteractiveElementsRef = useRef<NodeListOf<Element> | null>(null);
  // Tracks the heading across renders so the effect below can tell a genuine text change (worth
  // re-announcing) from a render that merely recomputed the same string. wasVisibleRef lets that
  // same effect skip a fresh open (isVisible false -> true), where Modal's own open effect already
  // focuses the first element and a heading change there reflects the dialog's initial content,
  // not an in-place transition.
  const previousHeadingRef = useRef<React.ReactNode>(props.heading);
  const wasVisibleRef = useRef(false);

  if (props.forceAction) {
    data['data-force-action'] = true;
  }

  const handleTab = (
    ev: React.KeyboardEvent<HTMLElement> | KeyboardEvent,
    firstEl: HTMLElement | null,
  ) => {
    if (!firstEl) {
      return;
    }

    if (
      ev.key == 'Tab' &&
      !ev.shiftKey &&
      isVisible &&
      (ev.target as Element).classList.contains('usa-modal__close')
    ) {
      ev.preventDefault();
      if (firstEl) {
        firstEl.focus();
      }
    } else if (
      ev.key == 'Tab' &&
      ev.shiftKey &&
      isVisible &&
      firstEl &&
      (ev.target as Element) === firstEl
    ) {
      ev.preventDefault();
      const button = document.querySelector(`#${props.modalId} .usa-button.usa-modal__close`);
      if (button) {
        (button as HTMLElement).focus();
      }
    }
  };

  function submitBtnClick(e: React.MouseEvent<HTMLButtonElement>) {
    if (props.actionButtonGroup.submitButton?.onClick) {
      const { onClick, closeOnClick } = props.actionButtonGroup.submitButton;
      if (onClick) {
        onClick(e);
      }
      if (closeOnClick !== false) {
        close(e);
      }
    }
  }

  function cancelBtnClick(e: React.MouseEvent<HTMLButtonElement>) {
    if (props.actionButtonGroup.cancelButton?.disabled) return;
    if (props.actionButtonGroup.cancelButton?.onClick) {
      props.actionButtonGroup.cancelButton.onClick(e);
    }
    close(e);
  }

  function outsideClick(e: React.MouseEvent<HTMLDivElement>, id: string) {
    if (!props.forceAction) {
      const clickedElement = e.target as HTMLElement;
      if (clickedElement.id === id) {
        close(e);
      }
    }
  }

  function showModal(options: ModalShowOptions) {
    if (props.onOpen) {
      props.onOpen();
    }
    // A show() while already open must not replace the target recorded when the modal opened.
    if (!isVisible) {
      returnFocusRef.current = resolveReturnFocus(options) ?? null;
    }
    show();
  }

  const close = (ev: MouseEvent | React.MouseEvent | KeyboardEvent | React.KeyboardEvent) => {
    closeModal();
    ev.preventDefault();
  };

  function closeModal() {
    if (props.onClose) {
      props.onClose();
    }

    hide();
  }

  const closeRef = useRef(close);
  closeRef.current = close;

  const INTERACTIVE_SELECTOR =
    'button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])';

  function queryInteractiveElements(): NodeListOf<Element> | null {
    return modalShellRef.current?.querySelectorAll(INTERACTIVE_SELECTOR) ?? null;
  }

  // Compares by element identity (not just count), so a render that swaps one focusable element
  // for another of the same tag/count (e.g. the same first-phase-shaped content remounted with
  // new keys) is still detected as a change.
  function sameElements(a: NodeListOf<Element> | null, b: NodeListOf<Element> | null): boolean {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function clearFocusTrapHandlers() {
    const elements = lastInteractiveElementsRef.current;
    if (!elements) return;
    for (const el of elements) {
      (el as HTMLElement).onkeydown = null;
    }
  }

  /**
   * (Re)builds the focus trap from the modal's current contents: queries every focusable
   * descendant, wires each one's Tab/Shift+Tab wrap-around, and records the first one. Called
   * both by the open effect below and, on every render while open where the interactive-element
   * set actually changed, by the continuous re-scan effect further down - so a modal whose
   * content changes shape without closing (an internal phase switch, e.g. TrusteeMatchModal's
   * search -> confirm) never keeps trapping Tab against unmounted elements. Never moves focus
   * itself, so it can't fight with whatever explicit focus the caller's own transition makes.
   *
   * @returns The first focusable descendant, or null if there is none.
   */
  function scanFocusTrap(): HTMLElement | null {
    if (!modalShellRef.current) return null;
    clearFocusTrapHandlers();

    const interactiveElements = queryInteractiveElements();
    if (!interactiveElements) return null;
    lastInteractiveElementsRef.current = interactiveElements;

    let firstEl: HTMLElement | null = null;
    for (const el of interactiveElements) {
      const element = el as HTMLElement;
      if (!firstEl) {
        firstEl = element;
        if (firstEl.classList.contains('usa-radio__input')) {
          const inputLabel = firstEl.parentElement?.querySelector('label');
          if (inputLabel) {
            const labelButton = inputLabel.querySelector('button.usa-radio__label');
            if (labelButton) {
              firstEl = labelButton as HTMLElement;
            }
          }
        } else if (firstEl.classList.contains('usa-checkbox__input')) {
          const labelSpan = firstEl.parentElement?.querySelector('.usa-checkbox__label');
          if (labelSpan) {
            firstEl = labelSpan as HTMLElement;
          }
        }
      }

      const existingHandler = element.onkeydown;
      element.onkeydown = (event: KeyboardEvent) => {
        if (existingHandler) {
          existingHandler.call(element, event);
        }
        handleTab(event, firstEl);
      };
    }

    setFirstElement(firstEl ?? (modalShellRef.current as HTMLElement));
    return firstEl;
  }

  useImperativeHandle(ref, () => ({
    hide: closeModal,
    show: showModal,
    buttons: submitCancelButtonGroupRef,
  }));

  useEffect(() => {
    if (!isVisible) {
      return;
    }
    visibleModalIds.push(props.modalId);
    return () => {
      const index = visibleModalIds.lastIndexOf(props.modalId);
      if (index !== -1) {
        visibleModalIds.splice(index, 1);
      }
    };
  }, [isVisible, props.modalId]);

  useEffect(() => {
    if (!isVisible) {
      return;
    }
    const firstEl = scanFocusTrap();
    if (firstEl) {
      firstEl.focus();
    }
    return () => {
      clearFocusTrapHandlers();
      lastInteractiveElementsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps, @eslint-react/exhaustive-deps
  }, [isVisible]);

  // Keeps the focus trap in sync with the modal's actual current content: checks after every
  // render while open (not just the isVisible transition above) whether the interactive-element
  // set actually changed, so a consumer whose content swaps shape in place - e.g.
  // TrusteeMatchModal's search -> confirm transition, where isVisible never toggles - never
  // traps Tab against elements that have since unmounted. Only rescans on a genuine change: the
  // open effect above already scanned the initial content in this same commit, and scanning
  // again unconditionally would re-clear (and so lose) handlers it just wired up. scanFocusTrap
  // never moves focus itself, so a rescan here can't fight with a focus change the same render
  // made.
  useEffect(() => {
    if (!isVisible) return;
    if (!sameElements(lastInteractiveElementsRef.current, queryInteractiveElements())) {
      scanFocusTrap();
    }
  });

  // Re-announces the dialog to screen readers when its heading changes while it is already open
  // (an in-place phase swap, like TrusteeMatchModal's search -> confirm transition), the way a
  // fresh open already announces its own heading. wasVisibleRef excludes a genuine fresh open,
  // where the heading above already focuses the first interactive element instead - a direct
  // showConfirm (ranked candidate) must not steal that focus just because its heading differs
  // from whatever this same instance last showed.
  useEffect(() => {
    if (isVisible && wasVisibleRef.current && previousHeadingRef.current !== props.heading) {
      headingRef.current?.focus();
    }
    previousHeadingRef.current = props.heading;
    wasVisibleRef.current = isVisible;
  }, [isVisible, props.heading]);

  useEffect(() => {
    if (!isVisible) {
      return;
    }
    // Depends on forceAction so a change while open is seen by the next Escape press.
    const keyDownEventHandler = (ev: KeyboardEvent) => {
      if (!props.forceAction && ev.key === 'Escape') {
        closeRef.current(ev);
      }
    };
    document.addEventListener('keydown', keyDownEventHandler);
    return () => {
      document.removeEventListener('keydown', keyDownEventHandler);
    };
  }, [isVisible, props.forceAction]);

  useEffect(() => {
    if (!isVisible) {
      return;
    }
    document.body.classList.add('modal-open');
    return () => {
      if (document.querySelectorAll('.usa-modal-wrapper.is-visible').length === 0) {
        document.body.classList.remove('modal-open');
      }
    };
  }, [isVisible]);

  useEffect(() => {
    if (!isVisible) {
      return;
    }

    const handleFocusIn = (ev: FocusEvent) => {
      const modalEl = modalShellRef.current;
      const target = ev.target;
      const isTopmostModal = visibleModalIds[visibleModalIds.length - 1] === props.modalId;
      if (isTopmostModal && modalEl && target instanceof Node && !modalEl.contains(target)) {
        (firstElement ?? modalEl).focus();
      }
    };

    document.addEventListener('focusin', handleFocusIn);

    return () => {
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [isVisible, firstElement]);

  useEffect(() => {
    if (isVisible) {
      return;
    }
    const returnFocus = returnFocusRef.current;
    returnFocusRef.current = null;
    // Skipped while another modal is open, so a modal that closes as another opens (for example a
    // search modal handing off to a preview) does not pull focus away from the newer modal.
    if (returnFocus && !document.querySelector('.usa-modal-wrapper.is-visible')) {
      returnFocus();
    }
  }, [isVisible]);

  return (
    <div
      id={props.modalId + '-wrapper'}
      className={`usa-modal-wrapper ${isVisible ? 'is-visible' : 'is-hidden'}`}
      data-testid={`modal-${props.modalId}`}
    >
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        className="usa-modal-overlay"
        aria-controls={props.modalId}
        id={props.modalId + '-overlay'}
        data-testid={`modal-overlay-${props.modalId}`}
        onClick={(e: React.MouseEvent<HTMLDivElement, MouseEvent>) =>
          outsideClick(e, props.modalId + '-overlay')
        }
      >
        <div
          className={modalClassNames}
          id={props.modalId}
          {...data}
          ref={modalShellRef}
          data-testid={`modal-content-${props.modalId}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={props.modalId + '-heading'}
          aria-describedby={props.modalId + '-description'}
        >
          <div className="usa-modal__content">
            <div className="usa-modal__main">
              {props.heading && (
                <h2
                  ref={headingRef}
                  className="usa-modal__heading"
                  id={props.modalId + '-heading'}
                  title={headingTooltip ?? undefined}
                  tabIndex={-1}
                >
                  {props.heading}
                </h2>
              )}
              <div className="usa-prose">
                <section id={props.modalId + '-description'}>{props.content}</section>
              </div>
              <div className="usa-modal__footer">
                <SubmitCancelButtonGroup
                  ref={submitCancelButtonGroupRef}
                  modalId={props.modalId}
                  modalRef={ref as React.RefObject<ModalRefType | null>}
                  submitButton={
                    props.actionButtonGroup.submitButton
                      ? {
                          label: props.actionButtonGroup.submitButton.label,
                          onClick: submitBtnClick,
                          onKeyDown: (ev: React.KeyboardEvent<HTMLElement> | KeyboardEvent) =>
                            handleTab(ev, firstElement),
                          className: props.actionButtonGroup.submitButton.className ?? '',
                          disabled: props.actionButtonGroup.submitButton.disabled ?? false,
                          uswdsStyle:
                            props.actionButtonGroup.submitButton.uswdsStyle ??
                            UswdsButtonStyle.Default,
                        }
                      : undefined
                  }
                  cancelButton={
                    props.actionButtonGroup.cancelButton
                      ? {
                          label: props.actionButtonGroup.cancelButton.label,
                          onClick: cancelBtnClick,
                          onKeyDown: (ev: React.KeyboardEvent<HTMLElement> | KeyboardEvent) =>
                            handleTab(ev, firstElement),
                          className: props.actionButtonGroup.cancelButton?.className ?? '',
                          uswdsStyle:
                            props.actionButtonGroup.cancelButton?.uswdsStyle ??
                            UswdsButtonStyle.Unstyled,
                          disabled: props.actionButtonGroup.cancelButton?.disabled ?? false,
                        }
                      : undefined
                  }
                ></SubmitCancelButtonGroup>
                {props.footerContent}
              </div>
            </div>
            {props.forceAction || (
              <button
                type="button"
                className="usa-button usa-modal__close"
                aria-label="Close this window"
                data-close-modal
                onClick={close}
                data-testid={`modal-x-button-${props.modalId}`}
                onKeyDown={(ev) => handleTab(ev, firstElement)}
              >
                <svg className="usa-icon" aria-hidden="true" focusable="false">
                  <use xlinkHref={closeIcon}></use>
                </svg>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const Modal = forwardRef(Modal_);
export default Modal;

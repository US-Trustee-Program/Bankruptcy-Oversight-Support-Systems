import { MutableRefObject, RefObject, useEffect } from 'react';

/**
 * Moves focus to `targetRef` once `trigger` becomes true, but only when `didOwnActionRef` is
 * also true - set that ref just before taking the action expected to eventually flip `trigger`.
 * This distinguishes "trigger became true because of an action taken here" from "it was already
 * true when this component mounted" (e.g. a task that loads already resolved), which must never
 * steal focus.
 *
 * @param trigger - The condition that, on becoming true, moves focus.
 * @param didOwnActionRef - Set true just before an action expected to flip `trigger`; consumed
 * (reset to false) the moment focus moves.
 * @param targetRef - The element to focus.
 */
function useFocusAfterOwnAction(
  trigger: boolean,
  didOwnActionRef: MutableRefObject<boolean>,
  targetRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (trigger && didOwnActionRef.current) {
      didOwnActionRef.current = false;
      targetRef.current?.focus();
    }
    // targetRef/didOwnActionRef are refs - only `trigger`'s transitions matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps, @eslint-react/exhaustive-deps
  }, [trigger]);
}

export default useFocusAfterOwnAction;

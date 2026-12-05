import { RefObject, useEffect, useRef } from 'react';

/**
 * Moves focus to `regionRef` for the duration an operation is `active` (e.g. a progress region
 * that replaces a button while a request is in flight), then back to `restoreId` once it ends -
 * but only if focus is still somewhere inside `regionRef`. If the user moved focus elsewhere in
 * the meantime (e.g. to check on another row's progress), it's left where they put it.
 *
 * @param active - Whether the operation is currently in progress.
 * @param regionRef - The region to focus while the operation is active.
 * @param restoreId - The id of the element to restore focus to once the operation ends.
 */
function useFocusDuringOperation(
  active: boolean,
  regionRef: RefObject<HTMLElement | null>,
  restoreId: string,
) {
  const wasActiveRef = useRef(false);

  useEffect(() => {
    if (active) {
      wasActiveRef.current = true;
      regionRef.current?.focus();
    } else if (wasActiveRef.current) {
      wasActiveRef.current = false;
      if (regionRef.current?.contains(document.activeElement)) {
        document.getElementById(restoreId)?.focus();
      }
    }
    // regionRef is a ref - only `active`/`restoreId` transitions matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps, @eslint-react/exhaustive-deps
  }, [active, restoreId]);
}

export default useFocusDuringOperation;

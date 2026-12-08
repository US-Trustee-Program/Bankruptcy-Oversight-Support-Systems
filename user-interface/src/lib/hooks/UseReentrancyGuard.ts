import { useRef } from 'react';

/**
 * Blocks re-entrant calls to an async action. State alone can't do this: it only takes effect
 * once React commits a re-render, so a second call that reaches the guard before that commit
 * (e.g. two clicks in the same tick) would still pass. A ref is mutated synchronously, so it
 * blocks re-entrancy immediately regardless of render timing.
 */
function useReentrancyGuard() {
  const activeRef = useRef(false);

  function tryEnter(): boolean {
    if (activeRef.current) return false;
    activeRef.current = true;
    return true;
  }

  function exit() {
    activeRef.current = false;
  }

  return { tryEnter, exit };
}

export default useReentrancyGuard;

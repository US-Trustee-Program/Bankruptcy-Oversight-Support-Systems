import { renderHook } from '@testing-library/react';
import { createRef } from 'react';
import useFocusAfterOwnAction from './UseFocusAfterOwnAction';

describe('useFocusAfterOwnAction', () => {
  test('focuses the target when trigger becomes true and the own-action flag is set', () => {
    const target = document.createElement('button');
    document.body.appendChild(target);
    const targetRef = createRef<HTMLButtonElement>();
    (targetRef as { current: HTMLButtonElement | null }).current = target;
    const didOwnActionRef = { current: true };

    const { rerender } = renderHook(
      ({ trigger }) => useFocusAfterOwnAction(trigger, didOwnActionRef, targetRef),
      { initialProps: { trigger: false } },
    );
    rerender({ trigger: true });

    expect(target).toHaveFocus();
    document.body.removeChild(target);
  });

  test('does not focus the target when the trigger was already true on mount', () => {
    // Mirrors a task that loads already resolved: trigger starts true, own-action flag was never
    // set by this render, so no own action caused it - must never steal focus.
    const target = document.createElement('button');
    document.body.appendChild(target);
    const targetRef = createRef<HTMLButtonElement>();
    (targetRef as { current: HTMLButtonElement | null }).current = target;
    const didOwnActionRef = { current: false };

    renderHook(() => useFocusAfterOwnAction(true, didOwnActionRef, targetRef));

    expect(target).not.toHaveFocus();
    document.body.removeChild(target);
  });

  test('clears the own-action flag after focusing, so a later unrelated trigger flip does not refocus', () => {
    const target = document.createElement('button');
    document.body.appendChild(target);
    const other = document.createElement('button');
    document.body.appendChild(other);
    const targetRef = createRef<HTMLButtonElement>();
    (targetRef as { current: HTMLButtonElement | null }).current = target;
    const didOwnActionRef = { current: true };

    const { rerender } = renderHook(
      ({ trigger }) => useFocusAfterOwnAction(trigger, didOwnActionRef, targetRef),
      { initialProps: { trigger: false } },
    );
    rerender({ trigger: true });
    expect(didOwnActionRef.current).toBe(false);

    other.focus();
    rerender({ trigger: false });
    rerender({ trigger: true });

    expect(other).toHaveFocus();
    document.body.removeChild(target);
    document.body.removeChild(other);
  });
});

import { renderHook } from '@testing-library/react';
import useReentrancyGuard from './UseReentrancyGuard';

describe('useReentrancyGuard', () => {
  test('allows entry when not already active', () => {
    const { result } = renderHook(() => useReentrancyGuard());

    expect(result.current.tryEnter()).toBe(true);
  });

  test('blocks a second entry before exit is called', () => {
    const { result } = renderHook(() => useReentrancyGuard());

    expect(result.current.tryEnter()).toBe(true);
    expect(result.current.tryEnter()).toBe(false);
  });

  test('allows entry again after exit', () => {
    const { result } = renderHook(() => useReentrancyGuard());

    expect(result.current.tryEnter()).toBe(true);
    result.current.exit();
    expect(result.current.tryEnter()).toBe(true);
  });

  test('exit before any entry is a no-op', () => {
    const { result } = renderHook(() => useReentrancyGuard());

    result.current.exit();
    expect(result.current.tryEnter()).toBe(true);
  });
});

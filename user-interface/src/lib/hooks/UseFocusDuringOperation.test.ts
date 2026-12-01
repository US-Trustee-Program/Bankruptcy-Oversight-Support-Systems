import { renderHook } from '@testing-library/react';
import { createRef } from 'react';
import useFocusDuringOperation from './UseFocusDuringOperation';

function setupDom() {
  const region = document.createElement('div');
  region.tabIndex = -1;
  const button = document.createElement('button');
  button.id = 'restore-button';
  document.body.appendChild(region);
  document.body.appendChild(button);
  const regionRef = createRef<HTMLDivElement>();
  (regionRef as { current: HTMLDivElement | null }).current = region;
  return { region, button, regionRef };
}

describe('useFocusDuringOperation', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('focuses the region once the operation becomes active', () => {
    const { region, regionRef } = setupDom();

    const { rerender } = renderHook(
      ({ active }) => useFocusDuringOperation(active, regionRef, 'restore-button'),
      {
        initialProps: { active: false },
      },
    );
    rerender({ active: true });

    expect(region).toHaveFocus();
  });

  test('restores focus to restoreId once the operation ends, if focus is still in the region', () => {
    const { button, regionRef } = setupDom();

    const { rerender } = renderHook(
      ({ active }) => useFocusDuringOperation(active, regionRef, 'restore-button'),
      {
        initialProps: { active: false },
      },
    );
    rerender({ active: true });
    rerender({ active: false });

    expect(button).toHaveFocus();
  });

  test('leaves focus alone if the user moved it elsewhere before the operation ended', () => {
    const { regionRef } = setupDom();
    const elsewhere = document.createElement('button');
    document.body.appendChild(elsewhere);

    const { rerender } = renderHook(
      ({ active }) => useFocusDuringOperation(active, regionRef, 'restore-button'),
      {
        initialProps: { active: false },
      },
    );
    rerender({ active: true });
    elsewhere.focus();
    rerender({ active: false });

    expect(elsewhere).toHaveFocus();
  });
});

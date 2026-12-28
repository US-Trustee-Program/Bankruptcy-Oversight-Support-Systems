import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { scrollToFirstError } from './form-helpers';

describe('form-helpers', () => {
  describe('scrollToFirstError', () => {
    let mockElement: HTMLDivElement;
    let mockInput: HTMLInputElement;
    let scrollIntoViewSpy: ReturnType<
      typeof vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>
    >;
    let focusSpy: ReturnType<typeof vi.fn<(options?: FocusOptions) => void>>;

    beforeEach(() => {
      mockInput = document.createElement('input');
      mockElement = document.createElement('div');
      mockElement.classList.add('usa-input-group--error');
      mockElement.appendChild(mockInput);

      scrollIntoViewSpy = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>();
      focusSpy = vi.fn<(options?: FocusOptions) => void>();
      mockElement.scrollIntoView = scrollIntoViewSpy;
      mockInput.focus = focusSpy;

      vi.useFakeTimers();
    });

    afterEach(() => {
      document.body.replaceChildren();
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    test('should scroll to first error element and focus input', () => {
      document.body.append(mockElement);

      scrollToFirstError();

      vi.runAllTimers();

      expect(scrollIntoViewSpy).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'center',
      });
      expect(focusSpy).toHaveBeenCalled();
    });

    test('should scroll to an error about a phone list and focus its first Phone Type', () => {
      const phoneList = document.createElement('div');
      phoneList.className = 'phone-entry-list';
      const firstType = document.createElement('select');
      mockElement.className = 'phone-entry-list__error';
      mockElement.replaceChildren('Only one Fax number is allowed');
      phoneList.append(firstType, document.createElement('select'), mockElement);
      document.body.append(phoneList);

      scrollToFirstError();
      vi.runAllTimers();

      expect(scrollIntoViewSpy).toHaveBeenCalled();
      expect(firstType).toHaveFocus();
    });

    test('should handle case when no error element is found', () => {
      scrollToFirstError();
      vi.runAllTimers();

      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(focusSpy).not.toHaveBeenCalled();
    });
  });
});

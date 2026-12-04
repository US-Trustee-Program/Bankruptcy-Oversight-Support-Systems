import { describe, expect, vi, beforeEach, type Mock } from 'vitest';
import { sanitizeText } from './sanitize-text';
import DOMPurify from 'dompurify';
import type { RemovedElement } from 'dompurify';
import LocalStorage from './local-storage';
import { CamsSession } from '@common/cams/session';

// Mock document.createElement
const mockElement = {
  tagName: 'script',
  baseURI: '',
  childNodes: [],
  firstChild: null,
  isConnected: false,
  nodeType: 1,
  nodeName: 'SCRIPT',
  nodeValue: null,
  parentNode: null,
  textContent: '',
  appendChild: vi.fn(),
  cloneNode: vi.fn(),
  compareDocumentPosition: vi.fn(),
  contains: vi.fn(),
  getRootNode: vi.fn(),
  hasChildNodes: vi.fn(),
  insertBefore: vi.fn(),
  isDefaultNamespace: vi.fn(),
  isEqualNode: vi.fn(),
  isSameNode: vi.fn(),
  lookupNamespaceURI: vi.fn(),
  lookupPrefix: vi.fn(),
  normalize: vi.fn(),
  removeChild: vi.fn(),
  replaceChild: vi.fn(),
  addEventListener: vi.fn(),
  dispatchEvent: vi.fn(),
  removeEventListener: vi.fn(),
} as unknown as Element;

vi.stubGlobal('document', {
  createElement: vi.fn().mockReturnValue(mockElement),
});

// Mock DOMPurify
vi.mock('dompurify', () => ({
  default: {
    sanitize: vi.fn(),
    removed: [] as RemovedElement[],
  },
}));

// Mock getAppInsights
const mockTrackEvent = vi.fn();
vi.mock('../hooks/UseApplicationInsights', () => ({
  getAppInsights: () => ({
    appInsights: {
      trackEvent: mockTrackEvent,
    },
  }),
}));

// Mock LocalStorage
vi.mock('./local-storage', () => ({
  default: {
    getSession: vi.fn(() => ({
      user: { id: 'test-user-id', name: 'Test Person', email: 'test.person@example.gov' },
    })),
  },
}));

describe('sanitizeText', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset DOMPurify.removed array
    DOMPurify.removed = [];
  });

  test('should return sanitized text when no malicious content is present', () => {
    const input = 'Safe text content';
    const sanitized = 'Safe text content';
    (DOMPurify.sanitize as Mock).mockReturnValue(sanitized);

    const result = sanitizeText(input);

    expect(DOMPurify.sanitize).toHaveBeenCalledWith(input, expect.any(Object));
    expect(result).toBe(sanitized);
  });

  test('should track event with only the user id when malicious content is removed', () => {
    const input = '<script>alert("malicious")</script>';
    const sanitized = '';
    (DOMPurify.sanitize as Mock).mockReturnValue(sanitized);
    DOMPurify.removed = [{ element: mockElement } as RemovedElement];

    sanitizeText(input);

    expect(mockTrackEvent).toHaveBeenCalledWith({
      name: 'Malicious text entry found',
      properties: {
        user: { id: 'test-user-id' },
      },
    });
    const properties = JSON.stringify(mockTrackEvent.mock.calls[0][0]);
    expect(properties).not.toContain('test.person@example.gov');
    expect(properties).not.toContain('Test Person');
  });

  test('should track event with an UNKNOWN user id when no session is stored', () => {
    vi.mocked(LocalStorage.getSession).mockReturnValueOnce(null);
    (DOMPurify.sanitize as Mock).mockReturnValue('');
    DOMPurify.removed = [{ element: mockElement } as RemovedElement];

    sanitizeText('<script>alert("malicious")</script>');

    expect(mockTrackEvent).toHaveBeenCalledWith({
      name: 'Malicious text entry found',
      properties: { user: { id: 'UNKNOWN' } },
    });
  });

  test('should track event with an UNKNOWN user id when the stored session has no user', () => {
    vi.mocked(LocalStorage.getSession).mockReturnValueOnce({} as CamsSession);
    (DOMPurify.sanitize as Mock).mockReturnValue('');
    DOMPurify.removed = [{ element: mockElement } as RemovedElement];

    const result = sanitizeText('<script>alert("malicious")</script>');

    expect(result).toBe('');
    expect(mockTrackEvent).toHaveBeenCalledWith({
      name: 'Malicious text entry found',
      properties: { user: { id: 'UNKNOWN' } },
    });
  });

  test('should not track event when no malicious content is removed', () => {
    const input = 'Safe text content';
    const sanitized = 'Safe text content';
    (DOMPurify.sanitize as Mock).mockReturnValue(sanitized);
    DOMPurify.removed = [];

    sanitizeText(input);

    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  test('should handle empty string input', () => {
    const input = '';
    const sanitized = '';
    (DOMPurify.sanitize as Mock).mockReturnValue(sanitized);

    const result = sanitizeText(input);

    expect(result).toBe(sanitized);
  });
});

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import MockData from '@common/cams/test-utilities/mock-data';
import { PublicContactSnapshot } from '@common/cams/trustees';
import * as featureFlagsHook from '@/lib/hooks/UseFeatureFlags';
import { TRUSTEE_PUBLIC_OFFICE_FAX } from '@/lib/hooks/UseFeatureFlags';
import FormattedPublicContact from './FormattedPublicContact';

describe('FormattedPublicContact', () => {
  const { phones: _phones, ...contact } = MockData.getPublicContact();
  const phone = { number: '202-555-0100', extension: '12' };

  const storedShapes: [string, PublicContactSnapshot][] = [
    ['an Office number', { ...contact, phones: [{ ...phone, type: 'office' }] }],
    ['an untyped phone', { ...contact, phone }],
    [
      'an Office and a Fax number',
      {
        ...contact,
        phones: [
          { number: '202-555-0101', type: 'fax' },
          { ...phone, type: 'office' },
        ],
      },
    ],
  ];

  function mockFlags(flags: Record<string, boolean>) {
    vi.spyOn(featureFlagsHook, 'default').mockReturnValue(flags);
  }

  function renderContact(stored: PublicContactSnapshot) {
    render(<FormattedPublicContact contact={stored} testIdPrefix="public" showLinks={false} />);
    return screen.getByTestId('public-phone-number');
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test.each(storedShapes.slice(0, 2))(
    'should label the number Office when the flag is on, for a contact with %s',
    (_d, stored) => {
      mockFlags({ [TRUSTEE_PUBLIC_OFFICE_FAX]: true });

      expect(renderContact(stored)).toHaveTextContent('202-555-0100, ext. 12(Office)');
    },
  );

  test('should show the Office number, then the Fax number, when the flag is on', () => {
    mockFlags({ [TRUSTEE_PUBLIC_OFFICE_FAX]: true });
    render(
      <FormattedPublicContact
        contact={storedShapes[2][1]}
        testIdPrefix="public"
        showLinks={false}
      />,
    );

    const phones = within(screen.getByTestId('public-phones')).getAllByTestId(/^public-phone-\d$/);
    expect(phones.map((element) => element.textContent?.replace(/\s+/g, ' '))).toEqual([
      '202-555-0100, ext. 12(Office)',
      '202-555-0101(Fax)',
    ]);
  });

  test.each(storedShapes)(
    'should show only the Office number, without a type when the flag is off, for a contact with %s',
    (_d, stored) => {
      mockFlags({ [TRUSTEE_PUBLIC_OFFICE_FAX]: false });

      expect(renderContact(stored).textContent).toBe('202-555-0100, ext. 12');
    },
  );

  test('should show the number without a type when the flag is missing', () => {
    mockFlags({});

    expect(renderContact(storedShapes[0][1]).textContent).toBe('202-555-0100, ext. 12');
  });

  test('should show that there is no contact', () => {
    render(<FormattedPublicContact testIdPrefix="public" />);

    expect(screen.getByTestId('public-no-contact-info')).toBeInTheDocument();
  });
});

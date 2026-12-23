import { describe, expect, test } from 'vitest';
import { render, screen } from '@testing-library/react';
import MockData from '@common/cams/test-utilities/mock-data';
import { PublicContactSnapshot } from '@common/cams/trustees';
import FormattedPublicContact from './FormattedPublicContact';

describe('FormattedPublicContact', () => {
  const { phones: _phones, ...contact } = MockData.getPublicContact();
  const phone = { number: '202-555-0100', extension: '12' };

  test.each<[string, PublicContactSnapshot]>([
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
  ])('should show only the Office number, without a type, of a contact with %s', (_d, stored) => {
    render(<FormattedPublicContact contact={stored} testIdPrefix="public" showLinks={false} />);

    expect(screen.getByTestId('public-phone-number').textContent).toBe('202-555-0100, ext. 12');
  });

  test('should show that there is no contact', () => {
    render(<FormattedPublicContact testIdPrefix="public" />);

    expect(screen.getByTestId('public-no-contact-info')).toBeInTheDocument();
  });
});

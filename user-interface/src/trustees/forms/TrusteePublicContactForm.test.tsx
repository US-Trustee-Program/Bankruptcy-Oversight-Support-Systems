import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TrusteePublicContactForm, {
  TrusteePublicContactFormProps,
  validateField,
} from './TrusteePublicContactForm';
import TestingUtilities, { CamsUserEvent } from '@/lib/testing/testing-utilities';
import { CamsRole } from '@common/cams/roles';
import * as DebounceModule from '@/lib/hooks/UseDebounce';
import Api2 from '@/lib/models/api2';

import { getOfficePhone, PublicContactInformation } from '@common/cams/contact';
import { TrusteeInput, TrusteePatchBody } from '@common/cams/trustees';
import { TrusteePublicFormData } from './trusteeForms.types';
import * as NavigatorModule from '@/lib/hooks/UseCamsNavigator';
import MockData from '@common/cams/test-utilities/mock-data';
import * as Validation from '@common/cams/validation';
import * as useCamsNavigatorModule from '@/lib/hooks/UseCamsNavigator';

function renderWithProps(
  props: TrusteePublicContactFormProps = {
    action: 'create' as const,
    cancelTo: '/trustees',
    trusteeId: '',
    trustee: undefined,
  },
) {
  return render(
    <MemoryRouter>
      <TrusteePublicContactForm {...props} />
    </MemoryRouter>,
  );
}

describe('TrusteePublicContactForm Tests', () => {
  const navigateTo = vi.fn();
  const navigatorMock = {
    navigateTo,
    redirectTo: vi.fn(),
  };
  let userEvent: CamsUserEvent;

  beforeEach(() => {
    userEvent = TestingUtilities.setupUserEvent();
    TestingUtilities.setUserWithRoles([CamsRole.TrusteeAdmin]);

    // Mock useDebounce so debounced callbacks run immediately in tests
    vi.spyOn(DebounceModule, 'default').mockReturnValue(((cb: () => void) =>
      cb()) as unknown as ReturnType<typeof DebounceModule.default>);
    vi.spyOn(useCamsNavigatorModule, 'default').mockReturnValue(navigatorMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('should show forbidden message when user lacks TrusteeAdmin role', async () => {
    TestingUtilities.setUserWithRoles([CamsRole.CaseAssignmentManager]);

    renderWithProps();

    let forbiddenAlert;
    await waitFor(() => {
      forbiddenAlert = screen.getByTestId('alert-forbidden-alert');
    });

    expect(forbiddenAlert).toBeInTheDocument();
    expect(forbiddenAlert).toHaveTextContent('Forbidden');
    expect(forbiddenAlert).toHaveTextContent('You do not have permission to manage Trustees');
  });

  test('should handle form submission for creating a new trustee', async () => {
    const postSpy = vi
      .spyOn(Api2, 'postTrustee')
      .mockResolvedValue({ data: MockData.getTrustee() });

    renderWithProps();

    await waitFor(() => {
      const firstNameInput = screen.getByTestId('trustee-first-name');
      expect(firstNameInput).toBeInTheDocument();
    });

    const firstNameInput = screen.getByTestId('trustee-first-name');
    const middleNameInput = screen.getByTestId('trustee-middle-name');
    const lastNameInput = screen.getByTestId('trustee-last-name');
    const address1Input = screen.getByTestId('trustee-address1');
    const address2Input = screen.getByTestId('trustee-address2');
    const cityInput = screen.getByTestId('trustee-city');
    const zipInput = screen.getByTestId('trustee-zip');
    const phoneInput = screen.getByTestId('trustee-phone');
    const extensionInput = screen.getByTestId('trustee-extension');
    const emailInput = screen.getByTestId('trustee-email');
    const websiteInput = screen.getByTestId('trustee-website');

    await userEvent.type(firstNameInput, 'Test');
    await userEvent.type(middleNameInput, 'Q');
    await userEvent.type(lastNameInput, 'Trustee');
    const address1 = '123 Main St';
    await userEvent.type(address1Input, address1);
    const address2 = 'Apt 123';
    await userEvent.type(address2Input, address2);
    const city = 'Test City';
    await userEvent.type(cityInput, city);
    const zip = '90210';
    await userEvent.type(zipInput, zip);
    const phoneNumer = '555-123-4567';
    await userEvent.type(phoneInput, phoneNumer);
    const extension = '123';
    await userEvent.type(extensionInput, extension);
    const email = 'test@example.com';
    await userEvent.type(emailInput, email);
    const website = 'example.com';
    await userEvent.type(websiteInput, website);

    await TestingUtilities.toggleComboBoxItemSelection('trustee-state', 5);

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    const expectedPayload = {
      firstName: 'Test',
      middleName: 'Q',
      lastName: 'Trustee',
      public: {
        companyName: '',
        address: {
          address1,
          address2,
          city,
          state: 'CA',
          zipCode: zip,
          countryCode: 'US',
        },
        phones: [{ number: phoneNumer, extension, type: 'office' }],
        email,
        website,
      },
    } as Partial<TrusteeInput>;

    expect(postSpy).toHaveBeenCalledWith(expectedPayload);
  });

  test('should handle form submission for creating a new trustee with only required fields', async () => {
    const newTrustee = MockData.getTrustee();
    const postSpy = vi.spyOn(Api2, 'postTrustee').mockResolvedValue({ data: newTrustee });

    renderWithProps();

    await waitFor(() => {
      const firstNameInput = screen.getByTestId('trustee-first-name');
      expect(firstNameInput).toBeInTheDocument();
    });

    const firstNameInput = screen.getByTestId('trustee-first-name');
    const lastNameInput = screen.getByTestId('trustee-last-name');
    const address1Input = screen.getByTestId('trustee-address1');
    const cityInput = screen.getByTestId('trustee-city');
    const zipInput = screen.getByTestId('trustee-zip');
    const phoneInput = screen.getByTestId('trustee-phone');
    const emailInput = screen.getByTestId('trustee-email');

    await userEvent.type(firstNameInput, 'Test');
    await userEvent.type(lastNameInput, 'Trustee');
    const address1 = '123 Main St';
    await userEvent.type(address1Input, address1);
    const city = 'Test City';
    await userEvent.type(cityInput, city);
    const zip = '90210';
    await userEvent.type(zipInput, zip);
    const phoneNumber = '555-123-4567';
    await userEvent.type(phoneInput, phoneNumber);
    const email = 'test@example.com';
    await userEvent.type(emailInput, email);

    await TestingUtilities.toggleComboBoxItemSelection('trustee-state', 5);

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    const expectedPayload = {
      firstName: 'Test',
      lastName: 'Trustee',
      middleName: undefined,
      public: {
        companyName: '',
        address: {
          address1,
          address2: '',
          city,
          state: 'CA',
          zipCode: zip,
          countryCode: 'US',
        },
        phones: [{ number: phoneNumber, extension: undefined, type: 'office' }],
        email,
        website: '',
      },
    } as Partial<TrusteeInput>;

    expect(postSpy).toHaveBeenCalledWith(expectedPayload);
    expect(navigateTo).toHaveBeenCalledWith('/trustees/' + newTrustee.trusteeId);
  });

  test('should handle form submission for editing public profile information', async () => {
    const existing = MockData.getTrustee();
    existing.public.website = 'https://existing.com';
    existing.public.address.address2 = '';
    const editPublicState = {
      action: 'edit' as const,
      cancelTo: `/trustees/${existing.trusteeId}`,
      trusteeId: existing.trusteeId,
      contactInformation: 'public' as const,
      trustee: existing,
    };

    const patchSpy = vi.spyOn(Api2, 'patchTrustee').mockResolvedValue({ data: existing });

    renderWithProps(editPublicState);

    await waitFor(() => {
      const firstNameInput = screen.getByTestId('trustee-first-name');
      expect(firstNameInput).toBeInTheDocument();
    });

    const address1Input = screen.getByTestId('trustee-address1');
    const cityInput = screen.getByTestId('trustee-city');
    const stateInput = screen.getByRole('combobox', { name: /state/i });
    const zipInput = screen.getByTestId('trustee-zip');
    const phoneInput = screen.getByTestId('trustee-phone');
    const emailInput = screen.getByTestId('trustee-email');
    const websiteInput = screen.getByTestId('trustee-website');

    expect(address1Input).toContainHTML(existing.public.address.address1);
    expect(cityInput).toContainHTML(existing.public.address.city);
    expect(stateInput).toContainHTML(existing.public.address.state);
    expect(zipInput).toContainHTML(existing.public.address.zipCode);
    expect(phoneInput).toContainHTML(getOfficePhone(existing.public)!.number);
    expect(emailInput).toContainHTML(existing.public.email!);
    expect(websiteInput).toContainHTML(existing.public.website!);

    const newAddress1 = '123 Main St';
    await userEvent.clear(address1Input);
    await userEvent.type(address1Input, newAddress1);
    await TestingUtilities.clearComboBoxSelection('trustee-state');
    await TestingUtilities.toggleComboBoxItemSelection('trustee-state', 5);
    const newZip = '90210-1111';
    await userEvent.clear(zipInput);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await userEvent.type(zipInput, newZip);
    await waitFor(() => {
      expect(zipInput).toHaveValue(newZip);
    });
    const newPhone = '555-123-4567';
    await userEvent.clear(phoneInput);
    await userEvent.type(phoneInput, newPhone);
    const newEmail = 'test@example.com';
    await userEvent.clear(emailInput);
    await userEvent.type(emailInput, newEmail);
    await userEvent.clear(websiteInput);
    await userEvent.type(websiteInput, 'example.com');

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    const expectedPayload: TrusteePatchBody = {
      public: {
        companyName: '',
        address: {
          address1: newAddress1,
          address2: '',
          city: existing.public.address.city,
          state: 'CA',
          zipCode: newZip,
          countryCode: 'US',
        },
        phones: [
          {
            number: newPhone,
            extension: getOfficePhone(existing.public)?.extension || undefined,
            type: 'office',
          },
        ],
        email: newEmail,
        website: 'example.com',
      },
    };

    expect(patchSpy).toHaveBeenCalledWith(existing.trusteeId, expectedPayload);
    expect(navigateTo).toHaveBeenCalledWith('/trustees/' + existing.trusteeId);
  });

  test.each([
    ['an Office and a Fax number', true],
    ['an untyped phone', false],
  ])('should edit the Office number of a trustee stored with %s', async (_d, typed) => {
    const phone = { number: '202-555-0100', extension: '12' };
    const fax = { number: '202-555-0101', type: 'fax' as const };
    const { phones: _phones, ...contact } = MockData.getPublicContact({ website: undefined });
    const existing = MockData.getTrustee({
      public: typed
        ? { ...contact, phones: [fax, { ...phone, type: 'office' }] }
        : ({ ...contact, phone } as PublicContactInformation),
    });
    const patchSpy = vi.spyOn(Api2, 'patchTrustee').mockResolvedValue({ data: existing });

    renderWithProps({
      action: 'edit',
      cancelTo: `/trustees/${existing.trusteeId}`,
      trusteeId: existing.trusteeId,
      trustee: existing,
    });

    const phoneInput = screen.getByTestId('trustee-phone');
    expect(phoneInput).toHaveValue(phone.number);
    expect(screen.getByTestId('trustee-extension')).toHaveValue(phone.extension);

    await userEvent.clear(phoneInput);
    await userEvent.type(phoneInput, '202-555-0199');
    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(patchSpy).toHaveBeenCalled());
    expect(patchSpy.mock.calls[0][1].public?.phones).toEqual([
      { ...phone, number: '202-555-0199', type: 'office' },
      ...(typed ? [fax] : []),
    ]);
  });

  test('should send null for middleName when it is cleared during edit', async () => {
    const existing = MockData.getTrustee({ middleName: 'Lee' });
    const patchSpy = vi.spyOn(Api2, 'patchTrustee').mockResolvedValue({ data: existing });

    renderWithProps({
      action: 'edit',
      cancelTo: `/trustees/${existing.trusteeId}`,
      trusteeId: existing.trusteeId,
      trustee: existing,
    });

    await waitFor(() => {
      expect(screen.getByTestId('trustee-middle-name')).toBeInTheDocument();
    });

    const middleNameInput = screen.getByTestId('trustee-middle-name');
    expect(middleNameInput).toHaveValue('Lee');
    await userEvent.clear(middleNameInput);

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        existing.trusteeId,
        expect.objectContaining({ middleName: null }),
      );
    });
  });

  test('should handle cancel button functionality for create mode', async () => {
    renderWithProps();

    await waitFor(() => {
      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      expect(cancelButton).toBeInTheDocument();
    });

    const cancelButton = screen.getByRole('button', { name: /cancel/i });

    await userEvent.click(cancelButton);

    expect(navigateTo).toHaveBeenCalledWith('/trustees');
  });

  test('should handle cancel button functionality for edit mode', async () => {
    const existing = MockData.getTrustee();
    renderWithProps({
      action: 'edit',
      cancelTo: `/trustees/${existing.trusteeId}`,
      trusteeId: '123',
      trustee: existing,
    });

    await waitFor(() => {
      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      expect(cancelButton).toBeInTheDocument();
    });

    const cancelButton = screen.getByRole('button', { name: /cancel/i });

    await userEvent.click(cancelButton);

    expect(navigateTo).toHaveBeenCalledWith(`/trustees/${existing.trusteeId}`);
  });

  test('should not call API when validation fails on submit (create)', async () => {
    const mockPost = vi.spyOn(Api2, 'postTrustee');

    renderWithProps({
      action: 'create',
      cancelTo: '/trustees',
      trusteeId: '',
    });

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    await new Promise((res) => setTimeout(res, 50));
    expect(mockPost).not.toHaveBeenCalled();
  });

  test('should call globalAlert.error when postTrustee rejects during create', async () => {
    const error = new Error('create failed');
    vi.spyOn(Api2, 'postTrustee').mockRejectedValue(error);

    const globalAlertSpy = TestingUtilities.spyOnGlobalAlert();

    renderWithProps({ action: 'create', cancelTo: '/trustees', trusteeId: '' });

    await userEvent.type(screen.getByTestId('trustee-first-name'), 'Create');
    await userEvent.type(screen.getByTestId('trustee-last-name'), 'Trustee');
    await userEvent.type(screen.getByTestId('trustee-address1'), '1 Main St');
    await userEvent.type(screen.getByTestId('trustee-city'), 'City');
    await userEvent.type(screen.getByTestId('trustee-zip'), '90210');
    await userEvent.type(screen.getByTestId('trustee-phone'), '555-111-2222');
    await userEvent.type(screen.getByTestId('trustee-email'), 'create@example.com');
    await TestingUtilities.toggleComboBoxItemSelection('trustee-state', 5);

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => {
      expect(globalAlertSpy.error).toHaveBeenCalled();
      expect(globalAlertSpy.error).toHaveBeenCalledWith(
        expect.stringMatching(/Failed to create trustee/),
      );
    });
  });

  test('should call globalAlert.error when patchTrustee rejects during edit', async () => {
    const error = new Error('Network failure');
    vi.spyOn(Api2, 'patchTrustee').mockRejectedValue(error);

    const globalAlertSpy = TestingUtilities.spyOnGlobalAlert();

    vi.spyOn(NavigatorModule, 'default').mockReturnValue({
      navigateTo: vi.fn(),
    } as unknown as ReturnType<typeof NavigatorModule.default>);

    vi.spyOn(Validation, 'validateObject').mockReturnValue({
      valid: true,
      reasonMap: undefined,
    } as Validation.ValidatorResult);

    const existing = MockData.getTrustee();
    renderWithProps({
      action: 'edit',
      cancelTo: '/trustees',
      trusteeId: existing.trusteeId,
      trustee: existing,
    });

    await waitFor(() => {
      expect(screen.getByTestId('trustee-first-name')).toHaveValue(existing.firstName);
    });

    await userEvent.type(screen.getByTestId('trustee-first-name'), 'Edited');
    await userEvent.type(screen.getByTestId('trustee-address1'), '1 Main St');
    await TestingUtilities.toggleComboBoxItemSelection('trustee-state', 5);
    await userEvent.type(screen.getByTestId('trustee-zip'), '90210');
    await userEvent.type(screen.getByTestId('trustee-phone'), '555-111-2222');
    await userEvent.type(screen.getByTestId('trustee-email'), 'p@example.com');

    const form = screen.getByTestId('trustee-public-form');
    fireEvent.submit(form);

    await waitFor(() => {
      expect(globalAlertSpy.error).toHaveBeenCalled();
      expect(globalAlertSpy.error).toHaveBeenCalledWith(
        expect.stringMatching(/Failed to update trustee/),
      );
    });
  });

  test('validateField returns undefined for a field not in spec (covers else branch)', () => {
    const unknownField = 'notASpecField' as unknown as keyof TrusteePublicFormData;
    expect(validateField(unknownField, 'some value')).toBeUndefined();
  });

  test('should include company name in payload when provided', async () => {
    const postSpy = vi
      .spyOn(Api2, 'postTrustee')
      .mockResolvedValue({ data: MockData.getTrustee() });

    renderWithProps();

    await waitFor(() => {
      const firstNameInput = screen.getByTestId('trustee-first-name');
      expect(firstNameInput).toBeInTheDocument();
    });

    const firstNameInput = screen.getByTestId('trustee-first-name');
    const lastNameInput = screen.getByTestId('trustee-last-name');
    const companyNameInput = screen.getByTestId('trustee-company-name');
    const address1Input = screen.getByTestId('trustee-address1');
    const cityInput = screen.getByTestId('trustee-city');
    const zipInput = screen.getByTestId('trustee-zip');
    const phoneInput = screen.getByTestId('trustee-phone');
    const emailInput = screen.getByTestId('trustee-email');

    await userEvent.type(firstNameInput, 'Test');
    await userEvent.type(lastNameInput, 'Trustee');
    const companyName = "ABC Corp. & Co., Inc. - 123's Best!";
    await userEvent.type(companyNameInput, companyName);
    const address1 = '123 Main St';
    await userEvent.type(address1Input, address1);
    const city = 'Test City';
    await userEvent.type(cityInput, city);
    const zip = '90210';
    await userEvent.type(zipInput, zip);
    const phoneNumber = '555-123-4567';
    await userEvent.type(phoneInput, phoneNumber);
    const email = 'test@example.com';
    await userEvent.type(emailInput, email);

    await TestingUtilities.toggleComboBoxItemSelection('trustee-state', 5);

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    const expectedPayload = {
      firstName: 'Test',
      lastName: 'Trustee',
      middleName: undefined,
      public: {
        companyName,
        address: {
          address1,
          address2: '',
          city,
          state: 'CA',
          zipCode: zip,
          countryCode: 'US',
        },
        phones: [{ number: phoneNumber, extension: undefined, type: 'office' }],
        email,
        website: '',
      },
    } as Partial<TrusteeInput>;

    expect(postSpy).toHaveBeenCalledWith(expectedPayload);
  });

  test('should validate company name with alphanumeric and special characters, max length 50', () => {
    const validCompanyName = 'A'.repeat(50);
    const invalidCompanyName = 'A'.repeat(51);

    expect(validateField('companyName', validCompanyName)).toBeUndefined();
    expect(validateField('companyName', invalidCompanyName)).toBeTruthy();
  });

  test('should render company name field and allow editing', async () => {
    const existing = MockData.getTrustee();
    existing.public.companyName = 'Original Company';

    renderWithProps({
      action: 'edit',
      cancelTo: `/trustees/${existing.trusteeId}`,
      trusteeId: existing.trusteeId,
      trustee: existing,
    });

    await waitFor(() => {
      const companyNameInput = screen.getByTestId('trustee-company-name');
      expect(companyNameInput).toBeInTheDocument();
      expect(companyNameInput).toHaveValue('Original Company');
    });

    const companyNameInput = screen.getByTestId('trustee-company-name');
    await userEvent.clear(companyNameInput);
    await userEvent.type(companyNameInput, 'Updated Company Name');

    expect(companyNameInput).toHaveValue('Updated Company Name');
  });

  test('should display error messages for all empty required fields on submit', async () => {
    renderWithProps({
      action: 'create',
      cancelTo: '/trustees',
      trusteeId: '',
    });

    await waitFor(() => {
      expect(screen.getByTestId('trustee-first-name')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => {
      const firstNameError = document.getElementById('trustee-first-name-field-error-message');
      expect(firstNameError).toBeInTheDocument();
    });

    const lastNameError = document.getElementById('trustee-last-name-field-error-message');
    expect(lastNameError).toBeInTheDocument();

    const address1Error = document.getElementById('trustee-address1-field-error-message');
    expect(address1Error).toBeInTheDocument();

    const cityError = document.getElementById('trustee-city-field-error-message');
    expect(cityError).toBeInTheDocument();

    const stateError = document.getElementById('trustee-state-field-error-message');
    expect(stateError).toBeInTheDocument();

    const zipError = document.getElementById('trustee-zip-field-error-message');
    expect(zipError).toBeInTheDocument();

    const phoneError = document.getElementById('trustee-phone-field-error-message');
    expect(phoneError).toBeInTheDocument();

    const emailError = document.getElementById('trustee-email-field-error-message');
    expect(emailError).toBeInTheDocument();
  });

  test('should validate first name, last name, and middle name length limits', () => {
    expect(validateField('firstName', 'A'.repeat(15))).toBeUndefined();
    expect(validateField('firstName', 'A'.repeat(16))).toBeTruthy();
    expect(validateField('lastName', 'A'.repeat(20))).toBeUndefined();
    expect(validateField('lastName', 'A'.repeat(21))).toBeTruthy();
    expect(validateField('middleName', 'A'.repeat(15))).toBeUndefined();
    expect(validateField('middleName', 'A'.repeat(16))).toBeTruthy();
  });
});

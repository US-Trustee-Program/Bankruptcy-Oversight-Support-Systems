export type Person = {
  firstName: string;
  lastName: string;
  middleName?: string;
  generation?: string;
};

export type PhoneNumber = {
  number: string;
  extension?: string;
};

export type Address = {
  address1: string;
  address2?: string;
  address3?: string;
  city: string;
  state: string;
  zipCode: string;
  countryCode: 'US';
};

export type ContactInformation = {
  address: Address;
  phone?: PhoneNumber;
  email?: string;
  website?: string;
  companyName?: string;
};

export type ContactWithPartialPhoneAndAddress = Omit<
  Partial<ContactInformation>,
  'address' | 'phone'
> & {
  address?: Partial<Address>;
  phone?: Partial<PhoneNumber>;
  phones?: TypedPhoneNumber[];
};

export type PhoneType = 'direct' | 'fax' | 'home' | 'office' | 'personalMobile' | 'workMobile';
export type TypedPhoneNumber = PhoneNumber & { type: PhoneType };

/** Public contact information. Its phones are one Office number and, optionally, one Fax number. */
export type PublicContactInformation = Omit<ContactInformation, 'phone'> & {
  phones?: TypedPhoneNumber[];
};

/** The types a public number can have, in the order they are shown. */
export const PUBLIC_PHONE_TYPES: PhoneType[] = ['office', 'fax'];

/**
 * The phones of a public contact as stored now (`phones`) or before CAMS-997 (`phone`). Change
 * history keeps the old shape permanently.
 */
export type StoredPublicPhones = {
  phones?: TypedPhoneNumber[];
  phone?: Partial<PhoneNumber>;
};

export const MAX_PHONE_NUMBERS = 20;
export const MAX_EXTENSION_LENGTH = 6;

export const PHONE_TYPES = [
  'direct',
  'fax',
  'home',
  'office',
  'personalMobile',
  'workMobile',
] as const satisfies PhoneType[];

export const PHONE_TYPE_LABELS: Record<PhoneType, string> = {
  direct: 'Direct',
  fax: 'Fax',
  home: 'Home',
  office: 'Office',
  personalMobile: 'Personal Mobile',
  workMobile: 'Work Mobile',
};

function compareTypedPhoneNumbers(a: TypedPhoneNumber, b: TypedPhoneNumber): number {
  const typeCompare = PHONE_TYPES.indexOf(a.type) - PHONE_TYPES.indexOf(b.type);
  if (typeCompare !== 0) return typeCompare;
  const numberCompare = a.number.localeCompare(b.number);
  if (numberCompare !== 0) return numberCompare;
  return (a.extension ?? '').localeCompare(b.extension ?? '');
}

export function sortTypedPhoneNumbers(phones: TypedPhoneNumber[]): TypedPhoneNumber[] {
  return [...phones].sort(compareTypedPhoneNumbers);
}

export function normalizeContactPhones(
  contact: ContactWithPartialPhoneAndAddress | undefined,
): TypedPhoneNumber[] {
  if (!contact) return [];

  if (contact.phones?.length) {
    return contact.phones;
  }

  if (contact.phone?.number) {
    return [{ ...(contact.phone as PhoneNumber), type: 'direct' }];
  }

  return [];
}

/** The public numbers in either stored shape. A phone stored without a type is the Office number. */
export function normalizePublicPhones(contact: StoredPublicPhones | undefined): TypedPhoneNumber[] {
  if (contact?.phones) return contact.phones;
  if (!contact?.phone?.number) return [];
  return [{ ...contact.phone, number: contact.phone.number, type: 'office' }];
}

/** Public numbers in the order they are shown and edited: Office, then Fax. */
export function sortPublicPhones(phones: TypedPhoneNumber[]): TypedPhoneNumber[] {
  return [...phones].sort(
    (a, b) => PUBLIC_PHONE_TYPES.indexOf(a.type) - PUBLIC_PHONE_TYPES.indexOf(b.type),
  );
}

function getPublicPhone(
  contact: StoredPublicPhones | undefined,
  type: PhoneType,
): PhoneNumber | undefined {
  const typedPhone = normalizePublicPhones(contact).find((phone) => phone.type === type);
  if (!typedPhone) return undefined;
  const { type: _type, ...phone } = typedPhone;
  return phone;
}

/** The public Office number in either stored shape, without its type. */
export function getOfficePhone(contact: StoredPublicPhones | undefined): PhoneNumber | undefined {
  return getPublicPhone(contact, 'office');
}

/** The public Fax number, without its type. */
export function getFaxPhone(contact: StoredPublicPhones | undefined): PhoneNumber | undefined {
  return getPublicPhone(contact, 'fax');
}

/** Rewrites a public contact in either stored shape to the current one. */
export function normalizePublicContact<T extends StoredPublicPhones>(
  contact: T,
): Omit<T, 'phone' | 'phones'> & { phones: TypedPhoneNumber[] } {
  const { phone: _phone, phones: _phones, ...rest } = contact;
  return { ...rest, phones: normalizePublicPhones(contact) };
}

export function getPhonesToDisplay(
  typedPhonesEnabled: boolean,
  phones: TypedPhoneNumber[],
): TypedPhoneNumber[] {
  if (typedPhonesEnabled) return sortTypedPhoneNumbers(phones);
  return phones.filter((p) => p.type === 'direct').slice(0, 1);
}

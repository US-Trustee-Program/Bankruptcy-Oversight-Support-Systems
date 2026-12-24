import {
  Address,
  normalizePublicPhones,
  PhoneNumber,
  PhoneType,
  StoredPublicPhones,
} from '@common/cams/contact';
import { ZoomInfo } from '@common/cams/trustees';

/**
 * Formatting shared by the per-save trustee change email and the daily Zoom digest (CAMS-989),
 * so the same staff see the same values in both.
 */

export const ZOOM_ITEMS: { key: keyof ZoomInfo; label: string }[] = [
  { key: 'link', label: 'Link' },
  { key: 'phone', label: 'Phone' },
  { key: 'meetingId', label: 'Meeting ID' },
  { key: 'passcode', label: 'Passcode' },
  { key: 'accountEmail', label: 'Account Email' },
];

/** Street lines, then "City, ST, ZIP", then the country code, one per line. */
export function formatAddress(c: { address?: Partial<Address> | null }): string {
  if (!c.address) return '';
  const a = c.address;
  const streetLines = [a.address1, a.address2, a.address3].filter((v): v is string => Boolean(v));
  const cityStateZip = [a.city, a.state, a.zipCode].filter((v): v is string => Boolean(v));
  const parts = [...streetLines];
  if (cityStateZip.length) parts.push(cityStateZip.join(', '));
  if (a.countryCode) parts.push(a.countryCode);
  return parts.join('\n');
}

export function formatPhone(phone: Partial<PhoneNumber> | undefined | null): string {
  if (!phone?.number) return '';
  return phone.extension ? `${phone.number} x${phone.extension}` : phone.number;
}

type PublicPhoneItem = { label: string; format: (contact: StoredPublicPhones) => string };

function publicPhoneItem(label: string, type: PhoneType): PublicPhoneItem {
  return {
    label,
    format: (contact) =>
      formatPhone(normalizePublicPhones(contact).find((phone) => phone.type === type)),
  };
}

/**
 * The public phone lines of both emails. The API reads the trustee-public-office-fax flag with the
 * user's LaunchDarkly context and the dataflow with the anonymous one, so it must stay a global
 * on/off for the two emails to agree.
 */
export function getPublicPhoneItems(officeFaxEnabled: boolean): PublicPhoneItem[] {
  if (!officeFaxEnabled) return [publicPhoneItem('Phone', 'office')];
  // Not just "Office": the daily digest also lists USTP offices.
  return [publicPhoneItem('Office Phone', 'office'), publicPhoneItem('Fax', 'fax')];
}

/** The trustee's CAMS profile URL, or undefined when CAMS_FRONTEND_URL is unset or not http(s). */
export function buildTrusteeProfileLink(trusteeId: string): string | undefined {
  const frontendUrl = process.env.CAMS_FRONTEND_URL?.replace(/\/+$/, '');
  if (!frontendUrl || !/^https?:\/\//i.test(frontendUrl)) return undefined;
  return `${frontendUrl}/trustees/${trusteeId}`;
}

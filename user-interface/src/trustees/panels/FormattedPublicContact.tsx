import FormattedContact, { FormattedContactProps } from '@/lib/components/cams/FormattedContact';
import useFeatureFlags, {
  isFlagEnabled,
  TRUSTEE_PUBLIC_OFFICE_FAX,
} from '@/lib/hooks/UseFeatureFlags';
import { normalizePublicPhones, sortPublicPhones } from '@common/cams/contact';
import { PublicContactSnapshot } from '@common/cams/trustees';

type FormattedPublicContactProps = Omit<
  FormattedContactProps,
  'contact' | 'phones' | 'typedPhonesEnabled' | 'showPhoneTypeLabel'
> & {
  contact?: PublicContactSnapshot;
};

/**
 * A trustee's public contact, current or from change history. With the feature flag on it shows the
 * Office and Fax numbers, each labeled with its type. With the flag off it shows only the Office
 * number, without a label.
 */
export default function FormattedPublicContact(props: Readonly<FormattedPublicContactProps>) {
  const officeFaxEnabled = isFlagEnabled(useFeatureFlags(), TRUSTEE_PUBLIC_OFFICE_FAX);
  const phones = sortPublicPhones(normalizePublicPhones(props.contact)).filter(
    ({ type }) => officeFaxEnabled || type === 'office',
  );

  return <FormattedContact {...props} phones={phones} showPhoneTypeLabel={officeFaxEnabled} />;
}

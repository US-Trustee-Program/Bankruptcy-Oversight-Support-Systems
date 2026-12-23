import FormattedContact, { FormattedContactProps } from '@/lib/components/cams/FormattedContact';
import useFeatureFlags, {
  isFlagEnabled,
  TRUSTEE_PUBLIC_OFFICE_FAX,
} from '@/lib/hooks/UseFeatureFlags';
import { normalizePublicPhones } from '@common/cams/contact';
import { PublicContactSnapshot } from '@common/cams/trustees';

type FormattedPublicContactProps = Omit<
  FormattedContactProps,
  'contact' | 'phones' | 'typedPhonesEnabled' | 'showPhoneTypeLabel'
> & {
  contact?: PublicContactSnapshot;
};

/**
 * A trustee's public contact, current or from change history, with its Office number. The number is
 * labeled with its type only when the feature flag is on.
 */
export default function FormattedPublicContact(props: Readonly<FormattedPublicContactProps>) {
  const featureFlags = useFeatureFlags();
  const officePhones = normalizePublicPhones(props.contact).filter(({ type }) => type === 'office');

  return (
    <FormattedContact
      {...props}
      phones={officePhones}
      showPhoneTypeLabel={isFlagEnabled(featureFlags, TRUSTEE_PUBLIC_OFFICE_FAX)}
    />
  );
}

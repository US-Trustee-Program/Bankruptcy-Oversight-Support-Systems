import FormattedContact, { FormattedContactProps } from '@/lib/components/cams/FormattedContact';
import { getOfficePhone } from '@common/cams/contact';
import { PublicContactSnapshot } from '@common/cams/trustees';

type FormattedPublicContactProps = Omit<
  FormattedContactProps,
  'contact' | 'phones' | 'typedPhonesEnabled' | 'showPhoneTypeLabel'
> & {
  contact?: PublicContactSnapshot;
};

/** A trustee's public contact, current or from change history, with its Office number. */
export default function FormattedPublicContact(props: Readonly<FormattedPublicContactProps>) {
  const officePhone = getOfficePhone(props.contact);
  return <FormattedContact {...props} phones={officePhone ? [officePhone] : []} />;
}

import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';

export interface KeyDatesLoadErrorAlertProps {
  id: string;
}

/**
 * Lasting explanation for a key-dates form whose initial load failed. The global
 * alert goes away after a few seconds, but Save stays off, so the reason stays
 * on the page with it.
 */
export default function KeyDatesLoadErrorAlert(props: Readonly<KeyDatesLoadErrorAlertProps>) {
  return (
    <Alert
      id={props.id}
      type={UswdsAlertStyle.Error}
      inline={true}
      show={true}
      slim
      className="flush-left"
      message="Unable to load key dates for this appointment. Save is turned off so existing dates are not overwritten. Reload the page to try again."
    />
  );
}

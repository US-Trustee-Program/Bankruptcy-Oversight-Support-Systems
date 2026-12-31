import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';

/** What failed to load: the key dates themselves, or the appointment they belong to. */
export type KeyDatesLoadFailureSource = 'keyDates' | 'appointment';

export interface KeyDatesLoadErrorAlertProps {
  id: string;
  source?: KeyDatesLoadFailureSource;
}

const MESSAGES: Record<KeyDatesLoadFailureSource, string> = {
  keyDates:
    'Unable to load key dates for this appointment. Save is turned off so existing dates are not overwritten. Reload the page to try again.',
  appointment:
    "Unable to load this appointment's data. Save is turned off so existing dates aren't overwritten. Reload the page to try again.",
};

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
      message={MESSAGES[props.source ?? 'keyDates']}
    />
  );
}

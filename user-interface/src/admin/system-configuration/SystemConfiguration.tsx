import '@/lib/components/uswds/forms.scss';
import { useEffect, useState } from 'react';
import Api2 from '@/lib/models/api2';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import Button, { UswdsButtonStyle } from '@/lib/components/uswds/Button';
import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import {
  DataflowFailureNoticeWebhookStatus,
  SystemConfig,
  SystemConfigStatus,
} from '@common/cams/system-config';

const WEBHOOK_STATUS_MESSAGES: Record<
  Exclude<DataflowFailureNoticeWebhookStatus, 'configured'>,
  string
> = {
  'not-configured':
    'The Slack webhook is not set. No failure notices are sent until the Key Vault secret DATAFLOW-FAILURE-NOTICE-SLACK-WEBHOOK-URL is created for this environment.',
  'unresolved-reference':
    'The Slack webhook secret in Key Vault cannot be read. No failure notices are sent until the secret and its access are fixed.',
  'invalid-url':
    'The Slack webhook URL is not a valid hooks.slack.com URL. No failure notices are sent until the secret is corrected.',
};

export function SystemConfiguration() {
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [config, setConfig] = useState<SystemConfig | null>(null);
  const [failureNoticeEnabled, setFailureNoticeEnabled] = useState(true);
  const [webhookStatus, setWebhookStatus] = useState<DataflowFailureNoticeWebhookStatus | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await Api2.getSystemConfig();
        if (!active) return;
        const loaded = response.data as SystemConfigStatus;
        setConfig(loaded);
        setFailureNoticeEnabled(loaded.dataflowFailureNoticeEnabled);
        setWebhookStatus(loaded.dataflowFailureNoticeWebhookStatus);
      } catch (error) {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : String(error));
      } finally {
        if (active) setIsLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleSave() {
    setIsSaving(true);
    setSaveError(null);
    setSaveSuccess(false);
    try {
      const response = await Api2.updateSystemConfig({
        dataflowFailureNoticeEnabled: failureNoticeEnabled,
      });
      const saved = response.data as SystemConfig;
      setConfig(saved);
      setFailureNoticeEnabled(saved.dataflowFailureNoticeEnabled);
      setSaveSuccess(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsSaving(false);
    }
  }

  if (!isLoaded) {
    return <LoadingSpinner id="system-configuration-loading" />;
  }

  if (loadError) {
    return (
      <Alert
        id="system-configuration-load-error"
        message={`System configuration could not be loaded: ${loadError}`}
        type={UswdsAlertStyle.Error}
        role="alert"
        slim
        show
      />
    );
  }

  const isDirty = config?.dataflowFailureNoticeEnabled !== failureNoticeEnabled;

  return (
    <div className="system-configuration">
      <h2>System Configuration</h2>
      {webhookStatus && webhookStatus !== 'configured' && (
        <Alert
          id="system-configuration-webhook-status"
          message={WEBHOOK_STATUS_MESSAGES[webhookStatus]}
          type={UswdsAlertStyle.Warning}
          role="alert"
          slim
          show
        />
      )}
      {saveError && (
        <Alert
          id="system-configuration-save-error"
          message={`Changes could not be saved: ${saveError}`}
          type={UswdsAlertStyle.Error}
          role="alert"
          slim
          show
        />
      )}
      {saveSuccess && (
        <Alert
          id="system-configuration-save-success"
          message="System configuration saved."
          type={UswdsAlertStyle.Success}
          role="status"
          slim
          show
        />
      )}
      <fieldset className="usa-fieldset">
        <legend className="usa-legend">Dataflow failure notices</legend>
        <div className="usa-checkbox">
          <input
            className="usa-checkbox__input"
            id="dataflow-failure-notice-enabled"
            name="dataflow-failure-notice-enabled"
            type="checkbox"
            checked={failureNoticeEnabled}
            onChange={(event) => setFailureNoticeEnabled(event.target.checked)}
          />
          <label className="usa-checkbox__label" htmlFor="dataflow-failure-notice-enabled">
            Post dataflow failure notices to Slack
          </label>
        </div>
        <div className="usa-hint">
          When enabled, production dataflow failures are posted to the Slack workspace configured
          for the environment. When disabled, no notices are posted. Failures are still recorded in
          the queues and reported once notices are re-enabled.
        </div>
      </fieldset>
      <Button
        id="save-system-configuration-button"
        uswdsStyle={UswdsButtonStyle.Default}
        onClick={handleSave}
        disabled={!isDirty || isSaving}
      >
        Save
      </Button>
    </div>
  );
}

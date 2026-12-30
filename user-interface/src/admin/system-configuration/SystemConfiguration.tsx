import '@/lib/components/uswds/forms.scss';
import { useEffect, useState } from 'react';
import Api2 from '@/lib/models/api2';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import Button, { UswdsButtonStyle } from '@/lib/components/uswds/Button';
import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { useGlobalAlert } from '@/lib/hooks/UseGlobalAlert';
import { formatDateTime } from '@/lib/utils/datetime';
import {
  DATAFLOW_FAILURE_NOTICE_ENVIRONMENT_LABELS,
  DataflowFailureNoticeLastFailure,
  DataflowFailureNoticeWebhookStatus,
  isDataflowFailureNoticeEnvironmentLabel,
  SystemConfigStatus,
} from '@common/cams/system-config';

const WEBHOOK_STATUS_MESSAGES: Record<
  Exclude<DataflowFailureNoticeWebhookStatus, 'configured'>,
  string
> = {
  'not-configured':
    'The Slack webhook is not set. No failure notices are sent until a webhook URL is saved below.',
  'invalid-url':
    'The saved Slack webhook URL is not a valid hooks.slack.com URL. No failure notices are sent until a valid URL is saved below.',
};

function lastFailureMessage(lastFailure: DataflowFailureNoticeLastFailure): string {
  const when = formatDateTime(lastFailure.failedAt);
  switch (lastFailure.kind) {
    case 'list':
      return `The dataflow failure notice could not read the failure queues at ${when} (${lastFailure.reason}). No notice was sent. The next daily run will check the queues again.`;
    case 'read':
      return `The dataflow failure notice could not read ${lastFailure.reason} at ${when}. The next daily run will check again.`;
    case 'capture':
      return `The dataflow failure notice could not save failed messages to storage at ${when} (${lastFailure.reason}). No notice was sent and the messages stay in their queues. The next daily run will try again.`;
    case 'send':
      return `The last failure notice could not be delivered to Slack at ${when} (${lastFailure.reason}). While notices are enabled, the next run tries again.`;
  }
}

export function SystemConfiguration() {
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const globalAlert = useGlobalAlert();
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState<SystemConfigStatus | null>(null);
  const [failureNoticeEnabled, setFailureNoticeEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [environmentLabel, setEnvironmentLabel] = useState('');
  const [webhookStatus, setWebhookStatus] = useState<DataflowFailureNoticeWebhookStatus | null>(
    null,
  );
  const [lastFailure, setLastFailure] = useState<DataflowFailureNoticeLastFailure | null>(null);

  function applyConfig(config: SystemConfigStatus) {
    setSaved(config);
    setFailureNoticeEnabled(config.dataflowFailureNoticeEnabled);
    setWebhookUrl(config.dataflowFailureNoticeWebhookUrl);
    setEnvironmentLabel(config.dataflowFailureNoticeEnvironmentLabel ?? '');
    setWebhookStatus(config.dataflowFailureNoticeWebhookStatus);
    setLastFailure(config.dataflowFailureNoticeLastFailure ?? null);
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await Api2.getSystemConfig();
        if (!active) return;
        applyConfig(response.data as SystemConfigStatus);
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

  function handleCancel() {
    setSaveError(null);
    if (saved) applyConfig(saved);
  }

  async function handleSave() {
    setIsSaving(true);
    setSaveError(null);
    try {
      const response = await Api2.updateSystemConfig({
        dataflowFailureNoticeEnabled: failureNoticeEnabled && webhookUrl.trim() !== '',
        dataflowFailureNoticeWebhookUrl: webhookUrl.trim(),
        dataflowFailureNoticeEnvironmentLabel: isDataflowFailureNoticeEnvironmentLabel(
          environmentLabel,
        )
          ? environmentLabel
          : null,
      });
      applyConfig(response.data as SystemConfigStatus);
      globalAlert?.success('System configuration saved.');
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

  const hasWebhookUrl = webhookUrl.trim() !== '';
  const isDirty =
    saved?.dataflowFailureNoticeEnabled !== failureNoticeEnabled ||
    saved?.dataflowFailureNoticeWebhookUrl !== webhookUrl.trim() ||
    (saved?.dataflowFailureNoticeEnvironmentLabel ?? '') !== environmentLabel;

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
          inline
          show
          className="flush-left margin-top-3 margin-bottom-3"
        />
      )}
      {saveError && (
        <Alert
          id="system-configuration-save-error"
          message={`Changes could not be saved: ${saveError} Saved settings: notices ${saved?.dataflowFailureNoticeEnabled ? 'on' : 'off'}; webhook URL ${saved?.dataflowFailureNoticeWebhookUrl ? 'set' : 'not set'}; environment label ${saved?.dataflowFailureNoticeEnvironmentLabel ?? 'not set'}. Correct the changes and save again, or cancel to restore the saved settings.`}
          type={UswdsAlertStyle.Error}
          role="alert"
          slim
          inline
          show
          className="flush-left margin-top-3 margin-bottom-3"
        />
      )}
      <section className="margin-top-2" aria-labelledby="dataflow-failure-notices-heading">
        <h3 id="dataflow-failure-notices-heading">Dataflow failure notices</h3>
        <p className="usa-hint margin-top-1">
          Production dataflow failures are posted to the Slack channel set by the webhook URL below
          while notices are enabled. Failures are still recorded in the queues and reported once
          notices are re-enabled.
        </p>
        {lastFailure && (
          <Alert
            id="system-configuration-last-failure"
            message={lastFailureMessage(lastFailure)}
            type={UswdsAlertStyle.Warning}
            role="alert"
            slim
            inline
            show
            className="flush-left margin-top-3 margin-bottom-3"
          />
        )}
        <fieldset className="usa-fieldset margin-top-2">
          <legend className="usa-sr-only">Dataflow failure notice settings</legend>
          <div className="usa-form-group margin-top-2">
            <label className="usa-label" htmlFor="dataflow-failure-notice-webhook-url">
              Slack webhook URL
            </label>
            <div className="usa-hint margin-top-1" id="dataflow-failure-notice-webhook-url-hint">
              Must start with https://hooks.slack.com/services/. This is the incoming-webhook URL
              for the Slack channel that receives failure notices. Clear the field to remove the
              webhook.
            </div>
            <input
              className="usa-input margin-top-1"
              id="dataflow-failure-notice-webhook-url"
              name="dataflow-failure-notice-webhook-url"
              type="text"
              autoComplete="off"
              spellCheck={false}
              aria-describedby={
                saveError
                  ? 'dataflow-failure-notice-webhook-url-hint system-configuration-save-error'
                  : 'dataflow-failure-notice-webhook-url-hint'
              }
              value={webhookUrl}
              onChange={(event) => {
                setWebhookUrl(event.target.value);
              }}
            />
          </div>
          <div className="usa-form-group margin-top-3">
            <label className="usa-label" htmlFor="dataflow-failure-notice-environment-label">
              Environment label
            </label>
            <div
              className="usa-hint margin-top-1"
              id="dataflow-failure-notice-environment-label-hint"
            >
              Optional. Names this environment in the header of each failure notice, so a test post
              is not mistaken for a production failure. Set it in every environment that posts.
            </div>
            <select
              className="usa-select margin-top-1"
              id="dataflow-failure-notice-environment-label"
              name="dataflow-failure-notice-environment-label"
              aria-describedby="dataflow-failure-notice-environment-label-hint"
              value={environmentLabel}
              onChange={(event) => {
                setEnvironmentLabel(event.target.value);
              }}
            >
              <option value="">Not set</option>
              {DATAFLOW_FAILURE_NOTICE_ENVIRONMENT_LABELS.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="usa-checkbox margin-top-4">
            <input
              className="usa-checkbox__input"
              id="dataflow-failure-notice-enabled"
              name="dataflow-failure-notice-enabled"
              type="checkbox"
              checked={hasWebhookUrl && failureNoticeEnabled}
              disabled={!hasWebhookUrl}
              onChange={(event) => {
                setFailureNoticeEnabled(event.target.checked);
              }}
            />
            <label className="usa-checkbox__label" htmlFor="dataflow-failure-notice-enabled">
              Post dataflow failure notices to Slack
            </label>
          </div>
        </fieldset>
      </section>
      <div className="margin-top-3">
        <Button
          id="save-system-configuration-button"
          uswdsStyle={UswdsButtonStyle.Default}
          onClick={handleSave}
          disabled={!isDirty || isSaving}
        >
          Save
        </Button>
        {saveError && (
          <Button
            id="cancel-system-configuration-button"
            uswdsStyle={UswdsButtonStyle.Outline}
            onClick={handleCancel}
            disabled={isSaving}
            className="margin-left-1"
          >
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { isNotFoundError } from '../../common-errors/not-found-error';
import { BadRequestError } from '../../common-errors/bad-request';
import {
  FailureNoticeLastFailureState,
  RuntimeStateRepository,
  SystemConfigState,
} from '../gateways.types';
import {
  parseSlackWebhookUrl,
  slackWebhookStatus,
} from '../dataflows/dataflow-failure-notice/slack-webhook-url';
import {
  DataflowFailureNoticeEnvironmentLabel,
  DataflowFailureNoticeLastFailureKind,
  SystemConfig,
  SystemConfigStatus,
} from '@common/cams/system-config';

const MODULE_NAME = 'SYSTEM-CONFIG';
const STATE_TYPE = 'SYSTEM_CONFIG';
const LAST_FAILURE_TYPE = 'DATAFLOW_FAILURE_NOTICE_LAST_FAILURE';
const INVALID_WEBHOOK_URL =
  'Slack webhook URL must be a valid https://hooks.slack.com/services/ URL or empty';
const ENABLED_WITHOUT_WEBHOOK_URL =
  'A Slack webhook URL is required to turn on dataflow failure notices';

function repository(context: ApplicationContext): RuntimeStateRepository<SystemConfigState> {
  return factory.getRuntimeStateRepository<SystemConfigState>(context);
}

function lastFailureRepository(
  context: ApplicationContext,
): RuntimeStateRepository<FailureNoticeLastFailureState> {
  return factory.getRuntimeStateRepository<FailureNoticeLastFailureState>(context);
}

async function readState(context: ApplicationContext): Promise<SystemConfigState | undefined> {
  try {
    return await repository(context).read(STATE_TYPE);
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    return undefined;
  }
}

async function readLastFailure(
  context: ApplicationContext,
): Promise<FailureNoticeLastFailureState | undefined> {
  try {
    return await lastFailureRepository(context).read(LAST_FAILURE_TYPE);
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    return undefined;
  }
}

/** Records a failed send for the System Configuration screen. A bookkeeping failure is logged, not thrown. */
export async function recordDataflowFailureNoticeFailure(
  context: ApplicationContext,
  kind: DataflowFailureNoticeLastFailureKind,
  reason: string,
): Promise<void> {
  try {
    await lastFailureRepository(context).upsert({
      documentType: LAST_FAILURE_TYPE,
      failedAt: new Date().toISOString(),
      kind,
      reason,
    });
  } catch {
    context.logger.error(
      MODULE_NAME,
      'The failed notice could not be recorded for System Configuration.',
    );
  }
}

/** Clears the recorded failure once it no longer applies. A bookkeeping failure is logged, not thrown. */
export async function clearDataflowFailureNoticeFailure(
  context: ApplicationContext,
): Promise<void> {
  try {
    await lastFailureRepository(context).delete(LAST_FAILURE_TYPE);
  } catch {
    context.logger.error(MODULE_NAME, 'The recorded notice failure could not be cleared.');
  }
}

export async function getSystemConfig(context: ApplicationContext): Promise<SystemConfig> {
  const state = await readState(context);
  return {
    dataflowFailureNoticeEnabled: state?.dataflowFailureNoticeEnabled ?? false,
    dataflowFailureNoticeWebhookUrl: state?.dataflowFailureNoticeWebhookUrl ?? '',
    dataflowFailureNoticeEnvironmentLabel: state?.dataflowFailureNoticeEnvironmentLabel ?? null,
  };
}

/** Returns the saved configuration. A label that is not saved yet shows as `unsetLabel`. */
export async function getSystemConfigStatus(
  context: ApplicationContext,
  unsetLabel: DataflowFailureNoticeEnvironmentLabel | null = null,
): Promise<SystemConfigStatus> {
  const [config, lastFailure] = await Promise.all([
    getSystemConfig(context),
    readLastFailure(context),
  ]);
  return {
    ...config,
    dataflowFailureNoticeEnvironmentLabel:
      config.dataflowFailureNoticeEnvironmentLabel ?? unsetLabel,
    dataflowFailureNoticeWebhookStatus: slackWebhookStatus(config.dataflowFailureNoticeWebhookUrl),
    ...(lastFailure
      ? {
          dataflowFailureNoticeLastFailure: {
            failedAt: lastFailure.failedAt,
            kind: lastFailure.kind,
            reason: lastFailure.reason,
          },
        }
      : {}),
  };
}

export async function updateSystemConfig(
  context: ApplicationContext,
  update: SystemConfig,
): Promise<SystemConfigStatus> {
  const webhookUrl = update.dataflowFailureNoticeWebhookUrl.trim();
  if (webhookUrl && !parseSlackWebhookUrl(webhookUrl)) {
    throw new BadRequestError(MODULE_NAME, { message: INVALID_WEBHOOK_URL });
  }
  if (update.dataflowFailureNoticeEnabled && !webhookUrl) {
    throw new BadRequestError(MODULE_NAME, { message: ENABLED_WITHOUT_WEBHOOK_URL });
  }

  const previous = await getSystemConfig(context);
  await repository(context).upsert({
    documentType: STATE_TYPE,
    dataflowFailureNoticeEnabled: update.dataflowFailureNoticeEnabled,
    dataflowFailureNoticeWebhookUrl: webhookUrl,
    dataflowFailureNoticeEnvironmentLabel:
      update.dataflowFailureNoticeEnvironmentLabel ?? undefined,
    updatedBy: { id: context.session.user.id, name: context.session.user.name },
    updatedOn: new Date().toISOString(),
  });
  if (previous.dataflowFailureNoticeWebhookUrl !== webhookUrl) {
    // A failure to send through the old webhook says nothing about the new one.
    await clearDataflowFailureNoticeFailure(context);
  }

  context.logger.info(
    MODULE_NAME,
    `Dataflow failure notice set to ${update.dataflowFailureNoticeEnabled ? 'enabled' : 'disabled'} and Slack webhook URL ${webhookUrl ? 'set' : 'cleared'} by ${context.session.user.id}.`,
  );
  return getSystemConfigStatus(context);
}

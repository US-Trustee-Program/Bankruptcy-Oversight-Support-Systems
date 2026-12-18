import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { isNotFoundError } from '../../common-errors/not-found-error';
import { BadRequestError } from '../../common-errors/bad-request';
import { RuntimeStateRepository, SystemConfigState } from '../gateways.types';
import { parseSlackWebhookUrl } from '../dataflows/dataflow-failure-notice/slack-webhook-url';
import { SystemConfig, SystemConfigStatus } from '@common/cams/system-config';

const MODULE_NAME = 'SYSTEM-CONFIG';
const STATE_TYPE = 'SYSTEM_CONFIG';
const INVALID_WEBHOOK_URL =
  'Slack webhook URL must be a valid https://hooks.slack.com/services/ URL or empty';

function repository(context: ApplicationContext): RuntimeStateRepository<SystemConfigState> {
  return factory.getRuntimeStateRepository<SystemConfigState>(context);
}

async function readState(context: ApplicationContext): Promise<SystemConfigState | undefined> {
  try {
    return await repository(context).read(STATE_TYPE);
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    return undefined;
  }
}

export async function getSystemConfig(context: ApplicationContext): Promise<SystemConfig> {
  const state = await readState(context);
  return {
    dataflowFailureNoticeEnabled: state?.dataflowFailureNoticeEnabled ?? true,
    dataflowFailureNoticeWebhookUrl: state?.dataflowFailureNoticeWebhookUrl ?? '',
  };
}

export async function getSystemConfigStatus(
  context: ApplicationContext,
): Promise<SystemConfigStatus> {
  const config = await getSystemConfig(context);
  return {
    ...config,
    dataflowFailureNoticeWebhookStatus: factory
      .getFailureNoticeGateway(config.dataflowFailureNoticeWebhookUrl)
      .configStatus(),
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

  await repository(context).upsert({
    documentType: STATE_TYPE,
    dataflowFailureNoticeEnabled: update.dataflowFailureNoticeEnabled,
    dataflowFailureNoticeWebhookUrl: webhookUrl,
  });

  context.logger.info(
    MODULE_NAME,
    `Dataflow failure notice set to ${update.dataflowFailureNoticeEnabled ? 'enabled' : 'disabled'}; Slack webhook URL ${webhookUrl ? 'set' : 'cleared'}.`,
  );
  return getSystemConfigStatus(context);
}

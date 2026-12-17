import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { isNotFoundError } from '../../common-errors/not-found-error';
import { RuntimeStateRepository, SystemConfigState } from '../gateways.types';
import { SystemConfig, SystemConfigStatus } from '@common/cams/system-config';

const MODULE_NAME = 'SYSTEM-CONFIG';
const STATE_TYPE = 'SYSTEM_CONFIG';

function repository(context: ApplicationContext): RuntimeStateRepository<SystemConfigState> {
  return factory.getRuntimeStateRepository<SystemConfigState>(context);
}

export async function getSystemConfig(context: ApplicationContext): Promise<SystemConfig> {
  let state: SystemConfigState | undefined;
  try {
    state = await repository(context).read(STATE_TYPE);
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
  }
  return {
    dataflowFailureNoticeEnabled: state?.dataflowFailureNoticeEnabled ?? true,
  };
}

export async function getSystemConfigStatus(
  context: ApplicationContext,
): Promise<SystemConfigStatus> {
  const config = await getSystemConfig(context);
  return {
    ...config,
    dataflowFailureNoticeWebhookStatus: factory.getFailureNoticeGateway(context).configStatus(),
  };
}

export async function setDataflowFailureNoticeEnabled(
  context: ApplicationContext,
  enabled: boolean,
): Promise<SystemConfig> {
  await repository(context).upsert({
    documentType: STATE_TYPE,
    dataflowFailureNoticeEnabled: enabled,
  });
  context.logger.info(
    MODULE_NAME,
    `Dataflow failure notice set to ${enabled ? 'enabled' : 'disabled'}.`,
  );
  return { dataflowFailureNoticeEnabled: enabled };
}

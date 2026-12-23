import { app, InvocationContext, Timer } from '@azure/functions';
import ContextCreator from '../../azure/application-context-creator';
import { toAzureError } from '../../azure/functions';
import { buildFunctionName } from '../dataflows-common';
import { completeDataflowTrace } from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import { UserAccessUseCase } from '../../../lib/use-cases/user-access/user-access';

const MODULE_NAME = 'OFFBOARD-AD-LEAVERS';

async function timerTrigger(_ignore: Timer, invocationContext: InvocationContext): Promise<void> {
  const context = await ContextCreator.getApplicationContext({
    invocationContext,
  });
  const trace = context.observability.startTrace(invocationContext.invocationId);
  try {
    const useCase = new UserAccessUseCase(context);
    const { departedUserIds, permissionsRemoved, superUsersKept, permissionsFailed } =
      await useCase.offboardAdLeavers(context);
    completeDataflowTrace(
      context.observability,
      trace,
      MODULE_NAME,
      'timerTrigger',
      context.logger,
      {
        documentsWritten: permissionsRemoved,
        documentsFailed: permissionsFailed,
        success: true,
        additionalMetrics: [
          { name: 'DepartedUsers', value: departedUserIds.length },
          { name: 'SuperUsersKept', value: superUsersKept },
        ],
      },
    );
  } catch (error) {
    completeDataflowTrace(
      context.observability,
      trace,
      MODULE_NAME,
      'timerTrigger',
      context.logger,
      {
        documentsWritten: 0,
        documentsFailed: 0,
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
    );
    toAzureError(context.logger, MODULE_NAME, error);
  }
}

function setup() {
  app.timer(buildFunctionName(MODULE_NAME, 'timerTrigger'), {
    schedule: '0 30 5 * * *',
    handler: timerTrigger,
  });
}

export { timerTrigger };

export default {
  MODULE_NAME,
  setup,
};

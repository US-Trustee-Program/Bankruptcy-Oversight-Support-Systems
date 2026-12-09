import { app, InvocationContext, Timer } from '@azure/functions';
import ContextCreator from '../../azure/application-context-creator';
import { toAzureError } from '../../azure/functions';
import { buildFunctionName } from '../dataflows-common';
import { completeDataflowTrace } from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import { DailyZoomDigestUseCase } from '../../../lib/use-cases/dataflows/daily-zoom-digest';
import { isTooManyRequestsError } from '../../../lib/common-errors/too-many-requests-error';
import ModuleNames from '../module-names';

const MODULE_NAME = ModuleNames.DAILY_ZOOM_DIGEST;

// Just after midnight Eastern: 04:00 UTC in summer (EDT), 05:00 UTC in winter (EST). The use case
// only handles complete Eastern days not yet processed, so whichever firing is early is a no-op.
const SCHEDULE = '0 0 4,5 * * *';

export async function timerTrigger(
  _ignore: Timer,
  invocationContext: InvocationContext,
): Promise<void> {
  const context = await ContextCreator.getApplicationContext({ invocationContext });
  const trace = context.observability.startTrace(invocationContext.invocationId);
  try {
    const summary = await new DailyZoomDigestUseCase().run(context);
    completeDataflowTrace(
      context.observability,
      trace,
      MODULE_NAME,
      'timerTrigger',
      context.logger,
      {
        documentsWritten: summary.sent,
        documentsFailed: summary.failed,
        success: summary.failed === 0,
        details: { daysProcessed: summary.daysProcessed.join(',') },
      },
    );
  } catch (error) {
    if (isTooManyRequestsError(error)) {
      context.logger.warn(
        MODULE_NAME,
        'Rate limited (429). Daily Zoom digest skipped; will retry on next timer tick.',
      );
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
          error: 'rate-limited',
        },
      );
      return;
    }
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
    schedule: SCHEDULE,
    handler: timerTrigger,
  });
}

export default {
  MODULE_NAME,
  setup,
};

import { app, InvocationContext, Timer } from '@azure/functions';
import ContextCreator from '../../azure/application-context-creator';
import { toAzureError } from '../../azure/functions';
import { buildFunctionName } from '../dataflows-common';
import { completeDataflowTrace } from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import { DataflowFailureNoticeUseCase } from '../../../lib/use-cases/dataflows/dataflow-failure-notice/dataflow-failure-notice.use-case';
import ModuleNames from '../module-names';

const MODULE_NAME = ModuleNames.DATAFLOW_FAILURE_NOTICE;

const SCHEDULE = '%DATAFLOW_FAILURE_NOTICE_SCHEDULE%';

const CONFIGURATION_OUTCOMES = ['not-configured', 'invalid-url', 'unresolved-reference'];

const NOTICE_TIME_ZONE = 'America/Chicago';
const NOTICE_LOCAL_HOUR = 10;
const centralHour = new Intl.DateTimeFormat('en-US', {
  timeZone: NOTICE_TIME_ZONE,
  hour: '2-digit',
  hourCycle: 'h23',
});

/**
 * The schedule fires at 15:00 and 16:00 UTC so that one of the two runs is at 10:00 AM Central
 * whether or not daylight saving time is in effect. Only that run does work.
 */
export function isNoticeHour(now: Date): boolean {
  return Number(centralHour.format(now)) === NOTICE_LOCAL_HOUR;
}

export async function timerTrigger(
  _ignore: Timer,
  invocationContext: InvocationContext,
): Promise<void> {
  const context = await ContextCreator.getApplicationContext({ invocationContext });
  if (!isNoticeHour(new Date())) {
    context.logger.info(MODULE_NAME, 'Not 10:00 AM Central; skipping this run.');
    return;
  }
  const trace = context.observability.startTrace(invocationContext.invocationId);
  try {
    const summary = await new DataflowFailureNoticeUseCase().run(context);
    const failed = summary.outcome === 'send-failed';
    completeDataflowTrace(
      context.observability,
      trace,
      MODULE_NAME,
      'timerTrigger',
      context.logger,
      {
        documentsWritten: summary.outcome === 'sent' ? summary.messages : 0,
        documentsFailed: failed ? summary.messages : 0,
        success: !failed && !CONFIGURATION_OUTCOMES.includes(summary.outcome),
        details: { outcome: summary.outcome },
        ...(CONFIGURATION_OUTCOMES.includes(summary.outcome) ? { error: summary.outcome } : {}),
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
    throw error;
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

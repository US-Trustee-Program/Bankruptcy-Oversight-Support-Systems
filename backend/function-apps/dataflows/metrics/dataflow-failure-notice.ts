import { app, InvocationContext, Timer } from '@azure/functions';
import ContextCreator from '../../azure/application-context-creator';
import { toAzureError } from '../../azure/functions';
import { buildFunctionName } from '../dataflows-common';
import { completeDataflowTrace } from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import { DataflowFailureNoticeUseCase } from '../../../lib/use-cases/dataflows/dataflow-failure-notice/dataflow-failure-notice.use-case';
import ModuleNames from '../module-names';

const MODULE_NAME = ModuleNames.DATAFLOW_FAILURE_NOTICE;

// Must include the run at 10:00 AM Central that isNoticeHour checks, or no notice is sent.
const SCHEDULE = '0 0 15,16 * * *';

// Runs with no notice to send or no webhook saved are not logged or traced.
const SILENT_OUTCOMES = ['disabled', 'not-configured'];

const FAILED_OUTCOMES = ['send-failed', 'capture-failed', 'read-failed', 'list-failed'];

const NOTICE_TIME_ZONE = 'America/Chicago';
const NOTICE_LOCAL_HOUR = 10;
const centralHour = new Intl.DateTimeFormat('en-US', {
  timeZone: NOTICE_TIME_ZONE,
  hour: '2-digit',
  hourCycle: 'h23',
});

const HOUR_MS = 60 * 60_000;

/**
 * The schedule fires at 15:00 and 16:00 UTC so that one of the two runs is at 10:00 AM Central
 * whether or not daylight saving time is in effect. Only that run does work. The time is rounded
 * to the nearest hour first, so a run that starts slightly early or late still lands on its hour.
 */
export function isNoticeHour(now: Date): boolean {
  const nearestHour = new Date(Math.round(now.getTime() / HOUR_MS) * HOUR_MS);
  return Number(centralHour.format(nearestHour)) === NOTICE_LOCAL_HOUR;
}

export async function timerTrigger(
  _ignore: Timer,
  invocationContext: InvocationContext,
): Promise<void> {
  const context = await ContextCreator.getApplicationContext({ invocationContext });
  if (!isNoticeHour(new Date())) {
    return;
  }
  const trace = context.observability.startTrace(invocationContext.invocationId);
  try {
    const summary = await new DataflowFailureNoticeUseCase().run(context);
    if (SILENT_OUTCOMES.includes(summary.outcome)) {
      return;
    }
    const failed = FAILED_OUTCOMES.includes(summary.outcome);
    const reported = summary.outcome === 'sent' || summary.outcome === 'read-failed';
    completeDataflowTrace(
      context.observability,
      trace,
      MODULE_NAME,
      'timerTrigger',
      context.logger,
      {
        documentsWritten: reported ? summary.messages : 0,
        documentsFailed:
          (summary.outcome === 'send-failed' || summary.outcome === 'capture-failed'
            ? summary.messages
            : 0) + summary.undeleted,
        success: !failed && summary.outcome !== 'invalid-url' && summary.undeleted === 0,
        details: { outcome: summary.outcome },
        ...(summary.outcome === 'invalid-url' ? { error: summary.outcome } : {}),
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

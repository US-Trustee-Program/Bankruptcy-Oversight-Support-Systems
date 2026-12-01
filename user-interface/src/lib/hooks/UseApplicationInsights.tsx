import { ApplicationInsights, ITelemetryItem } from '@microsoft/applicationinsights-web';
import { ReactPlugin } from '@microsoft/applicationinsights-react-js';
import getAppConfiguration from '@/configuration/appConfiguration';

const appInsightsConnectionString = getAppConfiguration().applicationInsightsConnectionString;
const reactPlugin = new ReactPlugin();

const appInsights = new ApplicationInsights({
  config: {
    connectionString: appInsightsConnectionString,
    extensions: [reactPlugin],
    extensionConfig: {},
    enableAutoRouteTracking: true,
    disableAjaxTracking: false,
    disableExceptionTracking: false,
    autoTrackPageVisitTime: true,
    enableCorsCorrelation: true,
    enableRequestHeaderTracking: true,
    enableResponseHeaderTracking: true,
    enableDebug: true,
    maxAjaxCallsPerView: 2000,
    correlationHeaderExcludedDomains: ['launchdarkly.us'],
  },
});

if (appInsightsConnectionString) {
  appInsights.addTelemetryInitializer((env: ITelemetryItem) => {
    env.tags = env.tags || [];
    env.tags['ai.cloud.role'] = 'ustp.cams.web';
  });

  appInsights.loadAppInsights();

  appInsights.trackEvent(
    { name: 'Viewport Size' },
    { width: window.innerWidth, height: window.innerHeight },
  );
}

// App Insights rejects authenticated user ids containing these characters.
const INVALID_USER_ID_CHARACTERS = /[,;=| ]/;

// Tags webapp telemetry with the signed-in person's CAMS user id (never email) as
// App Insights' authenticated user id. No cookie, so a shared computer cannot carry
// one person's id to the next user; the id is set again on each app load.
export function setTelemetryUser(id: string) {
  if (!appInsightsConnectionString || !id || INVALID_USER_ID_CHARACTERS.test(id)) {
    return;
  }
  appInsights.setAuthenticatedUserContext(id, undefined, false);
}

export function clearTelemetryUser() {
  if (!appInsightsConnectionString) {
    return;
  }
  appInsights.clearAuthenticatedUserContext();
}

export function getAppInsights() {
  return { reactPlugin, appInsights };
}

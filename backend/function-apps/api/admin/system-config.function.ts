import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import ContextCreator from '../../azure/application-context-creator';
import { toAzureError, toAzureSuccess } from '../../azure/functions';
import { SystemConfigController } from '../../../lib/controllers/admin/system-config.controller';

const MODULE_NAME = 'SYSTEM-CONFIG-FUNCTION';

export default async function handler(
  request: HttpRequest,
  invocationContext: InvocationContext,
): Promise<HttpResponseInit> {
  const logger = ContextCreator.getLogger(invocationContext);

  try {
    const context = await ContextCreator.applicationContextCreator({
      invocationContext,
      request,
      logger,
    });

    context.session = await ContextCreator.getApplicationContextSession(context);
    const controller = new SystemConfigController();
    const response = await controller.handleRequest(context);
    return toAzureSuccess(response);
  } catch (error) {
    return toAzureError(logger, MODULE_NAME, error);
  }
}

app.http('system-config', {
  methods: ['GET', 'PUT'],
  authLevel: 'anonymous',
  handler,
  route: 'dev-tools/system-config',
});

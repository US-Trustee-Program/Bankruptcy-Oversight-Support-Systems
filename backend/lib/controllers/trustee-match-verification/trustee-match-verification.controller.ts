import { ApplicationContext } from '../../adapters/types/basic';
import { CamsHttpResponseInit, httpSuccess } from '../../adapters/utils/http-response';
import { getCamsError } from '../../common-errors/error-utilities';
import { BadRequestError } from '../../common-errors/bad-request';
import { UnauthorizedError } from '../../common-errors/unauthorized-error';
import { finalizeDeferrable } from '../../deferrable/finalize-deferrable';
import {
  EnrichedTrusteeMatchVerification,
  TrusteeMatchVerificationListItem,
} from '@common/cams/trustee-match-verification';
import { TrusteeMatchVerificationUseCase } from '../../use-cases/trustee-match-verification/trustee-match-verification.use-case';
import HttpStatusCodes from '@common/api/http-status-codes';
import { CamsRole } from '@common/cams/roles';

const MODULE_NAME = 'TRUSTEE-MATCH-VERIFICATION-CONTROLLER';

export class TrusteeMatchVerificationController {
  async handleRequest(
    context: ApplicationContext,
  ): Promise<
    CamsHttpResponseInit<
      EnrichedTrusteeMatchVerification | TrusteeMatchVerificationListItem[] | undefined
    >
  > {
    if (!context.featureFlags['trustee-verification-enabled']) {
      return { statusCode: 404 };
    }

    try {
      if (!context.session.user.roles.includes(CamsRole.DataVerifier)) {
        throw new UnauthorizedError(MODULE_NAME);
      }

      if (context.request.method === 'GET') {
        const id = context.request.params['id'];
        if (id) {
          return await this.getVerificationById(context, id);
        }
        return await this.getVerificationOrders(context);
      } else if (context.request.method === 'PATCH') {
        return await this.handlePatch(context);
      }
      throw new BadRequestError(MODULE_NAME, { message: 'Unsupported method.' });
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    } finally {
      await finalizeDeferrable(context);
    }
  }

  private async getVerificationOrders(
    context: ApplicationContext,
  ): Promise<CamsHttpResponseInit<TrusteeMatchVerificationListItem[]>> {
    const useCase = new TrusteeMatchVerificationUseCase();
    const data = await useCase.getVerifications(context, {
      statusParam: context.request.query.status as string | undefined,
    });

    return httpSuccess({
      body: {
        meta: { self: context.request.url },
        data,
      },
    });
  }

  private async getVerificationById(
    context: ApplicationContext,
    id: string,
  ): Promise<CamsHttpResponseInit<EnrichedTrusteeMatchVerification>> {
    const useCase = new TrusteeMatchVerificationUseCase();
    const enriched = await useCase.getEnrichedVerification(
      context,
      id,
      context.request.query['trusteeId'] as string | undefined,
    );

    return httpSuccess({
      body: {
        meta: { self: context.request.url },
        data: enriched,
      },
    });
  }

  private async handlePatch(
    context: ApplicationContext,
  ): Promise<CamsHttpResponseInit<EnrichedTrusteeMatchVerification | undefined>> {
    const id = context.request.params['id'];
    if (!id) {
      throw new BadRequestError(MODULE_NAME, { message: 'Missing verification ID.' });
    }

    const body = context.request.body as {
      action?: string;
      resolvedTrusteeId?: string;
      trusteeId?: string;
    };
    const useCase = new TrusteeMatchVerificationUseCase();

    if (body?.action === 'approve') {
      if (typeof body.resolvedTrusteeId !== 'string' || !body.resolvedTrusteeId) {
        throw new BadRequestError(MODULE_NAME, { message: 'Missing resolvedTrusteeId.' });
      }
      // The name is never taken from the client: approveVerification reads it from the trustee
      // record itself, which also rejects an unknown resolvedTrusteeId.
      await useCase.approveVerification(context, id, body.resolvedTrusteeId);
      return httpSuccess({ statusCode: HttpStatusCodes.NO_CONTENT });
    }

    if (body?.action === 'score-manual-candidate') {
      if (typeof body.trusteeId !== 'string' || !body.trusteeId) {
        throw new BadRequestError(MODULE_NAME, { message: 'Missing trusteeId.' });
      }
      const data = await useCase.scoreManualCandidate(context, id, body.trusteeId);
      return httpSuccess({
        body: {
          meta: { self: context.request.url },
          data,
        },
      });
    }

    throw new BadRequestError(MODULE_NAME, { message: 'Missing or invalid action.' });
  }
}

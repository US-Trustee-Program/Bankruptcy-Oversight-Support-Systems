import { PRIVILEGED_IDENTITY_CLEANUP_USER_REFERENCE } from '@common/cams/auditable';
import { CamsRole } from '@common/cams/roles';
import { ApplicationContext } from '../../adapters/types/basic';
import { CamsError } from '../../common-errors/cams-error';
import factory from '../../factory';
import { BASE_DELAY_MS, retryOnRateLimit } from '../dataflows/dataflow-backoff';
import { DEFAULT_INVOCATION_BUDGET_MS } from '../dataflows/invocation-budget';
import { UserAccessUseCase } from './user-access';

const MODULE_NAME = 'REMOVE-PRIVILEGED-IDENTITY-USE-CASE';

type CleanupOptions = {
  startedAt?: number;
  safeThresholdMs?: number;
  baseDelayMs?: number;
};

/** removed and failed count permissions; stillHolding counts people, read again after the removals. */
type CleanupSummary = { removed: number; failed: number; stillHolding: number };

/**
 * The one-time Privileged Identity cleanup (CAMS-1002): removes the Privileged Identity User
 * permission from everyone who holds it, through removePermission, so each removal is audited and
 * clears the person's cached sessions. That also ends their elevation, which counts only while they
 * hold the permission.
 *
 * Refuses to run while cams-role-assignments is off: Privileged Identity then works from AD groups,
 * so removing the permission would end nothing.
 *
 * Rate limited (429) Cosmos calls back off and retry in place. One failed removal is logged and the
 * rest continue. Running again finds only what is left, so that is the recovery path.
 */
async function removeFromEveryone(
  context: ApplicationContext,
  options: CleanupOptions = {},
): Promise<CleanupSummary> {
  if (!context.featureFlags['cams-role-assignments']) {
    throw new CamsError(MODULE_NAME, {
      message:
        'cams-role-assignments is off, so Privileged Identity works from AD groups; nothing was removed.',
    });
  }

  const {
    startedAt = Date.now(),
    safeThresholdMs = DEFAULT_INVOCATION_BUDGET_MS,
    baseDelayMs = BASE_DELAY_MS,
  } = options;
  const { logger } = context;

  async function withRetry<T>(description: string, operation: () => Promise<T>): Promise<T> {
    const outcome = await retryOnRateLimit(operation, {
      startedAt,
      safeThresholdMs,
      baseDelayMs,
      onBackoff: (attempt, backoffMs) =>
        logger.info(
          MODULE_NAME,
          `RU-throttled ${description} (attempt ${attempt}) — backing off ${backoffMs}ms before retry.`,
        ),
    });
    if (outcome.kind === 'escape') {
      throw new Error(`Throttled past the invocation budget ${description}.`);
    }
    return outcome.value;
  }

  const readHeld = () =>
    withRetry('reading Privileged Identity User permissions', () =>
      factory
        .getUserRoleAssignmentRepository(context)
        .findActiveByFilter({ roles: [CamsRole.PrivilegedIdentityUser] }),
    );

  const userAccess = new UserAccessUseCase(context);
  let removed = 0;
  let failed = 0;
  for (const { userId, id } of await readHeld()) {
    try {
      await withRetry(`removing the permission of user ${userId}`, () =>
        userAccess.removePermission(
          context,
          { userId, permissionId: id },
          PRIVILEGED_IDENTITY_CLEANUP_USER_REFERENCE,
          (write) => withRetry(`writing an audit record for user ${userId}`, write),
        ),
      );
      removed++;
    } catch (originalError) {
      failed++;
      // Only the message: the Mongo adapter attaches the query and the item to its errors.
      logger.error(
        MODULE_NAME,
        `Failed to remove Privileged Identity User from user ${userId}: ${originalError.message}`,
      );
    }
  }

  const stillHolding = new Set((await readHeld()).map(({ userId }) => userId)).size;
  return { removed, failed, stillHolding };
}

const RemovePrivilegedIdentity = { removeFromEveryone };

export default RemovePrivilegedIdentity;

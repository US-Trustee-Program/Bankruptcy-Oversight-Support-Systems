import { describe, test, expect, vi, beforeEach } from 'vitest';
import { InvocationContext } from '@azure/functions';
import ApplicationContextCreator from '../../azure/application-context-creator';

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: 'division-change-cleanup',
    extraOutputs: new Map(),
    log: vi.fn(),
  }) as unknown as InvocationContext;

describe('division-change-cleanup handleFixPoison', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('logs only the orphaned and current case IDs, not the message payload', async () => {
    const { handleFixPoison } = await import('./division-change-cleanup');
    const invocationContext = makeInvocationContext();
    const logger = ApplicationContextCreator.getLogger(invocationContext);
    vi.spyOn(ApplicationContextCreator, 'getLogger').mockReturnValue(logger);
    const logSpy = vi.spyOn(logger, 'error');

    const message = {
      orphanedCaseId: '081-24-00001',
      currentCaseId: '081-24-00002',
      bCase: { debtorName: 'PRIVATE DEBTOR', taxId: '12-3456789' },
    };

    await handleFixPoison(message, invocationContext);

    expect(logSpy).toHaveBeenCalledWith(
      'DIVISION-CHANGE-CLEANUP-MIGRATION',
      'Poison message case IDs: orphaned=081-24-00001 current=081-24-00002',
    );
    const allLoggedText = logSpy.mock.calls.map((call) => JSON.stringify(call)).join(' ');
    expect(allLoggedText).not.toContain('PRIVATE DEBTOR');
    expect(allLoggedText).not.toContain('12-3456789');
  });

  test.each([
    { description: 'message is null', message: null },
    { description: 'message is missing both case IDs', message: { unexpected: 'shape' } },
  ])('logs "unknown" case IDs when $description', async ({ message }) => {
    const { handleFixPoison } = await import('./division-change-cleanup');
    const invocationContext = makeInvocationContext();
    const logger = ApplicationContextCreator.getLogger(invocationContext);
    vi.spyOn(ApplicationContextCreator, 'getLogger').mockReturnValue(logger);
    const logSpy = vi.spyOn(logger, 'error');

    await handleFixPoison(message as unknown as Record<string, unknown>, invocationContext);

    expect(logSpy).toHaveBeenCalledWith(
      'DIVISION-CHANGE-CLEANUP-MIGRATION',
      'Poison message case IDs: orphaned=unknown current=unknown',
    );
  });
});

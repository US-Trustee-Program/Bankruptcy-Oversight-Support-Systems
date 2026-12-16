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

    expect(logSpy).toHaveBeenNthCalledWith(
      1,
      'DIVISION-CHANGE-CLEANUP-MIGRATION',
      expect.stringContaining('Poison message received on fix queue'),
    );
    expect(logSpy).toHaveBeenNthCalledWith(
      2,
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
    {
      description: 'currentCaseId is missing',
      message: { orphanedCaseId: '081-24-00001' },
      expected: 'orphaned=081-24-00001 current=unknown',
    },
    {
      description: 'orphanedCaseId is missing',
      message: { currentCaseId: '081-24-00002' },
      expected: 'orphaned=unknown current=081-24-00002',
    },
    { description: 'orphanedCaseId is an empty string', message: { orphanedCaseId: '' } },
    {
      description: 'currentCaseId is not a string',
      message: { currentCaseId: 12345 },
      expected: 'orphaned=unknown current=invalid',
    },
    {
      description: 'orphanedCaseId holds a name and tax ID',
      message: { orphanedCaseId: 'PRIVATE DEBTOR 12-3456789' },
      expected: 'orphaned=invalid current=unknown',
    },
  ])('logs the expected case IDs when $description', async ({ message, expected }) => {
    const { handleFixPoison } = await import('./division-change-cleanup');
    const invocationContext = makeInvocationContext();
    const logger = ApplicationContextCreator.getLogger(invocationContext);
    vi.spyOn(ApplicationContextCreator, 'getLogger').mockReturnValue(logger);
    const logSpy = vi.spyOn(logger, 'error');

    await handleFixPoison(message as unknown as Record<string, unknown>, invocationContext);

    expect(logSpy).toHaveBeenNthCalledWith(
      2,
      'DIVISION-CHANGE-CLEANUP-MIGRATION',
      `Poison message case IDs: ${expected ?? 'orphaned=unknown current=unknown'}`,
    );
  });
});

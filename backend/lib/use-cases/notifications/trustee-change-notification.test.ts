import { vi } from 'vitest';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import {
  NotificationRecipient,
  TrusteeChangeDigest,
  TrusteeChangeField,
  TrusteeChangeSet,
} from '@common/cams/notifications';
import { TrusteeChangeNotificationUseCase } from './trustee-change-notification';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { MockNotificationGateway } from '../../testing/mock-gateways/mock-notification.gateway';
import { CamsError } from '../../common-errors/cams-error';
import {
  notificationCompleteMessage,
  notificationNoRecipientsMessage,
} from './trustee-change-notification-log';

function buildField(overrides: Partial<TrusteeChangeField> = {}): TrusteeChangeField {
  return {
    label: 'Public Contact',
    comparisons: [{ before: 'old@example.test', after: 'new@example.test' }],
    category: 'profile',
    section: 'appointment',
    ...overrides,
  };
}

function buildChangeSet(
  fields: TrusteeChangeField[],
  overrides: Partial<TrusteeChangeSet> = {},
): TrusteeChangeSet {
  return {
    trusteeId: 'trustee-1',
    trusteeName: 'Henry Green',
    fields,
    chapters: ['7'],
    ...overrides,
  };
}

const CHAPTER_OVERSIGHT_RECIPIENT: NotificationRecipient = {
  covers: ['chapter:7'],
  recipientAddresses: ['ch-oversight@example.test'],
  displayName: 'Chapter 7 Oversight',
};

const ZOOM_341_RECIPIENT: NotificationRecipient = {
  covers: ['category:zoom-341'],
  recipientAddresses: ['zoom-341@example.test'],
  displayName: '341 Meeting Oversight',
};

const SUBV_RECIPIENT: NotificationRecipient = {
  covers: ['chapter:11-subchapter-v'],
  recipientAddresses: ['subv@example.test'],
  displayName: 'Subchapter V Oversight',
};

function seedRouting(rows: NotificationRecipient[]) {
  return vi
    .spyOn(MockMongoRepository.prototype, 'findRecipientsByRoutingKeys')
    .mockImplementation(async (keys: string[]) =>
      rows.filter((row) => row.covers.some((c) => keys.includes(c))),
    );
}

describe('TrusteeChangeNotificationUseCase', () => {
  let context: ApplicationContext;
  let useCase: TrusteeChangeNotificationUseCase;
  let mockGateway: MockNotificationGateway;

  beforeEach(async () => {
    vi.restoreAllMocks();
    delete process.env.DEFAULT_NOTIFICATION_RECIPIENT;
    delete process.env.ADMIN_NOTIFICATION_EMAIL;
    context = await createMockApplicationContext();
    mockGateway = MockNotificationGateway.getInstance();
    mockGateway.clear();
    useCase = new TrusteeChangeNotificationUseCase(context);
  });

  test('returns without dispatching when the change set is empty', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);

    await useCase.notify(context, buildChangeSet([]));

    expect(mockGateway.getRecorded()).toEqual([]);
  });

  test('dispatches one notification to the chapter oversight recipient for a profile change', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);

    await useCase.notify(context, buildChangeSet([buildField()]));

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(1);
    expect(recorded[0].to).toBe(CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0]);
    expect(recorded[0].toDisplayName).toBe(CHAPTER_OVERSIGHT_RECIPIENT.displayName);
    expect(recorded[0].subject).toBe('Trustee Information Changed: Henry Green (Chapter 7)');
    expect(recorded[0].correlationId).toBe(context.invocationId);
    expect(recorded[0].trusteeId).toBe('trustee-1');
  });

  test('logs a completion line tying the run back to the trusteeId', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    const infoSpy = vi.spyOn(context.logger, 'info');

    await useCase.notify(context, buildChangeSet([buildField()]));

    expect(infoSpy).toHaveBeenCalledWith(
      expect.any(String),
      notificationCompleteMessage('trustee-1', 1, 0),
    );
  });

  test('archives the sent email keyed by the ACS messageId', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    const archiveSpy = vi
      .spyOn(MockMongoRepository.prototype, 'archiveSentEmail')
      .mockResolvedValue(undefined);

    const changeSet = buildChangeSet([buildField()]);
    await useCase.notify(context, changeSet);

    const recorded = mockGateway.getRecorded();
    expect(archiveSpy).toHaveBeenCalledTimes(1);
    expect(archiveSpy).toHaveBeenCalledWith({
      messageId: 'mock-message-id-1',
      recipientAddress: CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0],
      changeSet,
    });
    expect(recorded).toHaveLength(1);
  });

  test('archives each address separately when a routing record has multiple recipients', async () => {
    seedRouting([
      {
        ...CHAPTER_OVERSIGHT_RECIPIENT,
        recipientAddresses: ['primary@example.test', 'backup@example.test'],
      },
    ]);
    const archiveSpy = vi
      .spyOn(MockMongoRepository.prototype, 'archiveSentEmail')
      .mockResolvedValue(undefined);

    await useCase.notify(context, buildChangeSet([buildField()]));

    expect(archiveSpy).toHaveBeenCalledTimes(2);
    const archivedAddresses = archiveSpy.mock.calls.map((call) => call[0].recipientAddress).sort();
    expect(archivedAddresses).toEqual(['backup@example.test', 'primary@example.test']);
  });

  test('still sends and reports success when archiving the sent email fails', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    vi.spyOn(MockMongoRepository.prototype, 'archiveSentEmail').mockRejectedValue(
      new Error('archive write failed'),
    );
    const errorSpy = vi.spyOn(context.logger, 'error');

    const summary = await useCase.notify(context, buildChangeSet([buildField()]));

    expect(mockGateway.getRecorded()).toHaveLength(1);
    expect(summary).toEqual({ attempted: 1, failed: 0, failures: [] });
    expect(
      errorSpy.mock.calls.some(
        (call) =>
          typeof call[1] === 'string' &&
          call[1].includes('Failed to archive sent trustee change notification'),
      ),
    ).toBe(true);
  });

  test('does not archive when ACS synchronously rejects the send (e.g. Suppressed) -- it forwards immediately instead', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    process.env.ADMIN_NOTIFICATION_EMAIL = 'admin@example.test';
    const archiveSpy = vi.spyOn(MockMongoRepository.prototype, 'archiveSentEmail');
    vi.spyOn(mockGateway, 'send').mockRejectedValueOnce(
      new CamsError('ACS-NOTIFICATION-GATEWAY', {
        message:
          "Email service rejected the message with status 'Suppressed' (id: msg-suppressed-1)",
        data: { reason: 'send', messageId: 'msg-suppressed-1' },
      }),
    );

    const changeSet = buildChangeSet([buildField()]);
    const summary = await useCase.notify(context, changeSet);

    expect(archiveSpy).not.toHaveBeenCalled();
    expect(summary).toEqual({
      attempted: 1,
      failed: 1,
      failures: [
        {
          address: CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0],
          reason: 'send',
          message: expect.stringContaining('Suppressed'),
        },
      ],
    });
  });

  test('forwards the compiled notification content to the admin immediately on a synchronous send failure', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    process.env.ADMIN_NOTIFICATION_EMAIL = 'admin@example.test';
    vi.spyOn(mockGateway, 'send').mockRejectedValueOnce(
      new CamsError('ACS-NOTIFICATION-GATEWAY', {
        message:
          "Email service rejected the message with status 'Suppressed' (id: msg-suppressed-1)",
        data: { reason: 'send', messageId: 'msg-suppressed-1' },
      }),
    );

    await useCase.notify(context, buildChangeSet([buildField()]));

    const recorded = mockGateway.getRecorded();
    const adminEmail = recorded.find((n) => n.to === 'admin@example.test');
    expect(adminEmail).toBeDefined();
    expect(adminEmail!.subject).toBe(
      '[Undeliverable] Trustee Information Changed: Henry Green (Chapter 7)',
    );
    expect(adminEmail!.html).toContain(CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0]);
    expect(adminEmail!.html).toContain('<hr>');
    expect(adminEmail!.text).toContain(CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0]);
  });

  test('does not forward to admin, and logs instead, when ADMIN_NOTIFICATION_EMAIL is not configured', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    vi.spyOn(mockGateway, 'send').mockRejectedValueOnce(
      new CamsError('ACS-NOTIFICATION-GATEWAY', {
        message: "Email service rejected the message with status 'Suppressed' (id: msg-1)",
        data: { reason: 'send', messageId: 'msg-1' },
      }),
    );
    const errorSpy = vi.spyOn(context.logger, 'error');

    await useCase.notify(context, buildChangeSet([buildField()]));

    expect(mockGateway.getRecorded()).toEqual([]);
    expect(
      errorSpy.mock.calls.some(
        (call) =>
          typeof call[1] === 'string' && call[1].includes('ADMIN_NOTIFICATION_EMAIL is not'),
      ),
    ).toBe(true);
  });

  test('does not forward to admin for a transient connection failure', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    process.env.ADMIN_NOTIFICATION_EMAIL = 'admin@example.test';
    vi.spyOn(mockGateway, 'send').mockRejectedValueOnce(
      new CamsError('ACS-NOTIFICATION-GATEWAY', {
        message: 'Unable to connect to the email service',
        data: { reason: 'connection' },
      }),
    );

    await useCase.notify(context, buildChangeSet([buildField()]));

    expect(mockGateway.getRecorded()).toEqual([]);
  });

  test('logs an error without masking the original send failure when the admin forward itself fails', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    process.env.ADMIN_NOTIFICATION_EMAIL = 'admin@example.test';
    vi.spyOn(mockGateway, 'send').mockImplementation(async (notification) => {
      if (notification.to === 'admin@example.test') {
        throw new Error('admin forward failed too');
      }
      throw new CamsError('ACS-NOTIFICATION-GATEWAY', {
        message: "Email service rejected the message with status 'Suppressed' (id: msg-1)",
        data: { reason: 'send', messageId: 'msg-1' },
      });
    });
    const errorSpy = vi.spyOn(context.logger, 'error');

    const summary = await useCase.notify(context, buildChangeSet([buildField()]));

    expect(summary.failed).toBe(1);
    expect(summary.failures[0].reason).toBe('send');
    expect(
      errorSpy.mock.calls.some(
        (call) =>
          typeof call[1] === 'string' &&
          call[1].includes('Failed to forward undeliverable trustee change notification'),
      ),
    ).toBe(true);
  });

  test('does not attempt to archive when a send fails without a messageId (e.g. connection failure)', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    const archiveSpy = vi.spyOn(MockMongoRepository.prototype, 'archiveSentEmail');
    vi.spyOn(mockGateway, 'send').mockRejectedValue(
      new CamsError('ACS-NOTIFICATION-GATEWAY', {
        message: 'Unable to connect to the email service',
        data: { reason: 'connection' },
      }),
    );

    const summary = await useCase.notify(context, buildChangeSet([buildField()]));

    expect(archiveSpy).not.toHaveBeenCalled();
    expect(summary.failures[0].reason).toBe('connection');
  });

  test('dispatches to all addresses when a routing record has multiple recipients', async () => {
    seedRouting([
      {
        ...CHAPTER_OVERSIGHT_RECIPIENT,
        recipientAddresses: ['primary@example.test', 'backup@example.test'],
      },
    ]);

    await useCase.notify(context, buildChangeSet([buildField()]));

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(2);
    const addresses = recorded.map((n) => n.to).sort();
    expect(addresses).toEqual(['backup@example.test', 'primary@example.test']);
  });

  test('falls back to DEFAULT_NOTIFICATION_RECIPIENT env var when no routing record matches', async () => {
    seedRouting([]);
    process.env.DEFAULT_NOTIFICATION_RECIPIENT = 'fallback@example.test';

    await useCase.notify(context, buildChangeSet([buildField()]));

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(1);
    expect(recorded[0].to).toBe('fallback@example.test');
  });

  test('dispatches twice for a multi-category change with two unique recipients', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT, ZOOM_341_RECIPIENT]);

    await useCase.notify(
      context,
      buildChangeSet([
        buildField({ label: 'Name', category: 'profile', section: 'appointment' }),
        buildField({
          label: 'Zoom Info',
          category: 'zoom-341',
          section: 'meeting',
          comparisons: [{ before: 'old', after: 'new' }],
        }),
      ]),
    );

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(2);
    const addresses = recorded.map((n) => n.to).sort();
    expect(addresses).toEqual(
      [
        CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0],
        ZOOM_341_RECIPIENT.recipientAddresses[0],
      ].sort(),
    );
    for (const n of recorded) {
      expect(n.html).toContain('Name');
      expect(n.html).toContain('Zoom Info');
    }
  });

  test('dedupes recipients case-insensitively when categories resolve to the same address', async () => {
    seedRouting([
      CHAPTER_OVERSIGHT_RECIPIENT,
      { ...ZOOM_341_RECIPIENT, recipientAddresses: ['CH-OVERSIGHT@example.test'] },
    ]);

    await useCase.notify(
      context,
      buildChangeSet([
        buildField({ category: 'profile', section: 'appointment' }),
        buildField({
          label: 'Zoom Info',
          category: 'zoom-341',
          section: 'meeting',
          comparisons: [{ before: 'old', after: 'new' }],
        }),
      ]),
    );

    expect(mockGateway.getRecorded()).toHaveLength(1);
  });

  test('dedupes only the overlapping address, keeping the unique one from a partially-overlapping recipient', async () => {
    seedRouting([
      CHAPTER_OVERSIGHT_RECIPIENT,
      {
        ...ZOOM_341_RECIPIENT,
        recipientAddresses: [
          CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0],
          'unique@example.test',
        ],
      },
    ]);

    await useCase.notify(
      context,
      buildChangeSet([
        buildField({ category: 'profile', section: 'appointment' }),
        buildField({
          label: 'Zoom Info',
          category: 'zoom-341',
          section: 'meeting',
          comparisons: [{ before: 'old', after: 'new' }],
        }),
      ]),
    );

    const addresses = mockGateway.getRecorded().map((n) => n.to);
    expect(addresses).toEqual([
      CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0],
      'unique@example.test',
    ]);
  });

  test('drops the dispatch with an error log when no record or env var fallback exists', async () => {
    seedRouting([]);
    const errorSpy = vi.spyOn(context.logger, 'error');
    const infoSpy = vi.spyOn(context.logger, 'info');

    const summary = await useCase.notify(context, buildChangeSet([buildField()]));

    expect(mockGateway.getRecorded()).toEqual([]);
    // The trustee data report reads this line as a failed notification.
    expect(infoSpy).toHaveBeenCalledWith(
      expect.any(String),
      notificationNoRecipientsMessage('trustee-1'),
    );
    expect(errorSpy).toHaveBeenCalled();
    expect(errorSpy.mock.calls[0][1]).toContain('No mailing list is configured');
    expect(summary).toEqual({
      attempted: 0,
      failed: 1,
      failures: [
        {
          reason: 'skipped',
          message: expect.stringContaining('No mailing list is configured'),
        },
      ],
    });
  });

  test('routes a SubV profile change to the SubV recipient', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT, SUBV_RECIPIENT]);

    await useCase.notify(
      context,
      buildChangeSet([buildField()], { chapters: ['11-subchapter-v'] }),
    );

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(1);
    expect(recorded[0].to).toBe(SUBV_RECIPIENT.recipientAddresses[0]);
  });

  test('logs a tagged error and reports a failure for a profile change with no chapters (no routing keys resolve)', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);
    const errorSpy = vi.spyOn(context.logger, 'error');

    const summary = await useCase.notify(
      context,
      buildChangeSet([buildField()], { chapters: undefined }),
    );

    expect(mockGateway.getRecorded()).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();
    expect(errorSpy.mock.calls[0][1]).toContain('[notification-send-failure]');
    expect(summary).toEqual({
      attempted: 0,
      failed: 1,
      failures: [
        {
          reason: 'skipped',
          message: expect.any(String),
        },
      ],
    });
  });

  test('dispatches to each chapter oversight recipient when the trustee has multiple chapter appointments', async () => {
    const routingSpy = seedRouting([CHAPTER_OVERSIGHT_RECIPIENT, SUBV_RECIPIENT]);

    await useCase.notify(
      context,
      buildChangeSet([buildField()], { chapters: ['7', '11-subchapter-v'] }),
    );

    expect(routingSpy).toHaveBeenCalledTimes(1);
    expect(routingSpy).toHaveBeenCalledWith(['chapter:7', 'chapter:11-subchapter-v']);
    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(2);
    const addresses = recorded.map((n) => n.to).sort();
    expect(addresses).toEqual(
      [
        CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0],
        SUBV_RECIPIENT.recipientAddresses[0],
      ].sort(),
    );
  });

  test('sends once when a single recipient record covers multiple requested chapters', async () => {
    seedRouting([
      {
        ...CHAPTER_OVERSIGHT_RECIPIENT,
        covers: ['chapter:7', 'chapter:11-subchapter-v'],
      },
    ]);

    await useCase.notify(
      context,
      buildChangeSet([buildField()], { chapters: ['7', '11-subchapter-v'] }),
    );

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(1);
    expect(recorded[0].to).toBe(CHAPTER_OVERSIGHT_RECIPIENT.recipientAddresses[0]);
  });

  test('resolves all routing keys for a change in a single batched query', async () => {
    const routingSpy = seedRouting([CHAPTER_OVERSIGHT_RECIPIENT, ZOOM_341_RECIPIENT]);

    await useCase.notify(
      context,
      buildChangeSet([
        buildField({ label: 'Name', category: 'profile', section: 'appointment' }),
        buildField({
          label: 'Zoom Info',
          category: 'zoom-341',
          section: 'meeting',
          comparisons: [{ before: 'old', after: 'new' }],
        }),
      ]),
    );

    expect(routingSpy).toHaveBeenCalledTimes(1);
    expect(routingSpy).toHaveBeenCalledWith(['chapter:7', 'category:zoom-341']);
  });

  describe('daily Zoom digest (CAMS-989)', () => {
    const digest: TrusteeChangeDigest = {
      day: '2026-12-07',
      zoom: [{ label: 'Meeting ID', current: '333', previous: '111' }],
      publicContact: [{ label: 'Name', current: 'Henry Green' }],
      offices: [],
      chapters: [],
      zoomChangedBy: ['Natarajan, Priya'],
      publicContactChangedBy: [],
      appointments: [],
    };

    test('sends a digest with no fields to the 341 Meeting Oversight list', async () => {
      seedRouting([ZOOM_341_RECIPIENT]);

      await useCase.notify(context, buildChangeSet([], { digest }));

      expect(mockGateway.getRecorded().map((sent) => sent.to)).toEqual([
        ZOOM_341_RECIPIENT.recipientAddresses[0],
      ]);
    });

    test('sends a digest only to the 341 list, whatever its fields and chapters', async () => {
      const routingSpy = seedRouting([CHAPTER_OVERSIGHT_RECIPIENT, ZOOM_341_RECIPIENT]);

      await useCase.notify(
        context,
        buildChangeSet([buildField({ category: 'profile' })], { chapters: ['7'], digest }),
      );

      expect(routingSpy).toHaveBeenCalledWith(['category:zoom-341']);
      expect(mockGateway.getRecorded().map((sent) => sent.to)).toEqual([
        ZOOM_341_RECIPIENT.recipientAddresses[0],
      ]);
    });
  });

  test('groups dispatch by category, not by field count', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);

    await useCase.notify(
      context,
      buildChangeSet([
        buildField({ label: 'Name' }),
        buildField({ label: 'Public Contact' }),
        buildField({ label: 'Software' }),
      ]),
    );

    expect(mockGateway.getRecorded()).toHaveLength(1);
  });

  test('sets replyTo from changeSet author email when present', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);

    await useCase.notify(
      context,
      buildChangeSet([buildField()], {
        author: { name: 'Jane Doe', email: 'jane@example.test' },
      }),
    );

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(1);
    expect(recorded[0].replyTo).toEqual({
      address: 'jane@example.test',
      displayName: 'Jane Doe',
    });
  });

  test('omits replyTo when changeSet author has no email', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);

    await useCase.notify(
      context,
      buildChangeSet([buildField()], {
        author: { name: 'Jane Doe' },
      }),
    );

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(1);
    expect(recorded[0].replyTo).toBeUndefined();
  });

  test('omits replyTo when changeSet has no author', async () => {
    seedRouting([CHAPTER_OVERSIGHT_RECIPIENT]);

    await useCase.notify(context, buildChangeSet([buildField()]));

    const recorded = mockGateway.getRecorded();
    expect(recorded).toHaveLength(1);
    expect(recorded[0].replyTo).toBeUndefined();
  });

  test('continues sending to addresses after a failed send, both within and across recipients', async () => {
    seedRouting([
      {
        ...CHAPTER_OVERSIGHT_RECIPIENT,
        recipientAddresses: ['primary@example.test', 'backup@example.test'],
      },
      ZOOM_341_RECIPIENT,
    ]);
    const originalSend = mockGateway.send.bind(mockGateway);
    const sendSpy = vi.spyOn(mockGateway, 'send').mockImplementation(async (notification) => {
      if (notification.to === 'primary@example.test') {
        throw new Error('ACS rejected this address');
      }
      return originalSend(notification);
    });
    const errorSpy = vi.spyOn(context.logger, 'error');

    await useCase.notify(
      context,
      buildChangeSet([
        buildField({ category: 'profile', section: 'appointment' }),
        buildField({
          label: 'Zoom Info',
          category: 'zoom-341',
          section: 'meeting',
          comparisons: [{ before: 'old', after: 'new' }],
        }),
      ]),
    );

    // 'primary@example.test' is the FIRST address attempted (first recipient, first address).
    // Both the second address of that same recipient and the entirely separate zoom-341
    // recipient are attempted afterward, so this proves the failure doesn't abort either
    // the inner (same-recipient) or outer (cross-recipient) loop.
    const recorded = mockGateway.getRecorded();
    const addresses = recorded.map((n) => n.to).sort();
    expect(addresses).toEqual(
      ['backup@example.test', ZOOM_341_RECIPIENT.recipientAddresses[0]].sort(),
    );
    expect(
      errorSpy.mock.calls.some(
        (call) =>
          typeof call[1] === 'string' &&
          call[1].includes('primary@example.test') &&
          call[1].includes('chapter:7'),
      ),
    ).toBe(true);
    sendSpy.mockRestore();
  });

  test('returns a summary of attempted and failed sends', async () => {
    seedRouting([
      {
        ...CHAPTER_OVERSIGHT_RECIPIENT,
        recipientAddresses: ['primary@example.test', 'backup@example.test'],
      },
    ]);
    const originalSend = mockGateway.send.bind(mockGateway);
    const sendSpy = vi.spyOn(mockGateway, 'send').mockImplementation(async (notification) => {
      if (notification.to === 'primary@example.test') {
        throw new Error('ACS rejected this address');
      }
      return originalSend(notification);
    });
    const infoSpy = vi.spyOn(context.logger, 'info');

    const summary = await useCase.notify(context, buildChangeSet([buildField()]));

    // The trustee data report reads this line for the email outcome.
    expect(infoSpy).toHaveBeenCalledWith(
      expect.any(String),
      notificationCompleteMessage('trustee-1', 2, 1),
    );
    expect(summary).toEqual({
      attempted: 2,
      failed: 1,
      failures: [
        {
          address: 'primary@example.test',
          reason: 'send',
          message:
            'Failed to notify primary@example.test (covers: chapter:7): ACS rejected this address',
        },
      ],
    });
    sendSpy.mockRestore();
  });

  test('continues sending to all remaining addresses when multiple sends fail simultaneously across different mailing lists', async () => {
    seedRouting([
      {
        ...CHAPTER_OVERSIGHT_RECIPIENT,
        recipientAddresses: ['ch7-first@example.test', 'ch7-last@example.test'],
      },
      {
        ...ZOOM_341_RECIPIENT,
        recipientAddresses: ['zoom-first@example.test', 'zoom-last@example.test'],
      },
    ]);
    const originalSend = mockGateway.send.bind(mockGateway);
    const failingAddresses = new Set(['ch7-first@example.test', 'zoom-last@example.test']);
    const sendSpy = vi.spyOn(mockGateway, 'send').mockImplementation(async (notification) => {
      if (failingAddresses.has(notification.to)) {
        throw new Error(`ACS rejected ${notification.to}`);
      }
      return originalSend(notification);
    });
    const errorSpy = vi.spyOn(context.logger, 'error');

    const summary = await useCase.notify(
      context,
      buildChangeSet([
        buildField({ category: 'profile', section: 'appointment' }),
        buildField({
          label: 'Zoom Info',
          category: 'zoom-341',
          section: 'meeting',
          comparisons: [{ before: 'old', after: 'new' }],
        }),
      ]),
    );

    const addresses = mockGateway
      .getRecorded()
      .map((n) => n.to)
      .sort();
    expect(addresses).toEqual(['ch7-last@example.test', 'zoom-first@example.test'].sort());
    expect(summary).toEqual({
      attempted: 4,
      failed: 2,
      failures: [
        {
          address: 'ch7-first@example.test',
          reason: 'send',
          message:
            'Failed to notify ch7-first@example.test (covers: chapter:7): ACS rejected ch7-first@example.test',
        },
        {
          address: 'zoom-last@example.test',
          reason: 'send',
          message:
            'Failed to notify zoom-last@example.test (covers: category:zoom-341): ACS rejected zoom-last@example.test',
        },
      ],
    });

    const ch7FirstErrorCall = errorSpy.mock.calls.find(
      (call) => typeof call[1] === 'string' && call[1].includes('ch7-first@example.test'),
    );
    expect(ch7FirstErrorCall?.[1]).toContain('chapter:7');
    expect(ch7FirstErrorCall?.[2]).toEqual(
      expect.objectContaining({ message: expect.stringContaining('ch7-first@example.test') }),
    );

    const zoomLastErrorCall = errorSpy.mock.calls.find(
      (call) => typeof call[1] === 'string' && call[1].includes('zoom-last@example.test'),
    );
    expect(zoomLastErrorCall?.[1]).toContain('category:zoom-341');
    expect(zoomLastErrorCall?.[2]).toEqual(
      expect.objectContaining({ message: expect.stringContaining('zoom-last@example.test') }),
    );

    sendSpy.mockRestore();
  });
});

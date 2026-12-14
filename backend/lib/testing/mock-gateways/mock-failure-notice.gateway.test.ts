import { MockFailureNoticeGateway } from './mock-failure-notice.gateway';

describe('MockFailureNoticeGateway', () => {
  test('records each notice in the order it was sent', async () => {
    const gateway = new MockFailureNoticeGateway();

    await gateway.send('first');
    await gateway.send('second');

    expect(gateway.sent).toEqual(['first', 'second']);
  });
});

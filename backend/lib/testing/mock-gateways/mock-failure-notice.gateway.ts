import { FailureNoticeGateway } from '../../use-cases/gateways.types';

/** Records every notice instead of posting it. */
export class MockFailureNoticeGateway implements FailureNoticeGateway {
  readonly sent: string[] = [];

  async send(text: string): Promise<void> {
    this.sent.push(text);
  }
}

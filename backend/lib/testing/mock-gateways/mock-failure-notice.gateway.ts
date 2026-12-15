import {
  FailureNoticeConfigStatus,
  FailureNoticeGateway,
  FailureNoticeSendResult,
} from '../../use-cases/gateways.types';

/** Records every notice instead of posting it. */
export class MockFailureNoticeGateway implements FailureNoticeGateway {
  readonly sent: string[] = [];

  configStatus(): FailureNoticeConfigStatus {
    return 'configured';
  }

  async send(text: string): Promise<FailureNoticeSendResult> {
    this.sent.push(text);
    return { sent: true };
  }
}

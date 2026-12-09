import {
  TrusteeNotificationLogGateway,
  TrusteeNotificationLogRecord,
} from '../../use-cases/gateways.types';

/** Holds no log records, so a report run marks email records as not available. */
export class MockTrusteeNotificationLogGateway implements TrusteeNotificationLogGateway {
  async findEarliestRecordTime(): Promise<string | undefined> {
    return undefined;
  }

  async findNotificationRecords(): Promise<TrusteeNotificationLogRecord[]> {
    return [];
  }
}

import { describe, expect, test } from 'vitest';
import { refuseUnlessDevAccount } from './cosmos-account.js';

const MAIN =
  'mongodb://cosmos-mongo-ustp-cams:secret@cosmos-mongo-ustp-cams.mongo.cosmos.azure.us:10255/?ssl=true';
const DEV =
  'mongodb://cosmos-mongo-ustp-cams-dev:secret@cosmos-mongo-ustp-cams-dev.mongo.cosmos.azure.us:10255/?ssl=true';

describe('refuseUnlessDevAccount', () => {
  test('allows a target on a dev account that differs from the source', () => {
    expect(refuseUnlessDevAccount(DEV, MAIN)).toBeUndefined();
  });

  test('refuses a target whose account name has no "dev"', () => {
    expect(refuseUnlessDevAccount(MAIN, DEV)).toBe(
      'account "cosmos-mongo-ustp-cams" does not look like a dev account',
    );
  });

  test('refuses a target on the same account as the source', () => {
    expect(refuseUnlessDevAccount(DEV, DEV)).toBe(
      'source and target are the same account "cosmos-mongo-ustp-cams-dev"',
    );
  });

  test('refuses a connection string it cannot read an account from', () => {
    expect(refuseUnlessDevAccount('not a connection string', MAIN)).toBe(
      'cannot read the account from the target connection string',
    );
  });
});

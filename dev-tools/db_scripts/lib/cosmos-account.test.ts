import { describe, expect, test } from 'vitest';
import { refuseUnlessDevAccount } from './cosmos-account.js';

const MAIN = 'mongodb://cosmos-mongo-ustp-cams.mongo.cosmos.azure.us:10255/?ssl=true';
const DEV = 'mongodb://cosmos-mongo-ustp-cams-dev.mongo.cosmos.azure.us:10255/?ssl=true';

describe('refuseUnlessDevAccount', () => {
  test('allows a target on a dev account that differs from the source', () => {
    expect(refuseUnlessDevAccount(DEV, MAIN)).toBeUndefined();
  });

  test('allows a dev account whose name spells "dev" in capitals', () => {
    expect(
      refuseUnlessDevAccount('mongodb://u:p@COSMOS-CAMS-DEV.example.com/', MAIN),
    ).toBeUndefined();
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

  test('refuses the same account reached through a different connection string', () => {
    expect(refuseUnlessDevAccount(DEV, `${DEV}&replicaSet=globaldb`)).toBe(
      'source and target are the same account "cosmos-mongo-ustp-cams-dev"',
    );
  });

  test('refuses the same account written in different case', () => {
    expect(refuseUnlessDevAccount(DEV, DEV.toUpperCase())).toBe(
      'source and target are the same account "cosmos-mongo-ustp-cams-dev"',
    );
  });

  test('refuses when the source connection string has no readable account', () => {
    expect(refuseUnlessDevAccount(DEV, 'not a connection string')).toBe(
      'cannot read the account from the source connection string',
    );
  });

  test.each([
    ['does not parse', 'not a connection string'],
    ['has no host', 'mongodb://'],
  ])('refuses a connection string that %s', (_, target) => {
    expect(refuseUnlessDevAccount(target, MAIN)).toBe(
      'cannot read the account from the target connection string',
    );
  });
});

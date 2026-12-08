import { describe, test, expect } from 'vitest';
import { getOwedEasternDays } from './eastern-day-windows';

describe('getOwedEasternDays', () => {
  test('returns the previous Eastern day as UTC instants just after midnight Eastern (winter)', () => {
    const now = new Date('2026-12-08T05:00:00.000Z'); // 00:00 EST on Dec 8

    expect(getOwedEasternDays('2026-12-06', now)).toEqual([
      { day: '2026-12-07', start: '2026-12-07T05:00:00.000Z', end: '2026-12-08T05:00:00.000Z' },
    ]);
  });

  test('returns the previous Eastern day just after midnight Eastern (summer)', () => {
    const now = new Date('2026-07-15T04:00:00.000Z'); // 00:00 EDT on Jul 15

    expect(getOwedEasternDays('2026-07-13', now)).toEqual([
      { day: '2026-07-14', start: '2026-07-14T04:00:00.000Z', end: '2026-07-15T04:00:00.000Z' },
    ]);
  });

  test('the spring-forward day is 23 hours long', () => {
    const now = new Date('2026-03-09T04:00:00.000Z');

    expect(getOwedEasternDays('2026-03-07', now)).toEqual([
      { day: '2026-03-08', start: '2026-03-08T05:00:00.000Z', end: '2026-03-09T04:00:00.000Z' },
    ]);
  });

  test('the fall-back day is 25 hours long', () => {
    const now = new Date('2026-11-02T05:00:00.000Z');

    expect(getOwedEasternDays('2026-10-31', now)).toEqual([
      { day: '2026-11-01', start: '2026-11-01T04:00:00.000Z', end: '2026-11-02T05:00:00.000Z' },
    ]);
  });

  test('owes nothing when the 04:00 UTC firing in winter lands at 23:00 Eastern', () => {
    const now = new Date('2026-12-08T04:00:00.000Z'); // 23:00 EST on Dec 7

    expect(getOwedEasternDays('2026-12-06', now)).toEqual([]);
  });

  test('owes nothing when the latest complete day was already processed', () => {
    const now = new Date('2026-12-08T05:00:00.000Z');

    expect(getOwedEasternDays('2026-12-07', now)).toEqual([]);
  });

  test('a late start returns every missed day, oldest first', () => {
    const now = new Date('2026-12-10T15:30:00.000Z');

    expect(getOwedEasternDays('2026-12-06', now).map((window) => window.day)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
    ]);
  });

  test('with no last processed day returns only the latest complete day', () => {
    const now = new Date('2026-12-10T15:30:00.000Z');

    expect(getOwedEasternDays(undefined, now)).toEqual([
      { day: '2026-12-09', start: '2026-12-09T05:00:00.000Z', end: '2026-12-10T05:00:00.000Z' },
    ]);
  });

  test('crosses a month and year boundary', () => {
    const now = new Date('2027-01-01T05:00:00.000Z');

    expect(getOwedEasternDays('2026-12-30', now)).toEqual([
      { day: '2026-12-31', start: '2026-12-31T05:00:00.000Z', end: '2027-01-01T05:00:00.000Z' },
    ]);
  });
});

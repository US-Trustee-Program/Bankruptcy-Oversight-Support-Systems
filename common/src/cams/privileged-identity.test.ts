import { describe, test, expect } from 'vitest';
import { CamsRole } from './roles';
import { ELEVATABLE_ROLES, isCamsFormatElevation } from './privileged-identity';

describe('ELEVATABLE_ROLES', () => {
  test('should offer every grantable role except Super User and Privileged Identity User', () => {
    expect([...ELEVATABLE_ROLES].sort()).toEqual(
      [
        CamsRole.CaseAssignmentManager,
        CamsRole.TrialAttorney,
        CamsRole.LeadTrialAttorney,
        CamsRole.DataVerifier,
        CamsRole.TrusteeAdmin,
        CamsRole.Auditor,
        CamsRole.Paralegal,
      ].sort(),
    );
  });
});

describe('isCamsFormatElevation', () => {
  test.each([
    {
      form: 'CAMS roles and office codes',
      claims: { groups: [], roles: [CamsRole.TrialAttorney], officeCodes: ['X'] },
      expected: true,
    },
    {
      form: 'no roles or offices chosen',
      claims: { groups: [], roles: [], officeCodes: [] },
      expected: true,
    },
    {
      form: 'AD group names only',
      claims: { groups: ['USTP CAMS Trial Attorney'] },
      expected: false,
    },
    { form: 'roles without office codes', claims: { groups: [], roles: [] }, expected: false },
  ])('should say an elevation with $form is CAMS format: $expected', ({ claims, expected }) => {
    expect(isCamsFormatElevation(claims)).toBe(expected);
  });
});

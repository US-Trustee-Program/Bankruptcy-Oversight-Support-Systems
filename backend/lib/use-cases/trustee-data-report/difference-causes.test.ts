import { describe, expect, test } from 'vitest';
import { TrusteeHistory } from '@common/cams/trustees';
import { TrusteeDataDifference } from '@common/cams/trustee-data-report';
import {
  ACMS_SYSTEM_USER_REFERENCE,
  SYSTEM_USER_REFERENCE,
  TOD_FAX_LOAD_USER_REFERENCE,
} from '@common/cams/auditable';
import { CamsUserReference } from '@common/cams/users';
import { assignCauses } from './difference-causes';

const TRUSTEE_ID = 'trustee-1';
const APPOINTMENT_ID = 'appointment-1';
const ALEX: CamsUserReference = { id: 'alex', name: 'Alex Admin' };
const BLAKE: CamsUserReference = { id: 'blake', name: 'Blake Boss' };

const contact = (override: object = {}) => ({
  address: { address1: '1 Main St', city: 'Dayton', state: 'OH', zipCode: '45402' },
  phone: { number: '555-111-2222' },
  email: 'a@example.com',
  ...override,
});

const base = (updatedBy: CamsUserReference, updatedOn: string) => ({
  id: `h-${updatedOn}`,
  trusteeId: TRUSTEE_ID,
  updatedBy,
  updatedOn,
});

function publicContactEdit(
  from: object,
  to: object,
  updatedBy = ALEX,
  updatedOn = '2026-06-01T10:00:00.000Z',
): TrusteeHistory {
  return {
    ...base(updatedBy, updatedOn),
    documentType: 'AUDIT_PUBLIC_CONTACT',
    before: contact(from),
    after: contact(to),
  } as TrusteeHistory;
}

const appointmentData = (override: object = {}) => ({
  chapter: '7',
  appointmentType: 'panel',
  courtId: '0647',
  divisionCode: '081',
  divisionCodes: ['081'],
  appointedDate: '2015-03-01',
  status: 'active',
  effectiveDate: '2015-03-01',
  ...override,
});

function appointmentEdit(
  from: object | undefined,
  to: object,
  updatedBy = ALEX,
  updatedOn = '2026-06-01T10:00:00.000Z',
  appointmentId = APPOINTMENT_ID,
): TrusteeHistory {
  return {
    ...base(updatedBy, updatedOn),
    documentType: 'AUDIT_APPOINTMENT',
    appointmentId,
    before: from && appointmentData(from),
    after: appointmentData(to),
  } as TrusteeHistory;
}

const nameEdit = (
  before: string | undefined,
  after: string,
  updatedBy = ALEX,
  updatedOn = '2026-06-01T10:00:00.000Z',
): TrusteeHistory => ({
  ...base(updatedBy, updatedOn),
  documentType: 'AUDIT_NAME',
  before,
  after,
});

const fieldRow = (field: TrusteeDataDifference['field']): TrusteeDataDifference => ({
  kind: 'field',
  camsTrusteeId: TRUSTEE_ID,
  todIds: ['1'],
  trusteeName: 'Pat Example',
  field,
});

const appointmentRow = (
  kind: TrusteeDataDifference['kind'],
  field?: TrusteeDataDifference['field'],
): TrusteeDataDifference => ({
  kind,
  camsTrusteeId: TRUSTEE_ID,
  camsAppointmentId: APPOINTMENT_ID,
  todIds: ['1'],
  trusteeName: 'Pat Example',
  field,
});

const causeOf = (row: TrusteeDataDifference, history: TrusteeHistory[]) =>
  assignCauses([row], history)[0].cause;

describe('assignCauses', () => {
  describe('field rows', () => {
    test('should say a CAMS user changed the field, naming the user and date', () => {
      const edit = publicContactEdit({}, { phone: { number: '555-999-0000' } });
      expect(causeOf(fieldRow('phone'), [edit])).toEqual({
        type: 'changed-in-cams',
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
    });

    test('should say since load when there is no history', () => {
      expect(causeOf(fieldRow('phone'), [])).toEqual({ type: 'since-load' });
    });

    test('should not blame an edit that changed a different field', () => {
      const emailOnly = publicContactEdit({}, { email: 'new@example.com' });
      expect(causeOf(fieldRow('phone'), [emailOnly])).toEqual({ type: 'since-load' });
    });

    test('should not blame an edit that only reformatted the value', () => {
      const reformatted = publicContactEdit({}, { phone: { number: '(555) 111-2222' } });
      expect(causeOf(fieldRow('phone'), [reformatted])).toEqual({ type: 'since-load' });
    });

    test('should not blame an edit that only stored the untyped phone as the Office number', () => {
      const office = { number: '555-111-2222', type: 'office' };
      const edit = publicContactEdit({}, { phone: undefined, phones: [office] });
      expect(causeOf(fieldRow('phone'), [edit])).toEqual({ type: 'since-load' });
    });

    test('should blame an edit that changed an untyped phone to a different Office number', () => {
      const office = { number: '555-111-3333', type: 'office' };
      const edit = publicContactEdit({}, { phone: undefined, phones: [office] });
      expect(causeOf(fieldRow('phone'), [edit])).toMatchObject({ type: 'changed-in-cams' });
    });

    test('should not blame an edit that only added a Fax number', () => {
      const office = { number: '555-111-2222', type: 'office' };
      const fax = { number: '555-111-4444', type: 'fax' };
      const edit = publicContactEdit({ phones: [office] }, { phones: [fax, office] });
      expect(causeOf(fieldRow('phone'), [edit])).toEqual({ type: 'since-load' });
    });

    test('should ignore edits by the system and ACMS', () => {
      const edits = [
        publicContactEdit({}, { phone: { number: '555-999-0000' } }, SYSTEM_USER_REFERENCE),
        publicContactEdit({}, { phone: { number: '555-888-0000' } }, ACMS_SYSTEM_USER_REFERENCE),
      ];
      expect(causeOf(fieldRow('phone'), edits)).toEqual({ type: 'since-load' });
    });

    test('should not treat a Fax number loaded from TOD as a user change', () => {
      const phones = [{ number: '555-111-2222', type: 'office' }];
      const edits = [
        publicContactEdit(
          { phones },
          { phones: [...phones, { number: '555-111-3333', type: 'fax' }] },
          TOD_FAX_LOAD_USER_REFERENCE,
        ),
      ];
      expect(causeOf(fieldRow('fax'), edits)).toEqual({ type: 'since-load' });
    });

    test('should use the latest qualifying edit', () => {
      const edits = [
        publicContactEdit(
          {},
          { phone: { number: '555-999-0000' } },
          ALEX,
          '2026-06-01T10:00:00.000Z',
        ),
        publicContactEdit(
          {},
          { phone: { number: '555-777-0000' } },
          BLAKE,
          '2026-08-01T10:00:00.000Z',
        ),
        publicContactEdit({}, { email: 'x@example.com' }, ALEX, '2026-09-01T10:00:00.000Z'),
      ];
      expect(causeOf(fieldRow('phone'), edits)).toEqual({
        type: 'changed-in-cams',
        updatedBy: 'Blake Boss',
        updatedOn: '2026-08-01T10:00:00.000Z',
      });
    });

    test('should not count the entry that created the trustee as a change', () => {
      const created: TrusteeHistory = {
        ...base(ALEX, '2026-06-01T10:00:00.000Z'),
        documentType: 'AUDIT_PUBLIC_CONTACT',
        before: undefined,
        after: contact(),
      } as TrusteeHistory;
      expect(causeOf(fieldRow('phone'), [created])).toEqual({ type: 'since-load' });
    });

    const SPLIT_STREET = {
      address1: '206 West Liberty Street P.O. Box 386',
      city: 'Dayton',
      state: 'OH',
      zipCode: '45402',
    };
    test.each([
      {
        edit: 'only moved text between address line 1 and line 2',
        after: { address1: '206 West Liberty Street', address2: 'P.O. Box 386' },
        expected: { type: 'since-load' },
      },
      {
        edit: 'only split line 1 at a comma',
        before: { address1: '206 West Liberty Street, P.O. Box 386' },
        after: { address1: '206 West Liberty Street', address2: 'P.O. Box 386' },
        expected: { type: 'since-load' },
      },
      {
        edit: 'changed the street',
        after: { address1: '208 West Liberty Street', address2: 'P.O. Box 386' },
        expected: {
          type: 'changed-in-cams',
          updatedBy: 'Alex Admin',
          updatedOn: '2026-06-01T10:00:00.000Z',
        },
      },
    ])(
      'should give a public address edit that $edit the cause $expected.type',
      ({ before = {}, after, expected }) => {
        const edit = publicContactEdit(
          { address: { ...SPLIT_STREET, ...before } },
          { address: { ...SPLIT_STREET, ...after } },
        );
        expect(causeOf(fieldRow('publicAddress'), [edit])).toEqual(expected);
      },
    );

    test('should blame a first internal contact edit, which has no before', () => {
      const firstEdit = {
        ...base(ALEX, '2026-06-01T10:00:00.000Z'),
        documentType: 'AUDIT_INTERNAL_CONTACT',
        before: undefined,
        after: {
          address: { address1: '9 Side St', city: 'Dayton', state: 'OH', zipCode: '45402' },
        },
      } as TrusteeHistory;
      expect(causeOf(fieldRow('internalAddress'), [firstEdit])).toEqual({
        type: 'changed-in-cams',
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
    });

    test('should not let a later system edit hide an earlier user edit', () => {
      const edits = [
        publicContactEdit(
          {},
          { phone: { number: '555-999-0000' } },
          ALEX,
          '2026-06-01T10:00:00.000Z',
        ),
        publicContactEdit(
          {},
          { phone: { number: '555-888-0000' } },
          SYSTEM_USER_REFERENCE,
          '2026-09-01T10:00:00.000Z',
        ),
      ];
      expect(causeOf(fieldRow('phone'), edits)).toEqual({
        type: 'changed-in-cams',
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
    });

    test('should use only the history of the row’s own trustee', () => {
      const other = {
        ...publicContactEdit({}, { phone: { number: '555-999-0000' } }),
        trusteeId: 'other',
      };
      expect(causeOf(fieldRow('phone'), [other])).toEqual({ type: 'since-load' });
    });

    test('should map a name edit to name, and an internal contact edit to internalAddress', () => {
      const internal = {
        ...base(BLAKE, '2026-07-01T10:00:00.000Z'),
        documentType: 'AUDIT_INTERNAL_CONTACT',
        before: {
          address: { address1: '1 Old St', city: 'Dayton', state: 'OH', zipCode: '45402' },
        },
        after: { address: { address1: '2 New St', city: 'Dayton', state: 'OH', zipCode: '45402' } },
      } as TrusteeHistory;
      const history = [nameEdit('Pat Example', 'Patricia Example'), internal];

      expect(causeOf(fieldRow('name'), history)).toEqual(
        expect.objectContaining({ type: 'changed-in-cams', updatedBy: 'Alex Admin' }),
      );
      expect(causeOf(fieldRow('internalAddress'), history)).toEqual(
        expect.objectContaining({ type: 'changed-in-cams', updatedBy: 'Blake Boss' }),
      );
      expect(causeOf(fieldRow('email'), history)).toEqual({ type: 'since-load' });
    });
  });

  describe('appointment rows', () => {
    test('should say a CAMS user changed the appointment field', () => {
      const edit = appointmentEdit({}, { status: 'resigned' });
      expect(causeOf(appointmentRow('appointment-field', 'status'), [edit])).toEqual({
        type: 'changed-in-cams',
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
    });

    test('should not blame an edit that changed a different appointment field', () => {
      const edit = appointmentEdit({}, { effectiveDate: '2020-01-01' });
      expect(causeOf(appointmentRow('appointment-field', 'status'), [edit])).toEqual({
        type: 'since-load',
      });
    });

    test('should not blame an edit to a different appointment', () => {
      const edit = appointmentEdit(
        {},
        { status: 'resigned' },
        ALEX,
        undefined,
        'other-appointment',
      );
      expect(causeOf(appointmentRow('appointment-field', 'status'), [edit])).toEqual({
        type: 'since-load',
      });
    });

    test('should compare dates as calendar dates', () => {
      const edit = appointmentEdit(
        { appointedDate: '2015-03-01' },
        { appointedDate: '2015-03-01T14:30:00.000Z' },
      );
      expect(causeOf(appointmentRow('appointment-field', 'appointedDate'), [edit])).toEqual({
        type: 'since-load',
      });
    });

    test('should blame an edit that changed the set of divisions for a narrowed row', () => {
      const edit = appointmentEdit({ divisionCodes: ['081', '082'] }, { divisionCodes: ['081'] });
      expect(causeOf(appointmentRow('appointment-divisions-narrowed'), [edit])).toEqual(
        expect.objectContaining({ type: 'changed-in-cams', updatedBy: 'Alex Admin' }),
      );
    });

    test('should not blame a status edit for narrowed divisions', () => {
      const edit = appointmentEdit({}, { status: 'resigned' });
      expect(causeOf(appointmentRow('appointment-divisions-narrowed'), [edit])).toEqual({
        type: 'since-load',
      });
    });

    test.each(['appointment-field', 'appointment-divisions-narrowed'] as const)(
      'should say created in CAMS for a %s row when a user created the appointment',
      (kind) => {
        const created = appointmentEdit(undefined, {});
        expect(causeOf(appointmentRow(kind, 'appointedDate'), [created])).toEqual({
          type: 'created-in-cams',
          updatedBy: 'Alex Admin',
          updatedOn: '2026-06-01T10:00:00.000Z',
        });
      },
    );

    test.each(['appointment-field', 'appointment-divisions-narrowed'] as const)(
      'should say since load for a %s row when the system created the appointment',
      (kind) => {
        const created = appointmentEdit(undefined, {}, SYSTEM_USER_REFERENCE);
        expect(causeOf(appointmentRow(kind, 'appointedDate'), [created])).toEqual({
          type: 'since-load',
        });
      },
    );

    test('should prefer a change to the field over the creation of the appointment', () => {
      const history = [
        appointmentEdit(undefined, {}, ALEX, '2026-05-01T10:00:00.000Z'),
        appointmentEdit({}, { appointedDate: '2016-01-01' }, BLAKE, '2026-06-01T10:00:00.000Z'),
      ];
      expect(causeOf(appointmentRow('appointment-field', 'appointedDate'), history)).toEqual({
        type: 'changed-in-cams',
        updatedBy: 'Blake Boss',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
    });

    test('should say since load for an appointment only CAMS has when a user only edited it', () => {
      const edit = appointmentEdit({}, { status: 'terminated' });
      expect(causeOf(appointmentRow('appointment-cams-only'), [edit])).toEqual({
        type: 'since-load',
      });
    });

    test('should not use another appointment’s creation for an appointment only CAMS has', () => {
      const other = appointmentEdit(undefined, {}, ALEX, '2026-06-01T10:00:00.000Z', 'other');
      expect(causeOf(appointmentRow('appointment-cams-only'), [other])).toEqual({
        type: 'since-load',
      });
    });

    test('should not use the trustee’s own creation for an appointment only CAMS has', () => {
      expect(
        causeOf(appointmentRow('appointment-cams-only'), [nameEdit(undefined, 'Pat Example')]),
      ).toEqual({ type: 'since-load' });
    });

    test('should say created in CAMS for an appointment only CAMS has when a user created it', () => {
      const created = appointmentEdit(undefined, {});
      expect(causeOf(appointmentRow('appointment-cams-only'), [created])).toEqual({
        type: 'created-in-cams',
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
    });

    test('should say since load for an appointment only CAMS has when the system created it', () => {
      const created = appointmentEdit(undefined, {}, SYSTEM_USER_REFERENCE);
      expect(causeOf(appointmentRow('appointment-cams-only'), [created])).toEqual({
        type: 'since-load',
      });
    });
  });

  describe('trustees only CAMS has', () => {
    const camsOnly: TrusteeDataDifference = {
      kind: 'cams-only',
      camsTrusteeId: TRUSTEE_ID,
      todIds: [],
      trusteeName: 'Xen Native',
    };

    test('should say created in CAMS when a user created the trustee', () => {
      expect(causeOf(camsOnly, [nameEdit(undefined, 'Xen Native')])).toEqual({
        type: 'created-in-cams',
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
    });

    test('should say since load when the creation entry is the system’s or missing', () => {
      expect(causeOf(camsOnly, [nameEdit(undefined, 'Xen Native', SYSTEM_USER_REFERENCE)])).toEqual(
        {
          type: 'since-load',
        },
      );
      expect(causeOf(camsOnly, [nameEdit('Xen', 'Xen Native')])).toEqual({ type: 'since-load' });
      expect(causeOf(camsOnly, [])).toEqual({ type: 'since-load' });
    });
  });

  test.each([
    'tod-only',
    'appointment-tod-only',
    'tod-appointment-not-translated',
    'tod-records-disagree',
  ] as const)('should give a %s row no cause', (kind) => {
    const row: TrusteeDataDifference = {
      kind,
      camsTrusteeId: TRUSTEE_ID,
      todIds: ['1'],
      trusteeName: 'Pat Example',
    };
    const [result] = assignCauses([row], [nameEdit(undefined, 'Pat Example')]);
    expect(result).not.toHaveProperty('cause');
  });
});

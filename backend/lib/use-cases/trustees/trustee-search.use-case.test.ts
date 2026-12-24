import { vi, describe, test, expect, beforeEach } from 'vitest';
import { TrusteeSearchUseCase } from './trustee-search.use-case';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { Trustee } from '@common/cams/trustees';
import { TrusteeAppointment } from '@common/cams/trustee-appointments';

describe('TrusteeSearchUseCase', () => {
  let context: ApplicationContext;

  const mockTrustee1: Partial<Trustee> = {
    id: 'doc-1',
    trusteeId: 'trustee-001',
    name: 'John Smith',
    public: {
      address: {
        address1: '123 Main St',
        city: 'New York',
        state: 'NY',
        zipCode: '10001',
        countryCode: 'US',
      },
      phones: [{ number: '(212) 555-0100', type: 'office' }],
      email: 'john.smith@example.com',
    },
  };

  const mockTrustee2: Partial<Trustee> = {
    id: 'doc-2',
    trusteeId: 'trustee-002',
    name: 'Jane Smithson',
    public: {
      address: {
        address1: '456 Oak Ave',
        city: 'Boston',
        state: 'MA',
        zipCode: '02101',
        countryCode: 'US',
      },
      email: 'jane.smithson@example.com',
    },
  };

  const mockTrustee3: Partial<Trustee> = {
    id: 'doc-3',
    trusteeId: 'trustee-003',
    name: 'Jon Smythe',
    public: {
      address: {
        address1: '789 Pine Rd',
        city: 'Chicago',
        state: 'IL',
        zipCode: '60601',
        countryCode: 'US',
      },
      email: 'jon.smythe@example.com',
    },
  };

  const mockAppointments1: Partial<TrusteeAppointment>[] = [
    {
      id: 'appt-001',
      trusteeId: 'trustee-001',
      chapter: '7',
      appointmentType: 'panel',
      courtId: '081',
      status: 'active',
      appointedDate: '2020-01-01',
      effectiveDate: '2020-01-01',
    },
  ];

  const mockAppointments2: Partial<TrusteeAppointment>[] = [
    {
      id: 'appt-002',
      trusteeId: 'trustee-002',
      chapter: '13',
      appointmentType: 'standing',
      courtId: '042',
      status: 'active',
      appointedDate: '2021-06-01',
      effectiveDate: '2021-06-01',
    },
  ];

  const mockAppointments3: Partial<TrusteeAppointment>[] = [
    {
      id: 'appt-003',
      trusteeId: 'trustee-003',
      chapter: '7',
      appointmentType: 'panel',
      courtId: '081',
      status: 'active',
      appointedDate: '2022-03-01',
      effectiveDate: '2022-03-01',
    },
  ];

  function setupRepositories(options: {
    scoredResults?: Partial<Trustee>[];
    appointmentsByTrustee?: Map<string, Partial<TrusteeAppointment>[]>;
  }) {
    const { scoredResults = [], appointmentsByTrustee = new Map() } = options;

    const searchByNameScoredMock = vi.fn().mockResolvedValue(scoredResults);

    vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
      Object.assign(new MockMongoRepository(), {
        searchTrusteesByNameScored: searchByNameScoredMock,
      }),
    );

    const appointmentsMock = vi.fn().mockImplementation((trusteeIds: string[]) => {
      return Promise.resolve(trusteeIds.flatMap((id) => appointmentsByTrustee.get(id) ?? []));
    });

    vi.spyOn(factory, 'getTrusteeAppointmentsRepository').mockReturnValue(
      Object.assign(new MockMongoRepository(), {
        getAppointmentsByTrusteeIds: appointmentsMock,
      }),
    );

    return { searchByNameScoredMock, appointmentsMock };
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
  });

  const { phones: _phones, ...contact } = mockTrustee1.public!;

  test.each([
    ['its Office number', mockTrustee1],
    [
      'a Fax number before its Office number',
      {
        ...mockTrustee1,
        public: {
          ...contact,
          phones: [
            { number: '(212) 555-0101', type: 'fax' as const },
            { number: '(212) 555-0100', type: 'office' as const },
          ],
        },
      },
    ],
    [
      'an untyped phone',
      {
        ...mockTrustee1,
        public: { ...contact, phone: { number: '(212) 555-0100' } } as Trustee['public'],
      },
    ],
  ])('should map result fields from appointments and a trustee with %s', async (_d, trustee) => {
    const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
    appointments.set('trustee-001', mockAppointments1);

    setupRepositories({
      scoredResults: [trustee],
      appointmentsByTrustee: appointments,
    });

    const useCase = new TrusteeSearchUseCase();
    const results = await useCase.searchTrustees(context, 'smith');

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      trusteeId: mockTrustee1.trusteeId,
      name: mockTrustee1.name,
      address: mockTrustee1.public!.address,
      phone: { number: '(212) 555-0100' },
      email: mockTrustee1.public!.email,
      matchType: 'phonetic',
    });
    expect(results[0].appointments).toEqual(mockAppointments1);
  });

  test('should preserve score order from repository results', async () => {
    const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
    appointments.set('trustee-001', mockAppointments1);
    appointments.set('trustee-002', mockAppointments2);
    appointments.set('trustee-003', mockAppointments3);

    setupRepositories({
      scoredResults: [mockTrustee1, mockTrustee2, mockTrustee3],
      appointmentsByTrustee: appointments,
    });

    const useCase = new TrusteeSearchUseCase();
    const results = await useCase.searchTrustees(context, 'smith');

    expect(results).toHaveLength(3);
    expect(results[0].trusteeId).toBe('trustee-001');
    expect(results[1].trusteeId).toBe('trustee-002');
    expect(results[2].trusteeId).toBe('trustee-003');
  });

  test('should not over-cap results beyond what repository returns', async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      ...mockTrustee1,
      id: `doc-${i}`,
      trusteeId: `trustee-${i}`,
    }));

    setupRepositories({ scoredResults: many });

    const useCase = new TrusteeSearchUseCase();
    const results = await useCase.searchTrustees(context, 'smith');

    expect(results).toHaveLength(25);
  });

  test('should filter results by courtId when provided', async () => {
    const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
    appointments.set('trustee-001', mockAppointments1); // courtId: '081'
    appointments.set('trustee-002', mockAppointments2); // courtId: '042'

    setupRepositories({
      scoredResults: [mockTrustee1, mockTrustee2],
      appointmentsByTrustee: appointments,
    });

    const useCase = new TrusteeSearchUseCase();
    const results = await useCase.searchTrustees(context, 'smith', '081');

    expect(results).toHaveLength(1);
    expect(results[0].trusteeId).toBe('trustee-001');
  });

  test('should return all results when courtId is not provided', async () => {
    const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
    appointments.set('trustee-001', mockAppointments1);
    appointments.set('trustee-002', mockAppointments2);

    setupRepositories({
      scoredResults: [mockTrustee1, mockTrustee2],
      appointmentsByTrustee: appointments,
    });

    const useCase = new TrusteeSearchUseCase();
    const results = await useCase.searchTrustees(context, 'smith');

    expect(results).toHaveLength(2);
  });

  test('should return empty array when no trustees match', async () => {
    setupRepositories({});

    const useCase = new TrusteeSearchUseCase();
    const results = await useCase.searchTrustees(context, 'zzzzz');

    expect(results).toEqual([]);
  });

  test('should fire TrusteeManualSearchPerformed telemetry on success', async () => {
    const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
    appointments.set('trustee-001', mockAppointments1);

    setupRepositories({
      scoredResults: [mockTrustee1],
      appointmentsByTrustee: appointments,
    });

    const completeSpy = vi.spyOn(context.observability, 'completeTrace');

    const useCase = new TrusteeSearchUseCase();
    await useCase.searchTrustees(context, 'smith', '081');

    // Asserts only the event name, properties/measurements payload, and logger -- not the
    // 4th positional arg (always undefined in this use case today), so this test doesn't
    // break on an unrelated change to completeTrace's exact parameter signature.
    const [, eventName, eventBody, , logger] = completeSpy.mock.calls[0];
    expect(eventName).toBe('TrusteeManualSearchPerformed');
    expect(eventBody).toEqual(
      expect.objectContaining({
        success: true,
        properties: expect.objectContaining({
          searchQuery: 'smith',
          courtIdFilter: '081',
        }),
        measurements: expect.objectContaining({
          totalResultCount: expect.any(Number),
        }),
      }),
    );
    expect(logger).toBe(context.logger);
  });

  describe('division/chapter filtering', () => {
    const mockAppointmentsDivision081: Partial<TrusteeAppointment>[] = [
      {
        id: 'appt-div-081',
        trusteeId: 'trustee-001',
        chapter: '7',
        appointmentType: 'panel',
        courtId: '081',
        status: 'active',
        divisionCodes: ['081'],
        appointedDate: '2020-01-01',
        effectiveDate: '2020-01-01',
      },
    ];

    const mockAppointmentsDivision082: Partial<TrusteeAppointment>[] = [
      {
        id: 'appt-div-082',
        trusteeId: 'trustee-002',
        chapter: '7',
        appointmentType: 'panel',
        courtId: '081',
        status: 'active',
        divisionCodes: ['082'],
        appointedDate: '2021-01-01',
        effectiveDate: '2021-01-01',
      },
    ];

    test('filters out a trustee whose appointment does not cover the requested division', async () => {
      const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
      appointments.set('trustee-001', mockAppointmentsDivision081);
      appointments.set('trustee-002', mockAppointmentsDivision082);

      setupRepositories({
        scoredResults: [mockTrustee1, mockTrustee2],
        appointmentsByTrustee: appointments,
      });

      const useCase = new TrusteeSearchUseCase();
      const results = await useCase.searchTrustees(context, 'smith', '081', '081', '7');

      expect(results).toHaveLength(1);
      expect(results[0].trusteeId).toBe('trustee-001');
    });

    test('filters out a trustee whose appointment covers the division but not the chapter', async () => {
      const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
      appointments.set('trustee-001', mockAppointmentsDivision081);

      setupRepositories({
        scoredResults: [mockTrustee1],
        appointmentsByTrustee: appointments,
      });

      const useCase = new TrusteeSearchUseCase();
      const results = await useCase.searchTrustees(context, 'smith', '081', '081', '13');

      expect(results).toHaveLength(0);
    });

    test('does not apply the filter when chapter is omitted', async () => {
      const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
      appointments.set('trustee-001', mockAppointmentsDivision081);
      appointments.set('trustee-002', mockAppointmentsDivision082);

      setupRepositories({
        scoredResults: [mockTrustee1, mockTrustee2],
        appointmentsByTrustee: appointments,
      });

      const useCase = new TrusteeSearchUseCase();
      // courtId + divisionCode given, but no chapter -- filter must not apply.
      const results = await useCase.searchTrustees(context, 'smith', '081', '081');

      expect(results).toHaveLength(2);
    });

    test('does not apply the filter when divisionCode is omitted', async () => {
      const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
      appointments.set('trustee-001', mockAppointmentsDivision081);
      appointments.set('trustee-002', mockAppointmentsDivision082);

      setupRepositories({
        scoredResults: [mockTrustee1, mockTrustee2],
        appointmentsByTrustee: appointments,
      });

      const useCase = new TrusteeSearchUseCase();
      // courtId + chapter given, but no divisionCode -- filter must not apply. Closes the
      // compound `courtId && divisionCode && chapter` condition's remaining untested operand.
      const results = await useCase.searchTrustees(context, 'smith', '081', undefined, '7');

      expect(results).toHaveLength(2);
    });

    test('does not apply either filter when courtId is omitted, even with divisionCode and chapter present', async () => {
      // Reachable in production: TrusteeMatchModal's district dropdown lets a user clear the
      // selected court independently of divisionCode/chapter. If the `courtId &&` guard were
      // ever dropped, this combination would call isAppointmentMatch with courtId=undefined,
      // which never matches any real appointment -- silently returning zero results instead
      // of falling back to unfiltered search.
      const appointments = new Map<string, Partial<TrusteeAppointment>[]>();
      appointments.set('trustee-001', mockAppointmentsDivision081);
      appointments.set('trustee-002', mockAppointmentsDivision082);

      setupRepositories({
        scoredResults: [mockTrustee1, mockTrustee2],
        appointmentsByTrustee: appointments,
      });

      const useCase = new TrusteeSearchUseCase();
      const results = await useCase.searchTrustees(context, 'smith', undefined, '081', '7');

      expect(results).toHaveLength(2);
    });
  });

  test('should fire TrusteeManualSearchPerformed with success false on error and propagate', async () => {
    vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
      Object.assign(new MockMongoRepository(), {
        searchTrusteesByNameScored: vi.fn().mockRejectedValue(new Error('DB failure')),
      }),
    );

    const completeSpy = vi.spyOn(context.observability, 'completeTrace');

    const useCase = new TrusteeSearchUseCase();

    await expect(useCase.searchTrustees(context, 'smith')).rejects.toThrow();

    const [, eventName, eventBody, , logger] = completeSpy.mock.calls[0];
    expect(eventName).toBe('TrusteeManualSearchPerformed');
    expect(eventBody).toEqual(expect.objectContaining({ success: false }));
    expect(logger).toBe(context.logger);
  });
});

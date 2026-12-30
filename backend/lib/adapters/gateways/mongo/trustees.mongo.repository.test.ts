import { vi } from 'vitest';
import MockData from '@common/cams/test-utilities/mock-data';
import { Score } from '../../../query/query-pipeline';
import { ApplicationContext } from '../../types/basic';
import { TrusteesMongoRepository, TrusteeDocument } from './trustees.mongo.repository';
import {
  TrusteeInput,
  TrusteeNameHistory,
  TrusteeOversightAssignment,
  TrusteeZoomInfoHistory,
} from '@common/cams/trustees';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { CamsUserReference } from '@common/cams/users';
import { CamsRole } from '@common/cams/roles';
import {
  createMockApplicationContext,
  getTheThrownError,
} from '../../../testing/testing-utilities';
import { MongoCollectionAdapter } from './utils/mongo-adapter';
import { NotFoundError } from '../../../common-errors/not-found-error';
import { TooManyRequestsError } from '../../../common-errors/too-many-requests-error';
import { closeDeferred } from '../../../deferrable/defer-close';

describe('TrusteesMongoRepository', () => {
  let context: ApplicationContext;
  let repository: TrusteesMongoRepository;

  const mockUser: CamsUserReference = {
    id: 'user123',
    name: 'Test User',
  };

  const sampleTrusteeInput: TrusteeInput = {
    firstName: 'John',
    lastName: 'Doe',
    name: 'John Doe',
    public: {
      address: {
        address1: '123 Main St',
        city: 'Anytown',
        state: 'NY',
        zipCode: '12345',
        countryCode: 'US',
      },
      phones: [{ number: '555-0123', type: 'office' }],
      email: 'john.doe@example.com',
    },
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    repository = new TrusteesMongoRepository(context);
  });

  afterEach(async () => {
    await closeDeferred(context);
    repository.release();
  });

  afterAll(() => {
    TrusteesMongoRepository.dropInstance();
  });

  describe('createTrustee', () => {
    test('should create trustee document with audit fields', async () => {
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'insertOne')
        .mockResolvedValue(undefined);

      const result = await repository.createTrustee(sampleTrusteeInput, mockUser);

      expect(mockAdapter).toHaveBeenCalledWith(
        expect.objectContaining({
          ...sampleTrusteeInput,
          documentType: 'TRUSTEE',
          createdOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
          createdBy: mockUser,
          updatedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
          updatedBy: mockUser,
        }),
      );
      expect(result.name).toBe(sampleTrusteeInput.name);
    });

    test('should handle creation errors', async () => {
      const error = new Error('Database connection failed');
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'insertOne')
        .mockRejectedValue(error);

      await expect(repository.createTrustee(sampleTrusteeInput, mockUser)).rejects.toThrow();

      expect(mockAdapter).toHaveBeenCalledWith(
        expect.objectContaining({
          ...sampleTrusteeInput,
          documentType: 'TRUSTEE',
        }),
      );
    });
  });

  describe('listTrustees', () => {
    test('should retrieve list of trustees successfully', async () => {
      const mockTrustees = [
        {
          id: 'trustee-1',
          name: 'John Doe',
          public: {
            address: {
              address1: '123 Main St',
              city: 'Springfield',
              state: 'IL',
              zipCode: '62704',
              countryCode: 'US' as const,
            },
            email: 'john.doe@example.com',
            phones: [{ number: '555-0123', type: 'office' }],
          },
          documentType: 'TRUSTEE',
          createdOn: '2025-08-12T10:00:00Z',
          createdBy: mockUser,
          updatedOn: '2025-08-12T10:00:00Z',
          updatedBy: mockUser,
        },
        {
          id: 'trustee-2',
          name: 'Jane Smith',
          public: {
            address: {
              address1: '456 Oak Ave',
              city: 'Chicago',
              state: 'IL',
              zipCode: '60601',
              countryCode: 'US' as const,
            },
            email: 'jane.smith@example.com',
            phones: [{ number: '555-0456', type: 'office' }],
          },
          documentType: 'TRUSTEE',
          createdOn: '2025-08-12T11:00:00Z',
          createdBy: mockUser,
          updatedOn: '2025-08-12T11:00:00Z',
          updatedBy: mockUser,
        },
      ];

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue(mockTrustees as TrusteeDocument[]);

      const result = await repository.listTrustees();

      expect(mockAdapter).toHaveBeenCalledWith({
        condition: 'EQUALS',
        leftOperand: { name: 'documentType' },
        rightOperand: 'TRUSTEE',
      });
      expect(result).toEqual(mockTrustees);
      expect(result).toHaveLength(2);
    });

    test('should return empty array when no trustees exist', async () => {
      const mockAdapter = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      const result = await repository.listTrustees();

      expect(mockAdapter).toHaveBeenCalledWith({
        condition: 'EQUALS',
        leftOperand: { name: 'documentType' },
        rightOperand: 'TRUSTEE',
      });
      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });

    test('should handle database errors when listing trustees', async () => {
      const error = new Error('Database connection failed');
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(error);

      await expect(repository.listTrustees()).rejects.toThrow('Failed to retrieve trustees list.');
    });
  });

  describe('findTrusteesByName', () => {
    test('should return matching trustees by case-insensitive name', async () => {
      const mockTrustee = {
        id: 'trustee-123',
        trusteeId: 'trustee-123',
        name: 'John Doe',
        public: sampleTrusteeInput.public,
        documentType: 'TRUSTEE',
        createdOn: '2025-08-12T10:00:00Z',
        createdBy: mockUser,
        updatedOn: '2025-08-12T10:00:00Z',
        updatedBy: mockUser,
      };

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue([mockTrustee] as TrusteeDocument[]);

      const result = await repository.findTrusteesByName('John Doe');

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'REGEX',
            leftOperand: { name: 'name' },
            rightOperand: /^John Doe$/i,
          },
        ],
      });
      expect(result).toEqual([mockTrustee]);
    });

    test('should return empty array when no trustees match', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      const result = await repository.findTrusteesByName('Nonexistent Name');

      expect(result).toEqual([]);
    });

    test('should normalize whitespace in the name before querying', async () => {
      const mockAdapter = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      await repository.findTrusteesByName('  John   Doe  ');

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'REGEX',
            leftOperand: { name: 'name' },
            rightOperand: /^John Doe$/i,
          },
        ],
      });
    });

    test('should handle database errors', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(
        new Error('Database connection failed'),
      );

      await expect(repository.findTrusteesByName('John Doe')).rejects.toThrow(
        'Failed to find trustees by name.',
      );
    });
  });

  describe('findTrusteeByLegacyTruId', () => {
    test('should return trustee when found by legacy TRU_ID', async () => {
      const mockTrustee = {
        id: 'trustee-123',
        trusteeId: 'trustee-123',
        firstName: 'John',
        lastName: 'Doe',
        name: 'John Doe',
        public: sampleTrusteeInput.public,
        documentType: 'TRUSTEE',
        legacy: { truId: '42' },
        createdOn: '2025-08-12T10:00:00Z',
        createdBy: mockUser,
        updatedOn: '2025-08-12T10:00:00Z',
        updatedBy: mockUser,
      };

      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockResolvedValue(
        mockTrustee as TrusteeDocument,
      );

      const result = await repository.findTrusteeByLegacyTruId('42');

      expect(result).toEqual(mockTrustee);
    });

    test('should return null when no trustee is found', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockRejectedValue(
        new NotFoundError('TEST'),
      );

      const result = await repository.findTrusteeByLegacyTruId('nonexistent');

      expect(result).toBeNull();
    });

    test('should propagate non-NotFoundError exceptions', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockRejectedValue(
        new Error('Database connection failed'),
      );

      await expect(repository.findTrusteeByLegacyTruId('42')).rejects.toThrow();
    });
  });

  describe('findTrusteesByLegacyTruIds', () => {
    test('should find TRUSTEE documents whose legacy truIds contain any of the ids', async () => {
      const trustees = [
        MockData.getTrustee({ legacy: { truIds: ['1'] } }),
        MockData.getTrustee({ legacy: { truIds: ['2', '3'] } }),
      ];
      const findSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue(trustees as TrusteeDocument[]);

      const result = await repository.findTrusteesByLegacyTruIds(['1', '3']);

      expect(result).toEqual(trustees);
      expect(findSpy).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          { condition: 'EQUALS', leftOperand: { name: 'documentType' }, rightOperand: 'TRUSTEE' },
          {
            condition: 'CONTAINS',
            leftOperand: { name: 'legacy.truIds' },
            rightOperand: ['1', '3'],
          },
        ],
      });
    });

    test('should return an empty list without querying when no ids are given', async () => {
      const findSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'find');

      expect(await repository.findTrusteesByLegacyTruIds([])).toEqual([]);
      expect(findSpy).not.toHaveBeenCalled();
    });

    test('should propagate database errors', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(new Error('boom'));

      await expect(repository.findTrusteesByLegacyTruIds(['1'])).rejects.toThrow();
    });
  });

  describe('findTrusteeByNameAndState', () => {
    test('should return trustee when found by name and state', async () => {
      const mockTrustee = {
        id: 'trustee-123',
        trusteeId: 'trustee-123',
        name: 'John Doe',
        public: {
          address: {
            address1: '123 Main St',
            city: 'New York',
            state: 'NY',
            zipCode: '10001',
            countryCode: 'US' as const,
          },
        },
        documentType: 'TRUSTEE',
        createdOn: '2025-08-12T10:00:00Z',
        createdBy: mockUser,
        updatedOn: '2025-08-12T10:00:00Z',
        updatedBy: mockUser,
      };

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'findOne')
        .mockResolvedValue(mockTrustee as TrusteeDocument);

      const result = await repository.findTrusteeByNameAndState('John', 'Doe', 'NY');

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'REGEX',
            leftOperand: { name: 'name' },
            rightOperand: /^John(?!\w).*\sDoe(?!\w)/i,
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'public.address.state' },
            rightOperand: 'NY',
          },
        ],
      });
      expect(result).toEqual(mockTrustee);
    });

    test('should normalize name components before querying', async () => {
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'findOne')
        .mockResolvedValue(null);

      await repository.findTrusteeByNameAndState('  John  ', '  Doe  ', 'ny');

      // The padded input is trimmed, so the regex is built from the trimmed
      // tokens and the state is normalized to upper case.
      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'REGEX',
            leftOperand: { name: 'name' },
            rightOperand: /^John(?!\w).*\sDoe(?!\w)/i,
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'public.address.state' },
            rightOperand: 'NY',
          },
        ],
      });
    });

    test('should handle multiple spaces in names', async () => {
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'findOne')
        .mockResolvedValue(null);

      await repository.findTrusteeByNameAndState('John   Michael', 'Doe   Smith', 'NY');

      // Internal whitespace is collapsed to a single space in each token.
      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'REGEX',
            leftOperand: { name: 'name' },
            rightOperand: /^John Michael(?!\w).*\sDoe Smith(?!\w)/i,
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'public.address.state' },
            rightOperand: 'NY',
          },
        ],
      });
    });

    test('should return null when no trustee is found', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockRejectedValue(
        new NotFoundError('TEST'),
      );

      const result = await repository.findTrusteeByNameAndState('Jane', 'Smith', 'CA');

      expect(result).toBeNull();
    });

    test('should propagate non-NotFoundError exceptions', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockRejectedValue(
        new Error('Database connection failed'),
      );

      await expect(repository.findTrusteeByNameAndState('John', 'Doe', 'NY')).rejects.toThrow();
    });

    test('should escape special regex characters in names', async () => {
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'findOne')
        .mockResolvedValue(null);

      await repository.findTrusteeByNameAndState('Jo.n', 'Smith (Jr)', 'NY');

      const callArg = mockAdapter.mock.calls[0][0] as {
        values: { rightOperand: RegExp }[];
      };
      const regex = callArg.values[1].rightOperand;

      expect(regex.source).toContain('Jo\\.n');
      expect(regex.source).toContain('Smith \\(Jr\\)');
    });
  });

  describe('findTrusteeByNameAndState composite-name regex behavior', () => {
    // Captures the RegExp the method actually builds and hands to the adapter,
    // then exercises it against real composite `name` values. The composite
    // `name` field is `firstName [middleName] lastName [suffix]`, so the regex
    // must tolerate punctuation on the name tokens (e.g. "J.", "Brandt, Jr.",
    // "Andres'", "D'Amour") while still rejecting prefix false-positives.
    async function buildNameRegex(firstName: string, lastName: string): Promise<RegExp> {
      const spy = vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockResolvedValue(null);
      await repository.findTrusteeByNameAndState(firstName, lastName, 'NY');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const query = spy.mock.calls.at(-1)![0] as any;
      const regexCondition = query.values.find(
        (v: { condition: string }) => v.condition === 'REGEX',
      );
      return regexCondition.rightOperand as RegExp;
    }

    test('should match when first name ends in punctuation', async () => {
      const regex = await buildNameRegex('J.', 'Elsaesser');
      expect(regex.test('J. Ford Elsaesser')).toBe(true);
    });

    test('should not merge a bare-initial first name into a different person', async () => {
      // The incoming first name is always at string start in the composite
      // `name`. A bare-initial first name (e.g. "J.") must not bind to a
      // different person's interior middle initial, which would merge two
      // distinct trustees during upsert.
      const regex = await buildNameRegex('J.', 'Elsaesser');
      expect(regex.test('Robert J. Elsaesser')).toBe(false);
      expect(regex.test('J. Ford Elsaesser')).toBe(true);
      expect(regex.test('J. Elsaesser')).toBe(true);
    });

    test('should match when last name contains a comma and suffix', async () => {
      const regex = await buildNameRegex('William', 'Brandt, Jr.');
      expect(regex.test('William A. Brandt, Jr.')).toBe(true);
    });

    test('should match when first name ends in an apostrophe', async () => {
      const regex = await buildNameRegex("Andres'", 'Diaz');
      expect(regex.test("Andres' Diaz")).toBe(true);
    });

    test('should match when last name begins with an apostrophe token', async () => {
      const regex = await buildNameRegex('Kevin', "D'Amour");
      expect(regex.test("Kevin F. D'Amour")).toBe(true);
    });

    test('should still match clean names', async () => {
      const cohen = await buildNameRegex('Merrill', 'Cohen');
      expect(cohen.test('Merrill Cohen')).toBe(true);

      const smith = await buildNameRegex('John', 'Smith');
      expect(smith.test('John Q. Smith')).toBe(true);
    });

    test('should reject prefix false-positive on first name', async () => {
      const regex = await buildNameRegex('J', 'Smith');
      expect(regex.test('Jack Smith')).toBe(false);
    });
  });

  describe('getTrustee', () => {
    test('should successfully retrieve a trustee by ID', async () => {
      const id = 'trustee-123';
      const mockTrustee = {
        id,
        name: 'John Doe',
        public: {
          address: {
            address1: '123 Main St',
            city: 'Anytown',
            state: 'NY',
            zipCode: '12345',
            countryCode: 'US' as const,
          },
          email: 'john.doe@example.com',
          phones: [{ number: '555-0123', type: 'office' }],
        },
        documentType: 'TRUSTEE',
        createdOn: '2025-08-12T10:00:00Z',
        createdBy: mockUser,
        updatedOn: '2025-08-12T10:00:00Z',
        updatedBy: mockUser,
      };

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'findOne')
        .mockResolvedValue(mockTrustee as TrusteeDocument);

      const result = await repository.read(id);

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'trusteeId' },
            rightOperand: id,
          },
        ],
      });
      expect(result).toEqual(mockTrustee);
    });

    test('should throw error when trustee is not found', async () => {
      const id = 'nonexistent-id';
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'findOne')
        .mockResolvedValue(null);

      await expect(repository.read(id)).rejects.toThrow(
        'Failed to retrieve trustee with ID nonexistent-id.',
      );

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'trusteeId' },
            rightOperand: id,
          },
        ],
      });
    });

    test('should handle database errors when getting a trustee', async () => {
      const id = 'trustee-123';
      const error = new Error('Database connection failed');
      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockRejectedValue(error);

      await expect(repository.read(id)).rejects.toThrow(
        `Failed to retrieve trustee with ID ${id}.`,
      );
    });
  });

  describe('updateTrustee', () => {
    test('should update trustee successfully with audit fields', async () => {
      const trusteeId = 'trustee-123';
      const updatedTrusteeInput: Partial<TrusteeInput> = {
        firstName: 'Jane',
        lastName: 'Doe Updated',
        name: 'Jane Doe Updated',
        public: {
          address: {
            address1: '456 Updated St',
            city: 'Newtown',
            state: 'CA',
            zipCode: '54321',
            countryCode: 'US' as const,
          },
          phones: [{ number: '333-555-9876', type: 'office' }],
          email: 'jane.updated@example.com',
        },
        internal: {
          address: {
            address1: '789 Updated St',
            city: 'Oldtown',
            state: 'TX',
            zipCode: '12345',
            countryCode: 'US' as const,
          },
          phones: [{ number: '123-456-7890', type: 'direct' as const }],
          email: 'test@example.com',
        },
        banks: ['Bank 1', 'Bank 2'],
        softwareId: 'sw-1',
      };

      const updatedTrusteeDocument = {
        id: trusteeId,
        ...updatedTrusteeInput,
        documentType: 'TRUSTEE',
        createdOn: '2025-08-12T10:00:00Z',
        createdBy: mockUser,
        updatedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        updatedBy: mockUser,
      } as TrusteeDocument;

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({ id: trusteeId, modifiedCount: 1, upsertedCount: 0 });

      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockResolvedValue(
        updatedTrusteeDocument,
      );

      const result = await repository.updateTrustee(trusteeId, updatedTrusteeDocument, mockUser);

      expect(mockAdapter).toHaveBeenCalledWith(
        {
          conjunction: 'AND',
          values: [
            {
              condition: 'EQUALS',
              leftOperand: { name: 'documentType' },
              rightOperand: 'TRUSTEE',
            },
            {
              condition: 'EQUALS',
              leftOperand: { name: 'trusteeId' },
              rightOperand: trusteeId,
            },
          ],
        },
        expect.objectContaining({
          ...updatedTrusteeInput,
          updatedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
          updatedBy: mockUser,
        }),
      );
      expect(result.id).toBe(trusteeId);
      expect(result.name).toBe(updatedTrusteeInput.name);
    });

    test('should throw error when trustee to update is not found', async () => {
      const trusteeId = 'nonexistent-id';
      const updatedTrusteeInput: Partial<TrusteeDocument> = {
        firstName: 'Updated',
        lastName: 'Name',
        name: 'Updated Name',
      };

      const updatedTrusteeDocument = {
        id: trusteeId,
        ...updatedTrusteeInput,
        documentType: 'TRUSTEE',
        createdOn: '2025-08-12T10:00:00Z',
        createdBy: mockUser,
        updatedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        updatedBy: mockUser,
      } as TrusteeDocument;

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({ id: trusteeId, modifiedCount: 0, upsertedCount: 0 });

      const actual = await getTheThrownError(async () => {
        await repository.updateTrustee(trusteeId, updatedTrusteeDocument, mockUser);
      });

      await expect(actual.camsStack[0]).toEqual(
        expect.objectContaining({ message: `Failed to update trustee with ID ${trusteeId}.` }),
      );

      expect(mockAdapter).toHaveBeenCalledWith(
        {
          conjunction: 'AND',
          values: [
            {
              condition: 'EQUALS',
              leftOperand: { name: 'documentType' },
              rightOperand: 'TRUSTEE',
            },
            {
              condition: 'EQUALS',
              leftOperand: { name: 'trusteeId' },
              rightOperand: trusteeId,
            },
          ],
        },
        expect.objectContaining({
          ...updatedTrusteeInput,
          updatedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
          updatedBy: mockUser,
        }),
      );
    });

    test('should handle database errors when updating trustee', async () => {
      const trusteeId = 'trustee-123';
      const updatedTrusteeInput: Partial<TrusteeInput> = {
        firstName: 'Updated',
        lastName: 'Name',
        name: 'Updated Name',
      };
      const updatedTrusteeDocument = {
        id: trusteeId,
        ...updatedTrusteeInput,
        documentType: 'TRUSTEE',
        createdOn: '2025-08-12T10:00:00Z',
        createdBy: mockUser,
        updatedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        updatedBy: mockUser,
      } as TrusteeDocument;

      const error = new Error('Database connection failed');

      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockRejectedValue(error);

      await expect(
        repository.updateTrustee(trusteeId, updatedTrusteeDocument, mockUser),
      ).rejects.toThrow(`Failed to update trustee with ID ${trusteeId}.`);
    });
  });

  describe('createHistory', () => {
    test('should create trustee history successfully', async () => {
      const mockHistory: TrusteeNameHistory = {
        id: 'history-123',
        trusteeId: 'trustee-123',
        documentType: 'AUDIT_NAME',
        before: 'John Doe',
        after: 'John Smith',
        createdOn: '2025-09-17T15:12:00Z',
        createdBy: mockUser,
        updatedOn: '2025-09-17T15:12:00Z',
        updatedBy: mockUser,
      };

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'insertOne')
        .mockResolvedValue(undefined);

      await repository.createTrusteeHistory(mockHistory);

      expect(mockAdapter).toHaveBeenCalledWith(mockHistory, { useProvidedId: true });
    });

    test('should handle database errors when creating history', async () => {
      const mockHistory: TrusteeNameHistory = {
        id: 'history-123',
        trusteeId: 'trustee-123',
        documentType: 'AUDIT_NAME',
        before: 'John Doe',
        after: 'John Smith',
        createdOn: '2025-09-17T15:12:00Z',
        createdBy: mockUser,
        updatedOn: '2025-09-17T15:12:00Z',
        updatedBy: mockUser,
      };

      const error = new Error('Database connection failed');
      vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockRejectedValue(error);

      await expect(repository.createTrusteeHistory(mockHistory)).rejects.toThrow(
        'Unable to create trustee history. Please try again later. If the problem persists, please contact USTP support.',
      );
    });
  });

  describe('listHistory', () => {
    test('should retrieve history records for a trustee successfully', async () => {
      const trusteeId = 'trustee-123';
      const mockHistoryRecords = [
        {
          id: trusteeId,
          documentType: 'AUDIT_NAME',
          before: 'John Doe',
          after: 'John Smith',
          createdOn: '2025-09-17T15:12:00Z',
          createdBy: mockUser,
          updatedOn: '2025-09-17T15:12:00Z',
          updatedBy: mockUser,
        },
        {
          id: trusteeId,
          documentType: 'AUDIT_STATUS',
          before: 'active',
          after: 'inactive',
          createdOn: '2025-09-17T15:15:00Z',
          createdBy: mockUser,
          updatedOn: '2025-09-17T15:15:00Z',
          updatedBy: mockUser,
        },
      ];

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue(mockHistoryRecords);

      const result = await repository.listTrusteeHistory(trusteeId);

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'REGEX',
            leftOperand: { name: 'documentType' },
            rightOperand: '^AUDIT_',
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'trusteeId' },
            rightOperand: trusteeId,
          },
        ],
      });
      expect(result).toEqual(mockHistoryRecords);
      expect(result).toHaveLength(2);
    });

    test('should return empty array when no history exists for the trustee', async () => {
      const trusteeId = 'trustee-no-history';
      const mockAdapter = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      const result = await repository.listTrusteeHistory(trusteeId);

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'REGEX',
            leftOperand: { name: 'documentType' },
            rightOperand: '^AUDIT_',
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'trusteeId' },
            rightOperand: trusteeId,
          },
        ],
      });
      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });

    test('should handle database errors when retrieving history', async () => {
      const trusteeId = 'trustee-123';
      const error = new Error('Database connection failed');
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(error);

      await expect(repository.listTrusteeHistory(trusteeId)).rejects.toThrow(
        `Failed to get trustee history for ${trusteeId}.`,
      );
    });
  });

  describe('listTrusteeHistoryForTrustees', () => {
    test('should read the given kinds of history for every trustee in one query', async () => {
      const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      await repository.listTrusteeHistoryForTrustees(
        ['t-1', 't-2'],
        ['AUDIT_NAME', 'AUDIT_APPOINTMENT'],
      );

      expect(find).toHaveBeenCalledTimes(1);
      expect(find).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'CONTAINS',
            leftOperand: { name: 'documentType' },
            rightOperand: ['AUDIT_NAME', 'AUDIT_APPOINTMENT'],
          },
          {
            condition: 'CONTAINS',
            leftOperand: { name: 'trusteeId' },
            rightOperand: ['t-1', 't-2'],
          },
        ],
      });
    });

    test('should not query when there are no trustees', async () => {
      const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find');

      await expect(repository.listTrusteeHistoryForTrustees([], ['AUDIT_NAME'])).resolves.toEqual(
        [],
      );
      expect(find).not.toHaveBeenCalled();
    });

    test('should wrap database errors', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(new Error('down'));

      await expect(
        repository.listTrusteeHistoryForTrustees(['t-1'], ['AUDIT_NAME']),
      ).rejects.toThrow('Failed to get trustee history for 1 trustees.');
    });
  });

  describe('listDigestHistoryBetween', () => {
    const start = '2026-12-06T05:00:00.000Z';
    const end = '2026-12-07T05:00:00.000Z';

    test('should read Zoom, public contact, name and appointment history for all trustees from start (inclusive) to end (exclusive) without sorting', async () => {
      const history: TrusteeZoomInfoHistory[] = [
        {
          id: 'history-1',
          trusteeId: 'trustee-1',
          documentType: 'AUDIT_ZOOM_INFO',
          updatedOn: start,
          updatedBy: SYSTEM_USER_REFERENCE,
          before: undefined,
          after: {
            link: 'https://zoom.us/j/1',
            phone: '555-555-0000',
            meetingId: '1',
            passcode: '1',
          },
        },
      ];
      const find = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue(history);

      const result = await repository.listDigestHistoryBetween(start, end);

      expect(result).toEqual(history);
      expect(find).toHaveBeenCalledTimes(1);
      // Cosmos rejects a sort whose keys differ from an index, so no sort is passed.
      expect(find.mock.calls[0]).toHaveLength(1);
      expect(find).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'CONTAINS',
            leftOperand: { name: 'documentType' },
            rightOperand: [
              'AUDIT_ZOOM_INFO',
              'AUDIT_PUBLIC_CONTACT',
              'AUDIT_NAME',
              'AUDIT_APPOINTMENT',
            ],
          },
          {
            condition: 'GREATER_THAN_OR_EQUAL',
            leftOperand: { name: 'updatedOn' },
            rightOperand: start,
          },
          {
            condition: 'LESS_THAN',
            leftOperand: { name: 'updatedOn' },
            rightOperand: end,
          },
        ],
      });
    });

    test('should wrap database errors', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(new Error('down'));

      await expect(repository.listDigestHistoryBetween(start, end)).rejects.toThrow(
        `Failed to get digest history from ${start} to ${end}.`,
      );
    });
  });
  describe('getTrusteeOversightAssignments', () => {
    test('should retrieve oversight assignments for a trustee successfully', async () => {
      const trusteeId = 'trustee-123';
      const mockAssignments: TrusteeOversightAssignment[] = [
        {
          id: 'assignment-id-123',
          trusteeId,
          user: {
            id: 'attorney-1',
            name: 'John Attorney',
          },
          role: CamsRole.OversightAttorney,
          createdOn: '2025-10-07T10:00:00Z',
          createdBy: mockUser,
          updatedOn: '2025-10-07T10:00:00Z',
          updatedBy: mockUser,
        },
      ];

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue(mockAssignments);

      const result = await repository.getTrusteeOversightAssignments(trusteeId);

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE_OVERSIGHT_ASSIGNMENT',
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'trusteeId' },
            rightOperand: trusteeId,
          },
          {
            condition: 'EXISTS',
            leftOperand: { name: 'unassignedOn' },
            rightOperand: false,
          },
        ],
      });
      expect(result).toEqual(mockAssignments);
      expect(result).toHaveLength(1);
    });

    test('should return empty array when no assignments exist', async () => {
      const trusteeId = 'trustee-no-assignments';
      const mockAdapter = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      const result = await repository.getTrusteeOversightAssignments(trusteeId);

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE_OVERSIGHT_ASSIGNMENT',
          },
          {
            condition: 'EQUALS',
            leftOperand: { name: 'trusteeId' },
            rightOperand: trusteeId,
          },
          {
            condition: 'EXISTS',
            leftOperand: { name: 'unassignedOn' },
            rightOperand: false,
          },
        ],
      });
      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });

    test('should handle database errors when retrieving assignments', async () => {
      const trusteeId = 'trustee-123';
      const error = new Error('Database connection failed');
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(error);

      await expect(repository.getTrusteeOversightAssignments(trusteeId)).rejects.toThrow(
        `Failed to retrieve oversight assignments for trustee ${trusteeId}.`,
      );
    });
  });

  describe('createTrusteeOversightAssignment', () => {
    test('should create oversight assignment with audit fields', async () => {
      const assignmentInput = {
        trusteeId: 'trustee-123',
        user: {
          id: 'attorney-1',
          name: 'John Attorney',
        },
        role: CamsRole.OversightAttorney,
        createdOn: '2025-10-07T10:00:00Z',
        createdBy: mockUser,
        updatedOn: '2025-10-07T10:00:00Z',
        updatedBy: mockUser,
      };

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'insertOne')
        .mockResolvedValue('assignment-id-123');

      const result = await repository.createTrusteeOversightAssignment(assignmentInput);

      expect(mockAdapter).toHaveBeenCalledWith(
        expect.objectContaining({
          trusteeId: assignmentInput.trusteeId,
          user: assignmentInput.user,
          role: assignmentInput.role,
          documentType: 'TRUSTEE_OVERSIGHT_ASSIGNMENT',
          createdOn: assignmentInput.createdOn,
          createdBy: mockUser,
          updatedOn: assignmentInput.updatedOn,
          updatedBy: mockUser,
        }),
      );
      expect(result.trusteeId).toBe(assignmentInput.trusteeId);
      expect(result.user).toBe(assignmentInput.user);
      expect(result.role).toBe(assignmentInput.role);
    });

    test('should handle creation errors', async () => {
      const assignmentInput = {
        trusteeId: 'trustee-123',
        user: {
          id: 'attorney-1',
          name: 'John Attorney',
        },
        role: CamsRole.OversightAttorney,
        createdOn: '2025-10-07T10:00:00Z',
        createdBy: mockUser,
        updatedOn: '2025-10-07T10:00:00Z',
        updatedBy: mockUser,
      };

      const error = new Error('Database connection failed');
      vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockRejectedValue(error);

      await expect(repository.createTrusteeOversightAssignment(assignmentInput)).rejects.toThrow(
        `Failed to create oversight assignment for trustee ${assignmentInput.trusteeId}.`,
      );
    });

    test('should update oversight assignment successfully', async () => {
      const assignmentId = 'assignment-123';
      const updates: Partial<TrusteeOversightAssignment> = { unassignedOn: '2025-10-28T00:00:00Z' };

      const mockUpdateAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateOne')
        .mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });

      const mockFindOne = vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockResolvedValue({
        id: assignmentId,
        ...updates,
        documentType: 'TRUSTEE_OVERSIGHT_ASSIGNMENT',
      } as Partial<TrusteeOversightAssignment>);

      const result = await repository.updateTrusteeOversightAssignment(assignmentId, updates);

      expect(mockUpdateAdapter).toHaveBeenCalledWith(
        expect.objectContaining({
          values: expect.arrayContaining([
            expect.objectContaining({ leftOperand: { name: 'id' }, rightOperand: assignmentId }),
          ]),
        }),
        expect.objectContaining(updates),
      );
      expect(mockFindOne).toHaveBeenCalledWith(
        expect.objectContaining({
          values: expect.arrayContaining([
            expect.objectContaining({ leftOperand: { name: 'id' }, rightOperand: assignmentId }),
          ]),
        }),
      );
      expect(result).toHaveProperty('id', assignmentId);
      expect(result).toHaveProperty('unassignedOn', updates.unassignedOn);
    });

    test('should throw when updating non-existent assignment', async () => {
      const assignmentId = 'nonexistent-id';
      const updates: Partial<TrusteeOversightAssignment> = { unassignedOn: '2025-10-28T00:00:00Z' };

      vi.spyOn(MongoCollectionAdapter.prototype, 'updateOne').mockResolvedValue({
        matchedCount: 0,
        modifiedCount: 0,
      });

      const actual = await getTheThrownError(async () => {
        await repository.updateTrusteeOversightAssignment(assignmentId, updates);
      });

      expect(actual.message).toBe(`Oversight assignment ${assignmentId} not found.`);
    });
  });

  describe('deleteAll', () => {
    test('should delete all trustees successfully', async () => {
      const deletedCount = 42;
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'deleteMany')
        .mockResolvedValue(deletedCount);

      const result = await repository.deleteAll();

      expect(mockAdapter).toHaveBeenCalledWith({
        condition: 'EQUALS',
        leftOperand: { name: 'documentType' },
        rightOperand: 'TRUSTEE',
      });
      expect(result).toBe(deletedCount);
    });

    test('should handle database errors when deleting all trustees', async () => {
      const error = new Error('Database connection failed');
      vi.spyOn(MongoCollectionAdapter.prototype, 'deleteMany').mockRejectedValue(error);

      await expect(repository.deleteAll()).rejects.toThrow('Failed to delete all trustees.');
    });
  });

  describe('searchTrusteesByName', () => {
    test('should search trustees with partial name match using regex', async () => {
      const mockTrustees = [
        {
          id: 'trustee-1',
          trusteeId: 'trust-001',
          name: 'John Smith',
          documentType: 'TRUSTEE',
          public: {
            address: {
              address1: '123 Main St',
              city: 'New York',
              state: 'NY',
              zipCode: '10001',
              countryCode: 'US' as const,
            },
          },
          createdOn: '2025-01-01T10:00:00Z',
          createdBy: mockUser,
          updatedOn: '2025-01-01T10:00:00Z',
          updatedBy: mockUser,
        },
        {
          id: 'trustee-2',
          trusteeId: 'trust-002',
          name: 'Jane Smithson',
          documentType: 'TRUSTEE',
          public: {
            address: {
              address1: '456 Oak Ave',
              city: 'Boston',
              state: 'MA',
              zipCode: '02101',
              countryCode: 'US' as const,
            },
          },
          createdOn: '2025-01-02T10:00:00Z',
          createdBy: mockUser,
          updatedOn: '2025-01-02T10:00:00Z',
          updatedBy: mockUser,
        },
      ];

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue(mockTrustees as TrusteeDocument[]);

      const result = await repository.searchTrusteesByName('smith');

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'REGEX',
            leftOperand: { name: 'name' },
            rightOperand: expect.any(RegExp),
          },
        ],
      });
      expect(result).toEqual(mockTrustees);
      expect(result).toHaveLength(2);
    });

    test('should return empty array when no trustees match search', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      const result = await repository.searchTrusteesByName('nonexistent');

      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });

    test('should handle special characters in search query by escaping', async () => {
      const mockAdapter = vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      await repository.searchTrusteesByName('John (Smith)');

      const callArg = mockAdapter.mock.calls[0][0] as { values: { rightOperand: RegExp }[] };
      const regexCondition = callArg.values[1];
      const regex = regexCondition.rightOperand;

      // Should escape special regex characters like ( and )
      expect(regex.source).toContain('\\(');
      expect(regex.source).toContain('\\)');
    });

    test('should handle database errors when searching trustees', async () => {
      const error = new Error('Database connection failed');
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockRejectedValue(error);

      await expect(repository.searchTrusteesByName('smith')).rejects.toThrow(
        'Failed to search trustees by name',
      );

      expect(mockAdapter).toHaveBeenCalled();
    });
  });

  describe('searchTrusteesByPhoneticTokens', () => {
    test('should search trustees by phonetic tokens using $in query', async () => {
      const mockTokens = ['SMITH', 'SM0', 'sm', 'it', 'th'];
      const mockTrustees = [
        {
          id: 'trustee-1',
          trusteeId: 'trust-001',
          name: 'John Smith',
          phoneticTokens: ['SMITH', 'SM0', 'JOHN', 'JN', 'jo', 'hn', 'sm', 'it', 'th'],
          documentType: 'TRUSTEE',
          public: {
            address: {
              address1: '123 Main St',
              city: 'New York',
              state: 'NY',
              zipCode: '10001',
              countryCode: 'US' as const,
            },
          },
          createdOn: '2025-01-01T10:00:00Z',
          createdBy: mockUser,
          updatedOn: '2025-01-01T10:00:00Z',
          updatedBy: mockUser,
        },
      ];

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue(mockTrustees as TrusteeDocument[]);

      const result = await repository.searchTrusteesByPhoneticTokens(mockTokens);

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'CONTAINS',
            leftOperand: { name: 'phoneticTokens' },
            rightOperand: mockTokens,
          },
        ],
      });
      expect(result).toEqual(mockTrustees);
      expect(result).toHaveLength(1);
    });

    test('should return empty array when no trustees match phonetic tokens', async () => {
      const mockTokens = ['NONEXISTENT', 'TOKENS'];
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      const result = await repository.searchTrusteesByPhoneticTokens(mockTokens);

      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });

    test('should return empty array when empty token array provided', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockResolvedValue([]);

      const result = await repository.searchTrusteesByPhoneticTokens([]);

      expect(result).toEqual([]);
    });

    test('should handle database errors when searching by phonetic tokens', async () => {
      const error = new Error('Database connection failed');
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockRejectedValue(error);

      await expect(repository.searchTrusteesByPhoneticTokens(['SMITH'])).rejects.toThrow(
        'Failed to search trustees by phonetic tokens',
      );

      expect(mockAdapter).toHaveBeenCalled();
    });
  });

  describe('findTrusteesByIds', () => {
    test('should find trustees by trusteeId using a CONTAINS query', async () => {
      const mockIds = ['trust-001', 'trust-002'];
      const mockTrustees = [
        {
          id: 'trustee-1',
          trusteeId: 'trust-001',
          name: 'John Smith',
          documentType: 'TRUSTEE',
          public: {
            address: {
              address1: '123 Main St',
              city: 'New York',
              state: 'NY',
              zipCode: '10001',
              countryCode: 'US' as const,
            },
          },
          createdOn: '2025-01-01T10:00:00Z',
          createdBy: mockUser,
          updatedOn: '2025-01-01T10:00:00Z',
          updatedBy: mockUser,
        },
      ];

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'find')
        .mockResolvedValue(mockTrustees as TrusteeDocument[]);

      const result = await repository.findTrusteesByIds(mockIds);

      expect(mockAdapter).toHaveBeenCalledWith({
        conjunction: 'AND',
        values: [
          {
            condition: 'EQUALS',
            leftOperand: { name: 'documentType' },
            rightOperand: 'TRUSTEE',
          },
          {
            condition: 'CONTAINS',
            leftOperand: { name: 'trusteeId' },
            rightOperand: mockIds,
          },
        ],
      });
      expect(result).toEqual(mockTrustees);
    });

    test('should return an empty array without querying when given an empty id list', async () => {
      const mockAdapter = vi.spyOn(MongoCollectionAdapter.prototype, 'find');

      const result = await repository.findTrusteesByIds([]);

      expect(result).toEqual([]);
      expect(mockAdapter).not.toHaveBeenCalled();
    });

    test('should handle database errors when finding trustees by ids', async () => {
      const error = new Error('Database connection failed');
      vi.spyOn(MongoCollectionAdapter.prototype, 'find').mockRejectedValue(error);

      await expect(repository.findTrusteesByIds(['trust-001'])).rejects.toThrow(
        'Failed to find trustees by ids',
      );
    });
  });

  describe('searchTrusteesByNameScored', () => {
    test('should filter pre-filter by phoneticTokens contains (no notExists fallback)', async () => {
      const aggregateSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'aggregate')
        .mockResolvedValue([]);

      await repository.searchTrusteesByNameScored('smith');

      const pipelineArg = aggregateSpy.mock.calls[0][0] as {
        stages: { stage: string; conjunction?: string; values?: unknown[] }[];
      };
      const preFilterMatch = pipelineArg.stages[0] as {
        stage: string;
        conjunction: string;
        values: { condition: string; leftOperand: { name: string }; rightOperand: unknown }[];
      };
      expect(preFilterMatch.stage).toBe('MATCH');
      expect(preFilterMatch.conjunction).toBe('AND');
      const containsCondition = preFilterMatch.values.find(
        (v) => v.condition === 'CONTAINS' && v.leftOperand.name === 'phoneticTokens',
      );
      expect(containsCondition).toBeDefined();
      expect(containsCondition.rightOperand).toEqual(expect.arrayContaining(['SM0']));
      // notExists fallback must NOT be present — all trustees have tokens
      expect(preFilterMatch.values.every((v) => v.condition !== 'NOT_EXISTS')).toBe(true);
    });

    test('should include matchScore > 0 filter stage after scoring', async () => {
      const aggregateSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'aggregate')
        .mockResolvedValue([]);

      await repository.searchTrusteesByNameScored('smith');

      const pipelineArg = aggregateSpy.mock.calls[0][0] as { stages: { stage: string }[] };
      // There must be a MATCH stage after the SCORE stage that filters matchScore > 0
      const stages = pipelineArg.stages;
      const scoreIndex = stages.findIndex((s) => s.stage === 'SCORE');
      const matchAfterScore = stages.slice(scoreIndex + 1).find((s) => s.stage === 'MATCH') as {
        stage: string;
        condition: string;
        leftOperand: { name: string };
        rightOperand: number;
      };
      expect(matchAfterScore).toBeDefined();
      expect(matchAfterScore.condition).toBe('GREATER_THAN');
      expect(matchAfterScore.leftOperand.name).toBe('matchScore');
      expect(matchAfterScore.rightOperand).toBe(0);
    });

    test('should include nickname tokens in the scored pipeline', async () => {
      const aggregateSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'aggregate')
        .mockResolvedValue([]);

      // "mike" expands to nickname words including "michael"
      await repository.searchTrusteesByNameScored('mike');

      const pipelineArg = aggregateSpy.mock.calls[0][0] as { stages: Score[] };
      const scoreStage = pipelineArg.stages.find((s) => s.stage === 'SCORE');
      expect(scoreStage).toBeDefined();
      expect(scoreStage.nicknameWords).toEqual(expect.arrayContaining(['michael']));
      expect(scoreStage.nicknameMetaphones).toEqual(expect.arrayContaining(['MKSHL']));
    });

    test('should return empty array when search query generates no tokens', async () => {
      const aggregateSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'aggregate');

      const result = await repository.searchTrusteesByNameScored('');

      expect(result).toEqual([]);
      expect(aggregateSpy).not.toHaveBeenCalled();
    });

    test('should return empty array when aggregate returns empty data', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'aggregate').mockResolvedValue([]);

      const result = await repository.searchTrusteesByNameScored('smith');

      expect(result).toEqual([]);
    });

    test('should build pipeline with exactly MATCH, SCORE, MATCH, SORT stages', async () => {
      const aggregateSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'aggregate')
        .mockResolvedValue([]);

      await repository.searchTrusteesByNameScored('smith');

      const pipelineArg = aggregateSpy.mock.calls[0][0] as {
        stages: { stage: string; fields?: { field: { name: string }; direction: string }[] }[];
      };
      expect(pipelineArg.stages.map((s) => s.stage)).toEqual(['MATCH', 'SCORE', 'MATCH', 'SORT']);
      const sortStage = pipelineArg.stages[3];
      expect(sortStage.fields).toHaveLength(1);
      expect(sortStage.fields[0].field.name).toBe('matchScore');
      expect(sortStage.fields[0].direction).toBe('DESCENDING');
    });

    test('should wrap and rethrow errors as CamsError', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'aggregate').mockRejectedValue(
        new Error('Database connection failed'),
      );

      await expect(repository.searchTrusteesByNameScored('smith')).rejects.toThrow(
        'Failed to search trustees by name with scoring',
      );
    });
  });

  describe('setPhoneticTokens', () => {
    test('should update phoneticTokens field for trustee', async () => {
      const trusteeId = 'trust-123';
      const tokens = ['SMITH', 'SM0', 'JOHN', 'JN', 'jo', 'hn', 'sm', 'it', 'th'];

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateOne')
        .mockResolvedValue({ modifiedCount: 1, matchedCount: 1 });

      await repository.setPhoneticTokens(trusteeId, tokens);

      expect(mockAdapter).toHaveBeenCalledWith(
        {
          conjunction: 'AND',
          values: [
            {
              condition: 'EQUALS',
              leftOperand: { name: 'documentType' },
              rightOperand: 'TRUSTEE',
            },
            {
              condition: 'EQUALS',
              leftOperand: { name: 'trusteeId' },
              rightOperand: trusteeId,
            },
          ],
        },
        { phoneticTokens: tokens },
      );
    });

    test('should handle empty tokens array', async () => {
      const trusteeId = 'trust-123';
      const tokens: string[] = [];

      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateOne')
        .mockResolvedValue({ modifiedCount: 1, matchedCount: 1 });

      await repository.setPhoneticTokens(trusteeId, tokens);

      expect(mockAdapter).toHaveBeenCalledWith(expect.any(Object), { phoneticTokens: tokens });
    });

    test('should handle database errors when setting phonetic tokens', async () => {
      const error = new Error('Database update failed');
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateOne')
        .mockRejectedValue(error);

      await expect(repository.setPhoneticTokens('trust-123', ['SMITH'])).rejects.toThrow(
        'Failed to set phonetic tokens for trustee trust-123',
      );

      expect(mockAdapter).toHaveBeenCalled();
    });
  });

  describe('setZoomInfo', () => {
    const zoomInfo = {
      link: 'https://us02web.zoom.us/j/1234567890',
      phone: '555-010-0123',
      meetingId: '1234567890',
      passcode: '0123456789',
      accountEmail: 'trustee@example.com',
    };

    test('should set only the zoomInfo field for the trustee', async () => {
      const trusteeId = 'trust-123';
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateOne')
        .mockResolvedValue({ modifiedCount: 1, matchedCount: 1 });

      await repository.setZoomInfo(trusteeId, zoomInfo);

      expect(mockAdapter).toHaveBeenCalledWith(
        {
          conjunction: 'AND',
          values: [
            {
              condition: 'EQUALS',
              leftOperand: { name: 'documentType' },
              rightOperand: 'TRUSTEE',
            },
            {
              condition: 'EQUALS',
              leftOperand: { name: 'trusteeId' },
              rightOperand: trusteeId,
            },
          ],
        },
        { zoomInfo },
      );
    });

    test('should handle database errors when setting zoom info', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateOne').mockRejectedValue(
        new Error('Database update failed'),
      );

      await expect(repository.setZoomInfo('trust-123', zoomInfo)).rejects.toThrow(
        'Failed to set zoom info for trustee trust-123',
      );
    });

    test('should rethrow a rate limit error as a TooManyRequestsError so callers can back off', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateOne').mockRejectedValue(
        new TooManyRequestsError('TEST', { message: 'throttled' }),
      );

      await expect(repository.setZoomInfo('trust-123', zoomInfo)).rejects.toBeInstanceOf(
        TooManyRequestsError,
      );
    });
  });

  describe('setPublicContactIfUnchanged', () => {
    const updatedOn = '2026-01-01T00:00:00.000Z';
    const publicContact = MockData.getTrustee().public;

    test('should set only the public contact, matching the updatedOn that was read', async () => {
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'updateOne')
        .mockResolvedValue({ modifiedCount: 1, matchedCount: 1 });

      const written = await repository.setPublicContactIfUnchanged(
        'trust-123',
        updatedOn,
        publicContact,
      );

      expect(written).toEqual(true);
      const equals = (name: string, rightOperand: string) => ({
        condition: 'EQUALS',
        leftOperand: { name },
        rightOperand,
      });
      expect(mockAdapter).toHaveBeenCalledWith(
        {
          conjunction: 'AND',
          values: [
            equals('documentType', 'TRUSTEE'),
            equals('trusteeId', 'trust-123'),
            equals('updatedOn', updatedOn),
          ],
        },
        { public: publicContact },
      );
    });

    test('should return false when the trustee was saved since it was read', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateOne').mockRejectedValue(
        new NotFoundError('TEST', { message: 'No matching item found.' }),
      );

      expect(
        await repository.setPublicContactIfUnchanged('trust-123', updatedOn, publicContact),
      ).toEqual(false);
    });

    test('should rethrow a rate limit error so callers can back off', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'updateOne').mockRejectedValue(
        new TooManyRequestsError('TEST', { message: 'throttled' }),
      );

      await expect(
        repository.setPublicContactIfUnchanged('trust-123', updatedOn, publicContact),
      ).rejects.toBeInstanceOf(TooManyRequestsError);
    });
  });

  describe('createTrustee - phonetic token generation', () => {
    test('should generate and store phoneticTokens when creating trustee', async () => {
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'insertOne')
        .mockResolvedValue(undefined);

      await repository.createTrustee(sampleTrusteeInput, mockUser);

      expect(mockAdapter).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'John Doe',
          phoneticTokens: expect.arrayContaining([
            expect.any(String), // Should include bigrams, Soundex, Metaphone
          ]),
          documentType: 'TRUSTEE',
        }),
      );

      // Verify phoneticTokens array was generated
      const callArg = mockAdapter.mock.calls[0][0];
      expect(callArg.phoneticTokens).toBeDefined();
      expect(Array.isArray(callArg.phoneticTokens)).toBe(true);
      expect(callArg.phoneticTokens.length).toBeGreaterThan(0);
    });

    test('should include Soundex and Metaphone codes in phoneticTokens', async () => {
      const mockAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'insertOne')
        .mockResolvedValue(undefined);

      const testInput: TrusteeInput = {
        firstName: 'Smith',
        lastName: 'Smith',
        name: 'Smith',
        public: {
          address: {
            address1: '123 Main St',
            city: 'Anytown',
            state: 'NY',
            zipCode: '12345',
            countryCode: 'US' as const,
          },
        },
      };

      await repository.createTrustee(testInput, mockUser);

      const callArg = mockAdapter.mock.calls[0][0];
      const tokens = callArg.phoneticTokens;

      // Should contain uppercase phonetic codes (Soundex/Metaphone)
      const hasUppercase = tokens.some((token: string) => /^[A-Z0-9]+$/.test(token));
      expect(hasUppercase).toBe(true);

      // Should contain lowercase bigrams
      const hasLowercase = tokens.some((token: string) => /^[a-z]+$/.test(token));
      expect(hasLowercase).toBe(true);
    });
  });

  describe('updateTrustee - phonetic token regeneration', () => {
    test('should regenerate phoneticTokens when updating trustee', async () => {
      const trusteeId = 'trustee-123';
      const updatedTrusteeInput = {
        id: trusteeId,
        trusteeId,
        firstName: 'Jane',
        lastName: 'Doe Updated',
        name: 'Jane Doe Updated',
        public: {
          address: {
            address1: '456 Updated St',
            city: 'Newtown',
            state: 'CA',
            zipCode: '54321',
            countryCode: 'US' as const,
          },
        },
        documentType: 'TRUSTEE' as const,
        createdOn: '2025-08-12T10:00:00Z',
        createdBy: mockUser,
        updatedOn: '2025-08-12T10:00:00Z',
        updatedBy: mockUser,
      };

      const mockReplaceAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({ id: trusteeId, modifiedCount: 1, upsertedCount: 0 });

      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockResolvedValue(updatedTrusteeInput);

      await repository.updateTrustee(trusteeId, updatedTrusteeInput, mockUser);

      expect(mockReplaceAdapter).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          name: 'Jane Doe Updated',
          phoneticTokens: expect.arrayContaining([expect.any(String)]),
          updatedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
          updatedBy: mockUser,
        }),
      );

      // Verify phoneticTokens were regenerated
      const callArg = mockReplaceAdapter.mock.calls[0][1];
      expect(callArg.phoneticTokens).toBeDefined();
      expect(Array.isArray(callArg.phoneticTokens)).toBe(true);
      expect(callArg.phoneticTokens.length).toBeGreaterThan(0);
    });

    test('should generate different tokens when name changes', async () => {
      const trusteeId = 'trustee-123';

      // First update with one name
      const firstUpdate = {
        id: trusteeId,
        trusteeId,
        firstName: 'Smith',
        lastName: 'Smith',
        name: 'Smith',
        public: {
          address: {
            address1: '123 Main St',
            city: 'New York',
            state: 'NY',
            zipCode: '10001',
            countryCode: 'US' as const,
          },
        },
        documentType: 'TRUSTEE' as const,
        createdOn: '2025-01-01T10:00:00Z',
        createdBy: mockUser,
        updatedOn: '2025-01-01T10:00:00Z',
        updatedBy: mockUser,
      };

      const mockReplaceAdapter = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue({ id: trusteeId, modifiedCount: 1, upsertedCount: 0 });

      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockResolvedValue(firstUpdate);

      await repository.updateTrustee(trusteeId, firstUpdate, mockUser);

      const firstCallTokens = mockReplaceAdapter.mock.calls[0][1].phoneticTokens;

      // Second update with different name
      mockReplaceAdapter.mockClear();

      const secondUpdate = {
        ...firstUpdate,
        firstName: 'Johnson',
        lastName: 'Johnson',
        name: 'Johnson',
      };

      vi.spyOn(MongoCollectionAdapter.prototype, 'findOne').mockResolvedValue(secondUpdate);

      await repository.updateTrustee(trusteeId, secondUpdate, mockUser);

      const secondCallTokens = mockReplaceAdapter.mock.calls[0][1].phoneticTokens;

      // Tokens should be different for different names
      expect(firstCallTokens).not.toEqual(secondCallTokens);
    });
  });

  describe('singleton pattern', () => {
    test('should return same instance when called multiple times', () => {
      const instance1 = TrusteesMongoRepository.getInstance(context);
      const instance2 = TrusteesMongoRepository.getInstance(context);

      expect(instance1).toBe(instance2);
    });

    test('should properly manage reference counting', () => {
      const instance1 = TrusteesMongoRepository.getInstance(context);
      const instance2 = TrusteesMongoRepository.getInstance(context);

      instance1.release();
      instance2.release();

      // After all releases, a new getInstance should create a fresh instance
      const instance3 = TrusteesMongoRepository.getInstance(context);
      expect(instance3).toBeDefined();
    });
  });

  describe('findTrusteesBySoftware', () => {
    test('should return paginated trustees matching software id', async () => {
      const mockResult = {
        metadata: { total: 2 },
        data: [
          { id: 'doc-1', trusteeId: 'trustee-1', name: 'Adams, John', documentType: 'TRUSTEE' },
          { id: 'doc-2', trusteeId: 'trustee-2', name: 'Baker, Jane', documentType: 'TRUSTEE' },
        ],
      };
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockResolvedValue(
        mockResult as unknown as never,
      );

      const result = await repository.findTrusteesBySoftware('sw-1', 25, 0);

      expect(result.metadata).toEqual({ total: 2 });
      expect(result.data).toEqual([
        { id: 'doc-1', trusteeId: 'trustee-1', name: 'Adams, John' },
        { id: 'doc-2', trusteeId: 'trustee-2', name: 'Baker, Jane' },
      ]);
    });

    test('should return empty result when no trustees match', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockResolvedValue({
        metadata: { total: 0 },
        data: [],
      });

      const result = await repository.findTrusteesBySoftware('sw-no-match', 25, 0);

      expect(result.data).toEqual([]);
      expect(result.metadata).toEqual({ total: 0 });
    });

    test('should throw error when query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockRejectedValue(
        new Error('connection failed'),
      );

      const error = await getTheThrownError(() => repository.findTrusteesBySoftware('sw-1', 25, 0));
      expect(error.message).toContain('Failed to retrieve trustees for software.');
    });
  });

  describe('findTrusteesByBank', () => {
    test('should return paginated trustees matching bank id', async () => {
      const mockResult = {
        metadata: { total: 2 },
        data: [
          { id: 'doc-1', trusteeId: 'trustee-1', name: 'Adams, John', documentType: 'TRUSTEE' },
          { id: 'doc-2', trusteeId: 'trustee-2', name: 'Baker, Jane', documentType: 'TRUSTEE' },
        ],
      };
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockResolvedValue(
        mockResult as unknown as never,
      );

      const result = await repository.findTrusteesByBank('bank-1', 25, 0);

      expect(result.metadata).toEqual({ total: 2 });
      expect(result.data).toEqual([
        { id: 'doc-1', trusteeId: 'trustee-1', name: 'Adams, John' },
        { id: 'doc-2', trusteeId: 'trustee-2', name: 'Baker, Jane' },
      ]);
    });

    test('should return empty result when no trustees match', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockResolvedValue({
        metadata: { total: 0 },
        data: [],
      });

      const result = await repository.findTrusteesByBank('bank-no-match', 25, 0);

      expect(result.data).toEqual([]);
      expect(result.metadata).toEqual({ total: 0 });
    });

    test('should throw error when query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockRejectedValue(
        new Error('connection failed'),
      );

      const error = await getTheThrownError(() => repository.findTrusteesByBank('bank-1', 25, 0));
      expect(error.message).toContain('Failed to retrieve trustees for bank.');
    });
  });

  describe('findTrusteesByBankAndSoftware', () => {
    test('should return paginated trustees matching bank and software id', async () => {
      const mockResult = {
        metadata: { total: 2 },
        data: [
          { id: 'doc-1', trusteeId: 'trustee-1', name: 'Adams, John', documentType: 'TRUSTEE' },
          { id: 'doc-2', trusteeId: 'trustee-2', name: 'Baker, Jane', documentType: 'TRUSTEE' },
        ],
      };
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockResolvedValue(
        mockResult as unknown as never,
      );

      const result = await repository.findTrusteesByBankAndSoftware('sw-1', 'bank-1', 25, 0);

      expect(result.metadata).toEqual({ total: 2 });
      expect(result.data).toEqual([
        { id: 'doc-1', trusteeId: 'trustee-1', name: 'Adams, John' },
        { id: 'doc-2', trusteeId: 'trustee-2', name: 'Baker, Jane' },
      ]);
    });

    test('should return empty result when no trustees match', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockResolvedValue({
        metadata: { total: 0 },
        data: [],
      });

      const result = await repository.findTrusteesByBankAndSoftware(
        'sw-no-match',
        'bank-no-match',
        25,
        0,
      );

      expect(result.data).toEqual([]);
      expect(result.metadata).toEqual({ total: 0 });
    });

    test('should throw error when query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'paginate').mockRejectedValue(
        new Error('connection failed'),
      );

      const error = await getTheThrownError(() =>
        repository.findTrusteesByBankAndSoftware('sw-1', 'bank-1', 25, 0),
      );
      expect(error.message).toContain('Failed to retrieve trustees for bank and software.');
    });
  });

  describe('countTrusteesByBankAndSoftware', () => {
    test('should return the count of matching trustees', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'countDocuments').mockResolvedValue(7);

      const result = await repository.countTrusteesByBankAndSoftware('sw-1', 'bank-1');

      expect(result).toBe(7);
    });

    test('should return zero when no trustees match', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'countDocuments').mockResolvedValue(0);

      const result = await repository.countTrusteesByBankAndSoftware(
        'sw-no-match',
        'bank-no-match',
      );

      expect(result).toBe(0);
    });

    test('should throw error when query fails', async () => {
      vi.spyOn(MongoCollectionAdapter.prototype, 'countDocuments').mockRejectedValue(
        new Error('connection failed'),
      );

      const error = await getTheThrownError(() =>
        repository.countTrusteesByBankAndSoftware('sw-1', 'bank-1'),
      );
      expect(error.message).toContain('Failed to count trustees for bank and software.');
    });
  });
});

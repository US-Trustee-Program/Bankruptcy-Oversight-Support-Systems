import { vi } from 'vitest';
import { ApplicationConfiguration } from './application-configuration';
import { generateTestCredential } from '../testing/testing-utilities';

const DATABASE_CONFIGS = [
  {
    name: 'DXTR',
    prefix: 'MSSQL',
    databaseVar: 'MSSQL_DATABASE_DXTR',
    read: (appConfig: ApplicationConfiguration) => appConfig.dxtrDbConfig,
  },
  {
    name: 'ACMS',
    prefix: 'ACMS_MSSQL',
    databaseVar: 'ACMS_MSSQL_DATABASE',
    read: (appConfig: ApplicationConfiguration) => appConfig.acmsDbConfig,
  },
  {
    name: 'ATS',
    prefix: 'ATS_MSSQL',
    databaseVar: 'ATS_MSSQL_DATABASE',
    read: (appConfig: ApplicationConfiguration) => appConfig.atsDbConfig,
  },
];

describe('Testing that database configuration is loaded correctly based on environment variables', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    process.env = {};
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  test('should default dbMock to false', () => {
    const appConfig = new ApplicationConfiguration();
    expect(appConfig.dbMock).toBe(false);
  });

  test('should set dbMock to true if DATABASE_MOCK env var is true', () => {
    process.env.DATABASE_MOCK = 'true';
    const appConfig = new ApplicationConfiguration();
    expect(appConfig.dbMock).toBe(true);
  });

  test('should treat DATABASE_MOCK case-insensitively', () => {
    process.env.DATABASE_MOCK = 'TRUE';
    const appConfig = new ApplicationConfiguration();
    expect(appConfig.dbMock).toBe(true);
  });

  test('Should contain client id in config when MSSQL_CLIENT_ID is set', () => {
    process.env.MSSQL_CLIENT_ID = '12345';
    process.env.MSSQL_USER = '';
    process.env.MSSQL_PASS = undefined;

    const appConfig = new ApplicationConfiguration();
    expect(appConfig.dxtrDbConfig.authentication).toEqual({
      type: 'azure-active-directory-default',
      options: { clientId: '12345' },
    });
  });

  test('Should default to azure-active-directory-default if no password provided', () => {
    process.env.MSSQL_USER = 'tester';
    process.env.MSSQL_PASS = undefined;

    const appConfig = new ApplicationConfiguration();
    expect(appConfig.dxtrDbConfig.authentication).toEqual({
      type: 'azure-active-directory-default',
    });
  });

  test('Should use sql auth', () => {
    const password = generateTestCredential();
    process.env.MSSQL_USER = 'tester';
    process.env.MSSQL_PASS = password;

    const appConfig = new ApplicationConfiguration();
    expect(appConfig.dxtrDbConfig.user).toBe('tester');
    expect(appConfig.dxtrDbConfig.password).toBe(password);
    expect(appConfig.dxtrDbConfig.authentication).toBeUndefined();
  });

  describe.each(DATABASE_CONFIGS)(
    '$name database configuration',
    ({ prefix, databaseVar, read }) => {
      test('reads server, port and database from its own variables', () => {
        process.env[`${prefix}_HOST`] = 'db.example.test';
        process.env[`${prefix}_PORT`] = '1500';
        process.env[databaseVar] = 'case-db';

        const config = read(new ApplicationConfiguration());
        expect(config.server).toBe('db.example.test');
        expect(config.port).toBe(1500);
        expect(config.database).toBe('case-db');
      });

      test('defaults the port to 1433', () => {
        expect(read(new ApplicationConfiguration()).port).toBe(1433);
      });

      test('uses the configured auth type and client id when no SQL user is set', () => {
        process.env[`${prefix}_AUTH_TYPE`] = 'azure-active-directory-password';
        process.env[`${prefix}_CLIENT_ID`] = 'client-123';

        const config = read(new ApplicationConfiguration());
        expect(config.authentication).toEqual({
          type: 'azure-active-directory-password',
          options: { clientId: 'client-123' },
        });
      });

      test('uses SQL auth when user and password are set', () => {
        const password = generateTestCredential();
        process.env[`${prefix}_USER`] = 'sql-user';
        process.env[`${prefix}_PASS`] = password;

        const config = read(new ApplicationConfiguration());
        expect(config.user).toBe('sql-user');
        expect(config.password).toBe(password);
        expect(config.authentication).toBeUndefined();
      });
    },
  );

  test('reads the server hostname and defaults the port to 8080', () => {
    process.env.SERVER_HOSTNAME = 'api.example.test';

    const appConfig = new ApplicationConfiguration();
    expect(appConfig.server.hostname).toBe('api.example.test');
    expect(appConfig.server.port).toBe(8080);
  });

  test('defaults the server hostname to localhost', () => {
    expect(new ApplicationConfiguration().server.hostname).toBe('localhost');
  });

  test('exposes the site name from WEBSITE_SITE_NAME', () => {
    process.env.WEBSITE_SITE_NAME = 'func-ustp-cams-dev-dataflows';

    expect(new ApplicationConfiguration().siteName).toBe('func-ustp-cams-dev-dataflows');
  });

  test('exposes the feature flag key from FEATURE_FLAG_SDK_KEY', () => {
    process.env.FEATURE_FLAG_SDK_KEY = 'sdk-key-test';

    expect(new ApplicationConfiguration().featureFlagKey).toBe('sdk-key-test');
  });

  test('exposes the document database settings from the environment', () => {
    process.env.COSMOS_DATABASE_NAME = 'cams-db';
    process.env.MONGO_CONNECTION_STRING = 'mongodb://test-string';

    expect(new ApplicationConfiguration().documentDbConfig).toEqual({
      databaseName: 'cams-db',
      connectionString: 'mongodb://test-string',
    });
  });

  test('defaults the phonetic similarity threshold to 0.83', () => {
    expect(new ApplicationConfiguration().phoneticSimilarityThreshold).toBe(0.83);
  });

  test('reads the phonetic similarity threshold from the environment', () => {
    process.env.PHONETIC_SIMILARITY_THRESHOLD = '0.9';

    expect(new ApplicationConfiguration().phoneticSimilarityThreshold).toBe(0.9);
  });

  test('get returns a configured property by name', () => {
    process.env.WEBSITE_SITE_NAME = 'func-ustp-cams-dev-dataflows';

    expect(new ApplicationConfiguration().get('siteName')).toBe('func-ustp-cams-dev-dataflows');
  });

  test('get returns undefined for a property the configuration does not have', () => {
    expect(new ApplicationConfiguration().get('notAProperty')).toBeUndefined();
  });

  test('should expose the deployed environment name from CAMS_LAUNCH_DARKLY_ENV', () => {
    process.env.CAMS_LAUNCH_DARKLY_ENV = 'staging';

    const appConfig = new ApplicationConfiguration();
    expect(appConfig.deployedEnvironmentName).toBe('staging');
  });

  test('should leave the environment name undefined when CAMS_LAUNCH_DARKLY_ENV is blank', () => {
    process.env.CAMS_LAUNCH_DARKLY_ENV = '  ';

    const appConfig = new ApplicationConfiguration();
    expect(appConfig.deployedEnvironmentName).toBeUndefined();
  });
});

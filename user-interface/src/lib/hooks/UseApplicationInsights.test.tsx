import { beforeEach, afterEach, describe, test, expect, vi } from 'vitest';

describe('UseApplicationInsights', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test.each([
    ['undefined', undefined],
    ['empty string', ''],
  ])('should not load app insights when connection string is %s', async (_, connectionString) => {
    const mockLoadAppInsights = vi.fn();
    const mockAddTelemetryInitializer = vi.fn();
    const mockTrackEvent = vi.fn();

    vi.doMock('@microsoft/applicationinsights-web', () => ({
      ApplicationInsights: vi.fn(function () {
        return {
          loadAppInsights: mockLoadAppInsights,
          addTelemetryInitializer: mockAddTelemetryInitializer,
          trackEvent: mockTrackEvent,
        };
      }),
    }));
    vi.doMock('@microsoft/applicationinsights-react-js', () => ({
      ReactPlugin: vi.fn(function () {}),
    }));
    vi.doMock('@/configuration/appConfiguration', () => ({
      default: () => ({ applicationInsightsConnectionString: connectionString }),
    }));

    await import('./UseApplicationInsights');

    expect(mockLoadAppInsights).not.toHaveBeenCalled();
    expect(mockAddTelemetryInitializer).not.toHaveBeenCalled();
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  test('should load app insights when connection string is provided', async () => {
    const mockLoadAppInsights = vi.fn();
    const mockAddTelemetryInitializer = vi.fn();
    const mockTrackEvent = vi.fn();

    vi.doMock('@microsoft/applicationinsights-web', () => ({
      ApplicationInsights: vi.fn(function () {
        return {
          loadAppInsights: mockLoadAppInsights,
          addTelemetryInitializer: mockAddTelemetryInitializer,
          trackEvent: mockTrackEvent,
        };
      }),
    }));
    vi.doMock('@microsoft/applicationinsights-react-js', () => ({
      ReactPlugin: vi.fn(function () {}),
    }));
    vi.doMock('@/configuration/appConfiguration', () => ({
      default: () => ({
        applicationInsightsConnectionString: 'InstrumentationKey=test-key',
      }),
    }));

    await import('./UseApplicationInsights');

    expect(mockLoadAppInsights).toHaveBeenCalled();
    expect(mockAddTelemetryInitializer).toHaveBeenCalled();
  });

  test('should track viewport size when connection string is provided', async () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);

    const mockTrackEvent = vi.fn();

    vi.doMock('@microsoft/applicationinsights-web', () => ({
      ApplicationInsights: vi.fn(function () {
        return {
          loadAppInsights: vi.fn(),
          addTelemetryInitializer: vi.fn(),
          trackEvent: mockTrackEvent,
        };
      }),
    }));
    vi.doMock('@microsoft/applicationinsights-react-js', () => ({
      ReactPlugin: vi.fn(function () {}),
    }));
    vi.doMock('@/configuration/appConfiguration', () => ({
      default: () => ({
        applicationInsightsConnectionString: 'InstrumentationKey=test-key',
      }),
    }));

    await import('./UseApplicationInsights');

    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      { name: 'Viewport Size' },
      { width: 1280, height: 720 },
    );
  });

  async function setupTelemetryCapture() {
    type TelemetryInitializer = (env: Record<string, unknown>) => void;
    let capturedInitializer: TelemetryInitializer | undefined;

    vi.doMock('@microsoft/applicationinsights-web', () => ({
      ApplicationInsights: vi.fn(function () {
        return {
          loadAppInsights: vi.fn(),
          addTelemetryInitializer: vi.fn(function (fn: TelemetryInitializer) {
            capturedInitializer = fn;
          }),
          trackEvent: vi.fn(),
        };
      }),
    }));
    vi.doMock('@microsoft/applicationinsights-react-js', () => ({
      ReactPlugin: vi.fn(function () {}),
    }));
    vi.doMock('@/configuration/appConfiguration', () => ({
      default: () => ({ applicationInsightsConnectionString: 'InstrumentationKey=test-key' }),
    }));

    await import('./UseApplicationInsights');
    return capturedInitializer!;
  }

  test('should initialize tags to empty array and set cloud role when env.tags is undefined', async () => {
    const capturedInitializer = await setupTelemetryCapture();

    expect(capturedInitializer).toBeDefined();
    const env: Record<string, unknown> = {};
    capturedInitializer(env);

    expect(Array.isArray(env.tags)).toBe(true);
    expect((env.tags as Record<string, string>)['ai.cloud.role']).toBe('ustp.cams.web');
  });

  test('should preserve existing tags object when env.tags is already set', async () => {
    const capturedInitializer = await setupTelemetryCapture();

    expect(capturedInitializer).toBeDefined();
    const existingTags: Record<string, string> = { 'existing-tag': 'value' };
    const env: Record<string, unknown> = { tags: existingTags };
    capturedInitializer(env);

    expect(env.tags).toBe(existingTags);
    expect((env.tags as Record<string, string>)['ai.cloud.role']).toBe('ustp.cams.web');
  });

  test('should return reactPlugin and appInsights from getAppInsights', async () => {
    const mockAppInsightsInstance = {
      loadAppInsights: vi.fn(),
      addTelemetryInitializer: vi.fn(),
      trackEvent: vi.fn(),
    };
    const mockReactPluginInstance = {};

    vi.doMock('@microsoft/applicationinsights-web', () => ({
      ApplicationInsights: vi.fn(function () {
        return mockAppInsightsInstance;
      }),
    }));
    vi.doMock('@microsoft/applicationinsights-react-js', () => ({
      ReactPlugin: vi.fn(function () {
        return mockReactPluginInstance;
      }),
    }));
    vi.doMock('@/configuration/appConfiguration', () => ({
      default: () => ({ applicationInsightsConnectionString: undefined }),
    }));

    const { getAppInsights } = await import('./UseApplicationInsights');
    const result = getAppInsights();

    expect(result.appInsights).toBe(mockAppInsightsInstance);
    expect(result.reactPlugin).toBe(mockReactPluginInstance);
  });

  async function setupUserContext(connectionString: string | undefined) {
    const appInsightsInstance = {
      loadAppInsights: vi.fn(),
      addTelemetryInitializer: vi.fn(),
      trackEvent: vi.fn(),
      setAuthenticatedUserContext: vi.fn(),
      clearAuthenticatedUserContext: vi.fn(),
    };

    vi.doMock('@microsoft/applicationinsights-web', () => ({
      ApplicationInsights: vi.fn(function () {
        return appInsightsInstance;
      }),
    }));
    vi.doMock('@microsoft/applicationinsights-react-js', () => ({
      ReactPlugin: vi.fn(function () {}),
    }));
    vi.doMock('@/configuration/appConfiguration', () => ({
      default: () => ({ applicationInsightsConnectionString: connectionString }),
    }));

    const module = await import('./UseApplicationInsights');
    return { ...module, appInsightsInstance };
  }

  test('should set the authenticated user context without a cookie', async () => {
    const { setTelemetryUser, appInsightsInstance } = await setupUserContext(
      'InstrumentationKey=test-key',
    );

    setTelemetryUser('00u1abcd2EFGH3ijk4l5');

    expect(appInsightsInstance.setAuthenticatedUserContext).toHaveBeenCalledWith(
      '00u1abcd2EFGH3ijk4l5',
      undefined,
      false,
    );
  });

  test('should accept an id with ordinary punctuation', async () => {
    const { setTelemetryUser, appInsightsInstance } = await setupUserContext(
      'InstrumentationKey=test-key',
    );

    setTelemetryUser('00u1-ab_c.d');

    expect(appInsightsInstance.setAuthenticatedUserContext).toHaveBeenCalledWith(
      '00u1-ab_c.d',
      undefined,
      false,
    );
  });

  test('should not let a telemetry error escape when setting the user', async () => {
    const { setTelemetryUser, appInsightsInstance } = await setupUserContext(
      'InstrumentationKey=test-key',
    );
    appInsightsInstance.setAuthenticatedUserContext.mockImplementation(() => {
      throw new Error('SDK error');
    });

    expect(() => setTelemetryUser('00u1abcd2EFGH3ijk4l5')).not.toThrow();
  });

  test('should not let a telemetry error escape when clearing the user', async () => {
    const { clearTelemetryUser, appInsightsInstance } = await setupUserContext(
      'InstrumentationKey=test-key',
    );
    appInsightsInstance.clearAuthenticatedUserContext.mockImplementation(() => {
      throw new Error('SDK error');
    });

    expect(() => clearTelemetryUser()).not.toThrow();
  });

  test.each([
    ['is empty', ''],
    ['contains a comma', 'a,b'],
    ['contains a semicolon', 'a;b'],
    ['contains an equals sign', 'a=b'],
    ['contains a pipe', 'a|b'],
    ['contains a space', 'a b'],
    ['looks like an email', 'bert@fake.com'],
    ['is the mock login id', '==MOCKUSER=user@fake.com=='],
  ])('should not set the authenticated user context when the id %s', async (_, id) => {
    const { setTelemetryUser, appInsightsInstance } = await setupUserContext(
      'InstrumentationKey=test-key',
    );

    setTelemetryUser(id);

    expect(appInsightsInstance.setAuthenticatedUserContext).not.toHaveBeenCalled();
  });

  test.each([
    ['undefined', undefined],
    ['empty string', ''],
  ])(
    'should not set the authenticated user context when connection string is %s',
    async (_, connectionString) => {
      const { setTelemetryUser, appInsightsInstance } = await setupUserContext(connectionString);

      setTelemetryUser('00u1abcd2EFGH3ijk4l5');

      expect(appInsightsInstance.setAuthenticatedUserContext).not.toHaveBeenCalled();
    },
  );

  test.each([
    ['undefined', undefined],
    ['empty string', ''],
  ])(
    'should not clear the authenticated user context when connection string is %s',
    async (_, connectionString) => {
      const { clearTelemetryUser, appInsightsInstance } = await setupUserContext(connectionString);

      clearTelemetryUser();

      expect(appInsightsInstance.clearAuthenticatedUserContext).not.toHaveBeenCalled();
    },
  );

  test('should clear the authenticated user context', async () => {
    const { clearTelemetryUser, appInsightsInstance } = await setupUserContext(
      'InstrumentationKey=test-key',
    );

    clearTelemetryUser();

    expect(appInsightsInstance.clearAuthenticatedUserContext).toHaveBeenCalled();
  });
});

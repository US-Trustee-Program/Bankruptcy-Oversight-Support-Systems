import { app, output, StorageQueueOutput } from '@azure/functions';
import { readdirSync, statSync } from 'fs';
import path from 'path';
import { IGNORED_FAILURE_QUEUES, UNCONSUMED_FAILURE_QUEUES } from './failure-queues';

// Open for team discussion: the failure suffixes are a test-side model of the naming convention, not read from the dataflows.
const FAILURE_SUFFIX = /-(dlq|hard-stop|poison)$/;
// Open for team discussion: this suite loads every dataflow module by walking the directory tree, so an unrelated import failure breaks it.
const DATAFLOWS_DIR = path.resolve(__dirname, '../../../../function-apps/dataflows');

function dataflowModulePaths(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return dataflowModulePaths(full);
    }
    return entry.endsWith('.ts') && !entry.endsWith('.test.ts') ? [full] : [];
  });
}

async function collectQueueNames() {
  const outputs: string[] = [];
  const triggers: string[] = [];

  // Open for team discussion: the test-side casts here hide whether the Azure Functions typings expose queueName on these options.
  vi.spyOn(output, 'storageQueue').mockImplementation((options) => {
    outputs.push(options.queueName);
    return { queueName: options.queueName } as unknown as StorageQueueOutput;
  });
  vi.spyOn(app, 'storageQueue').mockImplementation((_name, options) => {
    triggers.push(options.queueName as string);
  });

  vi.stubEnv('AzureWebJobsDataflowsStorage', '');
  const modulePaths = dataflowModulePaths(DATAFLOWS_DIR).filter(
    (modulePath) => path.basename(modulePath) !== 'dataflows.ts',
  );
  for (const modulePath of modulePaths) {
    const module = (await import(modulePath)) as { default?: { setup?: () => void } };
    module.default?.setup?.();
  }
  vi.unstubAllEnvs();

  return { outputs, triggers };
}

describe('dataflow failure queue lists', () => {
  let universe: Set<string>;
  let triggers: Set<string>;
  let candidates: Set<string>;

  beforeAll(async () => {
    const { outputs, triggers: triggerNames } = await collectQueueNames();
    triggers = new Set(triggerNames);
    universe = new Set([...outputs, ...triggerNames]);
    candidates = new Set([...universe].filter((queue) => FAILURE_SUFFIX.test(queue)));
    for (const trigger of triggers) {
      if (!trigger.endsWith('-poison')) {
        candidates.add(`${trigger}-poison`);
      }
    }
  });

  // Open for team discussion: nothing asserts that discovery found any queues, so these checks can pass on empty input.
  test('every failure queue is on exactly one list', () => {
    const listed = [...UNCONSUMED_FAILURE_QUEUES, ...IGNORED_FAILURE_QUEUES].map(
      (entry) => entry.queue,
    );
    const missing = [...candidates].filter((queue) => !listed.includes(queue));
    const duplicated = listed.filter((queue, index) => listed.indexOf(queue) !== index);

    expect(missing).toEqual([]);
    expect(duplicated).toEqual([]);
  });

  // Open for team discussion: poison names are checked against derived candidates, so a typo that matches no discovered trigger can pass.
  test('every listed queue is a known queue', () => {
    const unknown = [...UNCONSUMED_FAILURE_QUEUES, ...IGNORED_FAILURE_QUEUES]
      .map((entry) => entry.queue)
      .filter((queue) => !universe.has(queue) && !candidates.has(queue));

    expect(unknown).toEqual([]);
  });

  test('no unconsumed failure queue is a queue trigger', () => {
    const consumed = UNCONSUMED_FAILURE_QUEUES.map((entry) => entry.queue).filter((queue) =>
      triggers.has(queue),
    );

    expect(consumed).toEqual([]);
  });

  test('every ignored queue outside MIGRATE-TRUSTEES is still a queue trigger', () => {
    const unconsumed = IGNORED_FAILURE_QUEUES.filter(
      (entry) => entry.dataflow !== 'MIGRATE-TRUSTEES' && !triggers.has(entry.queue),
    ).map((entry) => entry.queue);

    expect(unconsumed).toEqual([]);
  });

  // Open for team discussion: this asserts absence from the unconsumed list, not presence on the ignored list with its reason.
  test('MIGRATE-TRUSTEES queues are not on the unconsumed list', () => {
    const migrateTrustees = UNCONSUMED_FAILURE_QUEUES.filter(
      (entry) => entry.dataflow === 'MIGRATE-TRUSTEES',
    );

    expect(migrateTrustees).toEqual([]);
  });
});

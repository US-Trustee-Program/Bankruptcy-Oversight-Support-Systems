import { app, output, StorageQueueOutput } from '@azure/functions';
import { readdirSync, statSync } from 'fs';
import path from 'path';
import { IGNORED_FAILURE_QUEUES, UNCONSUMED_FAILURE_QUEUES } from './failure-queues';

const FAILURE_SUFFIX = /-(dlq|hard-stop|poison)$/;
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

  vi.spyOn(output, 'storageQueue').mockImplementation((options) => {
    outputs.push(options.queueName);
    return { queueName: options.queueName } as unknown as StorageQueueOutput;
  });
  vi.spyOn(app, 'storageQueue').mockImplementation((_name, options) => {
    triggers.push(options.queueName as string);
  });

  for (const modulePath of dataflowModulePaths(DATAFLOWS_DIR)) {
    const module = (await import(modulePath)) as { default?: { setup?: () => void } };
    module.default?.setup?.();
  }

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

  test('every failure queue is on exactly one list', () => {
    const listed = [...UNCONSUMED_FAILURE_QUEUES, ...IGNORED_FAILURE_QUEUES].map(
      (entry) => entry.queue,
    );
    const missing = [...candidates].filter((queue) => !listed.includes(queue));
    const duplicated = listed.filter((queue, index) => listed.indexOf(queue) !== index);

    expect(missing).toEqual([]);
    expect(duplicated).toEqual([]);
  });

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

  test('MIGRATE-TRUSTEES queues are not on the unconsumed list', () => {
    const migrateTrustees = UNCONSUMED_FAILURE_QUEUES.filter(
      (entry) => entry.dataflow === 'MIGRATE-TRUSTEES',
    );

    expect(migrateTrustees).toEqual([]);
  });
});

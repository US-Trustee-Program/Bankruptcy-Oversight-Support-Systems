/**
 * Integration harness for the one-time load of fax numbers from TOD (CAMS-998).
 *
 * Seeds TOD rows into SQL Edge and CAMS trustees into MongoDB, puts a start message on the real
 * queue, lets the real dataflows function app run the load, then checks the stored trustees, their
 * history, the review list and the counts in the completion log entry.
 *
 * Local only, and it replaces every trustee and TOD row in the local containers. It uses the
 * containers of the trustee-data-report harness; see README.md.
 *
 * Usage (from test/integration/): npm run load-tod-fax-numbers
 */

import { execFileSync } from 'child_process';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { isDeepStrictEqual } from 'util';
import { BlobServiceClient } from '@azure/storage-blob';
import { QueueServiceClient } from '@azure/storage-queue';
import { Collection, Document, MongoClient } from 'mongodb';
import * as sql from 'mssql';
import { CountLabel, OFFICE, Scenario, SCENARIOS } from './load-tod-fax-numbers-fixtures';

const SHARED_DIR = path.resolve(__dirname, '../../trustee-data-report');
dotenv.config({ path: path.join(SHARED_DIR, 'scripts/.env') });

// Well-known Azurite development account key: public, not a secret.
const AZURITE_CONNECTION_STRING =
  'DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;BlobEndpoint=http://localhost:10000/devstoreaccount1;QueueEndpoint=http://localhost:10001/devstoreaccount1;TableEndpoint=http://localhost:10002/devstoreaccount1'; // pragma: allowlist secret
const MONGO_URL = 'mongodb://localhost:27017/cams-integration?retrywrites=false';
const DATAFLOWS_CONTAINER = 'cams-dataflows-trustee-data-report';
const TOD_DATABASE = 'ATS_INT';
const START_QUEUE = 'load-tod-fax-numbers-start';
const REVIEW_CONTAINER = 'migration-files';
const REVIEW_BLOB = 'load-tod-fax-numbers-review.csv';
const RUN_TIMEOUT_MS = 60_000;

const LOAD_USER = { id: 'TOD-FAX-LOAD', name: 'TOD fax load' };
const CLERK = { id: 'integration-harness', name: 'Integration Harness' };
const SEEDED_ON = '2026-01-01T00:00:00.000Z';
const EMAIL = 'pat@example.com';

let failures = 0;
function check(title: string, actual: unknown, expected: unknown) {
  const ok = isDeepStrictEqual(actual, expected);
  if (!ok) failures++;
  console.log(`  ${ok ? '✓ PASS' : '✗ FAIL'}: ${title}`);
  if (!ok) {
    console.log(`      expected ${JSON.stringify(expected)}`);
    console.log(`      actual   ${JSON.stringify(actual)}`);
  }
}

// ---------------------------------------------------------------------------
// TOD
// ---------------------------------------------------------------------------

async function connectSql(database: string): Promise<sql.ConnectionPool> {
  return new sql.ConnectionPool({
    server: 'localhost',
    port: 1433,
    database,
    user: 'sa',
    password: process.env.MSSQL_PASS,
    options: { encrypt: false, trustServerCertificate: true },
  }).connect();
}

async function seedTod(): Promise<sql.ConnectionPool> {
  const master = await connectSql('master');
  await master
    .request()
    .query(`IF DB_ID('${TOD_DATABASE}') IS NULL CREATE DATABASE [${TOD_DATABASE}]`);
  await master.close();

  const pool = await connectSql(TOD_DATABASE);
  const schema = fs.readFileSync(path.join(SHARED_DIR, 'seed/00-seed-ats-schema.sql'), 'utf-8');
  for (const batch of schema.split(/^\s*GO\s*$/im).filter((part) => part.trim())) {
    await pool.request().query(batch);
  }
  for (const { id, tod } of SCENARIOS) {
    for (const row of tod) {
      await pool
        .request()
        .input('id', row.id)
        .input('last', id)
        .input('phone', row.phone ?? OFFICE.number)
        .input('fax', sql.VarChar(30), row.fax)
        .input('email', row.email ?? EMAIL).query(`
          INSERT INTO TRUSTEES (ID, FIRST_NAME, LAST_NAME, STREET, CITY, STATE, ZIP, TELEPHONE, FAX, EMAIL_ADDRESS)
          VALUES (@id, 'Pat', @last, '100 Main St', 'Springfield', 'IL', '62701', @phone, @fax, @email)`);
    }
  }
  return pool;
}

const readTod = async (pool: sql.ConnectionPool) =>
  (await pool.request().query('SELECT * FROM TRUSTEES ORDER BY ID')).recordset;

// ---------------------------------------------------------------------------
// CAMS
// ---------------------------------------------------------------------------

const trusteeId = (scenarioId: string) => `load-tod-fax-${scenarioId}`;

const publicContact = (fax?: string) => ({
  address: {
    address1: '100 Main St',
    city: 'Springfield',
    state: 'IL',
    zipCode: '62701',
    countryCode: 'US',
  },
  phones: fax ? [OFFICE, { number: fax, type: 'fax' }] : [OFFICE],
  email: EMAIL,
});

function camsTrustee({ id, tod, missingTodIds = [], camsFax }: Scenario) {
  const truIds = [...missingTodIds, ...tod.map((row) => row.id)].map(String);
  return {
    id: trusteeId(id),
    trusteeId: trusteeId(id),
    documentType: 'TRUSTEE',
    name: `Pat ${id}`,
    firstName: 'Pat',
    lastName: id,
    status: 'active',
    public: publicContact(camsFax),
    ...(truIds.length > 0 ? { legacy: { truIds } } : {}),
    updatedOn: SEEDED_ON,
    updatedBy: CLERK,
  };
}

async function seedCams(trustees: Collection) {
  await trustees.deleteMany({});
  await trustees.insertMany(SCENARIOS.map(camsTrustee));
  await trustees.insertMany(
    SCENARIOS.filter(({ camsFax }) => camsFax).map(({ id, camsFax }) => ({
      id: `${trusteeId(id)}-history`,
      trusteeId: trusteeId(id),
      documentType: 'AUDIT_PUBLIC_CONTACT',
      before: publicContact(),
      after: publicContact(camsFax),
      updatedOn: SEEDED_ON,
      updatedBy: CLERK,
    })),
  );
}

/** Every trustee and history document, without Mongo's own ID. */
const readCams = (trustees: Collection): Promise<Document[]> =>
  trustees
    .find({}, { projection: { _id: 0 } })
    .sort({ id: 1 })
    .toArray();

const isTrustee = (doc: Document) => doc.documentType === 'TRUSTEE';

// ---------------------------------------------------------------------------
// Running the load
// ---------------------------------------------------------------------------

/** The load's completion and stop entries in the function app's log, oldest first. */
function loadLogEntries(): string[] {
  const log = execFileSync('podman', ['logs', DATAFLOWS_CONTAINER], {
    encoding: 'utf-8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return log.split('\n').filter((line) => /TOD fax load (complete|stopped)\./.test(line));
}

/** Starts a run through the queue and returns the log entry it ends with. */
async function runLoad(): Promise<string> {
  const before = loadLogEntries().length;
  const queue =
    QueueServiceClient.fromConnectionString(AZURITE_CONNECTION_STRING).getQueueClient(START_QUEUE);
  await queue.createIfNotExists();
  await queue.sendMessage(Buffer.from('{}').toString('base64'));

  const deadline = Date.now() + RUN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const entries = loadLogEntries();
    if (entries.length > before) return entries[before];
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`The load logged no result within ${RUN_TIMEOUT_MS / 1000} seconds.`);
}

function countsIn(entry: string) {
  const counts = /complete\. (.*?)\./.exec(entry)?.[1] ?? entry;
  return Object.fromEntries(
    counts.split(', ').map((part) => {
      const [label, count] = part.split(': ');
      return [label, Number(count)];
    }),
  );
}

function expectedCounts(firstRun: boolean): Record<CountLabel, number> {
  const counts: Record<CountLabel, number> = {
    Loaded: 0,
    'History added': 0,
    'Loaded earlier': 0,
    'Already had a fax': 0,
    'To review': 0,
    'Unusable in TOD': 0,
    'No fax in TOD': 0,
    'TOD record missing': 0,
    'Not from TOD': 0,
    'Saved during the load': 0,
    Failed: 0,
  };
  SCENARIOS.forEach(({ countedAs }) => {
    counts[countedAs === 'Loaded' && !firstRun ? 'Loaded earlier' : countedAs]++;
  });
  return counts;
}

async function readReviewList(): Promise<string> {
  const blob = BlobServiceClient.fromConnectionString(AZURITE_CONNECTION_STRING)
    .getContainerClient(REVIEW_CONTAINER)
    .getBlobClient(REVIEW_BLOB);
  return (await blob.downloadToBuffer()).toString('utf-8');
}

const csvCell = (value: string) => (value.includes(',') ? `"${value}"` : value);

const EXPECTED_REVIEW_LIST = [
  'trusteeId,trusteeName,reason,todFaxNumbers',
  ...SCENARIOS.flatMap(({ id, review }) =>
    review
      ? [[trusteeId(id), `Pat ${id}`, review.reason, review.todFaxNumbers].map(csvCell).join(',')]
      : [],
  ),
].join('\n');

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

async function checkStopsBeforePhoneMigration(trustees: Collection) {
  console.log('\nA trustee still has a phone stored without a type');
  const { phones: _phones, ...contact } = publicContact();
  await trustees.insertOne({
    ...camsTrustee({ id: 'OLD', title: '', tod: [], countedAs: 'Not from TOD' }),
    public: { ...contact, phone: { number: OFFICE.number } },
  });
  const before = await readCams(trustees);

  const entry = await runLoad();

  check(
    'the log says why the load stopped',
    entry.includes(
      'TOD fax load stopped. 1 trustee(s) still have a public phone with no type. Run the CAMS-997 public contact phone migration first. Loaded before it stopped: 0.',
    ),
    true,
  );
  check('nothing in CAMS changed', await readCams(trustees), before);
  await trustees.deleteOne({ trusteeId: trusteeId('OLD'), documentType: 'TRUSTEE' });
}

async function checkFirstRun(trustees: Collection) {
  console.log('\nFirst run');
  const before = await readCams(trustees);

  const entry = await runLoad();

  const after = await readCams(trustees);
  const find = (docs: Document[], id: string) =>
    docs.find((doc) => isTrustee(doc) && doc.trusteeId === trusteeId(id))!;
  for (const { id, title, expectedFax } of SCENARIOS) {
    check(
      `${id} ${title}: Fax is ${expectedFax ?? 'empty'}, nothing else changed`,
      find(after, id),
      { ...find(before, id), public: publicContact(expectedFax) },
    );
  }

  const addedHistory = after
    .filter((doc) => !isTrustee(doc) && doc.updatedBy.id !== CLERK.id)
    .map(({ trusteeId, documentType, before, after, updatedBy }) => ({
      trusteeId,
      documentType,
      before,
      after,
      updatedBy,
    }))
    .sort((a, b) => a.trusteeId.localeCompare(b.trusteeId));
  check(
    'history by "TOD fax load" is added for each loaded number and nothing else',
    addedHistory,
    SCENARIOS.filter(({ countedAs }) => countedAs === 'Loaded').map(({ id, expectedFax }) => ({
      trusteeId: trusteeId(id),
      documentType: 'AUDIT_PUBLIC_CONTACT',
      before: publicContact(),
      after: publicContact(expectedFax),
      updatedBy: LOAD_USER,
    })),
  );
  check('the log has the right counts', countsIn(entry), expectedCounts(true));
  check('the review list is right', await readReviewList(), EXPECTED_REVIEW_LIST);
}

async function checkSecondRun(trustees: Collection) {
  console.log('\nSecond run');
  const before = await readCams(trustees);

  const entry = await runLoad();

  check('nothing in CAMS changed', await readCams(trustees), before);
  check('loaded numbers are counted as loaded earlier', countsIn(entry), expectedCounts(false));
}

async function checkRecovery(trustees: Collection) {
  console.log('\nA run after a history entry was lost and a loaded number was removed');
  const removed = trusteeId('F02');
  await trustees.deleteOne({ trusteeId: trusteeId('F01'), 'updatedBy.id': LOAD_USER.id });
  await trustees.updateOne(
    { trusteeId: removed, documentType: 'TRUSTEE' },
    { $set: { public: publicContact() } },
  );

  const entry = await runLoad();

  const docs = await readCams(trustees);
  check(
    'the missing history entry is added',
    docs
      .filter((doc) => doc.trusteeId === trusteeId('F01') && !isTrustee(doc))
      .map(({ before, after, updatedBy }) => ({ before, after, updatedBy })),
    [{ before: publicContact(), after: publicContact('312-555-0101'), updatedBy: LOAD_USER }],
  );
  check(
    'the removed number is not loaded again',
    docs.find((doc) => doc.trusteeId === removed && isTrustee(doc))?.public,
    publicContact(),
  );
  check(
    'the removed number is on the review list',
    (await readReviewList()).includes(
      `${removed},Pat F02,The fax number loaded from TOD was later removed in CAMS.,TOD ID 2: (312) 555-0102`,
    ),
    true,
  );
  const expected = expectedCounts(false);
  expected['Loaded earlier'] -= 2;
  expected['History added'] = 1;
  expected['To review'] += 1;
  check('the log has the right counts', countsIn(entry), expected);
}

async function main() {
  if (!process.env.MSSQL_PASS) {
    throw new Error('MSSQL_PASS is not set. Follow the setup steps in README.md.');
  }
  const mongo = await new MongoClient(MONGO_URL).connect();
  const trustees = mongo.db('cams-integration').collection('trustees');
  const tod = await seedTod();
  try {
    await seedCams(trustees);
    await BlobServiceClient.fromConnectionString(AZURITE_CONNECTION_STRING)
      .getContainerClient(REVIEW_CONTAINER)
      .createIfNotExists();
    const todBefore = await readTod(tod);

    await checkStopsBeforePhoneMigration(trustees);
    await checkFirstRun(trustees);
    await checkSecondRun(trustees);
    await checkRecovery(trustees);

    console.log('\nAfter every run');
    check('nothing in TOD changed', await readTod(tod), todBefore);
    console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
    if (failures > 0) process.exitCode = 1;
  } finally {
    // The trustee-data-report harness refuses to run while CAMS holds other trustees.
    await trustees.deleteMany({});
    await tod.close();
    await mongo.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

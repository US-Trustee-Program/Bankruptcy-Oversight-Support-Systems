# Trustee Data Report

## Overview

CAMS-977. CAMS trustee profiles were migrated from TOD (ATS), and CAMS edits are supposed to reach
TOD. The trustee data report shows where the two have drifted apart. A SuperUser starts it from
**Admin → Trustee Data Report**, and the dataflows app (the only app that can reach TOD) runs it.

A run reports three kinds of difference:

| Kind      | Meaning                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------- |
| Field     | A linked CAMS trustee's name, company, public or internal address, phone, fax or email differs from TOD |
| TOD only  | A TOD trustee with at least one active appointment that no CAMS trustee links to                        |
| CAMS only | A CAMS trustee with no TOD IDs, or whose TOD IDs no longer exist in TOD                                 |

An appointment is active when its status is active on every chapter (for example `PA` or `1`), or
active on its case-by-case chapter only (`2` on `12CBC`). A TOD trustee with no active appointment
but an empty status on one is also listed as TOD only, flagged for review (`todStatusMissing` on the
row), and counted again under "In TOD only, status missing (needs review)".

Each CAMS trustee is compared with the profile the original load would build from its linked TOD
record. A trustee linked to several TOD records is compared with the one that matches CAMS most
closely: the record with the fewest differing fields other than the internal address and fax, then
one whose internal address matches. If records are still tied, a matching fax decides (see below),
then the most complete address, then the lowest TOD ID. If the chosen record has no internal
address, a match with any linked record's internal address counts. A trustee whose linked TOD
records hold different values is also listed separately, as linked TOD records that disagree.

Differences the load's own cleanup created are not reported, and neither are formatting-only
differences: case, spacing, phone and fax punctuation, email case, and in addresses where a street
is split between line 1 and line 2 (a comma counts the same as a line break, so
`100 Main St, Suite 200` matches `100 Main St` / `Suite 200`). Periods and abbreviations still
count.

**Fax numbers** are compared only when the feature flag `trustee-public-office-fax` is on when the
run starts processing. A run keeps that choice to the end, so after turning the flag on, start a new
run to see fax differences. A TOD fax number is used only if it has 10 digits, after dropping a
leading 1 from 11, and is not all zeros. Anything else counts as no number: it is never reported
against an empty CAMS fax, and a CAMS fax is then reported as a number only CAMS has. A matching fax
decides between tied TOD records only when CAMS has a fax number.

**What a run writes:** only the `trustee-data-report` Cosmos collection and its run lock (the
`TRUSTEE_DATA_REPORT_RUN` runtime-state document). It reads TOD and the `trustees` collection and
never writes to TOD, trustees or appointments.

**One run at a time.** A second start while a run is active is refused ("A report is already
running"). A lock older than 2 hours belongs to a run that crashed or stalled: the next start takes
it over and marks that run failed.

**Results:** the latest completed run replaces the previous one. A failed run is shown with its
reason next to the last completed results, and leaves those results in place.

## Before the first run in an environment

1. **Deploy** the CAMS-977 changes, including
   `ops/cloud-deployment/lib/cosmos/mongo/cosmos-collections.bicep`:
   - the new `trustee-data-report` collection;
   - a new single-field `legacy.truIds` index on `trustees`. Cosmos builds a new index on an
     existing collection in the background. Queries keep working meanwhile, but a run started before
     it finishes is slower.
2. **Check that TOD has the `FAX` column.** Every run reads `TRUSTEES.FAX`, whether the fax flag is
   on or off, so without the column every run fails with "Could not read from TOD". This query
   returns the column definition and no trustee data:

   ```sql
   SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH
   FROM INFORMATION_SCHEMA.COLUMNS
   WHERE TABLE_NAME = 'TRUSTEES' AND COLUMN_NAME = 'FAX';
   ```

3. **Check the dataflows app's TOD settings.** List the setting names only; don't print values:

   ```bash
   az functionapp config appsettings list -g <resource-group> -n <dataflows-app> \
     --query "[?starts_with(name, 'ATS_MSSQL')].name" -o tsv
   ```

   Expect at least `ATS_MSSQL_HOST` and `ATS_MSSQL_DATABASE`. For credentials, a SQL login is used
   whenever both `ATS_MSSQL_USER` and `ATS_MSSQL_PASS` are set, whatever `ATS_MSSQL_AUTH_TYPE` says.
   Otherwise the app uses Azure AD: `ATS_MSSQL_AUTH_TYPE` picks the type (default
   `azure-active-directory-default`, managed identity), with `ATS_MSSQL_CLIENT_ID` for a
   user-assigned identity. So a leftover user and password override managed identity.

   What bad TOD settings look like:
   - **Login rejected:** the run fails on its first page. The tab shows "Could not read from TOD";
     the login error itself is only in the dataflows app's logs and the `TRUSTEE-DATA-REPORT`
     dead-letter queue.
   - **TOD unreachable** (wrong host, firewall): the connection times out, and timeouts are retried
     the same way as Cosmos throttling, 10 times with growing delays. For **about 75 minutes** the
     run shows as running and Start is blocked; then it fails with "TOD timed out and the retries
     ran out". In [Watching a run](#watching-a-run) these attempts count as `throttledRetries`, not
     failures.

   Either way nothing else is affected.

4. The `TRUSTEE-DATA-REPORT` dataflow is enabled by default, so it needs no `CAMS_ENABLED_DATAFLOWS`
   change.

## Running a report

Open **Admin → Trustee Data Report** as a SuperUser and choose **Start report**. The tab checks on
the run every 5 seconds and shows the counts when it finishes.

## Watching a run

In the dataflows app's Application Insights, set the time range to cover the run (the run's
`queuedAt` to `finishedAt`; see [Reading results](#reading-results)):

```kusto
customEvents
| where name == "DataflowHandlerComplete"
| where tostring(customDimensions.moduleName) == "TRUSTEE-DATA-REPORT"
// To see one run only, add: | where tostring(customDimensions.runId) == "<runId>"
| extend handler = tostring(customDimensions.handlerName),
         success = tostring(customDimensions.success),
         error = tostring(customDimensions.error)
| summarize
    firstEvent = min(timestamp),
    lastEvent = max(timestamp),
    pagesRead = countif(handler == "handlePage" and success == "true"),
    throttledRetries = countif(error == "rate-limited-requeued"),
    failures = countif(success == "false" and error != "rate-limited-requeued"),
    avgPageMs = avgif(todouble(customMeasurements.durationMs), handler == "handlePage")
| extend minutes = datetime_diff('minute', lastEvent, firstEvent)
```

`pagesRead` includes the final empty page that finishes the run, so TOD pages = `pagesRead - 1` (100
TOD trustees per page). Throttled retries are not failures: the page is retried with a backoff, up
to 10 times (about 75 minutes in all). They include TOD timeouts as well as Cosmos throttling, so a
run with many throttled retries and no progress usually means TOD is unreachable.

## Reading results

Use the Mongo shell against the environment's CAMS database. **Do not export or save difference
rows**: they contain trustee names and contact details. Record counts and conclusions only.

```js
// The latest completed run, with its summary counts and timings.
const run = db
  .getCollection('trustee-data-report')
  .find({ documentType: 'TRUSTEE_DATA_REPORT_RUN', status: 'completed' })
  .sort({ finishedAt: -1 })
  .limit(1)
  .next();
printjson({
  runId: run.runId,
  queuedAt: run.queuedAt,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
  summary: run.summary,
});

// Failed runs, newest first, with their reasons.
db.getCollection('trustee-data-report')
  .find(
    { documentType: 'TRUSTEE_DATA_REPORT_RUN', status: 'failed' },
    { runId: 1, finishedAt: 1, failureMessage: 1 },
  )
  .sort({ finishedAt: -1 })
  .limit(5);
```

## Verifying a run (staging, before prod)

Record each result in the slice notes (`bd update cams-f798g.1 --append-notes "..."`). Counts and
conclusions only, no trustee data.

### 1. Before starting: note trustee activity

So the "nothing was written" check has a baseline:

```js
const before = new Date().toISOString();
print(before);
```

Prefer a quiet period: no users editing trustees, and away from the trustee appointment sync, which
runs at 12:30 UTC and updates `trustee-appointments`. Either one shows up in step 5 and needs to be
told apart from the report.

### 2. Run it and record timings

Start the report from the Admin tab, wait for it to finish, then record from
[Watching a run](#watching-a-run): minutes, TOD pages, average page time, throttled retries and
failures. These size the prod run.

### 3. Spot-check at least 5 profile differences

```js
const run = db
  .getCollection('trustee-data-report')
  .find({ documentType: 'TRUSTEE_DATA_REPORT_RUN', status: 'completed' })
  .sort({ finishedAt: -1 })
  .limit(1)
  .next();
db.getCollection('trustee-data-report').aggregate([
  { $match: { documentType: 'TRUSTEE_DATA_REPORT_DIFFERENCE', runId: run.runId, kind: 'field' } },
  { $sample: { size: 5 } },
]);
```

For each row, compare both sides at the source:

```js
db.trustees.findOne(
  { documentType: 'TRUSTEE', trusteeId: '<camsTrusteeId>' },
  { name: 1, public: 1, internal: 1, 'legacy.truIds': 1 },
);
```

```sql
SELECT ID, FIRST_NAME, MIDDLE, LAST_NAME, COMPANY, STREET, STREET1, CITY, STATE, ZIP, ZIP_PLUS,
       STREET_A2, STREET1_A2, CITY_A2, STATE_A2, ZIP_A2, ZIP_PLUS_A2, TELEPHONE, FAX, EMAIL_ADDRESS,
       DISP_ON_WEB, DISP_ON_WEB_A2
FROM TRUSTEES WHERE ID IN (<todIds>);
```

Each difference should be a real change, not formatting (case, spacing, punctuation) and not the
migration's own cleanup (trimmed names, formatted phones and ZIP codes). For a trustee linked to
several TOD records, compare against the record named in the row's `comparedTodId`: the one that
matches CAMS most closely (see [Overview](#overview)). Record how many of the 5 were real, and
describe any that were not.

If the fax flag is on, spot-check at least 5 fax differences the same way, adding `field: 'fax'` to
the `$match`. Check too that the run document has `comparesFax: true`.

### 4. Check trustees linked to several TOD records

A trustee can have several TOD records on purpose (one per chapter or region, or a new one after a
reappointment), and CAMS holds one contact. The report compares CAMS with the closest record, so a
trustee whose CAMS profile matches any one of its records should show no profile difference.

Count the trustees linked to several TOD records, those with a profile difference, and those whose
records disagree:

```js
const merged = db.trustees.distinct('trusteeId', {
  documentType: 'TRUSTEE',
  'legacy.truIds.1': { $exists: true },
});
const reported = (kind) =>
  db.getCollection('trustee-data-report').distinct('camsTrusteeId', {
    documentType: 'TRUSTEE_DATA_REPORT_DIFFERENCE',
    runId: run.runId,
    kind,
    camsTrusteeId: { $in: merged },
  }).length;
printjson({
  linkedToSeveral: merged.length,
  withProfileDifference: reported('field'),
  recordsDisagree: reported('tod-records-disagree'),
});
```

For at least 3 of those with a profile difference, read all of the trustee's TOD records with the
query in step 3. Leaving out the internal address and fax, no other linked record should match CAMS
on more fields than the one in `comparedTodId`. Record the three counts and the result.

### 5. Confirm nothing was written to trustee data

```js
const runWindow = { $gte: before, $lte: run.finishedAt };
db.trustees.countDocuments({ documentType: 'TRUSTEE', updatedOn: runWindow });
db.trustees.countDocuments({ documentType: { $regex: '^AUDIT_' }, updatedOn: runWindow });
db.getCollection('trustee-appointments').countDocuments({ updatedOn: runWindow });
```

All three should be 0, or match user edits and, for `trustee-appointments`, an appointment sync that
ran during the window (12:30 UTC). The report only runs `SELECT` queries against TOD; in the
dataflows app's logs for the run, confirm there are no errors from the ATS gateway other than reads.

## Troubleshooting

| What you see                                                          | What it means                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "A report is already running" when starting                           | Another run holds the lock. Wait for it to finish; the tab shows its progress                                                                                                                                                                                                       |
| "Could not read from TOD" or "TOD timed out"                          | The dataflows app's `ATS_MSSQL_*` settings are missing or wrong. The exact error is in the dataflows app's logs and the dead-letter queue. See [Before the first run](#before-the-first-run-in-an-environment)                                                                      |
| "See the dataflows app's logs for run ..."                            | An unexpected error. Search the dataflows app's logs for the run ID                                                                                                                                                                                                                 |
| "The run did not finish within 2 hours and was replaced by a new run" | The earlier run crashed or stalled, and a later start took over its lock. Check the dataflows app's logs and the `TRUSTEE-DATA-REPORT` dead-letter queue for the cause                                                                                                              |
| "...no longer holds the run lock"                                     | The run ran past 2 hours and another start took over. If runs routinely take this long, report it                                                                                                                                                                                   |
| A run stays "running" and the tab keeps waiting                       | If [Watching a run](#watching-a-run) shows throttled retries climbing with no new pages, TOD is probably unreachable; the run fails after about 75 minutes. Otherwise check the `TRUSTEE-DATA-REPORT` page and dead-letter queues. After 2 hours a new start can take over the lock |

# Load Fax Numbers from TOD

## Overview

A one-time load for CAMS-998. TOD (Trustee Oversight Database) holds trustee fax numbers that CAMS
never loaded. This dataflow fills empty public Fax numbers in CAMS from TOD. It never replaces a Fax
number that is already in CAMS, and it never writes to TOD.

A trustee can be linked to several TOD records. The number comes from the record that matches the
trustee's CAMS profile best, by the same rule the [trustee data report](trustee-data-report.md)
uses.

Each loaded number is stored as `123-456-7890` and appears in the trustee's change history as added
by **TOD fax load**. The trustee's "last updated" date and name do not change, and the Office of
Oversight is not emailed.

**Safe to re-run:** a second run leaves loaded numbers alone, and picks up trustees the first run
could not finish.

## When to run

Run in **dev**, then **staging**, then **prod**. There is no preview mode, so check the results in
one environment before moving to the next. In each environment:

1. Deploy the release that contains this dataflow.
2. Run the [public contact phone migration](migrate-public-contact-phones.md) first. The load
   refuses to start while any trustee still has a phone stored without a type, because adding a Fax
   would hide that trustee's Office number.
3. Turn the LaunchDarkly flag `trustee-public-office-fax` off, and keep it off until the daily
   web-author email job has processed the day of the load. With the flag on, that email would report
   every loaded number.

Start one run at a time. Two runs at once could record the same number in history twice.

**Afterwards, do not re-run MIGRATE-TRUSTEES.** It rebuilds public contact information without a Fax
number, so it would drop the loaded numbers.

## Running the load

### 1. Enable the dataflow

It runs only where `LOAD_TOD_FAX_NUMBERS` is listed in `CAMS_ENABLED_DATAFLOWS`. In deployed
environments the list comes from the Key Vault secret `CAMS-ENABLED-DATAFLOWS`. Read the current
value, append to it, and redeploy:

```shell
az keyvault secret show --vault-name <key-vault> --name CAMS-ENABLED-DATAFLOWS --query value -o tsv
az keyvault secret set --vault-name <key-vault> --name CAMS-ENABLED-DATAFLOWS \
  --value "<existing values>,LOAD_TOD_FAX_NUMBERS"
```

The function app's startup log then lists `LOAD-TOD-FAX-NUMBERS,true`.

### 2. Start a run

Put a message containing `{}`, encoded as Base64 (`e30=`), on the queue `load-tod-fax-numbers-start`
in the dataflows storage account. Create the queue first if it does not exist:

```shell
az storage queue create \
  --account-name <dataflows-storage-account> \
  --name load-tod-fax-numbers-start \
  --auth-mode login

az storage message put \
  --account-name <dataflows-storage-account> \
  --queue-name load-tod-fax-numbers-start \
  --content e30= \
  --auth-mode login
```

Creating a queue needs the Storage Queue Data Contributor role. Putting a message needs Storage
Queue Data Message Sender.

If Cosmos DB limits the request rate (429), the load waits and retries. If waiting would take it
past 56 minutes, it queues its own continuation message and carries on later. You do not need to do
anything.

### 3. Disable the dataflow

When the load is complete in an environment, remove `LOAD_TOD_FAX_NUMBERS` from that environment's
`CAMS-ENABLED-DATAFLOWS` secret, keeping the other values, and redeploy.

To stop a run early, do the same and then clear the start queue with `az storage message clear`.
Numbers already loaded stay loaded.

## Reviewing results

Each run ends with one entry in Application Insights:

```kusto
AppTraces
| where TimeGenerated > ago(1d)
| where Message has "LOAD-TOD-FAX-NUMBERS"
| where Message has "TOD fax load"
| project TimeGenerated, SeverityLevel, Message
```

`TOD fax load complete.` is followed by these counts. Every trustee in CAMS is in exactly one of
them.

| Count                 | Meaning                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Loaded                | The Fax number was filled in by this run                                                  |
| History added         | An earlier attempt stored the number but not its history entry. This run added the entry  |
| Loaded earlier        | An earlier run loaded the number                                                          |
| Already had a fax     | Someone had already entered a Fax number in CAMS. Not changed                             |
| To review             | Not loaded. A person has to decide. See the review list                                   |
| Unusable in TOD       | TOD holds a value, but not a 10-digit number (a leading 1 is allowed), or it is all zeros |
| No fax in TOD         | The linked TOD records have no fax number                                                 |
| TOD record missing    | The linked TOD records no longer exist                                                    |
| Not from TOD          | The trustee was added in CAMS and is not linked to TOD                                    |
| Saved during the load | Someone saved the trustee while the load was running. Not loaded. Run it again            |
| Failed                | An error was logged for the trustee. Run it again                                         |

The entry names failed trustees and those saved during the load by ID only.

### Review list

The entry ends with the location of a CSV file, `load-tod-fax-numbers-review.csv`, in the
`migration-files` container (or the one named by `CAMS_OBJECT_CONTAINER`). It has the trustee's ID
and name, the reason, and the fax number in each linked TOD record. It is overwritten on every run.
It contains trustee names and numbers, so do not attach it to an issue or bead.

| Reason                                                                              | What to do                                                |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------- |
| The closest TOD records have different fax numbers.                                 | Find out which is right and enter it in CAMS              |
| The closest TOD record has no usable fax number, but another linked record has one. | Check that the other number is right and enter it in CAMS |
| The fax number loaded from TOD was later removed in CAMS.                           | Usually nothing. Check that it was removed on purpose     |

The public contact form shows the Fax field only when `trustee-public-office-fax` is on.

### If the load stopped

The query above shows `TOD fax load stopped.` with the reason and how many numbers had been loaded.
Fix the cause and start another run.

| Reason                                          | Fix                                                           |
| ----------------------------------------------- | ------------------------------------------------------------- |
| Trustees still have a public phone with no type | Run the [phone migration](migrate-public-contact-phones.md)   |
| TOD could not be read                           | Check the dataflows app's `ATS_MSSQL_*` settings and its logs |
| The continuation could not be enqueued          | Check the `AzureWebJobsDataflowsStorage` setting              |

If there is no `complete` or `stopped` entry, the function app may have been restarted during the
run. Start another run.

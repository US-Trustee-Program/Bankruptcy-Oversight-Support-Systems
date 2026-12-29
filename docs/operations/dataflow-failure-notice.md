# Dataflow Failure Notice

The failure notice posts to a Slack channel when dataflow work fails. A timer in the dataflows
Function App reads the queues that hold failed messages, keeps each one in a blob for the run, posts
a summary of what it kept, and then removes it from its queue.

The timer finds the failure queues at run time. A failure queue is any queue in the dataflows
storage account whose name ends in `-dlq`, `-poison` or `-hard-stop`. A new dataflow's failure
queues are picked up without a code change.

## Webhook URL

The Slack webhook URL is not a deploy setting. An administrator sets it on the Administration >
System Configuration screen, and it is stored in the Cosmos runtime state (`SYSTEM_CONFIG`). The
dataflows and API apps read it from there on each use, so a change applies without a deploy or
restart. Only superusers can read or change it.

The webhook targets a Flexion-owned Slack workspace.

The System Configuration screen shows a warning when no webhook is stored, or when the stored value
is not a valid `hooks.slack.com` URL. The URL must be an `https://hooks.slack.com/services/...`
incoming-webhook URL. The screen rejects any other value on save.

"Configured" means the stored URL is well-formed. It does not mean Slack accepted the last notice.
When the last notice could not be delivered, the screen shows that failure with its time and reason.
The warning clears once a later notice is delivered or the webhook URL changes.

Enablement is controlled by the `dataflowFailureNoticeEnabled` system configuration toggle, shown as
**Dataflow failure notices** on the Administration > System Configuration screen (superusers only).
The notice is meant for production. Long term, its purpose is to tell the Engineering team about
failures in production, so that the team is not notified of non-production errors. It is not
production-only, though: the toggle can be turned on in other environments to test the notices. A
notice from a non-production environment is for testing, not a production failure. Each
environment's timer reads only the failure queues in its own dataflows storage account, so a
non-production environment never reads or reports production's queues. Each notice names the
Function App it came from in its header. An optional **Environment label** on the same screen names
the environment as well, so a test post can be told apart from a production failure.

The toggle is off by default. When it is off, the timer runs silently: it writes no log and no
trace, and sends nothing. Turning it off does not discard failures: they stay in the queues and are
reported once the toggle is back on, but queue messages expire 7 days after they were written. A
failure is kept in a 60-day record only when a run saves it, so while the toggle is off or no
webhook is set, a failure is lost if it is not reported within 7 days.

If the toggle is on but no webhook is stored, the timer also runs silently. A stored webhook that is
not a valid Slack URL is traced as unsuccessful and logged.

## Network egress

The dataflows Function App must reach `hooks.slack.com` on port 443. Outbound calls go to that host
only. Any other destination is rejected by the gateway before a request is made. Confirm that USTP
outbound HTTPS from the dataflows Function App subnet to `hooks.slack.com:443` is allowed, or ask
the USTP network admins to open it. If it is blocked, each run ends `send-failed` with a network
error. The run is traced as unsuccessful, and the failure is shown on System Configuration.

## Enabling the timer

The timer is not in the default dataflows. It is registered only when `DATAFLOW_FAILURE_NOTICE` is
in `CAMS_ENABLED_DATAFLOWS` on the dataflows Function App (see [deployment.md](deployment.md)).
Without it, nothing runs, whatever the toggle says. Add the name to the existing comma-separated
list rather than replacing it.

## Setup per environment

No Key Vault secret is needed for the webhook.

1. Add `DATAFLOW_FAILURE_NOTICE` to `CAMS_ENABLED_DATAFLOWS` on the dataflows Function App, and
   deploy or restart so the setting is read.
2. Create the Slack incoming webhook for the channel that will receive failure notices in the
   Flexion-owned workspace.
3. Sign in as a superuser, open Administration > System Configuration, and paste the webhook URL
   into **Slack webhook URL**. Save. The warning clears once the URL is accepted.
4. Set the **Environment label** to `production`, `staging`, `development` or `localhost`. It is
   optional, and notices post without it. Set it in every environment that posts, so each notice
   says where it came from.
5. Turn on the **Dataflow failure notices** toggle if this environment should post. It is off by
   default, so each environment needs it turned on once after deployment.

The label is one of the four fixed values; the screen rejects anything else. When the admin page is
opened on localhost, the label shows `localhost` until someone saves a different value. A saved
label prints first in the header, for example:

```
Failed dataflow work from staging on func-ustp-cams-staging-dataflows (times UTC):
```

With no label, the header is the same as before.

Until a URL is saved, the timer sends nothing and writes no log or trace.

## Failure records

Each run keeps every failed message it reads before it sends the notice. The records are in the
dataflows storage account (the one the Function App uses for its queues), in the container
`dataflow-failures`. Each run writes one new blob, named for the run time in UTC, such as
`dataflow-failures/2026-12-23T15-04-05Z.jsonl`. The container is created in every environment's
primary dataflows storage account. The deployment slot's storage account does not get it, so a run
from the slot cannot save its records. Such a run reports a capture failure, sends no notice, and
leaves the messages in their queues. It holds one JSON line per message the run read:

- `queue`: the failure queue the message came from
- `messageId`: the queue message id
- `insertedOn`: when the message was written to the queue (UTC)
- `dequeueCount`: how many times the message was read from its queue
- `body`: the message body, decoded from base64, as it was in the queue

The notice names the run's blob in its last line, and lists up to 20 message ids for each queue. To
find a failure, search the blob for its `messageId`. A record holds nothing that the queue message
did not hold.

Each blob is deleted by a lifecycle rule named `expire-dataflow-failures` in the environment's
primary dataflows storage account, 60 days after it is created. The deploy script
`ops/scripts/pipeline/azure-deploy.sh` sets the rule after each deploy. The slot's storage account
gets no rule. The script reads the account's current lifecycle policy, replaces only that rule, and
keeps every other rule on the account. The retention is `FAILURE_RECORD_RETENTION_DAYS` in that
script (minimum 8, which must exceed the 7-day queue message expiry). Changing it takes effect on
the next deploy.

## Order of work in each run

1. Read up to 2,000 messages from each failure queue. A read hides a message for 15 minutes.
2. Write every message read to the run's new blob.
3. Send the notice.
4. Remove each sent message from its queue. A message that cannot be removed is logged and counted
   in the run's trace. It is already in the notice that was sent, and it stays in its queue to be
   captured again on the next run.

A message is removed from its queue only after its blob is saved and its notice is sent. If the blob
cannot be saved, nothing is sent or removed and the messages stay in their queues. If the notice
cannot be sent, the messages stay in their queues and the next run tries again, writing its own
blob. In either case, a message that is not saved and reported within 7 days of being written
expires from its queue and is lost. If a message cannot be removed after its notice is sent, it is
read and reported again on the next run, and it is written to that run's blob.

A notice lists only the messages that run kept. A message is reported once, unless its removal fails
or its notice is not sent.

A failed removal does not add a Slack message. The message is already in the notice that was sent.
The count of messages that could not be removed is added to the run's `documentsFailed` in the
trace. On a `sent` run, a value above 0 means some messages could not be removed. The run is traced
as unsuccessful, and the logs name each message. Those messages are captured again on the next run,
in that run's blob.

## Working with a failure

1. Find the blob named in the notice, `dataflow-failures/<run time>.jsonl`, in the dataflows storage
   account. In production, reach it from GFE only. Non-production environments hold test data and
   are not restricted this way.
2. For each queue in the notice, search the blob for the listed message ids, and read the `body` of
   each matching line to see what failed. If the notice says `N more`, the other ids are in the same
   blob under the same queue name. A count that ends in `+` means the run did not read the whole
   queue, so the number is a minimum and the rest are read on later runs. The notice prints the
   count without a comma. `2000+` means the run hit its 2,000-message cap. A smaller count with a
   `+`, such as `37+`, means the run stopped reading that queue before it was done.
3. Fix the cause, or decide the message is safe to drop.
4. Mark the blob as addressed. Nothing in the app does this step. Set a blob index tag or metadata
   value with the Azure CLI, or record it in the team's own tracker. The exact marking is not yet
   decided (bead `cams-2e5xt`).

Nothing in the app reads, replays or deletes kept records. Clearing a queue from the Azure CLI, as
in the earlier runbook, is no longer needed to stop repeat notices. A kept record outlives its queue
message.

Each read hides the messages it reads for 15 minutes and adds one to their dequeue count. Some
failure queues, such as `sync-cases-page-poison`, also have a live consumer, so a daily read can
move a message toward the poison threshold sooner. Removing those consumers is later work.

## Rotation

1. Create a new incoming webhook in Slack, or regenerate the existing one.
2. Paste the new URL into **Slack webhook URL** on System Configuration and save.
3. Revoke the old webhook in Slack.

## Notes

- The webhook URL is a credential. It is stored in Cosmos rather than Key Vault, and superusers can
  read it in full on System Configuration so they can see what they are editing. Anyone who can read
  the Cosmos runtime-state container can read it too. This is an accepted risk. A leaked URL lets
  someone post to the channel, so rotate it if it is exposed.
- Notices contain queue names, counts, insertion times, up to 20 message ids per queue and the
  record location. They never include message bodies, error text, case data or the webhook URL.
- Records are written in every environment where the notice is enabled, and each environment writes
  only to its own dataflows storage account. No environment reads or writes another's records. The
  records hold message bodies. Those bodies were already in the same account's failure queues, so
  the records add no new location. They are kept for 60 days, where the queue messages expire
  after 7.
- The dataflows storage account is deployed with HTTPS only, TLS 1.2 or later, and anonymous blob
  access disabled. The `dataflow-failures` container is private. The account has no network rules,
  so its public endpoint is reachable. Access is through the account keys or Azure RBAC. Reading
  records from GFE is a team practice that the deployment does not enforce. Production is GFE only,
  as a team practice. Non-production environments are not restricted this way.
- Each run reads at most 2,000 messages per queue. A queue with more is shown as `2000+` in the
  notice, and the rest are read on a later run. See "Working with a failure" for what the `+` means.
- A failed send or a failed record write is recorded on the System Configuration screen. The next
  daily run tries again.

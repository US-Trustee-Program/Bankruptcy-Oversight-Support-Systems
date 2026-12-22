# Dataflow Failure Notice

The failure notice posts to a Slack channel when production dataflow work fails. A timer in the
dataflows Function App reads the queues that hold failed messages, and posts a summary of every
failure still in them.

The timer finds the failure queues at run time. A failure queue is any queue in the dataflows
storage account whose name ends in `-dlq`, `-poison` or `-hard-stop`, except `migrate-trustees-`
queues, which are excluded by decision (Q2). A new dataflow's failure queues are picked up without a
code change.

## Webhook URL

The Slack webhook URL is not a deploy setting. An administrator sets it on the Administration >
System Configuration screen, and it is stored in the Cosmos runtime state (`SYSTEM_CONFIG`). The
dataflows and API apps read it from there on each use, so a change applies without a deploy or
restart. Only superusers can read or change it.

The webhook targets a Flexion-owned Slack workspace, and only the production environment is expected
to post to it.

The System Configuration screen shows a warning when no webhook is stored, or when the stored value
is not a valid `hooks.slack.com` URL. The URL must be an `https://hooks.slack.com/services/...`
incoming-webhook URL. The screen rejects any other value on save.

"Configured" means the stored URL is well-formed. It does not mean Slack accepted the last notice.
When the last notice could not be delivered, the screen shows that failure with its time and reason.
The warning clears once a later notice is delivered or the webhook URL changes.

Whether notices are posted is controlled by the **Dataflow failure notices** toggle on the
Administration > System Configuration screen (superusers only). It is off by default. When it is
off, the timer runs silently: it writes no log and no trace, and sends nothing. Turning it off does
not discard failures: they stay in the queues and are reported once the toggle is back on.

If the toggle is on but no webhook is stored, the timer also runs silently. A stored webhook that is
not a valid Slack URL is traced as unsuccessful and logged.

## Network egress

The production Function App must reach `hooks.slack.com` on port 443. Outbound calls go to that host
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
4. Turn on the **Dataflow failure notices** toggle if this environment should post. It is off by
   default, so production needs it turned on once after deployment.

Until a URL is saved, the timer sends nothing and writes no log or trace.

## Clearing failures

The notice repeats every failure still in a failure queue, so a failure repeats daily until its
queue is cleared. Clearing a queue removes all of its messages, so do it only after the cause is
fixed or the messages are known to be safe to drop. Nothing in the app clears a queue. Use the Azure
CLI, which empties a whole queue at once:

```bash
az storage message clear --account-name <account> --queue-name <queue> --auth-mode login
```

There is no documented way to remove or requeue a single message.

Before turning notices on in a new environment, check the first notice. Queues left over from
retired dataflows will appear in it and repeat daily until they are cleared.

Messages that are not cleared expire after 7 days, and an expired failure is not reported. Failure
records that outlast the queue expiry are tracked in CAMS-967 (bead `cams-o25ie`).

Each read hides the messages it reads for 60 seconds and adds one to their dequeue count. Some
failure queues, such as `sync-cases-page-poison`, also have a live consumer, so a daily read can
move a message toward the poison threshold sooner. Removing those consumers is later work.

Who clears queues is not yet decided (bead `cams-2e5xt`).

## Rotation

1. Create a new incoming webhook in Slack, or regenerate the existing one.
2. Paste the new URL into **Slack webhook URL** on System Configuration and save.
3. Revoke the old webhook in Slack.

## Notes

- The webhook URL is a credential. It is stored in Cosmos rather than Key Vault, and superusers can
  read it in full on System Configuration so they can see what they are editing. Anyone who can read
  the Cosmos runtime-state container can read it too. This is an accepted risk. A leaked URL lets
  someone post to the channel, so rotate it if it is exposed.
- Notices contain queue names, counts and insertion times only. They never include message bodies,
  message ids, case data or the webhook URL.
- Nothing is stored about past notices. Each daily notice lists every message still in the failure
  queues, so a message appears in every notice until someone clears it from its queue. Each read
  hides a message for 60 seconds and adds one to its dequeue count, so the notice moves a message
  toward the poison queue. That is one of the reasons to clear the queues promptly.
- Each run reads at most 2,000 messages per queue. If a queue holds more, the count for it is capped
  at 2,000, and the rest are not reported until the first 2,000 are cleared.
- A failed send is recorded on the System Configuration screen, and the next daily run tries again.

# Dataflow Failure Notice

The failure notice posts to a Slack channel when production dataflow work fails. A timer in the
dataflows Function App reads the queues that hold failed messages, and posts a summary of every
failure still in them.

The timer finds the failure queues at run time. A failure queue is any queue in the dataflows
storage account whose name ends in `-dlq`, `-poison` or `-hard-stop`, except `migrate-trustees-`
queues, which are excluded by decision (Q2). A new dataflow's failure queues are picked up without a
code change.

## Settings

| Setting                            | Where             | Purpose                                                                                                                                                                                         |
| ---------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATAFLOW_FAILURE_NOTICE_SCHEDULE` | Main app and slot | NCRONTAB schedule for the timer. Must be `0 0 15,16 * * *`: runs at 15:00 and 16:00 UTC, and the run that falls at 10:00 AM Central sends the notice. Other values are rejected at deploy time. |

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
error, visible only in traces.

## Setup per environment

No Key Vault secret or deploy setting is needed for the webhook.

1. Create the Slack incoming webhook for the channel that will receive failure notices in the
   Flexion-owned workspace.
2. Sign in as a superuser, open Administration > System Configuration, and paste the webhook URL
   into **Slack webhook URL**. Save. The warning clears once the URL is accepted.
3. Turn on the **Dataflow failure notices** toggle if this environment should post. It is off by
   default, so production needs it turned on once after deployment.

Until a URL is saved, the timer sends nothing and writes no log or trace.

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
  queues, so a message appears in every notice until someone clears it from its queue. The timer
  does not remove messages.
- Each run reads at most 2,000 messages per queue. If a queue holds more, the count for it is capped
  at 2,000, and the rest are not reported until the first 2,000 are cleared.
- A failed send is recorded on the System Configuration screen, and the next daily run tries again.

# Dataflow Failure Notice

The failure notice posts to a Slack channel when production dataflow work fails. A timer in the
dataflows Function App reads the queues that hold failed messages, and posts a summary of the new
failures since the last successful notice.

## Settings

| Setting                            | Where             | Purpose                                                                                                                                                                                                         |
| ---------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATAFLOW_FAILURE_NOTICE_SCHEDULE` | Main app and slot | NCRONTAB schedule for the timer. Must be `0 0 15,16 * * *`, `0 0 15 * * *` or `0 0 16 * * *`: once a day at 15:00 or 16:00 UTC, so one run falls at 10:00 AM Central. Other values are rejected at deploy time. |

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
Administration > System Configuration screen (superusers only). It is on by default. When it is off,
the timer runs, records a `disabled` outcome, and sends nothing. Turning it off does not discard
failures: they stay in the queues and are reported once the toggle is back on.

If no webhook is stored, the run is traced as unsuccessful, the reason is logged, and nothing is
sent.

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
3. Confirm the **Dataflow failure notices** toggle is set as intended for the environment. It is on
   by default, so a non-production environment that should not post needs the toggle turned off.

Until a URL is saved, the timer records `not-configured` and sends nothing.

## Rotation

1. Create a new incoming webhook in Slack, or regenerate the existing one.
2. Paste the new URL into **Slack webhook URL** on System Configuration and save.
3. Revoke the old webhook in Slack.

## Notes

- The webhook URL is a credential. It is stored in Cosmos rather than Key Vault, and superusers can
  read it in full on System Configuration so they can see what they are editing. Anyone who can read
  the Cosmos runtime-state container can read it too. This is an accepted risk. A leaked URL lets
  someone post to the channel, so rotate it if it is exposed.
- Notices contain queue names, dataflow names, counts and insertion times only. They never include
  message bodies, case data or the webhook URL.
- The state stores the ids of failed messages already reported and still queued, per queue. A
  message is reported once, even when several share an insertion second.
- The first run after deployment reports the failures already queued. It does not start from a
  baseline, so no backlog is skipped.
- Each run reads at most 2,000 messages per queue. The rest are reported on later runs.
- A failed send leaves the stored state unchanged, so the next run reports the same messages again.
- Delivery is at least once. A duplicate notice can happen in two cases: the state cannot be saved
  after Slack accepts a notice (the save is retried three times, and the failure is logged), or a
  message is hidden from the scan by an earlier read within its 60-second visibility window.

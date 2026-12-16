# Dataflow Failure Notice

The failure notice posts to a Slack channel when production dataflow work fails. A timer in the
dataflows Function App reads the queues that hold failed messages, and posts a summary of the new
failures since the last successful notice.

## Settings

| Setting                                     | Where                    | Purpose                                                                                                              |
| ------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `DATAFLOW_FAILURE_NOTICE_SCHEDULE`          | Main app and slot        | NCRONTAB schedule for the timer. Defaults to `0 0 13 * * *` (daily, 13:00 UTC). The interval must stay under 7 days. |
| `DATAFLOW_FAILURE_NOTICE_SLACK_WEBHOOK_URL` | Main app only, USTP only | Key Vault reference to the Slack incoming-webhook URL. Absent from the slot and from Flexion deployments.            |

If the webhook setting is absent or unresolved, the timer runs and reports the state in its logs. It
sends nothing.

## Network egress

The Function App must reach `hooks.slack.com` on port 443. Outbound calls go to that host only. Any
other destination is rejected by the gateway before a request is made.

## USTP setup (one-time)

The pipeline does not create the webhook secret or grant access to it, because USTP deployments run
with role assignments disabled.

1. Create the Slack incoming webhook for the channel that will receive failure notices.
2. Create the Key Vault secret `DATAFLOW-FAILURE-NOTICE-SLACK-WEBHOOK-URL` in the USTP vault with
   the webhook URL as its value.
3. Ask the USTP engineering admin to grant the app-config identity read access to that secret. Until
   this is done, the reference is unresolved and no notice is sent.

## Rotation

1. Create a new incoming webhook in Slack, or regenerate the existing one.
2. Update the value of `DATAFLOW-FAILURE-NOTICE-SLACK-WEBHOOK-URL` in the USTP vault.
3. Restart the main app if the new value does not take effect.
4. Revoke the old webhook in Slack.

## Notes

- Notices contain queue names, dataflow names, counts and insertion times only. They never include
  message bodies, case data or the webhook URL.
- A failed send leaves the stored watermarks unchanged, so the next run reports the same messages
  again.

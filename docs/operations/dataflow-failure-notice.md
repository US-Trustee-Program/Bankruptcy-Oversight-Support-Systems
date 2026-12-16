# Dataflow Failure Notice

The failure notice posts to a Slack channel when production dataflow work fails. A timer in the
dataflows Function App reads the queues that hold failed messages, and posts a summary of the new
failures since the last successful notice.

## Settings

| Setting                                     | Where                            | Purpose                                                                                                                                                                                                                           |
| ------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATAFLOW_FAILURE_NOTICE_SCHEDULE`          | Main app and slot                | NCRONTAB schedule for the timer. Defaults to `0 0 15,16 * * *` (15:00 and 16:00 UTC). Only the run at 10:00 AM America/Chicago posts, so the notice goes out at 10:00 AM Central year-round. The interval must stay under 7 days. |
| `DATAFLOW_FAILURE_NOTICE_SLACK_WEBHOOK_URL` | Main app only, every environment | Key Vault reference to the Slack incoming-webhook URL. Absent from the slot.                                                                                                                                                      |

Every environment receives the setting. The webhook targets a Flexion-owned Slack workspace, and
only the production environment is expected to post to it.

Whether notices are posted is controlled by the **Dataflow failure notices** toggle on the
Administration > System Configuration screen (superusers only). It is on by default. When it is off,
the timer runs, records a `disabled` outcome, and sends nothing. Turning it off does not discard
failures: they stay in the queues and are reported once the toggle is back on.

If the webhook setting is absent or unresolved, the timer runs and reports the state in its logs. It
sends nothing.

## Network egress

The production Function App must reach `hooks.slack.com` on port 443. Outbound calls go to that host
only. Any other destination is rejected by the gateway before a request is made. Confirm that USTP
outbound HTTPS from the dataflows Function App subnet to `hooks.slack.com:443` is allowed, or ask
the USTP network admins to open it. If it is blocked, each run ends `send-failed` with a network
error, visible only in traces.

## Setup per environment

Every environment's Key Vault needs the secret `DATAFLOW-FAILURE-NOTICE-SLACK-WEBHOOK-URL`, because
the Key Vault setup lists it for every deployment. Flexion deployments create the role assignment
through the pipeline. USTP deployments run with role assignments disabled, so the USTP engineering
admin must grant the app-config identity read access by hand.

1. Create the Slack incoming webhook for the channel that will receive failure notices in the
   Flexion-owned workspace.
2. Create the Key Vault secret `DATAFLOW-FAILURE-NOTICE-SLACK-WEBHOOK-URL` in each environment's
   vault with the webhook URL as its value.
3. For USTP environments, ask the USTP engineering admin to grant the app-config identity read
   access to that secret. Until this is done, the reference is unresolved and no notice is sent.
4. Confirm the **Dataflow failure notices** toggle in System Configuration is set as intended for
   the environment. It is on by default, so a non-production environment that should not post needs
   the toggle turned off.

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

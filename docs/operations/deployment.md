# Deployment

## USTP vs Flexion Environment Differences

CAMS is deployed to two distinct environment types with different requirements:

- **Flexion Environments**: Development and testing environments managed by Flexion, deployed via
  GitHub Actions workflows
- **USTP Environments**: Production and staging environments managed by USTP, deployed via Azure
  DevOps pipelines

### Deployment Pipelines

| Environment | Tool           | Location                          |
| ----------- | -------------- | --------------------------------- |
| Flexion     | GitHub Actions | `.github/workflows/` in CAMS repo |
| USTP        | Azure DevOps   | `ADO-Mirror` repository           |

Both pipelines use the same Infrastructure as Code (Bicep templates) and shell scripts to ensure
deployed environments are as similar as possible, with differences limited to security and access
policies.

### Network Security and Firewall Rules

The most significant difference between environments is network access control:

| Resource               | Slot       | USTP                                   | Flexion                                |
| ---------------------- | ---------- | -------------------------------------- | -------------------------------------- |
| Webapp                 | Production | Deny-by-default + explicit allow rules | Publicly accessible (Allow all)        |
| Webapp                 | Staging    | Deny-by-default + explicit allow rules | Deny-by-default                        |
| API Function App       | Production | Deny-by-default + explicit allow rules | Publicly accessible (Allow all)        |
| API Function App       | Staging    | Deny-by-default + explicit allow rules | Deny-by-default                        |
| Dataflows Function App | Production | Deny-by-default + explicit allow rules | Deny-by-default + explicit allow rules |
| Dataflows Function App | Staging    | Deny-by-default + explicit allow rules | Deny-by-default                        |

**Key Principles:**

- **USTP**: All resources are deny-by-default with explicit allow rules for authorized access only
- **Flexion**: Production webapp and API function are publicly accessible to facilitate testing and
  demos
- **Dataflows**: Always deny-by-default in both environments (internal-only service)

### The `isUstpDeployment` Flag

The `isUstpDeployment` parameter/flag is used throughout the deployment tooling to toggle
environment-specific behavior:

**Bicep Templates** (`ops/cloud-deployment/*.bicep`):

- `isUstpDeployment` parameter determines firewall rules in Infrastructure as Code
- Example: `action: isUstpDeployment ? 'Deny' : 'Allow'`

**Shell Scripts** (`ops/scripts/pipeline/*.sh`):

- Scripts accept `--isUstpDeployment` flag to handle environment-specific logic
- Used in: `endpoint-test.sh`, `dev-add-allowed-ip.sh`, `dev-rm-allowed-ip.sh`
- Example: ADO pipelines pass `--isUstpDeployment`, GHA workflows do not

**Important**: When adding scripts that modify firewall rules, always check if behavior should
differ between USTP and Flexion environments.

### Post-Swap Firewall Handling

Azure slot swaps exchange all slot settings, including firewall configurations. This requires
post-swap correction:

**What happens during swap:**

1. Staging slot code (with Deny firewall) → Production slot
2. Production slot code (with Allow firewall for Flexion) → Staging slot

**Post-swap corrections** (GHA `enable-access` job in `sub-deploy-code-slot.yml`):

- **Webapp production**: Add AllowAll rule (Flexion only)
- **API production**: Add AllowAll rule (Flexion only)
- **Dataflows production**: Keep deny-by-default (both environments)
- **All staging slots**: Set to deny-by-default (both environments)

### Common Gotchas

1. **Dataflows is different**: Dataflows function app is always deny-by-default, even in Flexion
   production. Don't include it in scripts that add public Allow rules.

2. **Production ≠ Publicly accessible**: In USTP, production slots are deny-by-default. The term
   "production" refers to the main slot, not accessibility.

3. **Scripts need environment awareness**: When writing scripts that modify access restrictions, use
   the `--isUstpDeployment` flag if behavior differs between environments.

4. **Test both pipeline types**: Changes to deployment scripts should be validated in both GHA
   (Flexion) and ADO (USTP) pipelines.

5. **Staging/USTP-prod's Log Analytics Reader grant is manual, by design**: the dataflows function's
   bounce-poll (`acs-bounce-query.gateway.ts`) queries Log Analytics via the app-config managed
   identity (`ANALYTICS_IDENTITY_CLIENT_ID`), which needs `Log Analytics Reader` on the analytics
   workspace. This is only automated for the dev tier (`sharedAnalyticsReaderRoleAssignment` in
   `app-shared-setup.bicep`, gated on `isDevTier`); staging and USTP prod require someone to grant
   it by hand, per the least-privilege pattern in
   [GithubActionsOidcLeastPrivilege.md](../architecture/decision-records/GithubActionsOidcLeastPrivilege.md#role-assignments-created-by-bicep).
   Without it, queries fail with `403 InsufficientAccessError` -- and that fails **silently**:
   `poll-notification-bounces.ts`'s timer catches the error, records it via
   `completeDataflowTrace(success: false)`, and does not rethrow, so Azure's own function-failure
   signals see a successful invocation.

## Infrastructure as Code

Bicep files are used to provision resources in the Azure cloud environment with support for both
commercial and US gov regions and are located in the ops/cloud-deployment folder. The bicep files
are broken down to deploy a subset of what is needed by USTP Case Management System (CAMS). Use the
**main bicep**, _main.bicep_, to provision complete Azure resources.

Note the following assumptions:

- Account used to execute bicep code has the necessary permission to provision all resources.
- Prior to running the _main.bicep_ file, the _ustp-cams-kv-app-config-setup.bicep_ file must be run
  first with the **deployNetworkConfig** param set to false
- After running the _main.bicep_ file, the _ustp-cams-kv-app-config-setup.bicep_ file must be run
  first with the **deployNetworkConfig** param set to **true**

## SQL Private Link Hub

A single shared Private Endpoint reaches the SQL server, and every consumer VNet (main and each
branch, in any region) peers to the hub VNet that holds it. This exists because Azure requires a SQL
`virtualNetworkRules` subnet to be in the **same region** as the server, which cross-region branch
compute cannot satisfy; a Private Endpoint has no such restriction.

One endpoint, not one per consumer, is the load-bearing part. A private DNS zone holds exactly one A
record for the server's single canonical hostname, so per-consumer endpoints fight over it — and
tearing one down deletes the record out from under everybody else.

### How the A records get written

The endpoint registers **nothing** itself. `sql-hub.bicep` declares one explicit A record per
consumer zone, and pins the endpoint to a static private IP so those records have a knowable address
to point at.

It does not use a `privateDnsZoneGroup`, because a zone group keys its registration by zone
**name**, not by zone resource id. Pointed at two zones that share a name it writes exactly **one**
record, into a zone it picks arbitrarily — verified on throwaway resources, where the same
two-config group landed the record in the first zone when the configs were added one at a time and
in the second when they were sent in a single PUT. In production it picked `rg-cams-network-dev`,
leaving `rg-cams-network` — the zone main is actually linked to — holding nothing but an SOA record,
so main silently resolved through the public path for as long as that lasted.

> [!WARNING] The endpoint's pinned IP is **write-once**. Azure refuses to move a deployed endpoint's
> static address by any route: changing it directly fails with
> `PrivateEndpointWithStaticIpConfigurationsCannotChangeIpAddress`, and reverting to dynamic first
> (which succeeds, keeping the same address) then re-pinning fails with
> `PrivateEndpointStaticIpMustMatchDynamicIpMapping`. The only way to change it is to delete and
> recreate the endpoint every environment depends on. The address is derived from the subnet prefix
> (`cidrHost(prefix, 3)` — Azure reserves the first four addresses of every subnet), so
> re-addressing the subnet will fail loudly rather than silently orphan the A records.

### Removing the legacy zone group (one-time, order matters)

The endpoint still carries a `privateDnsZoneGroup` named `default` from the original design.
`sql-hub.bicep` no longer declares it, and ARM incremental mode never deletes an undeclared child,
so it survives every deploy until removed by hand. The deploy script detects it and prints these
steps.

1. **Deploy.** Safe with the group present — it does not re-assert over the explicit A records
   (checked immediately after a deploy and again 45s later).
2. **Delete the group.**

   ```bash
   az network private-endpoint dns-zone-group delete \
     -g bankruptcy-oversight-support-systems \
     --endpoint-name pep-ustp-cams-sql-hub -n default
   ```

3. **Deploy again. This step is mandatory.**

Step 2 deletes the A record that zone group owns **even though step 1 rewrote it** — cleanup is
governed by the group's own server-side `recordSets` list, not by the record's `creator` metadata,
so stripping that metadata does not protect it. Confirmed on throwaway resources. In production the
group owns the record in `rg-cams-network-dev`, the **branch** zone.

Skipping step 3 does not produce an obvious outage, which is exactly why it is dangerous:
`NxDomainRedirect` on the vnet links makes a missing record fall back to public resolution. Branch
environments would quietly stop using the private endpoint — the original bug, reintroduced.

### One-time setup

Run the **Deploy SQL Private Link Hub** workflow (`.github/workflows/deploy-sql-hub.yml`,
`workflow_dispatch` only). Choose `what-if` first and read the plan; re-run with `deploy` to apply.

It is deliberately **not** part of continuous deployment. Every environment's SQL resolution depends
on this one endpoint, so redeploying it must be a deliberate act, never a side effect of a branch
deploy or teardown.

### Identity and permissions

**No additional role assignments are required.** The workflow authenticates as
`cams-infrastructure-deploy-main-oidc` through the existing `infrastructure-deploy-main`
environment, and that identity already holds `Contributor` at **subscription** scope. That covers
everything involved: creating the hub VNet, subnet, and Private Endpoint, and writing the A record
into the private DNS zones in `rg-cams-network` and `rg-cams-network-dev`.

A dedicated `sql-hub` identity was considered and rejected: it would need those same permissions
granted from scratch, so it would add a principal without narrowing anything.

Note that the hub writes into **consumer-owned** zones, which inverts "the hub owns its own
lifecycle". That is the deliberate trade for a zero-downtime cutover. The alternative — a third zone
of the same name in the hub RG — cannot be adopted without an outage, because Azure rejects linking
one VNet to two zones sharing a name, so every consumer would have to unlink before it could relink
and would resolve nothing in between.

> [!CAUTION] That rejected third zone **physically exists** in
> `bankruptcy-oversight-support-systems`, left over from when the option was evaluated. It has no
> vnet links and no A record, and nothing writes to it. Linking anything to it would break SQL
> resolution for that VNet, and because Azure enforces one-link-per-vnet-per-zone-**name** it would
> also block linking to the correct zone. Leave it alone; deleting it outright is the cleanest fix
> if someone wants to remove the trap. `_vnet-link-check.sh` already fails loud if a vnet is ever
> found linked into a stray same-named zone, so an accidental link surfaces as a deploy error rather
> than silent misresolution.

Any ad-hoc `az` command against this zone name must therefore RG-qualify with `-g` — there are three
zones with this name in the subscription, and the CLI will not disambiguate for you.

> [!IMPORTANT] What this workflow **does** require is its own federated credential. The repository's
> OIDC subject template is `repo + workflow + environment` (see
> [GitHub Actions OIDC Least Privilege](../architecture/decision-records/GithubActionsOidcLeastPrivilege.md)),
> so the subject names the workflow, not just the environment. A standalone `workflow_dispatch`
> workflow reports its **own** name; only reusable workflows invoked from Continuous Deployment
> report the caller's name. Reusing an environment is therefore not sufficient on its own.

The credential is `gha-deploy-sql-hub` on `cams-infrastructure-deploy-main-oidc`, created by
`ops/scripts/utility/federated-credentials/setup-infrastructure-deploy-federated-credential.sh` when
run with `TARGET=main`. Any future standalone workflow that uses this environment needs its own
credential: add an `upsert_federated_credential` call for it in that script, next to the existing
ones, and re-run the script.

### Migrating a consumer onto the hub

Per consumer, in this order. **The order matters.**

1. Confirm both peering sides report `Connected`, not `Initiated`.
2. **Delete that consumer's own SQL Private Endpoint.**
3. Re-run the hub workflow so the shared endpoint registers the A record.
4. Verify resolution from inside the consumer's VNet before moving on.

Step 2 must precede step 3. Deleting an endpoint deletes its zone-group records, so if the hub
registered while the old endpoint still existed, two zone groups would write the same A record —
recreating the last-delete-wins collision this design removes.

That leaves a window between steps 2 and 3 with no record. It is covered by
`resolutionPolicy: NxDomainRedirect` on the VNet links (`lib/network/vnet-links.bicep`), which makes
Azure fall back to public resolution instead of returning NXDOMAIN. Confirmed available in Azure
Government; requires api-version `2024-06-01` or higher.

The policy only applies to links the template manages. Links skipped via `vnetLinkAlreadyExists`
keep their old setting and need a one-time:

```bash
az network private-dns link vnet update \
  -g <zone-rg> -z privatelink.database.usgovcloudapi.net \
  -n <link-name> --resolution-policy NxDomainRedirect
```

### Branch address allocation

Branch VNets peering to the hub must not overlap, so a branch claims a `/20` from a reserved
`10.128.0.0/12` pool (`ops/scripts/pipeline/_branch-network-pool.sh`). Legacy branches created
before this — anything still on `10.10.0.0/16` — are left alone: they keep working through their
existing path and simply get no hub peering. Re-addressing one is opt-in via
`--allowLegacyVnetReaddress true`, and is only safe when nothing is deployed into its subnets, since
Azure rejects address-space changes on in-use subnets.

## DORA Metrics Storage

A dedicated, Flexion-only storage account holds the weekly DORA Metrics workflow's
(`dora-metrics.yml`) CSV reports so that history outlives GitHub's artifact retention. After the
four report jobs succeed, the workflow's publish job uploads every CSV to
`dora-metrics/runs/<run date>-<run id>/`; if any report job fails, nothing is published for that
run. The account is defined in `ops/cloud-deployment/dora-metrics-storage.bicep`, separate from
`main.bicep`, so it is never deployed to USTP. Shared-key access is disabled; every reader and
writer uses Entra ID (`--auth-mode login`) and needs a Storage Blob Data role on the `dora-metrics`
container. Deleted or overwritten blobs, and a deleted container, stay recoverable for 30 days.

Runs from CAMS-72 (November 2026) on cover the 13 complete calendar weeks before the most recent
Monday 00:00 UTC. Earlier runs covered the 90 days up to the moment of the run, with a partial last
week, so weekly buckets and detail CSVs from the two eras don't line up and the newer ones omit
activity since that Monday.

The week before last is shown on the [DORA Metrics](/operations/dora-metrics.md) page; the most
recent week is left out until its incidents have had time to close and its deployments' change
failures time to show. The site is rebuilt after each weekly run on `main` (Tuesday 01:00 UTC) and
shows the page from the newest scheduled or manually dispatched run that rendered one, so a failed
publish job does not hold it back.

Below the 12-week trend, the page charts every week covered by that run and the runs stored before
it (from Mon 2026-02-09, after the 2026-12-01 backfill), read back from storage, one point per
calendar month so the charts stay readable as history grows. A week counts in the month its Monday
falls in, so the first and latest months can be partial. The stored files keep only each week's
median, so a month's lead time and time to restore are the median of its weeks' medians. The
workflow's history job downloads each stored run's four by-period CSVs (never the detail CSVs, which
hold issue text) with its own identity, which has Storage Blob Data Reader on the container, so it
cannot change or delete the stored runs. A week counts only once it had settled at its run (ended at
least 7 days before). Where several runs cover a week, the current run's numbers are used; for older
weeks, the newest stored run that also covered the week before. A run cannot see deployments from
before its oldest week, so its copy of that week is used only when no other run has the week. Runs
from before the calendar-week change are left out. On `main`, a failed read fails the run without a
page, so the site keeps the previous page; runs off `main` skip the history job and render the page
without the long-term section.

Lead time is measured per pull request merged into `main`, from its earliest commit to the
Continuous Deployment run for its merge (`change-lead-time-by-period.csv`, with people's and
dependency bots' pull requests in separate columns, and `change-lead-time-detail.csv`). Runs stored
before this measure replaced lead time from issue close (`lead-time-by-period.csv`) don't have the
new file, so the long-term trend shows no weeks from them; a backfill restores those weeks. As in
the other reports, a deployment's time is when its Continuous Deployment run started, not when it
finished.

To backfill, run DORA Metrics on `main` from the Actions tab (Run workflow) with a start date: a
Monday written YYYY-MM-DD, for example
`gh workflow run dora-metrics.yml --ref main -f start-date=2026-02-09`. Any other value, or a Monday
less than two weeks before the report end, fails the run. The reports then cover every week from
that Monday, and the run is stored like any other, so the long-term trend uses it from then on. The
headline and the 12-week trend are unchanged, and the run does not post to Slack.

GitHub deletes old workflow runs, so the oldest Continuous Deployment run keeps moving later (on
2026-11-30 it was 2026-01-28 on `main`). The lead time report also reads runs from the 7 days before
the start date. If the runs don't reach back that far, the reports fail and name the oldest run
available instead of reporting the missing weeks as weeks with no deployments; dispatch again with a
later Monday. To check first, this should print a number above 0 (replace the dates with the 8 days
up to your start date):
`gh api "repos/US-Trustee-Program/Bankruptcy-Oversight-Support-Systems/actions/workflows/continuous-deployment.yml/runs?branch=main&created=2026-02-01..2026-02-09" --jq .total_count`.

If a stored CSV can't be read or summarized, every later run on `main` fails the same way until it
is fixed. The error in the Render docs page step names the run folder and file (for example
`2026-11-21-44849948694: mttr-by-period.csv: ...`). Fix or delete that folder's by-period CSV in the
`dora-metrics` container, then re-run DORA Metrics. Deleted blobs can be restored for 30 days.

Once the page from a run is live, the Pages build posts that week's headline values and a link to
the page to the team Slack channel (`SLACK_WEBHOOK_URL`, the channel workflow failure alerts go to).
Only scheduled DORA Metrics runs post: docs pushes, manual Pages runs and dispatched DORA Metrics
runs don't, nor does a build that fell back to an older run's page. A failed Pages build, including
a failed post, alerts that channel and tags the DORA Metrics owner.

### One-time setup

In this order:

1. Create the provisioning workflow's federated credential, `gha-deploy-dora-metrics-storage`, on
   `cams-infrastructure-deploy-main-oidc` by exporting `AZ_MAIN_KV_RG` and running
   `TARGET=main ops/scripts/utility/federated-credentials/setup-infrastructure-deploy-federated-credential.sh`.
   This needs `az` logged in as an Entra admin and `gh` logged in with repo admin. The script also
   re-applies the identity's existing role and Key Vault grants and re-sets its `AZ_CLIENT_ID`
   environment secret, which is safe to repeat.
2. Run **Deploy DORA Metrics Storage** with `mode: what-if`, review, then re-run with
   `mode: deploy`.
3. Add the account name to `kv-ustp-cams` as `AZ-DORA-METRICS-STORAGE-NAME`.
4. Create the empty `dora-metrics` GitHub environment, then export `AZ_DORA_METRICS_STORAGE_NAME`
   (the account name), `AZ_DORA_METRICS_RG` (its resource group), and `AZ_MAIN_KV_RG` (the resource
   group containing `kv-ustp-cams`) and run
   `ops/scripts/utility/federated-credentials/setup-dora-metrics-federated-credential.sh`. It grants
   the publish identity Storage Blob Data Contributor on the container only, plus read access to
   that one Key Vault secret, and sets `AZ_CLIENT_ID` in the environment.
5. Create the empty `dora-metrics-read` GitHub environment with a deployment branch policy that
   allows `main` only, then, with the same three variables exported, run
   `ops/scripts/utility/federated-credentials/setup-dora-metrics-read-federated-credential.sh`. It
   grants the history job's identity Storage Blob Data Reader on the container only, plus read
   access to the same Key Vault secret, and sets `AZ_CLIENT_ID` in that environment. Create the
   environment first: the federated credential's subject doesn't include the branch, so the branch
   policy is what stops other branches from reading the container. If a workflow run reaches the job
   before the environment exists, GitHub creates it with no branch policy.

## CI/CD Pipeline Runtime Variables

?> Note required environment variables and secrets defined in build tool for pipeline execution in
Flexion and **shared** with USTP.

### Common

| Name       | Type (Secret/Variable) | Is Flexion Only? | Description                                                                    |
| ---------- | ---------------------- | ---------------- | ------------------------------------------------------------------------------ |
| APP_NAME   | Variable               |                  | Name used to label resource stack in Azure.                                    |
| DEV_SUFFIX | Variable               | Yes              | Suffix added to label resource stack in Azure for non-main branch deployments. |

### Frontend

| Name                                       | Type (Secret/Variable) | Is Flexion Only? | Description                                                           |
| ------------------------------------------ | ---------------------- | ---------------- | --------------------------------------------------------------------- |
| CAMS_SERVER_HOSTNAME                       | Variable               | ---              | Required for frontend build step.                                     |
| CAMS_BASE_PATH                             | Variable               | ---              | Required for frontend build step.                                     |
| CAMS_SERVER_PORT                           | Variable               | ---              | Required for frontend build step.                                     |
| CAMS_SERVER_PROTOCOL                       | Variable               | ---              | Required for frontend build step.                                     |
| CAMS_LAUNCH_DARKLY_ENV                     | Variable               | ---              | Optional environment indicator for deployed environment               |
| CAMS_INFO_SHA                              | Variable               | ---              | Required for frontend build step. Current commit sha of source        |
| CAMS_LOGIN_PROVIDER_CONFIG                 | Variable               | ---              | json config for authentication provider, (no spaces)                  |
| CAMS_LOGIN_PROVIDER                        | Variable               | ---              | Login Provider var (mock, okta, none)                                 |
| CAMS_APPLICATIONINSIGHTS_CONNECTION_STRING | Secret                 | ---              | Optional for log ingestion to Azure Log Analytics.                    |
| CAMS_FEATURE_FLAG_CLIENT_ID                | Secret                 | ---              | Optional client id to enable LaunchDarkly. (LD_DEVELOPMENT_CLIENT_ID) |
| OKTA_URL                                   | Variable               | ---              | Url for Okta, used within bicep deployment for nginx conf             |

### Azure

| Name                                      | Type (Secret/Variable) | Is Flexion Only? | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------- | ---------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AZURE_SUBSCRIPTION                        | Secret                 | ---              | Azure Subscription ID                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| AZURE_ENVIRONMENT                         | Variable               | Yes              | Specify target Azure cloud environment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| AZ_APP_RG                                 | Secret                 | ---              | Resource group name for all application related infrastructure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| AZURE_RG                                  | Key Vault Secret       | ---              | Resource group for miscellaneous Azure resources. Read from Key Vault as `AZURE-RG`; no longer a GitHub Actions secret.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| AZ_PLAN_TYPE                              | Variable               | ---              | Determine plan type for Azure App Service plans.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| AZ_ACTION_GROUP_NAME                      | Secret                 | ---              | Action Group Name for Azure Alerts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| AZ_NETWORK_RG                             | Secret                 | ---              | Resource Group for networking components                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| AZ_NETWORK_VNET_NAME                      | Variable               | ---              | Virtual Network Name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| AZ_SQL_SERVER_NAME                        | Secret                 | ---              | ---                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| AZ_SQL_IDENTITY_NAME                      | Secret                 | ---              | Name of Azure managed identity with access to SQL Server database. Required if not using SQL Auth                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| AZ_COSMOS_DATABASE_NAME                   | Secret                 | ---              | ---                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| AZ_COSMOS_MONGO_ACCOUNT_NAME              | Secret                 | ---              | ---                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| AZ_COSMOS_ID_NAME                         | Secret                 | ---              | Name of Managed Identity accessing cosmos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| AZ_ANALYTICS_WORKSPACE_ID                 | Secret                 | ---              | Azure resource id of Log Analytics.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| AZ_ACTION_GROUP_NAME                      | Secret                 | Yes              | Action Group Name for alert rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ADMIN-NOTIFICATION-EMAIL                  | Key Vault Secret       | Yes              | Required. Email notified of reconstructed bounced trustee-change notifications. Not fetched or passed through the deploy pipeline -- the dataflows function's bounce-poll (`poll-notification-bounces.ts`) reads it directly and live via a Key Vault app-setting reference, so no redeploy is needed when the secret rotates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| DATAFLOW-FAILURE-NOTICE-SLACK-WEBHOOK-URL | Key Vault Secret       | ---              | Required before deploy. Create in each environment's Key Vault (`kv-ustp-cams-dev`, `kv-ustp-cams`, and the Flexion equivalents) with the incoming-webhook URL for the Slack channel that receives failed-dataflow notices. On Flexion environments a missing secret fails the shared-setup role assignment, which is scoped to the existing secret, and blocks every deploy of that environment. The dataflows function reads it at run time as `DATAFLOW_FAILURE_NOTICE_SLACK_WEBHOOK_URL` through a Key Vault app-setting reference. The API app reads the same setting so the System Configuration screen can warn when the webhook is not configured. If the reference cannot be resolved, the setting holds the literal `@Microsoft.KeyVault(...)` text, the gateway reports `unresolved-reference`, and the notice job logs `Key Vault reference unresolved; no notice sent.` and sends nothing. The URL must be an `https://hooks.slack.com/services/...` URL. |
| DEFAULT-NOTIFICATION-RECIPIENT            | Secret                 | Yes              | Optional fallback email recipient for notifications when no Cosmos routing record matches a case.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### Snyk

| Name                          | Type (Secret/Variable) | Is Flexion Only? | Description                                                                                                                           |
| ----------------------------- | ---------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| SNYK_OAUTH_CLIENT_ID          | Key Vault Secret       | ---              | OAuth client ID for Snyk government instance. Read from Key Vault as `SNYK-OAUTH-CLIENT-ID` (present in `kv-ustp-cams` only).         |
| SNYK_OAUTH_CLIENT_SECRET      | Key Vault Secret       | ---              | OAuth client secret for Snyk government instance. Read from Key Vault as `SNYK-OAUTH-CLIENT-SECRET` (present in `kv-ustp-cams` only). |
| AZ_SECURITY_SCAN_RG           | Secrets                | ---              | Resource group for the security scan storage account                                                                                  |
| AZ_SECURITY_SCAN_STORAGE_NAME | Secrets                | ---              | Storage account name for security scan results (deployed by IaC)                                                                      |

### DORA Metrics

| Name                         | Type (Secret/Variable) | Is Flexion Only? | Description                                                                                                                 |
| ---------------------------- | ---------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| AZ_DORA_METRICS_STORAGE_NAME | Key Vault Secret       | Yes              | Storage account name for DORA metrics reports. Read from Key Vault as `AZ-DORA-METRICS-STORAGE-NAME` (`kv-ustp-cams` only). |

### LaunchDarkly

| Name                     | Type (Secret/Variable) | Is Flexion Only? | Description                            |
| ------------------------ | ---------------------- | ---------------- | -------------------------------------- |
| LD_DEVELOPMENT_CLIENT_ID | Secrets                | ---              | Client ID for LaunchDarkly Environment |

### API Function App

| Name                      | Type (Secret/Variable) | Is Flexion Only? | Description                                                                    |
| ------------------------- | ---------------------- | ---------------- | ------------------------------------------------------------------------------ |
| USTP_ISSUE_COLLECTOR_HASH | Secrets                | ---              | USTP Only parameter used for CSP policy.                                       |
| SLOT_NAME                 | Key Vault Secret       | ---              | Deployment slot name for slot deployments. Read from Key Vault as `SLOT-NAME`. |

### Dataflows Function App

| Name                   | Type (Secret/Variable) | Is Flexion Only? | Description                                                                                                                                            |
| ---------------------- | ---------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CAMS_ENABLED_DATAFLOWS | Variable               | ---              | Sets up which dataflows are active on deployment. Comma-separated list of MODULE_NAME values. See [running.md](../running.md) for available dataflows. |

### Key Vault

| Name                        | Type (Secret/Variable) | Is Flexion Only? | Description                                                                                                 |
| --------------------------- | ---------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------- |
| AZ_KV_APP_CONFIG_NAME       | Secrets                | ---              | Specifies existing Application Configuration KeyVault                                                       |
| AZ_KV_APP_CONFIG_MANAGED_ID | Secrets                | ---              | Used by bicep to provide an existing managed identity access the Application Configuration KeyVault Secrets |
| AZ_KV_APP_CONFIG_RG_NAME    | Secrets                | ---              | Used by bicep to provide scope for the managed identity                                                     |

## Key Vault Secrets

| Secret Name                    | Description                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| ACMS-MSSQL-DATABASE            | Database name for ACMS replication                                                                                              |
| ACMS-MSSQL-ENCRYPT             | A boolean determining whether or not the connection will be encrypted. Set to true if you're on Windows Azure. (default: false) |
| ACMS-MSSQL-HOST                | SQL Server host name                                                                                                            |
| ACMS-MSSQL-PASS                | SQL Server service account password                                                                                             |
| ACMS-MSSQL-TRUST-UNSIGNED-CERT | A boolean, that verifies whether server's identity matches it's certificate's names (default: true)                             |
| ACMS-MSSQL-USER                | SQL Server service account username                                                                                             |
| ADMIN-KEY                      | API key for admin endpoints                                                                                                     |
| CAMS-USER-GROUP-GATEWAY-CONFIG | IDP group API connection key/value pairs (see concrete implementation of identity client)                                       |
| FEATURE-FLAG-SDK-KEY           | Feature flag provider sdk key                                                                                                   |
| MONGO-CONNECTION-STRING        | Cosmos DB Mongo account connection string                                                                                       |
| MSSQL-DATABASE-DXTR            | Database name for DXTR data                                                                                                     |
| MSSQL-ENCRYPT                  | A boolean determining whether or not the connection will be encrypted. Set to true if you're on Windows Azure. (default: false) |
| MSSQL-HOST                     | SQL Server host name                                                                                                            |
| MSSQL-PASS                     | SQL Server service account password                                                                                             |
| MSSQL-TRUST-UNSIGNED-CERT      | A boolean, that verifies whether server's identity matches it's certificate's names (default: true)                             |
| MSSQL-USER                     | SQL Server service account username                                                                                             |

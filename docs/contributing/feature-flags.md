# Feature Flags

## Creating New Flags in Launch Darkly

### Front-end

When creating a new flag for the front end code, be sure to go to:

settings > Client-side SDK availability

and check the box labeled "SDKs using Client-side ID".

If you do not check this box, the flag will not be available to the front end.

## User Context

Both the backend (Node server SDK) and frontend (React client SDK) evaluate flags using a
LaunchDarkly ["user" context](https://docs.launchdarkly.com/sdk/features/user-context) built from
the authenticated user's `CamsUser`. The context shape is identical on both sides because both SDKs
consume the same mapping function, `buildLaunchDarklyContext(user: CamsUser)`, defined once in
`common/src/feature-flags.ts` (see the `LaunchDarklyContext` type there for the exact shape).

| Attribute                | Source                                                          | Notes                                                                                                                               |
| ------------------------ | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `kind`                   | always `'user'`                                                 |                                                                                                                                     |
| `key`                    | `CamsUser.id`                                                   | Equals the Okta `sub` claim — this is what LaunchDarkly targeting rules and segments match against.                                 |
| `name`                   | `CamsUser.name`                                                 |                                                                                                                                     |
| `email`                  | `CamsUser.email`                                                | May be `undefined`.                                                                                                                 |
| `roles`                  | `CamsUser.roles`                                                | e.g. `TrialAttorney`, `TrusteeAdmin`, `SuperUser` — see `common/src/cams/roles.ts` for the full `CamsRole` set. May be `undefined`. |
| `officeGroupDesignators` | `getGroupDesignators(user)` (flattened from `CamsUser.offices`) | Always an array; empty if the user has no offices.                                                                                  |

**Backend:** `getFeatureFlags(config, user?)` in `backend/lib/adapters/utils/feature-flag.ts` sends
`buildLaunchDarklyContext(user)` when a resolved `CamsUser` is available (i.e. for authenticated API
requests, via `applicationContextCreator()`). Dataflow, healthcheck, and mock-oauth2 invocations
have no user session, so they call `getFeatureFlags(config)` with no user and get today's hardcoded
`ANONYMOUS_FEATURE_FLAG_CONTEXT` (also defined in `common/src/feature-flags.ts`) — this keeps their
behavior unchanged.

**Frontend:** `App.tsx` calls the LaunchDarkly client SDK's `identify()` once, on mount, with
`buildLaunchDarklyContext(session.user)`, once a session is available in `LocalStorage`.

### Adding a new targeting rule

Because `key` is the Okta `sub` claim, a targeting rule or segment can be built around specific
users by adding their `key` to a list-based segment. To target by role or office instead of by
individual user, write a targeting rule against the `roles` or `officeGroupDesignators` custom
attributes — no code changes are required to add a new rule for an attribute that's already part of
the context above. If you need a new attribute, add it to `LaunchDarklyContext` and
`buildLaunchDarklyContext()` in `common/src/feature-flags.ts` — that single change is picked up by
both the backend and frontend since they share the same mapping function.

**Example — target by role.** To serve a flag `on` only to super users, add a rule with the
condition `roles` "contains" `SuperUser` serving the `on` variation. **Example — target by office.**
To serve a flag `on` only to users in a given office, add a rule with the condition
`officeGroupDesignators` "contains" that office's ACMS group designator (a short code such as `NY`).
Neither example requires a code change, because `roles` and `officeGroupDesignators` are already
part of the context above.

### Rollout model

Targeting is the mechanism behind a phased rollout: a feature graduates from a small, hand-picked
audience to everyone in stages, so each stage can be validated before widening.

1. Detailees — a small, manually-maintained list of pilot users (see below).
1. Working Group — a broader audience, typically a role- or office-based segment built on the
   `roles` / `officeGroupDesignators` attributes above.
1. All users — the flag's default/fallthrough variation is flipped `on` and the targeting rules are
   retired.

Segment membership is maintained by hand in the LaunchDarkly dashboard today; a future
access-management feature will move Detailees/Working-Group membership management into the CAMS UI.

### Flags that must not use targeting

`cams-role-assignments` must be a global on/off flag: no targeting rules, segments or percentage
rollouts. The backend evaluates it twice per request. Building the session reads the anonymous
evaluation, because the session's roles don't exist yet, and the Permissions endpoint reads the
per-user evaluation. If the two disagree, either sessions ignore the permissions granted on the
Permissions screen, or every Super User gets a 403 from that screen and only the Compass script can
grant access. Turn the flag on or off for everyone in an environment at once.

`trustee-public-office-fax` must also be a global on/off flag. The API reads it for the signed-in
user when a trustee is saved, and the daily digest job reads it anonymously. If the two disagree,
the two emails label the same number differently ("Phone" or "Office Phone"), and a Fax-only change
can appear in one email but not the other.

### Detailees pilot: dashboard configuration

To pilot a flag with a manually-maintained list of users ahead of that feature's broader rollout,
set up a list-based segment and a targeting rule in the LaunchDarkly **GovCloud US** environment:

1. **Create the segment** — Dashboard > your project > GovCloud US environment > Segments > New
   Segment.
   - Name: `Detailees`
   - Type: **List** (a manually-maintained list of context keys, not a rule-based segment)
   - Add each pilot user's context `key` (their Okta `sub` claim — see the User Context table above)
     to the segment's list.
2. **Add a targeting rule to the pilot flag** (e.g. `chapter-eleven-enabled`) — Flag > Targeting
   tab > Add rule.
   - Condition: "context is in segment" > `Detailees`
   - Serve: the `true` (or "on") variation
   - **Ordering:** this rule must be placed _above_ the existing default/fallthrough rule, since
     LaunchDarkly evaluates targeting rules top-to-bottom and stops at the first match — a rule
     placed after the fallthrough would never be reached.
3. **Verify:** a user whose `key` is in the `Detailees` segment list sees the flag's "on" variation;
   a user not in the list falls through to the existing default behavior, unchanged.

Repeat this for any other flag that needs a pilot rollout ahead of its general availability.

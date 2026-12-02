# Trigger examples

One example per trigger kind. Each file is the JSON body an admin sends to create a Capsule trigger
(`POST /api/v1/workspace/triggers`, or `codedaemon triggers add`). Triggers are rows of the workspace, not files the
sync reads: copying these into `.codedaemon/capsules/` does nothing.

| File | Kind | Starts | When |
|------|------|--------|------|
| `github-label.json` | `github` | `bug-fix-regression-test@1.0.0` | the label `codedaemon:fix` is added to an issue of `my-org/my-app` |
| `webhook.json` | `webhook` | `support-reply-draft` (the active version) | your help desk POSTs a ticket to the trigger's URL |
| `cron.json` | `cron` | `weekly-metrics-posthog@1.0.0` | every Monday at 08:00 UTC |

Before you send one, replace:

- `venture` with your project's slug, and for `github-label.json` the `repo` with a repository that project declares;
- the label, the schedule and the fixed `inputs` with your own.

What each field means:

- `capsule` is `<id>` (the version the workspace runs when it fires) or `<id>@<version>` (pinned).
- `inputs` are given on every fire. `config.map` maps a Capsule input to a dotted path in the event: for a label,
  `item.url`, `item.title`, `item.body`, `repo`, `label`; for a webhook, any path in the JSON body you send; for cron,
  `fired_at` and `schedule`. Every required input of the Capsule must be given or mapped.
- `maxPerHour` caps fires per hour (1 to 200, default 20). Past it the trigger pauses itself and opens an Inbox case.
- Cron runs at most once every 15 minutes, in UTC.

A webhook delivery is signed with the secret the factory returns once when the trigger is created:

```
X-CodeDaemon-Timestamp: <unix seconds>
X-CodeDaemon-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">
X-CodeDaemon-Delivery: <your unique event id>   (optional; makes retries idempotent)
```

A timestamp more than five minutes from now is refused.

# CodeDaemon Capsule templates

Ready-to-copy Capsules for CodeDaemon, half for business work and half for code, plus a validator that checks
Capsule files on your machine or in CI before CodeDaemon sees them.

## What a Capsule is

A Capsule is one packaged, versioned unit of work: **task → Capsule → output**. One YAML file says:

- **what it takes**: typed `inputs` (text, string, url, number, date, enum, list, file, repo, issue …);
- **where it runs**: its `environment` (executor, image, network, tools, connectors, time limit) and, for work that is
  not code, an optional `runtime` of exactly pinned npm and PyPI packages installed before the agent runs;
- **who does it**: a `workforce` of roles (at most one planner, executors, exactly one verifier), each with skills and
  a model tier;
- **how**: `steps` in order. A step may narrow its own run (`model`, `network`, `mcp`, `secrets`, `spawn`), run side by
  side with another step and meet it at a `join`, or run another Capsule as a sub-flow (`capsule:` with `with:`);
- **what must hold**: `gates` (a command, a text check, a rubric, synthetic users, sources). A failed gate sends the
  work back with the verdict, the prior output and earlier findings, for at most `retry.max` fix rounds, then stops or
  asks a person;
- **what it leaves**: the `output` (a pull request, a document, a brief, a message draft …), where it goes, the
  evidence beside it, and the `approvals` a person gives first.

CodeDaemon draws the steps and gates as one graph (the Capsule's blueprint) and refuses a file whose graph does not
hold: a node nothing reaches, an input nothing leaves, a loop that never ends.

## The templates

| Business | What it does | Shows |
|----------|--------------|-------|
| [`competitor-brief`](capsules/business/competitor-brief.yaml) | A sourced brief on one competitor | allowlist network narrowed per step, a sources gate, fix rounds |
| [`sales-one-pager`](capsules/business/sales-one-pager.yaml) | A one-page sales sheet against a named competitor | **nested** `competitor-brief`, **runtime** (pptxgenjs) |
| [`weekly-metrics-posthog`](capsules/business/weekly-metrics-posthog.yaml) | Last week's product metrics from PostHog | step `mcp`, `model`, `network`, **runtime** (pandas, csvkit) |
| [`investor-update-letter`](capsules/business/investor-update-letter.yaml) | The monthly investor update | **nested** `weekly-metrics-posthog`, **runtime** (docx) |
| [`landing-hero-copy`](capsules/business/landing-hero-copy.yaml) | Three hero variants for a landing page | a gate right after the outline step |
| [`support-reply-draft`](capsules/business/support-reply-draft.yaml) | A reply draft for one ticket | text checks (length, forbidden words) |
| [`release-notes-digest`](capsules/business/release-notes-digest.yaml) | Customer release notes between two refs | leased tool per step, sections check |
| [`customer-case-study`](capsules/business/customer-case-study.yaml) | A case study from an interview | approved quotes and numbers only |
| [`newsletter-issue`](capsules/business/newsletter-issue.yaml) | One newsletter issue | two steps side by side and a **join** |
| [`meeting-action-items`](capsules/business/meeting-action-items.yaml) | Decisions and actions from a transcript | pattern check |
| [`faq-from-tickets`](capsules/business/faq-from-tickets.yaml) | FAQ entries from a ticket export | file input, **runtime** tools (csvkit, xlsx2csv) |

| Code | What it does | Shows |
|------|--------------|-------|
| [`bug-fix-regression-test`](capsules/code/bug-fix-regression-test.yaml) | A failing test first, then the smallest fix | a gate after the diagnosis, per-gate fix rounds |
| [`dependency-bump`](capsules/code/dependency-bump.yaml) | One dependency to one version | changelog read under a narrowed network |
| [`coverage-raise`](capsules/code/coverage-raise.yaml) | Tests until a path reaches its coverage target | `{{project.coverage}}` gate |
| [`api-endpoint-contract`](capsules/code/api-endpoint-contract.yaml) | An endpoint from its contract, contract test first | plan and staff: two executor roles |
| [`accessibility-fix`](capsules/code/accessibility-fix.yaml) | WCAG 2.2 AA fixes for one page or component | `{{project.a11y}}` gate |
| [`performance-budget-check`](capsules/code/performance-budget-check.yaml) | A pass or fail verdict against the budget | a `check` Capsule that changes nothing |
| [`migration-with-rollback`](capsules/code/migration-with-rollback.yaml) | A migration and its rollback, proven up, down, up | a person approves the merge |
| [`flaky-test-fix`](capsules/code/flaky-test-fix.yaml) | The cause of one flaky test, fixed | no retries, sleeps or skips |
| [`feature-flag-cleanup`](capsules/code/feature-flag-cleanup.yaml) | One rolled-out flag removed | enum input |
| [`lint-rule-rollout`](capsules/code/lint-rule-rollout.yaml) | One lint rule on as an error, every violation fixed | fix rounds on lint |

Business templates never run on an open network: most are `closed`, the rest use an allowlist that their steps narrow
further. Code templates run their gates through the commands your project declares (`{{project.test}}`,
`{{project.lint}}`, `{{project.typecheck}}`, `{{project.build}}`, and a few named in each file's header), so they
assume no stack. Each file's header says what to change before you use it.

[`index.json`](index.json) lists every template (id, name, summary, the templates it runs): CodeDaemon's in-product
public shelf reads it to list and install them as drafts. After adding or renaming a template, run `npm run index`
(`npm run validate` fails while it is stale).

Trigger examples (a GitHub label, a signed webhook, a cron) are in [`examples/triggers`](examples/triggers). Triggers
are created through the API or the CLI, not synced from files.

## Use a template

1. Copy the file into your repository's `.codedaemon/capsules/` folder. The folder is flat: one Capsule per file,
   named after its id.

   ```bash
   mkdir -p .codedaemon/capsules
   cp capsules/business/competitor-brief.yaml .codedaemon/capsules/
   ```

   A template that runs another Capsule says so in its header. Copy that one too (`sales-one-pager` needs
   `competitor-brief`; `investor-update-letter` needs `weekly-metrics-posthog`).

2. Edit what the header asks for: hosts on the allowlists, the connector name in a step's `mcp`, the project commands
   the gates run. To make it yours, change `id` (and the file name with it), `name` and `task_types`.

3. Validate (below), commit and open a pull request.

Rules worth knowing before you edit:

- **The file name is the id.** `competitor-brief.yaml` holds `id: competitor-brief`.
- **Versions are immutable.** Once a version is synced, changing the file without raising `version` is refused.
- **One Capsule per task type.** A task type already taken by a built-in Capsule or another of yours is refused. These
  templates use task types no built-in takes.
- **A built-in's id makes a fork.** A file whose id is a built-in's (for example `bugfix`) is read as a fork of that
  built-in and must take a version of its own.
- **A step narrows, never widens.** A step's `network.allow` must be inside the Capsule's allowlist, and a step cannot
  open a `closed` network.

## Validate

```bash
npx codedaemon-capsules validate                     # .codedaemon/capsules, or the current folder
npx codedaemon-capsules validate path/to/folder a.yaml
npx codedaemon-capsules validate --json              # machine-readable
npx codedaemon-capsules validate --strict            # warnings fail too
```

> Until the package is published, run it from a clone: `npm ci && node bin/codedaemon-capsules.mjs validate <paths>`.

Files given together are validated together, so a step that runs another Capsule is checked against it when both
are given. The exit code is 0 when every file holds, 1 when one does not, 2 on a usage error. On GitHub Actions every
problem is also printed as an annotation on its line.

What it checks offline:

- the shape, against the public JSON Schema;
- the file name and the id; ids and task types unique across the files and against the built-ins;
- the contract's rules across fields: one verifier, roles of steps, what each gate type needs, `{{input.*}}` and
  `{{project.*}}` references, the approvals an output needs (a pull request needs `before-merge`; anything that leaves
  the factory needs `before-effect`), runtime pins;
- the blueprint graph: reachability, no loop on forward edges, every port a node reads left before it, typed ports,
  independent join branches, fix rounds only where a failure sends work back;
- each step's network policy against the Capsule's own environment;
- nested Capsules among the files given: the input mapping and its types, the outputs, no cycle, at most three levels.

What only CodeDaemon can check, because it needs your workspace (the output lists these every time):

- skills from your workspace's own kit, and models against the workspace's allowed models;
- a step's `mcp` connectors, `secrets` and hosts against the workspace's connectors, secrets and web policy;
- nested Capsules that are not among the files given, and Capsules of yours that run a changed one;
- versions the workspace already stores, and task types of your other Capsules;
- agent-type fit and the retriever lint for join branches.

The product vocabulary the validator checks against (skills, supply tools, runtime tools, built-in ids and task
types) is a snapshot in [`schema/vocabulary.json`](schema/vocabulary.json).

## How the sync works

When an admin turns on repository sync in the workspace's settings (repository, branch, folder; the folder defaults
to `.codedaemon/capsules`):

- **On a pull request** into that branch that touches the folder, CodeDaemon's GitHub App runs a check named
  **`CodeDaemon / Capsules`**. It judges every file exactly as the sync after the merge would, against the workspace
  as it is, and annotates each problem on its line. It writes nothing.
- **On a push** to the branch, every file of the folder is judged again and each new version becomes the active one.
  A file that fails is refused alone: that Capsule keeps its last valid version and the other files still apply. The
  refusal is shown in the sync's history and as one Inbox case, closed by the next clean sync.
- **Runs keep their version.** A run started on a version finishes on it; only work that has not started moves to
  the new one.
- **Removing a file does not retire its Capsule.** Retire it in the app.
- **Export.** `GET /api/v1/workspace/capsules/export` returns the workspace's Capsules (with `?builtins=1`, also the
  built-ins it runs, as forks) as these files, to start the folder from what you already have.

## The schema

- Public: <https://app.codedaemon.ai/schemas/capsule.v1.json> (JSON Schema draft 2020-12). It holds the shape only;
  the rules across fields and the graph's are the validator's and the factory's.
- Bundled: [`schema/capsule.v1.json`](schema/capsule.v1.json). Refresh it with `npm run schema:refresh`.
- Editors: every template starts with
  `# yaml-language-server: $schema=https://app.codedaemon.ai/schemas/capsule.v1.json`, which gives completion and shape
  checks in editors that use the YAML language server.

## Develop

```bash
npm ci
npm test                 # node --test, two workers
npm run validate         # every template
npm run schema:refresh   # the bundled schema from the public URL
```

Maintainers with a factory checkout can prove the templates against the factory's own validator and refresh the
vocabulary snapshot:

```bash
FACTORY_DIR=/path/to/factory npm run check:factory
FACTORY_DIR=/path/to/factory npm run vocabulary:refresh
```

The first runs every template, trigger example and test fixture through the factory's validator, and compares the
graph this validator derives with the factory's for every built-in and template.

## License

See [LICENSE](LICENSE).

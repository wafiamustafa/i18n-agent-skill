---
name: i18n-ai-cli
description: Manage JSON i18n locales and i18n-cli.config.json; add, translate, sync, validate, and clean keys or find untranslated UI text in web and server templates. Use bundled dependency-free Node scripts or file-tool workflows when Node is unavailable.
when_to_use: Use for JSON locale maintenance, i18n config, untranslated templates, or Node-less translation work.
tools:
  - Bash
  - Read
  - Edit
  - Write
  - Glob
  - Grep
---

# i18n-ai-cli

## Overview

Use the bundled Node >=18 toolbelt without `npm install`, `npx`, or dependencies in the target project. Treat `defaultLocale` as the source of truth.
Baseline: upstream `i18n-ai-cli` package metadata **1.0.14**, source **337f388**. Confirmation, locale handling, scanners, and providers deliberately differ; do not assume full or future parity.

Resolve `scripts/i18n.mjs` relative to this SKILL.md, not a guessed installation path. For a standard user-level install:

```bash
I18N="$HOME/.qoder/skills/i18n-ai-cli/scripts/i18n.mjs"
node "$I18N" help
```

Locate the script if that path does not exist. Quote paths and globs; consult help or the [flag matrix](references/commands.md#flag-matrix) rather than inventing flags.
If Node is absent or older than 18, use [Without Node](#without-node); never install a runtime, npm package, or Docker image to bypass this requirement.

## Before You Run Anything

- Work from the project root. Read `i18n-cli.config.json` (or the explicit config path) and the affected locale files first.
- Confirm `localesPath`, `defaultLocale`, `supportedLocales`, `keyStyle`, `autoSort`, and `usagePatterns`; use the [schema](references/commands.md#configuration-schema).
- Do not guess missing or malformed config, JSON, or catalog layouts. Resolve ambiguity with the user before writing; `detect` is only a suggestion.
- Back up affected locales and config before bulk mutations. Commit only with explicit user authorization; never stage unrelated work.
- Start mutations with `--dry-run`, review the complete plan, then rerun with `--yes` only within the user's authorized scope.
- Mutation dry runs make no provider calls and do not write locale/config files. Do not combine them with `--report` expecting zero writes: reports write a file.
- Most mutations without `--yes` print a plan and exit 2. **Plain `init` writes without `--yes`**; in CI it requires `--yes` unless dry-running.
- Never print or commit API keys. Let the scripts read environment or `.env` values; confirm the destination before sending catalog content to a provider.
- Key operations touch only `supportedLocales`. `add:lang`/`remove:lang` synchronize that list with files; ordinary key edits must not rewrite config.
- Resolve structural conflicts by hand with user-approved intent; never choose between a scalar path and a nested subtree silently.

## Project Types

Use a directory of `<locale>.json` catalogs at `localesPath`, regardless of stack: JS/TS, Laravel/Lumen JSON, ASP.NET Core JSON localization, Django/Flask/FastAPI JSON, or static sites.
Do not mutate `.resx`, gettext `.po`/`.mo`, PHP array catalogs, YAML, or XLIFF with this tool. Arrange an explicit conversion first; source scanning is independent of catalog format.

## Command Selection

- Setup and inspection: `init`, `detect`, `config`.
- Locale lifecycle: `add:lang`, `remove:lang`.
- Key lifecycle: `add:key`, `update:key`, `remove:key`.
- Structural repair: `validate`.
- Usage cleanup: `clean:unused`; hardcoded UI audit: `check:translations`.
- Read [exact command behavior](references/commands.md#commands) for options and edge cases.

## Safety and Result Review

- `validate` fixes missing/extra/type-mismatched keys, not translation quality. Existing same-type values, including `""` and copied source text, are not refilled.
- `add:lang --from en` only clones content. To fill a new language by translation, create it empty, then validate with a provider.
- Missing or type-mismatched non-string defaults (numbers, booleans, `null`, arrays) are copied verbatim; empty source strings remain empty.
- `--no-translate` avoids providers: new translation slots are `""`; `update:key --sync` preserves other locales' values instead.
- Translation failures can still exit 0: `add:key`/`validate` store `""`; `update:key --sync` preserves prior values. Read warnings and inspect results before claiming success.
- Repair failed empty strings explicitly (for example with `update:key -l`); another `validate` will not refill them. Review placeholders, markup, and ICU messages; see [batching safeguards](references/commands.md#batching-and-token-safety).
- `clean:unused` can delete live keys with stale/narrow patterns. Confirm stack-specific `--files` and `usagePatterns`; review every candidate with `--json` before deleting.
- `check:translations` is heuristic and provider-free. Open reported files before editing and manually review skipped files; use the [scanner dialect matrix](references/commands.md#scanner-dialects-and-details).
- `--json` reports on stdout; `--report <file>` writes a report even though locales stay untouched. Choose a safe output path; reports can contain catalog keys or source snippets.

## Provider Selection

Precedence: explicit `--provider` → resolvable `OPENAI_API_KEY` or configured OpenAI base URL → Google (Cloud if `GOOGLE_API_KEY` resolves, otherwise the unofficial endpoint).

Resolve each key from the shell environment first. If `I18N_CLI_ENV_FILE` is set, use that file instead of automatic `.env` discovery; otherwise search `.env.<mode>.local` → `.env.local` (except test mode) → `.env.<mode>` → `.env`.
Mode precedence: `I18N_CLI_ENV` → `NODE_ENV` → `development`. Use unprefixed names, e.g. `OPENAI_API_KEY`, not `VITE_OPENAI_API_KEY`.

- Require `GOOGLE_API_KEY` for commercial use; the unofficial Google endpoint is personal/non-commercial only.
- For a trusted local server, use `--base-url http://localhost:11434/v1 --model llama3.1`. A remote/self-hosted URL is not inherently local or private.
- A custom endpoint requires `--model` and selects OpenAI unless a provider is explicit. No key is required, but any resolved OpenAI key is sent to that endpoint.
- Use http(s) without embedded credentials. Malformed endpoint settings fail before writes; see [API details](references/commands.md#provider-api-details).

## Recommended Workflows

Use these examples only after the safety checks above. Review between each dry run and apply; choose a provider appropriate to the project.

New project (inspect the suggestion, then confirm the layout):

```bash
node "$I18N" detect
node "$I18N" init --locales-path ./locales --locales en,es,fr --dry-run
node "$I18N" init --locales-path ./locales --locales en,es,fr --yes
```

Populate the default locale before validating. Add an empty language and translate missing keys:

```bash
node "$I18N" add:lang de --dry-run
node "$I18N" add:lang de --yes
node "$I18N" validate --dry-run
node "$I18N" validate --yes --provider openai
```

Audit/repair existing catalogs with the same `validate` pair. For a local model, replace `--provider openai` with `--base-url http://localhost:11434/v1 --model llama3.1`.

Add or re-sync a key (review each plan separately):

```bash
node "$I18N" add:key welcome.message -v "Welcome" --dry-run
node "$I18N" add:key welcome.message -v "Welcome" --yes --provider google
node "$I18N" update:key welcome.message -v "Welcome back" --sync --dry-run
node "$I18N" update:key welcome.message -v "Welcome back" --sync --yes --provider google
```

Audit templates; review the complete unused-key list before cleanup:

```bash
node "$I18N" check:translations --files "resources/views/**/*.blade.php"
node "$I18N" clean:unused --json
node "$I18N" clean:unused --dry-run
node "$I18N" clean:unused --yes
```

Adapt cleanup globs/patterns to the stack; its defaults cover JS/web sources only. For orphan/missing locale files, follow [config drift recovery](references/commands.md#config-drift-recovery).

## Without Node

Use file tools directly; never install a runtime or perform bulk edits without a backup. Follow [Before You Run Anything](#before-you-run-anything) even in this mode.

- Require a valid, understood config/layout before writing; if missing or malformed, stop and resolve it rather than inferring settings from files.
- Treat the default locale as the source of truth; compare keys by dotted path and apply all-locale key additions/removals to every `supportedLocales` entry.
- Preserve `keyStyle`: nested objects or flat dotted keys. Prune parents emptied by nested-key removal.
- Respect `autoSort` (default true), sorting keys at every level; write two-space JSON with a trailing newline and verify it parses.
- Encode strings safely as JSON; preserve non-string defaults, including arrays and `null`, without translating or coercing them.
- Refuse structural conflicts. Mirror locale-file additions/removals in `supportedLocales`, preserving other config fields and their order; do not change config for key edits.
- Translate directly into the target language, not copied source or TODO text. Preserve `{name}`, `{{var}}`, `${name}`, printf tokens, HTML tags/entities, and ICU structure.
- Propose unused-key candidates rather than performing `clean:unused` deletions. Review templates individually instead of claiming to reproduce the scanner.
- Summarize added/removed/updated keys per locale, without dumping values. If compatible Node later becomes available, run `validate --dry-run` as a structural check.

## CI and Exit Codes

```bash
node "$I18N" validate --ci --dry-run    # structural gate, no writes
node "$I18N" check:translations --ci    # hardcoded-text gate
```

With issues, `validate --ci` without `--yes` exits 1 even with `--dry-run`; a clean validation exits 0. Use `--ci --yes` only for authorized repairs.
`check:translations --ci` exits 1 for reported files; skipped files alone do not fail the gate. Other mutations requiring confirmation exit 2 in CI unless applying with `--yes` or dry-running.

| Code | Meaning |
|------|---------|
| 0 | Success, dry run, clean scan, or nothing to do; inspect translation warnings |
| 1 | Error, unsupported runtime, invalid config/JSON, or failed CI check |
| 2 | Plan printed; changes require `--yes` |

With an incompatible Node runtime, commands stop before file access; `help` bypasses that check when it can run. See [error strings](references/commands.md#error-strings) for diagnostics.

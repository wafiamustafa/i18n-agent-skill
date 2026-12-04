# i18n agent skill

A dependency-free [AI agent skill](https://docs.claude.com/en/docs/agents-and-tools/agent-skills) for managing JSON i18n locale files. Bundled Node scripts adapt the [`i18n-ai-cli`](https://www.npmjs.com/package/i18n-ai-cli) workflow — add, translate, sync, validate, clean — without `npm install`, `npx`, or a package in the target project.

The agent reads `SKILL.md` and runs deterministic file operations with `node`. Translation can use OpenAI, Google Cloud, the unofficial Google endpoint, or an OpenAI-compatible server. A trusted local server can keep provider traffic on the machine; a remote custom endpoint does not offer that guarantee.

## Layout

```text
SKILL.md                  authoritative safety, workflows, providers, Node-less fallback, exit codes
references/commands.md    commands, reports, scanner dialects, quality checks, live evaluation
scripts/i18n.mjs          CLI entry point and upstream baseline shown by help
scripts/lib/core.mjs      config, .env resolution, glob, JSON layout, file IO
scripts/lib/translate.mjs provider requests and pre-write translation safeguards
scripts/lib/quality.mjs   structural message checks and review warnings
scripts/lib/scan.mjs      context-aware lexer and dialect heuristics
tests/                    offline suite and explicitly gated live-provider evaluation
```

## Install

The repository is `i18n-agent-skill`; install its folder as **`i18n-ai-cli`**, matching the skill's metadata name.

| Agent | Example installation path |
|-------|---------------------------|
| Qoder Desktop | `~/.qoder/skills/i18n-ai-cli` |
| Claude Code | `~/.claude/skills/i18n-ai-cli` |
| Cursor / Codex CLI / Gemini CLI | A local `i18n-ai-cli` folder referenced from `.cursor/rules`, `AGENTS.md`, or equivalent |

```bash
git clone git@github.com:wafiamustafa/i18n-agent-skill.git "$HOME/.qoder/skills/i18n-ai-cli"
```

For a project-level Qoder install, use `<project>/.qoder/skills/i18n-ai-cli`. Resolve script paths from the installed `SKILL.md`; no package installation is required.

The Markdown and Node scripts are portable across agent hosts, but hosts may ignore optional `when_to_use` or `tools` metadata. Those fields are hints, not a security guarantee. There is no model override; file tools remain listed for the Node-less workflow.

## Requirements

Node.js >=18 with global `fetch`. When compatible Node is unavailable, follow [Without Node](SKILL.md#without-node) with file tools rather than installing a runtime. When the script can run on an incompatible runtime, commands stop before file access; help bypasses the runtime check.

## Quick Start

Read [operational safety](SKILL.md#before-you-run-anything), back up affected locales/config, and run from the target project root. For an existing valid config and populated default locale:

```bash
I18N="$HOME/.qoder/skills/i18n-ai-cli/scripts/i18n.mjs"
node "$I18N" config
node "$I18N" add:lang de --dry-run
# Review the plan before applying:
node "$I18N" add:lang de --yes
node "$I18N" validate --dry-run
# Review the repair plan and provider destination before applying:
node "$I18N" validate --yes --provider openai
# Audit existing values without providers or locale edits:
node "$I18N" check:quality --ci
```

Create new locales empty when they need translation: `--from en` only clones source content, and `validate` leaves existing same-type strings untouched. `check:quality` detects structural message errors and review warnings, not linguistic correctness; CI fails on either, while the default audit exits 0 for findings. See [recommended workflows](SKILL.md#recommended-workflows).

Translation-enabled `add:key`, `update:key --sync`, and `validate` collect all results before any locale write. Provider/message errors exit 1 with locale bytes untouched: no empty error fallback or partial translation success. This is a [provider pre-write gate](references/commands.md#translation-pre-write-gate-and-reports), **not filesystem-atomic writes**; explicit `--no-translate` behavior remains available.

Plain `init` still writes without `--yes` outside CI. Reports always require a new file and never overwrite; **`--report` does not disable mutation** on add/update/validate. See the [command reference](references/commands.md#flag-matrix) for report and confirmation behavior.

## Usage Reference

- [Project types](SKILL.md#project-types) — JSON catalog scope and unsupported formats.
- [Command/flag reference](references/commands.md#flag-matrix) — exact behavior and options.
- [Provider selection](SKILL.md#provider-selection) — credentials, precedence, trusted endpoints, commercial use.
- [API details and batching](references/commands.md#provider-api-details) — request formats, safeguards, retry/concurrency limits.
- [Quality audit](references/commands.md#checkquality) — read-only placeholder, markup, ICU, and copied-source checks; warnings need review.
- [Scanner dialect matrix](references/commands.md#scanner-dialects-and-details) — context-aware lexer plus heuristics, not a complete parser/compiler or runtime analysis.
- [Scanner outputs](references/commands.md#checktranslations) — all findings in JSON/report; `--limit` affects human display only. CI fails on findings, skips, limitations, or no matches.
- [CI and exit codes](SKILL.md#ci-and-exit-codes) — confirmation and check semantics.

## Upstream Baseline and Scope

The verified upstream baseline is [`wafiamustafa/i18n-cli`](https://github.com/wafiamustafa/i18n-cli) with `package.json` version **1.0.14** at source revision [`337f3882b09d2069f2e41606f43775fce990aa2d`](https://github.com/wafiamustafa/i18n-cli/tree/337f3882b09d2069f2e41606f43775fce990aa2d). This records source/package metadata, **not a claim that this commit was published to npm**. The entry script's `UPSTREAM_BASELINE` is displayed by `help` for comparison.

This is an agent-oriented reimplementation, not a promise of full or future parity. Deliberate differences include:

- Noninteractive command flags and agent-facing `detect`/`config`, `--model`, `--base-url`, `--no-translate`, and JSON/report options.
- Config/file synchronization for locale lifecycle operations, preserving unrelated config fields on supported-locale edits.
- Intl-backed language/script/region validation covering a subset of BCP-47, not every valid tag.
- A context-aware lexer with dialect heuristics instead of upstream Babel/htmlparser2 parsing; original source positions and explicit coverage limitations, but no runtime-text coverage.
- Explicit timeout/retry handling, bounded concurrency, provider-specific batching, and shared placeholder/ICU structural safeguards across translated commands; see the reference for the supported subset.
- Copying non-string defaults, including numbers, booleans, `null`, and arrays, rather than sending them for translation.

The npm package remains a separate option for environments where installing it is appropriate. Recheck the source baseline and documented differences deliberately when updating this skill.

## Tests

From the repository or installed skill directory:

```bash
node --test tests/*.test.mjs
```

The default offline suite uses temporary projects and local mocked providers, covering CLI behavior, scanner fixtures, message checks, and provider resilience. Leave `I18N_LIVE_PROVIDER` unset: the live test skips by default while its offline gate tests still run. Use the file glob rather than `node --test tests/`.

[Live Provider Evaluation](references/commands.md#live-provider-evaluation) documents the exact opt-in, credentials, endpoint/model controls, and request budget. Obtain explicit destination/cost approval first; it sends synthetic EN→ES/DE fixtures, never project catalogs. Lexical anchors are smoke checks, not fluency guarantees. **Live evaluation has not been run for these changes**; offline tests do not establish production provider availability or linguistic quality.

## License

See [LICENSE](LICENSE). Provider-use requirements are in [Provider Selection](SKILL.md#provider-selection).

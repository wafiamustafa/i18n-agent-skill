# i18n agent skill

A dependency-free [AI agent skill](https://docs.claude.com/en/docs/agents-and-tools/agent-skills) for managing JSON i18n locale files. Bundled Node scripts adapt the [`i18n-ai-cli`](https://www.npmjs.com/package/i18n-ai-cli) workflow — add, translate, sync, validate, clean — without `npm install`, `npx`, or a package in the target project.

The agent reads `SKILL.md` and runs deterministic file operations with `node`. Translation can use OpenAI, Google Cloud, the unofficial Google endpoint, or an OpenAI-compatible server. A trusted local server can keep provider traffic on the machine; a remote custom endpoint does not offer that guarantee.

## Layout

```text
SKILL.md                  authoritative safety, workflows, provider precedence, fallback, exit codes
references/commands.md    flag matrix, command semantics, scanner dialects, config schema, API details
scripts/i18n.mjs          CLI entry point and upstream baseline shown by help
scripts/lib/core.mjs      config, .env resolution, glob, JSON layout, file IO
scripts/lib/translate.mjs provider requests and translation safeguards
scripts/lib/scan.mjs      heuristic hardcoded-text scanner
tests/                    node --test suite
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
```

Create new locales empty when they need translation: `--from en` only clones source content, and validation leaves existing same-type strings untouched. See [recommended workflows](SKILL.md#recommended-workflows) for setup, key updates, local endpoints, and cleanup.

Important exceptions: plain `init` writes without `--yes` outside CI; `--report` writes a report file even though locales are untouched. See [result review](SKILL.md#safety-and-result-review) for warnings, empty strings, and translation failures that can still exit 0.

## Usage Reference

- [Project types](SKILL.md#project-types) — JSON catalog scope and unsupported formats.
- [Command/flag reference](references/commands.md#flag-matrix) — exact behavior and options.
- [Provider selection](SKILL.md#provider-selection) — credentials, precedence, trusted endpoints, commercial use.
- [API details and batching](references/commands.md#provider-api-details) — request formats, safeguards, retry/concurrency limits.
- [Scanner dialect matrix](references/commands.md#scanner-dialects-and-details) — supported templates and heuristic limits.
- [CI and exit codes](SKILL.md#ci-and-exit-codes) — confirmation and check semantics.

## Upstream Baseline and Scope

The verified upstream baseline is [`wafiamustafa/i18n-cli`](https://github.com/wafiamustafa/i18n-cli) with `package.json` version **1.0.14** at source revision [`337f3882b09d2069f2e41606f43775fce990aa2d`](https://github.com/wafiamustafa/i18n-cli/tree/337f3882b09d2069f2e41606f43775fce990aa2d). This records source/package metadata, **not a claim that this commit was published to npm**. The entry script's `UPSTREAM_BASELINE` is displayed by `help` for comparison.

This is an agent-oriented reimplementation, not a promise of full or future parity. Deliberate differences include:

- Noninteractive command flags and agent-facing `detect`/`config`, `--model`, `--base-url`, `--no-translate`, and JSON/report options.
- Config/file synchronization for locale lifecycle operations, preserving unrelated config fields on supported-locale edits.
- Intl-backed language/script/region validation covering a subset of BCP-47, not every valid tag.
- A standard-library regex/heuristic scanner instead of upstream Babel/htmlparser2 parsing; dialect details and coverage differ.
- Explicit timeout/retry handling, bounded concurrency, and provider-specific validation batching; see the reference for the contract.
- Copying non-string defaults, including numbers, booleans, `null`, and arrays, rather than sending them for translation.

The npm package remains a separate option for environments where installing it is appropriate. Recheck the source baseline and documented differences deliberately when updating this skill.

## Tests

From the repository or installed skill directory:

```bash
node --test tests/*.test.mjs
```

The suite covers CLI behavior, scanner fixtures, config/key synchronization, and provider request/resilience paths. It uses temporary projects and local mocked providers on ephemeral ports. These tests exercise the implemented contract, not production provider availability or translation quality. Environment setup is test isolation, not proof that every possible execution is unable to reach the network. Use the file glob rather than `node --test tests/`.

## License

See [LICENSE](LICENSE). Provider-use requirements are in [Provider Selection](SKILL.md#provider-selection).

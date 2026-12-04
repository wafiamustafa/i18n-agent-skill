# i18n agent skill

A dependency-free [AI agent skill](https://docs.claude.com/en/docs/agents-and-tools/agent-skills) for managing JSON i18n locale files in any project. Bundled Node scripts reproduce the [`i18n-ai-cli`](https://www.npmjs.com/package/i18n-ai-cli) workflow — add, translate, sync, validate, clean — with no `npm install`, no `npx`, and no package added to the target project.

The agent reads `SKILL.md`, runs the scripts with `node`, and gets deterministic file operations instead of hand-editing locale JSON. Translation can run through OpenAI, Google Cloud, the keyless Google endpoint, or a **local OpenAI-compatible server** so nothing is paid and no catalog content passes through the agent's context window.

## Layout

```
SKILL.md                  skill contract: rules, commands, workflows, exit codes
references/commands.md    full flag matrix, provider rules, scanner details, error table
scripts/i18n.mjs          CLI entry point
scripts/lib/core.mjs      config, .env resolution, glob, flatten/nested rebuild, file IO
scripts/lib/translate.mjs OpenAI / Google Cloud / unofficial Google / custom base URL
scripts/lib/scan.mjs      hardcoded-text scanner (HTML, Vue, JSX/TSX, Angular, Razor, Blade, Twig, Django)
tests/                    node --test suite: CLI behavior + provider resilience
```

## Install

Clone into the skill directory of whichever agent you use, then point the agent at `SKILL.md`:

| Agent | Path |
|-------|------|
| Qoder Desktop | `~/.qoder/skills/i18n-agent-skill` |
| Claude Code | `~/.claude/skills/i18n-agent-skill` |
| Cursor / Codex CLI / Gemini CLI | any local path, referenced from `.cursor/rules`, `AGENTS.md`, or equivalent |

Nothing else to install. The content is agent-agnostic: plain markdown plus plain Node.

```bash
git clone git@github.com:wafiamustafa/i18n-agent-skill.git ~/.qoder/skills/i18n-agent-skill
```

## Requirements

Node.js >= 18 (global `fetch`) and nothing else. On a machine without a compatible Node, every command exits 1 before reading or writing anything; `SKILL.md` → *Without Node (agent-native fallback)* tells the agent to perform the same invariants with its own file tools instead of installing a runtime.

## Quick start

Run from the project root that holds `i18n-cli.config.json`:

```bash
I18N="$HOME/.qoder/skills/i18n-agent-skill/scripts/i18n.mjs"

node "$I18N" detect                                    # find existing locale dirs
node "$I18N" init --locales-path ./locales --locales en,es,fr   # config + one empty file each
node "$I18N" add:lang de --from en --yes               # file + supportedLocales in one step
node "$I18N" add:key welcome.title -v "Welcome"
node "$I18N" validate --dry-run && node "$I18N" validate --yes
node "$I18N" check:translations --files "src/**/*.{html,vue,tsx}"
node "$I18N" clean:unused --dry-run
```

Always dry-run first: mutating commands print a plan and exit 2 without `--yes`. Commands only touch locales listed in `supportedLocales`; `init`, `add:lang`, and `remove:lang` keep that list and the files in step (they rewrite only the `supportedLocales` array), and `config` reports any drift.

## Commands

`init` · `detect` · `config` · `add:lang` · `remove:lang` · `add:key` · `update:key` · `remove:key` · `validate` · `clean:unused` · `check:translations` · `help`

Common flags: `-y/--yes`, `--dry-run`, `--ci`, `-f/--force`, `-p/--provider`, `--model`, `--base-url`, `--no-translate`, `--config`.

Output flags: `--json` and `--report <file>` return the complete machine-readable result of `check:translations` and `clean:unused`; on `clean:unused` they are review-only and delete nothing. `--limit <n>` caps the `line: snippet` pointers listed per file (default 5).

Locale codes are BCP-47 tags — `en`, `fil`, `pt-BR`, `zh-Hans`, `sr-Latn-RS`. Unregistered subtags (`en-QQ`) are rejected as likely typos, and your spelling is preserved rather than canonicalised.

## Translation providers

| Setup | How |
|-------|-----|
| OpenAI | `--provider openai` or any resolvable `OPENAI_API_KEY` |
| Google Cloud | `--provider google` with `GOOGLE_API_KEY` |
| No key, no cost | `--provider google` without a key uses the unofficial endpoint (personal, non-commercial use) |
| Local / self-hosted, no key, offline | `--base-url http://localhost:11434/v1 --model llama3.1` (Ollama, LM Studio, llama.cpp, vLLM) |

```bash
node "$I18N" validate --yes --base-url http://localhost:11434/v1 --model llama3.1
```

A custom base URL needs no API key and no `--provider`, and keys are read only from the environment or `.env` files — never passed as flags, never printed.

Requests time out after 30s and retry up to 3 times with exponential backoff (honouring `Retry-After`), with at most 4 translations in flight. A locale that still fails logs a warning and receives the documented fallback instead of aborting the whole run.

## Project types

Works in any stack whose catalogs are `<locale>.json` files: JS/TS, Vue, React, Angular, Laravel/Lumen, ASP.NET Core with JSON localization, Django/Flask/FastAPI with JSON files, static sites. Not supported: `.resx`, gettext `.po`/`.mo`, PHP array catalogs, YAML, XLIFF — convert to JSON first.

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | success, dry run, clean scan, or nothing to do |
| 1 | error (unsupported runtime, bad config/JSON, failed CI check, unknown command) |
| 2 | plan printed, changes need `--yes` |

## Tests

```bash
node --test tests/*.test.mjs
```

39 tests covering CLI behavior (flag parsing, scanning, key sync, exit codes, locale validation) and provider resilience (retries, backoff, concurrency cap, unreachable endpoint). Each test builds a temporary project and the provider tests serve from a local HTTP server on an ephemeral port; `OPENAI_API_KEY`, `GOOGLE_API_KEY`, and `OPENAI_BASE_URL` are stripped from the environment so no suite can reach a real endpoint. Pass the glob, not the directory: `node --test tests/` fails to resolve on Node 25.

## Relationship to the npm package

This skill is a self-contained reimplementation of `i18n-ai-cli`'s behavior for agent use; the package remains the option for developer machines and CI where installing a dependency is acceptable. Provider selection, config semantics, and command behavior are kept aligned with the package.

## License

See [LICENSE](LICENSE). The unofficial Google Translate path is limited to personal, non-commercial use; commercial use requires a Google Cloud API key.

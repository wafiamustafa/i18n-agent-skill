---
name: i18n-ai-cli
description: Manage JSON i18n locale files in any project with zero dependencies — bundled Node scripts replicate the i18n-ai-cli workflow without installing the npm package, and the same rules let an agent edit locales directly when Node 18+ is unavailable. Use when working with locale files (en.json, de.json), i18n-cli.config.json, or hardcoded UI text: add/remove locales and keys, translate or sync values via OpenAI, Google, or a local OpenAI-compatible server (Ollama, LM Studio), validate and auto-correct missing/extra/type-mismatched keys, remove unused keys, or find untranslated text in HTML/Vue/JSX/TSX, Razor, Blade, Twig, or Django/Jinja templates. Triggers include "missing translations", "translate all locales", "sync translations", "validate locale files", "find untranslated text", "clean unused i18n keys", "no Node installed".
---

# i18n-ai-cli

## Overview

This skill ships a self-contained Node (>=18) toolbelt that reproduces the `i18n-ai-cli` behavior using only the standard library: no `npm install`, no `npx`, no package in the target project. The configured default locale is the source of truth; every other locale is compared against it.

The toolbelt lives next to this file at `scripts/i18n.mjs` (helpers in `scripts/lib/`). Resolve that path relative to the directory containing this SKILL.md — do not assume a fixed install location. Invoke it with `node`, from the project root:

```bash
# The skill folder name varies by install: user-level is
# ~/.qoder/skills/<skill-name>, project-level is <project>/.qoder/skills/<skill-name>.
I18N="$HOME/.qoder/skills/i18n-agent-skill/scripts/i18n.mjs"
node "$I18N" help
```

If that path does not exist, locate the script before running anything (`ls` the skill directory, or search for `i18n.mjs`); never guess a second path. Quote the script path and globs. Run `node "$I18N" help` if a flag is unclear; never invent flags.

Node is the only requirement — never `npm install`, `npx`, or add a package to the target project. If `node` is missing or older than 18, the scripts print a runtime error and stop; use the **Without Node** fallback further down instead of installing something.

## Before You Run Anything

- Work from the project root containing `i18n-cli.config.json`. Exceptions: `init` and `detect` create/derive it; `check:translations` works without one.
- Read `i18n-cli.config.json` first: `localesPath`, `defaultLocale`, `supportedLocales`, `keyStyle`, `autoSort`, `usagePatterns`.
- Always start mutating commands with `--dry-run`, review the printed plan, then rerun with `--yes`.
- `--dry-run` writes nothing and makes no provider calls — no network, no cost.
- Without `--yes` (and without `--dry-run`), commands that change files print the plan and exit with code 2.
- Commit or back up the locale directory before the first bulk mutation (e.g. `git add -A && git commit` or copy `locales/`).
- Never print, echo, or commit API keys. Let the scripts read them from the environment or `.env` files.
- The scripts only touch files listed in `supportedLocales`. `init`, `add:lang`, and `remove:lang` keep that list and the files in step (they rewrite only the `supportedLocales` array); no other command writes the config.

## Configuration

`i18n-cli.config.json` in the project root:

```json
{
  "localesPath": "./locales",
  "defaultLocale": "en",
  "supportedLocales": ["en", "es", "fr"],
  "keyStyle": "nested",
  "usagePatterns": ["t\\(['\"](?<key>.*?)['\"]\\)"],
  "autoSort": true
}
```

| Field | Meaning |
|-------|---------|
| `localesPath` | Directory holding `<locale>.json` files |
| `defaultLocale` | Source locale; must appear in `supportedLocales` |
| `supportedLocales` | Locales the scripts read/write; no duplicates |
| `keyStyle` | `nested` (default) or `flat` output |
| `usagePatterns` | Regexes with a capturing group (named `key` or first group) for `clean:unused` |
| `autoSort` | Sort keys alphabetically on write (default `true`) |

Validation rules: `localesPath` non-empty; `defaultLocale` in `supportedLocales`; each pattern compiles and has a capture group. Files are written with 2-space indentation and a trailing newline.

### Project Types

Every mutating command works on one catalog format: a directory of `<locale>.json` files named by `localesPath`. The language of the project does not matter as long as you can point `localesPath` at JSON catalogs (JS/TS web apps, Laravel/Lumen JSON catalogs, ASP.NET Core with JSON localization, Django/Flask/FastAPI with JSON files, static sites).

Not supported: `.resx`, gettext `.po`/`.mo`, PHP array catalogs (`lang/en/messages.php`), YAML catalogs, XLIFF. Convert those to `<locale>.json` first. `check:translations` still scans the source files of any supported stack regardless of catalog format.

## Commands

| Command | Purpose | Notable flags |
|---------|---------|---------------|
| `init` | Create config + default locale file | `--locales-path`, `--default-locale`, `--locales a,b`, `--key-style`, `--usage-patterns '<json>'`, `--no-auto-sort`, `-f` overwrite |
| `detect` | Suggest config from existing locale dirs | `--config` |
| `config` | Show resolved config, file status, provider | `--config` |
| `add:lang <lang>` | Create `<lang>.json` and list it | `--from <locale>` clone |
| `remove:lang <lang>` | Delete locale file and unlist it | blocks default locale |
| `add:key <key>` | Add key to all locales, translating the value | `-v <text>`, `-p`, `--no-translate` |
| `update:key <key>` | Update a key | `-v`, `-l <locale>` (as-is), `-s/--sync`, `-p`, `--no-translate` |
| `remove:key <key>` | Remove key from all locales | — |
| `validate` | Report/fix missing, extra, type-mismatched keys | `-p`, `--no-translate` |
| `clean:unused` | Remove keys not found by the usage scan | `--files <glob>`, `--json`, `--report <file>` |
| `check:translations` | List files with hardcoded UI text (read-only) | `--files <glob>`, `--ci`, `--limit <n>`, `--json`, `--report <file>` |

Common flags: `-y/--yes` apply, `--dry-run` plan only, `--ci` fail instead of prompting, `-p/--provider google|openai`, `--model <name>` (OpenAI, default `gpt-3.5-turbo`), `--base-url <url>` (OpenAI-compatible endpoint; implies `openai`), `--config <path>` (or `I18N_CLI_CONFIG`). Two parsing rules that bite: a value starting with `-` needs `--value="-5 items"`, and a value flag must come last when clustering short flags (`-yv "text"` works, `-vy "text"` fails).

### Behavior That Matters

- The entry script checks the runtime first: without Node >= 18 (global `fetch`) every command exits 1 before reading or writing anything, while `help` still prints. Do not install Node, npm packages, or a Docker image to get past it — use the **Without Node** fallback.
- `init` is non-interactive: it uses flags/defaults (`./locales`, `en`, `nested`, default patterns, `autoSort: true`), creates the locales dir and an empty `{}` file for **every** locale it lists, leaves existing locale files untouched, and refuses to overwrite the config without `-f`.
- `add:lang <lang>` creates `<lang>.json` and appends the code to `supportedLocales` in one step; when the code is already listed but its file is missing it just writes the file. It fails only when the file already exists, or when `<lang>` is not a valid BCP-47 tag — `en`, `fil`, `pt-BR`, `zh-Hans`, `sr-Latn-RS` are accepted, an unregistered subtag (`en-QQ`, `zh-Hanx`) is rejected as a typo, and your spelling is preserved rather than canonicalised. `remove:lang` deletes the file and drops the code from the list, so an orphan file or a listed-but-missing locale can both be cleaned up.
- `add:key` writes the `-v <text>` value verbatim to the default locale and a translation to every other locale. A failed translation logs a warning and stores `""`. Rejects existing keys (use `update:key`) and structural conflicts.
- `update:key` targets the default locale unless `-l` or `-s`. `-l` writes one locale as-is; `-s` translates the new value to all other locales (`-l` wins if both are given). Fails if the key is absent in the locales it would update.
- `validate` compares each non-default locale to the default: missing keys are added **translated from the default locale's value**, extra keys deleted, type-mismatched values re-translated. A non-string source value (number, boolean, `null`) is copied verbatim instead — it needs no translation and copying keeps the type — and an empty source stays `""`. Translation failures fall back to `""` with a warning.
- `clean:unused` deletes keys absent from the source scan (default glob `src/**/*.{ts,tsx,js,jsx,html}`, which suits JS/web projects only). For PHP, .NET, or Python layouts pass `--files` explicitly (e.g. `resources/views/**/*.blade.php`, `Views/**/*.cshtml`) and set `usagePatterns` to match that stack's calls (e.g. `__\\(['"](?<key>.*?)['"]\\)` for Laravel, `@Localizer\\["(?<key>.*?)"\\]` for Razor) — an empty or non-matching pattern set makes every key look unused. Stale or narrow `usagePatterns` cause data loss — always dry-run and review the key list. A `--files` glob that matches no files fails (exit 1) instead of reporting every key as unused. The plan lists only the first 20 keys, so on a large catalog run `clean:unused --report <file>` (or `--json`) first: those modes print every unused key and delete nothing, then rerun with `--yes` to apply.
- `check:translations` is static and provider-free. Default glob `**/*.{html,htm,vue,cshtml,twig,jinja,jinja2,j2,jsx,tsx,js,ts,blade.php}` (ignores `node_modules`, `dist`, `build`, `out`, `coverage`, `vendor`, `obj`, `bin`, `target`, `Pods`, `.venv`, `venv`, `__pycache__`, `.git`, `.next`, `.nuxt`, `.output`, `.svelte-kit`, `.angular`, `.turbo`, `.cache`, `.parcel-cache`, `.gradle`). Works without a config; with one, its `usagePatterns` are applied in addition to the built-in recognition. Checks rendered text plus `title`, `alt`, `placeholder`, `aria-label`, `aria-description`, `label`, and button input values; respects translation expressions (`t()`, `$t()`, Angular pipes/directives, Vue `v-t`/`i18n-t`, React `Trans`/`FormattedMessage`) and `i18n-<attr>` exemptions. Server-side templates are preprocessed first: Razor `.cshtml` (`@Localizer[...]`, directives, code blocks), Blade `*.blade.php` (`{{ __('key') }}`, `@lang`, `@php`), Twig `.twig` (`|trans`, `{% trans %}`), and Django/Jinja `{% trans %}`/`{% blocktrans %}` in `.html`/`.htm`/`.jinja`/`.j2`. Blazor `.razor` components and plain `.php` files (non-Blade) are not scanned. Each reported file comes with up to `--limit` (default 5) `line: snippet` pointers — these are best-effort, so open the file to confirm before editing. Output is capped at 100 files; use `--json` or `--report <file>` for the complete, machine-readable list. A file that cannot be read or parsed (e.g. a Vue SFC with `lang="pug"`) is listed under `Skipped` and the scan continues — review those by hand.
- `detect` only probes common JS/web locale directories (`locales`, `src/locales`, `src/assets/i18n`, `src/i18n`, `public/locales`, `assets/i18n`, `translations`, `src/translations`, `i18n`). For any other catalog layout (`lang/`, `Resources/`, `locale/`, `wwwroot/locales`) run `init --locales-path <dir>` directly. Only `<name>.json` files whose name passes the same BCP-47 check as `add:lang` are treated as locales, so `detect` never suggests a code `add:lang` would refuse.
- Structural conflicts (a key path being both a value and an object) are rejected; resolve them by hand.
- Invalid JSON cannot be auto-fixed — read the error, fix the file, rerun.
- `--no-translate` skips all provider calls and fills new values with `""`; useful offline or when you plan to translate manually.

## Provider Selection

Precedence: explicit `--provider` → `OPENAI_API_KEY` or a configured base URL → Google (Cloud Translation if `GOOGLE_API_KEY` is resolvable, otherwise the free unofficial endpoint).

Key resolution order (each key independently): shell environment → `I18N_CLI_ENV_FILE` (if set) → `.env.<mode>.local` → `.env.local` (skipped when mode is `test`) → `.env.<mode>` → `.env`, where mode is `I18N_CLI_ENV` → `NODE_ENV` → `development`. Keys must be unprefixed (`OPENAI_API_KEY`, not `VITE_OPENAI_API_KEY`).

The unofficial Google endpoint is for personal, non-commercial use. For commercial use, require `GOOGLE_API_KEY`.

### Local and Self-Hosted Endpoints

`--base-url <url>` (or `OPENAI_BASE_URL`) points the OpenAI translator at any OpenAI-compatible server — Ollama (`http://localhost:11434/v1`), LM Studio, llama.cpp server, vLLM — so translation costs nothing and never leaves the machine:

```bash
node "$I18N" validate --yes --base-url http://localhost:11434/v1 --model llama3.1
```

- The URL must be http(s) and must not embed credentials; the key stays in `OPENAI_API_KEY`. Trailing slashes are ignored, and `/chat/completions` is appended unless the URL already ends with it.
- **No key required:** with a base URL set and no `OPENAI_API_KEY` resolvable, no `Authorization` header is sent. If a key does resolve it is still sent, which is what authenticated proxies expect.
- **`--model` is required** with a custom endpoint (no default model is assumed), and using a base URL without `--provider` selects `openai` automatically.
- A malformed endpoint (bad URL, credentials, missing `--model`) fails with exit 1 before anything is written; `--dry-run` never contacts the endpoint.
- A server that is unreachable or returns an error is a **warning, not a failure**: `add:key`/`validate` store `""`, `update:key --sync` keeps the old value, and the command still exits 0. Read the `⚠ Failed to translate` lines before telling the user the locales are in sync, then rerun or fix the empty values.
- Requests time out after 30s and are retried up to 3 attempts (with backoff, honouring `Retry-After`) on timeouts, network errors and 429/5xx, so a hung server cannot stall a run forever. Translation runs 4 requests at a time; expect `failed after 3 attempts` in a warning when an endpoint is genuinely down.

## Without Node (agent-native fallback)

Use this when `node` is unavailable or older than 18 — typically on a machine where the agent, not a developer, is doing the i18n work. You are the runtime: apply the documented semantics yourself with your file tools, following the same invariants the scripts enforce. Never install a runtime to avoid this path, and never do bulk edits without a backup.

Before writing anything:

- Read `i18n-cli.config.json`; if it is missing, ask for `localesPath`/`defaultLocale`/`supportedLocales` rather than guessing. Back up the locale directory (`git commit` or copy it) before a bulk change.
- Treat `defaultLocale` as the source of truth; every other locale is aligned to its key set, compared by dotted path (`welcome.title`).

Rules that must hold after your edits:

- Touch only `<locale>.json` files listed in `supportedLocales`; add/remove keys in **all** of them so key sets stay identical.
- When deleting a nested key, drop parent objects that become empty — that is what `remove:key` does.
- Keep `keyStyle`: `nested` writes objects (`{"welcome":{"title":"…"}}`), `flat` writes dotted keys (`"welcome.title"`). Preserve it even when the config is absent — match the existing file.
- Keep `autoSort` (default `true`): sort keys alphabetically at every level.
- Write 2-space indentation and a trailing newline; keep values as JSON strings, never raw inserts, and re-read the file to confirm it parses.
- A key path must not be both an object and a value (the scripts call this a structural conflict and refuse it) — stop and ask instead of choosing one.
- When you add or remove a `<locale>.json` file, mirror it in `supportedLocales` — append or drop exactly that code, keep every other field and its order, and use 2-space JSON with a trailing newline. Never change the config while editing keys.
- Preserve placeholders and markup exactly (`{name}`, `{{var}}`, `%s`, `%1$d`, `<b>`, `&nbsp;`) and keep translations in the target language — no copied source strings, no `TODO` text.
- Report what you changed as a short summary per locale (keys added/removed/updated), the way `validate` would, rather than dumping values.

What to skip in this mode: `clean:unused` (deleting keys needs the exact `usagePatterns` scan — propose candidates instead of removing them), and `check:translations` (its per-dialect preprocessing is the one thing not worth hand-reproducing; review changed templates file by file and say so). Provider calls do not apply — you translate directly.

## Recommended Workflows

Audit and repair locale files:

```bash
node "$I18N" validate --dry-run
node "$I18N" validate --yes --provider openai
```

Same repair with a local model — no API key, nothing leaves the machine:

```bash
node "$I18N" validate --yes --base-url http://localhost:11434/v1 --model llama3.1
```

Add a key everywhere:

```bash
node "$I18N" add:key welcome.message -v "Welcome to our app"
```

Update and re-sync a key:

```bash
node "$I18N" update:key welcome.message -v "Welcome back" --sync --provider google
```

Add a locale, then fill it (`add:lang` writes the file and updates `supportedLocales` together):

```bash
node "$I18N" add:lang es --from en --yes
node "$I18N" validate --yes --no-translate   # or with a provider to translate
```

New project setup:

```bash
node "$I18N" detect                 # inspect suggested config
node "$I18N" init --locales-path ./locales --locales en,es,fr
```

Find hardcoded UI text:

```bash
node "$I18N" check:translations --files "src/**/*.{html,vue,tsx,ts}"
node "$I18N" check:translations --files "resources/views/**/*.blade.php"
```

Remove dead keys safely:

```bash
node "$I18N" clean:unused --dry-run
node "$I18N" clean:unused --yes
```

## CI Usage

```bash
node "$I18N" validate --ci --dry-run    # report; exit 1 when issues exist, no writes
node "$I18N" validate --ci --yes        # apply fixes
node "$I18N" check:translations --ci    # exit 1 when any file is reported
```

`validate --ci` without `--yes` fails with exit 1 (writes nothing even with `--dry-run`). Other commands needing confirmation in `--ci` mode exit 2; add `--yes` to apply.

## Exit Codes

| Code | Meaning |
|------|---------|
| 0 | Success, dry run, clean scan, or nothing to do |
| 1 | Error (unsupported runtime, bad config/JSON, failed CI check, unknown command) |
| 2 | Plan printed, changes need `--yes` |

## Reference

- `references/commands.md` — full flag matrix, exact command semantics, config schema, provider and base-URL rules, scanner details, error messages. Read when a flag or edge case is unclear.
- `tests/*.test.mjs` — regression suite for the scripts (`node --test tests/*.test.mjs` from the skill directory). Not needed for i18n work; run it after editing anything under `scripts/`. Tests strip provider keys and use a local HTTP server, so they make no real API calls.

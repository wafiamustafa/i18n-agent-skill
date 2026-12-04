# i18n toolbelt — Command Reference

Self-contained replacement for the `i18n-ai-cli` npm package. Entry point: `scripts/i18n.mjs` next to `SKILL.md`. Requires Node >= 18 (global `fetch`). No dependencies, no install step. Every command except `help` checks the runtime first and exits 1 with `Node 18 or newer ... required` before touching files when that check fails — see "Without Node" under Manual Fallbacks.

```bash
I18N="$HOME/.qoder/skills/i18n-agent-skill/scripts/i18n.mjs"   # folder name varies by install
node "$I18N" <command> [arguments] [flags]
```

All examples assume the project root containing `i18n-cli.config.json`. The config path can be overridden with `--config <path>` or `I18N_CLI_CONFIG`.

## Global Options

| Flag | Effect |
|------|--------|
| `-y, --yes` | Apply changes |
| `--dry-run` | Print the plan; no file writes and no provider calls |
| `--ci` | Non-interactive CI mode; commands that need confirmation fail |
| `-f, --force` | Overwrite an existing config (`init` only) |
| `-p, --provider <name>` | `google` or `openai` |
| `--model <name>` | OpenAI model, default `gpt-3.5-turbo` (required with `--base-url`) |
| `--base-url <url>` | OpenAI-compatible endpoint; also reads `OPENAI_BASE_URL` |
| `--no-translate` | Skip providers; write `""` for values that would be translated |
| `--json` | Machine-readable report on stdout (`clean:unused`, `check:translations`); review-only, mutates nothing |
| `--report <file>` | Write the same complete report to a path instead of stdout; review-only |
| `--limit <n>` | `check:translations` only: `line: snippet` pointers per file, default 5 |
| `--config <path>` | Config file path |

Notes:
- Without `--dry-run` and without `--yes`, a mutating command prints its plan and exits 2 with `Confirmation required: Review the plan above, then re-run with --yes to apply.`
- `--dry-run` returns before any translator is created, so it is safe offline and free of API usage.
- Errors print as `Error: <message>` and exit 1.
- Boolean flags reject `=value`; positional keys may contain dots. Quote globs and values.
- A value that starts with `-` needs the inline form (`--value="-5 items"`); a bare `--value -5` is only accepted when the token is not itself a recognisable flag. Clustered short flags must end with the value flag: `-yv "<text>"` works, `-vy "<text>"` fails rather than silently storing `true`.

## Commands

### init

```bash
node "$I18N" init [--locales-path ./locales] [--default-locale en] \
  [--locales en,de] [--key-style flat|nested] \
  [--usage-patterns '["t\\(['\''"](?<key>.*?)['\''"]\\)"]'] [--no-auto-sort] [-f]
```

- Non-interactive; uses flags and defaults: `./locales`, `en`, `nested`, default usage patterns, `autoSort: true`.
- Writes `i18n-cli.config.json`, creates the locales directory, and creates one `<locale>.json` containing `{}` for every locale it lists (default first). Existing locale files are never overwritten; the plan says how many are created and how many are left alone.
- Refuses to overwrite an existing config without `--force`.
- `defaultLocale` is prepended to `--locales` if missing.
- Respects `--dry-run` (prints the config and the file plan, writes nothing). Unlike the other mutating commands, plain `init` applies without `--yes`; `--ci` still requires it.

### detect

```bash
node "$I18N" detect [--config <path>]
```

- If a config exists, prints its resolved contents.
- Otherwise scans common directories (`locales`, `src/locales`, `src/assets/i18n`, `src/i18n`, `public/locales`, `assets/i18n`, `translations`, `src/translations`, `i18n`), picks the one with the most `<locale>.json` files, and suggests a config plus the exact `init` command. Read-only. Only filenames that pass the same BCP-47 check as `add:lang` count as locale files.
- Non-JS layouts (`lang/`, `Resources/`, `locale/`, `wwwroot/locales`) are not probed; run `init --locales-path <dir>` directly for those.

## Project Types

Mutating commands need one catalog format: a directory of `<locale>.json` files at `localesPath`. The stack is irrelevant as long as the catalogs are JSON (JS/TS apps, Laravel/Lumen JSON catalogs, ASP.NET Core with JSON localization, Django/Flask/FastAPI with JSON files, static sites). `.resx`, gettext `.po`/`.mo`, PHP array catalogs (`lang/en/messages.php`), YAML, and XLIFF are not supported — convert to `<locale>.json` first. `check:translations` scans source files of any supported stack regardless of catalog format.

### config

```bash
node "$I18N" config
```

- Prints the resolved config, a ✔/✘ status line per supported locale, and the default provider label (`openai (custom endpoint <url>)` when a base URL is set). Read-only.
- Drift lines, printed only when they apply: `Ignored files in <localesPath> (not in supportedLocales): <files>` for orphan JSON files, and a hint to recreate listed locales that have no file. Exit code stays 0.

### add:lang

```bash
node "$I18N" add:lang <lang> [--from <locale>]
```

- Validates `<lang>` as a BCP-47 tag: 2–3 letter language, optional 4-letter script, optional 2-letter or 3-digit region. So `en`, `fil`, `pt-BR`, `zh-Hans`, and `sr-Latn-RS` are all accepted, while a malformed tag (`english`, `pt_BR`) or an unregistered subtag (`en-QQ`, `zh-Hanx`) is rejected as a likely typo.
- Your spelling is kept as-is for the filename and the config entry — `pt-br` is not rewritten to `pt-BR`, even though `Intl` would canonicalise it.
- `detect` uses the same check on `<localesPath>/*.json` filenames, so it never suggests a locale that `add:lang` would refuse.
- Creates `<localesPath>/<lang>.json` and, when the code is not listed yet, appends it to `supportedLocales` in the config. Both happen in one `--yes` run.
- If the code is already listed but the file is missing (e.g. `init --locales` output was hand-edited, or a file was deleted), only the file is written and the config is left byte-identical.
- With `--from <locale>`, clones that locale's content (the base file must exist); otherwise `{}`.
- Fails when `<lang>.json` already exists. If the config write fails after the file is created, the new file is removed again so config and files never disagree.
- Rewriting the config re-serialises it with 2-space indentation and a trailing newline: existing keys and unrecognised fields keep their place and value, but a config formatted differently is reformatted. Same for `remove:lang`.

### remove:lang

```bash
node "$I18N" remove:lang <lang>
```

- Deletes `<localesPath>/<lang>.json` and removes the code from `supportedLocales`.
- Blocks deleting `defaultLocale`, and fails when the locale is neither listed nor present as a file.
- Also usable for cleanup: an orphan file not in `supportedLocales` is deleted (config untouched), and a listed locale whose file is already gone is just unlisted.
- The config is rewritten before the file is deleted, so a failed write leaves the locale intact.

### add:key

```bash
node "$I18N" add:key <key> -v "<value>" [-p <provider>] [--model <name>] [--base-url <url>] [--no-translate]
```

- Adds the key to every supported locale. The default locale gets `--value` verbatim; other locales get a translation of it.
- Failed translations log `⚠ Failed to translate to "<locale>": <message>` and store `""`.
- Rejects keys that exist in any locale (use `update:key`) and structural conflicts.

### update:key

```bash
node "$I18N" update:key <key> -v "<value>" [-l <locale>] [-s] [-p <provider>] [--model <name>] [--base-url <url>] [--no-translate]
```

- Without `-l`/`-s`: updates the default locale only.
- `-l, --locale <locale>`: writes the value as-is to that locale only.
- `-s, --sync`: translates the new value into all other locales (uses `sourceLocale` = target locale). On translation failure the existing value is kept with a warning.
- If both `-l` and `-s` are given, `--locale` wins and a warning is printed.
- Fails when the key is absent in any locale it would update.

### remove:key

```bash
node "$I18N" remove:key <key>
```

- Removes the key from every locale that contains it; empty parent objects are pruned in nested mode.
- Fails when no locale contains the key.

### validate

```bash
node "$I18N" validate [-p <provider>] [--model <name>] [--base-url <url>] [--no-translate]
```

Compares every non-default locale against the default locale:

| Issue | Detection | Fix |
|-------|-----------|-----|
| Missing key | In default, absent in target | Added with a translation of the default locale's value; `""` if the source is empty or translation fails |
| Extra key | In target, absent in default | Deleted |
| Type mismatch | Same key, different `typeof` | Re-translated from the default value, same fallback |

- A non-string default value (number, boolean, `null`) is copied verbatim instead of translated: no provider call, and the target ends up with the same `typeof` as the default.
- Prints a per-locale report (first 10 items per category) and a fix plan with the provider label.
- `--dry-run`: report and plan only, exit 0.
- `--ci` without `--yes`: report and plan, then exit 1 (even with `--dry-run`). This is the CI gate.
- Without `--yes`: exit 2 asking for confirmation.
- `--yes`: performs translations and rewrites affected locale files.
- Invalid JSON cannot be auto-fixed; the read fails with an error.

### clean:unused

```bash
node "$I18N" clean:unused [--files <glob>]
```

- Scans files (default `src/**/*.{ts,tsx,js,jsx,html}`) with the config's `usagePatterns` (global regexes; key comes from a named `key` group or the first capture group).
- Keys present in the default locale but never matched are unused; prints up to 20 plus a count, then removes them from all locales after confirmation.
- Fails when `usagePatterns` is empty.
- Fails when the `--files` glob matches no files, in every mode including `--json`/`--report`: an empty scan would mark the whole catalog unused.
- Data-loss risk: stale or narrow patterns mark live keys as unused. Always `--dry-run` first.
- A source file that cannot be read aborts the whole run (exit 1) rather than being skipped: keys used only in that file would otherwise look unused and get deleted. `check:translations` skips and reports such files instead, since it only reports.
- Human output lists only the first 20 unused keys, so review the complete list with `--json` (stdout) or `--report <file>` before deleting. Both are review-only: they print or write `{ scannedFiles, usedKeys, unusedKeys, removeFrom }` and remove nothing, then rerun with `--yes` to apply.
- The default glob fits JS/web projects only. For PHP, .NET, or Python layouts pass `--files` explicitly (e.g. `--files "resources/views/**/*.blade.php"`, `--files "Views/**/*.cshtml"`) and set `usagePatterns` to that stack's translation calls (`__\\(['"](?<key>.*?)['"]\\)` for Laravel, `@Localizer\\["(?<key>.*?)"\\]` for Razor, `_\\(['"](?<key>.*?)['"]\\)` for gettext-style code). Patterns that match nothing make every key look unused.

### check:translations

```bash
node "$I18N" check:translations [--files <glob>] [--ci]
```

- Static, read-only scan; no providers. Config is optional; `usagePatterns` are loaded when present and applied in addition to the built-in recognition (without a config, `t()`/`$t()` and the other translation mechanisms are still recognized inside markup and expressions).
- Default glob `**/*.{html,htm,vue,cshtml,twig,jinja,jinja2,j2,jsx,tsx,js,ts,blade.php}`; ignores `node_modules`, `dist`, `build`, `out`, `coverage`, `vendor`, `obj`, `bin`, `target`, `Pods`, `.venv`, `venv`, `__pycache__`, `.git`, `.next`, `.nuxt`, `.output`, `.svelte-kit`, `.angular`, `.turbo`, `.cache`, `.parcel-cache`, `.gradle`. Quote the glob.
- Reports supported files with hardcoded UI text. Supported extensions: `.html`, `.htm`, `.vue`, `.cshtml`, `.twig`, `.jinja`, `.jinja2`, `.j2`, `.jsx`, `.tsx`, `.js`, `.ts`, and `*.blade.php`. For `.ts`, only Angular inline `@Component({ template })` strings are inspected (no JSX parsing). Plain `.php` files other than `*.blade.php` are not scanned.
- Checks rendered text, plus `title`, `alt`, `placeholder`, `aria-label`, `aria-description`, `label`, and `value` on button/submit/reset inputs.
- Recognizes translation mechanisms: `t()`, `$t()`, Angular `translate` pipe/directive and `i18n`/`i18n-<attr>` markers, Vue `v-t`/`v-text`/`v-html`/`i18n-t`/`[translate]`/`transloco`, React `Trans`/`FormattedMessage`/`FormattedHTMLMessage`. Skips comments, `script`/`style`, and non-literal expressions. Checks Angular inline `@Component({ template: "..." })`.
- Server-side templates are preprocessed before checking: Razor directives, `@{ }`/`@code`/`@functions` blocks, control flow, `@Model`/`@Localizer[...]` expressions, and `@* *@` comments are removed (`@("literal")` counts as rendered text); Blade `{{-- --}}`, `@php`, `@verbatim`, directives, and `@lang`/`@choice` are removed, echoes are literal-checked with `__()`/`trans()` treated as translated; Twig/Django comments (`{# #}`), tags, `{% trans %}`/`{% blocktrans %}`/`{% comment %}`/`{% verbatim %}` blocks, and `|trans`/`{{ _("...") }}` outputs are treated as translated. `.html`/`.htm` use the Django/Jinja dialect, so `{% ... %}` tags never count as text. Blazor `.razor` components are not scanned.
- Vue SFCs: only the `<template>` block is scanned; a non-HTML `lang` throws `Unsupported Vue template language`.
- With `--ci`, exits 1 when any file is reported. Clean scans and zero matches exit 0.
- Each reported file is followed by up to `--limit <n>` (default 5) `line: snippet` pointers. These are best-effort: detection is decided per file by the full dialect-aware scan, then the same detector is re-run line by line, so a line inside a multi-line comment or `{% trans %}`/`@php` block can be listed. Open the file to confirm before editing.
- At most 100 files are listed; `... and N more file(s)` means use `--json` or `--report <file>` for everything. `--json` prints `{ scanned, reported, skipped, files: [{ file, findings: [{ line, text }] }], skipped: [{ file, reason }] }` on stdout with no other output, and still exits 1 under `--ci` when files are reported.
- A file that cannot be checked (for example a Vue SFC with `lang="pug"`) no longer aborts the run: it is collected and printed under `Skipped N file(s) that could not be checked` (first 10, with the reason) while the rest of the scan continues and the exit code stays 0. Review those files by hand.

## Configuration Schema

```json
{
  "localesPath": "./locales",
  "defaultLocale": "en",
  "supportedLocales": ["en", "de"],
  "keyStyle": "nested",
  "usagePatterns": ["t\\(['\"](?<key>.*?)['\"]\\)"],
  "autoSort": true
}
```

Validation rules:
- `localesPath`: non-empty string.
- `defaultLocale`: at least 2 characters and present in `supportedLocales`.
- `supportedLocales`: non-empty array of unique locale codes.
- `keyStyle`: `"flat"` or `"nested"` (default `"nested"`).
- `usagePatterns`: array of regex strings; each must compile and contain a capturing group.
- `autoSort`: default `true`.

File naming: `<localesPath>/<locale>.json`, written with 2-space indentation and a trailing newline; keys sorted recursively when `autoSort` is on. Flattening/unflattening refuses dangerous segments (`__proto__`, `constructor`, `prototype`).

## Provider and API Key Resolution

Selection priority:
1. `--provider google|openai`
2. `OPENAI_API_KEY` resolvable, or an OpenAI-compatible base URL configured (`--base-url` / `OPENAI_BASE_URL`) → OpenAI
3. Google (Cloud Translation when `GOOGLE_API_KEY` is resolvable, otherwise the unofficial `translate.googleapis.com/translate_a/single` endpoint)

Key lookup order, per key:
1. Shell/CI environment variable
2. `I18N_CLI_ENV_FILE` path, if set (missing file is an error)
3. `.env.<mode>.local`
4. `.env.local` (skipped when mode is `test`)
5. `.env.<mode>`
6. `.env`

Mode = `I18N_CLI_ENV` → `NODE_ENV` → `development`. Keys are unprefixed (`OPENAI_API_KEY`, not `VITE_OPENAI_API_KEY`). A defined-but-empty value still counts as resolvable — it selects OpenAI and then fails with `OpenAI API key cannot be empty` when the translator is built (after the plan, before any write).

OpenAI: `POST <base>/chat/completions` with base `https://api.openai.com/v1` by default, temperature `0.3`, system prompt asks for translation only with no extra commentary. Cloud Google: `POST https://translation.googleapis.com/language/translate/v2` with `X-Goog-Api-Key`.

### OpenAI-Compatible Base URLs

`--base-url` (or `OPENAI_BASE_URL`) targets Ollama, LM Studio, llama.cpp server, vLLM, or a proxy — no paid API and no data leaves the machine.

| Rule | Detail |
|------|--------|
| Resolution | `--base-url` wins over `OPENAI_BASE_URL`; with neither, the official endpoint is used. |
| Form | Must parse as http(s). Trailing slashes are stripped; `/chat/completions` is appended unless the URL already ends with it. Typically `http://localhost:11434/v1`. |
| Rejected | Non-http(s) schemes and URLs embedding credentials (`Error: Invalid OpenAI base URL ...` / `must not embed credentials`); credentials are never echoed back. |
| Auth | `Authorization: Bearer <OPENAI_API_KEY>` is sent only when a key resolves, so a plain local server needs no key. A key that does resolve is sent even to a custom endpoint (authenticated proxies). |
| Model | No default is assumed; `--model <name>` is mandatory with a custom base URL. |
| Selection | A configured base URL selects OpenAI when `--provider` is omitted, and `config`/plan output labels it `openai (custom endpoint <url>)`. `--provider google` still uses Google and ignores the base URL. |
| Errors | Malformed input (non-http(s) scheme, unparseable URL, embedded credentials, missing `--model`) exits 1 before any file is written, and the URL is echoed with credentials redacted. |
| Mid-run failures | An unreachable or erroring server is a warning, not an error: `add:key`/`validate` store `""`, `update:key --sync` keeps the existing value, exit stays 0. `--dry-run` never contacts the endpoint. |
| Retries and timeouts | Every request aborts after 30s (`AbortSignal.timeout`) and is retried up to 3 attempts on timeouts, network errors and 408/425/429/5xx, with exponential backoff (0.5s, 1s) that honours `Retry-After` up to 10s. Exhausted retries surface as `<context> failed after 3 attempts (<reason>)` inside the usual per-key warning. Non-retryable statuses (401, 403, 404, 400) fail immediately with the provider-specific message. |
| Concurrency | Up to 4 translations are in flight at once (`TRANSLATE_CONCURRENCY`), preserving result order. A 300-key × 5-locale `validate` therefore issues ~1500 requests 4 at a time rather than serially. |

The unofficial Google endpoint is limited to personal, non-commercial use; commercial use requires `GOOGLE_API_KEY`.

## Exit Behavior

| Situation | Result |
|-----------|--------|
| Success / dry run / clean scan | Exit 0 |
| Validation, config, JSON, or provider errors | `Error: ...`, exit 1 |
| Runtime without Node >= 18 / global fetch | `Error: Node 18 or newer with global fetch is required ...`, exit 1, nothing read or written (`help` still works) |
| Malformed or credential-bearing `--base-url` | `Error: Invalid OpenAI base URL ...`, exit 1 |
| `validate --ci` without `--yes` when issues exist | `Error: CI mode: validation found N issue(s)`, exit 1 |
| `check:translations --ci` with reported files | `Error: CI mode: N file(s) contain untranslated text.`, exit 1 |
| Mutating command without `--yes` | `Confirmation required: ...`, exit 2 |
| `--ci` mutating command without `--yes` | `Confirmation required: CI mode: ...`, exit 2 |

## Manual Fallbacks

### Without Node (agent-native fallback)

When `node` is unavailable or older than 18, apply the command semantics directly with file tools instead of installing a runtime. Back up the locale directory first, then keep every rule the scripts enforce:

- Treat `defaultLocale` as the source of truth; add or remove keys in **all** `supportedLocales` so key sets stay identical, comparing keys by dotted path (`welcome.title`).
- When deleting a nested key, drop parent objects that become empty (what `rebuild(..., { prune: true })` does for `remove:key`).
- Respect `keyStyle`: nested objects (`{"welcome":{"title":"…"}}`) vs dotted flat keys (`"welcome.title"`). When the config is missing, match the existing files.
- Respect `autoSort` (default `true`): sort keys alphabetically at every level.
- Write 2-space indentation plus a trailing newline, values as JSON strings, and re-read each file to confirm it parses.
- Refuse structural conflicts (a path that is both an object and a value): stop and ask rather than picking one.
- When adding or removing a locale file, mirror it in `supportedLocales` (append/drop only that code, keep every other field and its order). Never change the config while editing keys.
- Preserve placeholders and markup exactly (`{name}`, `{{var}}`, `%s`, `%1$d`, `<b>`, `&nbsp;`); translate into the target language rather than copying the source or leaving `TODO`.
- Summarize changes per locale (added/removed/updated key counts) instead of dumping values.
- Skip destructive or heuristic commands in this mode: propose `clean:unused` candidates rather than deleting them, and review template files one by one instead of reproducing the `check:translations` preprocessing.

### When the tool cannot proceed

- Invalid JSON: fix syntax first, then rerun.
- Structural conflict: a key path is both a value and an object; rewrite that subtree by hand.
- Unknown or stale `usagePatterns` during `clean:unused`: fix the patterns in the config before deleting anything.
- Locale present in `supportedLocales` without a file: `add:lang <locale> --yes` writes the missing `{}` file and leaves the config untouched, then `validate --yes` fills it.
- Locale file on disk but absent from `supportedLocales`: the scripts ignore it entirely, so commands report success while that file keeps stale values. `add:lang <locale> --yes` lists it; `remove:lang <locale> --yes` deletes it.

After any manual edit, rerun `validate --dry-run` to confirm consistency.

# i18n toolbelt — Command Reference

Use [SKILL.md](../SKILL.md#overview) for script discovery and runtime requirements. It is authoritative for [operational safety](../SKILL.md#before-you-run-anything), [project types](../SKILL.md#project-types), [workflows](../SKILL.md#recommended-workflows), [provider precedence](../SKILL.md#provider-selection), [exit codes](../SKILL.md#ci-and-exit-codes), and the [Node-less fallback](../SKILL.md#without-node).

Examples below assume `I18N` resolves to the bundled script and the working directory is the project root. Config path resolution is `--config <path>` → `I18N_CLI_CONFIG` → `i18n-cli.config.json`; relative paths resolve from the working directory.

## Flag Matrix

| Flag | Commands | Exact effect |
|------|----------|--------------|
| `-y, --yes` | Mutations | Apply the plan; see [confirmation exceptions](../SKILL.md#before-you-run-anything) |
| `--dry-run` | Mutations | Plan without locale/config writes or translation requests |
| `--ci` | Mutations, `check:translations` | Use [CI gates](../SKILL.md#ci-and-exit-codes) |
| `-h, --help` | Any | Print help instead of running a command |
| `-f, --force` | `init` | Overwrite existing config, not existing locale files |
| `-p, --provider <name>` | Translation commands | `google` or `openai` |
| `--model <name>` | Translation commands | OpenAI model; official default `gpt-3.5-turbo`, required for custom endpoints |
| `--base-url <url>` | Translation commands, provider display | OpenAI-compatible endpoint; overrides `OPENAI_BASE_URL` |
| `--no-translate` | `add:key`, `update:key`, `validate` | Disable providers; see each command's value handling |
| `--config <path>` | Config-aware commands | Override config path |
| `-v, --value <text>` | `add:key`, `update:key` | Source or targeted value |
| `-l, --locale <locale>` | `update:key` | Update only the named locale, as-is |
| `-s, --sync` | `update:key` | Translate to other locales unless `--locale` is set |
| `--from <locale>` | `add:lang` | Clone content instead of creating `{}` |
| `--locales-path <dir>` | `init` | Catalog directory, default `./locales` |
| `--default-locale <code>` | `init` | Source locale, default `en` |
| `--locales <a,b,c>` | `init` | Supported locales; includes the default locale |
| `--key-style flat\|nested` | `init` | Output layout, default `nested` |
| `--usage-patterns '<json-array>'` | `init` | Regex strings for usage detection |
| `--no-auto-sort` | `init` | Disable recursive key sorting |
| `--files <glob>` | Both scanners | Override source glob |
| `--json` | Both scanners | Complete machine-readable stdout; no locale edits |
| `--report <file>` | Both scanners | Write complete JSON report, creating parent directories; no locale edits |
| `--limit <n>` | `check:translations` | Positive integer pointers per file, default 5 |

Parsing details:
- Boolean flags accept inline values: literal `false` disables a normal Boolean flag (`--yes=false`); other inline values enable it. Special `--no-translate`/`--no-auto-sort` switches apply their disabling behavior regardless of an inline value.
- Positional keys may contain dots. Use `--` to end flag parsing.
- Prefer `--value="-5 items"` for values beginning with `-`; a separate long-flag value is accepted only when it is not itself recognized as a flag.
- Clustered short flags must end with the value flag: `-yv "text"` works; `-vy "text"` fails.
- See [report safety](../SKILL.md#safety-and-result-review) before choosing an output path; report modes are not zero-write dry runs.

## Commands

### init

```bash
node "$I18N" init --locales-path ./locales --default-locale en --locales en,de --dry-run
```

- Noninteractive; defaults are `./locales`, `en`, `nested`, default usage patterns, and `autoSort: true`.
- Writes config and creates `{}` files for every listed locale whose file is missing. Existing locale files stay untouched.
- Prepends `defaultLocale` to the requested locales if absent; refuses an existing config without `--force`.
- `--force` serializes a new config from the selected options, unlike locale lifecycle commands' targeted `supportedLocales` updates.
- See the [plain-init/CI confirmation exception](../SKILL.md#before-you-run-anything) before applying.

### detect

```bash
node "$I18N" detect [--config <path>]
```

- With an existing config, loads and prints resolved contents; otherwise suggests config and an `init` command without writing.
- Probes `locales`, `src/locales`, `src/assets/i18n`, `src/i18n`, `public/locales`, `assets/i18n`, `translations`, `src/translations`, and `i18n`.
- Chooses the directory with the most valid `<locale>.json` filenames, using the [locale-code subset](#locale-code-subset). Ties retain the first candidate.
- Prefers `en`, then an `en-` locale, then the first sorted locale as the suggested default. Suggests flat style when top-level dotted keys exist without nested objects; otherwise nested.
- Does not probe `lang/`, `Resources/`, `locale/`, or `wwwroot/locales`; use explicit `init --locales-path` after confirming the layout under the [safety rules](../SKILL.md#before-you-run-anything).

### config

```bash
node "$I18N" config
```

- Prints resolved config, presence/absence of each supported locale file, and the default provider label; writes nothing.
- Labels a custom endpoint `openai (custom endpoint <url>)`.
- Reports orphan JSON files as `Ignored files in <localesPath> (not in supportedLocales): <files>` and hints at recreating listed-but-missing locales. Drift alone does not fail; see [recovery](#config-drift-recovery).

### add:lang

```bash
node "$I18N" add:lang <lang> [--from <locale>]
```

- Validates `<lang>` using the subset below, creates `<localesPath>/<lang>.json`, and appends the code to `supportedLocales` if absent.
- If already listed but missing on disk, creates only the file and leaves config byte-identical.
- Creates `{}` by default. `--from` clones the source locale file, which must exist; no translation is performed. Use the [empty-language workflow](../SKILL.md#recommended-workflows) to translate a new locale.
- Refuses an existing file, even an orphan; it cannot adopt that file into config.
- If updating config fails after creation, removes the newly created file again.
- Config rewrites preserve other fields' values and order, but reserialize with two-space indentation and a trailing newline. This also applies to `remove:lang`.

#### Locale-Code Subset

Accepts a language of 2–3 letters, optional 4-letter script, and optional 2-letter or 3-digit region: `en`, `fil`, `pt-BR`, `zh-Hans`, `sr-Latn-RS`.
This is an Intl-backed **subset**, not all BCP-47 tags; variants/extensions/private-use forms are outside the accepted shape. Malformed forms such as `english` or `pt_BR` fail.
With full ICU names, unregistered subtags such as `en-QQ` or `zh-Hanx` are rejected; on small-ICU builds the registration-name check is skipped. Input spelling is preserved (`pt-br` stays `pt-br`) rather than canonicalized.

### remove:lang

```bash
node "$I18N" remove:lang <lang>
```

- Deletes the locale file and removes its code from `supportedLocales`; blocks removing `defaultLocale`.
- Can delete an orphan without changing config, or unlist a locale whose file is already missing.
- Fails when neither a file nor a config entry exists.
- Rewrites config before deleting the file, so a failed config write leaves the file intact.

### add:key

```bash
node "$I18N" add:key <key> -v "<value>" [-p <provider>] [--no-translate]
```

- Requires a nonempty value; writes it verbatim to the default locale and translates it to other supported locales.
- Rejects a key already present in any locale and structural conflicts.
- `--no-translate` writes `""` in the other locales. Provider failures use the [documented warning/fallback behavior](../SKILL.md#safety-and-result-review).
- Uses one-string requests per target locale, not validation batches.

### update:key

```bash
node "$I18N" update:key <key> -v "<value>" [-l <locale>] [-s] [-p <provider>] [--no-translate]
```

- Without `--locale`/`--sync`, updates only the default locale. An empty value is accepted.
- `--locale` writes as-is to one configured locale. If combined with `--sync`, it wins and emits a warning.
- `--sync` updates the default and translates from it to the other locales, one string per target locale.
- With `--no-translate`, synchronized targets retain their old values; the source value is still updated. See [failure handling](../SKILL.md#safety-and-result-review).
- Requires the key to exist in every locale it would update; rejects structural conflicts.

### remove:key

```bash
node "$I18N" remove:key <key>
```

Removes the key from supported locales and prunes empty parents in nested mode. Fails if no supported locale contains it.

### validate

```bash
node "$I18N" validate [-p <provider>] [--model <name>] [--base-url <url>] [--no-translate]
```

Compares each non-default locale with the default by flattened dotted paths:

| Issue | Detection | Fix |
|-------|-----------|-----|
| Missing key | Present in default, absent in target | Translate/copy the default value |
| Extra key | Present in target, absent in default | Delete |
| Type mismatch | Different JavaScript `typeof` at the same key | Translate/copy the default value |

- Uses `typeof`, not deep schema or translation-quality validation; see [same-type/empty-string limits](../SKILL.md#safety-and-result-review).
- Copies non-string defaults (numbers, booleans, `null`, arrays) without provider calls; arrays are leaf values, not individually translated elements.
- Empty source strings stay `""`; `--no-translate` uses `""` for string slots needing repair.
- Groups eligible strings using [batching and token safety](#batching-and-token-safety). Failed translations warn and use the [existing fallback](../SKILL.md#safety-and-result-review).
- Prints up to 10 items per issue category per locale, then the fix plan/provider label. `--yes` rewrites affected locale files.
- Uses the [confirmation and CI rules](../SKILL.md#ci-and-exit-codes). Invalid JSON stops the read; it is not auto-corrected.

### clean:unused

```bash
node "$I18N" clean:unused [--files <glob>] [--json | --report <file>]
```

- Default glob: `src/**/*.{ts,tsx,js,jsx,html}`. Applies configured `usagePatterns` globally; extracts named group `key` or the first capture group.
- Keys in the default locale with no match are candidates; prints the first 20 plus a total, then removes them from all supported locales after confirmation.
- Fails for empty `usagePatterns`, a glob matching no files, or an unreadable matched file. It does not skip unreadable files as the non-destructive scanner does.
- `--json`/`--report` bypass deletion, even with `--yes`. Payload: `{ scannedFiles, usedKeys, unusedKeys, removeFrom }`; `unusedKeys` and `removeFrom` are arrays. `--json` takes precedence when both output flags are set.
- For non-JS layouts, set explicit globs and matching patterns. Follow the [cleanup safety workflow](../SKILL.md#safety-and-result-review), then rerun without output flags to apply.

| Stack example | `--files` | Example regex string in config |
|---------------|-----------|--------------------------------|
| Laravel | `resources/views/**/*.blade.php` | `"__\\(['\"](?<key>.*?)['\"]\\)"` |
| Razor | `Views/**/*.cshtml` | `"@Localizer\\[\"(?<key>.*?)\"\\]"` |
| Python gettext-style calls | `**/*.py` | `"_\\(['\"](?<key>.*?)['\"]\\)"` |

### check:translations

```bash
node "$I18N" check:translations [--files <glob>] [--ci] [--limit <n>] [--json | --report <file>]
```

- Static, provider-free scan; locale files are untouched. Config is optional, but if present it must load successfully; its `usagePatterns` supplement built-in recognition.
- Uses the [dialect matrix](#scanner-dialects-and-details) below. Zero matching supported files is a distinct message, not proof of a clean project.
- Human output lists at most 100 reported files, with up to `--limit` (default 5) pointers per file; snippets are trimmed to 160 characters.
- `--json`/`--report` include all reported and skipped files, but findings per file still obey `--limit`. `--report` takes precedence if both are given.
- JSON shape (one `skipped` field, an **array**, not a count):

```json
{
  "scanned": 2,
  "reported": 1,
  "files": [{ "file": "src/page.html", "findings": [{ "line": 1, "text": "<p>Hello</p>" }] }],
  "skipped": [{ "file": "src/View.vue", "reason": "Unsupported Vue template language ..." }]
}
```

- Unreadable/unsupported-template files are collected under `Skipped N file(s) that could not be checked`; human output shows the first 10 with reasons. Remaining files continue scanning.
- File-level detection is authoritative for this heuristic; line pointers rerun the detector independently per line and may point inside multiline comments or translated/code blocks.
- Apply the [review and CI rules](../SKILL.md#safety-and-result-review) before interpreting a clean exit as coverage.

## Scanner Dialects and Details

The scanner uses standard-library regexes and lightweight preprocessing, not Babel/htmlparser2 or runtime/data-flow analysis. Treat findings as review candidates, not complete coverage.

Default glob: `**/*.{html,htm,vue,cshtml,twig,jinja,jinja2,j2,jsx,tsx,js,ts,blade.php}`.

| Files | Inspected content | Dialect handling |
|-------|-------------------|------------------|
| `.html`, `.htm` | Rendered text and UI attributes | HTML plus shared Django/Jinja/Twig preprocessing |
| `.vue` | Only the SFC `<template>` block | HTML templates only; non-HTML `lang` is skipped with a reason |
| `.jsx`, `.tsx`, `.js` | JSX text, literal expressions, UI attributes; Angular inline templates | Lightweight JS/JSX recognition, not an AST parser |
| `.ts` | Angular inline `@Component({ template: ... })` strings only | No JSX scan |
| `.cshtml` | Rendered Razor markup | Razor directives/expressions/code preprocessing |
| `*.blade.php` | Rendered Blade markup and literal echoes | Blade directives/echo preprocessing |
| `.twig`, `.jinja`, `.jinja2`, `.j2` | Rendered markup and literal template outputs | Shared Twig/Django/Jinja preprocessing |
| `.razor`, plain `.php`, other extensions | Not scanned | Explicit globs do not add dialect support |

### Shared Text and Attribute Checks

- Checks text containing Unicode letters, plus `title`, `alt`, `placeholder`, `aria-label`, `aria-description`, and `label`.
- Checks `value` on button/submit/reset inputs; ordinary input values are not treated as UI labels.
- Recognizes `t()`/`$t()` and configured usage patterns within expressions; ignores nonliteral expressions and call arguments rather than tracing their runtime output.
- Recognizes Angular `translate`/`transloco` pipes and directives, `i18n`, and `i18n-<attr>` exemptions.
- Recognizes Vue `v-t` and `i18n-t`; inspects literal content in `v-text`/`v-html` and bound UI attributes instead of treating every binding as translated.
- Recognizes React `Trans`, `FormattedMessage`, and `FormattedHTMLMessage` wrappers.
- Skips comments and HTML `script`/`style` content. Decodes numeric entities and the common named set `amp`, `lt`, `gt`, `nbsp`, `quot`, `apos` for text checks.

### Server-Template Preprocessing

- Razor: removes `@* *@` comments, directives, `@{ }`, `@code`/`@functions`, and control-flow syntax while retaining rendered markup. Removes `@Model`/`@Localizer[...]` expressions; `@("literal")` remains a text candidate.
- Blade: removes `{{-- --}}`, `@php`/`@verbatim` blocks and directive syntax, including `@lang`/`@choice`. Checks escaped/raw echoes for literal output; recognizes `__`, `trans`, `trans_choice`, `Lang::get`, and `Lang::choice`.
- Twig/Django/Jinja: removes `{# #}` comments and `{% ... %}` tags; skips `trans`, `blocktrans`/`blocktranslate`, comment, verbatim, and raw blocks. Recognizes translation filters (`trans`, `transchoice`, `translate`) and gettext-style calls (`gettext`, `ngettext`, `pgettext`, `_`). Other quoted output remains a candidate.

### Traversal

Both scanners ignore directories named `node_modules`, `dist`, `build`, `out`, `coverage`, `vendor`, `obj`, `bin`, `target`, `Pods`, `.venv`, `venv`, `__pycache__`, `.git`, `.next`, `.nuxt`, `.output`, `.svelte-kit`, `.angular`, `.turbo`, `.cache`, `.parcel-cache`, or `.gradle`.
The bundled glob matcher supports `*`, `**`, `?`, and brace alternatives; quote globs so the shell does not expand them first.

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

| Field | Validation/default |
|-------|--------------------|
| `localesPath` | Required nonempty string; relative to the project working directory |
| `defaultLocale` | Required string of at least 2 characters, present in `supportedLocales` |
| `supportedLocales` | Required nonempty array of unique strings, each at least 2 characters |
| `keyStyle` | `flat` or `nested`; default `nested` |
| `usagePatterns` | Array of regex strings; each must compile and capture a key; missing field defaults to `[]` |
| `autoSort` | Boolean, default `true` |

`init` supplies usage patterns for `t(...)`, `translate(...)`, and `i18n.t(...)`; loading a hand-written config without `usagePatterns` does not supply them.
Catalog files are `<localesPath>/<locale>.json`, serialized with two-space indentation and a trailing newline. `autoSort` sorts keys recursively. Flattening/unflattening rejects `__proto__`, `constructor`, and `prototype` segments.

### Config Drift Recovery

- Listed locale with no file: preview `add:lang <locale> --dry-run`, then apply the [empty-language workflow](../SKILL.md#recommended-workflows) to create and fill it.
- Existing file absent from `supportedLocales`: ordinary key commands ignore it. `add:lang` refuses the existing file, so it cannot adopt it.
- To adopt an orphan, back up config and the file, verify its JSON/layout and intended locale, then make a controlled `supportedLocales` edit preserving other fields. Confirm with `config` and `validate --dry-run` before any repair.
- Alternatively, with authorization, preview and apply `remove:lang <locale>` to delete the orphan. Do not delete/recreate it just to add a config entry.
- For malformed config/JSON, ambiguous layouts, or structural conflicts, follow [operational safety](../SKILL.md#before-you-run-anything); do not infer replacement data.

## Provider API Details

For selection, key lookup, endpoint trust, and commercial-use rules, use [Provider Selection](../SKILL.md#provider-selection). A defined-but-empty OpenAI key still resolves, then fails translator construction with `OpenAI API key cannot be empty.` An explicitly selected environment file must exist; it replaces automatic file discovery for unresolved environment keys.

| Provider | Request |
|----------|---------|
| OpenAI | `POST <base>/chat/completions`, default base `https://api.openai.com/v1`; JSON chat messages, temperature `0.3`, translation-only instruction |
| Google Cloud | `POST https://translation.googleapis.com/language/translate/v2`; `X-Goog-Api-Key`, `q`, `target`, `format: "text"`, optional `source` |
| Unofficial Google | `GET https://translate.googleapis.com/translate_a/single`; `client=gtx`, `sl`, `tl`, `dt=t`, `q`; joins translated segments |

### OpenAI-Compatible Endpoints

- `--base-url` overrides `OPENAI_BASE_URL`; without either, use the official endpoint.
- Strip trailing slashes; append `/chat/completions` unless already present. Reject non-http(s), empty, unparseable, or credential-bearing URLs.
- Send `Authorization: Bearer <key>` only if an OpenAI key resolves; otherwise omit the header for custom endpoints. Official OpenAI requires a key.
- Use `--model` for the custom server's model name; no default is assumed for custom endpoints.
- An explicit Google provider uses Google rather than the custom OpenAI endpoint. Provider display/plan validation can still inspect endpoint settings.

### Batching and Token Safety

- `validate` batches nonempty strings for the same target locale: at most **32 entries for OpenAI**, **128 for Google Cloud**, and **5,000 UTF-16 text code units per chunk** for either. Text length is measured after token masking; it is not a byte or model-token limit.
- Oversized strings and ICU plural/select/selectordinal expressions use one-string requests instead of joining batches. Unofficial Google always uses individual requests. `add:key`/`update:key` remain one-string requests per target locale.
- OpenAI batch input is a JSON object keyed by opaque numeric IDs, not locale key paths. Responses must contain exactly those IDs, each with a string value; missing/extra IDs, invalid JSON, or wrong types reject the affected chunk.
- Google Cloud batches send an array in `q`; the response must have the corresponding number of translations with string values. Incorrect lengths/types reject the affected chunk.
- Rejected chunks use `validate`'s normal per-key warning and empty-string fallback, not guessed translations. Token-restoration failures reject the affected entry, without discarding valid siblings.
- Common interpolation placeholders (`{name}`, `{{var}}`, `${name}`), printf tokens, HTML tags (including quoted attributes), and entities are masked/restored on the validation batching path, including its ordinary one-string chunks. Reject missing/modified tokens and tokens copied between entries. Preserve tag order and unnumbered printf argument order; named and numbered placeholders may reorder.
- ICU plural/select expressions bypass this masking/batching path. This is **not complete ICU validation**; manually review message syntax and semantics. Do not assume equivalent token validation for `add:key`/`update:key`.

### Timeouts, Retries, and Concurrency

- At most **4 HTTP requests** are in flight. Batches occupy one request slot; result order is preserved.
- Each request attempt has a **30-second timeout**, with **3 attempts total**, not 3 retries.
- Retry network errors/timeouts and HTTP 408/425/429/500/502/503/504; use 0.5s then 1s backoff, honoring numeric `Retry-After` up to 10s.
- Other statuses (such as 400/401/403/404) fail immediately. Exhausted network attempts include `failed after 3 attempts`; final HTTP failures retain provider-specific messages.
- Response shape/token failures use the [warning/fallback contract](../SKILL.md#safety-and-result-review); a successful process exit does not verify translation quality.

## Error Strings

Use [CI and Exit Codes](../SKILL.md#ci-and-exit-codes) for exit interpretation and [Without Node](../SKILL.md#without-node) for runtime recovery. Errors are prefixed `Error:`; confirmation messages use `Confirmation required:`. Representative diagnostic text:

| Situation | Message or identifying prefix |
|-----------|------------------------------|
| Incompatible runtime | `Node 18 or newer with global fetch is required` |
| Missing config | `Configuration file "<path>" not found.` |
| Malformed config | `Failed to parse <path>. Ensure it contains valid JSON.` |
| Invalid locale JSON | `Invalid JSON in "<path>".` |
| Missing locale file | `Locale file "<locale>.json" does not exist` |
| Invalid locale code | `Invalid locale code:` |
| Existing orphan file on creation | `Locale "<locale>" already exists.` |
| Structural conflict | `Structural conflict detected:` |
| Missing flag value | `Flag --<name> requires a value.` |
| Normal confirmation | `Review the plan above, then re-run with --yes to apply.` |
| Validation confirmation | `Review the fix plan above, then re-run with --yes to auto-correct.` |
| CI validation issues | `CI mode: validation found N issue(s). Re-run with --yes to auto-correct.` |
| CI scanner findings | `CI mode: N file(s) contain untranslated text.` |
| CI mutation confirmation | `CI mode: changes are required. Re-run with --yes to apply.` |
| CI init confirmation | `CI mode: configuration would be written. Re-run with --yes to apply.` |
| No usage patterns | `No usagePatterns defined in config.` |
| Empty usage scan | `No files matched "<glob>", so every key would look unused.` |
| Non-HTML Vue template | `Unsupported Vue template language "<lang>". Only HTML templates can be checked.` |
| Invalid endpoint | `Invalid OpenAI base URL` / `OpenAI base URL must not embed credentials` |
| Missing custom model | `Set --model to a model served by` |
| Translation warning | `Failed to translate to "<locale>":` or `Failed to translate "<key>" to <locale>:` |
| OpenAI batch shape | `OpenAI batch response must contain exactly the requested IDs and string values.` |
| Protected token changed | `Provider changed a protected placeholder or markup token.` |

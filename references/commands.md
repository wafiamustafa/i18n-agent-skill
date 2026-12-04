# i18n toolbelt — Command Reference

Use [SKILL.md](../SKILL.md#overview) for script discovery and runtime requirements. It is authoritative for [operational safety](../SKILL.md#before-you-run-anything), [project types](../SKILL.md#project-types), [workflows](../SKILL.md#recommended-workflows), [provider precedence](../SKILL.md#provider-selection), [exit codes](../SKILL.md#ci-and-exit-codes), and the [Node-less fallback](../SKILL.md#without-node).

Examples below assume `I18N` resolves to the bundled script and the working directory is the project root. Config path resolution is `--config <path>` → `I18N_CLI_CONFIG` → `i18n-cli.config.json`; relative paths resolve from the working directory.

## Flag Matrix

| Flag | Commands | Exact effect |
|------|----------|--------------|
| `-y, --yes` | Mutations | Apply the plan; see [confirmation exceptions](../SKILL.md#before-you-run-anything) |
| `--dry-run` | Mutations | Plan without locale/config writes or translation requests |
| `--ci` | Mutations, `check:translations`, `check:quality` | Use [CI gates](../SKILL.md#ci-and-exit-codes); audits fail on findings/review warnings or incomplete scans |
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
| `--json` | Both scanners, `check:quality` | Complete machine-readable stdout; no locale edits |
| `--report <new-file>` | Both scanners, `check:quality` | Write complete JSON report, creating parent directories; no locale edits |
| `--report <new-file>` | `add:key`, `update:key`, `validate` | Write translation outcome report; **does not disable mutation** |
| `--limit <n>` | `check:translations` | Positive integer findings per file in human output only, default 5; JSON/report remains complete |

Parsing details:
- Boolean flags accept inline values: literal `false` disables a normal Boolean flag (`--yes=false`); other inline values enable it. Special `--no-translate`/`--no-auto-sort` switches apply their disabling behavior regardless of an inline value.
- Positional keys may contain dots. Use `--` to end flag parsing.
- Prefer `--value="-5 items"` for values beginning with `-`; a separate long-flag value is accepted only when it is not itself recognized as a flag.
- Clustered short flags must end with the value flag: `-yv "text"` works; `-vy "text"` fails.
- Every report uses exclusive creation (`wx`): existing files are never overwritten. Choose a new path outside catalogs/config; parent directories may be created. Reports are not zero-write dry runs. See [mutation reports](#translation-pre-write-gate-and-reports) and [report safety](../SKILL.md#safety-and-result-review).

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
node "$I18N" add:key <key> -v "<value>" [-p <provider>] [--no-translate] [--report <new-file>]
```

- Requires a nonempty value; writes it verbatim to the default locale and translates it to other supported locales.
- Rejects a key already present in any locale and structural conflicts.
- Explicit `--no-translate` writes `""` in the other locales; this is not an error fallback.
- Uses one-string requests per target locale through the shared translation safeguards. All translations pass the [pre-write gate](#translation-pre-write-gate-and-reports) before any locale is written.

### update:key

```bash
node "$I18N" update:key <key> -v "<value>" [-l <locale>] [-s] [-p <provider>] [--no-translate] [--report <new-file>]
```

- Without `--locale`/`--sync`, updates only the default locale. An empty value is accepted.
- `--locale` writes as-is to one configured locale. If combined with `--sync`, it wins and emits a warning.
- `--sync` updates the default and translates from it to the other locales, one string per target locale through the shared safeguards. The [pre-write gate](#translation-pre-write-gate-and-reports) includes the source update: a failed translation leaves it untouched too.
- With explicit `--no-translate`, synchronized targets retain their old values; the source value is still updated.
- Requires the key to exist in every locale it would update; rejects structural conflicts.

### remove:key

```bash
node "$I18N" remove:key <key>
```

Removes the key from supported locales and prunes empty parents in nested mode. Fails if no supported locale contains it.

### validate

```bash
node "$I18N" validate [-p <provider>] [--model <name>] [--base-url <url>] [--no-translate] [--report <new-file>]
```

Compares each non-default locale with the default by flattened dotted paths:

| Issue | Detection | Fix |
|-------|-----------|-----|
| Missing key | Present in default, absent in target | Translate/copy the default value |
| Extra key | Present in target, absent in default | Delete |
| Type mismatch | Different value types at the same key, with distinct `null` and array types | Translate/copy the default value |

- Structural catalog repair only: leaves existing same-type values unchanged, including empty, copied-source, or damaged message strings. Use [check:quality](#checkquality) to audit them; this is not deep schema or linguistic validation.
- Copies non-string defaults (numbers, booleans, `null`, arrays) without provider calls; arrays are leaf values, not individually translated elements.
- Empty source strings stay `""`; explicit `--no-translate` uses `""` for string slots needing repair.
- Groups eligible strings using [batching and token safety](#batching-and-token-safety). Collects all translation results before writing any locale; a failed translation also prevents extra-key deletions and non-string repairs in that run.
- Prints up to 10 items per issue category per locale, then the fix plan/provider label. `--yes` rewrites affected locale files only after the [pre-write gate](#translation-pre-write-gate-and-reports).
- Uses the [confirmation and CI rules](../SKILL.md#ci-and-exit-codes). Invalid JSON stops the read; it is not auto-corrected.

### Translation Pre-write Gate and Reports

For `add:key`, synchronized `update:key`, and `validate`, translation-enabled runs collect all requested results before **any locale write**. Provider/request/response failures or structural message errors exit **1**, leaving every locale byte untouched. There is no empty-string error fallback or partial success for successful sibling translations. Warnings are review candidates, not blocking errors; they may accompany an applied result.

This is a **provider pre-write gate, not a full filesystem atomic transaction**. Disk failures during subsequent writes can still leave partial filesystem changes; report writing can also fail after locale writes. Back up affected files. Explicit `--no-translate` retains the command-specific behavior above and bypasses provider translation checks.

`--report <new-file>` on these three commands writes:

```text
{ command, status: 'aborted' | 'applied' | 'unchanged',
  failures: [{ locale, key, message }],
  warnings: [{ locale, key, severity, code, message }] }
```

- No catalog values are included. This is a translation outcome report, not a complete operation log; normal command output can still show values.
- `aborted` records translation failures before locale writes; `applied` records completed writes; `unchanged` is emitted when `validate` finds no structural repairs.
- Provider-construction failures emit `aborted` with `locale: null` and `key: null`. Reports do **not** disable mutation or replace confirmation. Earlier configuration, input, provider-label validation, dry-run, or confirmation paths do not all emit reports; absence of a report is not proof of success.
- Destinations must be new files, not existing or configured locale/config paths. All report writers use exclusive `wx` creation and never overwrite an existing file.

### check:quality

```bash
node "$I18N" check:quality [--ci] [--json | --report <new-file>]
```

- Read-only, provider-free audit using the shared `translationIssues` checks. Compares default-locale string values with every configured target locale, including existing same-type strings that `validate` leaves alone.
- Collects source message errors (including ICU parse errors) against the default locale first; invalid source entries are not repeatedly compared with targets. `checked` counts target string comparisons, excluding invalid-source entries and non-string defaults.
- Detects missing/non-string targets, empty targets for nonempty source text, changed placeholders/printf/markup/entities, and [supported ICU structure](#icu-message-checks) errors. It does not repair catalogs or replace `validate`'s key/type inventory checks.
- Source-identical meaningful text and explicit untranslated markers produce review warnings. Identical brands, shared words, or deliberate wording can be legitimate; warnings are not proof of a missing translation.
- Payload: `{ checked, errors, warnings, issues: [{ locale, key, severity, code, message }] }`. Counts are numbers; `issues` contains every diagnostic without catalog values. `--report` takes precedence over `--json` and writes a new file only.
- Default audit exits **0** even with findings; `--ci` exits **1** on errors **or** review warnings (including copied-source warnings). Malformed config/catalog input or report-write failure exits **1**, independent of `--ci`.
- Structural and lexical checks cannot certify linguistic quality, fluency, or meaning. Review wording with a fluent speaker.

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
- Uses the [dialect matrix](#scanner-dialects-and-details) below. Each file is scanned once with `scanTranslationSource`, retaining full-file context and original source positions; findings are not reconstructed with independent per-line scans.
- Human output lists at most 100 reported files, with up to `--limit` (default 5) findings per file. **JSON/report contains all findings regardless of `--limit`**, plus all skipped files and limitations. `--report` takes precedence if both output flags are given.
- Findings include 1-based original `line` and UTF-16 `column`, `text`, `kind` (`text`, `attribute`, or `expression`), and `confidence` (`high` or `heuristic`). Confidence is a review hint, not a correctness guarantee.
- JSON shape (`skipped` and `limitations` are **arrays**, not counts):

```json
{
  "scanned": 2,
  "reported": 1,
  "complete": false,
  "limitations": [{ "file": "src/View.vue", "line": 1, "reason": "Unsupported Vue template language \"pug\". Only HTML templates can be checked." }],
  "files": [{ "file": "src/page.html", "findings": [{ "line": 1, "column": 4, "text": "Hello", "kind": "text", "confidence": "heuristic" }] }],
  "skipped": []
}
```

- `scanned` counts all glob matches, including skips. Unreadable files, explicitly matched unsupported extensions, and scan exceptions go in `skipped: [{ file, reason }]`; human output shows the first 10 with reasons. Unsupported or malformed source regions go in `limitations: [{ file, line, reason }]`. Remaining analyzable content/files can still produce findings.
- `complete` is true only with at least one matching supported file, no skips, and no reported limitations. It describes this bounded static scan, not complete language/runtime coverage; dynamic runtime text remains outside scope.
- Default audit exits **0** for findings or incomplete coverage; `--ci` exits **1** for any findings, skipped files, limitations, or no matching supported files. Invalid config/flags and report-write errors fail independently. A clean exit is not proof of translation coverage.

## Scanner Dialects and Details

The scanner uses a context-aware lexer plus dialect heuristics, not a complete parser/compiler, Babel/htmlparser2, or runtime/data-flow analysis. It tracks strings, comments, expression groups, and markup context while preserving original offsets. Treat findings as review candidates; inspect `limitations` and `skipped` before claiming coverage. Unreported dynamic text and unsupported grammar may still require manual review.

Default glob: `**/*.{html,htm,vue,cshtml,twig,jinja,jinja2,j2,jsx,tsx,js,ts,blade.php}`.

| Files | Inspected content | Dialect handling |
|-------|-------------------|------------------|
| `.html`, `.htm` | Rendered text and UI attributes | HTML plus shared Django/Jinja/Twig heuristics; not a browser parser |
| `.vue` | Only SFC HTML `<template>` content, including nested templates | Non-HTML `lang` and external template `src` are reported as limitations; script/style/custom blocks are not UI-scanned |
| `.jsx`, `.tsx`, `.js` | JSX text, rendered literal expressions, UI attributes; Angular inline templates | Context-aware JS/JSX lexer, not an AST/compiler; ordinary code strings are not UI text |
| `.ts` | Angular inline `@Component({ template: ... })` strings only | No JSX scan; dynamic templates are limitations |
| `.cshtml` | Rendered Razor markup and literal output expressions | Bounded Razor heuristics; not a C# parser; output inside code blocks requires review |
| `*.blade.php` | Rendered Blade markup and literal echoes | Bounded directive/echo heuristics; not PHP execution; unsupported constructs are limitations |
| `.twig`, `.jinja`, `.jinja2`, `.j2` | Rendered markup and literal template outputs | Shared Twig/Django/Jinja heuristics, not complete engine grammars; unsupported output constructs are limitations |
| `.razor`, plain `.php`, other extensions | Not scanned | Explicitly matched files are skipped and make the scan incomplete |

### Shared Text and Attribute Checks

- Checks text containing Unicode letters, plus `title`, `alt`, `placeholder`, `aria-label`, `aria-description`, and `label`.
- Checks `value` on button/submit/reset inputs; ordinary input values are not treated as UI labels.
- Recognizes `t()`/`$t()` and configured usage patterns within expressions. Inspects literal rendered branches/concatenations while avoiding condition operands and call arguments; it does not trace identifiers or runtime call results.
- Recognizes Angular `translate`/`transloco` pipes and directives, `i18n`, and `i18n-<attr>` exemptions.
- Recognizes Vue `v-t` and `i18n-t`; inspects literal content in `v-text`/`v-html` and bound UI attributes instead of treating every binding as translated.
- Recognizes React `Trans`, `FormattedMessage`, and `FormattedHTMLMessage` wrappers. Content translation exemptions do not automatically exempt independent UI attributes, including on nested children.
- Skips comments and HTML `script`/`style` content. Decodes numeric entities and a bounded named-entity set (including `amp`, `lt`, `gt`, `nbsp`, `quot`, `apos`) for text checks, not the complete HTML entity standard.

### Server-Template Preprocessing

Preprocessing masks source spans rather than deleting them, preserving line/column offsets. These are bounded heuristics, not full server-language parsers.

- Razor: masks `@* *@` comments, recognized directives, `@{ }`, `@code`/`@functions`, and control-flow syntax while retaining surrounding rendered markup. Ignores `@Model`/`@Localizer[...]` runtime expressions; `@("literal")` remains a text candidate. Detected output in `@{ }` blocks and interpolated/verbatim string output are limitations, not proof of translated content.
- Blade: masks `{{-- --}}`, `@php`/`@verbatim` blocks and recognized directive syntax, including `@lang`/`@choice`. Checks escaped/raw echoes for literal output; translation calls such as `__`, `trans`, `trans_choice`, `Lang::get`, and `Lang::choice` are not treated as rendered literals. Verbatim blocks and unknown directives require review; PHP-generated output is not executed or traced.
- Twig/Django/Jinja: masks `{# #}` comments and recognized `{% ... %}` tags; skips translation and comment blocks. Recognizes translation filters (`trans`, `transchoice`, `translate`) and ignores gettext-style call arguments. Other literal output remains a candidate. Raw/verbatim blocks, unsupported directives/output semantics, and malformed constructs are reported as limitations.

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

- `add:key`, synchronized `update:key`, and `validate` share `translateMany`: source message syntax is checked before sending that message, and returned messages are checked after restoration. Provider success alone is insufficient to pass the [pre-write gate](#translation-pre-write-gate-and-reports).
- `validate` batches eligible nonempty strings for the same target locale: at most **32 entries for OpenAI**, **128 for Google Cloud**, and **5,000 UTF-16 text code units per chunk** for either. Text length is measured after token masking; it is not a byte or model-token limit.
- Oversized strings and ICU typed/plural/select/selectordinal messages use individual requests instead of joining batches. Unofficial Google always uses individual requests. `add:key`/`update:key` remain one-string requests per target locale.
- OpenAI batch input is a JSON object keyed by opaque numeric IDs, not locale key paths. Responses must contain exactly those IDs, each with a string value; missing/extra IDs, invalid JSON, or wrong types reject the affected chunk.
- Google Cloud batches send an array in `q`; the response must have the corresponding number of translations with string values. Incorrect lengths/types reject the affected chunk.
- Rejected chunks and token-restoration errors become per-key failures. Any failure aborts the command before locale writes, including otherwise successful siblings; no empty-string fallback is used.
- Ordinary messages mask/restore common interpolation placeholders (`{name}`, `{{var}}`, `${name}`), printf tokens, HTML tags (including quoted attributes), and entities across **all three translated commands**, including singleton requests. Missing/modified tokens and tokens copied between entries are rejected. Tag order and unnumbered printf argument order are preserved; named and numbered placeholders may reorder.
- ICU messages are sent **unmasked** so branch text can translate, but do **not** bypass validation: source syntax and returned structure are checked. OpenAI's prompt asks for branch-text translation while preserving ICU arguments, types, styles, offsets, selectors, and tokens, with target-appropriate plural categories. Enforcement uses the checks below, not the prompt alone.

### ICU Message Checks

The shared quality checker implements a tested, bounded subset, not the entire ICU language or a message compiler:

- Supports nested `plural`, `select`, and `selectordinal`, required `other` branches, plural offsets/exact-number selectors, and apostrophe-friendly quoting. Checks argument identity/type/multiplicity and protected tokens within their original branches, including plural `#` markers.
- Supports `number`, `date`, and `time` arguments without a style or with standard named styles: number `integer`/`currency`/`percent`; date/time `short`/`medium`/`long`/`full`. Custom styles, skeletons, `choice`, and other unsupported ICU types fail explicitly.
- Preserves select labels, offsets, and exact-number selectors. Where `Intl.PluralRules` supports the target locale, checks cardinal/ordinal categories; locale-specific added branches inherit the source `other` branch's protected structure. Source categories may be omitted only when unsupported by that target. Unknown/unsupported locales retain source labels rather than assuming category rules.
- Malformed/unsupported source syntax is an error before that message is sent; returned structural changes are errors before locale writes. These checks do not evaluate every possible rendering or certify translated branch meaning. See `tests/quality.test.mjs` for the exercised cases.

### Timeouts, Retries, and Concurrency

- At most **4 HTTP requests** are in flight. Batches occupy one request slot; result order is preserved.
- Each request attempt has a **30-second timeout**, with **3 attempts total**, not 3 retries.
- Retry network errors/timeouts and HTTP 408/425/429/500/502/503/504; use 0.5s then 1s backoff, honoring numeric `Retry-After` up to 10s.
- Other statuses (such as 400/401/403/404) fail immediately. Exhausted network attempts include `failed after 3 attempts`; final HTTP failures retain provider-specific messages.
- Response shape/token/message failures use the [pre-write abort contract](#translation-pre-write-gate-and-reports). Review warnings can accompany success; a successful exit does not verify linguistic quality.

## Live Provider Evaluation

`tests/live-providers.test.mjs` is **opt-in**. With `I18N_LIVE_PROVIDER` unset, its live test skips in the default offline suite (`node --test tests/*.test.mjs`); its fail-closed gate tests still run offline. Ambient credentials alone do not enable live calls. Live evaluation has **not been run for these changes**; neither mocked tests nor these fixtures establish production readiness.

Before opting in, obtain explicit approval for the **exact destination, provider/model, credential use, and possible cost**. Run from the skill repository/installation, not a project catalog directory. Send only the bundled synthetic English fixtures to Spanish and German; the harness uses no project catalogs/configuration or dotenv files and does not write project data.

### Opt-in and Environment

- `I18N_LIVE_PROVIDER` must be exactly `openai` or `google`; even an empty defined value is rejected rather than skipped.
- `I18N_LIVE_CONFIRM` must be exactly `send-synthetic-fixtures`. Missing/different confirmation fails before provider construction.
- **Unset `OPENAI_BASE_URL` and `I18N_CLI_ENV_FILE`** (empty is still defined): the live harness rejects ambient destination/dotenv overrides. Supply credentials explicitly in the process environment, never in command text, URLs, reports, or source files.
- Official OpenAI requires nonempty `OPENAI_API_KEY`; default endpoint is `https://api.openai.com/v1/chat/completions`, default model `gpt-3.5-turbo`. `I18N_LIVE_MODEL` can select another approved model.
- Google requires nonempty `GOOGLE_API_KEY` and uses **only official Cloud Translation v2** at `https://translation.googleapis.com/language/translate/v2`. There is no unofficial/keyless Google fallback. Google rejects `I18N_LIVE_BASE_URL` and `I18N_LIVE_MODEL` if defined.
- For an approved OpenAI-compatible server, explicitly set `I18N_LIVE_BASE_URL` and nonempty `I18N_LIVE_MODEL`. The URL must be HTTP(S), without embedded credentials, query, or fragment; `/chat/completions` is appended unless already present. `OPENAI_API_KEY` is optional for a keyless custom server, but if supplied must be nonempty and will be sent there. Remove an unrelated ambient key before using a keyless server.
- Model identifiers must match `[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}` and must not contain `://`. The harness locks requests to the selected endpoint, rejects redirects, and isolates translator construction in an empty temporary directory.

After approval and secure environment credential setup, this example explicitly selects official OpenAI with its default model:

```bash
env -u OPENAI_BASE_URL -u I18N_CLI_ENV_FILE \
  -u I18N_LIVE_BASE_URL -u I18N_LIVE_MODEL \
  I18N_LIVE_PROVIDER=openai I18N_LIVE_CONFIRM=send-synthetic-fixtures \
  node --test tests/live-providers.test.mjs
```

For official Google, use the same command with `I18N_LIVE_PROVIDER=google` and supply `GOOGLE_API_KEY` securely in the environment. For a custom OpenAI endpoint/model, replace the corresponding `-u` options with explicitly approved `I18N_LIVE_BASE_URL`/`I18N_LIVE_MODEL` assignments. Do not run all tests with live opt-in accidentally inherited; leave `I18N_LIVE_PROVIDER` unset for ordinary offline runs.

### What the Evaluation Checks

- Per target: one singleton, two two-entry batches using four synthetic texts, and one separate simple two-branch ICU plural request. This is **8 logical requests**, capped at **24 HTTP attempts** including retries, with a 10-minute live-test timeout; it is not a token or monetary spending cap.
- Checks nonempty/non-source-identical output, Unicode/UTF-8 round-trip, placeholder preservation, absence of internal token leaks, the fixture's simple ICU selectors/count markers, and small Spanish/German lexical anchor sets. The fixture's ICU regex is not a general ICU parser.
- Lexical anchors are smoke checks, **not a fluency, tone, or complete-meaning guarantee**; valid synonyms can fail. Request/batch compatibility does not prove translation quality for real catalogs or all ICU syntax.
- TAP diagnostics identify provider/model/target and attempt count, suppressing provider responses, translated text, and credentials. Review any failure without exposing secrets; do not present an unrun or failed evaluation as production-tested.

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
| Translation failure | `Failed to translate "<key>" to <locale>:` followed by `N translation(s) failed. No locale files were modified; fix the provider or message and retry.` |
| Review warning | `Review "<key>" in <locale>:` |
| Invalid report destination | `Report destination must be a new file, not an existing file or locale/config path.` |
| OpenAI batch shape | `OpenAI batch response must contain exactly the requested IDs and string values.` |
| Protected token changed | `Provider changed a protected placeholder or markup token.` |

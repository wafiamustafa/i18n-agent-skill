import { fail, resolveApiKey } from "./core.mjs";

const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";

/** Credentials in a URL would leak into logs and process listings. */
function redactCredentials(value) {
  return value.replace(/(\/\/)[^/@]*@/, "$1***@");
}

function invalidBaseUrl(value) {
  return (
    `Invalid OpenAI base URL "${redactCredentials(value)}". ` +
    `Use an http(s) URL such as ${OPENAI_DEFAULT_BASE_URL} or http://localhost:11434/v1.`
  );
}

/** Resolve an explicit OpenAI-compatible endpoint: --base-url, then OPENAI_BASE_URL. */
export function resolveBaseUrl(flags) {
  const value = flags["base-url"] ?? process.env.OPENAI_BASE_URL;
  if (value === undefined) return undefined;

  const trimmed = String(value).trim().replace(/\/+$/, "");
  if (trimmed === "") fail("--base-url and OPENAI_BASE_URL cannot be empty.");

  let url;
  try {
    url = new URL(trimmed);
  } catch {
    fail(invalidBaseUrl(trimmed));
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    fail(invalidBaseUrl(trimmed));
  }
  if (url.username || url.password) {
    fail("OpenAI base URL must not embed credentials; keep the key in OPENAI_API_KEY.");
  }

  return trimmed;
}

function chatCompletionsUrl(baseUrl) {
  return baseUrl.endsWith("/chat/completions")
    ? baseUrl
    : `${baseUrl}/chat/completions`;
}

function openaiName(baseUrl) {
  return baseUrl === undefined ? "openai" : `openai (custom endpoint ${baseUrl})`;
}

export function providerLabel(flags) {
  if (!flags.translate) return "none (--no-translate)";

  // A malformed endpoint is a user error, not something to hide behind "unknown".
  const baseUrl = resolveBaseUrl(flags);

  if (flags.provider !== undefined) {
    assertKnownProvider(flags.provider);
    return flags.provider === "google" ? "google" : openaiName(baseUrl);
  }

  try {
    if (baseUrl !== undefined) return openaiName(baseUrl);
    return resolveApiKey("OPENAI_API_KEY") !== undefined
      ? "openai (OPENAI_API_KEY found)"
      : "google (default)";
  } catch {
    return "unknown";
  }
}

function assertKnownProvider(provider) {
  if (provider !== "google" && provider !== "openai") {
    fail(`Unknown translation provider "${provider}". Use "google" or "openai".`);
  }
}

/** Build a translator, mirroring the package's provider selection. */
export function createTranslator(flags) {
  if (!flags.translate) return null;

  if (flags.provider !== undefined) {
    assertKnownProvider(flags.provider);
    return flags.provider === "google"
      ? googleTranslator()
      : openaiTranslator(flags);
  }

  const useOpenAI =
    resolveApiKey("OPENAI_API_KEY") !== undefined ||
    resolveBaseUrl(flags) !== undefined;

  return useOpenAI ? openaiTranslator(flags) : googleTranslator();
}

function openaiTranslator(flags) {
  const customBaseUrl = resolveBaseUrl(flags);
  const baseUrl = customBaseUrl ?? OPENAI_DEFAULT_BASE_URL;
  const apiKey = resolveApiKey("OPENAI_API_KEY");

  if (customBaseUrl === undefined && apiKey === undefined) {
    fail(
      "OpenAI API key is required. Set OPENAI_API_KEY in the shell or a .env file, " +
        "or point --base-url at an OpenAI-compatible server."
    );
  }
  if (apiKey !== undefined && !apiKey.trim()) {
    fail("OpenAI API key cannot be empty.");
  }

  const model = flags.model ?? (customBaseUrl === undefined ? "gpt-3.5-turbo" : undefined);
  if (model === undefined) {
    fail(`Set --model to a model served by "${baseUrl}" (for example --model qwen2.5:7b-instruct).`);
  }

  const url = chatCompletionsUrl(baseUrl);
  const headers = { "Content-Type": "application/json" };
  if (apiKey !== undefined) headers.Authorization = `Bearer ${apiKey.trim()}`;

  return {
    name: "openai",
    async translate({ text, targetLocale, sourceLocale }) {
      const sourcePart = sourceLocale ? ` from ${sourceLocale}` : "";
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.3,
          messages: [
            {
              role: "system",
              content:
                `You are a professional translator. Translate the given text${sourcePart} ` +
                `to ${targetLocale}. Return ONLY the translated text, nothing else. ` +
                `Do not add quotes, explanations, or any extra formatting.`
            },
            { role: "user", content: text }
          ]
        })
      });

      if (!response.ok) {
        fail(
          customBaseUrl === undefined
            ? `OpenAI request failed (HTTP ${response.status}). Check OPENAI_API_KEY, model "${model}", and quota.`
            : `OpenAI-compatible request to ${url} failed (HTTP ${response.status}). Check that the server is running and serves model "${model}".`
        );
      }

      const payload = await response.json();
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== "string") {
        fail("OpenAI returned an unexpected response.");
      }

      return { text: content.trim(), provider: "openai" };
    }
  };
}

function googleTranslator() {
  const apiKey = resolveApiKey("GOOGLE_API_KEY");

  return {
    name: "google",
    async translate({ text, targetLocale, sourceLocale }) {
      if (apiKey !== undefined) {
        if (!apiKey.trim()) {
          fail(
            "Google API key cannot be empty. Set a valid GOOGLE_API_KEY for Google Cloud Translation."
          );
        }
        return translateGoogleCloud(text, targetLocale, sourceLocale, apiKey.trim());
      }

      return translateGoogleUnofficial(text, targetLocale, sourceLocale);
    }
  };
}

async function translateGoogleCloud(text, targetLocale, sourceLocale, apiKey) {
  const response = await fetch(
    "https://translation.googleapis.com/language/translate/v2",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey
      },
      body: JSON.stringify({
        q: text,
        target: targetLocale,
        format: "text",
        ...(sourceLocale && sourceLocale !== "auto" ? { source: sourceLocale } : {})
      })
    }
  );

  if (!response.ok) {
    fail(
      `Google Cloud Translation request failed (HTTP ${response.status}). ` +
        "Check your API key, Cloud Translation API access, billing, and quota."
    );
  }

  const payload = await response.json();
  const translation = payload?.data?.translations?.[0];
  if (typeof translation?.translatedText !== "string") {
    fail("Google Cloud Translation returned an invalid translation response.");
  }

  return { text: translation.translatedText, provider: "google" };
}

// Unofficial endpoint used by @vitalets/google-translate-api; personal,
// non-commercial use only.
async function translateGoogleUnofficial(text, targetLocale, sourceLocale) {
  const params = new URLSearchParams({
    client: "gtx",
    sl: sourceLocale ?? "auto",
    tl: targetLocale,
    dt: "t",
    q: text
  });

  const response = await fetch(
    `https://translate.googleapis.com/translate_a/single?${params.toString()}`
  );

  if (!response.ok) {
    fail(
      `Google Translate request failed (HTTP ${response.status}). ` +
        "Retry later or set GOOGLE_API_KEY for the official Cloud Translation API."
    );
  }

  const payload = await response.json();
  const segments = Array.isArray(payload?.[0]) ? payload[0] : [];
  const translated = segments
    .map((segment) => (Array.isArray(segment) ? segment[0] : ""))
    .filter((part) => typeof part === "string")
    .join("");

  if (!translated) {
    fail("Google Translate returned an empty translation.");
  }

  return { text: translated, provider: "google" };
}

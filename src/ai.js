// Unified AI Service Layer — provider-agnostic client-side AI calls
// All calls go directly from the browser to the user-configured provider endpoint,
// except a custom endpoint on desktop that refuses the app's origin, which is
// asked again from the main process (utils/aiTransport.js, #2536).

import { withLanguage, currentAiLanguage } from './utils/aiLanguage.js';
import { APPLE_PROVIDER, APPLE_MODEL, appleComplete, appleError, appleGuidedCheck, refreshAppleStatus } from './appleIntelligence.js';
import { NANO_PROVIDER, NANO_MODEL, nanoComplete, nanoError, refreshNanoStatus } from './geminiNano.js';
import { isOnDeviceProvider, onDeviceAvailable } from './onDeviceAi.js';
import { customEndpointFetch } from './utils/aiTransport.js';

const DEFAULT_CONFIG = {
  enabled: false,
  provider: 'openai',
  apiKey: '',
  model: 'gpt-4o-mini',
  baseUrl: '',
  // Every feature starts off: turning AI on before a key is entered must not
  // switch on features that cannot run. A saved config keeps its own choices.
  features: {
    voiceTaskInput: false,
    morningSummary: false,
    eveningReflection: false,
    weeklySummary: false,
    smartScheduling: false,
    durationEstimate: false,
    frameNudge: false,
    aiReschedule: false,
    aiSubtasks: false,
    brainDump: false,
  }
};

/**
 * Whether the configured provider can be called: an API key, or Ollama, which
 * runs locally and needs none (the same rule the briefings use before a call),
 * or a model on the device (Apple Intelligence, Gemini Nano), which needs none
 * either but has to be there: the device has to have the model, switched on
 * and downloaded. A key left in the config from another provider does not
 * stand in for that.
 */
export function aiHasCredentials(config) {
  if (isOnDeviceProvider(config?.provider)) return onDeviceAvailable(config.provider);
  return config?.provider === 'ollama' || !!(config?.apiKey && String(config.apiKey).trim());
}

/**
 * Is AI usable at all: switched on, with a provider that can answer. Every
 * AI surface outside Settings asks this (or `aiFeatureOn`), never
 * `config.enabled` alone, so switching AI on before a key is entered changes
 * nothing in the app.
 */
export function aiActive(config) {
  return !!config?.enabled && aiHasCredentials(config);
}

// A feature a provider is not offered, by feature key. Brain Dump on the two
// on-device models:
//
// Apple's. Over nine runs of one note on a Mac it took removing projects,
// goals and dates, and asking a paragraph at a time, to get the note's tasks
// back as a flat list, and it still dropped "Tuesday at 3pm" from a title
// with no date field left to hold it (docs/apple-intelligence.md, "What the
// model is like").
//
// Gemini Nano. It reads the note far better, and what it gets wrong cannot
// be seen in the review: over the runs of one note on a phone it
// twice left tasks out with nothing to say so, gave a task a deadline on the
// wrong day, dropped a deadline it had given the day before, and made a
// project one day and not the next. The answer changes with one word of the
// note or with the date (docs/gemini-nano.md, "What the model is like").
//
// Neither is the feature, so it is not offered there. Everything built for
// them is still in place (brainDump/limits.js `appleLimits` and
// `nanoLimits`, parts.js, rated.js, the prompt held in brainDump/fixtures)
// and still tested: to try a later model, take its entry out. The
// providers' other features are offered as before.
const NOT_OFFERED = Object.freeze({ brainDump: Object.freeze([APPLE_PROVIDER, NANO_PROVIDER]) });

/** Can `featureKey` run on `provider` at all. */
export function providerOffersFeature(provider, featureKey) {
  return !(NOT_OFFERED[featureKey] || []).includes(provider);
}

/**
 * Is one AI feature on. A saved feature flag counts only while AI is active:
 * configs saved before features defaulted off still carry `true` for every
 * feature, and Settings shows those as off and locked until a key is set.
 */
export function aiFeatureOn(config, key) {
  if (!aiActive(config) || !config.features?.[key]) return false;
  // Not on a provider that is not offered the feature, as the main one or
  // as the feature's own. No fallback here either: the feature is off until
  // the user gives it another provider.
  if (!providerOffersFeature(aiConfigForFeature(config, key).provider, key)) return false;
  // A feature with a provider of its own runs there or not at all: it never
  // falls back to the main one. The user chose where that feature's text
  // goes, and a missing key must not send it somewhere else.
  if (!featureProvider(config, key)) return true;
  const own = aiConfigForFeature(config, key);
  return aiHasCredentials(own) && !!own.model;
}

const PROVIDER_MODELS = {
  openai: [
    { id: 'gpt-4o-mini', label: 'GPT-4o Mini', recommended: true },
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'gpt-4.1-nano', label: 'GPT-4.1 Nano', light: true },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
  ],
  openrouter: [
    { id: 'openai/gpt-4o-mini', label: 'GPT-4o Mini', recommended: true },
    { id: 'openai/gpt-4o', label: 'GPT-4o' },
    { id: 'anthropic/claude-haiku-4-5', label: 'Claude Haiku 4.5' },
    { id: 'anthropic/claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B' },
  ],
  // Anthropic's list is fetchable too (GET /v1/models); these are the
  // starting point, current as of 2026-10-04.
  anthropic: [
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', recommended: true },
    { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { id: 'claude-fable-5-1', label: 'Claude Fable 5.1' },
  ],
  // STALE LISTS ARE A BUG CLASS (2026-10-03, field report): the 2.0 and the
  // 2.5 preview ids here were retired by Google and every Gemini feature
  // failed with "model not found" until a code change. The list is a
  // starting point only: Settings can fetch the provider's live model list
  // (fetchProviderModels) and any id can be typed by hand.
  gemini: [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', recommended: true },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', light: true },
  ],
  ollama: [
    { id: 'llama3.2', label: 'Llama 3.2', recommended: true, light: true },
    { id: 'mistral', label: 'Mistral' },
    { id: 'gemma2', label: 'Gemma 2' },
  ],
  // One model, the system's, and a small one (src/appleIntelligence.js).
  [APPLE_PROVIDER]: [
    { id: APPLE_MODEL, label: 'Apple Intelligence', recommended: true, light: true },
  ],
  // The same on Android: the system's Gemini Nano (src/geminiNano.js).
  [NANO_PROVIDER]: [
    { id: NANO_MODEL, label: 'Gemini Nano', recommended: true, light: true },
  ],
  custom: [],
};

const PROVIDER_LABELS = {
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  ollama: 'Ollama (Local)',
  [APPLE_PROVIDER]: 'Apple Intelligence (on this device)',
  [NANO_PROVIDER]: 'Gemini Nano (on this device)',
  custom: 'Custom (OpenAI-compatible)',
};

/**
 * A feature's own provider, when the user chose one that is not the main one
 * (docs/brain-dump-spec.md, "Model choice"): `{ provider, apiKey, baseUrl }`,
 * or null when the feature runs on the main provider. `featureProviders` is
 * `{ [featureKey]: { provider, apiKey, baseUrl } }`. The key is the feature's
 * own: the main provider's key is never sent to another provider.
 */
export function featureProvider(config, featureKey) {
  const own = config?.featureProviders?.[featureKey];
  const provider = typeof own?.provider === 'string' ? own.provider : '';
  if (!provider || provider === config?.provider || !PROVIDER_LABELS[provider]) return null;
  return {
    provider,
    apiKey: typeof own.apiKey === 'string' ? own.apiKey : '',
    baseUrl: typeof own.baseUrl === 'string' ? own.baseUrl : '',
  };
}

/** Does this config call `provider` for anything: as the main provider, or as a feature's own. */
export function aiConfigUsesProvider(config, provider) {
  if (config?.provider === provider) return true;
  return Object.keys(config?.featureProviders || {}).some((key) => featureProvider(config, key)?.provider === provider);
}

/**
 * The config after the user picks `next` as a feature's provider ('' is
 * "Same as above"). A key belongs to one provider: it is kept across "Same
 * as above" and back (`last`), and dropped when another provider is chosen,
 * so a key entered for one is never sent to another. Pure.
 */
export function withFeatureProvider(config, featureKey, next) {
  const all = { ...(config.featureProviders || {}) };
  const current = all[featureKey] || {};
  const remembered = current.provider || current.last || '';
  if (!next || next === config.provider) {
    if (remembered) all[featureKey] = { ...current, provider: '', last: remembered };
    else delete all[featureKey];
  } else if (next === remembered) {
    all[featureKey] = { ...current, provider: next };
  } else {
    all[featureKey] = { provider: next, apiKey: '', baseUrl: next === 'ollama' ? 'http://localhost:11434' : '' };
  }
  return { ...config, featureProviders: all };
}

/** The config after a feature's model is chosen for the provider it runs on (`null` clears it). Pure. */
export function withFeatureModel(config, featureKey, id) {
  const provider = featureProvider(config, featureKey)?.provider || config.provider;
  const forFeature = { ...(config.featureModels?.[featureKey] || {}) };
  if (id === null) delete forFeature[provider];
  else forFeature[provider] = id;
  return { ...config, featureModels: { ...(config.featureModels || {}), [featureKey]: forFeature } };
}

/**
 * The model a provider is called with when nothing was chosen for it: the
 * first of its refreshed list, else the recommended built-in one. Empty for a
 * provider with no list (a custom endpoint): the model has to be typed.
 */
export function defaultModelFor(config, provider) {
  // An on-device provider has one model, the system's, and no list to refresh.
  if (isOnDeviceProvider(provider)) return PROVIDER_MODELS[provider][0].id;
  const refreshed = config?.modelLists?.[provider];
  if (refreshed?.length) return refreshed[0].id;
  const builtIn = PROVIDER_MODELS[provider] || [];
  return (builtIn.find((m) => m.recommended) || builtIn[0])?.id || '';
}

/**
 * A feature's own model, when the user chose one (docs/brain-dump-spec.md,
 * "Model choice"). `featureModels` is `{ [featureKey]: { [provider]: id } }`:
 * keyed by provider, so switching provider and back keeps each choice, and a
 * choice made for one provider is never sent to another. The provider is the
 * feature's own when it has one. Null means the feature runs on that
 * provider's usual model.
 */
export function featureModel(config, featureKey) {
  const provider = featureProvider(config, featureKey)?.provider || config?.provider;
  const id = config?.featureModels?.[featureKey]?.[provider];
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

/**
 * The config a feature's calls use: its own provider, key and address when it
 * has them, else the main ones; its own model when it has one. With a
 * provider of its own and no model chosen it is that provider's default,
 * never the main model: that id belongs to the main provider.
 */
export function aiConfigForFeature(config, featureKey) {
  const own = featureProvider(config, featureKey);
  const model = featureModel(config, featureKey);
  if (!own) return model ? { ...config, model } : config;
  return { ...config, ...own, model: model || defaultModelFor(config, own.provider) };
}

/**
 * A built-in model marked as a light one: fine for the small prompts, weak on
 * a long extraction. Advice only: a model the lists do not know is never
 * called light, and nothing is refused on this.
 */
export function isLightModel(provider, modelId) {
  return !!(PROVIDER_MODELS[provider] || []).find((m) => m.id === modelId)?.light;
}

// Load config from localStorage
export function loadAIConfig() {
  try {
    const raw = localStorage.getItem('day-planner-ai-config');
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_CONFIG, ...parsed, features: { ...DEFAULT_CONFIG.features, ...parsed.features } };
    }
  } catch {}
  return { ...DEFAULT_CONFIG };
}

// Save config to localStorage
export function saveAIConfig(config) {
  localStorage.setItem('day-planner-ai-config', JSON.stringify(config));
}

// Get base URL for a provider
function getBaseUrl(config) {
  switch (config.provider) {
    case 'openai':
      return 'https://api.openai.com/v1';
    case 'anthropic':
      return 'https://api.anthropic.com/v1';
    case 'gemini':
      return `https://generativelanguage.googleapis.com/v1beta/models/${config.model}`;
    case 'ollama':
      return config.baseUrl || 'http://localhost:11434';
    case 'openrouter':
      return 'https://openrouter.ai/api/v1';
    case 'custom':
      return config.baseUrl || '';
    default:
      return '';
  }
}

/** The request was cancelled by its caller (options.signal). Never retried. */
export class AiAbortedError extends Error {
  constructor() {
    super('The AI request was cancelled');
    this.name = 'AbortError';
    this.code = 'AI_ABORTED';
  }
}

/**
 * The answer stopped at the output limit, so whatever came back is a
 * fragment. `model` is the one that was asked, for a message that names it.
 */
export class AiTruncatedError extends Error {
  constructor(model) {
    super('The AI answer was cut off before it finished');
    this.name = 'AiTruncatedError';
    this.code = 'AI_TRUNCATED';
    this.model = model;
  }
}

/** A provider's refusal, with the HTTP status beside its message. */
function apiError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const isAbort = (err, signal) => err?.name === 'AbortError' || !!signal?.aborted;

// Retry a fetch-based operation with exponential backoff for transient errors
// (500, 502, 503, 504, 429, network failures). Retries up to 3 times. A
// cancelled request is not a failure to retry: it ends at once, also while
// waiting between attempts.
async function withRetry(fn, maxRetries = 3, signal = undefined) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) throw new AiAbortedError();
    try {
      return await fn();
    } catch (err) {
      if (isAbort(err, signal)) throw new AiAbortedError();
      lastError = err;
      const isRetryable =
        err.name === 'TypeError' ||                     // network failure / fetch error
        /\b(500|502|503|504|529)\b/.test(err.message) ||  // server errors
        /\b429\b/.test(err.message) ||                  // rate limit
        /overloaded/i.test(err.message);
      if (!isRetryable || attempt === maxRetries) throw err;
      await new Promise((resolve) => {
        const timer = setTimeout(done, 1000 * 2 ** attempt); // 1s, 2s, 4s
        function done() { signal?.removeEventListener?.('abort', done); clearTimeout(timer); resolve(); }
        signal?.addEventListener?.('abort', done, { once: true });
      });
    }
  }
  throw lastError;
}

// Make a completion request to the configured provider (with automatic retry).
// Every prompt passes through here, so this is where the answer's language is
// set: the system prompt gains a last paragraph naming the app's current
// language (utils/aiLanguage.js, #1789). Callers never do this themselves.
//
// `options` are per call, and a call without them sends what it always sent:
//   maxOutputTokens  the output limit, where the provider needs one stated
//                    (Anthropic: ANTHROPIC_MAX_TOKENS unless a call says
//                    otherwise). The OpenAI-shaped providers and Gemini keep
//                    their own default, which is the model's maximum.
//   json             ask for the provider's JSON mode, where it has one. A
//                    provider that refuses the parameter is asked once more
//                    without it; aiJSON's extractor reads either answer.
//   numCtx           Ollama's context window for this request. Its default
//                    is a few thousand tokens and it drops the overflow
//                    without an error.
//   schema           the shape of a JSON answer, for a provider that can be
//                    held to one while it writes (the on-device model; the
//                    notation is in appleIntelligence.js). The others ignore
//                    it: the prompt still has to describe the shape.
//   signal           an AbortSignal; a cancelled call throws AiAbortedError
//                    and is not retried.
//   language         null leaves the language paragraph out, for a prompt
//                    that states the language of its answer itself.
//
// Anthropic's limit covers the model's thinking as well as its answer, and the
// current models think before every answer: at the 1024 this was, a weekly
// summary or a day's schedule could spend the whole limit before its first
// word. It is a ceiling, not a target (only tokens produced are billed), and
// 8192 is the largest value every model back to the 3.5 generation accepts,
// so a hand-entered older model id is not refused for it.
const ANTHROPIC_MAX_TOKENS = 8192;

export async function aiComplete(systemPrompt, userMessage, config, options = {}) {
  const { text, truncated } = await aiCompleteDetailed(systemPrompt, userMessage, config, options);
  // Cut off before a word of the answer (the limit went on thinking): an
  // error, as it was before truncation was read, never an empty answer.
  if (truncated && !text) throw new AiTruncatedError(config?.model);
  return text;
}

/**
 * aiComplete, with how the answer ended: `{ text, truncated }`. `truncated`
 * is the provider saying it stopped at the output limit, which the text
 * alone cannot show.
 */
export async function aiCompleteDetailed(systemPrompt, userMessage, config, options = {}) {
  if (!config?.enabled || !aiHasCredentials(config)) {
    throw new Error('AI is not configured');
  }

  const localized = options.language === null ? systemPrompt : withLanguage(systemPrompt, currentAiLanguage());
  try {
    return await withRetry(() => _aiComplete(localized, userMessage, config, options), 3, options.signal);
  } catch (err) {
    // JSON mode is a help, not a requirement: a model or endpoint that
    // refuses the parameter (400) still gets the question.
    if (!options.json || err?.status !== 400) throw err;
    return withRetry(() => _aiComplete(localized, userMessage, config, { ...options, json: false }), 3, options.signal);
  }
}

async function _aiComplete(systemPrompt, userMessage, config, options = {}) {
  const { provider, apiKey, model } = config;
  const { signal } = options;

  switch (provider) {
    case 'openai':
    case 'openrouter':
    case 'custom': {
      const base = provider === 'custom' ? (config.baseUrl || '') : getBaseUrl(config);
      const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      };
      if (provider === 'openrouter') headers['HTTP-Referer'] = 'https://dayglance.app';
      // A custom endpoint may send no CORS headers for the app's origin; on
      // desktop that request is retried from the main process (#2536).
      const send = provider === 'custom' ? customEndpointFetch : (url, init) => fetch(url, init);
      const res = await send(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
          temperature: 0.3,
          // Not sent to a custom endpoint: what it accepts is unknown.
          ...(options.json && provider !== 'custom' ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw apiError(err.error?.message || `${PROVIDER_LABELS[provider] || provider} API error: ${res.status}`, res.status);
      }
      const data = await res.json();
      const choice = data.choices?.[0];
      const truncated = choice?.finish_reason === 'length';
      const content = choice?.message?.content;
      if (content == null && !truncated) throw new Error(`Unexpected response format from ${PROVIDER_LABELS[provider] || provider} API`);
      return { text: content ?? '', truncated };
    }

    case 'anthropic': {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        signal,
        body: JSON.stringify({
          model,
          max_tokens: options.maxOutputTokens ?? ANTHROPIC_MAX_TOKENS,
          system: systemPrompt,
          messages: [
            { role: 'user', content: userMessage },
          ],
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw apiError(err.error?.message || `Anthropic API error: ${res.status}`, res.status);
      }
      const data = await res.json();
      // A safety decline is an answer (HTTP 200) with nothing to read.
      if (data.stop_reason === 'refusal') throw new Error('The model declined this request');
      const truncated = data.stop_reason === 'max_tokens';
      // The answer is the TEXT blocks, wherever they sit. On the current
      // models thinking is on by default, so the first block is a thinking
      // block (with empty text) and the answer comes after it: reading
      // content[0] alone found nothing there (#2488 field report).
      const blocks = Array.isArray(data.content) ? data.content : [];
      const texts = blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string');
      if (!texts.length && !truncated) throw new Error('Unexpected response format from Anthropic API');
      return { text: texts.map((b) => b.text).join(''), truncated };
    }

    case 'gemini': {
      const base = getBaseUrl(config);
      const res = await fetch(`${base}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ parts: [{ text: userMessage }] }],
          generationConfig: { temperature: 0.3, ...(options.json ? { responseMimeType: 'application/json' } : {}) },
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw apiError(err.error?.message || `Gemini API error: ${res.status}`, res.status);
      }
      const data = await res.json();
      const candidate = data.candidates?.[0];
      const truncated = candidate?.finishReason === 'MAX_TOKENS';
      const geminiText = candidate?.content?.parts?.[0]?.text;
      if (geminiText == null && !truncated) throw new Error('Unexpected response format from Gemini API');
      return { text: geminiText ?? '', truncated };
    }

    case 'ollama': {
      const base = config.baseUrl || 'http://localhost:11434';
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
          stream: false,
          ...(options.json ? { format: 'json' } : {}),
          ...(options.numCtx ? { options: { num_ctx: options.numCtx } } : {}),
        }),
      });
      if (!res.ok) {
        throw apiError(`Ollama error: ${res.status}`, res.status);
      }
      const data = await res.json();
      return { text: data.message.content, truncated: data.done_reason === 'length' };
    }

    // The system's own model, through the native shell. It has no JSON mode
    // and no output limit to state: aiJSON's extractor reads its answer, and
    // an answer that outgrows the window is an error, not a fragment.
    case APPLE_PROVIDER:
      return appleComplete(systemPrompt, userMessage, { signal, schema: options.schema });

    // Android's on-device model, through the shell. No JSON mode and no
    // schema it can be held to at run time: aiJSON's extractor reads its
    // answer. It does say when it stopped at the output ceiling.
    case NANO_PROVIDER:
      return nanoComplete(systemPrompt, userMessage, { signal, maxOutputTokens: options.maxOutputTokens });

    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

// Request JSON-structured output from the AI — parses and validates the response.
// A cut-off answer is refused before it is read: it never holds the whole
// structure, and the extractor below matches from the first brace to the last,
// so a cut-off array could otherwise be read as its first complete element.
export async function aiJSON(systemPrompt, userMessage, config, options = {}) {
  const { text: raw, truncated } = await aiCompleteDetailed(systemPrompt, userMessage, config, options);
  if (truncated) throw new AiTruncatedError(config?.model);
  return parseAiJSON(raw);
}

/**
 * The JSON in a model's answer. Throws `code: 'AI_JSON'` when there is none.
 * Exported for a caller that keeps the answer's text to show when it cannot
 * be used (Generate subtasks); everything else goes through `aiJSON`.
 */
export function parseAiJSON(raw) {
  // Extract JSON from the response (handles ```json fences and bare JSON)
  const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/) || raw.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  // Both carry a code, so a caller can tell "the model answered, unreadably"
  // from a provider or network failure without reading the message.
  if (!jsonMatch) {
    throw Object.assign(new Error('AI response did not contain valid JSON'), { code: 'AI_JSON' });
  }
  // Strict first. Only an answer that fails that is read leniently: the
  // object inside a fence that held more than the object, and the comma a
  // small model leaves after the last entry of a list.
  const candidates = [jsonMatch[1]];
  const braces = raw.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (braces && braces[1] !== jsonMatch[1]) candidates.push(braces[1]);
  const readings = [
    ...candidates,
    ...candidates.map(withoutTrailingCommas),
    ...candidates.map((text) => withoutTrailingCommas(withMatchedBrackets(text))),
  ];
  for (const candidate of readings) {
    try {
      return JSON.parse(candidate);
    } catch { /* the next reading */ }
  }
  throw Object.assign(new Error('Failed to parse AI JSON response'), { code: 'AI_JSON' });
}

function withoutTrailingCommas(text) {
  return text.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * A small model closes a list with `}` or an object with `]`, or closes once
 * too often: `{ "subtasks": [ { "title": "a" } } }`. Each closer is made the
 * one its opener needs, and a closer with nothing open is dropped.
 *
 * A bracket that was never closed is NOT closed here. That is a cut-off
 * answer, and closing it would pass the first part of a list off as the whole
 * (see aiJSON): the text is returned as it came, and the parse fails.
 */
export function withMatchedBrackets(text) {
  const CLOSER = { '{': '}', '[': ']' };
  const open = [];
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < text.length) out += text[++i];
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '{' || ch === '[') {
      open.push(ch);
      out += ch;
    } else if (ch === '}' || ch === ']') {
      if (open.length) out += CLOSER[open.pop()];
    } else {
      out += ch;
    }
  }
  return open.length || inString ? text : out;
}

// Check if a provider supports audio transcription
// openrouter does not expose a Whisper endpoint; anthropic/ollama have no transcription API.
export function supportsTranscription(config) {
  return ['openai', 'custom', 'gemini'].includes(config?.provider);
}

// Transcribe audio using the configured AI provider
// Uses OpenAI Whisper API for openai/custom, Gemini multimodal for gemini
export async function aiTranscribe(audioBlob, config) {
  if (!config?.enabled || !aiHasCredentials(config)) {
    throw new Error('AI is not configured');
  }

  return withRetry(() => _aiTranscribe(audioBlob, config));
}

async function _aiTranscribe(audioBlob, config) {
  const { provider, apiKey, model } = config;

  switch (provider) {
    case 'openai':
    case 'custom': {
      const base = provider === 'custom' ? (config.baseUrl || '') : 'https://api.openai.com/v1';
      // m4a is AAC-in-MP4 (what iOS records); Whisper accepts it explicitly.
      // audio/mp4 blobs from the native bridge are m4a, not generic mp4 video.
      const ext = audioBlob.type?.includes('m4a') ? 'm4a'
                : audioBlob.type?.includes('mp4') ? 'm4a'
                : 'webm';
      const formData = new FormData();
      formData.append('file', audioBlob, `recording.${ext}`);
      formData.append('model', 'whisper-1');
      const res = await fetch(`${base}/audio/transcriptions`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}` },
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const hint = provider === 'custom' && res.status >= 500
          ? ' (your custom endpoint may not support audio transcription — try OpenAI or Gemini directly)'
          : '';
        throw new Error(err.error?.message || `Transcription API error: ${res.status}${hint}`);
      }
      const data = await res.json();
      return data.text;
    }

    case 'gemini': {
      const buffer = await audioBlob.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);
      const base = `https://generativelanguage.googleapis.com/v1beta/models/${model}`;
      const res = await fetch(`${base}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{
            parts: [
              { inlineData: { mimeType: audioBlob.type || 'audio/webm', data: base64 } },
              { text: 'Transcribe this audio recording exactly as spoken. Return only the transcription text, nothing else.' }
            ]
          }]
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error?.message || `Gemini transcription error: ${res.status}`);
      }
      const data = await res.json();
      const transcribedText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (transcribedText == null) throw new Error('Unexpected response format from Gemini transcription API');
      return transcribedText;
    }

    default:
      throw new Error(`${PROVIDER_LABELS[provider] || provider} does not support audio transcription. Use the text input instead.`);
  }
}

// Test connection to the configured provider
/**
 * The model ids a provider's list endpoint reports, as the picker shows
 * them. Pure: `data` is the endpoint's JSON body.
 *   gemini   → {models:[{name:'models/x', displayName, supportedGenerationMethods}]}
 *   openai-shaped (openai, custom, openrouter) → {data:[{id}]}
 *   ollama   → {models:[{name}]}
 * Anthropic has no browser-reachable list; its ids are typed or chosen.
 */
export function parseModelList(provider, data) {
  const out = [];
  if (provider === 'gemini') {
    for (const m of data?.models || []) {
      const name = String(m?.name || '');
      if (!name) continue;
      const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      if (methods.length && !methods.includes('generateContent')) continue;
      const id = name.replace(/^models\//, '');
      out.push({ id, label: typeof m.displayName === 'string' && m.displayName ? `${m.displayName} (${id})` : id });
    }
  } else if (provider === 'ollama') {
    for (const m of data?.models || []) if (typeof m?.name === 'string' && m.name) out.push({ id: m.name, label: m.name });
  } else if (provider === 'anthropic') {
    for (const m of data?.data || []) {
      if (typeof m?.id !== 'string' || !m.id) continue;
      out.push({ id: m.id, label: typeof m.display_name === 'string' && m.display_name ? `${m.display_name} (${m.id})` : m.id });
    }
  } else {
    for (const m of data?.data || []) if (typeof m?.id === 'string' && m.id) out.push({ id: m.id, label: m.id });
  }
  const seen = new Set();
  return out.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true))).sort((a, b) => a.id.localeCompare(b.id));
}

/** Ask the configured provider which models it offers. Throws on failure. */
export async function fetchProviderModels(config) {
  const provider = config?.provider;
  let url;
  const headers = {};
  switch (provider) {
    case 'gemini':
      url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200';
      headers['x-goog-api-key'] = config.apiKey;
      break;
    case 'anthropic':
      // The same direct-from-browser headers the messages call uses. The
      // list is paged (has_more / last_id); pages are followed below.
      url = 'https://api.anthropic.com/v1/models?limit=1000';
      headers['x-api-key'] = config.apiKey;
      headers['anthropic-version'] = '2023-06-01';
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
      break;
    case 'openai':
      url = 'https://api.openai.com/v1/models';
      headers.Authorization = `Bearer ${config.apiKey}`;
      break;
    case 'openrouter':
      url = 'https://openrouter.ai/api/v1/models';
      headers.Authorization = `Bearer ${config.apiKey}`;
      break;
    case 'custom':
      url = `${String(config.baseUrl || '').replace(/\/+$/, '')}/models`;
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
      break;
    case 'ollama':
      url = `${String(config.baseUrl || 'http://localhost:11434').replace(/\/+$/, '')}/api/tags`;
      break;
    default:
      throw new Error(`No model list for ${PROVIDER_LABELS[provider] || provider}`);
  }
  const send = provider === 'custom' ? customEndpointFetch : (url, init) => fetch(url, init);
  const page = async (pageUrl) => {
    const res = await send(pageUrl, { headers });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json())?.error?.message || ''; } catch { /* no body */ }
      throw new Error(detail || `HTTP ${res.status}`);
    }
    return res.json();
  };
  let data = await page(url);
  if (provider === 'anthropic') {
    // Follow the cursor, bounded, folding every page into one data array.
    const all = [...(data?.data || [])];
    for (let i = 0; i < 10 && data?.has_more && data?.last_id; i++) {
      data = await page(`${url}&after_id=${encodeURIComponent(data.last_id)}`);
      all.push(...(data?.data || []));
    }
    data = { data: all };
  }
  const models = parseModelList(provider, data);
  if (!models.length) throw new Error('The provider returned no models');
  return models;
}

// The on-device model answers a plain question on any device that has it.
// Whether it can also be held to a schema (which is what makes its JSON
// reliable) is a second thing, and the one that has gone wrong: so the test
// asks for one and says what happened, in a line a person can read back.
async function appleConnectionDetail(config) {
  if (config?.provider !== APPLE_PROVIDER) return {};
  const check = await appleGuidedCheck();
  return {
    detail: check.ok
      ? `Structured answers: working (${(check.ms / 1000).toFixed(1)} s)`
      : `Structured answers: not working here (${check.why}). The app asks in plain words instead.`,
  };
}

// What the device said about Gemini Nano, in a line a person can read back:
// the model it runs differs between phones, and so does its window.
function nanoConnectionDetail(config, status) {
  if (config?.provider !== NANO_PROVIDER || !status) return {};
  return { detail: `Model: ${status.model || 'Gemini Nano'} · input limit ${status.tokenLimit} tokens` };
}

export async function testConnection(config) {
  let nano = null;
  if (config?.provider === NANO_PROVIDER) {
    // Ask the device now: the model may have just finished downloading.
    nano = await refreshNanoStatus();
    if (nano.state !== 'available') {
      const waiting = nano.state === 'downloadable' || nano.state === 'downloading';
      return { success: false, message: nanoError(waiting ? 'notReady' : 'unavailable').message, ollamaHelp: null };
    }
  }
  if (config?.provider === APPLE_PROVIDER) {
    // Ask the device now: the user may have just switched it on. A model that
    // cannot answer says why, not "AI is not configured".
    const { state } = await refreshAppleStatus();
    if (state !== 'available') {
      return { success: false, message: appleError(state === 'modelNotReady' ? 'notReady' : 'unavailable').message, ollamaHelp: null };
    }
  }
  try {
    const result = await aiComplete(
      'You are a helpful assistant. Respond with exactly: "Connection successful"',
      'Test',
      { ...config, enabled: true }
    );
    return { success: true, message: result.trim(), ...(await appleConnectionDetail(config)), ...nanoConnectionDetail(config, nano) };
  } catch (err) {
    const isOllama = config.provider === 'ollama';
    const isNetworkError = err.message === 'Failed to fetch' || err.name === 'TypeError';
    return {
      success: false,
      message: err.message,
      ollamaHelp: isOllama && isNetworkError
        ? 'Could not reach Ollama. Make sure it\'s running and CORS is enabled for this origin. See setup guide →'
        : isOllama && !isNetworkError
        ? err.message
        : null,
    };
  }
}

export { DEFAULT_CONFIG, PROVIDER_MODELS, PROVIDER_LABELS };

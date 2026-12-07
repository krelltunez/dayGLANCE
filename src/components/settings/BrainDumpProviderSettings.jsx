// Settings → AI Features: Brain Dump's own provider and model
// (docs/brain-dump-spec.md, "Model choice"). Both are optional. Left on "Same
// as above" the feature runs on the main provider and its model.
//
// A provider of its own comes with a key of its own: the main provider's key
// is never sent anywhere else. And the feature then runs there or not at all
// (`aiFeatureOn`): it does not fall back to the main provider, because the
// user chose where a pasted text goes.
import React, { useState } from 'react';
import { Key, Loader, Server, Wifi } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  aiConfigForFeature, aiHasCredentials, defaultModelFor, featureModel, featureProvider, isLightModel,
  PROVIDER_LABELS, PROVIDER_MODELS, providerOffersFeature, testConnection, withFeatureModel, withFeatureProvider,
} from '../../ai.js';
import { APPLE_PROVIDER } from '../../appleIntelligence.js';
import { NANO_PROVIDER } from '../../geminiNano.js';
import { isOnDeviceProvider, onDeviceOffered } from '../../onDeviceAi.js';
import OnDeviceModelNotice from './OnDeviceModelNotice.jsx';

const FEATURE = 'brainDump';

export default function BrainDumpProviderSettings({ aiConfig, setAiConfig, darkMode, borderClass, textSecondary }) {
  const { t } = useTranslation();
  // The test of the feature's own provider: null, 'testing', or its result.
  const [test, setTest] = useState(null);

  const own = featureProvider(aiConfig, FEATURE);
  const config = aiConfigForFeature(aiConfig, FEATURE);
  const provider = config.provider;
  const onDevice = isOnDeviceProvider(provider);
  const ready = aiHasCredentials(config);
  // The provider the feature would run on is not offered it (ai.js): the
  // feature is off until another one is chosen here.
  const offered = providerOffersFeature(provider, FEATURE);
  const input = `w-full px-3 py-1.5 border ${borderClass} rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500 ${darkMode ? 'bg-gray-700 text-white' : 'bg-white text-stone-900'} text-xs`;

  const label = (key) => (
    key === 'ollama' ? t('settings.aiProviderOllama', { defaultValue: 'Ollama (Local)' })
      : key === APPLE_PROVIDER ? t('settings.aiProviderApple')
        : key === NANO_PROVIDER ? t('settings.aiProviderNano')
        : key === 'custom' ? t('settings.aiProviderCustom', { defaultValue: 'Custom (OpenAI-compatible)' })
          : PROVIDER_LABELS[key]
  );
  const setOwn = (patch) => {
    setTest(null);
    setAiConfig((prev) => ({
      ...prev,
      featureProviders: { ...(prev.featureProviders || {}), [FEATURE]: { ...(prev.featureProviders?.[FEATURE] || {}), ...patch } },
    }));
  };

  // The model, for the provider the feature runs on.
  const listed = (aiConfig.modelLists?.[provider]?.length ? aiConfig.modelLists[provider] : PROVIDER_MODELS[provider]) || [];
  const ownModel = featureModel(aiConfig, FEATURE);
  const usual = own ? defaultModelFor(aiConfig, provider) : aiConfig.model;
  const stored = aiConfig.featureModels?.[FEATURE]?.[provider];
  // A provider with no model of its own to fall back on (a custom endpoint)
  // has to be given one: the field is open from the start.
  const typing = (stored !== undefined && !listed.some((m) => m.id === ownModel)) || !usual;
  const setModel = (id) => { setTest(null); setAiConfig((prev) => withFeatureModel(prev, FEATURE, id)); };

  return (
    <div className="ml-10 space-y-2" data-ai-brain-dump-provider>
      <div className="space-y-1">
        <label className={`block text-xs ${textSecondary}`}>{t('settings.aiBrainDumpProvider')}</label>
        <select
          data-ai-brain-dump-provider-select
          value={own ? provider : ''}
          onChange={(e) => { setTest(null); setAiConfig((prev) => withFeatureProvider(prev, FEATURE, e.target.value)); }}
          className={input}
        >
          <option value="">{t('settings.aiBrainDumpProviderSame', { provider: label(aiConfig.provider) })}</option>
          {Object.keys(PROVIDER_LABELS)
            .filter((key) => key !== aiConfig.provider)
            // Listed only where the device could run it, as in the main list.
            .filter((key) => !isOnDeviceProvider(key) || key === provider || onDeviceOffered(key))
            // And only where the feature runs. One saved before stays listed, with the notice below.
            .filter((key) => key === provider || providerOffersFeature(key, FEATURE))
            .map((key) => <option key={key} value={key}>{label(key)}</option>)}
        </select>
      </div>

      {!offered && (
        <p className="text-xs text-amber-500" data-ai-brain-dump-not-offered>
          {t('settings.aiBrainDumpNotOffered', { provider: label(provider) })}
        </p>
      )}

      {own && offered && (
        <>
          {onDevice
            ? <OnDeviceModelNotice provider={provider} textSecondary={textSecondary} />
            : (
              <p className={`text-xs ${textSecondary}`} data-ai-brain-dump-provider-hint>
                {t('settings.aiBrainDumpProviderHint', { provider: label(provider) })}
              </p>
            )}
          {!onDevice && provider !== 'ollama' && (
            <div className="space-y-1">
              <label className={`block text-xs ${textSecondary}`}><Key size={11} className="inline mr-1" />{t('settings.aiApiKey')}</label>
              <input
                type="password"
                data-ai-brain-dump-provider-key
                placeholder={provider === 'openai' ? 'sk-...' : provider === 'anthropic' ? 'sk-ant-...' : t('settings.aiApiKey')}
                value={own.apiKey}
                onChange={(e) => setOwn({ apiKey: e.target.value })}
                className={input}
              />
            </div>
          )}
          {(provider === 'ollama' || provider === 'custom') && (
            <div className="space-y-1">
              <label className={`block text-xs ${textSecondary}`}>
                <Server size={11} className="inline mr-1" />
                {provider === 'ollama' ? t('settings.aiOllamaUrl', { defaultValue: 'Ollama URL' }) : t('settings.aiBaseUrl', { defaultValue: 'Base URL' })}
              </label>
              <input
                type="url"
                data-ai-brain-dump-provider-url
                placeholder={provider === 'ollama' ? 'http://localhost:11434' : 'https://your-endpoint.com/v1'}
                value={own.baseUrl}
                onChange={(e) => setOwn({ baseUrl: e.target.value })}
                className={input}
              />
            </div>
          )}
          {!onDevice && !ready && (
            <p className="text-xs text-amber-500" data-ai-brain-dump-provider-needs-key>
              {t('settings.aiBrainDumpProviderNeedsKey', { provider: label(provider) })}
            </p>
          )}
        </>
      )}

      {/* An on-device model is one model: there is nothing to choose. */}
      {!onDevice && (
        <div className="space-y-1" data-ai-brain-dump-model>
          <label className={`block text-xs ${textSecondary}`}>{t('settings.aiBrainDumpModel')}</label>
          <select
            data-ai-brain-dump-model-select
            value={typing ? '__other__' : (ownModel || '__same__')}
            onChange={(e) => {
              const v = e.target.value;
              setModel(v === '__same__' ? null : v === '__other__' ? '' : v);
            }}
            className={input}
          >
            {usual && (
              <option value="__same__">
                {own ? t('settings.aiBrainDumpModelDefault', { model: usual }) : t('settings.aiBrainDumpModelSame', { model: usual })}
              </option>
            )}
            {listed.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            <option value="__other__">{t('settings.aiModelOther', { defaultValue: 'Other (type a model id)' })}</option>
          </select>
          {typing && (
            <input
              type="text"
              data-ai-brain-dump-model-input
              placeholder={t('settings.aiModelPlaceholder', { defaultValue: 'Model name' })}
              value={stored ?? ''}
              onChange={(e) => setModel(e.target.value)}
              className={input}
            />
          )}
          {isLightModel(provider, config.model) && (
            <p className="text-xs text-amber-500" data-ai-brain-dump-light>{t('brainDump.lightModel')}</p>
          )}
        </div>
      )}

      {/* The main Test Connection tests the main provider. A provider of the
          feature's own gets its own, with the feature's key and model. */}
      {own && offered && (
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            data-ai-brain-dump-provider-test
            disabled={test === 'testing' || !ready || !config.model}
            onClick={async () => {
              setTest('testing');
              setTest(await testConnection(config));
            }}
            className="px-2.5 py-1 bg-purple-600 text-white rounded-lg hover:bg-purple-700 flex items-center gap-1.5 text-xs disabled:opacity-50"
          >
            {test === 'testing' ? <Loader size={12} className="animate-spin" /> : <Wifi size={12} />}
            {test === 'testing' ? t('settings.aiTesting') : t('settings.aiTestConnection')}
          </button>
          {test && test !== 'testing' && (
            test.success
              ? <span className="text-xs text-green-500" data-ai-brain-dump-provider-test-ok>{t('settings.aiConnected')}{test.detail ? ` · ${test.detail}` : ''}</span>
              : <span className="text-xs text-red-500 break-words" data-ai-brain-dump-provider-test-error>{test.message}</span>
          )}
        </div>
      )}
    </div>
  );
}

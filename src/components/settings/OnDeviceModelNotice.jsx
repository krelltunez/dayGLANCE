// Settings → AI Features: what an on-device provider is, and why it cannot
// run when it cannot. Such a provider has no key, address or model to choose,
// so this takes their place: under the main provider, and under Brain Dump's
// own (BrainDumpProviderSettings.jsx).
//
// Gemini Nano's model is a download the user starts: the button is here, with
// its progress.
import React from 'react';
import { Download, Loader } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { APPLE_PROVIDER } from '../../appleIntelligence.js';
import { NANO_PROVIDER, startNanoDownload } from '../../geminiNano.js';
import useAppleIntelligenceStatus from '../../hooks/useAppleIntelligenceStatus.js';
import useGeminiNanoStatus from '../../hooks/useGeminiNanoStatus.js';

// Why Apple Intelligence cannot be called on this device, as a locale key
// (src/appleIntelligence.js lists the states). Null while it can.
export function appleStatusKey(state) {
  if (state === 'available') return null;
  if (state === 'notEnabled') return 'settings.aiAppleNotEnabled';
  if (state === 'modelNotReady') return 'settings.aiAppleNotReady';
  return 'settings.aiAppleUnavailable';
}

/** How far a download is, in whole percent, or null while the size is not known. */
export function downloadPercent(download) {
  const done = Number(download?.done);
  const total = Number(download?.total);
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.floor((done / total) * 100)));
}

function AppleNotice({ textSecondary }) {
  const { t } = useTranslation();
  const { state } = useAppleIntelligenceStatus();
  const problem = appleStatusKey(state);
  return (
    <div data-ai-apple-info className="space-y-1">
      <p className={`text-xs ${textSecondary}`}>{t('settings.aiAppleInfo')}</p>
      {problem && <p className="text-xs text-amber-500" data-ai-apple-problem={state}>{t(problem)}</p>}
    </div>
  );
}

function NanoNotice({ textSecondary }) {
  const { t } = useTranslation();
  const nano = useGeminiNanoStatus();
  const percent = downloadPercent(nano.download);
  return (
    <div data-ai-nano-info={nano.state} className="space-y-1">
      <p className={`text-xs ${textSecondary}`}>{t('settings.aiNanoInfo')}</p>
      {nano.state === 'downloadable' && (
        <>
          <p className="text-xs text-amber-500" data-ai-nano-downloadable>{t('settings.aiNanoDownloadable')}</p>
          <button
            type="button"
            data-ai-nano-download
            onClick={() => { startNanoDownload(); }}
            className="px-2.5 py-1 bg-purple-600 text-white rounded-lg hover:bg-purple-700 flex items-center gap-1.5 text-xs"
          >
            <Download size={12} />
            {t('settings.aiNanoDownload')}
          </button>
        </>
      )}
      {nano.state === 'downloading' && (
        <p className={`text-xs ${textSecondary} flex items-center gap-1.5`} data-ai-nano-downloading>
          <Loader size={12} className="animate-spin" />
          {percent === null ? t('settings.aiNanoDownloading') : t('settings.aiNanoDownloadingPercent', { percent })}
        </p>
      )}
      {/* The library's own word goes with it, so a report can say which. */}
      {nano.state !== 'available' && nano.state !== 'downloadable' && nano.state !== 'downloading' && nano.state !== 'unknown' && (
        <p className="text-xs text-amber-500" data-ai-nano-problem={nano.reason || nano.state}>
          {t('settings.aiNanoUnavailable')}{nano.reason ? ` (${nano.reason})` : ''}
        </p>
      )}
      {nano.downloadError && nano.state !== 'downloading' && (
        <p className="text-xs text-red-500 break-words" data-ai-nano-download-error>{nano.downloadError}</p>
      )}
    </div>
  );
}

export default function OnDeviceModelNotice({ provider, textSecondary }) {
  if (provider === APPLE_PROVIDER) return <AppleNotice textSecondary={textSecondary} />;
  if (provider === NANO_PROVIDER) return <NanoNotice textSecondary={textSecondary} />;
  return null;
}

import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, MicOff, X, Loader, RotateCcw } from 'lucide-react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { stripWikilinks } from '../utils/taskUtils.js';
import { voiceUsesAI } from '../utils/voiceAI.js';
import { voiceEditApplies } from '../utils/voiceSeriesEdits.js';
import { voiceSeriesEditText } from '../utils/voiceSeriesEditLabels.js';

export default function TrayVoice({ darkMode, onClose, autoStart = false }) {
  const { t, i18n } = useTranslation();
  const { textPrimary, textSecondary, borderClass, cardBg } = useDayPlannerCtx();
  const {
    aiConfig,
    voiceIsRecording, voiceIsTranscribing, voiceIsParsing,
    voiceTranscript, setVoiceTranscript,
    voiceParsedTasks, setVoiceParsedTasks,
    voiceParsedEdits,
    voiceParseError,
    voiceManualMode, setVoiceManualMode,
    voiceStartRecording, voiceStopRecording,
    voiceParseWithAI, voiceApplyAllChanges,
    voiceHasTranscription,
  } = useFeaturesCtx();

  useEffect(() => {
    if (autoStart && voiceHasTranscription && !voiceIsRecording) voiceStartRecording();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const hasParsed = voiceParsedTasks !== null && (voiceParsedTasks?.length > 0 || voiceParsedEdits?.length > 0);
  const isProcessing = voiceIsTranscribing || voiceIsParsing;
  // Parsing never needs AI (deterministic parser otherwise); the tray used to
  // hide the Parse button entirely without a provider — it never got #1268's
  // un-gating. Text present is the whole condition, as in the main modal.
  const canParse = !!voiceTranscript?.trim();
  const usesAI = voiceUsesAI(aiConfig);
  // An edit that matched nothing, or that the review flags (utils/voiceSeriesEdits.js), is not applied.
  const changeCount = (voiceParsedTasks?.length ?? 0) + (voiceParsedEdits || []).filter(voiceEditApplies).length;
  const actionLabels = {
    move: t('voice.actions.move'),
    changeDuration: t('voice.actions.duration'),
    rename: t('voice.actions.rename'),
    delete: t('voice.actions.delete'),
    complete: t('voice.actions.complete'),
    uncomplete: t('voice.actions.uncomplete'),
    changePriority: t('voice.actions.priority'),
    addTag: t('voice.actions.addTag'),
    removeTag: t('voice.actions.removeTag'),
    changeRepeat: t('voice.actions.repeat'),
  };

  const handleApply = () => {
    voiceApplyAllChanges();
    onClose();
  };

  const handleBack = () => {
    setVoiceParsedTasks(null);
  };

  // ── Preview phase ────────────────────────────────────────────────────────
  if (hasParsed) {
    return (
      <div className="flex-1 flex flex-col overflow-hidden px-3 pb-3">
        <div className={`flex items-center justify-between py-2.5 border-b ${borderClass} mb-3`}>
          <span className={`text-sm font-semibold ${textPrimary}`}>
            {changeCount === 1
              ? t('voice.changeToApply', { count: changeCount, defaultValue: '{{count}} change to apply' })
              : t('voice.changesToApply', { count: changeCount, defaultValue: '{{count}} changes to apply' })}
          </span>
          <button onClick={onClose} className={`${textSecondary} hover:opacity-70`} aria-label={t('common.close')}><X size={15} /></button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5 mb-3">
          {(voiceParsedTasks || []).map((task, i) => (
            <div key={i} className={`${cardBg} rounded-lg px-3 py-2`}>
              <div className={`text-sm font-medium ${textPrimary} truncate`}>{stripWikilinks(task.title)}</div>
              {(task.date || task.startTime) && (
                <div className={`text-xs ${textSecondary} mt-0.5`}>
                  {task.date && <span>{task.date}</span>}
                  {task.startTime && <span> {t('voice.at')} {task.startTime}</span>}
                </div>
              )}
            </div>
          ))}
          {(voiceParsedEdits || []).map((edit, i) => {
            const series = edit.source === 'series' ? voiceSeriesEditText(edit, t, i18n.language) : null;
            return (
              <div key={`edit-${i}`} className={`${cardBg} rounded-lg px-3 py-2`}>
                <div className={`text-xs font-medium text-blue-400 mb-0.5 uppercase tracking-wide`}>{actionLabels[edit.action] ?? edit.action}</div>
                <div className={`text-sm ${textPrimary} truncate`}>{stripWikilinks(edit.resolvedTask?.title ?? edit.taskMatch ?? '')}</div>
                {series && (
                  <div className={`text-xs ${textSecondary} mt-0.5`}>
                    {[series.scopeLabel, series.dateLabel, series.repeatLabel].filter(Boolean).join(' · ')}
                  </div>
                )}
                {series?.reason && <div className="text-xs text-amber-500 mt-0.5">{series.reason}</div>}
              </div>
            );
          })}
        </div>

        <div className="flex gap-2 flex-shrink-0">
          <button
            onClick={handleBack}
            className={`flex-1 py-2 rounded-lg text-sm font-medium transition-opacity hover:opacity-70 ${
              darkMode ? 'bg-white/10 text-gray-300' : 'bg-black/5 text-stone-600'
            }`}
          >
            {t('common.back')}
          </button>
          <button
            onClick={handleApply}
            disabled={changeCount === 0}
            className="flex-1 py-2 rounded-lg text-sm font-semibold bg-blue-500 text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {t('voice.applyAll', { count: changeCount })}
          </button>
        </div>
      </div>
    );
  }

  // ── Input phase ──────────────────────────────────────────────────────────
  return (
    <div className="flex-1 flex flex-col overflow-hidden px-3 pb-3">
      <div className={`flex items-center justify-between py-2.5 border-b ${borderClass} mb-3`}>
        <span className={`text-sm font-semibold ${textPrimary}`}>{t('voice.title')}</span>
        <button onClick={onClose} className={`${textSecondary} hover:opacity-70`} aria-label={t('common.close')}><X size={15} /></button>
      </div>

      {/* Mic button */}
      {voiceHasTranscription && !voiceManualMode && (
        <div className="flex justify-center mb-3">
          <button
            onClick={voiceIsRecording ? voiceStopRecording : voiceStartRecording}
            disabled={isProcessing}
            className={`w-16 h-16 rounded-full flex items-center justify-center transition-all ${
              voiceIsRecording
                ? 'bg-red-500 animate-pulse shadow-lg shadow-red-500/40'
                : isProcessing
                  ? darkMode ? 'bg-white/10 text-gray-500' : 'bg-black/5 text-stone-400'
                  : 'bg-blue-500 hover:bg-blue-600 shadow-lg shadow-blue-500/30'
            }`}
          >
            {isProcessing
              ? <Loader size={22} className="text-white animate-spin" />
              : voiceIsRecording
                ? <MicOff size={22} className="text-white" />
                : <Mic size={22} className="text-white" />
            }
          </button>
          {!voiceIsRecording && !isProcessing && (
            <button
              onClick={() => setVoiceManualMode(true)}
              className={`ml-3 self-center text-xs ${textSecondary} hover:opacity-70 underline underline-offset-2`}
            >
              {t('voice.typeInstead')}
            </button>
          )}
        </div>
      )}

      {/* Status */}
      {(voiceIsRecording || isProcessing) && (
        <p className={`text-xs text-center ${textSecondary} mb-2`}>
          {voiceIsRecording
            ? t('voice.trayRecording', { defaultValue: 'Recording… tap to stop' })
            : voiceIsTranscribing
              ? t('voice.transcribing')
              : t('voice.parsing')}
        </p>
      )}

      {/* Transcript / manual textarea */}
      {!isProcessing && (
        <textarea
          className={`flex-1 text-sm px-3 py-2 rounded-lg outline-none resize-none ${
            darkMode ? 'bg-white/10 text-white placeholder-gray-500' : 'bg-black/5 text-stone-900 placeholder-stone-400'
          }`}
          placeholder={t('voice.placeholder')}
          value={voiceTranscript || ''}
          onChange={e => setVoiceTranscript(e.target.value)}
          rows={4}
        />
      )}

      {/* Error. voiceMicError is a status flag ('error' | null), not a message —
          the text to show always lives in voiceParseError. */}
      {voiceParseError && (
        <p className="text-xs text-red-400 mt-1">{voiceParseError}</p>
      )}

      {/* Parse / reset */}
      {!isProcessing && !voiceIsRecording && canParse && (
        <button
          onClick={voiceParseWithAI}
          className="mt-3 flex-shrink-0 py-2 rounded-lg text-sm font-semibold bg-blue-500 text-white transition-opacity hover:opacity-90"
        >
          {usesAI ? t('voice.parseWithAI') : t('voice.parse')}
        </button>
      )}

      {voiceManualMode && voiceHasTranscription && (
        <button
          onClick={() => { setVoiceManualMode(false); setVoiceTranscript(''); }}
          className={`mt-2 flex-shrink-0 flex items-center justify-center gap-1 text-xs ${textSecondary} hover:opacity-70`}
        >
          <RotateCcw size={12} /> {t('voice.useVoiceInstead')}
        </button>
      )}
    </div>
  );
}

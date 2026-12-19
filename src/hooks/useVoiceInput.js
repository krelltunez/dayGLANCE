import { useEffect, useCallback } from 'react';
import i18n from 'i18next';
import { aiTranscribe, aiJSON } from '../ai.js';
import { voiceParseSystemPrompt, voiceParseUserPrompt } from '../ai-prompts.js';
import {
  nativeStartRecording, nativeStopRecording, triggerHaptic,
  nativeSupportsSpeech, nativeStartSpeech, nativeStopSpeech, nativeCancelSpeech,
} from '../native.js';
import { dateToString, completionTimestamp, stripWikilinks, extractTags } from '../utils/taskUtils.js';
import { notBucketed } from '../utils/bucketList.js';
import { parseTranscriptTasks } from '../utils/voiceQuickAdd.js';
import { normalizeVoiceParseResult, withVoiceRecurrence, withRepeatFromWords } from '../utils/voiceParseResult.js';
import { voiceUsesAI, voiceTranscribesWithAI } from '../utils/voiceAI.js';
import { speechRecognitionLocale } from '../utils/localeFormatting.js';
import { readDefaultTaskDuration } from '../utils/defaultTaskDuration.js';
import { reopenTask } from '../utils/referentialIntegrity.js';
import { recordDeletedTaskTombstone } from '../utils/deletedTaskTombstones.js';
import {
  voiceSeriesContextLines, matchSeries, editNamesSeries, planVoiceSeriesEdit, runVoiceSeriesEdit,
} from '../utils/voiceSeriesEdits.js';

/**
 * Voice input pipeline — extracted from App.jsx (see "App.jsx — Ongoing
 * Decomposition" in CLAUDE.md), logic moved verbatim.
 *
 * Owns the record → transcribe → AI-parse → apply flow: the modal
 * open/close reset effect, MediaRecorder + native-Android recording,
 * the auto-start-on-shortcut effect, AI parsing of the transcript into
 * new tasks and edit commands, applying all changes (task creation and
 * the edit-command switch), and the voice-modal keyboard shortcuts.
 *
 * Voice state and refs stay owned by useVoiceAI and are passed in. The
 * voice*Ref indirections (voiceAllTagsRef/voiceBuildTaskContextRef/
 * voiceResolveTaskMatchRef) are kept: voiceStopRecording parses inline
 * and reads them at call time.
 */
export default function useVoiceInput({
  aiConfig, allTags, colors,
  tasks, setTasks,
  unscheduledTasks, setUnscheduledTasks,
  recurringTasks = [], setRecurringTasks,
  projects = null,
  isVisibleForUser,
  pushUndo, moveToRecycleBin,
  showVoiceInput, setShowVoiceInput,
  voiceCanRecord,
  voiceTranscript, setVoiceTranscript,
  voiceIsRecording, setVoiceIsRecording,
  voiceIsTranscribing, setVoiceIsTranscribing,
  voiceParsedTasks, setVoiceParsedTasks,
  voiceParsedEdits, setVoiceParsedEdits,
  setVoiceIsParsing, setVoiceParseError,
  voiceEditingParsed, setVoiceEditingParsed,
  voiceManualMode, setVoiceManualMode,
  setVoiceMicError,
  voiceRecorderRef, voiceAudioChunksRef, voiceAutoStartRef,
  voiceAllTagsRef, voiceBuildTaskContextRef, voiceResolveTaskMatchRef,
}) {
  // Always-fresh tag list for the inline parse in voiceStopRecording.
  voiceAllTagsRef.current = allTags;

  // ── Capability matrix ──────────────────────────────────────────────────────
  // Transcription (speech → text), in priority order:
  //   1. AI transcription (Whisper/Gemini)     — needs a configured provider
  //   2. Native on-device STT (Android/iOS)    — free, no AI required
  //   3. Web Speech API (browser/PWA)          — free, no AI required
  //   4. Typing fallback                        — always available
  // Parsing (text → tasks): AI when configured, else the deterministic
  // quickAddParser (parseTranscriptTasks) — voice no longer requires AI.
  // Both honour the "Voice task input" toggle under Settings › AI: off means
  // non-AI voice (platform speech + deterministic parse), never no voice.
  const canWhisper = voiceTranscribesWithAI(aiConfig);
  const canAIParse = voiceUsesAI(aiConfig);
  // Web Speech (browser/PWA tier). The interface existing does not mean it
  // works: it streams audio to the browser vendor's cloud service, and where
  // that is unreachable the failure only arrives later as a 'network' error.
  // On the desktop app it is never reached — native on-device speech (the
  // Electron helper, see src/native.js) takes priority in voiceStartRecording.
  const webSpeechAvailable = typeof window !== 'undefined' &&
    !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  // ── Shared parse: transcript → parsed tasks/edits ──────────────────────────
  // AI parse when available (multi-task + edit commands), deterministic
  // quickAddParser otherwise — and as the fallback when the AI call fails.
  const parseTranscriptNow = useCallback(async (text) => {
    const trimmed = (text || '').trim();
    if (!trimmed) return;
    if (!canAIParse) {
      setVoiceParsedTasks(parseTranscriptTasks(trimmed));
      setVoiceParsedEdits([]);
      return;
    }
    setVoiceIsParsing(true);
    try {
      const context = {
        todayDate: dateToString(new Date()),
        existingTags: voiceAllTagsRef.current,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        existingTasks: voiceBuildTaskContextRef.current(),
      };
      const result = await aiJSON(voiceParseSystemPrompt(context), voiceParseUserPrompt(trimmed), aiConfig);
      const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
      // A response of unexpected shape throws here and lands in the catch
      // below — deterministic parse plus a visible notice — instead of being
      // read as "nothing to do" (see voiceParseResult.js for the report).
      const { newTasks, edits } = normalizeVoiceParseResult(result);
      // A repeat rule is kept only as the engine can read it (voiceParseResult.js).
      // A repeat the model left out is read from the words (withRepeatFromWords).
      const checked = newTasks.map(t => withVoiceRecurrence({ ...t, title: cap(t.title) }, { todayStr: context.todayDate }));
      setVoiceParsedTasks(withRepeatFromWords(checked, parseTranscriptTasks(trimmed), { todayStr: context.todayDate }));
      // An edit to a repeating series comes back planned (which day, how far,
      // what cannot be done: utils/voiceSeriesEdits.js).
      setVoiceParsedEdits(edits.map(edit => {
        const match = voiceResolveTaskMatchRef.current(edit.taskMatch, edit);
        if (match?.series) return match.series;
        return { ...edit, resolvedTask: match?.task || null, source: match?.source || null };
      }));
    } catch (parseErr) {
      // AI parse failed — fall back to the deterministic parser instead of a
      // bare title-only task. A shape failure gets a message a person can act
      // on rather than the internal description.
      setVoiceParseError(parseErr?.code === 'VOICE_PARSE_SHAPE'
        ? i18n.t('voice.aiUnexpectedShape', { defaultValue: "The AI replied in a format the app couldn't read." })
        : parseErr.message);
      setVoiceParsedTasks(parseTranscriptTasks(trimmed));
      setVoiceParsedEdits([]);
    }
    setVoiceIsParsing(false);
    // Omitted names are stable setters and *Ref values; keyed on the AI config.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiConfig, canAIParse]);

  // Voice input — reset state when modal opens, cleanup on close
  useEffect(() => {
    if (showVoiceInput) {
      setVoiceIsRecording(false);
      setVoiceIsTranscribing(false);
      setVoiceTranscript('');
      setVoiceParsedTasks(null);
      setVoiceParsedEdits(null);
      setVoiceIsParsing(false);
      setVoiceParseError('');
      setVoiceEditingParsed(null);
      setVoiceManualMode(false);
      setVoiceMicError(null);
    } else {
      // Cleanup recording/recognition on modal close
      const ref = voiceRecorderRef.current;
      if (ref) {
        if (ref.speech) {
          try { ref.speech.abort(); } catch { /* already stopped */ }
        } else if (ref.nativeSpeech) {
          nativeCancelSpeech();
        } else if (ref.recorder) {
          if (ref.recorder.state !== 'inactive') ref.recorder.stop();
          ref.stream.getTracks().forEach(t => t.stop());
        }
        voiceRecorderRef.current = null;
      }
      voiceAudioChunksRef.current = [];
    }
    // Keyed on showVoiceInput (open/close). The omitted names are all stable
    // state setters and *Ref values used to reset the recorder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showVoiceInput]);

  const voiceStartRecording = useCallback(async () => {
    setVoiceMicError(null);
    setVoiceParseError('');
    setVoiceTranscript('');
    setVoiceParsedTasks(null);
    setVoiceParsedEdits(null);

    // No AI transcription configured → platform speech recognition. The final
    // transcript is parsed by parseTranscriptNow (AI if a non-transcribing
    // provider is configured, deterministic otherwise).
    if (!canWhisper) {
      // Native on-device STT (Android SpeechRecognizer / iOS SFSpeechRecognizer)
      if (nativeSupportsSpeech()) {
        const result = nativeStartSpeech();
        if (result === 'ok') {
          voiceRecorderRef.current = { nativeSpeech: true };
          setVoiceIsRecording(true);
        } else {
          setVoiceParseError(i18n.t('voice.speechRecognitionError', {
            error: result?.error ?? i18n.t('voice.unknownError', { defaultValue: 'unknown' }),
            defaultValue: 'Speech recognition error: {{error}}',
          }));
          setVoiceMicError('error');
        }
        return;
      }
      // Web Speech API (browser / PWA)
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SR) {
        const recognition = new SR();
        recognition.lang = speechRecognitionLocale();
        recognition.continuous = true;
        recognition.interimResults = true;
        let finalText = '';
        recognition.onresult = (e) => {
          let interim = '';
          finalText = '';
          for (const res of e.results) {
            if (res.isFinal) finalText += res[0].transcript;
            else interim += res[0].transcript;
          }
          setVoiceTranscript((finalText + interim).trim());
        };
        recognition.onerror = (e) => {
          voiceRecorderRef.current = null;
          setVoiceIsRecording(false);
          if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
            setVoiceParseError(i18n.t('voice.micAccessDenied', {
              defaultValue: 'Microphone access denied. Please allow microphone permissions in your browser settings.',
            }));
            setVoiceMicError('error');
          } else if (e.error === 'network') {
            // The browser streams speech to its vendor's recognition service;
            // 'network' means that service is unreachable (Chromium forks
            // without vendor keys, Edge outside Windows). Drop the user
            // straight into typing with the reason, rather than leaving them
            // facing a microphone that fails the same way on every press.
            setVoiceParseError(i18n.t('voice.speechServiceUnreachable', {
              defaultValue: "This browser couldn't reach its speech recognition service, so voice input isn't available here. Type your tasks below instead, or try a different browser.",
            }));
            setVoiceMicError('error');
            setVoiceManualMode(true);
          } else if (e.error !== 'aborted' && e.error !== 'no-speech') {
            setVoiceParseError(i18n.t('voice.speechRecognitionError', {
              error: e.error, defaultValue: 'Speech recognition error: {{error}}',
            }));
            setVoiceMicError('error');
          }
        };
        recognition.onend = () => {
          // Fires after stop() or when the engine decides speech ended.
          if (voiceRecorderRef.current?.speech === recognition) {
            voiceRecorderRef.current = null;
            setVoiceIsRecording(false);
            const text = finalText.trim();
            setVoiceTranscript(text);
            if (text) parseTranscriptNow(text);
          }
        };
        try {
          recognition.start();
          voiceRecorderRef.current = { speech: recognition };
          setVoiceIsRecording(true);
        } catch (err) {
          setVoiceParseError(i18n.t('voice.speechRecognitionError', {
            error: err.message, defaultValue: 'Speech recognition error: {{error}}',
          }));
          setVoiceMicError('error');
        }
        return;
      }
      return; // no speech path available — the modal shows typing mode instead
    }

    if (!voiceCanRecord) return;

    // On Android, use the native MediaRecorder bridge instead of WebView getUserMedia,
    // which is unreliable and produces NotReadableError on many devices/WebView versions.
    const nativeResult = nativeStartRecording();
    if (nativeResult !== null) {
      if (nativeResult === 'ok') {
        voiceRecorderRef.current = { native: true };
        setVoiceIsRecording(true);
      } else {
        setVoiceParseError(i18n.t('voice.micError', {
          error: nativeResult.error ?? nativeResult, defaultValue: 'Microphone error: {{error}}',
        }));
        setVoiceMicError('error');
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      voiceAudioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) voiceAudioChunksRef.current.push(e.data);
      };

      voiceRecorderRef.current = { recorder, stream };
      recorder.start();
      setVoiceIsRecording(true);
    } catch (err) {
      console.error('Microphone error:', err);
      const msg = err.name === 'NotAllowedError'
        ? typeof navigator.brave !== 'undefined'
          ? i18n.t('voice.micAccessDeniedBrave', {
            defaultValue: 'Microphone access denied. Brave Shields may be blocking access — try disabling Shields for this site, or allow microphone permissions in your browser settings.',
          })
          : i18n.t('voice.micAccessDenied', {
            defaultValue: 'Microphone access denied. Please allow microphone permissions in your browser settings.',
          })
        : err.name === 'NotFoundError'
        ? i18n.t('voice.micNotFound', { defaultValue: 'No microphone found. Please connect a microphone and try again.' })
        : i18n.t('voice.micError', { error: err.message, defaultValue: 'Microphone error: {{error}}' });
      setVoiceParseError(msg);
      setVoiceMicError('error');
    }
    // Omitted names are all stable state setters and *Ref values. canWhisper
    // MUST be a dependency: it routes between platform speech and the
    // record-then-transcribe path, and a stale closure after toggling AI off
    // mid-session kept recording audio for a transcriber that no longer
    // existed ("Transcription failed: AI is not configured").
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceCanRecord, canWhisper]);

  // Native STT event channel: partial transcripts stream in live, the final
  // transcript triggers the parse, and errors fall back to typing mode.
  useEffect(() => {
    if (!showVoiceInput) return;
    window.__speechEvent = (ev) => {
      const e = typeof ev === 'string' ? JSON.parse(ev) : ev;
      if (e.status === 'partial') {
        setVoiceTranscript(e.text || '');
      } else if (e.status === 'final') {
        voiceRecorderRef.current = null;
        setVoiceIsRecording(false);
        setVoiceIsTranscribing(false);
        const text = (e.text || '').trim();
        setVoiceTranscript(text);
        if (text) parseTranscriptNow(text);
      } else if (e.status === 'error') {
        voiceRecorderRef.current = null;
        setVoiceIsRecording(false);
        setVoiceIsTranscribing(false);
        setVoiceParseError(i18n.t('voice.speechRecognitionError', {
          error: e.message || i18n.t('voice.unknownError', { defaultValue: 'unknown' }),
          defaultValue: 'Speech recognition error: {{error}}',
        }));
        setVoiceMicError('error');
      }
    };
    return () => { delete window.__speechEvent; };
    // Omitted names are stable state setters / refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showVoiceInput, parseTranscriptNow]);

  // When the voice modal is opened via the Android launcher shortcut, auto-start recording.
  useEffect(() => {
    if (showVoiceInput && voiceAutoStartRef.current) {
      voiceAutoStartRef.current = false;
      voiceStartRecording();
    }
  }, [showVoiceInput, voiceStartRecording, voiceAutoStartRef]);

  const voiceStopRecording = useCallback(async () => {
    const ref = voiceRecorderRef.current;
    if (!ref) return;

    // Platform speech-recognition paths — no audio blob involved.
    if (ref.speech) {
      // Web Speech: onend clears state, sets the final transcript, and parses.
      try { ref.speech.stop(); } catch { /* already stopped */ }
      return;
    }
    if (ref.nativeSpeech) {
      // Native STT: the final transcript arrives via window.__speechEvent.
      voiceRecorderRef.current = null;
      setVoiceIsRecording(false);
      setVoiceIsTranscribing(true);
      nativeStopSpeech();
      return;
    }

    let blob;

    if (ref.native) {
      // Native Android recording path
      voiceRecorderRef.current = null;
      setVoiceIsRecording(false);
      const result = nativeStopRecording();
      if (!result || result.error) {
        setVoiceParseError(i18n.t('voice.micError', {
          error: result?.error ?? i18n.t('voice.unknownError', { defaultValue: 'unknown' }),
          defaultValue: 'Microphone error: {{error}}',
        }));
        setVoiceMicError('error');
        return;
      }
      blob = result;
    } else {
      const { recorder, stream } = ref;

      // Collect recorded audio
      blob = await new Promise((resolve) => {
        recorder.onstop = () => {
          const audioBlob = new Blob(voiceAudioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          voiceAudioChunksRef.current = [];
          resolve(audioBlob);
        };
        if (recorder.state !== 'inactive') recorder.stop();
        else resolve(new Blob([], { type: 'audio/webm' }));
      });

      stream.getTracks().forEach(t => t.stop());
      voiceRecorderRef.current = null;
      setVoiceIsRecording(false);
    }

    // Transcribe + parse in one shot
    if (blob.size > 0) {
      setVoiceIsTranscribing(true);
      try {
        const text = (await aiTranscribe(blob, aiConfig)).trim();
        setVoiceTranscript(text);
        // Immediately parse into tasks — AI when available, deterministic otherwise.
        if (text) await parseTranscriptNow(text);
      } catch (err) {
        console.error('Transcription error:', err);
        setVoiceParseError(i18n.t('voice.transcriptionFailed', {
          error: err.message, defaultValue: 'Transcription failed: {{error}}',
        }));
        setVoiceManualMode(true); // fall back to text input
      }
      setVoiceIsTranscribing(false);
    }
    // Omitted names are all stable state setters and *Ref values; keyed on aiConfig.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiConfig, parseTranscriptNow]);

  // Voice input — parse and add callbacks (must be after allTags is defined)
  // Build a text summary of existing tasks for AI context
  const buildTaskContextForAI = useCallback(() => {
    const today = new Date();
    const todayStr = dateToString(today);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = dateToString(yesterday);
    const lines = [];
    // Scheduled tasks (yesterday + today + future — user may reschedule past tasks)
    const relevant = tasks.filter(t => !t.imported && !t.isExample && t.date >= yesterdayStr).slice(0, 40);
    relevant.forEach(t => {
      let d = `"${stripWikilinks(t.title)}" — ${t.date}`;
      if (t.startTime) d += ` at ${t.startTime}`;
      d += `, ${t.duration || 30}min`;
      if (t.completed) d += ' [COMPLETED]';
      lines.push(d);
    });
    // Inbox tasks (uncompleted)
    unscheduledTasks.filter(t => notBucketed(t) && !t.completed && !t.isExample).slice(0, 20).forEach(t => {
      let d = `"${stripWikilinks(t.title)}" — inbox, ${t.duration || 30}min`;
      if (t.priority > 0) d += `, priority: ${['none', 'low', 'medium', 'high'][t.priority]}`;
      if (t.deadline) d += `, deadline: ${t.deadline}`;
      lines.push(d);
    });
    // Repeating series, each once with its pattern and next date.
    lines.push(...voiceSeriesContextLines(recurringTasks, { todayStr, isVisible: isVisibleForUser }));
    return lines.length > 0 ? lines.join('\n') : 'No tasks currently.';
  }, [tasks, unscheduledTasks, recurringTasks, isVisibleForUser]);
  voiceBuildTaskContextRef.current = buildTaskContextForAI;

  // Resolve an AI-provided taskMatch string to an actual task. With the edit
  // passed, a repeating series can match too: first when the edit says it is
  // about one (a scope, a day, a repeat), else after the one-off tasks. A
  // series match carries the planned edit as `series`.
  const resolveTaskMatch = useCallback((taskMatch, edit = null) => {
    const lower = (taskMatch || '').toLowerCase();
    if (!lower) return null;
    const seriesMatch = () => {
      const template = matchSeries(recurringTasks, lower, isVisibleForUser);
      if (!template) return null;
      return {
        task: template, source: 'series',
        series: planVoiceSeriesEdit(edit, template, {
          recurringTasks, projects: projects ?? [], todayStr: dateToString(new Date()), nowIso: new Date().toISOString(),
        }),
      };
    };
    if (edit && editNamesSeries(edit)) {
      const found = seriesMatch();
      if (found) return found;
    }
    // Search scheduled tasks (best match = shortest title containing the match)
    const scheduledMatches = tasks.filter(t => !t.imported && !t.isExample && isVisibleForUser(t) && t.title.toLowerCase().includes(lower));
    if (scheduledMatches.length > 0) {
      const best = scheduledMatches.sort((a, b) => a.title.length - b.title.length)[0];
      return { task: best, source: 'scheduled' };
    }
    // Search inbox tasks
    const inboxMatches = unscheduledTasks.filter(t => !t.isExample && isVisibleForUser(t) && t.title.toLowerCase().includes(lower));
    if (inboxMatches.length > 0) {
      const best = inboxMatches.sort((a, b) => a.title.length - b.title.length)[0];
      return { task: best, source: 'inbox' };
    }
    return edit ? seriesMatch() : null;
  }, [tasks, unscheduledTasks, recurringTasks, projects, isVisibleForUser]);
  voiceResolveTaskMatchRef.current = resolveTaskMatch;

  // Parse the current transcript (typed or transcribed). Despite the legacy
  // name, this uses AI only when a provider is configured — otherwise the
  // deterministic quickAddParser handles it (see parseTranscriptNow).
  const voiceParseWithAI = useCallback(async () => {
    const text = voiceTranscript.trim();
    if (!text) return;
    setVoiceParseError('');
    await parseTranscriptNow(text);
  }, [voiceTranscript, parseTranscriptNow, setVoiceParseError]);

  // Apply all parsed changes (new tasks + edit commands)
  const voiceApplyAllChanges = useCallback(() => {
    const hasNewTasks = voiceParsedTasks && voiceParsedTasks.length > 0;
    const hasEdits = voiceParsedEdits && voiceParsedEdits.length > 0;
    if (!hasNewTasks && !hasEdits) return;
    pushUndo({ key: 'voiceApplied' });

    // Add new tasks
    if (hasNewTasks) {
      for (const parsed of voiceParsedTasks) {
        const taskId = crypto.randomUUID();
        const tagStr = (parsed.tags || []).map(t => ` #${t}`).join('');
        const rawTitle = parsed.title + tagStr;
        const title = rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1);
        if (parsed.recurrence && parsed.date && setRecurringTasks) {
          // Deterministic parse can carry a recurrence ("every 2 weeks") —
          // create a recurring template, mirroring addTask's template shape.
          setRecurringTasks(prev => [...prev, {
            id: taskId,
            title,
            startTime: parsed.time || '00:00',
            duration: parsed.duration || readDefaultTaskDuration(),
            color: colors[0].class,
            isAllDay: !parsed.time,
            notes: parsed.notes || '',
            subtasks: [],
            recurrence: { ...parsed.recurrence, startDate: parsed.date },
            completedDates: [],
            exceptions: {},
            lastModified: new Date().toISOString(),
          }]);
        } else if (parsed.date && parsed.time) {
          setTasks(prev => [...prev, { id: taskId, title, startTime: parsed.time, duration: parsed.duration || readDefaultTaskDuration(), date: parsed.date, color: colors[0].class, completed: false, isAllDay: false, notes: parsed.notes || '', subtasks: [] }]);
        } else {
          const inboxTask = { id: taskId, title, duration: parsed.duration || readDefaultTaskDuration(), color: colors[0].class, completed: false, isAllDay: false, notes: parsed.notes || '', subtasks: [], priority: parsed.priority || 0 };
          if (parsed.deadline) inboxTask.deadline = parsed.deadline;
          if (parsed.date && !parsed.time) {
            setTasks(prev => [...prev, { ...inboxTask, startTime: '09:00', date: parsed.date }]);
          } else {
            setUnscheduledTasks(prev => [...prev, inboxTask]);
          }
        }
      }
    }

    // Apply edit commands
    if (hasEdits) {
      for (const edit of voiceParsedEdits) {
        if (!edit.resolvedTask) continue; // skip unresolved
        if (edit.source === 'series') {
          // Flagged on the card (a priority, another day, a repeat the
          // engine cannot follow): shown, never applied.
          if (edit.unsupported) continue;
          // A deleted series' tombstone is a storage write: recorded here,
          // outside the updater, as the delete dialog does.
          if (edit.action === 'delete' && edit.scope === 'series') recordDeletedTaskTombstone(edit.resolvedTask.id);
          const nowIso = new Date().toISOString();
          setRecurringTasks(prev => {
            const run = runVoiceSeriesEdit(prev, edit, { projects: projects ?? [], nowIso });
            return run.ok ? run.recurringTasks : prev;
          });
          if (edit.action === 'complete') triggerHaptic('success');
          continue;
        }
        const id = edit.resolvedTask.id;
        const isInbox = edit.source === 'inbox';

        switch (edit.action) {
          case 'move': {
            if (isInbox && edit.date) {
              // Move from inbox to scheduled
              setUnscheduledTasks(prev => prev.filter(t => t.id !== id));
              const movedTask = { ...edit.resolvedTask, date: edit.date, startTime: edit.time || '09:00' };
              // Priority is inbox-only; the deadline stays, hidden while the
              // task is scheduled (#2553).
              delete movedTask.priority;
              setTasks(prev => [...prev, movedTask]);
            } else if (!isInbox) {
              setTasks(prev => prev.map(t => t.id === id ? {
                ...t,
                ...(edit.date != null ? { date: edit.date } : {}),
                ...(edit.time != null ? { startTime: edit.time } : {}),
              } : t));
            }
            break;
          }
          case 'changeDuration': {
            const setter = isInbox ? setUnscheduledTasks : setTasks;
            setter(prev => prev.map(t => t.id === id ? { ...t, duration: edit.duration } : t));
            break;
          }
          case 'rename': {
            const setter = isInbox ? setUnscheduledTasks : setTasks;
            setter(prev => prev.map(t => t.id === id ? { ...t, title: edit.newTitle, transitionId: crypto.randomUUID() } : t));
            break;
          }
          case 'delete': {
            moveToRecycleBin(id, isInbox);
            break;
          }
          case 'complete': {
            const setter = isInbox ? setUnscheduledTasks : setTasks;
            // completedAt matches toggleComplete's stamp: local-offset ISO,
            // so the completion log gets a wall-clock time and the Obsidian
            // completion marker gets its date.
            setter(prev => prev.map(t => t.id === id ? { ...t, completed: true, completedAt: completionTimestamp(), lastModified: new Date().toISOString(), transitionId: crypto.randomUUID() } : t));
            triggerHaptic('success');
            break;
          }
          case 'uncomplete': {
            const setter = isInbox ? setUnscheduledTasks : setTasks;
            setter(prev => prev.map(t => t.id === id ? reopenTask(t, { ...t, completed: false, completedAt: null, lastModified: new Date().toISOString(), transitionId: crypto.randomUUID() }, projects) : t));
            break;
          }
          case 'changePriority': {
            if (isInbox) {
              setUnscheduledTasks(prev => prev.map(t => t.id === id ? { ...t, priority: edit.priority, transitionId: crypto.randomUUID() } : t));
            }
            break;
          }
          case 'addTag': {
            const setter = isInbox ? setUnscheduledTasks : setTasks;
            setter(prev => prev.map(t => {
              if (t.id !== id) return t;
              const existing = extractTags(t.title);
              if (existing.includes(edit.tag.toLowerCase())) return t;
              return { ...t, title: t.title + ` #${edit.tag}`, transitionId: crypto.randomUUID() };
            }));
            break;
          }
          case 'removeTag': {
            const setter = isInbox ? setUnscheduledTasks : setTasks;
            setter(prev => prev.map(t => {
              if (t.id !== id) return t;
              return { ...t, title: t.title.replace(new RegExp(`\\s*#${edit.tag}\\b`, 'gi'), ''), transitionId: crypto.randomUUID() };
            }));
            break;
          }
        }
      }
    }

    setShowVoiceInput(false);
    // Keyed on the parsed voice results; colors and the moveToRecycleBin/pushUndo
    // helpers + setShowVoiceInput are read when changes are applied.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceParsedTasks, voiceParsedEdits, projects]);

  // Voice input keyboard shortcuts (SPACE to hold-record, T for typing, ENTER to parse/accept)
  // "Can we turn speech into text at all?" — any of: AI transcription (needs
  // the MediaRecorder pipeline), native on-device STT, or the Web Speech API.
  const voiceHasTranscription = (canWhisper && voiceCanRecord) || nativeSupportsSpeech() || webSpeechAvailable;
  useEffect(() => {
    if (!showVoiceInput) return;

    const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;

    const handleKeyDown = (e) => {
      const tag = e.target.tagName;
      const isTextInput = tag === 'TEXTAREA' || tag === 'INPUT' || e.target.isContentEditable;

      // ENTER in textarea → parse with AI
      if (e.key === 'Enter' && tag === 'TEXTAREA' && !e.isComposing) {
        e.preventDefault();
        voiceParseWithAI();
        return;
      }

      if (isTextInput) return;

      // SPACE hold-to-record (desktop only, not on parsed/transcribing screen)
      if (e.key === ' ' && !isTouchDevice && !voiceParsedTasks && !voiceManualMode && !voiceIsTranscribing && voiceHasTranscription) {
        e.preventDefault();
        if (!voiceIsRecording && !e.repeat) {
          voiceStartRecording();
        }
        return;
      }

      // T to switch to typing mode (only on voice recording screen)
      if ((e.key === 't' || e.key === 'T') && !voiceParsedTasks && !voiceManualMode && !voiceIsRecording && !voiceIsTranscribing) {
        e.preventDefault();
        setVoiceManualMode(true);
        return;
      }

      // ENTER to accept parsed tasks/edits
      if (e.key === 'Enter' && (voiceParsedTasks || voiceParsedEdits) && voiceEditingParsed === null) {
        e.preventDefault();
        voiceApplyAllChanges();
        return;
      }
    };

    const handleKeyUp = (e) => {
      if (e.key === ' ' && !isTouchDevice && voiceIsRecording) {
        e.preventDefault();
        voiceStopRecording();
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [showVoiceInput, voiceIsRecording, voiceIsTranscribing, voiceParsedTasks, voiceParsedEdits, voiceManualMode, voiceCanRecord, voiceHasTranscription, voiceEditingParsed, voiceStartRecording, voiceStopRecording, voiceParseWithAI, voiceApplyAllChanges, setVoiceManualMode]);

  return {
    voiceStartRecording, voiceStopRecording,
    voiceParseWithAI, voiceApplyAllChanges,
    voiceHasTranscription,
    buildTaskContextForAI, resolveTaskMatch,
  };
}

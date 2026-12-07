// Brain dump (docs/brain-dump-spec.md): paste text, review an AI-built
// proposal of tasks, projects and goals, create it in one step that one Undo
// reverses.
//
// This hook is the feature's only door into the app's data. It builds the
// prompt's context from live state, makes the calls, and on Create applies
// the commit planner's records through the app's own setters. Everything the
// user is looking at meanwhile (the pasted text, the proposal, their edits)
// is the dialog's own component state and never comes here: nothing of it is
// stored, logged, backed up or synced (D1).
//
// The pure parts are in src/brainDump/: limits, context, proposal (the
// validation), reviewModel (the review's rules) and commit (the planner).

import { useCallback, useMemo, useRef, useState } from 'react';
import { aiConfigForFeature, aiFeatureOn, aiJSON, featureModel, isLightModel, PROVIDER_LABELS, PROVIDER_MODELS } from '../ai.js';
import { isOnDeviceProvider } from '../onDeviceAi.js';
import {
  brainDumpSystemPrompt, brainDumpUserPrompt,
  brainDumpTranslateSystemPrompt, brainDumpTranslateUserPrompt,
} from '../ai-prompts.js';
import { limitsFor } from '../brainDump/limits.js';
import { buildBrainDumpContext } from '../brainDump/context.js';
import { BRAIN_DUMP_TRANSLATE_SCHEMA, brainDumpSchema } from '../brainDump/schema.js';
import { normalizeBrainDumpReply } from '../brainDump/proposal.js';
import { isContentFailure, mergeBrainDumpReplies, splitBrainDumpText, unreadNotice } from '../brainDump/parts.js';
import { createReview, readTranslationReply, selectForCommit } from '../brainDump/reviewModel.js';
import { planBrainDumpCommit } from '../brainDump/commit.js';
import { applyUndoOps } from '../utils/taskMutations.js';
import { applyGoalProjectUndoOps } from '../utils/goalProjectMutations.js';
import { isActiveProject } from '../utils/inboxProjectGroups.js';
import { readDefaultTaskDuration } from '../utils/defaultTaskDuration.js';

export const BRAIN_DUMP_FEATURE = 'brainDump';

/**
 * What went wrong with a call, as the dialog words it: 'aborted' (the user
 * cancelled: say nothing), 'truncated' and 'shape' (the model's doing: name
 * the model and point at its setting), 'provider' (the provider's or the
 * network's own message).
 */
export function classifyBrainDumpError(err) {
  if (err?.code === 'AI_ABORTED' || err?.name === 'AbortError') return { kind: 'aborted' };
  if (err?.code === 'AI_TRUNCATED') return { kind: 'truncated' };
  if (err?.code === 'AI_JSON' || err?.code === 'BRAIN_DUMP_SHAPE') return { kind: 'shape' };
  return { kind: 'provider', message: err?.message || String(err) };
}

/**
 * The open tasks a proposed title is compared with: `{ title, projectId,
 * scheduled }`. Device-calendar and feed events are not the user's tasks.
 */
export function openTasksOf({ tasks = [], unscheduledTasks = [], isVisible = () => true }) {
  const open = (t) => t && !t.completed && !t.archived && !t._native && !t.imported && isVisible(t);
  return [
    ...tasks.filter(open).map((t) => ({ title: t.title, projectId: t.projectId, scheduled: true })),
    ...unscheduledTasks.filter(open).map((t) => ({ title: t.title, projectId: t.projectId, scheduled: false })),
  ];
}

/**
 * Reverse a brain dump's creates: the path MCP bulk undo takes
 * (utils/mcpWriteModel.js, undo_mcp_writes). Tasks go to the Recycle Bin with
 * the anti-zombie stamp, so a dump that already synced is a real delete on
 * other devices; goals and projects go through the hook's own deletes, which
 * write their sync tombstones. Whatever the user has since deleted is
 * skipped. Applied by id through functional updates, so nothing else that
 * changed in the lists meanwhile is overwritten.
 */
export function undoBrainDump(live, ops, nowIso) {
  const taskOps = ops.filter((op) => op.kind === 'remove_created');
  const entityOps = ops.filter((op) => op.kind !== 'remove_created');
  const r = applyUndoOps({
    tasks: live.tasks, unscheduledTasks: live.unscheduledTasks,
    recurringTasks: live.recurringTasks ?? [], recycleBin: live.recycleBin ?? [],
  }, taskOps, { nowIso });
  if (r.undone) {
    const had = new Set((live.recycleBin ?? []).map((t) => t.id));
    const binned = r.recycleBin.filter((t) => !had.has(t.id));
    const gone = new Set(binned.map((t) => t.id));
    live.setTasks((prev) => prev.filter((t) => !gone.has(t.id)));
    live.setUnscheduledTasks((prev) => prev.filter((t) => !gone.has(t.id)));
    live.setRecycleBin((prev) => [...prev, ...binned.filter((t) => !prev.some((p) => p.id === t.id))]);
  }
  const e = applyGoalProjectUndoOps({ goals: live.goals, projects: live.projects }, entityOps, { nowIso });
  for (const id of e.removedProjects) live.deleteProject(id);
  for (const id of e.removedGoals) live.deleteGoal(id);
  return { undone: r.undone + e.undone, skipped: r.skipped + e.skipped };
}

export default function useBrainDump(deps) {
  // The dialog outlives many renders of the app; every callback reads the
  // state of the moment it runs, not of the render it was made in.
  const live = useRef(deps);
  live.current = deps;
  const { aiConfig, goals, projects, goalsProjectsEnabled, isVisibleForUser } = deps;

  // `seed`: the text the dialog opens with, when it is opened on a text
  // shared from another app (useSharedText). In memory only, like the text
  // the user pastes, and dropped when the dialog closes.
  const [session, setSession] = useState({ open: false, seed: '' });
  const { open } = session;
  const available = aiFeatureOn(aiConfig, BRAIN_DUMP_FEATURE);
  const config = useMemo(() => aiConfigForFeature(aiConfig, BRAIN_DUMP_FEATURE), [aiConfig]);

  const analyse = useCallback(async (text, { signal, onProgress } = {}) => {
    const d = live.current;
    const cfg = aiConfigForFeature(d.aiConfig, BRAIN_DUMP_FEATURE);
    const limits = limitsFor(cfg.provider);
    const todayDate = d.getTodayStr();
    const context = buildBrainDumpContext({
      goals: d.goals, projects: d.projects, areas: d.areas, tags: d.allTags,
      structure: !!d.goalsProjectsEnabled, isVisible: d.isVisibleForUser,
      provider: cfg.provider, todayDate,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    // One call for the text, or one for each of its parts where the provider
    // is asked that way (brainDump/parts.js): one after the other, since an
    // on-device model answers one question at a time. A cancel stops it at
    // the next part (aiJSON refuses a call whose signal has already fired).
    //
    // A part the model cannot take for what it says (too long an answer, a
    // refusal) is passed over and named in the review; the rest is still
    // read. Any other failure fails the analysis, and so does a text of
    // which nothing could be read: the user is never shown a review with a
    // paragraph missing from it and no word about it.
    const system = brainDumpSystemPrompt(context);
    const schema = brainDumpSchema(context.structure, context);
    const parts = splitBrainDumpText(text, context.parts);
    const replies = [];
    const unread = [];
    let refused = null;
    for (const [i, part] of parts.entries()) {
      if (parts.length > 1) onProgress?.({ part: i + 1, parts: parts.length });
      try {
        replies.push(await aiJSON(system, brainDumpUserPrompt(part), cfg, {
          maxOutputTokens: limits.maxOutputTokens,
          numCtx: limits.numCtx,
          json: true,
          schema,
          signal,
          // The titles keep the language of the text (D12); the prompt says so
          // itself, and the app-language paragraph would contradict it.
          language: null,
        }));
      } catch (err) {
        if (parts.length === 1 || !isContentFailure(err)) throw err;
        unread.push(unreadNotice(part));
        refused ??= err;
      }
    }
    // Validated as one reply, and against the whole text: a quote is looked
    // for in what the user pasted, not in the part it was read from.
    const raw = mergeBrainDumpReplies(replies);
    const openTasks = openTasksOf({ tasks: d.tasks, unscheduledTasks: d.unscheduledTasks, isVisible: d.isVisibleForUser });
    const proposal = normalizeBrainDumpReply(raw, { text, context, openTasks, todayDate });
    // Nothing found in what was read (or nothing read at all), and a part
    // unread: the dialog would say "nothing found", which is not what
    // happened.
    if (refused && !proposal.tasks.length) throw refused;
    proposal.notices.unread = unread;
    return createReview(proposal, { appLanguage: d.language, openTasks });
  }, []);

  // Titles only, into the app's language (aiComplete names it). Resolves to
  // `{ key: title }`, or null for a reply that cannot be used.
  const translate = useCallback(async (payload, { signal } = {}) => {
    const cfg = aiConfigForFeature(live.current.aiConfig, BRAIN_DUMP_FEATURE);
    const limits = limitsFor(cfg.provider);
    const raw = await aiJSON(brainDumpTranslateSystemPrompt(), brainDumpTranslateUserPrompt(payload), cfg, {
      maxOutputTokens: limits.maxOutputTokens, numCtx: limits.numCtx, json: true, schema: BRAIN_DUMP_TRANSLATE_SCHEMA, signal,
    });
    return readTranslationReply(raw, payload);
  }, []);

  // Create: everything, or nothing and the rows that no longer resolve.
  const create = useCallback((review) => {
    const d = live.current;
    const selection = selectForCommit(review);
    const { counts } = selection;
    if (!counts.goals && !counts.projects && !counts.tasks) return { ok: false, refusals: [] };
    const plan = planBrainDumpCommit({
      goals: d.goals, projects: d.projects, areas: d.areas, users: d.users,
      tasks: d.tasks, unscheduledTasks: d.unscheduledTasks,
    }, selection, {
      nowIso: new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      defaultDurationMinutes: readDefaultTaskDuration(),
    });
    if (!plan.ok) return plan;

    if (plan.goals.length) d.setGoals((prev) => [...prev, ...plan.goals]);
    if (plan.projects.length) d.setProjects((prev) => [...prev, ...plan.projects]);
    if (plan.tasks.length) d.setUnscheduledTasks((prev) => [...prev, ...plan.tasks]);

    // One undo step, and no redo: undoing tombstones the goal and project
    // ids, so the same ids cannot come back, and fresh ids would break any
    // snapshot step recorded in between (hooks/useUndo.js runs a step
    // without a `redo` as one-way).
    const said = d.t('undo.action.dumpApplied');
    d.pushUndoAction({
      undo: async () => {
        const now = live.current;
        const r = undoBrainDump(now, plan.undoOps, new Date().toISOString());
        return r.undone ? { ok: true } : { ok: false, message: now.t('brainDump.undoNothing') };
      },
    }, said);
    const parts = [
      plan.counts.goals ? d.t('brainDump.countGoals', { n: plan.counts.goals }) : null,
      plan.counts.projects ? d.t('brainDump.countProjects', { n: plan.counts.projects }) : null,
      plan.counts.tasks ? d.t('brainDump.countTasks', { n: plan.counts.tasks }) : null,
    ].filter(Boolean);
    d.setUndoToast({ message: `${said} · ${parts.join(' · ')}`, actionable: true });
    return { ok: true, counts: plan.counts };
  }, []);

  // What the review's pickers offer and its labels read: open projects and
  // goals this user sees.
  const projectOptions = useMemo(
    () => (goalsProjectsEnabled ? projects.filter((p) => isActiveProject(p) && isVisibleForUser(p)) : []),
    [goalsProjectsEnabled, projects, isVisibleForUser],
  );
  const goalOptions = useMemo(
    () => (goalsProjectsEnabled ? goals.filter((g) => (g.status ?? 'active') === 'active' && isVisibleForUser(g)) : []),
    [goalsProjectsEnabled, goals, isVisibleForUser],
  );

  return {
    available,
    open: open && available,
    seedText: session.seed,
    // The buttons that open it pass their click event; only a string is a text.
    openDialog: useCallback((seed) => setSession({ open: true, seed: typeof seed === 'string' ? seed : '' }), []),
    close: useCallback(() => setSession({ open: false, seed: '' }), []),
    provider: config.provider,
    providerLabel: PROVIDER_LABELS[config.provider] || config.provider,
    baseUrl: config.baseUrl,
    // The on-device model has a name to read, not an id.
    model: isOnDeviceProvider(config.provider) ? PROVIDER_MODELS[config.provider][0].label : config.model,
    ownModel: !!featureModel(aiConfig, BRAIN_DUMP_FEATURE),
    light: isLightModel(config.provider, config.model),
    structure: !!goalsProjectsEnabled,
    projectOptions,
    goalOptions,
    analyse,
    translate,
    create,
  };
}

import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// Log as missed on a row (docs/missed-tasks-log.md) and its reason prompt.
let ctx = {};
let tray = false;
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k, o) => (o?.day ? `${k}(${o.day})` : k), i18n: { language: 'en' } }) }));
vi.mock('../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => ctx }));
vi.mock('../utils/trayMode.js', () => ({ get isTrayMode() { return tray; } }));
const { default: LogMissedButton, logMissedHandoff } = await import('./LogMissedButton.jsx');
const { default: MissedLogDialog, MissedLogPrompt } = await import('./MissedLogDialog.jsx');

const task = { id: 7, title: 'Write the report #work', date: '2026-12-10', startTime: '14:00', duration: 30, notes: 'private' };
const occurrence = { id: 'recurring-tpl-2026-12-10', title: 'Daily standup', date: '2026-12-10', startTime: '13:00', duration: 30, recurringTemplateId: 'tpl', isRecurring: true };

const missedLog = (over = {}) => ({
  canLogMissed: vi.fn(() => true), isMissedHeld: vi.fn(() => false),
  openLogMissed: vi.fn(), cancelHeldMissed: vi.fn(), ...over,
});
// The button uses no React hooks of its own, so its element can be pressed
// without a DOM.
const press = (element) => { const e = { stopPropagation: vi.fn() }; element.props.onClick(e); return e; };

beforeEach(() => { tray = false; delete globalThis.window; });

describe('LogMissedButton', () => {
  it('is shown only where the action is offered', () => {
    ctx = { missedLog: missedLog({ canLogMissed: () => false }) };
    expect(renderToStaticMarkup(<LogMissedButton task={task} />)).toBe('');
    ctx = {};
    expect(renderToStaticMarkup(<LogMissedButton task={task} />)).toBe('');
    ctx = { missedLog: missedLog() };
    const html = renderToStaticMarkup(<LogMissedButton task={task} />);
    expect(html).toContain('data-log-missed="7"');
    expect(html).toContain('aria-label="missedLog.action"');
    expect(html).not.toContain('data-log-missed-held');
  });
  it('opens the reason prompt, without opening the row', () => {
    ctx = { missedLog: missedLog() };
    const e = press(LogMissedButton({ task }));
    expect(e.stopPropagation).toHaveBeenCalled();
    expect(ctx.missedLog.openLogMissed).toHaveBeenCalledWith(task);
  });
  it('says Logging while held, and a press takes the action back', () => {
    ctx = { missedLog: missedLog({ isMissedHeld: () => true }) };
    const html = renderToStaticMarkup(<LogMissedButton task={task} />);
    expect(html).toContain('data-log-missed-held');
    expect(html).toContain('aria-label="missedLog.logging · missedLog.cancelHeld"');
    press(LogMissedButton({ task }));
    expect(ctx.missedLog.cancelHeldMissed).toHaveBeenCalledWith(task);
    expect(ctx.missedLog.openLogMissed).not.toHaveBeenCalled();
  });
  it('hands the tray\'s press to the main window, with only what identifies the task', () => {
    tray = true;
    const openMainAt = vi.fn();
    globalThis.window = { electronAPI: { openMainAt } };
    ctx = { missedLog: missedLog() };
    press(LogMissedButton({ task: occurrence }));
    expect(ctx.missedLog.openLogMissed).not.toHaveBeenCalled();
    expect(openMainAt).toHaveBeenCalledWith({ action: 'log-missed', task: {
      id: occurrence.id, title: 'Daily standup', date: '2026-12-10', deadline: null, recurringTemplateId: 'tpl' } });
    expect(logMissedHandoff(task).task).not.toHaveProperty('notes');
  });
});

describe('the reason prompt', () => {
  const props = { onConfirm: vi.fn(), onCancel: vi.fn(), cardBg: '', borderClass: '', textPrimary: '', textSecondary: '', hoverBg: '' };
  it('names the task and the day its line goes to', () => {
    const html = renderToStaticMarkup(<MissedLogPrompt task={task} {...props} />);
    expect(html).toContain('missedLog.title');
    expect(html).toContain('Write the report #work');
    expect(html).toMatch(/missedLog\.hintTask\([^)]*December 10[^)]*\)/);
    expect(html).toContain('data-missed-log-reason');
    expect(html).toContain('placeholder="missedLog.reasonPlaceholder"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
  });
  it('offers Log and reschedule on a one-off task, not on an occurrence, whose next one comes anyway (#2667)', () => {
    expect(renderToStaticMarkup(<MissedLogPrompt task={task} {...props} />)).toContain('missedLog.confirmReschedule');
    expect(renderToStaticMarkup(<MissedLogPrompt task={occurrence} {...props} />)).not.toContain('missedLog.confirmReschedule');
  });
  it('is Skip from the Check, and says the occurrence is skipped', () => {
    const html = renderToStaticMarkup(<MissedLogPrompt task={occurrence} kind="skip" {...props} />);
    expect(html).toContain('missedLog.skipTitle');
    expect(html).toMatch(/missedLog\.hintOccurrence\(/);
    expect(html).toContain('missedLog.hintStays');
  });
  it('says the line in the vault is cancelled, for a one-off task that is one', () => {
    expect(renderToStaticMarkup(<MissedLogPrompt task={task} vaultLine {...props} />)).toMatch(/missedLog\.hintVaultTask\(/);
    // An occurrence has no line of its own: it is skipped, as ever.
    expect(renderToStaticMarkup(<MissedLogPrompt task={occurrence} vaultLine {...props} />)).toMatch(/missedLog\.hintOccurrence\(/);
    // The dialog asks the hook which it is.
    ctx = { missedLog: { prompt: { task, kind: 'missed' }, hasVaultLine: (t) => t === task }, isMobile: false };
    expect(renderToStaticMarkup(<MissedLogDialog />)).toMatch(/missedLog\.hintVaultTask\(/);
    ctx = { missedLog: { prompt: { task, kind: 'missed' }, hasVaultLine: () => false }, isMobile: false };
    expect(renderToStaticMarkup(<MissedLogDialog />)).toMatch(/missedLog\.hintTask\(/);
  });
  it('is a bottom sheet on a phone', () => {
    expect(renderToStaticMarkup(<MissedLogPrompt task={task} isMobile {...props} />)).toContain('items-end');
    expect(renderToStaticMarkup(<MissedLogPrompt task={task} {...props} />)).toContain('items-center');
  });
  // The field is focused as the sheet opens, and the Android shell does not
  // resize the page for the keyboard: a sheet at the bottom of the screen was
  // under it, field and buttons both.
  // MUTATION: drop the overlay's style and the sheet stays under the keyboard.
  it('sits on the keyboard on a phone, and gives up that height', () => {
    const phone = renderToStaticMarkup(<MissedLogPrompt task={task} isMobile {...props} />);
    expect(phone).toContain('style="padding-bottom:var(--dg-keyboard-inset, 0px)"');
    expect(phone).toContain('style="max-height:calc(max(100dvh, min(26rem, 100dvh - var(--dg-safe-top, 0px) - 0.75rem)) - var(--dg-keyboard-inset, 0px))"');
    expect(phone).toContain('overflow-y-auto');
    const desktop = renderToStaticMarkup(<MissedLogPrompt task={task} {...props} />);
    expect(desktop).not.toContain('--dg-keyboard-inset');
  });
  it('shows nothing for a task the action does not take', () => {
    expect(renderToStaticMarkup(<MissedLogPrompt task={{ ...task, completed: true }} {...props} />)).toBe('');
  });
  it('is mounted only while a prompt is open', () => {
    ctx = { missedLog: { prompt: null } };
    expect(renderToStaticMarkup(<MissedLogDialog />)).toBe('');
    ctx = { missedLog: { prompt: { task, kind: 'missed' } }, isMobile: false };
    expect(renderToStaticMarkup(<MissedLogDialog />)).toContain('data-missed-log-dialog');
  });
});

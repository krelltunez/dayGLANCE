import React, { useEffect, useRef } from 'react';
import { NotebookPen, X, Loader } from 'lucide-react';
import { renderFormattedText } from '../utils/textFormatting.jsx';
import { useTranslation } from 'react-i18next';
import { formatLocalizedDate } from '../utils/localeFormatting.js';
import useDailyNoteDraft from '../hooks/useDailyNoteDraft.js';
import { keyboardSheet } from '../utils/keyboardInset.js';

// The phone sheet sits on the soft keyboard rather than under it.
const NOTE_SHEET = keyboardSheet('70vh');

// Daily Notes Modal — popover for adding/editing notes on a specific date
const DailyNotesModal = ({ dateStr, note, onSave, onClose, darkMode, isMobile, template, loadFresh }) => {
  const { t } = useTranslation();
  // Loading, seeding and every save rule live in useDailyNoteDraft, shared
  // with the JOBO sidebar's inline editor.
  const {
    text: localText, setText: setLocalText, isEditing, setIsEditing, loading, persist, savedOnCloseRef,
  } = useDailyNoteDraft({ dateStr, note, onSave, template, loadFresh });
  const backdropRef = useRef(null);

  // Focus backdrop when in preview mode (for Escape key) — on mount and after Shift+Enter
  useEffect(() => {
    if (!isEditing && backdropRef.current) backdropRef.current.focus();
  }, [isEditing]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      persist(localText);
      if (localText.trim()) {
        setIsEditing(false);
      } else {
        onClose();
      }
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!loading) {
        savedOnCloseRef.current = true;
        persist(localText);
      }
      onClose();
    }
  };

  const handleBlur = () => {
    // Skip if we're already in the close flow — handleSaveAndClose handles the save.
    if (loading || savedOnCloseRef.current) return;
    persist(localText);
  };

  // Skip save if loadFresh hasn't resolved yet to prevent wiping vault content.
  const handleSaveAndClose = () => {
    // Mark as closing BEFORE blurring so handleBlur (which fires synchronously
    // from the blur event) knows to skip its own save call.
    savedOnCloseRef.current = true;
    // Explicitly blur the focused element to start the Android soft-keyboard
    // dismiss animation as early as possible, before React unmounts the modal.
    if (typeof document !== 'undefined' && document.activeElement) {
      document.activeElement.blur();
    }
    if (!loading) {
      persist(localText);
    }
    onClose();
  };

  const cardBg = darkMode ? 'bg-gray-800' : 'bg-white';
  const borderClass = darkMode ? 'border-gray-700' : 'border-stone-300';
  const textPrimary = darkMode ? 'text-gray-100' : 'text-stone-900';
  const textSecondary = darkMode ? 'text-gray-400' : 'text-stone-600';
  const hoverBg = darkMode ? 'hover:bg-gray-700' : 'hover:bg-stone-100';

  // Format date for display
  const displayDate = formatLocalizedDate(
    new Date(dateStr + 'T12:00:00'),
    { weekday: 'long', month: 'short', day: 'numeric' },
  );

  if (isMobile) {
    // Bottom sheet style for mobile
    return (
      <div
        className="fixed inset-0 z-50 flex flex-col justify-end"
        style={NOTE_SHEET.overlay}
        onClick={handleSaveAndClose}
      >
        <div className="bg-black/30 absolute inset-0" />
        <div
          className={`relative ${cardBg} rounded-t-2xl shadow-xl overflow-y-auto sheet-scroll`}
          style={{ ...NOTE_SHEET.sheet, paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={`sheet-head flex items-center justify-between p-4 short:py-2 border-b ${borderClass} ${cardBg}`}>
            <div className="flex items-center gap-2">
              <NotebookPen size={18} className={textSecondary} />
              <span className={`font-medium ${textPrimary}`}>{t('common.dailyNote')} · {displayDate}</span>
            </div>
            <button onClick={handleSaveAndClose} className={`p-1 rounded-lg ${hoverBg} transition-colors`} aria-label={`${t('common.close')} ${t('common.dailyNote')}`}>
              <X size={18} className={textSecondary} />
            </button>
          </div>
          <div className="p-4">
            {loading ? (
              <div className="flex items-center justify-center py-10">
                <Loader size={22} className={`animate-spin ${textSecondary}`} />
              </div>
            ) : isEditing ? (
              <textarea
                value={localText}
                onChange={(e) => setLocalText(e.target.value)}
                onKeyDown={handleKeyDown}
                onBlur={handleBlur}
                placeholder={t('planner.notesPlaceholder')}
                className={`w-full ${darkMode ? 'bg-gray-700 text-gray-100 border-gray-600 placeholder:text-gray-500' : 'bg-stone-50 text-stone-900 border-stone-300 placeholder:text-stone-400'} text-sm px-3 py-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-blue-500 resize-y`}
                rows={8}
                autoFocus
              />
            ) : (
              <div
                onClick={() => setIsEditing(true)}
                className={`text-sm whitespace-pre-wrap cursor-text min-h-[12rem] p-3 rounded-lg ${darkMode ? 'bg-gray-700 hover:bg-gray-600' : 'bg-stone-50 hover:bg-stone-100'} ${textPrimary}`}
              >
                {renderFormattedText(localText)}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Desktop/tablet: centered modal
  return (
    <div ref={backdropRef} className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] outline-none" onClick={handleSaveAndClose} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); handleSaveAndClose(); } }} tabIndex={-1}>
      <div
        // Twice as wide on wide screens (the app's 1600px breakpoint), the
        // same everywhere narrower, a tablet in portrait included.
        className={`${cardBg} rounded-lg shadow-xl p-6 border ${borderClass} w-full max-w-lg min-[1600px]:max-w-5xl mx-4`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <NotebookPen size={20} className={textSecondary} />
            <h3 className={`text-lg font-semibold ${textPrimary}`}>{t('common.dailyNote')} · {displayDate}</h3>
          </div>
          <button onClick={handleSaveAndClose} className={`p-1 rounded ${hoverBg}`} aria-label={`${t('common.close')} ${t('common.dailyNote')}`}>
            <X size={20} className={textSecondary} />
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader size={24} className={`animate-spin ${textSecondary}`} />
          </div>
        ) : isEditing ? (
          <textarea
            value={localText}
            onChange={(e) => setLocalText(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            placeholder={t('planner.notesPlaceholder')}
            className={`w-full ${darkMode ? 'bg-gray-700 text-gray-100 border-gray-600 placeholder:text-gray-500' : 'bg-stone-50 text-stone-900 border-stone-300 placeholder:text-stone-400'} text-sm px-3 py-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-blue-500 resize-y`}
            rows={10}
            autoFocus
          />
        ) : (
          <div
            onClick={() => setIsEditing(true)}
            className={`text-sm whitespace-pre-wrap cursor-text min-h-[15rem] p-3 rounded-lg ${darkMode ? 'bg-gray-700 hover:bg-gray-600' : 'bg-stone-50 hover:bg-stone-100'} ${textPrimary}`}
          >
            {renderFormattedText(localText)}
          </div>
        )}
      </div>
    </div>
  );
};

export default DailyNotesModal;

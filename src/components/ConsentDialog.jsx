import React from 'react';
import { useTranslation } from 'react-i18next';

/**
 * The dialog a switch opens when turning it on shares something: what it
 * shares, in full, and a button that names the agreement. `copy` is
 * `{ title, paragraphs, accept }`. Nothing is on until `onAccept`.
 */
export default function ConsentDialog({ copy, onAccept, onCancel, darkMode, borderClass, textPrimary, textSecondary }) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={onCancel}>
      <div
        className={`w-full max-w-md rounded-xl border ${borderClass} ${darkMode ? 'bg-gray-800' : 'bg-white'} p-5 space-y-3 shadow-xl`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        data-consent-dialog
      >
        <h4 className={`font-semibold ${textPrimary}`}>{copy.title}</h4>
        {copy.paragraphs.map((text, i) => (
          <p key={i} className={`text-sm ${textSecondary}`}>{text}</p>
        ))}
        <div className="flex justify-end gap-2 pt-2">
          <button
            onClick={onCancel}
            className={`px-4 py-2 ${darkMode ? 'bg-gray-700 hover:bg-gray-600' : 'bg-stone-200 hover:bg-stone-300'} ${textPrimary} rounded-lg text-sm transition-colors`}
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={onAccept}
            data-consent-accept
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm"
          >
            {copy.accept}
          </button>
        </div>
      </div>
    </div>
  );
}

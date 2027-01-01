import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { installedCaHost, isInstalledCaTrusted, setInstalledCaTrusted } from '../sync/installedCaTrust.js';

// Under a sync server's URL on Android: trust certificates installed on this
// phone, for this server (sync/installedCaTrust.js, #2695). It applies at once,
// not on the card's Save, so Test Connection can be pressed again right after.
// Draws nothing where there is nothing to switch.
const InstalledCaTrustToggle = ({ url, textPrimary, textSecondary }) => {
  const { t } = useTranslation();
  // The shell holds the answer; this only asks again after a press.
  const [, setAsked] = useState(0);
  const host = installedCaHost(url);
  if (!host) return null;
  return (
    <label className={`flex items-start gap-2 text-sm ${textPrimary} cursor-pointer mt-2`}>
      <input
        type="checkbox"
        checked={isInstalledCaTrusted(url)}
        onChange={(e) => { setInstalledCaTrusted(url, e.target.checked); setAsked((n) => n + 1); }}
        className="mt-1"
        data-installed-ca-trust
      />
      <span className="min-w-0">
        <span className="block">{t('sync.certificate.trustInstalled')}</span>
        <span className={`block text-xs break-words ${textSecondary}`}>{t('sync.certificate.trustInstalledHint', { host })}</span>
      </span>
    </label>
  );
};

export default InstalledCaTrustToggle;

import React, { useState } from 'react';
import { BatteryMedium } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ConsentDialog from './ConsentDialog.jsx';
import SettingsCard from './settings/SettingsCard.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';

/**
 * Whether this device sends its Energy scores through sync, and takes other
 * devices' (hooks/useEnergyScores.js). Off until turned on, and turned on only
 * from the dialog that says who then holds them. The switch is this device's:
 * it takes nothing back from anywhere. `showICloudNote` where there is an
 * iCloud channel, which never carries the score (utils/healthLogFilter.js).
 */
export default function EnergySyncCard({ showICloudNote = false, darkMode, textPrimary, textSecondary, borderClass }) {
  const { t } = useTranslation();
  const { energySyncEnabled, setEnergySync } = useFeaturesCtx();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <SettingsCard
        cardId="energySync"
        icon={BatteryMedium}
        title={t('energyScore.syncTitle')}
        hint={energySyncEnabled ? t('energyScore.syncOnHint') : t('energyScore.syncOffHint')}
        summary={showICloudNote ? t('energyScore.syncICloudNote') : null}
        checked={energySyncEnabled}
        onToggle={(on) => (on ? setAsking(true) : setEnergySync(false))}
        darkMode={darkMode} textPrimary={textPrimary} textSecondary={textSecondary} borderClass={borderClass}
      />
      {asking && (
        <ConsentDialog
          copy={{
            title: t('energyScore.consentTitle'),
            paragraphs: [
              t('energyScore.consentWhat'),
              t('energyScore.consentWhere'),
              t('energyScore.consentHousehold'),
              t('energyScore.consentStop'),
            ],
            accept: t('energyScore.consentAccept'),
          }}
          onAccept={() => { setAsking(false); setEnergySync(true); }}
          onCancel={() => setAsking(false)}
          darkMode={darkMode} textPrimary={textPrimary} textSecondary={textSecondary} borderClass={borderClass}
        />
      )}
    </>
  );
}

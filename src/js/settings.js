// Écran Paramètres : langue, après compression, cumul d'économies, détection GPU.
import { $, toast } from './utils.js';
import { getRenameDefault, setRenameDefault } from './prefs.js';
import { confirmDialog } from './ui.js';
import { resetLifetimeStats } from './lifetime.js';
import { reprobeHardware } from './hardware.js';
import { getLanguage, setLanguage, t } from './i18n.js';

/** @param {{ log: (level: string, msg: string) => void }} deps */
export function initSettings({ log }) {
    const languageSelect = $('languageSelect');
    if (languageSelect) {
        languageSelect.value = getLanguage();
        languageSelect.addEventListener('change', () => setLanguage(languageSelect.value));
    }

    const renameCheck = $('renameDefaultCheck');
    if (renameCheck) {
        renameCheck.checked = getRenameDefault();
        renameCheck.addEventListener('change', () => {
            setRenameDefault(renameCheck.checked);
            toast(t('settings.saved'));
        });
    }

    $('reprobeGpuBtn')?.addEventListener('click', () => reprobeHardware(log));

    $('resetLifetimeStatsBtn')?.addEventListener('click', async (e) => {
        const trigger = e.currentTarget;
        const ok = await confirmDialog({
            title: t('settings.reset.title'),
            message: t('settings.reset.message'),
            okLabel: t('settings.reset.ok'),
        });
        if (!ok) {
            trigger.focus();
            return;
        }
        resetLifetimeStats();
        log('INFO', t('settings.reset.log'));
        toast(t('settings.reset.done'));
        trigger.focus();
    });
}

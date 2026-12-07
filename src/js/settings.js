// Écran Paramètres : langue, après compression, cumul d'économies, détection GPU.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { $, errorMessage, toast } from './utils.js';
import {
    getRenameDefault, setRenameDefault, getScanExclusions, setScanExclusions, RECYCLE_BIN_EXCLUSION,
} from './prefs.js';
import { confirmDialog } from './ui.js';
import { resetLifetimeStats } from './lifetime.js';
import { reprobeHardware } from './hardware.js';
import { getLanguage, setLanguage, onLanguageChange, t } from './i18n.js';

/** @param {{ log: (level: string, msg: string) => void }} deps */
export function initSettings({ log }) {
    const exclusionList = $('scanExclusionsList');
    const addExclusionBtn = $('addScanExclusionBtn');
    const restoreExclusionBtn = $('restoreRecycleExclusionBtn');

    function showExclusionError(error) {
        const message = t('settings.exclude.error', { error: errorMessage(error) });
        log('ERROR', message);
        toast(message, { error: true });
    }

    function saveExclusions(list) {
        try {
            setScanExclusions(list);
            renderExclusions();
            toast(t('settings.saved'));
        } catch (error) {
            showExclusionError(error);
        }
    }

    function renderExclusions() {
        if (!exclusionList) return;
        const exclusions = getScanExclusions();
        exclusionList.replaceChildren();
        $('scanExclusionsEmpty').hidden = exclusions.length !== 0;
        restoreExclusionBtn.disabled = exclusions.includes(RECYCLE_BIN_EXCLUSION);
        exclusions.forEach((path, index) => {
            const row = document.createElement('li');
            row.className = 'scan-exclusion';
            const label = document.createElement('span');
            label.textContent = path === RECYCLE_BIN_EXCLUSION ? t('settings.exclude.recycle') : path;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'btn btn-danger-outline';
            remove.textContent = t('settings.exclude.remove');
            remove.setAttribute('aria-label', t('settings.exclude.removeAria', { path: label.textContent }));
            remove.addEventListener('click', () => {
                saveExclusions(exclusions.filter((_, i) => i !== index));
                (exclusionList.querySelector('button') ?? addExclusionBtn).focus();
            });
            row.append(label, remove);
            exclusionList.append(row);
        });
    }

    addExclusionBtn?.addEventListener('click', async () => {
        addExclusionBtn.disabled = true;
        try {
            const selected = await openDialog({ directory: true, multiple: false, title: t('settings.exclude.pickTitle') });
            if (selected) saveExclusions([...getScanExclusions(), selected]);
        } catch (error) {
            showExclusionError(error);
        } finally {
            addExclusionBtn.disabled = false;
            addExclusionBtn.focus();
        }
    });
    restoreExclusionBtn?.addEventListener('click', () => {
        saveExclusions([RECYCLE_BIN_EXCLUSION, ...getScanExclusions()]);
        addExclusionBtn.focus();
    });
    renderExclusions();
    onLanguageChange(renderExclusions);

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

// Popup <dialog> de confirmation « Envoyer les originaux à la corbeille ».
// Utilisé par le bouton de lot ET par le bouton de ligne : aucun envoi à la corbeille sans passer par ici.
import { $, escapeHtml, formatGb, errorMessage } from './utils.js';
import { t } from './i18n.js';

let busy = false;

const clean = (path) => String(path ?? '').replace(/^\\\\\?\\/, '');

/**
 * @param {{
 *   items: { name: string, path: string, size_gb: number }[],
 *   skipped?: number,
 *   rename: boolean,
 *   execute: (rename: boolean) => Promise<{ successCount: number, errors: { name: string, path: string, message: string }[] }>
 * }} options
 * @returns {Promise<{ confirmed: boolean, result: object|null }>} résolue à la fermeture du dialogue
 */
export function openDeleteDialog({ items, skipped = 0, rename, execute }) {
    const dlg = $('delDlg');
    const form = $('delForm');
    const cancelBtn = $('delCancel');
    const confirmBtn = $('delConfirm');
    const renameInput = $('delRename');
    const list = $('delList');
    const errorsBox = $('delErrors');

    if (!dlg || items.length === 0) return Promise.resolve({ confirmed: false, result: null });

    // --- Contenu : exactement les fichiers qui seront envoyés à la corbeille ---
    list.innerHTML = items.map((v) => `<li>
        <div><div class="nm">${escapeHtml(v.name)}</div><div class="sub">${escapeHtml(clean(v.path))}</div></div>
        <span class="sz">${formatGb(v.size_gb)}</span></li>`).join('');
    const total = items.reduce((sum, v) => sum + (v.size_gb || 0), 0);
    $('delSummary').textContent = t('dd.summary', { n: items.length, size: formatGb(total) });

    const skipEl = $('delSkip');
    skipEl.hidden = skipped <= 0;
    skipEl.textContent = skipped > 0 ? t('dd.skipped', { n: skipped }) : '';

    renameInput.checked = rename;
    renameInput.disabled = false;
    errorsBox.hidden = true;
    errorsBox.innerHTML = '';
    $('delOk').hidden = true;
    list.hidden = false;
    $('delSummary').hidden = false;
    $('delRenameWrap').hidden = false;
    $('delDesc').hidden = false;
    $('delTitleText').textContent = t('dd.title');
    confirmBtn.hidden = false;
    confirmBtn.disabled = false;
    confirmBtn.innerHTML = `<span aria-hidden="true">♻️</span> ${escapeHtml(t('dd.confirm', { n: items.length }))}`;
    cancelBtn.disabled = false;
    cancelBtn.textContent = t('common.cancel');
    busy = false;

    return new Promise((resolve) => {
        let confirmed = false;
        let outcome = null;

        const onSubmit = async (e) => {
            e.preventDefault();
            if (busy) return;
            busy = true;
            confirmed = true;
            confirmBtn.disabled = true;
            cancelBtn.disabled = true;
            renameInput.disabled = true;
            confirmBtn.textContent = t('dd.sending');

            try {
                outcome = await execute(renameInput.checked);
            } catch (err) {
                outcome = {
                    successCount: 0,
                    errors: items.map((v) => ({ name: v.name, path: v.path, message: errorMessage(err) })),
                };
            }
            busy = false;

            if (outcome.errors.length === 0) {
                dlg.close();
                return;
            }
            // Des erreurs : on ne ferme pas silencieusement, on affiche le récapitulatif.
            list.hidden = true;
            $('delSummary').hidden = true;
            $('delRenameWrap').hidden = true;
            $('delDesc').hidden = true;
            skipEl.hidden = true;
            confirmBtn.hidden = true;
            cancelBtn.disabled = false;
            cancelBtn.textContent = t('common.close');
            $('delTitleText').textContent = t('dd.titleErrors');
            if (outcome.successCount > 0) {
                const ok = $('delOk');
                ok.textContent = t('dd.okLine', { n: outcome.successCount });
                ok.hidden = false;
            }
            errorsBox.innerHTML = `<p>${escapeHtml(t('dd.errCount', { n: outcome.errors.length }))}</p><ul>${outcome.errors
                .map((er) => `<li><strong>${escapeHtml(er.name)}</strong> — ${escapeHtml(er.message)}<br><small>${escapeHtml(clean(er.path))}</small></li>`)
                .join('')}</ul>`;
            errorsBox.hidden = false;
            cancelBtn.focus();
        };
        const onCancelClick = () => { if (!busy) dlg.close(); };
        const onCancelEvent = (e) => { if (busy) e.preventDefault(); }; // Échap ignoré pendant l'envoi
        const onClose = () => {
            form.removeEventListener('submit', onSubmit);
            cancelBtn.removeEventListener('click', onCancelClick);
            dlg.removeEventListener('cancel', onCancelEvent);
            dlg.removeEventListener('close', onClose);
            resolve({ confirmed, result: outcome });
        };
        form.addEventListener('submit', onSubmit);
        cancelBtn.addEventListener('click', onCancelClick);
        dlg.addEventListener('cancel', onCancelEvent);
        dlg.addEventListener('close', onClose);

        dlg.showModal();
        cancelBtn.focus(); // focus initial = Annuler (sûreté)
    });
}

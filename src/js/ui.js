// Dialogue générique de confirmation basé sur l'élément natif <dialog>.
import { $ } from './utils.js';
import { t } from './i18n.js';

/**
 * @param {{ title: string, message: string, okLabel?: string, cancelLabel?: string, danger?: boolean }} options
 * @returns {Promise<boolean>} true si confirmé. Le focus initial est sur « Annuler ».
 */
export function confirmDialog({ title, message, okLabel = t('common.confirm'), cancelLabel = t('common.cancel'), danger = true }) {
    const dlg = $('confirmDlg');
    const form = $('confirmForm');
    const okBtn = $('confirmOk');
    const cancelBtn = $('confirmCancel');
    if (!dlg || typeof dlg.showModal !== 'function') {
        return Promise.resolve(window.confirm(`${title}\n\n${message}`));
    }

    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = message;
    okBtn.textContent = okLabel;
    okBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
    cancelBtn.textContent = cancelLabel;

    return new Promise((resolve) => {
        let result = false;
        const onSubmit = (e) => {
            e.preventDefault();
            result = true;
            dlg.close();
        };
        const onCancel = () => dlg.close();
        const onClose = () => {
            form.removeEventListener('submit', onSubmit);
            cancelBtn.removeEventListener('click', onCancel);
            dlg.removeEventListener('close', onClose);
            resolve(result);
        };
        form.addEventListener('submit', onSubmit);
        cancelBtn.addEventListener('click', onCancel);
        dlg.addEventListener('close', onClose);
        dlg.showModal();
        cancelBtn.focus();
    });
}

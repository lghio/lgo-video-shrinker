// Critères de scan : taille minimale et formats (écran Compresser + valeurs par défaut des Paramètres).
import { $, escapeHtml, toast } from './utils.js';
import { t, onLanguageChange } from './i18n.js';
import {
    MIN_SIZE_OPTIONS, SUPPORTED_VIDEO_EXTENSIONS, formatDetail, minSizeLabel,
    getMinSize, setMinSize, getDefaultMinSize, setDefaultMinSize, getScanFormats, setScanFormats,
} from './prefs.js';

let formats = new Set(getScanFormats());
let counts = null;            // { '.mp4': 3, … } du dernier scan, sinon null
let scannedFormats = [];
let onChangeCb = () => {};

const sortedFormats = () => SUPPORTED_VIDEO_EXTENSIONS.filter((ext) => formats.has(ext));

export function getSelectedFormats() {
    return sortedFormats();
}

export function getMinSizeValue() {
    return $('minSize').value;
}

function renderChips() {
    const box = $('fmtChips');
    if (!box) return;
    box.innerHTML = SUPPORTED_VIDEO_EXTENSIONS.map((ext) => {
        const count = counts && scannedFormats.includes(ext) ? ` <small>(${counts[ext] ?? 0})</small>` : '';
        return `<label class="chip"><input type="checkbox" data-ext="${ext}"${formats.has(ext) ? ' checked' : ''}><span>${ext}${count}</span></label>`;
    }).join('');
}

function renderFormatsTable() {
    const body = $('formatsBody');
    if (!body) return;
    body.innerHTML = SUPPORTED_VIDEO_EXTENSIONS.map((ext) => `<tr>
        <td><input type="checkbox" data-ext="${ext}"${formats.has(ext) ? ' checked' : ''}         aria-label="${escapeHtml(t('scan.searchFormat', { ext }))}"></td>
               <td><code>${ext}</code></td><td>${escapeHtml(formatDetail(ext))}</td><td><code>_compressed.mp4</code></td>
    </tr>`).join('');
}

/** Affiche le nombre de fichiers trouvés par format (null pour l'effacer). */
export function setFormatCounts(newCounts, scanned = []) {
    counts = newCounts;
    scannedFormats = scanned;
    renderChips();
}

function commitFormats(fromChips) {
    setScanFormats(sortedFormats());
    if (fromChips) renderFormatsTable();
    else renderChips();
    onChangeCb();
}

function fillMinSizeSelect(select, value) {
    select.innerHTML = MIN_SIZE_OPTIONS.map((o) => `<option value="${o.value}">${escapeHtml(minSizeLabel(o))}</option>`).join('');
    select.value = value;
}

/** @param {{ onChange: () => void }} options appelé quand un critère de scan change */
export function initScanCriteria({ onChange }) {
    onChangeCb = onChange;
    fillMinSizeSelect($('minSize'), getMinSize());
    fillMinSizeSelect($('defaultMinSize'), getDefaultMinSize());
    renderChips();
    renderFormatsTable();

    $('minSize').addEventListener('change', (e) => {
        setMinSize(e.target.value);
        onChangeCb();
    });

    $('defaultMinSize').addEventListener('change', (e) => {
        setDefaultMinSize(e.target.value);
        // La valeur par défaut s'applique aussi au critère courant de l'écran Compresser.
        setMinSize(e.target.value);
        $('minSize').value = e.target.value;
        toast(t('settings.scan.minSizeSaved'));
        onChangeCb();
    });

    $('fmtChips').addEventListener('change', (e) => {
        const ext = e.target.dataset?.ext;
        if (!ext) return;
        if (e.target.checked) formats.add(ext);
        else formats.delete(ext);
        commitFormats(true);
    });

    $('formatsBody').addEventListener('change', (e) => {
        const ext = e.target.dataset?.ext;
        if (!ext) return;
        if (e.target.checked) formats.add(ext);
        else formats.delete(ext);
        if (formats.size === 0) toast(t('settings.scan.needFormat'), { error: true });
        commitFormats(false);
    });

    onLanguageChange(() => {
        fillMinSizeSelect($('minSize'), getMinSize());
        fillMinSizeSelect($('defaultMinSize'), getDefaultMinSize());
        renderFormatsTable();
    });
}

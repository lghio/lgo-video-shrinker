// Écran Paramètres : gestion des profils de compression (tableau + dialogue) et
// sélecteur de profil de l'écran « Compresser mes vidéos ».
import { invoke } from '@tauri-apps/api/core';
import * as P from './profiles.js';
import { $, escapeHtml, errorMessage, toast } from './utils.js';
import { confirmDialog } from './ui.js';
import { navigate } from './router.js';
import { t, onLanguageChange } from './i18n.js';

const widthLabel = (width) => (width === 0 ? t('prof.width.original') : `${width} px`);
const PREVIEW_DEBOUNCE_MS = 250;

let editingId = null;
let returnFocus = null;
let previewSeq = 0;
let previewTimer = null;

/** Le moteur Tauri est-il joignable ? (absent en navigateur simple / hors application) */
function backendAvailable() {
    return typeof window !== 'undefined' && typeof window.__TAURI_INTERNALS__ !== 'undefined';
}

const backendUnavailableMessage = () => t('prof.backendUnavailable');

// ---------- Sélecteur de profil (barre d'actions de l'écran Compresser) ----------

export function getSelectedProfile() {
    const select = $('profileSelect');
    return (select && P.getProfileById(select.value)) || P.resolveSelectedProfile();
}

export function renderProfileSelect() {
    const select = $('profileSelect');
    if (!select) return;
    const profiles = P.loadProfiles();
    const selected = P.resolveSelectedProfile();
    select.innerHTML = profiles
        .map((p) => `<option value="${escapeHtml(p.id)}"${p.id === selected.id ? ' selected' : ''}>${escapeHtml(p.name)} · ${escapeHtml(P.CODEC_LABELS[p.codec])}</option>`)
        .join('');
}

// ---------- Tableau des profils ----------

function focusKey(el) {
    if (!el) return null;
    if (el.dataset?.pact) return `[data-pact="${el.dataset.pact}"][data-id="${el.dataset.id}"]`;
    if (el.name === 'defprof') return `input[name="defprof"][value="${el.value}"]`;
    return null;
}

function renderProfilesTable() {
    const body = $('profilesBody');
    if (!body) return;
    const keyToRestore = focusKey(document.activeElement);

    const profiles = P.loadProfiles();
    const defaultId = P.getDefaultProfile().id;
    body.innerHTML = profiles.map((p) => {
        const name = escapeHtml(p.name);
        const del = P.canDeleteProfile(p.id);
        const delAttrs = del.ok
            ? `aria-label="${escapeHtml(t('prof.delAria', { name: p.name }))}"`
            : `aria-disabled="true" title="${escapeHtml(del.reason)}" aria-label="${escapeHtml(t('prof.delAriaDisabled', { name: p.name, reason: del.reason }))}"`;
        return `<tr>
            <td><input type="radio" name="defprof" value="${escapeHtml(p.id)}"${p.id === defaultId ? ' checked' : ''} aria-label="${escapeHtml(t('prof.defaultAria', { name: p.name }))}"></td>
            <th scope="row">${name}${p.id === defaultId ? `<span class="tag def">${escapeHtml(t('prof.tagDefault'))}</span>` : ''}</th>
            <td>${p.codec === 'hevc' ? 'H.265' : 'H.264'}</td>
            <td>${escapeHtml(widthLabel(p.maxWidth))}</td>
            <td>CRF ${p.crf}</td>
            <td>${escapeHtml(P.presetLabel(p.preset))}</td>
            <td class="act">
                <button type="button" class="btn btn-sm btn-outline" data-pact="edit" data-id="${escapeHtml(p.id)}" aria-label="${escapeHtml(t('prof.editAria', { name: p.name }))}">${escapeHtml(t('common.edit'))}</button>
                <button type="button" class="btn btn-sm btn-outline" data-pact="dup" data-id="${escapeHtml(p.id)}" aria-label="${escapeHtml(t('prof.dupAria', { name: p.name }))}">${escapeHtml(t('common.duplicate'))}</button>
                <button type="button" class="btn btn-sm btn-danger-outline" data-pact="del" data-id="${escapeHtml(p.id)}" ${delAttrs}>${escapeHtml(t('common.delete'))}</button>
            </td>
        </tr>`;
    }).join('');

    if (keyToRestore) body.querySelector(keyToRestore)?.focus();
}

// ---------- Dialogue Nouveau / Modifier / Dupliquer ----------

function formProfile() {
    return {
        id: editingId || 'preview',
        name: $('pName').value.trim(),
        codec: document.querySelector('input[name="pCodec"]:checked')?.value || 'h264',
        maxWidth: Number($('pRes').value),
        crf: Number($('pCrf').value),
        preset: $('pPreset').value,
        audio: $('pAudio').value,
        encoder: $('pEnc').value,
        extraArgs: $('pExtra').value.trim(),
    };
}

function showPreview(text, isError = false) {
    const pre = $('pCmd');
    pre.textContent = text;
    pre.classList.toggle('is-error', isError);
}

function setExtraError(message) {
    const el = $('pExtraErr');
    el.textContent = message || '';
    el.hidden = !message;
    $('pExtra').setAttribute('aria-invalid', message ? 'true' : 'false');
    if (message) $('pAdv').open = true;
}

function setNameError(message) {
    const el = $('pNameErr');
    el.textContent = message || '';
    el.hidden = !message;
    $('pName').setAttribute('aria-invalid', message ? 'true' : 'false');
}

async function requestPreview(profile) {
    if (!backendAvailable()) throw new Error(backendUnavailableMessage());
    const draft = { ...profile, name: profile.name || t('prof.previewName') };
    return invoke('preview_ffmpeg_command', { profile: P.toBackendProfile(draft) });
}

async function refreshPreview() {
    const seq = ++previewSeq;
    try {
        const cmd = await requestPreview(formProfile());
        if (seq !== previewSeq) return;
        showPreview(String(cmd));
    } catch (err) {
        if (seq !== previewSeq) return;
        showPreview(`⚠️ ${errorMessage(err)}`, true);
    }
}

function schedulePreview(immediate = false) {
    clearTimeout(previewTimer);
    $('pCrfOut').textContent = $('pCrf').value;
    if (immediate) {
        refreshPreview();
        return;
    }
    previewTimer = setTimeout(refreshPreview, PREVIEW_DEBOUNCE_MS);
}

function openProfileDialog(profile, title, id, trigger) {
    editingId = id;
    returnFocus = trigger || null;
    $('profDlgTitle').textContent = title;
    $('pName').value = profile.name;
    const radio = document.querySelector(`input[name="pCodec"][value="${profile.codec}"]`);
    if (radio) radio.checked = true;
    $('pRes').value = String(profile.maxWidth);
    $('pCrf').value = String(profile.crf);
    $('pPreset').value = profile.preset;
    $('pAudio').value = profile.audio;
    $('pEnc').value = profile.encoder;
    $('pExtra').value = profile.extraArgs || '';
    $('pAdv').open = Boolean(profile.extraArgs);
    setNameError('');
    setExtraError('');
    showPreview(t('prof.computing'));
    schedulePreview(true);
    $('profDlg').showModal();
    $('pName').focus();
}

async function submitProfileForm(event) {
    event.preventDefault();
    const input = P.normalizeProfileInput(formProfile());
    const errors = P.validateProfile(input, { profiles: P.loadProfiles(), ignoreId: editingId });
    setNameError('');
    setExtraError('');
    if (errors.length > 0) {
        const nameErr = errors.find((e) => e.field === 'name');
        const extraErr = errors.find((e) => e.field === 'extraArgs');
        if (nameErr) {
            setNameError(nameErr.message);
            $('pName').focus();
        } else if (extraErr) {
            setExtraError(extraErr.message);
            $('pExtra').focus();
        } else {
            setNameError(errors[0].message);
            $('pName').focus();
        }
        return;
    }

    // Les arguments FFmpeg libres sont validés par le backend (même logique que start_compression).
    // Toute erreur — y compris moteur indisponible — empêche l'enregistrement.
    if (input.extraArgs) {
        try {
            await requestPreview(input);
        } catch (err) {
            setExtraError(errorMessage(err));
            $('pExtra').focus();
            return;
        }
    }

    const result = editingId ? P.updateProfile(editingId, input) : P.createProfile(input);
    if (!result.ok) {
        setNameError(result.errors[0].message);
        $('pName').focus();
        return;
    }
    const savedId = result.profile.id;
    returnFocus = null;
    $('profDlg').close();
    toast(t('prof.saved'));
    // Les boutons ont été re-rendus (profiles:changed) : on redonne le focus au bouton « Modifier » du profil.
    ($('profilesBody')?.querySelector(`[data-pact="edit"][data-id="${savedId}"]`) || $('newProfileBtn'))?.focus();
}

async function handleTableClick(event) {
    const btn = event.target.closest('button[data-pact]');
    if (!btn) return;
    const id = btn.dataset.id;
    const profile = P.getProfileById(id);
    if (!profile) return;

    switch (btn.dataset.pact) {
        case 'edit':
            openProfileDialog(profile, t('prof.dlgEdit'), id, btn);
            break;
        case 'dup':
            openProfileDialog({ ...profile, name: P.suggestCopyName(profile.name) }, t('prof.dlgDup'), null, btn);
            break;
        case 'del': {
            const check = P.canDeleteProfile(id);
            if (!check.ok) {
                toast(check.reason, { error: true });
                return;
            }
            const ok = await confirmDialog({
                title: t('prof.delTitle'),
                message: t('prof.delMessage', { name: profile.name }),
                okLabel: t('common.delete'),
            });
            if (!ok) {
                btn.focus();
                return;
            }
            const res = P.deleteProfile(id);
            if (res.ok) toast(t('prof.deleted'));
            else toast(res.error, { error: true });
            $('newProfileBtn')?.focus();
            break;
        }
        default:
    }
}

export function initProfilesUi() {
    P.loadProfiles(); // déclenche la migration au premier lancement
    renderProfilesTable();
    renderProfileSelect();

    window.addEventListener('profiles:changed', () => {
        renderProfilesTable();
        renderProfileSelect();
    });
    onLanguageChange(() => {
        renderProfilesTable();
        renderProfileSelect();
    });

    $('profileSelect')?.addEventListener('change', (e) => P.setLastUsedProfileId(e.target.value));
    $('manageProfilesBtn')?.addEventListener('click', () => navigate('settings', { focusSelector: '#h-profiles' }));
    $('newProfileBtn')?.addEventListener('click', (e) => {
        openProfileDialog({ name: '', codec: 'h264', maxWidth: 1280, crf: 23, preset: 'fast', audio: 'auto', encoder: 'auto', extraArgs: '' }, t('prof.dlgNew'), null, e.currentTarget);
    });

    const body = $('profilesBody');
    body?.addEventListener('click', handleTableClick);
    body?.addEventListener('change', (e) => {
        if (e.target.name !== 'defprof') return;
        if (P.getProfileById(e.target.value)) {
            // Le dernier profil utilisé passe au défaut AVANT l'événement profiles:changed,
            // pour que le sélecteur de l'écran Compresser se resynchronise immédiatement.
            P.setLastUsedProfileId(e.target.value);
            P.setDefaultProfile(e.target.value);
            toast(t('prof.defaultSet', { name: P.getProfileById(e.target.value).name }));
        }
    });

    $('profForm')?.addEventListener('input', () => {
        setExtraError('');
        schedulePreview();
    });
    $('profForm')?.addEventListener('submit', submitProfileForm);
    $('pCancel')?.addEventListener('click', () => $('profDlg').close());
    $('profDlg')?.addEventListener('close', () => {
        previewSeq++;
        clearTimeout(previewTimer);
        const target = returnFocus;
        returnFocus = null;
        if (target?.isConnected) target.focus();
    });
}

// Écran « Nouveautés » : rendu du contenu grand public de whatsNew.js (CHANGELOG.md reste réservé aux développeurs).
import { $, escapeHtml } from './utils.js';
import { t, getLanguage, onLanguageChange } from './i18n.js';
import { WHATS_NEW } from './whatsNew.js';

export function renderChangelog() {
    const container = $('changelogContainer');
    if (!container) return;

    const lang = getLanguage();
    container.innerHTML = WHATS_NEW.map((release, idx) => {
        const latest = idx === 0 ? `<span class="tag def">${escapeHtml(t('cl.latest'))}</span>` : '';
        const items = release.items
            .map((item) => `<li><span class="entry-icon" aria-hidden="true">${item.icon}</span><span>${escapeHtml(item[lang] ?? item.en)}</span></li>`)
            .join('');
        return `<article class="entry">
            <h2 class="entry-title"><span class="tag ver">v${escapeHtml(release.version)}</span><span class="tag date"><span aria-hidden="true">📅</span> ${escapeHtml(release.date)}</span>${latest}</h2>
            <p class="entry-headline">${escapeHtml(release.title[lang] ?? release.title.en)}</p>
            <ul class="entry-list">${items}</ul>
        </article>`;
    }).join('');
}

onLanguageChange(renderChangelog);

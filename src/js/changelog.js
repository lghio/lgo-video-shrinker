// Rendu de CHANGELOG.md (tableau « | Date | Résumé | ») dans l'écran Changelog.
import { $, escapeHtml } from './utils.js';
import { t, onLanguageChange } from './i18n.js';

let lastMarkdown = null;

function formatInlineMarkdown(rawText) {
    return escapeHtml(rawText)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
}

export function parseChangelog(markdown) {
    const entries = [];
    for (const line of String(markdown || '').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) continue;
        const cells = trimmed.slice(1, -1).split('|').map((c) => c.trim());
        if (cells.length < 2) continue;
        const [dateCol, ...rest] = cells;
        const summaryCol = rest.join('|');
        if (dateCol.toLowerCase() === 'date' || /^[-:\s]+$/.test(dateCol) || /^[-:\s]+$/.test(summaryCol)) continue;
        entries.push({ date: dateCol, summary: summaryCol });
    }
    return entries;
}

export function renderChangelog(markdown) {
    const container = $('changelogContainer');
    if (!container) return;
    lastMarkdown = markdown;

    if (!markdown || typeof markdown !== 'string') {
        container.innerHTML = `<p class="inline-note">${escapeHtml(t('cl.none'))}</p>`;
        return;
    }

    const entries = parseChangelog(markdown);
    if (entries.length === 0) {
        container.innerHTML = `<pre style="white-space:pre-wrap;margin:0">${escapeHtml(markdown)}</pre>`;
        return;
    }

    container.innerHTML = entries.map((entry, idx) => {
        const versionMatch = entry.summary.match(/\bv\d+\.\d+\.\d+\b/);
        const versionTag = versionMatch
            ? `<span class="tag ver">${escapeHtml(versionMatch[0])}</span>`
            : idx === 0 ? `<span class="tag def">${escapeHtml(t('cl.latest'))}</span>` : '';

        const typeMatch = entry.summary.match(/^([a-z]+)(\([^)]+\))?:\s*/i);
        let kindTag = '';
        let body = entry.summary;
        if (typeMatch) {
            kindTag = `<span class="tag kind">${escapeHtml(typeMatch[1].toLowerCase() + (typeMatch[2] || ''))}</span>`;
            body = entry.summary.slice(typeMatch[0].length);
        }
        return `<article class="entry">
            <h2 class="entry-title"><span class="tag date"><span aria-hidden="true">📅</span> ${escapeHtml(entry.date)}</span>${versionTag}${kindTag}</h2>
            <p>${formatInlineMarkdown(body)}</p>
        </article>`;
    }).join('');
}

onLanguageChange(() => { if (lastMarkdown !== null) renderChangelog(lastMarkdown); });

// Routeur d'écrans : un seul <section class="screen"> visible à la fois.
import { $ } from './utils.js';

export const SCREENS = ['compress', 'cut', 'settings', 'updates', 'changelog', 'about'];
let current = 'compress';

export function currentScreen() {
    return current;
}

/**
 * Affiche un écran, met à jour aria-current, remonte <main> et déplace le focus sur le <h1>.
 * @param {string} screen
 * @param {{ focus?: boolean, focusSelector?: string|null }} [options]
 */
export function navigate(screen, { focus = true, focusSelector = null } = {}) {
    if (!SCREENS.includes(screen)) return;
    current = screen;

    document.querySelectorAll('.screen').forEach((el) => {
        el.hidden = el.id !== `screen-${screen}`;
    });
    document.querySelectorAll('.nav-btn[data-screen]').forEach((btn) => {
        if (btn.dataset.screen === screen) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
    });

    const main = $('main');
    if (main) main.scrollTop = 0;

    window.dispatchEvent(new CustomEvent('router:changed', { detail: { screen } }));

    if (focus) {
        const target = (focusSelector && document.querySelector(focusSelector))
            || document.querySelector(`#screen-${screen} h1`)
            || main;
        if (target) {
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
            if (focusSelector && target !== main) target.scrollIntoView({ block: 'start' });
        }
    }
}

export function initRouter() {
    document.querySelectorAll('.nav-btn[data-screen]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(btn.dataset.screen));
    });
    // Écran initial = « Compresser mes vidéos », sans voler le focus au démarrage.
    navigate('compress', { focus: false });
}

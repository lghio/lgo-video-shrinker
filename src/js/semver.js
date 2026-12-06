// Comparaison de versions SemVer (v2.0.0, 2.1.0-beta.1…). Sans dépendance DOM.

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * @param {string} value
 * @returns {{ major: number, minor: number, patch: number, pre: string[] } | null}
 */
export function parseSemver(value) {
    const match = SEMVER_RE.exec(String(value ?? '').trim());
    if (!match) return null;
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: Number(match[3]),
        pre: match[4] ? match[4].split('.') : [],
    };
}

function comparePrerelease(a, b) {
    // Une version sans suffixe est plus récente qu'une pré-version.
    if (a.length === 0 && b.length === 0) return 0;
    if (a.length === 0) return 1;
    if (b.length === 0) return -1;
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
        if (a[i] === undefined) return -1;
        if (b[i] === undefined) return 1;
        const numA = /^\d+$/.test(a[i]);
        const numB = /^\d+$/.test(b[i]);
        if (numA && numB) {
            const diff = Number(a[i]) - Number(b[i]);
            if (diff !== 0) return diff < 0 ? -1 : 1;
        } else if (numA !== numB) {
            return numA ? -1 : 1;
        } else if (a[i] !== b[i]) {
            return a[i] < b[i] ? -1 : 1;
        }
    }
    return 0;
}

/**
 * @returns {-1|0|1|null} -1 si a < b, 0 si égales, 1 si a > b, null si l'une est invalide
 */
export function compareSemver(a, b) {
    const pa = parseSemver(a);
    const pb = parseSemver(b);
    if (!pa || !pb) return null;
    for (const key of ['major', 'minor', 'patch']) {
        if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1;
    }
    return comparePrerelease(pa.pre, pb.pre);
}

export function isNewerVersion(candidate, installed) {
    return compareSemver(candidate, installed) === 1;
}

// Pure URL-pattern matching helpers. No chrome.* APIs here so it can be
// unit-tested with node and shared between the service worker and the popup.

export function normalizePattern(raw) {
  let p = String(raw ?? '').trim();
  if (!p || p.startsWith('#') || p.startsWith('//')) return null;
  p = p.replace(/\s+/g, '');
  if (/^[a-z*][a-z0-9+.-]*:\/\//i.test(p)) return p;
  return '*://' + p;
}

export function matchUrl(pattern, urlString) {
  const pat = normalizePattern(pattern);
  if (!pat) return false;

  let u;
  try {
    u = new URL(String(urlString));
  } catch {
    return false;
  }

  let scheme;
  let rest;
  const i = pat.indexOf('://');
  if (i >= 0) {
    scheme = pat.slice(0, i).toLowerCase();
    rest = pat.slice(i + 3);
  } else {
    scheme = '*';
    rest = pat;
  }

  const slash = rest.indexOf('/');
  let hostPart;
  let pathPart;
  if (slash === -1) {
    hostPart = rest;
    pathPart = '*';
  } else {
    hostPart = rest.slice(0, slash);
    pathPart = rest.slice(slash);
  }

  if (scheme !== '*' && scheme !== u.protocol.replace(':', '').toLowerCase()) return false;

  // Ports are ignored (same as Chrome match patterns).
  if (!hostMatches(hostPart.split(':')[0].toLowerCase(), u.hostname.toLowerCase())) return false;

  const fullPath = u.pathname + (u.search || '');
  return globMatches(pathPart, fullPath);
}

function hostMatches(patternHost, actualHost) {
  if (!patternHost || patternHost === '*') return true;
  if (patternHost.startsWith('*.')) {
    const base = patternHost.slice(2);
    return actualHost === base || actualHost.endsWith('.' + base);
  }
  // Bare host matches itself and any subdomain.
  return actualHost === patternHost || actualHost.endsWith('.' + patternHost);
}

function globMatches(glob, str) {
  let out = '';
  for (const ch of glob) {
    if (ch === '*') out += '[\\s\\S]*';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  try {
    return new RegExp('^' + out + '$').test(str);
  } catch {
    return false;
  }
}

export function collectForUrl(profiles, url) {
  const css = [];
  const js = [];
  const matchedIds = [];
  for (const p of Array.isArray(profiles) ? profiles : []) {
    if (!p || p.enabled === false) continue;
    if (!(p.patterns || []).some((pt) => matchUrl(pt, url))) continue;
    matchedIds.push(p.id);
    for (const e of p.entries || []) {
      if (!e || e.enabled === false || !String(e.code || '').trim()) continue;
      (e.type === 'css' ? css : js).push(String(e.code));
    }
  }
  return { css, js, matchedIds };
}

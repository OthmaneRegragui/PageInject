import assert from 'node:assert/strict';
import { matchUrl, normalizePattern, collectForUrl } from '../shared/match.js';

const t = (pat, url, expected) =>
  assert.equal(matchUrl(pat, url), expected, `pattern=${pat} url=${url}`);

// bare domain -> domain + subdomains
t('domain.com', 'https://domain.com/', true);
t('domain.com', 'https://sub.domain.com/a', true);
t('domain.com', 'https://deep.sub.domain.com/x', true);
t('domain.com', 'https://notdomain.com/', false);
t('domain.com', 'https://evil.com/?ref=domain.com', false);

// scheme handling
t('https://domain.com', 'http://domain.com/', false);
t('http://domain.com', 'http://domain.com/', true);
t('*://domain.com/*', 'ftp://domain.com/', true);

// path globs
t('https://domain.com/users/*', 'https://domain.com/users/42', true);
t('https://domain.com/users/*', 'https://domain.com/users/42/profile', true);
t('https://domain.com/users/*', 'https://domain.com/users?q=1', false);
t('https://domain.com/users/*', 'https://other.com/users/1', false);
t('example.com/login', 'https://example.com/login', true);
t('example.com/login', 'https://example.com/login/step2', false);

// query strings are part of the path
t('example.com/search?q=a*', 'https://example.com/search?q=a&b=c', true);
t('example.com/search?q=a', 'https://example.com/search?q=a', true);
t('example.com/search?q=a', 'https://example.com/search?q=b', false);

// wildcard subdomains
t('*.example.com', 'https://example.com/', true);
t('*.example.com', 'https://a.b.example.com/', true);
t('*.example.com', 'https://badexample.com/', false);

// catch-alls
t('*', 'https://anything.example/page?x=1', true);
t('*://*/*', 'http://x.y/', true);

// comments / blanks never match
t('# note', 'https://x/', false);
t('', 'https://x/', false);

// ports ignored
t('localhost:3000/app/*', 'http://localhost:3000/app/main', true);
t('domain.com', 'https://domain.com:8443/x', true);

// file scheme
t('file:///*', 'file:///home/user/index.html', true);
t('file:///*', 'https://example.com/', false);

// normalizePattern
assert.equal(normalizePattern('  domain.com  '), '*://domain.com');
assert.equal(normalizePattern('# hi'), null);
assert.equal(normalizePattern('https://a.b/c'), 'https://a.b/c');

// collectForUrl
const profiles = [
  {
    id: 'p1',
    enabled: true,
    patterns: ['example.com'],
    entries: [
      { type: 'css', enabled: true, code: 'body{}' },
      { type: 'js', enabled: false, code: 'x()' },
    ],
  },
  {
    id: 'p2',
    enabled: false,
    patterns: ['*'],
    entries: [{ type: 'js', enabled: true, code: 'y()' }],
  },
];
const r = collectForUrl(profiles, 'https://example.com/a');
assert.deepEqual(r.matchedIds, ['p1']);
assert.deepEqual(r.css, ['body{}']);
assert.deepEqual(r.js, []);

console.log('All match tests passed.');

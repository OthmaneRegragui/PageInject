import { collectForUrl } from './shared/match.js';

// Runs inside the page (MAIN world). Must stay self-contained.
function runUserJS(code) {
  try {
    (new Function(code))();
    return;
  } catch (e) {
    console.warn('[PageInject] Function constructor blocked, falling back to <script> tag:', e && e.message);
  }
  try {
    const s = document.createElement('script');
    s.textContent = code;
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  } catch (err) {
    console.error('[PageInject] Failed to run snippet:', err);
  }
}

const PANEL_URL = chrome.runtime.getURL('popup/popup.html#tab');

// "Pin" mode badge. Routing always goes through the default popup: when
// pinned, the popup hands off to a detached stay-open window on open.
async function syncActionBehavior() {
  try {
    const { ui = {} } = await chrome.storage.local.get('ui');
    const pinned = !!ui.keepOpen;
    if (pinned) {
      await chrome.action.setBadgeBackgroundColor({ color: '#7c5cff' });
      await chrome.action.setBadgeText({ text: 'PIN' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (e) {
    console.warn('[PageInject] syncActionBehavior:', e);
  }
}

async function openPanelWindow() {
  try {
    const tabs = await chrome.tabs.query({});
    const existing = tabs.find((t) => t.url && t.url.startsWith(PANEL_URL));
    if (existing) {
      await chrome.tabs.update(existing.id, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
      return;
    }
    await chrome.windows.create({
      url: PANEL_URL,
      type: 'popup',
      width: 460,
      height: 680,
    });
  } catch (e) {
    console.warn('[PageInject] panel window:', e);
  }
}

// Popups get destroyed the moment they lose focus, so the popup delegates
// panel opening to the worker instead of doing it itself.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'open-panel') openPanelWindow();
});

chrome.runtime.onStartup.addListener(syncActionBehavior);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.ui) syncActionBehavior();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return; // page finished loading
  const url = changeInfo.url || (tab && tab.url);
  if (!url || !/^(https?|file):/i.test(url)) return;
  applyToTab(tabId, url);
});

async function applyToTab(tabId, url) {
  let profiles;
  try {
    ({ profiles = [] } = await chrome.storage.local.get('profiles'));
  } catch {
    return;
  }

  const { css, js } = collectForUrl(profiles, url);
  if (!css.length && !js.length) return;

  if (css.length) {
    chrome.scripting
      .insertCSS({ target: { tabId }, css: css.join('\n\n') })
      .catch((err) => console.warn('[PageInject] insertCSS:', err && err.message));
  }

  for (const code of js) {
    chrome.scripting
      .executeScript({ target: { tabId }, world: 'MAIN', func: runUserJS, args: [code] })
      .catch((err) => console.warn('[PageInject] executeScript:', err && err.message));
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  syncActionBehavior();
  if (details.reason !== 'install') return;
  try {
    const { profiles } = await chrome.storage.local.get('profiles');
    if (Array.isArray(profiles) && profiles.length) return;
    await chrome.storage.local.set({ profiles: [demoProfile()] });
  } catch (e) {
    console.warn('[PageInject]', e);
  }
});

function demoProfile() {
  return {
    id: crypto.randomUUID(),
    name: 'Example (disabled)',
    enabled: false,
    patterns: ['example.com'],
    entries: [
      {
        id: crypto.randomUUID(),
        type: 'css',
        enabled: true,
        code: '/* Runs on example.com after load */\nbody { outline: 3px solid hotpink; }',
      },
      {
        id: crypto.randomUUID(),
        type: 'js',
        enabled: true,
        code: "// Runs in the page context after load\nconsole.log('[PageInject] hello from example.com');",
      },
    ],
  };
}

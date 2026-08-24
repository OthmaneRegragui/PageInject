<div align="center">

  <img src="icons/icon.svg" width="96" alt="PageInject logo" />

  # PageInject

  **Inject custom CSS & JS into any page — right after it loads.**

  Organize snippets into profiles, target them with URL rules, keep the panel
  pinned while you work. Data persists across sessions.

  [![Manifest](https://img.shields.io/badge/manifest-v3-4f8cff)](manifest.json)
  [![Version](https://img.shields.io/badge/version-1.0.0-3ecf8e)](manifest.json)
  [![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
  [![Browsers](https://img.shields.io/badge/browser-any%20Chromium-7c5cff)](#install)
  [![Tests](https://img.shields.io/badge/tests-passing-3ecf8e)](#development)

</div>

---

## Features

| | |
| --- | --- |
| **Profiles** | Bundles of CSS/JS snippets, each independently toggleable |
| **Auto-apply** | Injected when a page finishes loading (`status: complete`) |
| **URL rules** | Domains, subdomains, exact pages, path globs — one per line |
| **Persistent** | Everything lives in `chrome.storage.local`; editor drafts survive closing the popup |
| **Pin panel** | Toolbar click opens a detached window that stays open while you use the page |
| **Main world JS** | Scripts run in the page context (access to `window`, page globals) |
| **Collapsible snippets** | Keep long codebases tidy inside the editor |
| **Import / export** | Profiles travel as JSON files; importing always asks for confirmation first. Search profiles by name, rules or code, select multiple for bulk export/delete, or export a single profile from its card |
| **XPath picker** | Hover any element to highlight it, click to copy its XPath — the page never receives the click |

## Install

1. Open `chrome://extensions` (or your browser's equivalent: `edge://extensions`, `brave://extensions`, …)
2. Enable **Developer mode**
3. Click **Load unpacked** and select this folder

Works on any Chromium browser — Chrome, Edge, Brave, Opera, Vivaldi and friends (Manifest V3, Chrome ≥ 102).

### Private / incognito windows

The extension uses `spanning` incognito mode: one shared storage, so profiles you save in normal windows are also applied in private tabs — nothing extra to configure per-window.

One-time setup (browsers require this for security): `chrome://extensions` → **PageInject** → **Details** → enable **Allow in Incognito**. Without it, injection and the XPath picker can't touch private tabs.

## Usage

1. Click the toolbar icon → **+ New Profile** (or **New for this site** to pre-fill rules)
2. Add URL patterns and CSS / JS snippets
3. Toggle the profile on — it applies automatically on every matching page load
4. Optional: hit **Pin** so the panel stays open in its own window while you browse
5. **Pick XPath**: hover elements on the page (they get a highlight border), click one to copy its XPath to the clipboard — the page's own click handlers are suppressed, and the sniper returns to normal mode after the pick (`Esc` cancels)

## URL pattern syntax

One pattern per line. Scheme (`https://`) is optional; ports are ignored; lines starting with `#` are comments.

| Pattern | Matches |
| --- | --- |
| `example.com` | The domain **and all subdomains**, any scheme |
| `*.example.com` | All subdomains (and apex) of example.com |
| `https://example.com` | Whole site, https only |
| `domain.com/users/*` | Any path starting with `/users/` |
| `https://example.com/login` | Exactly that path |
| `example.com/search?q=a*` | Paths including query strings (`*` wildcard) |
| `*` | Every site |

> Path matching includes the query string and is case-sensitive.

## How injection works

On every completed navigation, the service worker collects all enabled snippets from profiles whose patterns match the tab URL:

- CSS is applied with [`chrome.scripting.insertCSS`](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- JS runs with [`chrome.scripting.executeScript`](https://developer.chrome.com/docs/extensions/reference/api/scripting) in the `"MAIN"` world after load; if a page's CSP blocks the `Function` constructor it falls back to a `<script>` tag
- Multiple matching profiles apply in list order

## Project layout

```
background.js      service worker: URL matching + injection + panel window
shared/match.js    pure pattern-matching logic (shared + unit-tested)
popup/             UI: profile list + editor (vanilla JS, no build step)
icons/             icon.svg source + rendered PNGs for the manifest
test/              node unit tests for match.js
```

## Development

No build step, no dependencies. Edit and reload the extension.

```sh
node test/match.test.mjs   # run pattern-matching unit tests
```

Regenerate PNG icons after editing `icons/icon.svg`:

```sh
for s in 16 32 48 128; do magick -background none icons/icon.svg -resize ${s}x${s} icons/icon${s}.png; done
```

## License

Licensed under the [Apache License 2.0](LICENSE).

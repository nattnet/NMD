# Privacy

Natt's Markdown Desk (NMD) collects nothing and sends nothing anywhere. It has no account, no
analytics and no server. Everything it keeps stays on your own computer.

## What NMD keeps, and where

| What | Where it is kept |
| --- | --- |
| Your documents and settings | The browser's local storage for NMD (`chrome.storage.local`, or `localStorage` for the single-file version) |
| The theme chosen in the `.md` reader | `chrome.storage.local` |
| Links to files you opened, so ⌘S can save back into them | The browser's local database (IndexedDB), on your computer |
| Which tab the editor is open in | `chrome.storage.session`, cleared when the browser closes |

Removing the extension, or clearing the browser's site data for the single-file version, deletes
all of it.

## Permissions the extension asks for

| Permission | Why |
| --- | --- |
| `storage` and `unlimitedStorage` | To keep your documents and settings on your computer, without a size limit for long documents |
| `contextMenus` | To add "Open Natt's Markdown Desk" to the right-click menu |
| Runs on `file:///*` pages | To show `.md` files on your computer as formatted pages. Chrome only lets it do this after you turn on **Allow access to file URLs** for the extension |

## No network

The editor page is not allowed to connect to the internet (its content security policy sets
`connect-src 'none'`). NMD loads no code, fonts or data from the web.

**One exception:** if your own document contains an image that points to a web address, the browser
loads that image from that address, as any Markdown viewer would.

# NMD — Natt's Markdown Desk

An offline Markdown reader and editor for Chrome. Plain Markdown on one side, the formatted page on the other.

![Natt's Markdown Desk, light theme](docs/screenshots/app-light.png)

**Try it in your browser:** https://nattnet.github.io/NMD/

## What it does

- Live side-by-side preview, with scrolling kept level line by line
- Opens `.md` files on your computer as a formatted page
- Saves back into the file you opened, keeping its line-break style
- GitHub-style tables, task lists, footnotes and call-out boxes
- Maths (KaTeX) and diagrams (Mermaid); diagrams can be saved as pictures
- Export to HTML, Word and PDF
- Works offline; collects nothing and sends nothing anywhere

## Two ways to use it

| | What you get | How |
| --- | --- | --- |
| **In the browser** | The editor, with no install | Open https://nattnet.github.io/NMD/, or download the `.html` file from [Releases](https://github.com/nattnet/NMD/releases) and double-click it |
| **Chrome extension** | The editor, plus `.md` files on your computer shown as formatted pages | See below |

## Install the Chrome extension

1. Download `natts-markdown-desk-extension-<version>.zip` from [Releases](https://github.com/nattnet/NMD/releases) and unzip it.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder.
4. Click **Details** on Natt's Markdown Desk and turn on **Allow access to file URLs**.
   Without this, NMD cannot show files from your computer.
5. Pin it from the puzzle-piece menu. Clicking the icon opens the editor.

To open `.md` files with it by double-clicking, set Chrome as the app for `.md` files (on a Mac:
select a `.md` file, press ⌘I, choose Google Chrome under **Open with**, then **Change All…**).

## How it works

- **Opening a `.md` file in Chrome** shows it as a formatted page, with **Edit**, **Copy**, **Print**,
  **Raw** and **Dark** buttons. The page is for reading; reload the tab if the file changes.
- **The editor** opens from the toolbar icon. To edit a file and save it back, press ⌘O, choose the
  file, then ⌘S. (**Edit** on a formatted page copies the text into the editor instead, so ⌘S there
  asks where to save.)

## Working with a file

- **Open:** ⌘O, or drop a `.md` file on the window.
- **Save:** ⌘S writes into the file you opened. A label by the title gives its name and says
  "saved to file" or "not saved to file". The link to the file is remembered for next time.
- **Line breaks:** NMD notices how the file is written and keeps it that way when saving, including
  the marker some Windows editors put at the start of a file. The status bar shows it, for example
  `UTF-8 · CRLF · BOM`. A file with more than one style is saved in its most common style, and the
  status bar says so (`mixed → …`).
- **Changes from elsewhere:** if another program changes the file while it is open, NMD updates by
  itself when you have no edits. If you do, a bar offers **Reload from file** or **Keep my version**.
- **Scrolling:** in Split view both sides follow each other line by line. Click a paragraph on the
  right to put the cursor on its line on the left.
- **Diagrams:** each diagram has **Copy** (the Mermaid source) and **Save PNG**.
- **Task boxes:** tick a box on the right and `[ ]` becomes `[x]` in the Markdown. ⌘Z takes the tick back.
- **Word count:** English words are counted exactly. Thai is written without spaces between words,
  so Thai words are an estimate and are shown with `≈`. The character count excludes spaces.
- **Header blocks:** a file that starts with a block between `---` lines (title, tags, date) shows
  that block as a small labelled box.
- **Other notations:** `==highlighted==`, emoji codes such as `:rocket:`, and maths written as
  `\( x \)` or `\[ x \]`.
- **Link safety:** a link in the preview always opens in a new tab, so NMD stays where it is.

## Keyboard shortcuts (Ctrl instead of ⌘ on Windows)

| Action | Keys |
| --- | --- |
| Save / Open / Print | ⌘S / ⌘O / ⌘P |
| Bold / Italic / Link | ⌘B / ⌘I / ⌘K |
| Inline code / Code block | ⌘E / ⌘⇧E |
| Indent / Outdent | Tab / ⇧Tab |
| Shortcut list | ⌘/ |
| Close a menu, panel or dialog | Esc |

## Privacy

NMD collects nothing and sends nothing anywhere. Your documents stay on your computer.
See [PRIVACY.md](PRIVACY.md) for what is kept, where, and why each permission is needed.

## Known limits

- The Word export is Word-compatible HTML saved as `.doc`. Maths and diagrams carry over imperfectly,
  so use Save as PDF for anything that matters.
- Saving back into the original file needs Chrome's permission, which it asks for the first time.
  If a file could not be linked (for example it came from a program that hands over only a copy),
  ⌘S asks where to save, or downloads a copy.
- NMD reads UTF-8 files and UTF-16 files. A file in another encoding (for example TIS-620) may show
  wrong characters. NMD then says so and refuses to save that file back, because saving would
  damage it; use Export to save a copy instead.
- A very long document (thousands of lines) takes a moment longer to keep the two sides in step.
- The browser version keeps its documents in the browser's storage, separately from the extension.
  Opened from disk, every copy of the `.html` file sees the same documents; opened at
  https://nattnet.github.io/NMD/, they belong to that address. Clearing the browser's data removes them.
- The fonts are not bundled. Where IBM Plex Sans Thai, Sarabun and Anuphan are not installed, the
  computer's own fonts are used instead.
- The reader shows a file as it was when the page loaded. Reload the tab after editing the file elsewhere.

## Build from source

Needs Node.js 20 or later.

```bash
npm install
npm run build     # makes extension/ and dist/natts-markdown-desk.html
npm test          # unit tests
npm run verify    # file checks plus a real headless Chrome run (needs Google Chrome)
npm run package   # makes the release files in release/
```

After changing the logo in `src/assets/icon.svg`, run `npm run icons` (macOS, needs Google Chrome)
to redraw the icon images.

## Licence

MIT — see [LICENSE](LICENSE). NMD includes open-source software listed, with licences, in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The logo and icons are from
[Tabler Icons](https://tabler.io/icons) (MIT).

Inspired by [markdownlivepreview.dev](https://markdownlivepreview.dev).

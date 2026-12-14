# Welcome to Natt's Markdown Desk

A quiet place to write Markdown — entirely on this machine. No account, no upload, no network.

> **Local first.** Your words live in Chrome's extension storage. Nothing leaves this computer.

## What this editor does

| Capability | How | Notes |
| --- | --- | --- |
| Live preview | Type on the left | Renders as you go |
| GitHub Markdown | Tables, tasks, footnotes | GFM, sanitised |
| Math | `$E = mc^2$` | KaTeX, inline and display |
| Diagrams | ` ```mermaid ` fences | Flowcharts, sequences |
| Code | Fenced blocks | Syntax highlighting + copy |
| Export | Export menu | Markdown, HTML, Word, PDF |
| Offline | Always | Zero network requests |

### A small checklist

- [x] Open the extension
- [x] Write something
- [ ] Drag a `.md` file onto this window
- [ ] Print to PDF with `⌘P`

## The writing surface

Markdown is plain text, so it stays portable forever. This editor keeps the source honest: no hidden
rich-text state, no proprietary format. What you see in the editor *is* the file.

1. Start with a heading
2. Build the argument
3. Add a table when prose gets clumsy

Nested lists work too:

- Editing
  - Split, write, or read mode
  - Draggable divider
  - Outline navigation
- Reading
  - Local `.md` files render like GitHub
  - Dark and light themes

## Math, rendered locally

Inline math sits in a sentence: the mass–energy relation is $E = mc^2$, and the golden ratio is
$\varphi = \tfrac{1+\sqrt{5}}{2}$.

Display math gets room to breathe:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

## A diagram in plain text

```mermaid
flowchart LR
  A[Write Markdown] --> B{Preview}
  B -->|GFM| C[Tables & tasks]
  B -->|KaTeX| D[Math]
  B -->|Mermaid| E[Diagrams]
  C --> F[Export]
  D --> F
  E --> F
```

## Code that stays readable

```js
export function debounce(fn, wait = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}
```

A shell one-liner: `git log --oneline -n 10`.

## Details worth knowing

- **Autosave** is debounced and local.
- **Files** can be opened, edited, and saved back when Chrome allows it.
- **The reader** turns any local `.md` file into a formatted page — enable *Allow access to file URLs*
  for the extension in `chrome://extensions`.
- **Footnotes** are supported, like this one.[^1]

---

Footnotes live at the bottom, quietly.

[^1]: This is a footnote. Click the arrow to return.

# Selftest heading

A paragraph with **bold**, *italic*, ~~strikethrough~~, `inline code`, and a [link](https://example.com).

## Table

| Left | Center | Right |
| :--- | :----: | ----: |
| one | two | three |
| four | five | six |

## Tasks

- [x] checked item
- [ ] unchecked item

## Footnote

A statement with a footnote.[^n]

[^n]: The footnote body.

## Math

Inline $E = mc^2$ and display:

$$
\frac{a}{b} = \sqrt{c}
$$

## Code

```javascript
const answer = 42;
console.log(answer);
```

## Diagram

```mermaid
flowchart LR
  A[Start] --> B{Choice}
  B -->|Yes| C[Done]
  B -->|No| A
```

## Sanitisation probes

<img src="x" onerror="window.__XSS = 1">

<a href="javascript:window.__XSS = 2">bad link</a>

<script>window.__XSS = 3</script>

<iframe src="https://example.com"></iframe>

/* Evaluated in the app page (…/app.html?selftest=features) by verify.mjs.
 * Regression checks for defects found in the bug hunt of 14 December 2026. */
(async () => {
  const T = window.__MDLIVE_TEST__;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  const ed = $('#editor');
  const out = {};
  const type = () => ed.dispatchEvent(new Event('input', { bubbles: true }));
  const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const section = async (name, fn) => {
    try {
      await fn();
    } catch (error) {
      out[name + 'Error'] = String(error && error.message ? error.message : error);
    }
  };
  const listTitles = async () => {
    $('#btn-docs').click();
    await wait(250);
    const titles = [...document.querySelectorAll('.doc-item-title')].map((n) => n.textContent);
    escape();
    await wait(120);
    return titles;
  };

  await section('tickUndo', async () => {
    ed.value = 'Intro\n\n- [ ] a task';
    type();
    await wait(500);
    const box = $('#preview input.task-list-item-checkbox');
    box.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await wait(500);
    const afterTick = ed.value;
    ed.focus();
    document.execCommand('undo');
    await wait(400);
    out.tickCanBeUndone = afterTick.includes('- [x]') && ed.value.includes('- [ ]');
  });

  await section('utf16', async () => {
    const text = '# รายงาน\n\nHello from a UTF-16 file.\n';
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      bytes[2 + i * 2] = code & 255;
      bytes[3 + i * 2] = code >> 8;
    }
    await T.loadFile(new File([bytes], 'utf16.md'));
    await wait(400);
    out.utf16ReadsCorrectly = ed.value === text && $('#file-format').textContent === 'UTF-16 · LF';
  });

  await section('stats', async () => {
    ed.value = 'ภาษาไทยเป็นภาษาที่สวยงามและไม่มีการเว้นวรรคระหว่างคำ การนับคำจึงเป็นไปได้ยาก\n\nThis is an English sentence with nine words in it.';
    type();
    await wait(400);
    const thai = { words: $('#wc-words').textContent, chars: $('#wc-chars').textContent };
    out.thaiWordsAreEstimated = /^≈ \d+ words$/.test(thai.words) && Number(thai.words.replace(/\D/g, '')) >= 20;
    out.charactersAreCounted = /^\d+ characters$/.test(thai.chars);
    ed.value = 'one two three';
    type();
    await wait(400);
    out.englishWordsExact = $('#wc-words').textContent === '3 words';
    ed.value = '   \n\n  ';
    type();
    await wait(400);
    out.emptyDocument = $('#wc-words').textContent === '0 words' && $('#read-time').textContent === '0 min read';
  });

  await section('blankTitle', async () => {
    $('#doc-title').value = '   ';
    $('#doc-title').dispatchEvent(new Event('input', { bubbles: true }));
    await wait(700);
    $('#doc-title').dispatchEvent(new Event('blur'));
    out.blankTitleBecomesUntitled = $('#doc-title').value === 'Untitled' && (await listTitles()).includes('Untitled');
  });

  await section('diagrams', async () => {
    const one = (n) => 'flowchart TD\n' + Array.from({ length: 7 }, (_, i) => `  N${n}${i}[Node ${n}${i}] --> N${n}${i + 1}`).join('\n');
    ed.value = Array.from({ length: 6 }, (_, i) => `## Diagram ${i}\n\n\`\`\`mermaid\n${one(i)}\n\`\`\`\n`).join('\n');
    type();
    const allThere = () => $('#preview .mermaid-diagram svg') && document.querySelectorAll('#preview .mermaid-diagram svg').length === 6;
    const started = performance.now();
    while (!allThere() && performance.now() - started < 20000) await wait(20);
    await wait(400);
    const ready = allThere();
    ed.value += '\nan edit'; // typing must not make the finished diagrams disappear and be drawn again
    type();
    let blinkFree = true;
    const until = performance.now() + 1500;
    while (performance.now() < until) {
      await wait(5);
      if (!allThere()) blinkFree = false;
    }
    out.diagramsDoNotBlinkWhileTyping = ready && blinkFree;
  });

  await section('editTwice', async () => {
    const before = (await listTitles()).filter((t) => t === 'Twice').length;
    for (let i = 0; i < 2; i += 1) {
      await chrome.storage.local.set({ 'mdlive.pending': { title: 'Twice', content: '# Twice\n\nsame text', mode: 'split' } });
      await T.consumePending();
      await wait(500);
    }
    const after = (await listTitles()).filter((t) => t === 'Twice').length;
    out.editTwiceMakesOneCopy = after - before === 1;
  });

  await section('rawLink', async () => {
    // last: unless NMD handles the click, it would navigate this tab away
    ed.value = '[md](https://example.com/a)\n\n<a href="https://example.com/b">raw html link</a>\n';
    type();
    await wait(400);
    const opened = [];
    window.open = (...args) => {
      opened.push(args);
      return null;
    };
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    $('#preview a[href="https://example.com/b"]').dispatchEvent(click);
    out.rawLinkStaysInNmd = click.defaultPrevented;
    out.rawLinkOpensSafely = opened.length === 1 && opened[0][0] === 'https://example.com/b' && /noopener/.test(opened[0][2]);
  });

  // leave a normal document open for the checks that follow
  ed.value = '# Ready\n\nA document with a heading.';
  type();
  await wait(500);

  return out;
})()

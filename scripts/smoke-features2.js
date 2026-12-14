/* Evaluated in the app page (…/app.html?selftest=features) by verify.mjs / run-smoke.mjs.
 * 1) a Windows-style file keeps its line breaks and BOM through open → edit → ⌘S
 * 2) task boxes can be ticked on the formatted side
 * 3) a diagram can be saved as a PNG picture */
(async () => {
  const T = window.__MDLIVE_TEST__;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  const ed = $('#editor');
  const out = {};
  const section = async (name, fn) => {
    try {
      await fn();
    } catch (error) {
      out[name + 'Error'] = String(error && error.message ? error.message : error);
    }
  };
  const clickSave = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true }));
  const type = () => ed.dispatchEvent(new Event('input', { bubbles: true }));
  const raw = async (handle) => {
    const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes); // keeps the BOM visible
    return {
      bom: text.charCodeAt(0) === 0xfeff,
      crlf: (text.match(/\r\n/g) || []).length,
      lf: (text.match(/(?<!\r)\n/g) || []).length,
      cr: (text.match(/\r(?!\n)/g) || []).length,
      text,
    };
  };

  await section('lineEndings', async () => {
    const enc = new TextEncoder();
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('windows-notes.md', { create: true });
    let w = await handle.createWritable();
    await w.write(enc.encode('\uFEFF# Windows notes\r\n\r\nFirst line.\r\nSecond line.\r\n'));
    await w.close();

    // what Chrome does on its own — the suspected cause
    const ta = document.createElement('textarea');
    ta.value = 'a\r\nb';
    out.textareaDropsCR = !ta.value.includes('\r');
    out.fileTextKeepsCR = (await (await handle.getFile()).text()).includes('\r');

    await T.loadFile(await handle.getFile(), handle);
    await wait(300);
    out.formatLabel = $('#file-format') ? $('#file-format').textContent : '(no indicator)';

    ed.value = ed.value.replace('Second line.', 'Second line, edited.');
    type();
    await wait(100);
    clickSave();
    await wait(800);
    const saved = await raw(handle);
    out.saved = { bom: saved.bom, crlf: saved.crlf, lf: saved.lf, cr: saved.cr };
    out.lineEndingsKept = saved.bom && saved.crlf === 4 && saved.lf === 0 && saved.cr === 0 && saved.text.includes('Second line, edited.');

    // another program rewrites the file in Mac style → the indicator follows, and the next save uses it
    await wait(1100);
    w = await handle.createWritable();
    await w.write('# Windows notes\n\nRewritten elsewhere.\n');
    await w.close();
    await T.checkLinkedFile();
    await wait(300);
    out.formatAfterOutsideChange = $('#file-format').textContent;
    ed.value = ed.value.replace('Rewritten elsewhere.', 'Rewritten elsewhere, then edited here.');
    type();
    await wait(100);
    clickSave();
    await wait(800);
    const saved2 = await raw(handle);
    out.savedAfterChange = { bom: saved2.bom, crlf: saved2.crlf, lf: saved2.lf };
    out.followsNewStyle = !saved2.bom && saved2.crlf === 0 && saved2.lf === 3;
  });

  await section('tasks', async () => {
    // an earlier page may have left NMD in Read mode (it remembers the last mode); these checks need both sides
    document.querySelector('#mode-switch [data-mode="split"]').click();
    await wait(150);
    out.modeForTaskChecks = document.body.dataset.mode;
    ed.value = '# Plan\n\n- [ ] first\n- [ ] second\n  - [x] nested\n- [ ] third\n\nClosing text.\n';
    type();
    await wait(500);
    let boxes = [...document.querySelectorAll('#preview input.task-list-item-checkbox')];
    out.boxesEnabled = boxes.length === 4 && boxes.every((b) => !b.disabled);

    const mouseClick = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    const keyClick = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 })); // as Space on a focused box

    const nameOf = () => document.activeElement.id || document.activeElement.tagName;
    out.focusBeforeFocusCall = nameOf();
    ed.focus();
    out.focusAfterFocusCall = nameOf();
    ed.setSelectionRange(ed.value.length, ed.value.length); // typing position must not move
    out.focusBeforeClick = `${document.activeElement.id || document.activeElement.tagName} hasFocus=${document.hasFocus()} editorShown=${ed.offsetParent !== null} mode=${document.body.dataset.mode}`;
    mouseClick(boxes[1]);
    out.focusRightAfterClick = nameOf();
    const focusNow = () => (document.activeElement.id || document.activeElement.tagName) + (document.visibilityState === 'hidden' ? ' (tab in background)' : '');
    let focusLog = [];
    for (let i = 0; i < 20; i += 1) {
      await wait(100);
      focusLog.push(focusNow());
      if (document.querySelector('#preview li[data-line="3"] input')?.checked) break;
    }
    await wait(250);
    focusLog.push(focusNow());
    out.focusLog = focusLog.join(' > ');
    if (document.activeElement !== ed) {
      ed.focus();
      out.focusByHandAfterwards = focusNow();
    }
    out.secondTicked = /^- \[x\] second$/m.test(ed.value);
    out.caretUnmoved = ed.selectionStart === ed.value.length;
    out.mouseClickReturnsToTyping = document.activeElement === ed;
    out.focusAfterMouseClick = (document.activeElement.id || document.activeElement.tagName) + (document.visibilityState === 'hidden' ? ' (tab in background)' : '');
    const second = document.querySelector('#preview li[data-line="3"] input');
    out.previewShowsTick = !!(second && second.checked);

    const nested = document.querySelector('#preview li[data-line="4"] input');
    nested.focus();
    keyClick(nested);
    await wait(500);
    out.nestedUnticked = /^  - \[ \] nested$/m.test(ed.value);
    out.keyboardKeepsFocusOnBox = document.activeElement === document.querySelector('#preview li[data-line="4"] input');

    boxes = [...document.querySelectorAll('#preview input.task-list-item-checkbox')];
    mouseClick(boxes[1]); // back to [ ]
    await wait(500);
    out.secondUnticked = /^- \[ \] second$/m.test(ed.value);
    out.othersUntouched = /^- \[ \] first$/m.test(ed.value) && /^- \[ \] third$/m.test(ed.value);
    out.badgeShowsNotSaved = $('#file-link').hidden || $('#file-link').dataset.state === 'edited';

    // a new document must not keep the previous file's badge or line-break style
    $('#btn-docs').click();
    await wait(300);
    $('#btn-new-doc').click();
    await wait(400);
    out.newDocClearsFile = $('#file-link').hidden && $('#file-format').textContent === 'UTF-8 · LF';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  await section('diagram', async () => {
    ed.value = '# Flow\n\n```mermaid\nflowchart LR\n  A[Start] --> B{Choice}\n  B -->|Yes| C[Done]\n  B -->|No| A\n```\n\nText after the diagram.\n';
    type();
    await wait(3000);
    const svg = $('#preview .mermaid-diagram svg');
    out.diagramRendered = !!svg;
    out.pngButton = !!$('#preview [data-mermaid-png]');
    const canvas = await T.rasterizeDiagram(svg, 2);
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) opaque += 1;
    out.png = { width: canvas.width, height: canvas.height, opaquePercent: Math.round((opaque / (canvas.width * canvas.height)) * 1000) / 10 };
    out.pngNotBlank = opaque > canvas.width * canvas.height * 0.05;
    $('#preview [data-mermaid-png]').click();
    await wait(2000);
  });

  return out;
})()

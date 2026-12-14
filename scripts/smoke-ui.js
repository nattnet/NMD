/* Interaction smoke test evaluated inside the extension app page by verify.mjs. */
(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const $ = (s) => document.querySelector(s);
        const ed = $('#editor');
        const out = {};
        ed.value = ''; ed.dispatchEvent(new Event('input', { bubbles: true }));
        const formats = [...document.querySelectorAll('[data-format]')].map((b) => b.dataset.format);
        for (const f of formats) { ed.focus(); ed.setSelectionRange(ed.value.length, ed.value.length); document.querySelector('[data-format="' + f + '"]').click(); ed.value += '\n\n'; }
        ed.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(400);
        const v = ed.value;
        out.toolbar = { count: formats.length, bold: v.includes('**bold text**'), italic: v.includes('*italic text*'), strike: v.includes('~~struck text~~'),
          code: v.includes('\u0060code\u0060'), link: v.includes('[link text](https://example.com)'), image: v.includes('![alt text]'), quote: /^> /m.test(v),
          ul: /^- /m.test(v), ol: /^1\. /m.test(v), task: v.includes('- [ ] '), h1: /^# /m.test(v), h2: /^## /m.test(v),
          table: v.includes('| Column |'), codeblock: v.includes('\u0060\u0060\u0060'), hr: v.includes('---') };
        out.previewTable = !!$('#preview table');

        ed.value = '- first'; ed.setSelectionRange(7, 7);
        ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        out.listContinue = ed.value === '- first\n- ';
        ed.value = '1. one'; ed.setSelectionRange(6, 6);
        ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        out.numberedContinue = ed.value === '1. one\n2. ';
        ed.value = 'hello'; ed.setSelectionRange(0, 5);
        ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', metaKey: true, bubbles: true, cancelable: true }));
        out.shortcutBold = ed.value === '**hello**';
        ed.value = '# Doc A\n\n## Part one\n\ntext'; ed.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(300);

        const menus = {};
        for (const [btn, menu] of [['btn-export','menu-export'],['btn-copy','menu-copy'],['btn-theme','menu-theme'],['btn-more','menu-more']]) {
          $('#' + btn).click(); await wait(50); menus[menu] = !$('#' + menu).hidden; document.body.click(); await wait(30);
        }
        out.menus = menus;

        for (const mode of ['write', 'read', 'split']) { $('[data-mode="' + mode + '"]').click(); await wait(60); out['mode_' + mode] = document.body.dataset.mode === mode; }

        $('#btn-theme').click(); $('[data-theme-option="dark"]').click(); await wait(100);
        out.themeDark = document.documentElement.dataset.theme === 'dark';
        $('#btn-theme').click(); $('[data-theme-option="light"]').click(); await wait(100);

        $('#btn-outline').click(); await wait(250);
        out.outline = $('#panel-outline').classList.contains('open') && document.querySelectorAll('.outline-item').length === 2;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(100);

        const before = document.querySelectorAll('.doc-item').length || 0;
        $('#btn-docs').click(); await wait(250);
        const countBefore = document.querySelectorAll('.doc-item').length;
        $('#btn-new-doc').click(); await wait(200);
        out.newDoc = ed.value === '' && $('#doc-title').value === 'Untitled';
        $('#doc-title').value = 'Second'; $('#doc-title').dispatchEvent(new Event('input', { bubbles: true }));
        $('#btn-docs').click(); await wait(250);
        out.docCount = document.querySelectorAll('.doc-item').length === countBefore + 1;
        const second = [...document.querySelectorAll('.doc-item')].find((i) => i.textContent.includes('Second'));
        second.querySelector('[data-doc-action="duplicate"]').click(); await wait(150);
        out.duplicate = $('#doc-title').value === 'Second copy';
        $('#btn-docs').click(); await wait(250);
        const copy = [...document.querySelectorAll('.doc-item')].find((i) => i.textContent.includes('Second copy'));
        copy.querySelector('[data-doc-action="delete"]').click(); await wait(100);
        const ok = document.querySelector('[data-confirm-ok]'); out.confirmShown = !!ok; ok && ok.click(); await wait(150);
        out.deleted = ![...state_titles()].includes('Second copy');
        function state_titles() { $('#btn-docs').click(); return [...document.querySelectorAll('.doc-item-title')].map((n) => n.textContent); }
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(100);
        const docA = () => { $('#btn-docs').click(); const it = [...document.querySelectorAll('.doc-item')].find((i) => i.textContent.includes('Doc A') || i.textContent.includes('Welcome')); it && it.click(); };
        docA(); await wait(200);

        for (const name of ['shortcuts', 'cheatsheet', 'about']) {
          $('#btn-more').click(); document.querySelector('[data-action="' + name + '"]').click(); await wait(80);
          out['modal_' + name] = !$('#modal-' + name).hidden;
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(50);
        }
        $('#btn-more').click(); $('[data-action="cheatsheet"]').click(); await wait(80);
        const lenBefore = ed.value.length; document.querySelector('.cheat-item').click(); await wait(80);
        out.cheatInsert = ed.value.length > lenBefore;

        for (const a of ['export-md', 'export-html', 'export-doc', 'export-txt']) { $('#btn-export').click(); document.querySelector('[data-action="' + a + '"]').click(); await wait(250); }
        out.toasts = document.querySelectorAll('.toast').length > 0;
        return out;
      })()

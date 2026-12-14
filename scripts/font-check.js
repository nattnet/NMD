/* Evaluated in the app page by verify.mjs. A font check is a measurement —
 * width with the font named vs width with it left out; equal widths mean a fallback is showing. */
(async () => {
  await document.fonts.ready;
  const probe = (family, text, weight = 400) => {
    const s = document.createElement('span');
    s.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font-size:40px;font-weight:${weight};font-family:${family}`;
    s.textContent = text;
    document.body.appendChild(s);
    const w = s.getBoundingClientRect().width;
    s.remove();
    return Math.round(w * 10) / 10;
  };
  const latin = 'The quick brown fox jumps over 12,345 lazy dogs';
  const thai = 'ภาษาไทยอ่านง่ายและสวยงาม';
  const roles = [
    ['Header (Latin) = IBM Plex Sans Thai Looped', '"NL Head"', latin, 600],
    ['Header (Thai) = IBM Plex Sans Thai, not Looped', '"NL Head"', thai, 600],
    ['Section / kicker = IBM Plex Sans Thai', '"NL Kicker"', latin, 500],
    ['Tagline = Anuphan', '"Anuphan"', latin, 400],
    ['Body = Sarabun', '"NL Body"', latin, 400],
  ];
  const rows = roles.map(([role, fam, text, w]) => {
    const named = probe(`${fam}, monospace`, text, w);
    const without = probe('monospace', text, w);
    return { role, named, without, used: named !== without };
  });
  // Thai in the header must match IBM Plex Sans Thai and differ from the Looped face
  const thaiHead = probe('"NL Head", monospace', thai, 600);
  const thaiPlex = probe('"IBM Plex Sans Thai", monospace', thai, 600);
  const thaiLooped = probe('"IBM Plex Sans Thai Looped", monospace', thai, 600);
  rows.push({ role: 'Thai header width equals IBM Plex Sans Thai', named: thaiHead, without: thaiPlex, used: thaiHead === thaiPlex && thaiHead !== thaiLooped });
  // Which face actually renders the page's heading and body
  const h = document.querySelector('#preview h1');
  const p = document.querySelector('#preview p');
  return { rows, computed: { h1: h && getComputedStyle(h).fontFamily, body: p && getComputedStyle(p).fontFamily } };
})()

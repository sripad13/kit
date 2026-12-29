/* Citewize PDF reports (Azetica: Medium headings, SemiBold titles, Regular body). Every page builds a plain "spec" from its results and calls CW.pdf.download(spec, filename).
   The PDF library, fonts and logo are loaded from this site only when a report is downloaded. */
(() => {
  const BASE = '/assets/cw/';
  const C = {
    brand: [255, 75, 31], brandDeep: [226, 58, 16], ink: [22, 18, 15], ink2: [42, 36, 32], paper: [251, 248, 243],
    sunk: [243, 238, 230], line: [230, 223, 212], muted: [107, 98, 89],
    pass: [15, 123, 85], warn: [168, 95, 0], fail: [179, 18, 46], white: [255, 255, 255]
  };
  const toneColor = t => C[t] || C.ink;
  const toneOf = s => s >= 85 ? 'pass' : s >= 50 ? 'warn' : 'fail';

  let ready = null;
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the PDF tool.')); document.head.appendChild(s); });
  }
  async function b64(url) {
    const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let out = ''; for (let i = 0; i < buf.length; i += 0x8000) out += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(out);
  }
  function prepare() {
    if (!ready) ready = (async () => {
      if (!window.jspdf) await loadScript(BASE + 'vendor/jspdf.umd.min.js');
      const [display, regular, bold, mono, mark] = await Promise.all([
        b64(BASE + 'fonts/Azetica-Medium.ttf'), b64(BASE + 'fonts/Azetica-Regular.ttf'),
        b64(BASE + 'fonts/Azetica-SemiBold.ttf'), b64(BASE + 'fonts/JetBrainsMono-Medium.ttf'), b64(BASE + 'mark.png')
      ]);
      return { display, regular, bold, mono, mark };
    })().catch(e => { ready = null; throw e; });
    return ready;
  }

  // The embedded fonts cover basic Latin. Latin letters with extra accents are simplified; any other script
  // (Devanagari, Tamil, Arabic, CJK, ...) is kept and drawn by the browser, which joins its letters correctly.
  function clean(v) {
    return String(v ?? '')
      .replace(/[›»]/g, '>').replace(/[‹«]/g, '<').replace(/[→⟶➜]/g, '->').replace(/[←]/g, '<-').replace(/[✓✔]/g, 'Pass').replace(/[✕✖✗]/g, 'Fail')
      .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/ /g, ' ')
      .replace(/[Ā-ɏḀ-ỿ]/g, ch => ch.normalize('NFKD').replace(/[̀-ͯ]/g, ''))
      .replace(/[\u0000-\u0009\u000B-\u001F​﻿]/g, '');
  }
  const needsCanvas = t => /[^\x00-ÿ–—•…·]/.test(t);

  async function build(spec) {
    const assets = await prepare();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    doc.addFileToVFS('cw-display.ttf', assets.display); doc.addFont('cw-display.ttf', 'Display', 'normal');
    doc.addFileToVFS('cw-regular.ttf', assets.regular); doc.addFont('cw-regular.ttf', 'Text', 'normal');
    doc.addFileToVFS('cw-bold.ttf', assets.bold); doc.addFont('cw-bold.ttf', 'Text', 'bold');
    doc.addFileToVFS('cw-mono.ttf', assets.mono); doc.addFont('cw-mono.ttf', 'Mono', 'normal');
    const mark = 'data:image/png;base64,' + assets.mark;
    doc.setLineHeightFactor(1.35);

    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    const M = 44, CW_ = W - 2 * M, TOP = 70, BOTTOM = 56;
    let y = 0;

    let cur = { f: 'Text', size: 10, style: 'normal', rgb: C.ink };
    const fill = c => doc.setFillColor(...c), stroke = c => doc.setDrawColor(...c), color = c => { cur.rgb = c; doc.setTextColor(...c); };
    const font = (f, size, style = 'normal') => { cur = { ...cur, f, size, style }; doc.setFont(f, style); doc.setFontSize(size); };
    const lh = size => size * 1.35;
    const FAMILY = { Display: "500 {s}px 'Azetica',Georgia,serif", Text: "{w} {s}px 'Azetica',Georgia,serif", Mono: "500 {s}px 'JetBrains Mono',ui-monospace,monospace" };
    const ctx2d = document.createElement('canvas').getContext('2d');
    const cssFont = (scale = 1) => FAMILY[cur.f].replace('{w}', cur.style === 'bold' ? 600 : 400).replace('{s}', cur.size * scale);
    const TW = t => { t = clean(t); if (!needsCanvas(t)) return doc.getTextWidth(t); ctx2d.font = cssFont(); return ctx2d.measureText(t).width; };
    function wrapCanvas(text, width) {
      ctx2d.font = cssFont();
      const out = [];
      for (const para of text.split('\n')) {
        const tokens = /\s/.test(para) ? para.split(/(\s+)/) : [...para];
        let line = '';
        for (const tok of tokens) {
          const next = line + tok;
          if (line.trim() && ctx2d.measureText(next.trim()).width > width) { out.push(line.trim()); line = tok.trimStart(); }
          else line = next;
        }
        out.push(line.trim());
      }
      return out;
    }
    const lines = (text, width, f, size, style) => { font(f, size, style); const t = clean(text); return needsCanvas(t) ? wrapCanvas(t, width) : doc.splitTextToSize(t, width); };
    // Draws one or more lines. Lines in other scripts become crisp images drawn by the browser.
    function T(text, x, y, opts = {}) {
      const arr = (Array.isArray(text) ? text : [text]).map(clean);
      if (!arr.some(needsCanvas)) return doc.text(arr.length === 1 ? arr[0] : arr, x, y, opts);
      arr.forEach((line, i) => {
        const ly = y + i * lh(cur.size);
        if (!needsCanvas(line)) return doc.text(line, x, ly, opts);
        const k = 4, c = document.createElement('canvas'), g = c.getContext('2d');
        g.font = cssFont(); const w = Math.max(1, g.measureText(line).width), h = cur.size * 1.5;
        c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
        g.font = cssFont(k); g.fillStyle = 'rgb(' + cur.rgb.join(',') + ')'; g.textBaseline = 'alphabetic';
        g.fillText(line, 0, cur.size * 1.12 * k);
        const left = opts.align === 'right' ? x - w : opts.align === 'center' ? x - w / 2 : x;
        doc.addImage(c.toDataURL('image/png'), 'PNG', left, ly - cur.size * 1.12, w, h);
      });
    }

    function pageHeader() {
      fill(C.ink); doc.rect(0, 0, W, 40, 'F');
      doc.addImage(mark, 'PNG', M, 11, 18, 18);
      font('Display', 13); color(C.paper); T('citewize', M + 25, 25);
      font('Mono', 8); color([200, 192, 184]); T(clean(spec.kind).toUpperCase(), W - M, 24, { align: 'right' });
      y = TOP;
    }
    function ensure(h) { if (y + h > H - BOTTOM) { doc.addPage(); pageHeader(); } }

    // ---- Cover band (height follows the title) ----
    const titleLinesM = lines(spec.title, CW_, 'Display', 30).slice(0, 2), subjLinesM = spec.subject ? lines(spec.subject, CW_, 'Mono', 9).slice(0, 2) : [];
    const bandH = Math.max(200, 108 + lh(30) * titleLinesM.length - 6 + lh(9) * subjLinesM.length + 40);
    // Cover: paper with a brand rule across the top (brand is the accent, not the ground)
    fill(C.brand); doc.rect(0, 0, W, 6, 'F');
    doc.addImage(mark, 'PNG', M, 34, 26, 26);
    font('Display', 18); color(C.ink); T('citewize', M + 34, 53);
    font('Mono', 8.5); color(C.brandDeep); T(clean(spec.kind).toUpperCase(), W - M, 52, { align: 'right' });
    stroke(C.line); doc.setLineWidth(0.8); doc.line(M, 76, W - M, 76);
    const titleLines = lines(spec.title, CW_, 'Display', 30);
    font('Display', 30); color(C.ink); T(titleLines.slice(0, 2), M, 118);
    let ty = 118 + lh(30) * Math.min(2, titleLines.length) - 6;
    font('Mono', 9); color(C.ink2);
    if (spec.subject) { T(lines(spec.subject, CW_, 'Mono', 9).slice(0, 2), M, ty); ty += lh(9) * Math.min(2, lines(spec.subject, CW_, 'Mono', 9).length); }
    T(clean('Generated ' + new Date(spec.date || Date.now()).toLocaleString()), M, ty + 2);
    y = bandH + 32;

    // ---- Score block ----
    if (spec.score) {
      const s = spec.score, tone = s.tone || toneOf(s.value);
      ensure(110);
      fill(C.white); stroke(C.line); doc.setLineWidth(0.8); doc.roundedRect(M, y, CW_, 96, 12, 12, 'FD');
      let x = M + 22;
      if (s.grade) {
        fill(toneColor(tone)); doc.roundedRect(x, y + 20, 56, 56, 12, 12, 'F');
        font('Display', 28); color(C.white); T(clean(s.grade), x + 28, y + 58, { align: 'center' });
        x += 76;
      }
      font('Display', 54); color(toneColor(tone));
      const num = String(s.value ?? '–'); T(clean(num), x, y + 70);
      const nw = TW(clean(num));
      font('Display', 16); color(C.muted); T('/' + (s.max || 100), x + nw + 4, y + 70);
      const vx = x + nw + 60;
      font('Display', 16); color(C.ink);
      const vl = lines(s.verdict || '', W - M - 22 - vx, 'Display', 16);
      T(vl.slice(0, 2), vx, y + 42);
      if (s.note) { font('Text', 9.5); color(C.muted); T(lines(s.note, W - M - 22 - vx, 'Text', 9.5).slice(0, 3), vx, y + 46 + lh(16) * Math.min(2, vl.length)); }
      y += 112;
    }

    // ---- Tiles ----
    if (spec.tiles && spec.tiles.length) {
      const n = spec.tiles.length > 4 ? 3 : spec.tiles.length, gap = 10, tw = (CW_ - gap * (n - 1)) / n, th = 78;
      ensure(th + 16);
      spec.tiles.forEach((t, i) => {
        if (i && i % n === 0) { y += th + gap; ensure(th + 16); }
        const x = M + (i % n) * (tw + gap), pct = typeof t.bar === 'number' ? t.bar : (typeof t.value === 'number' && t.max !== false ? t.value : null), tone = pct == null ? null : toneOf(pct);
        fill(C.white); stroke(C.line); doc.setLineWidth(0.8); doc.roundedRect(x, y, tw, th, 10, 10, 'FD');
        font('Mono', 7.5); color(C.muted); T(clean(t.label).toUpperCase(), x + 12, y + 18);
        font('Display', 22); color(C.ink); const v = clean(t.value ?? '–'); T(v, x + 12, y + 44);
        if (t.suffix) { const vw = TW(v); font('Text', 9); color(C.muted); T(clean(t.suffix), x + 14 + vw, y + 44); }
        if (tone) { fill(C.sunk); doc.roundedRect(x + 12, y + 52, tw - 24, 4, 2, 2, 'F'); fill(toneColor(tone)); doc.roundedRect(x + 12, y + 52, Math.max(4, (tw - 24) * Math.min(100, pct) / 100), 4, 2, 2, 'F'); }
        if (t.note) { font('Text', 7.5); color(C.muted); T(lines(t.note, tw - 24, 'Text', 7.5).slice(0, 1), x + 12, y + 68); }
      });
      y += th + 18;
    }

    // ---- Sections ----
    function heading(text, sub) {
      ensure(110);
      y += 6;
      font('Display', 15); color(C.ink); T(clean(text), M, y + 12);
      if (sub) { font('Text', 8.5); color(C.muted); T(clean(sub), W - M, y + 12, { align: 'right' }); }
      stroke(C.ink); doc.setLineWidth(1.2); doc.line(M, y + 20, W - M, y + 20);
      y += 32;
    }
    function icon(x, yy, tone) {
      fill(toneColor(tone)); doc.circle(x + 5, yy + 5, 5, 'F');
      stroke(C.white); doc.setLineWidth(1.2);
      if (tone === 'pass') { doc.line(x + 2.6, yy + 5.2, x + 4.4, yy + 7); doc.line(x + 4.4, yy + 7, x + 7.6, yy + 3.4); }
      else if (tone === 'warn') { doc.line(x + 5, yy + 2.5, x + 5, yy + 5.8); doc.circle(x + 5, yy + 7.6, 0.5, 'S'); }
      else { doc.line(x + 3, yy + 3, x + 7, yy + 7); doc.line(x + 7, yy + 3, x + 3, yy + 7); }
    }
    const S = {
      meters(sec) {
        heading(sec.title, sec.sub);
        const cols = sec.items.length > 4 ? 2 : 1, gap = 22, cw = (CW_ - gap * (cols - 1)) / cols;
        for (let i = 0; i < sec.items.length; i += cols) {
          ensure(40);
          sec.items.slice(i, i + cols).forEach((m, j) => {
            const x = M + j * (cw + gap), tone = toneOf(m.score);
            font('Text', 9.5, 'bold'); color(C.ink); T(lines(m.label, cw - 40, 'Text', 9.5, 'bold')[0], x, y + 9);
            font('Mono', 9.5); T(String(m.score), x + cw, y + 9, { align: 'right' });
            fill(C.sunk); doc.roundedRect(x, y + 15, cw, 5, 2.5, 2.5, 'F');
            fill(toneColor(tone)); doc.roundedRect(x, y + 15, Math.max(5, cw * Math.min(100, m.score) / 100), 5, 2.5, 2.5, 'F');
            if (m.note) { font('Text', 7.5); color(C.muted); T(clean(m.note), x, y + 30); }
          });
          y += 40;
        }
        y += 6;
      },
      fixes(sec) {
        heading(sec.title, sec.sub);
        if (!sec.items.length) { font('Text', 10); color(C.muted); T(clean(sec.empty || 'Nothing to fix.'), M, y + 8); y += 24; return; }
        sec.items.forEach((f, i) => {
          const tagW = f.tag ? (font('Mono', 7), TW(clean(f.tag).toUpperCase()) + 14) : 0;
          const tw = CW_ - 34 - tagW - 10;
          const tl = lines(f.title, tw, 'Text', 10.5, 'bold'), bl = lines(f.text || '', tw, 'Text', 9.5), xl = f.extra ? lines(f.extra, tw, 'Text', 8.5) : [];
          const h = tl.length * lh(10.5) + bl.length * lh(9.5) + xl.length * lh(8.5) + 16;
          ensure(h);
          if (i) { stroke(C.line); doc.setLineWidth(0.6); doc.line(M, y - 6, W - M, y - 6); }
          font('Mono', 9.5); color(C.brandDeep); T('[' + (i + 1) + ']', M, y + 8);
          font('Text', 10.5, 'bold'); color(C.ink); T(tl, M + 34, y + 8);
          let yy = y + 8 + tl.length * lh(10.5);
          font('Text', 9.5); color(C.muted); T(bl, M + 34, yy); yy += bl.length * lh(9.5);
          if (xl.length) { font('Text', 8.5); color(C.ink2); T(xl, M + 34, yy); }
          if (f.tag) { fill(C.sunk); doc.roundedRect(W - M - tagW, y, tagW, 14, 7, 7, 'F'); font('Mono', 7); color(C.ink2); T(clean(f.tag).toUpperCase(), W - M - tagW / 2, y + 9.5, { align: 'center' }); }
          y += h;
        });
        y += 4;
      },
      checks(sec) {
        heading(sec.title, sec.sub);
        sec.groups.forEach(g => {
          if (g.title) { ensure(30); font('Mono', 8); color(C.muted); T(clean(g.title).toUpperCase(), M, y + 8); y += 18; }
          g.items.forEach(c => {
            const tl = lines(c.title, CW_ - 22, 'Text', 9.5, 'bold'), bl = c.text ? lines(c.text, CW_ - 22, 'Text', 8.5) : [];
            const h = tl.length * lh(9.5) + bl.length * lh(8.5) + 10;
            ensure(h);
            icon(M, y, c.tone || (c.ok ? 'pass' : 'fail'));
            font('Text', 9.5, 'bold'); color(C.ink); T(tl, M + 20, y + 8);
            font('Text', 8.5); color(C.muted); T(bl, M + 20, y + 8 + tl.length * lh(9.5));
            y += h;
          });
          y += 6;
        });
      },
      table(sec) {
        heading(sec.title, sec.sub);
        const widths = sec.widths || sec.columns.map(() => 1 / sec.columns.length);
        const xs = []; let acc = M; widths.forEach(w => { xs.push(acc); acc += w * CW_; });
        const head = () => { font('Mono', 7.5); color(C.muted); sec.columns.forEach((c, i) => T(clean(c).toUpperCase(), xs[i] + 2, y + 8)); stroke(C.ink); doc.setLineWidth(1); doc.line(M, y + 13, W - M, y + 13); y += 22; };
        ensure(40); head();
        sec.rows.forEach(r => {
          const cells = r.map((v, i) => { const isObj = v && typeof v === 'object'; return { v: isObj ? v.text : v, tone: isObj ? v.tone : null, sub: isObj ? v.sub : null, bold: isObj ? v.bold : false, w: widths[i] * CW_ - 8 }; });
          const ls = cells.map(c => lines(c.v, c.w, 'Text', 9, c.bold ? 'bold' : 'normal'));
          const ss = cells.map(c => c.sub ? lines(c.sub, c.w, 'Mono', 7) : []);
          const h = Math.max(...ls.map((l, i) => l.length * lh(9) + ss[i].length * lh(7))) + 10;
          if (y + h > H - BOTTOM) { doc.addPage(); pageHeader(); head(); }
          cells.forEach((c, i) => {
            font('Text', 9, c.bold ? 'bold' : 'normal'); color(c.tone ? toneColor(c.tone) : C.ink); T(ls[i], xs[i] + 2, y + 8);
            if (ss[i].length) { font('Mono', 7); color(C.muted); T(ss[i], xs[i] + 2, y + 8 + ls[i].length * lh(9)); }
          });
          stroke(C.line); doc.setLineWidth(0.5); doc.line(M, y + h - 3, W - M, y + h - 3);
          y += h;
        });
        y += 8;
      },
      chips(sec) {
        heading(sec.title, sec.sub);
        let x = M; font('Mono', 8);
        ensure(24);
        sec.items.forEach(ch => {
          const w = TW(clean(ch.label)) + 26;
          if (x + w > W - M) { x = M; y += 22; ensure(24); }
          stroke(C.line); fill(C.white); doc.setLineWidth(0.8); doc.roundedRect(x, y, w, 17, 8.5, 8.5, 'FD');
          fill(toneColor(ch.tone)); doc.circle(x + 9, y + 8.5, 3, 'F');
          font('Mono', 8); color(C.ink); T(clean(ch.label), x + 16, y + 11.5);
          x += w + 6;
        });
        y += 30;
      },
      facts(sec) {
        heading(sec.title, sec.sub);
        sec.items.forEach(([k, v]) => {
          const vl = lines(v, CW_ - 120, 'Text', 9.5);
          const h = vl.length * lh(9.5) + 8; ensure(h);
          font('Mono', 7.5); color(C.muted); T(clean(k).toUpperCase(), M, y + 8);
          font('Text', 9.5); color(C.ink); T(vl, M + 120, y + 8);
          y += h;
        });
        y += 6;
      },
      code(sec) {
        heading(sec.title, sec.sub);
        const ls = []; clean(sec.text).split('\n').forEach(l => { font('Mono', 8); ls.push(...(doc.splitTextToSize(l || ' ', CW_ - 28))); });
        let i = 0;
        while (i < ls.length) {
          ensure(40);
          const room = Math.max(1, Math.floor((H - BOTTOM - y - 24) / lh(8)));
          const chunk = ls.slice(i, i + room), h = chunk.length * lh(8) + 24;
          fill(C.ink); doc.roundedRect(M, y, CW_, h, 8, 8, 'F');
          font('Mono', 8); color([246, 233, 223]); T(chunk, M + 14, y + 16);
          y += h + 8; i += chunk.length;
          if (i < ls.length) { doc.addPage(); pageHeader(); }
        }
      },
      notes(sec) {
        heading(sec.title, sec.sub);
        sec.items.forEach(t => { const l = lines(t, CW_, 'Text', 9); ensure(l.length * lh(9) + 6); font('Text', 9); color(C.muted); T(l, M, y + 8); y += l.length * lh(9) + 6; });
        y += 4;
      }
    };
    (spec.sections || []).forEach(sec => sec && S[sec.type] && S[sec.type](sec));

    // ---- Footer on every page ----
    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      stroke(C.line); doc.setLineWidth(0.6); doc.line(M, H - 38, W - M, H - 38);
      font('Mono', 7.5); color(C.muted);
      T('citewize  ·  seo.falsewinger.com', M, H - 24);
      T('Page ' + p + ' of ' + total, W - M, H - 24, { align: 'right' });
      if (p === total) {
        font('Text', 7); T(clean('Scores are diagnostics from the HTML a page serves and its public files. They do not measure rankings, citations or indexing.'), M, H - 46);
      }
    }
    return doc;
  }

  window.CW = window.CW || {};
  window.CW.pdf = {
    prepare,
    async download(spec, filename, button, statusEl = '#status') {
      const label = button ? button.innerHTML : '';
      if (button) { button.disabled = true; button.innerHTML = 'Making PDF…'; }
      try {
        const doc = await build(spec);
        doc.setProperties({ title: clean(spec.title + (spec.subject ? ' · ' + spec.subject : '')), subject: clean(spec.kind), creator: 'Citewize', author: 'Citewize' });
        doc.save(filename.replace(/[^\w.-]+/g, '-'));
      } catch (e) {
        if (window.CW.status) window.CW.status(statusEl, 'The PDF could not be made: ' + (e.message || e), 'error');
      } finally {
        if (button) { button.disabled = false; button.innerHTML = label; }
      }
    },
    toneOf
  };
})();

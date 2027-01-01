/* Citewize shell: header, footer, API settings and shared helpers for every page. */
(() => {
  const API_KEY = 'cw_api';
  const DEFAULT_API = 'https://seo-api.falsewinger.com';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch {} }
  };

  const NAV = [
    ['Overview', '/'],
    ['Page check', '/optimize/'],
    ['AI search', '/audit/'],
    ['Site crawl', '/audit/site/'],
    ['Draft check', '/audit/prepublish/'],
    ['Agents', '/agents/'],
    ['Site tools', '/site-tools/'],
    ['Listing kit', '/listing-kit/'],
    ['Dashboard', '/dashboard/']
  ];
  let typedQuick = false;
  const pageQuick = location.search.slice(1).split('&').includes('quick');
  const STEPS = ['Opening the page', 'Reading titles and headings', 'Checking indexing and robots.txt', 'Looking for structured data', 'Checking what AI crawlers can read', 'Looking for clear answers', 'Checking links and images', 'Ranking what to fix'];

  const CW = window.CW = {
    DEFAULT_API,
    apiBase() { return (store.get(API_KEY, '') || store.get('kit_api', '') || DEFAULT_API).trim().replace(/\/$/, ''); },
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    loader(label = 'Working') { return '<span class="cw-loader" role="img" aria-label="' + CW.esc(label) + '"><i></i><i></i><i></i><i></i></span>'; },
    tone(score) { return score >= 85 ? 'pass' : score >= 50 ? 'warn' : 'fail'; },
    minutes(m) { if (!m) return ''; return m < 60 ? '~' + m + ' min' : '~' + (Math.round(m / 6) / 10) + ' hr'; },
    fixRow(f) {
      const time = f.minutes ? '<span class="fix-time">' + CW.minutes(f.minutes) + '</span>' : '';
      const tag = f.href ? '<a class="tag" href="' + CW.esc(f.href) + '">' + CW.esc(f.tag) + '</a>' : (f.tag ? '<span class="tag">' + CW.esc(f.tag) + '</span>' : '');
      return '<div class="fixrow"><div><b>' + CW.esc(f.name) + (CW.guide && CW.guide.optional(f.name) ? ' <span class="opt">Optional</span>' : '') + '</b><p>' + CW.esc(f.text) + '</p>' + (f.also && f.also.length ? '<p class="also">The same fix covers: ' + CW.esc(f.also.join(', ')) + '</p>' : '') + (CW.guide ? CW.guide.html(f.name, f.category) : '') + '</div>' + (time || tag ? '<div class="fix-side">' + time + tag + '</div>' : '') + '</div>';
    },
    quickTail: () => pageQuick ? '&quick' : '',
    // Every website check waits 5 to 10 seconds to start, then takes at least 25 to 45 seconds, unless ?quick is used.
    // A failure is shown straight away. `before`: where to show progress. `failed(result)`: true when there is nothing to show.
    async paced(work, { before = '#status', steps = STEPS, failed = () => false, quick = false } = {}) {
      if (!quick) document.querySelectorAll('.cw-blocked').forEach(x => x.remove());
      if (quick || pageQuick || typedQuick) return work();
      const spot = typeof before === 'string' ? document.querySelector(before) : before;
      document.querySelectorAll('.cw-pace').forEach(x => x.remove());
      const box = document.createElement('div'); box.className = 'cw-pace';
      box.innerHTML = '<p class="cw-pace-title" role="status"></p><div class="cw-pace-bar" aria-hidden="true"><span></span></div><p class="cw-pace-step"></p>';
      spot?.parentNode.insertBefore(box, spot);
      const [title, , step] = box.children, bar = box.querySelector('span'), rand = (a, b) => (a + Math.random() * (b - a)) * 1000, sleep = ms => new Promise(done => setTimeout(done, ms));
      let timer;
      try {
        const queue = rand(5, 10), from = Date.now();
        title.textContent = 'In the queue';
        const wait = () => { step.textContent = 'Your check starts in about ' + Math.max(1, Math.ceil((queue - (Date.now() - from)) / 1000)) + ' seconds.'; };
        wait(); timer = setInterval(wait, 500); await sleep(queue); clearInterval(timer);
        const scan = rand(25, 45), begun = Date.now();
        title.textContent = 'Scanning the website';
        const show = () => { const p = Math.min(1, (Date.now() - begun) / scan); bar.style.width = Math.min(96, p * 100) + '%'; step.textContent = steps[Math.min(steps.length - 1, Math.floor(p * steps.length))] + '…'; };
        show(); timer = setInterval(show, 400);
        const result = await work();
        if (!failed(result)) await sleep(Math.max(0, scan - (Date.now() - begun)));
        return result;
      } finally { clearInterval(timer); box.remove(); }
    },
    // A site that turns checkers away: say what happened, and offer to check source the user copies from their own browser.
    blocked(error, url, { before = '#status', onPaste } = {}) {
      document.querySelectorAll('.cw-blocked').forEach(x => x.remove());
      if (!error?.blocked) return false;
      const spot = document.querySelector(before), box = document.createElement('div'); box.className = 'cw-blocked card';
      box.innerHTML = '<h2>This site blocks automated checks</h2><p>' + CW.esc(error.message) + ' The page may work fine for people. AI crawlers may be stopped in the same way.</p>'
        + (onPaste ? '<h3>Check it anyway</h3><ol><li>On a computer, open <a href="' + CW.esc(url) + '" target="_blank" rel="noopener noreferrer">the page</a> and pass any human check.</li><li>View its source: Ctrl+U on Windows, or Cmd+Option+U on a Mac.</li><li>Select everything, copy it and paste it here.</li></ol>'
          + '<label for="cwPaste">Page source</label><textarea id="cwPaste" rows="5" spellcheck="false" placeholder="&lt;!doctype html&gt;…"></textarea><button class="btn btn-ink" type="button">Check this source</button><p class="muted small">Copy the public page only, not one that shows private account details. It is checked and not stored.</p><p class="small err" role="alert"></p>'
          : '<p>This check has to read the live site. You can still <a href="/?url=' + encodeURIComponent(url) + '">check one page from its source</a>.</p>')
        + '<h3>Is it your site?</h3><p>Ask whoever runs your firewall to allow visitors whose user agent contains <b>Citewize</b>, then check again. In AWS WAF, put the allow rule above the CAPTCHA rule. In Cloudflare, add a custom rule that skips the bot checks.</p>';
      spot?.parentNode.insertBefore(box, spot.nextSibling);
      const button = box.querySelector('button');
      button?.addEventListener('click', async () => {
        const html = box.querySelector('textarea').value, err = box.querySelector('.err'); err.textContent = '';
        if (html.trim().length < 200) { err.textContent = 'Paste the full page source first.'; return; }
        button.disabled = true;
        try { await onPaste(html); box.remove(); } catch (e) { err.textContent = e.message; } finally { button.disabled = false; }
      });
      return true;
    },
    async post(path, body) {
      let res;
      try {
        res = await fetch(CW.apiBase() + path, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      } catch {
        throw new Error('Could not reach the Citewize API. Check your connection, or the API address under “API settings” in the footer.');
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { const error = new Error(data.error || 'The check failed (HTTP ' + res.status + ').'); error.blocked = data.blocked; throw error; }
      return data;
    },
    async get(path) {
      const res = await fetch(CW.apiBase() + path, { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Request failed (HTTP ' + res.status + ').');
      return data;
    },
    // Signed-in calls: any method, with the session cookie. Errors carry the HTTP status.
    async call(method, path, body) {
      let res;
      try {
        res = await fetch(CW.apiBase() + path, { method, credentials: 'include', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      } catch {
        throw new Error('Could not reach the Citewize API. Check your connection, or the API address under “API settings” in the footer.');
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { const error = new Error(data.error || 'Request failed (HTTP ' + res.status + ').'); error.status = res.status; throw error; }
      return data;
    },
    status(el, text, kind) {
      if (typeof el === 'string') el = document.querySelector(el);
      if (!el) return;
      el.className = 'cw-status' + (kind === 'error' ? ' error' : '');
      el.innerHTML = kind === 'busy' ? CW.loader(text) + '<span>' + CW.esc(text) + '</span>' : CW.esc(text || '');
    },
    normaliseUrl(raw) {
      let v = String(raw || '').trim();
      if (!v) return '';
      if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
      try {
        const u = new URL(v), parts = u.search.slice(1).split('&');
        // "example.com/?quick" asks for a quick check of example.com. It is not part of the address.
        typedQuick = parts.includes('quick');
        if (typedQuick) { const rest = parts.filter(p => p !== 'quick').join('&'); u.search = rest ? '?' + rest : ''; }
        return u.href;
      } catch { return ''; }
    },
    host(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } },
    store
  };

  function header() {
    const path = location.pathname;
    const active = NAV.map(([, u]) => u).filter(u => u === '/' ? path === '/' || path === '/index.html' : path.startsWith(u)).sort((a, b) => b.length - a.length)[0];
    const el = document.createElement('header');
    el.className = 'cw-header';
    el.innerHTML = '<div class="cw-wrap"><a class="cw-brand" href="/" aria-label="Citewize home"><img src="/brand/citewize-mark.svg" alt="" width="34" height="34"><span>citewize</span></a>'
      + '<button class="cw-menu-btn" type="button" aria-expanded="false" aria-controls="cw-nav">Menu</button>'
      + '<nav class="cw-nav" id="cw-nav" aria-label="Main">' + NAV.map(([n, u]) => '<a href="' + u + '"' + (u === active ? ' aria-current="page"' : '') + '>' + n + '</a>').join('') + '</nav></div>';
    const skip = document.createElement('a');
    skip.className = 'cw-skip'; skip.href = '#main'; skip.textContent = 'Skip to content';
    document.body.prepend(el); document.body.prepend(skip);
    const btn = el.querySelector('.cw-menu-btn'), nav = el.querySelector('.cw-nav');
    btn.addEventListener('click', () => {
      const open = !nav.classList.contains('open');
      nav.classList.toggle('open', open); document.body.classList.toggle('cw-menu-open', open);
      btn.setAttribute('aria-expanded', String(open)); btn.textContent = open ? 'Close' : 'Menu';
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('open')) btn.click(); });
  }

  function footer() {
    const el = document.createElement('footer');
    el.className = 'cw-footer';
    el.innerHTML = '<div class="cw-wrap"><a class="cw-brand" href="/" aria-label="Citewize home"><img src="/brand/citewize-mark.svg" alt="" width="28" height="28"><span>citewize</span></a>'
      + '<nav aria-label="Footer">' + NAV.slice(1).map(([n, u]) => '<a href="' + u + '">' + n + '</a>').join('') + '<a href="/ai-questions/">AI questions</a><a href="/about/">About</a><a href="/mcp/">MCP</a><a href="/developers/">Developers</a><button type="button" class="cw-api-open">API settings</button></nav>'
      + '<p>Scores are diagnostics from the HTML a page serves and its public files. They do not measure rankings, citations or indexing, and pages that need JavaScript to show content are read as served.</p></div>';
    document.body.appendChild(el);
    const dlg = document.createElement('dialog');
    dlg.className = 'cw-dialog';
    dlg.innerHTML = '<form method="dialog"><h2>API settings</h2><p>Citewize sends checks to this address. Change it only if you run your own copy of the API.</p>'
      + '<div class="field"><label for="cwApi">API address</label><input id="cwApi" type="url" autocomplete="off"></div>'
      + '<div class="actions"><button class="btn btn-ink" value="save">Save address</button><button class="btn" value="reset">Reset to default</button><button class="btn" value="cancel">Cancel</button></div></form>';
    document.body.appendChild(dlg);
    const input = dlg.querySelector('#cwApi');
    el.querySelector('.cw-api-open').addEventListener('click', () => { input.value = CW.apiBase(); dlg.showModal(); });
    dlg.addEventListener('close', () => {
      if (dlg.returnValue === 'save' && input.value.trim()) store.set(API_KEY, input.value.trim().replace(/\/$/, ''));
      if (dlg.returnValue === 'reset') { store.del(API_KEY); store.del('kit_api'); }
    });
  }

  function init() {
    header(); footer();
    const main = document.querySelector('main');
    if (main && !main.id) main.id = 'main';
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();

/* Shared Kit shell: one header for every page, built from the single LINKS list below.
   Adapted from TheSportzine-Studio's studio.js. */

/* Loading indicator. Defined as soon as this script runs, so page scripts can use it straight away. */
window.StudioWave = {
  markup(label = 'Loading data', compact = false) {
    const safe = String(label).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    return '<span class="studio-wave' + (compact ? ' studio-wave--compact' : '') + '" role="status" aria-label="' + safe + '"><span></span><span></span><span></span><span></span><span></span></span>';
  },
  show(target, label = 'Loading data', compact = false) {
    const node = typeof target === 'string' ? document.querySelector(target) : target;
    if (node) node.innerHTML = this.markup(label, compact);
  }
};

/* Shared settings, read by every page. */
window.StudioSettings = window.KitSettings = {
  // The site is on GitHub Pages; the API is the kit-api Worker (worker/).
  DEFAULT_API: 'https://seo-api.falsewinger.com',
  apiBase() { try { return (localStorage.getItem('kit_api') || this.DEFAULT_API).trim().replace(/\/$/, ''); } catch { return this.DEFAULT_API; } }
};

(() => {
  const LINKS = [['Optimize', '/optimize/'], ['AI audit', '/audit/'], ['Site audit', '/audit/site/'], ['Pre-publish', '/audit/prepublish/'], ['Agents', '/agents/'], ['Intelligence', '/intelligence/']];
  const THEMES = ['system', 'light', 'dark'];
  const root = document.documentElement;

  const getChoice = () => { try { const v = localStorage.getItem('studio-theme'); return THEMES.includes(v) ? v : 'system'; } catch { return 'system'; } };
  const setChoice = value => { try { localStorage.setItem('studio-theme', value); } catch {} };
  const systemTheme = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

  function applyTheme(choice) {
    const mode = choice === 'system' ? systemTheme() : choice;
    const mark = mode === 'dark' ? '/brand/studio-mark-dark.svg' : '/brand/studio-mark-light.svg';
    root.setAttribute('data-studio-theme', mode);
    root.setAttribute('data-studio-theme-choice', choice);
    document.querySelector('.studio-global-brand img')?.setAttribute('src', mark);
    document.querySelector('link[rel~="icon"]')?.setAttribute('href', mark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#0B0B0D' : '#F5F6F2');
    const button = document.querySelector('.studio-theme-toggle');
    if (button) {
      button.textContent = choice[0].toUpperCase() + choice.slice(1);
      button.setAttribute('aria-label', 'Colour theme: ' + choice + '. Change theme');
    }
  }

  function init() {
    // The demo page keeps its own in-page header; every other page gets the shared one.
    let header = document.querySelector('.studio-global-header');
    const isDemo = !!header;
    if (!header) {
      const path = location.pathname;
      const active = LINKS.map(([, url]) => url).filter(url => path.startsWith(url.slice(0, -1))).sort((x, y) => y.length - x.length)[0];
      header = document.createElement('header');
      header.className = 'studio-global-header';
      header.innerHTML = '<a class="studio-global-brand" href="/" aria-label="Kit home"><img class="studio-brand-mark" alt="" src="/brand/studio-mark-light.svg"><span class="studio-brand-word">Kit</span></a>'
        + '<nav class="studio-global-nav" aria-label="Primary navigation">'
        + LINKS.map(([name, url]) => '<a href="' + url + '"' + (url === active ? ' aria-current="page"' : '') + '>' + name + '</a>').join('')
        + '</nav><div class="studio-global-actions"></div>';
      document.body.insertBefore(header, document.body.firstChild);
    }
    const actions = header.querySelector('.studio-global-actions');

    // Page-specific controls (#studio-page-controls) move into the header. Items inside a page's
    // .settings-panel join the shared settings menu; other controls get their own group.
    const pageControls = document.getElementById('studio-page-controls');
    const pagePanel = pageControls?.querySelector('.settings-panel');
    if (pageControls && actions) {
      const pageMenu = pageControls.querySelector('.settings-menu');
      const context = document.createElement('div');
      context.className = 'studio-context-actions';
      [...pageControls.children].forEach(group => {
        if (group === pageMenu) return;
        if (group.matches('a,button')) context.appendChild(group);
        else [...group.children].forEach(node => context.appendChild(node));
      });
      if (context.children.length) actions.appendChild(context);
    }
    if (actions && !isDemo) actions.appendChild(buildSettings(pagePanel));
    pageControls?.remove();

    if (actions) {
      const theme = document.createElement('button');
      theme.type = 'button';
      theme.className = 'studio-theme-toggle';
      theme.addEventListener('click', () => {
        const next = THEMES[(THEMES.indexOf(getChoice()) + 1) % THEMES.length];
        setChoice(next);
        applyTheme(next);
      });
      actions.appendChild(theme);
    }
    applyTheme(getChoice());
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (getChoice() === 'system') applyTheme('system'); });
  }

  // One settings menu on every page: the Kit API URL, saved in this browser.
  // Pages listen for the "studio:settings-saved" event to reconnect.
  function buildSettings(pagePanel) {
    const menu = document.createElement('details');
    menu.className = 'studio-settings-menu';
    menu.innerHTML = '<summary aria-label="Settings" title="Settings">⚙</summary><div class="studio-settings-panel">'
      + '<label for="studioApiUrl">Kit API URL</label><input id="studioApiUrl" type="url" autocomplete="off">'
      + '<button type="button" class="studio-settings-save">Save</button><p class="studio-settings-status" role="status"></p></div>';
    const panel = menu.querySelector('.studio-settings-panel');
    const api = menu.querySelector('#studioApiUrl'), status = menu.querySelector('.studio-settings-status');
    api.value = window.StudioSettings.apiBase();
    menu.querySelector('.studio-settings-save').addEventListener('click', () => {
      const base = api.value.trim().replace(/\/$/, '') || window.StudioSettings.DEFAULT_API;
      try {
        localStorage.setItem('kit_api', base);
        status.textContent = 'Saved.';
      } catch { status.textContent = 'This browser blocked saving settings.'; }
      window.dispatchEvent(new CustomEvent('studio:settings-saved'));
    });
    if (pagePanel && pagePanel.children.length) {
      const extra = document.createElement('div');
      extra.className = 'studio-settings-extra';
      [...pagePanel.children].forEach(node => extra.appendChild(node));
      panel.appendChild(extra);
    }
    document.addEventListener('click', event => { if (menu.open && !menu.contains(event.target)) menu.open = false; });
    return menu;
  }

  applyTheme(getChoice());
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();

// Site tools: llms.txt, sitemap.xml, robots.txt, title and meta suggestions, and missing pages.
// Everything here is pure: no network. kit-worker.js fetches the pages and passes what it finds.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

export function decodeText(value) {
  return String(value ?? "")
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, key) => ENTITIES[key])
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function attribute(tag, name) {
  const match = tag.match(new RegExp("\\b" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", "i"));
  return match ? decodeText(match[1] ?? match[2]) : "";
}

// Pulls the parts the suggestions need from one HTML page. Scripts, navigation and footers are ignored for body text.
export function extractPage(html, url) {
  const source = String(html ?? "");
  const metaContent = name => {
    for (const tag of source.match(/<meta\b[^>]*>/gi) || []) {
      if (attribute(tag, "name").toLowerCase() === name) return attribute(tag, "content");
    }
    return "";
  };
  const titleMatch = source.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const h1Match = source.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i);
  const body = (source.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i) || [null, source])[1];
  const visible = body.replace(/<(script|style|noscript|svg|nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  let firstParagraph = "";
  for (const match of visible.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)) {
    const text = decodeText(match[1]);
    if (text.split(" ").length >= 8) { firstParagraph = text; break; }
  }
  const robots = metaContent("robots").toLowerCase();
  return {
    url,
    title: decodeText(titleMatch ? titleMatch[1] : ""),
    description: metaContent("description"),
    h1: h1Match ? decodeText(h1Match[1]) : "",
    firstParagraph,
    indexable: !/\bnoindex\b/.test(robots),
  };
}

// Cuts text to at most `max` characters at a word boundary, without a trailing ellipsis.
export function trimToWords(text, max) {
  const value = String(text ?? "").trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  const kept = space > 0 ? cut.slice(0, space) : value.slice(0, max);
  return kept.replace(/[\s,:;|–—-]+$/, "");
}

// A title outside 40 to 60 characters gets a suggestion, built from the H1 when there is one.
export function suggestTitle(page, siteName = "") {
  const current = page.title || "";
  const length = current.length;
  if (length >= 40 && length <= 60) return null;
  let suggested = page.h1 || current;
  if (!suggested) {
    return { current, suggested: "", reason: "No title or H1 on the page. Write one that names the page's topic." };
  }
  suggested = trimToWords(suggested, 60);
  if (suggested.length < 40 && siteName && !suggested.toLowerCase().includes(siteName.toLowerCase())) {
    const withName = suggested + " | " + siteName;
    if (withName.length <= 60) suggested = withName;
  }
  if (suggested === current) return null;
  const reason = !length
    ? "No title tag. Drafted from the H1."
    : length > 60
      ? "Title is " + length + " characters; shortened to fit 60."
      : "Title is " + length + " characters; aim for 40 to 60.";
  return { current, suggested, reason };
}

// A missing meta description is drafted from the opening sentences of the page. A present one is never policed for length.
export function suggestMeta(page) {
  if (page.description) return null;
  const paragraph = page.firstParagraph || "";
  if (!paragraph) {
    return { current: "", suggested: "", reason: "No meta description and no opening paragraph to draw from. Write one sentence about the page." };
  }
  let suggested = "";
  for (const sentence of paragraph.split(/(?<=[.!?])\s+/)) {
    const next = suggested ? suggested + " " + sentence : sentence;
    if (next.length > 155) break;
    suggested = next;
  }
  if (!suggested) suggested = trimToWords(paragraph, 155);
  return { current: "", suggested, reason: "No meta description. Drafted from the opening sentence; edit it before using." };
}

// The site's name for titles: the homepage title's first part, else the hostname.
export function siteName(homeTitle, hostname) {
  const first = String(homeTitle || "").split(/\s[|–—·:-]\s|\s\|\s/)[0].trim();
  return first && first.length <= 40 ? first : String(hostname || "");
}

// llms.txt in the llmstxt.org layout: a name, a summary, then the pages with a short note each.
export function buildLlmsTxt({ name, summary, pages }) {
  const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
  const lines = ["# " + (clean(name) || "Site"), ""];
  if (clean(summary)) lines.push("> " + clean(summary), "");
  lines.push("## Pages", "");
  for (const page of pages) {
    const label = clean(page.title || page.url).replace(/[[\]]/g, "");
    const note = clean(page.description);
    lines.push("- [" + label + "](" + page.url + ")" + (note ? ": " + note : ""));
  }
  return lines.join("\n") + "\n";
}

const xmlEscape = value => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function buildSitemapXml(urls) {
  const unique = [...new Set(urls)];
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + unique.map(url => "  <url><loc>" + xmlEscape(url) + "</loc></url>").join("\n")
    + (unique.length ? "\n" : "")
    + "</urlset>\n";
}

// robots.txt advice. It only adds to a file that exists; it never removes or rewrites an existing rule.
export function robotsSuggestion({ robotsText, sitemapUrl }) {
  const text = String(robotsText ?? "");
  const namesSitemap = /^\s*Sitemap:/im.test(text);
  if (!text.trim()) {
    const lines = ["User-agent: *", "Allow: /"];
    if (sitemapUrl) lines.push("", "Sitemap: " + sitemapUrl);
    return { status: "missing", text: lines.join("\n") + "\n", reason: "No robots.txt. Add this file at the site root." };
  }
  if (!namesSitemap && sitemapUrl) {
    return { status: "no-sitemap-line", text: text.trimEnd() + "\n\nSitemap: " + sitemapUrl + "\n", reason: "robots.txt does not name the sitemap. Add the Sitemap line." };
  }
  return { status: "ok", text: null, reason: namesSitemap ? "robots.txt is present and names a sitemap." : "robots.txt is present. No sitemap was found to name." };
}

// Pages that did not load as HTML pages: a 404 or 410, a server error, or no answer at all.
export function missingPages(entries) {
  return entries
    .filter(entry => entry.status !== 200)
    .map(entry => ({
      url: entry.url,
      status: entry.status || 0,
      source: entry.source,
      problem: !entry.status ? "Could not be reached"
        : entry.status === 404 ? "Not found (404)"
        : entry.status === 410 ? "Gone (410)"
        : entry.status >= 500 ? "Server error (" + entry.status + ")"
        : "HTTP " + entry.status,
    }));
}

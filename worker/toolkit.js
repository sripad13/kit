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

// Listing kit: copy drafted only from the page's own text, and a checklist of directories by kind of business.
// Nothing here submits anything. The user reads each directory's rules and submits by hand.
export const LISTING_KINDS = {
  software: { label: "Software or app" },
  local: { label: "Local business" },
  ecommerce: { label: "Online store" },
  service: { label: "Agency or service" },
  creator: { label: "Creator or media" },
  course: { label: "Course or training" }
};
export const LISTING_COUNTRIES = { in: "India", us: "United States", other: "Another country" };

// Well-known sites only, in the order to do them. `kinds`: who it suits. `countries`: left out when it is not tied to one.
// `group`: "first" = the maps and pages customers check most; "next" = trade, review and country sites.
const DIRECTORIES = [
  { name: "Google Business Profile", url: "https://www.google.com/business/", group: "first", kinds: ["local", "service", "course"], note: "Only if customers visit you or you travel to them. Expect a verification step." },
  { name: "Bing Places", url: "https://www.bingplaces.com/", group: "first", kinds: ["local", "service", "course"], note: "Your listing on Bing Maps. Only for a real location or service area." },
  { name: "Apple Business", url: "https://business.apple.com/", group: "first", kinds: ["local", "service"], note: "Your place on Apple Maps. It replaced Apple Business Connect in 2026. Check that it covers your country." },
  { name: "Facebook page", url: "https://www.facebook.com/pages/create", group: "first", kinds: ["local", "ecommerce", "course", "creator"], note: "Use the same name, contact details and hours as your site." },
  { name: "LinkedIn page", url: "https://www.linkedin.com/company/setup/new/", group: "first", kinds: ["software", "service", "course", "creator"], note: "A company page with your real name and website." },

  { name: "Justdial", url: "https://www.justdial.com/Free-Listing", group: "next", kinds: ["local", "service", "course"], countries: ["in"], note: "Local search for Indian cities. A free listing exists; expect sales calls for paid plans." },
  { name: "Sulekha", url: "https://www.sulekha.com/", group: "next", kinds: ["local", "service", "course"], countries: ["in"], note: "Service providers by city. Check the terms before you pay for leads." },
  { name: "IndiaMART", url: "https://seller.indiamart.com/", group: "next", kinds: ["local", "ecommerce"], countries: ["in"], note: "For makers and suppliers who sell to other businesses. Free seller account available." },
  { name: "TradeIndia", url: "https://www.tradeindia.com/", group: "next", kinds: ["ecommerce"], countries: ["in"], note: "Business-to-business marketplace. Skip it if you sell only to consumers." },
  { name: "ExportersIndia", url: "https://www.exportersindia.com/", group: "next", kinds: ["ecommerce"], countries: ["in"], note: "For manufacturers and exporters." },
  { name: "Mappls (MapmyIndia)", url: "https://mappls.com/", group: "next", kinds: ["local"], countries: ["in"], note: "Indian maps app. Search for your place, then use its add-a-place option if it is missing." },

  { name: "Yelp for Business", url: "https://biz.yelp.com/", group: "next", kinds: ["local", "service"], countries: ["us", "other"], note: "Claim your page if one already exists. Outside the US, check that Yelp covers your country." },
  { name: "Better Business Bureau", url: "https://www.bbb.org/en/us/get-listed", group: "next", kinds: ["local", "service"], countries: ["us"], note: "US and Canada. A basic listing is separate from paid accreditation." },
  { name: "Nextdoor", url: "https://business.nextdoor.com/", group: "next", kinds: ["local"], countries: ["us"], note: "Neighbourhood recommendations for local trades and shops." },
  { name: "Yellow Pages", url: "https://www.yellowpages.com/", group: "next", kinds: ["local"], countries: ["us"], note: "Search for your business first; it may already be listed." },
  { name: "MapQuest", url: "https://www.mapquest.com/", group: "next", kinds: ["local"], countries: ["us"], note: "Check that your place shows the right address and hours." },
  { name: "Your chamber of commerce", url: "", group: "next", kinds: ["local", "service"], countries: ["us", "other"], note: "Membership is often paid. Join for the network, not for a link." },

  { name: "Foursquare", url: "https://foursquare.com/products/business-listings/", group: "next", kinds: ["local"], note: "Its place data is used by other apps. Search first, then claim or add." },
  { name: "OpenStreetMap", url: "https://www.openstreetmap.org/", group: "next", kinds: ["local"], note: "The open map many apps build on. Add plain facts only, no advertising text." },
  { name: "Tripadvisor", url: "https://www.tripadvisor.com/GetListedNew", group: "next", kinds: ["local"], note: "Only for hotels, food and things to do." },

  { name: "Product Hunt", url: "https://www.producthunt.com/", group: "next", kinds: ["software"], note: "For a launch. Read its current launch rules before you post." },
  { name: "G2", url: "https://www.g2.com/", group: "next", kinds: ["software"], note: "Software reviews. Reviews must come from real users." },
  { name: "Capterra", url: "https://www.capterra.com/", group: "next", kinds: ["software"], note: "Software directory. Needs a vendor account." },
  { name: "AlternativeTo", url: "https://alternativeto.net/", group: "next", kinds: ["software"], note: "People look here for replacements for an app they know." },
  { name: "Crunchbase", url: "https://www.crunchbase.com/", group: "next", kinds: ["software"], note: "Company profile that press and investors check." },

  { name: "Google Merchant Center", url: "https://merchants.google.com/", group: "first", kinds: ["ecommerce"], note: "Puts products in Google Shopping. Needs accurate prices and stock." },
  { name: "Microsoft Merchant Center", url: "https://ads.microsoft.com/", group: "next", kinds: ["ecommerce"], note: "The Bing version. It sits inside Microsoft Advertising." },
  { name: "Pinterest business account", url: "https://business.pinterest.com/", group: "next", kinds: ["ecommerce", "creator"], note: "Pins that link back to your own pages." },
  { name: "Trustpilot", url: "https://business.trustpilot.com/", group: "next", kinds: ["ecommerce", "course"], note: "Invite every real customer, not only the happy ones." },
  { name: "Clutch", url: "https://clutch.co/", group: "next", kinds: ["service"], note: "Agency directory. Useful once past clients will vouch for you." },
  { name: "YouTube channel", url: "https://www.youtube.com/", group: "first", kinds: ["creator"], note: "Link your site in the channel details and use the same description." },
  { name: "Apple Podcasts", url: "https://podcastsconnect.apple.com/", group: "next", kinds: ["creator"], note: "Only if you publish a podcast. Submit the feed once." },
  { name: "Spotify for Creators", url: "https://creators.spotify.com/", group: "next", kinds: ["creator"], note: "Only if you publish a podcast." }
];

export const LISTING_RULES = [
  "Look for your business on the site first. If a listing exists, claim it; a second one confuses customers.",
  "Use your real business name. Do not add a city or keywords to it.",
  "Use a real address. If you travel to customers, set a service area instead.",
  "Never buy reviews, write your own, or have staff post them without saying who they are.",
  "Do not pay a site only for a link. Skip any site that looks empty or off-topic.",
  "A few correct listings are worth more than hundreds of small ones. No listing guarantees a ranking."
];

export function listingDirectories(category, country) {
  return DIRECTORIES
    .filter(d => d.kinds.includes(category) && (!d.countries || d.countries.includes(country)))
    .sort((x, y) => (x.group === "first" ? 0 : 1) - (y.group === "first" ? 0 : 1))
    .map(({ name, url, note, group }) => ({ name, url, note, group }));
}

// Business details the site already states in its JSON-LD. Only copies what is there; blank when it is not.
export function extractBusiness(html) {
  const nodes = [];
  const walk = (value, depth) => {
    if (!value || typeof value !== "object" || depth > 6 || nodes.length > 200) return;
    if (Array.isArray(value)) { value.forEach(v => walk(v, depth + 1)); return; }
    nodes.push(value);
    walk(value["@graph"], depth + 1);
    walk(value.publisher, depth + 1);
  };
  for (const m of String(html ?? "").matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try { walk(JSON.parse(m[1]), 0); } catch { /* broken JSON-LD is reported by the page check */ }
  }
  const text = v => typeof v === "string" || typeof v === "number" ? decodeText(v).slice(0, 200) : "";
  const country = v => text(v && typeof v === "object" ? v.name : v);
  const typed = nodes.filter(n => [].concat(n["@type"] || []).some(t => /Business|Organization|Store|Restaurant|Hotel|Clinic|Dentist|Physician|Attorney|Corporation|School/i.test(String(t))));
  const best = typed.find(n => n.address && n.telephone) || typed.find(n => n.address || n.telephone) || typed[0];
  if (!best) return { name: "", street: "", city: "", town: "", phone: "", email: "" };
  const address = [].concat(best.address || [])[0];
  const parts = address && typeof address === "object" ? address : {};
  return {
    name: text(best.name),
    street: typeof address === "string" ? text(address) : text(parts.streetAddress),
    city: [text(parts.addressLocality), text(parts.addressRegion), text(parts.postalCode), country(parts.addressCountry)].filter(Boolean).join(", "),
    town: text(parts.addressLocality),
    phone: text([].concat(best.telephone || [])[0]),
    email: text([].concat(best.email || [])[0]).replace(/^mailto:/i, "")
  };
}

const firstSentence = text => String(text ?? "").split(/(?<=[.!?])\s+/)[0].trim();
const titleCore = text => String(text ?? "").split(/\s[|–—·:-]\s|\s\|\s/)[0].trim();

// Sentences joined up to a length. Falls back to a word cut if the first sentence is already too long.
function describe(text, max) {
  let out = "";
  for (const sentence of String(text ?? "").split(/(?<=[.!?])\s+/)) {
    const next = out ? out + " " + sentence : sentence;
    if (next.length > max) break;
    out = next;
  }
  return out || trimToWords(String(text ?? "").trim(), max);
}

export function buildListingKit(page, name = "", category = "software", country = "other") {
  const key = Object.hasOwn(LISTING_KINDS, category) ? category : "software";
  const place = Object.hasOwn(LISTING_COUNTRIES, country) ? country : "other";
  const kind = LISTING_KINDS[key];
  const candidates = [page.h1, titleCore(page.title), firstSentence(page.description), firstSentence(page.firstParagraph)]
    .map(text => trimToWords(String(text ?? "").trim(), 60))
    .filter(text => text.length >= 12);
  const taglines = [...new Set(candidates)].slice(0, 3);
  const sources = [...new Set([page.description, page.firstParagraph].filter(Boolean))];
  const joined = sources.join(" ");
  const limitations = [];
  if (!sources.length) limitations.push("The homepage has no description or opening paragraph to draw from. Write the copy yourself.");
  else if (joined.length < 200) limitations.push("The homepage has little text, so the longer descriptions are short. Add detail before you submit.");
  if (!taglines.length) limitations.push("No headline or title found. Write a tagline yourself.");
  limitations.push(
    "Copy is drafted only from this page. Check every fact (prices, locations, claims) before you use it.",
    "Submit each listing yourself. Read each directory's rules first; many need an account, a verified email or a business address.",
    "This tool does not create accounts or submit forms anywhere."
  );
  return {
    name,
    category: key,
    category_label: kind.label,
    country: place,
    country_label: LISTING_COUNTRIES[place],
    taglines,
    descriptions: {
      short: sources.length ? describe(page.description || page.firstParagraph, 160) : "",
      medium: sources.length ? describe(joined, 300) : "",
      long: sources.length ? describe(joined, 600) : ""
    },
    directories: listingDirectories(key, place),
    rules: LISTING_RULES,
    limitations
  };
}

// The site's platform, from markup only that platform writes. Blank when unsure: the user can pick it on the report.
export function detectPlatform(html) {
  const s = String(html ?? "");
  const generator = (s.match(/<meta\b[^>]*name\s*=\s*["']generator["'][^>]*>/gi) || []).join(" ");
  if (/wix\.com/i.test(generator) || /static\.parastorage\.com/i.test(s)) return "wix";
  if (/SQUARESPACE_CONTEXT|assets\.squarespace\.com/i.test(s)) return "squarespace";
  if (/webflow/i.test(generator) || /\bdata-wf-(?:site|page)\s*=/i.test(s)) return "webflow";
  if (/["'(=][^"'\s]*\/cdn\/shop\/|cdn\.shopify\.com\/s\/files|Shopify\.theme\b/i.test(s)) return "shopify";
  if (/wordpress/i.test(generator) || /["'(=][^"'\s]*\/wp-(?:content|includes)\//i.test(s)) return "wordpress";
  return "";
}

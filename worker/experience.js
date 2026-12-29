// AIO (can Google's AI Overviews and AI Mode use this page) and SXO (what a visitor meets after the click).
// Pure: kit-worker.js fetches the page and passes what it found. Both read the served HTML; they do not run a browser.
// AIO follows Google's own rule: no special markup, but the page must be indexable and allowed to show a snippet
// (developers.google.com/search/docs/fundamentals/ai-optimization-guide). Fail that and the AIO score is 0.
import { decodeText } from "./toolkit.js";

const count = text => (String(text).match(/\S+/g) || []).length;
const keywords = text => new Set(String(text).toLowerCase().match(/\p{L}{4,}/gu) || []);
const CTA = /\b(buy|shop|order|book|reserve|subscribe|sign ?up|register|join|donate|apply|download|try|start|get started|get (?:a |your )?(?:quote|demo|started)|request|contact|call|enquire|inquire|add to (?:cart|bag)|schedule|check|visit us|directions|whatsapp)\b/i;

export function aioChecks({ html, robotsMeta = "", robotsHeader = "", googlebotAllowed = true, googlebotRule = "", wordCount = 0 }) {
  // One rule per comma. A rule addressed to another crawler ("bingbot: noindex") does not count here.
  const rules = (robotsMeta + "," + robotsHeader).toLowerCase().split(",").map(r => r.trim().replace(/^googlebot\s*:\s*/, "").replace(/\s+/g, ""));
  const noindex = rules.includes("noindex") || rules.includes("none");
  const heldBack = /<(?:div|section)\b[^>]*\bdata-nosnippet\b[^>]*>(?:(?!<\/(?:div|section)>)[\s\S])*?<(?:h1|main|article)\b/i.test(html);
  const noSnippet = rules.includes("nosnippet") || rules.includes("max-snippet:0");
  const main = mainHtml(html);
  const paragraphs = [...main.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)].map(m => count(decodeText(m[1]))).filter(n => n > 3);
  const earlyAnswer = paragraphs.slice(0, 3).some(n => n >= 20 && n <= 90);
  const sections = [...main.matchAll(/<\/h[23]\s*>\s*<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)].filter(m => { const n = count(decodeText(m[1])); return n >= 20 && n <= 110; }).length;
  const facts = new Set(decodeText(main).match(/[$€£₹]\s?\d[\d,.]*|\d[\d,.]*\s?(?:%|percent|km|kg|cm|mm|mb|gb|hours?|days?|weeks?|months?|years?|minutes?)|\b(?:19|20)\d{2}\b/gi) || []).size;
  return [
    { ok: !noindex, gate: true, name: "Page may appear in AI Overviews", detail: noindex ? "A noindex setting keeps this page out of Google, and so out of AI Overviews and AI Mode." : "No noindex setting found in the page or its response headers.", tier: "fatal" },
    { ok: !noSnippet && !heldBack, gate: true, name: "Google may quote this page", detail: noSnippet ? "A nosnippet or max-snippet:0 setting stops Google quoting the page, which also rules out AI Overviews." : heldBack ? "The main content sits inside a data-nosnippet block, so Google may not quote it." : "No setting stops Google showing a snippet.", tier: "fatal" },
    { ok: googlebotAllowed, gate: true, name: "Googlebot may read this page for AI Overviews", detail: googlebotAllowed ? "robots.txt does not block Googlebot here." : "robots.txt blocks Googlebot: " + googlebotRule, tier: "fatal" },
    { ok: wordCount >= 120, name: "Text is in the page Google receives", detail: wordCount + " words in the served HTML.", tier: "revenue" },
    { ok: earlyAnswer, name: "Answer near the top", detail: earlyAnswer ? "One of the first three paragraphs is 20 to 90 words long." : "None of the first three paragraphs is a 20 to 90 word answer.", tier: "revenue" },
    { ok: sections >= 2, name: "Sections that stand on their own", detail: sections + " section heading(s) followed directly by a 20 to 110 word paragraph. Aim for 2 or more.", tier: "compounding" },
    { ok: facts >= 3, name: "Specific facts to quote", detail: facts + " prices, dates, amounts or percentages found in the main text. Aim for 3 or more.", tier: "compounding" }
  ];
}

export function sxoChecks({ html, title = "", h1 = "", images = [], responseMs = 0, wordCount = 0 }) {
  const main = mainHtml(html);
  const viewport = (html.match(/<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/i) || [""])[0];
  const zoomLocked = /user-scalable\s*=\s*(?:no|0)|maximum-scale\s*=\s*1(?:\.0+)?(?![\d.])/i.test(viewport);
  const phoneReady = /width\s*=\s*device-width/i.test(viewport) && !zoomLocked;
  const afterH1 = main.split(/<\/h1\s*>/i)[1];
  const opening = afterH1 === undefined ? 0 : count(decodeText(afterH1.split(/<h[1-6]\b/i)[0]));
  const lead = decodeText(h1 + " " + main).split(/\s+/).slice(0, 200).join(" ");
  const promised = [...keywords(title.split(/\s[|–—·-]\s/)[0])], leadWords = keywords(lead);
  const kept = promised.filter(w => leadWords.has(w)).length;
  const actions = [...main.matchAll(/<(a|button)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map(m => decodeText(m[2])).filter(t => t && t.length <= 40 && CTA.test(t));
  const reach = /href\s*=\s*["'](?:tel:|mailto:|https:\/\/(?:wa\.me|api\.whatsapp\.com))/i.test(html) || /<a\b[^>]*href\s*=\s*["'][^"']*contact/i.test(html);
  const head = (html.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i) || ["", ""])[1];
  const blocking = (head.match(/<script\b[^>]*\bsrc\s*=[^>]*>/gi) || []).filter(t => !/\b(?:async|defer)\b|type\s*=\s*["']module["']/i.test(t)).length;
  const sized = images.filter(t => /\bwidth\s*=/i.test(t) && /\bheight\s*=/i.test(t) || /\bstyle\s*=\s*["'][^"']*aspect-ratio/i.test(t)).length;
  const lengths = [...main.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)].map(m => count(decodeText(m[1]))).filter(Boolean);
  const longParagraphs = lengths.filter(n => n > 100).length;
  const subheads = (main.match(/<h[23]\b/gi) || []).length, needed = wordCount > 600 ? 3 : 0;
  return [
    { ok: phoneReady, name: "Works on phones", detail: !viewport ? "No viewport setting, so phones show a shrunken desktop page." : zoomLocked ? "The page stops visitors zooming in." : phoneReady ? "Fits the phone's width and allows zooming." : "The viewport setting does not use the phone's width.", tier: "revenue" },
    { ok: opening >= 8, name: "Clear opening", detail: afterH1 === undefined ? "No main heading, so visitors get no clear start." : opening + " words between the main heading and the next one. Say what this is and who it is for.", tier: "revenue" },
    { ok: !promised.length || kept * 2 >= promised.length, name: "Page keeps the title's promise", detail: promised.length ? kept + " of " + promised.length + " key words from the title appear in the first 200 words." : "No key words in the title to compare.", tier: "revenue" },
    { ok: actions.length > 0, name: "Next step is clear", detail: actions.length ? "Found: " + actions[0] + "." : "No button or link in the main content says what to do next, such as Book, Buy or Contact.", tier: "revenue" },
    { ok: reach, name: "Easy to get in touch", detail: reach ? "A phone, email, WhatsApp or contact link is present." : "No phone, email or contact link found on this page.", tier: "compounding" },
    { ok: responseMs <= 1000, name: "Server answers quickly", detail: "The page took " + responseMs + " ms to start arriving, redirects included. One reading from our server; aim for under 1,000 ms.", tier: "compounding" },
    { ok: blocking <= 3, name: "Scripts do not hold up the page", detail: blocking + " script(s) in the head load before anything shows. Aim for 3 or fewer.", tier: "compounding" },
    { ok: !images.length || sized / images.length >= 0.8, name: "Layout stays still while loading", detail: images.length ? sized + " of " + images.length + " images reserve their space." : "No images on this page.", tier: "compounding" },
    { ok: !longParagraphs && subheads >= needed, name: "Easy to scan", detail: longParagraphs + " paragraph(s) over 100 words; " + subheads + " subheading(s) for " + wordCount + " words.", tier: "compounding" }
  ];
}

// A page Google may not index, crawl or quote cannot appear in AI Overviews, whatever else is good about it.
export function aioScore(checks) {
  if (checks.some(c => c.gate && !c.ok)) return 0;
  return Math.round(checks.filter(c => c.ok).length / checks.length * 100);
}

function mainHtml(html) {
  const body = (String(html).match(/<body\b[^>]*>([\s\S]*)<\/body\s*>/i) || ["", String(html)])[1].replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const main = body.match(/<main\b[^>]*>([\s\S]*)<\/main\s*>/i);
  return main ? main[1] : body.replace(/<(nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
}

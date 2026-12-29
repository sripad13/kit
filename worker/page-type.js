// Is this page an article (news, blog post, guide)? Pure. Decides which checks apply, so a homepage is not marked down
// for having no author or publish date. When unsure it says no: a missed article check is better than a false alarm.
const ARTICLE_TYPES = new Set(["article", "newsarticle", "blogposting", "reportagenewsarticle", "analysisnewsarticle", "opinionnewsarticle", "reviewnewsarticle", "techarticle", "scholarlyarticle", "liveblogposting"]);

export function isArticlePage({ html, url, schemaTypes = [] }) {
  const path = new URL(url).pathname;
  if (path === "/" || /^\/index\.\w+$/i.test(path)) return false;
  if (/<meta\b[^>]*property\s*=\s*["']article:published_time["']/i.test(html)) return true;
  if (/<meta\b(?=[^>]*property\s*=\s*["']og:type["'])(?=[^>]*content\s*=\s*["']article["'])[^>]*>/i.test(html)) {
    // Many WordPress sites mark every page as og:type article, so it needs a date or byline to back it up.
    if (/<time\b|rel\s*=\s*["']author["']|class\s*=\s*["'][^"']*\b(?:byline|entry-date|post-date|author)\b/i.test(html)) return true;
  }
  // A listing page (a blog's front page) carries several article cards; an article page has one.
  const articles = (html.match(/<article\b/gi) || []).length;
  if (schemaTypes.some(t => ARTICLE_TYPES.has(String(t).toLowerCase())) && articles <= 1) return true;
  return /\/(?:blog|news|articles?|posts?|stories|story|guides?|insights)\/[^/]+/i.test(path) || /\/20\d{2}\/\d{1,2}\/[^/]+/.test(path);
}

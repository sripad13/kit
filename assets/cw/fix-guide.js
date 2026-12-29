/* Citewize fix guide: for every check, where to go on the site's platform and what to do there.
   PLACES holds the menu path per platform, TOPICS the steps, NAMES maps each check name to a topic.
   A new check in the Worker needs a line in NAMES; tests/fix-guide.test.mjs fails without one. */
(() => {
  // The Worker imports this file too (for its MCP tool), and has no window.
  const root = typeof window === 'undefined' ? globalThis : window;
  const CW = root.CW || (root.CW = { esc: String });
  const PLATFORMS = { wordpress: 'WordPress', shopify: 'Shopify', wix: 'Wix', squarespace: 'Squarespace', webflow: 'Webflow', other: 'Custom site or other' };
  const all = text => Object.fromEntries(Object.keys(PLATFORMS).map(k => [k, text]));

  const PLACES = {
    page: {
      wordpress: 'Pages or Posts → open this page in the editor',
      shopify: 'Open the item: Products, Online Store → Pages, or Content → Blog posts. Homepage: Online Store → Themes → Customize',
      wix: 'Site dashboard → Edit Site → open this page',
      squarespace: 'Pages panel → open this page → Edit',
      webflow: 'Designer → Pages → open this page',
      other: 'This page in your CMS, or its content or template file'
    },
    seo: {
      wordpress: 'Open the page in the editor → the box from your SEO plugin (Yoast SEO, Rank Math). No plugin yet? Plugins → Add New',
      shopify: 'Open the page, product or post → Search engine listing → Edit. Homepage: Online Store → Preferences',
      wix: 'Editor → Pages & Menu → More Actions next to the page → SEO basics',
      squarespace: 'Pages panel → gear icon next to the page → SEO',
      webflow: 'Pages → gear icon next to the page → SEO settings, then publish',
      other: 'The <head> section of this page\'s HTML or template'
    },
    canonical: {
      wordpress: 'Open the page in the editor → your SEO plugin\'s box → Advanced → Canonical URL',
      shopify: 'Online Store → Themes → Edit code → layout/theme.liquid. Most themes already include the tag',
      wix: 'Wix adds it for you. To change it: Editor → Pages & Menu → More Actions next to the page → SEO basics → Advanced',
      squarespace: 'Squarespace adds it for you. If it is missing or wrong, ask their support',
      webflow: 'Site settings → SEO → the global canonical tag, or this page\'s custom code',
      other: 'The <head> section of this page\'s HTML or template'
    },
    social: {
      wordpress: 'Open the page in the editor → your SEO plugin\'s box → Social',
      shopify: 'Online Store → Preferences → Social sharing image, and the page\'s Search engine listing',
      wix: 'Editor → Pages & Menu → More Actions next to the page → Social share',
      squarespace: 'Pages panel → gear icon next to the page → Social Image',
      webflow: 'Pages → gear icon next to the page → Open Graph settings, then publish',
      other: 'The <head> section of this page\'s HTML or template'
    },
    head: {
      wordpress: 'A header code plugin such as WPCode, or header.php in a child theme',
      shopify: 'Online Store → Themes → menu next to your theme → Edit code → layout/theme.liquid',
      wix: 'Site dashboard → Settings → Custom Code',
      squarespace: 'Pages panel → Custom Code → Code Injection (only on plans that include it)',
      webflow: 'Page settings → Custom code → Inside <head> tag, then publish',
      other: 'The <head> section of this page\'s HTML or template'
    },
    schema: {
      wordpress: 'Open the page in the editor → your SEO plugin\'s box → Schema. Site-wide details are in the plugin\'s own settings',
      shopify: 'Online Store → Themes → Edit code → the template or section for this page. Many themes already add product markup',
      wix: 'Editor → Pages & Menu → More Actions next to the page → SEO basics → Advanced → Structured data markup',
      squarespace: 'Pages panel → gear icon next to the page → Advanced → Page Header Code Injection (only on plans that include it)',
      webflow: 'Page settings → Schema markup, then publish',
      other: 'A <script type="application/ld+json"> block in this page\'s HTML'
    },
    robots: {
      wordpress: 'Yoast SEO → Tools → File editor, or Rank Math → General Settings → Edit robots.txt',
      shopify: 'Online Store → Themes → Edit code → Templates → robots.txt.liquid. Save a copy of your current /robots.txt first',
      wix: 'Site dashboard → SEO & GEO → Tools and settings → Robots.txt Editor',
      squarespace: 'Settings → Crawlers. Squarespace writes the file; you can only switch the crawler blocks on or off',
      webflow: 'Site settings → SEO → Indexing, then publish',
      other: 'The robots.txt file in your site\'s root folder'
    },
    noindex: {
      wordpress: 'Settings → Reading → "Discourage search engines" must be off. Then open the page → SEO plugin box → Advanced',
      shopify: 'Online Store → Preferences → make sure the store password is off. Then Themes → Edit code and search for "noindex"',
      wix: 'Editor → Pages & Menu → More Actions next to the page → SEO basics → the setting that lets search engines index the page',
      squarespace: 'Pages panel → gear icon next to the page → SEO → "Hide page from search results" must be off. Also check Settings → Crawlers',
      webflow: 'Page settings → the indexing option in SEO settings. Also Site settings → SEO → Indexing',
      other: 'The robots meta tag in this page\'s <head>, and any X-Robots-Tag header your server sends'
    },
    sitemap: {
      wordpress: 'WordPress makes one at /wp-sitemap.xml. With Yoast SEO: Settings → Site features → XML sitemaps',
      shopify: 'Made for you at /sitemap.xml. If it does not open, check that the store password is off',
      wix: 'Made for you. See Site dashboard → SEO & GEO → Tools and settings',
      squarespace: 'Made for you at /sitemap.xml. If it does not open, check that the site is public',
      webflow: 'Site settings → SEO → Sitemap → Auto-generate sitemap: Yes, then publish',
      other: 'Your site generator\'s sitemap option, or a sitemap.xml file in the root folder'
    },
    llms: {
      wordpress: 'Yoast SEO → Settings → Site features → llms.txt, or upload the file to the site\'s root folder through your host',
      shopify: 'Shopify serves one for you. To change it: Themes → Edit code → Templates → add llms.txt.liquid',
      wix: 'Site dashboard → SEO & GEO → Tools and settings. If there is no llms.txt option, skip this one',
      squarespace: 'Squarespace has no upload for files at the site root that we know of. This one is optional, so you can skip it',
      webflow: 'Site settings → SEO → LLMs.txt → Upload file',
      other: 'An llms.txt file in your site\'s root folder'
    },
    rootfile: {
      wordpress: 'Your host\'s file manager or FTP → the site\'s root folder',
      shopify: 'Shopify does not take uploads at the site root. A developer can add it through a proxy such as Cloudflare',
      wix: 'Wix does not take uploads at the site root. A developer can advise on a proxy',
      squarespace: 'Squarespace does not take uploads at the site root. A developer can add it through a proxy such as Cloudflare',
      webflow: 'Ask a developer: this needs a file at the site root or a proxy such as Cloudflare',
      other: 'The site\'s root folder on your server or in your project'
    },
    images: {
      wordpress: 'Select the image in the editor → Alternative text in the sidebar, or Media → Library',
      shopify: 'Open the product or page → select the image → edit its alt text',
      wix: 'Editor → select the image → Settings → the description (alt text) field',
      squarespace: 'Edit the page → open the image block → Image alt text',
      webflow: 'Designer → select the image → settings → Alt text, then publish',
      other: 'The <img> tags in this page\'s HTML, or the image fields in your CMS'
    },
    theme: {
      wordpress: 'Your page builder, or the theme\'s template files in a child theme',
      shopify: 'Online Store → Themes → Edit code → the section or template for this page',
      wix: 'Wix writes this part of the page. Change what you can in the Editor, then ask Wix support about the rest',
      squarespace: 'Squarespace writes this part of the page. Change what you can in the page editor, then ask their support about the rest',
      webflow: 'Designer → select the element → settings, then publish',
      other: 'This page\'s HTML or template'
    },
    server: {
      wordpress: 'Your hosting control panel, or your Cloudflare dashboard if you use it',
      shopify: 'Shopify runs the server. Check Settings → Domains, then ask Shopify support',
      wix: 'Wix runs the server. Check your domain settings in the dashboard, then ask Wix support',
      squarespace: 'Squarespace runs the server. Check your domain and SSL settings, then ask their support',
      webflow: 'Webflow runs the server. Check Site settings → Publishing, then ask their support',
      other: 'Your web server or CDN settings (for example nginx, Apache or Cloudflare)'
    },
    redirects: {
      wordpress: 'A redirect plugin, or the redirects feature in your SEO plugin',
      shopify: 'Content → Menus (or Online Store → Navigation) → URL redirects',
      wix: 'Site dashboard → SEO & GEO → Tools and settings → URL Redirect Manager',
      squarespace: 'Settings → Developer Tools → URL Mappings',
      webflow: 'Site settings → Publishing → 301 redirects',
      other: 'Your server\'s or host\'s redirect rules'
    },
    menu: {
      wordpress: 'Appearance → Menus, or Appearance → Editor → Navigation',
      shopify: 'Content → Menus (or Online Store → Navigation)',
      wix: 'Editor → Pages & Menu',
      squarespace: 'Pages panel → Main navigation, or edit the footer',
      webflow: 'Designer → your navbar or footer component',
      other: 'Your header or footer template'
    },
    product: all('Your product\'s own code. This is a job for a developer')
  };

  const URL_SLOT = '{url}', SITE_SLOT = '{site}';
  const TOPICS = {
    title: { place: 'seo', steps: ['Write a title of 40 to 60 characters that names what this page offers.', 'Put the words a customer would search for near the start.', 'Make it different from every other page on the site.'] },
    meta: { place: 'seo', steps: ['Write one or two plain sentences on what the page offers and who it is for.', 'Include one real detail: a price, a place or a number.'] },
    metadata: { place: 'seo', steps: ['Fill in the title (40 to 60 characters) and the description (one or two sentences).', 'Check that the page has a canonical address. Most platforms and SEO plugins add it for you.'] },
    h1: { place: 'page', steps: ['Keep one main heading (Heading 1) that says what the page is about.', 'Change any other Heading 1 to Heading 2.', 'If there is none, turn the page\'s main headline into Heading 1.'] },
    titleh1: { place: 'seo', steps: ['Compare the search title with the main heading on the page.', 'Use the same key words in both. They do not need to be identical.'] },
    year: { place: 'page', steps: ['Update the facts on the page first.', 'Then change the year in the title and main heading. Leave it if the page is about that past year.'] },
    headings: { place: 'page', steps: ['Break the page into sections, each with its own Heading 2.', 'Use Heading 3 only inside a Heading 2 section. Do not skip levels.', 'Use real heading styles, not bold text.'] },
    canonical: { place: 'canonical', steps: ['Set the canonical address to this page\'s own full address.', 'If it points somewhere else on purpose, because this page is a copy, leave it.'], snippet: '<link rel="canonical" href="' + URL_SLOT + '">' },
    internal: { place: 'page', steps: ['Link to at least three related pages from the main text, not only from the menu.', 'Use words that describe the page you link to, not "click here".'] },
    depth: { place: 'page', steps: ['Answer what a buyer asks: what it is, who it is for, what it costs and how it works.', 'Add facts and examples. Do not pad the page to reach a word count.'] },
    social: { place: 'social', steps: ['Add a sharing title, a description and an image, ideally 1200 × 630 pixels.', 'If your platform has no field for a tag, paste the code shown and replace the text.'], snippet: '<meta property="og:title" content="Page title">\n<meta property="og:description" content="One sentence about the page">\n<meta property="og:image" content="' + SITE_SLOT + 'share-image.jpg">\n<meta name="twitter:card" content="summary_large_image">' },
    faq: { place: 'page', steps: ['List three to five questions customers really ask you.', 'Add each as a heading with a two or three sentence answer under it.'] },
    questions: { place: 'page', steps: ['Pick one or two section headings and reword them as the question a customer would type.', 'Answer the question in the first sentence below the heading.'] },
    table: { place: 'page', steps: ['Put prices, sizes or comparisons in a real table, not an image.', 'Mark the first row as a header row in the table settings.', 'Skip this if the page has nothing to compare.'] },
    answer: { place: 'page', steps: ['Start the section with a direct answer of 40 to 60 words.', 'Make it understandable on its own, without the text around it.'] },
    schema: { place: 'schema', steps: ['Choose the type that matches the page: Article for a post, Product for a product, LocalBusiness for a local business.', 'Fill in only facts that a visitor can see on the page.', 'Test the page at search.google.com/test/rich-results.'], snippet: '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "Organization",\n  "name": "Your business name",\n  "url": "' + SITE_SLOT + '",\n  "logo": "' + SITE_SLOT + 'logo.png"\n}\n</script>' },
    schemaerr: { place: 'schema', steps: ['Paste the page address into validator.schema.org to see the exact line that is broken.', 'Common causes are a missing comma, curly quotes, or a comma after the last item.', 'Fix or remove the broken block.'] },
    article: { place: 'schema', steps: ['For a news or blog page, add or complete Article markup with the fields shown.', 'Use the real author, publisher and dates shown on the page.', 'Skip this if the page is not an article.'], snippet: '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "Article",\n  "headline": "Your headline",\n  "mainEntityOfPage": "' + URL_SLOT + '",\n  "datePublished": "YYYY-MM-DD",\n  "dateModified": "YYYY-MM-DD",\n  "author": { "@type": "Person", "name": "Author name" },\n  "publisher": { "@type": "Organization", "name": "Your business name" }\n}\n</script>' },
    sources: { place: 'page', steps: ['Find each claim, number or quote and say where it comes from.', 'Link to the original source, not to another article about it.'] },
    dates: { place: 'page', steps: ['Show the published date near the headline, and an updated date when you change facts.', 'Write full dates in the text, not "today" or "last week".', 'Change the updated date only when the content really changed.'] },
    robots: { place: 'robots', steps: ['Open /robots.txt on your site to see whether it loads.', 'If it is missing, create it with the lines shown.'], snippet: 'User-agent: *\nAllow: /\n\nSitemap: ' + SITE_SLOT + 'sitemap.xml' },
    sitemap: { place: 'sitemap', steps: ['Turn the sitemap on, then open its address to check that it loads.', 'Submit it in Google Search Console under Sitemaps.', 'Add a "Sitemap:" line with its full address to robots.txt.'] },
    files: { place: 'sitemap', steps: ['Open /robots.txt and /sitemap.xml on your site to see which one is missing.', 'Turn on the sitemap, then add its full address to robots.txt.'], snippet: 'User-agent: *\nAllow: /\n\nSitemap: ' + SITE_SLOT + 'sitemap.xml' },
    noindex: { place: 'noindex', steps: ['Decide whether this page should appear in search. If not, leave it as it is.', 'If it should, turn off the setting that hides it.', 'Ask Google to recrawl it: Search Console → URL Inspection → Request indexing.'] },
    unblock: { place: 'robots', steps: ['Find the "Disallow" rule under the name of the blocked crawler, or under "User-agent: *".', 'Remove it, or add an allow group like the one shown for each crawler you want.', 'If robots.txt already allows it, your firewall or CDN is blocking it. In Cloudflare, look under Security for bot settings.', 'Blocking AI training crawlers is your choice. It does not have to be fixed.'], snippet: 'User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /' },
    firewall: { place: 'server', steps: ['Look for bot protection or a "verify you are human" page in your CDN or firewall.', 'Allow verified search and AI assistant bots. Keep the protection on for everything else.'] },
    notfound: { place: 'server', steps: ['Open a made-up address on your site. You should see a "not found" page.', 'Set the site to return HTTP status 404 for it, not 200 and not a redirect to the homepage.', 'On a single-page app, set this in the hosting rules or the server.'] },
    viewport: { place: 'head', steps: ['Add this line once, inside the <head>. Most themes already include it.'], snippet: '<meta name="viewport" content="width=device-width, initial-scale=1">' },
    refresh: { place: 'redirects', steps: ['Remove the meta refresh tag from the page\'s code.', 'Add a 301 redirect from the old address to the new one instead.'] },
    charset: { place: 'head', steps: ['Add this as the first line inside the <head>.'], snippet: '<meta charset="utf-8">' },
    hsts: { place: 'server', steps: ['First make sure every page and subdomain works over https.', 'Then turn on HSTS. Start with a short time such as one day, because it is hard to undo.'], snippet: 'Strict-Transport-Security: max-age=86400' },
    https: { place: 'server', steps: ['Turn on the SSL certificate and redirect http to https.', 'If the detail mentions "noindex", turn off the setting that hides this page from search.'] },
    cleanup: { place: 'page', steps: ['Read the page aloud and delete leftover template text and stray characters.', 'Replace stock phrases with a fact only you could write: a number, a name or an example.'] },
    paragraphs: { place: 'page', steps: ['Keep one idea to a paragraph, about two to four sentences.', 'Use real paragraphs, not line breaks.'] },
    alt: { place: 'images', steps: ['For each image that carries meaning, describe what it shows in one short sentence.', 'Leave the description empty only for pure decoration.'] },
    dimensions: { place: 'theme', steps: ['Set a width and height on each image so the page does not jump while loading.', 'If your builder adds images for you, re-insert them with its normal image block.'], snippet: '<img src="photo.webp" width="1200" height="800" alt="What the photo shows">' },
    lazy: { place: 'theme', steps: ['Turn on lazy loading for images further down the page.', 'Do not use it on the first large image.'], snippet: '<img src="photo.webp" loading="lazy" width="1200" height="800" alt="What the photo shows">' },
    formats: { place: 'images', steps: ['Save large images as WebP or AVIF and upload them again.', 'Replace any BMP or TIFF files.'] },
    linknames: { place: 'theme', steps: ['Find links that are only an icon or are empty.', 'Add visible text or an aria-label that says where the link goes.', 'Remove links that go nowhere.'], snippet: '<a href="/contact/" aria-label="Contact us">…</a>' },
    author: { place: 'page', steps: ['Show the author\'s name on the page and link it to a short bio.', 'Add the same name, and your business as publisher, to the page\'s Article markup.'] },
    about: { place: 'menu', steps: ['Create an About page and a Contact page if you do not have them.', 'Link both from the header or footer so they appear on every page.'] },
    org: { place: 'schema', steps: ['Add this markup to the homepage and replace the example values.', 'List only profiles that you own.'], snippet: '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "Organization",\n  "name": "Your business name",\n  "url": "' + SITE_SLOT + '",\n  "logo": "' + SITE_SLOT + 'logo.png",\n  "sameAs": ["https://www.linkedin.com/company/your-page"]\n}\n</script>' },
    llms: { place: 'llms', steps: ['This file is optional. Do the higher items first.', 'Get a draft from our Site tools page, then edit it.', 'Publish it so that it opens at /llms.txt.'], link: ['/site-tools/', 'Draft it with Site tools'] },
    ssr: { place: 'theme', steps: ['Open the page, choose View source and search for a sentence from the main text.', 'If it is missing, the text is added by JavaScript. Turn on server rendering or prerendering in your framework.', 'Put the main content inside a <main> or <article> element.'] },
    definitions: { place: 'page', steps: ['Explain each specialist term in one sentence the first time you use it.', 'Skip this if the page has no terms to explain.'] },
    speakable: { place: 'schema', steps: ['This is optional and has limited use. Most sites can skip it.', 'News sites can add Speakable markup that points to the headline and summary.'] },
    entities: { place: 'page', steps: ['Name the people, places, products and organisations in full in the first paragraph.', 'Use the same name for the same thing throughout.'] },
    draftaddress: { place: 'canonical', steps: ['Choose the final address: short, lower case, with words from the headline.', 'Set it as the canonical address when you publish.'] },
    markdown: { place: 'rootfile', steps: ['This is optional. Do it after the basics.', 'Publish a text version of your key pages as /llms-full.txt.'] },
    lang: { place: 'theme', steps: ['Set the language on the page\'s opening html tag. Most platforms do this from the site\'s language setting.'], snippet: '<html lang="en">' },
    offer: { place: 'schema', steps: ['Describe what you sell with the markup shown, one block for each product or plan.', 'The price must match the price that visitors see.'], snippet: '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "Product",\n  "name": "Product or plan name",\n  "description": "One sentence about it",\n  "offers": {\n    "@type": "Offer",\n    "price": "0.00",\n    "priceCurrency": "USD",\n    "url": "' + URL_SLOT + '"\n  }\n}\n</script>' },
    pricing: { place: 'menu', steps: ['Create a pricing page with prices in text, not in an image.', 'Link it from the main menu. If prices vary, give a starting price or a range.'] },
    docs: { place: 'menu', steps: ['Put your help pages or guides on one public page.', 'Link it from the header or footer.'] },
    contact: { place: 'menu', steps: ['Add a Contact link to the header or footer.', 'Give at least one way to reach a person: email, phone or a form.'] },
    signup: { place: 'menu', steps: ['Add a plain text link such as "Sign up" or "Log in" to the header.', 'Skip this if your site has no accounts.'] },
    buy: { place: 'page', steps: ['Add a clear Buy, Order or Subscribe link that goes straight to checkout.', 'Skip this if you sell only by quote, and link to Contact instead.'] },
    forms: { place: 'theme', steps: ['Give every form field a visible label. A placeholder alone is not enough.'], snippet: '<label for="email">Email</label>\n<input id="email" name="email" type="email">' },
    captcha: { place: 'theme', steps: ['Remove the CAPTCHA from pages people only read.', 'Keep it on the forms that attract spam, or use an invisible check there.'] },
    securitytxt: { place: 'rootfile', steps: ['Create the file /.well-known/security.txt with the two lines shown.', 'Use an address you read, and update the expiry date every year.'], snippet: 'Contact: mailto:security@yourdomain.com\nExpires: YYYY-12-31T23:59:00Z' },
    api: { place: 'product', steps: ['This matters only if your product has an API. If not, skip it.', 'Ask your developer to publish the document this check asks for and link it from your help pages and llms.txt.'] },
    webmcp: { place: 'product', steps: ['This is new and optional. Most sites can skip it.', 'If your site has key actions such as search or booking, ask your developer to expose them as WebMCP tools.'] },
    agentpay: { place: 'product', steps: ['This is new and optional. Most sites can skip it.', 'If you want agents to pay, ask your payment provider which agent payment standards it supports.'] },
    snippet: { place: 'noindex', steps: ['Remove "nosnippet" and "max-snippet:0" from the page\'s robots setting, and any data-nosnippet around the main text.', 'Check the response headers too: a server or CDN can send the same rule as X-Robots-Tag.', 'If it is on by choice, leave it. The page then cannot be quoted in AI Overviews.', 'Also look in Google Search Console → Settings → Search generative AI. We cannot see that setting; "Exclude" keeps the whole site out.'] },
    facts: { place: 'page', steps: ['Swap vague words for real details: prices, sizes, dates, times or results.', 'Use only numbers you can back up, and say where outside figures come from.'] },
    opening: { place: 'page', steps: ['Straight after the main heading, add one or two sentences: what this is, who it is for and why it helps.', 'Put it before any image slider, menu or list.'] },
    promise: { place: 'page', steps: ['Read your search title, then the first screen of the page. The page should deliver what the title says.', 'Use the title\'s key words in the main heading or the first paragraph, or change the title to match the page.'] },
    cta: { place: 'page', steps: ['Decide the one thing a visitor should do next: book, buy, call or ask.', 'Add a button for it near the top and again at the end.', 'Name the action, such as "Book a visit", not "Click here" or "Submit".'] },
    speed: { place: 'server', steps: ['Run the check again first. A single slow reading can be chance.', 'Turn on page caching or a CDN, and remove extra redirects on the way to the page.', 'Test real visitor speed at pagespeed.web.dev.'] },
    scripts: { place: 'head', steps: ['List the scripts in the page\'s head. Remove apps, plugins and trackers you no longer use.', 'Ask your developer to add "defer" to the rest where it is safe, then test the page.'], snippet: '<script src="/script.js" defer></script>' },
    scan: { place: 'page', steps: ['Split paragraphs longer than about 100 words.', 'On a long page, add a subheading every few paragraphs that says what follows.'] },
    missing: { place: 'redirects', steps: ['If the page moved, add a 301 redirect from the old address to the new one.', 'If it is gone for good, remove the links to it and take it out of the sitemap.', 'If it should exist, restore or republish it.'] }
  };

  const NAMES = {
    title: ['Title tag', 'Headline length'],
    meta: ['Meta description'],
    metadata: ['Clear page framing', 'SEO and social metadata', 'Title and description say what the site is'],
    h1: ['Single H1 heading', 'Single primary heading', 'One clear H1'],
    titleh1: ['Title and H1 agree'],
    year: ['Current year in title or H1'],
    headings: ['Heading hierarchy', 'Information hierarchy', 'Question-friendly structure', 'Semantic subheadings', 'Subheadings and content hierarchy'],
    canonical: ['Canonical URL', 'Canonical URL validity', 'Canonical consistency', 'Canonical URL declared'],
    internal: ['Links', 'Contextual internal links'],
    depth: ['Main content depth', 'Answer context', 'Readable content volume'],
    social: ['Open Graph metadata', 'X/Twitter card metadata'],
    faq: ['Questions and FAQs', 'FAQ structure', 'FAQ or explanatory answers', 'Common questions are answered on-page'],
    questions: ['Question headings', 'Question-led headings', 'Question-led subheadings'],
    table: ['Data table'],
    answer: ['Extractable answer paragraphs', 'Answer near the top', 'Sections that stand on their own', 'Concise answer blocks', 'Direct, self-contained opening'],
    schema: ['Relevant structured data', 'Machine-readable entities', 'Valid JSON-LD syntax', 'Valid JSON-LD structured data', 'Recognised schema types'],
    schemaerr: ['JSON-LD parse errors'],
    article: ['Article / NewsArticle schema', 'Schema headline', 'Schema author identity', 'Schema publisher identity', 'Schema publication date', 'Schema modification date', 'Schema canonical entity'],
    sources: ['Source attribution', 'External references', 'Source citations and references', 'Source references'],
    dates: ['Temporal context', 'Publication date transparency', 'Update transparency', 'Publication and update dates', 'Publication date'],
    robots: ['robots.txt availability', 'robots.txt', 'robots.txt is published'],
    sitemap: ['XML sitemap availability', 'XML sitemap', 'Sitemap is discoverable'],
    files: ['AI and search discovery files'],
    noindex: ['Indexing directives', 'Page may appear in AI Overviews'],
    unblock: ['Googlebot robots.txt access', 'Googlebot may read this page for AI Overviews', 'Search and AI bot access', 'AI assistants and search agents may fetch this page'],
    firewall: ['Page answers agents without a block or challenge'],
    notfound: ['Unknown pages return 404'],
    viewport: ['Mobile viewport', 'Works on phones'], refresh: ['HTML redirect usage'], charset: ['Character encoding'], hsts: ['HSTS response header'],
    https: ['Secure delivery and index directives'],
    cleanup: ['Repeated-character noise', 'Generic AI-writing phrases', 'Placeholder content'],
    paragraphs: ['Paragraph structure', 'Paragraph readability'],
    alt: ['Image alt attributes', 'Non-empty image descriptions', 'Accessible image descriptions'],
    dimensions: ['Image dimensions', 'Layout stays still while loading'], lazy: ['Lazy loading'], formats: ['Modern image formats'],
    linknames: ['Descriptive link names', 'Anchor destinations', 'Links have readable names'],
    author: ['Author attribution', 'Author and publisher identity', 'Named author'],
    about: ['Publisher identity', 'Publisher transparency links', 'Publisher transparency signals'],
    org: ['Entity and organisation context', 'Organization/WebSite entity in JSON-LD', 'Entity links to official profiles (sameAs)'],
    llms: ['llms.txt', 'llms.txt content', 'llms.txt is published', 'llms.txt has a title, summary and links'],
    ssr: ['Readable server-delivered content', 'Text is in the page Google receives', 'HTML structure and JavaScript dependency', 'Meaningful text without running JavaScript', 'Page is not an empty JavaScript shell'],
    definitions: ['Definitions and explanatory markup'], speakable: ['Speakable content hints'], entities: ['Clear subject and key entities'],
    draftaddress: ['Article URL and canonical target'],
    markdown: ['Markdown version is available to agents'], lang: ['Language is declared'],
    offer: ['Product/SoftwareApplication/Service described in JSON-LD', 'Prices are machine-readable'],
    pricing: ['Pricing is discoverable'], docs: ['Docs or help are linked'], contact: ['Human handoff is available', 'Easy to get in touch'],
    signup: ['Sign-up or sign-in entry point is linked'], buy: ['Purchase path is linked'], forms: ['Form fields are labelled'],
    captcha: ['No CAPTCHA on the entry page'], securitytxt: ['security.txt lists an operator contact'],
    api: ['Machine-readable API description', 'MCP server is advertised', 'OAuth metadata for agent sign-in'],
    webmcp: ['WebMCP tools exposed in the page'], agentpay: ['Agent payment protocol advertised'],
    snippet: ['Google may quote this page'], facts: ['Specific facts to quote'],
    opening: ['Clear opening'], promise: ['Page keeps the title\'s promise'], cta: ['Next step is clear'],
    speed: ['Server answers quickly'], scripts: ['Scripts do not hold up the page'], scan: ['Easy to scan'],
    missing: ['Missing pages']
  };
  const BY_NAME = new Map(Object.entries(NAMES).flatMap(([topic, names]) => names.map(n => [n.toLowerCase(), topic])));

  // New or developer-only extras. Worth knowing about, never ahead of a title or a blocked crawler.
  const OPTIONAL = new Set(['api', 'webmcp', 'agentpay', 'llms', 'speakable', 'markdown', 'securitytxt', 'hsts', 'definitions']);

  let platform = 'other', detected = '', page = '';
  const fill = (text, at = page) => {
    let site = 'https://yoursite.com/', url = 'https://yoursite.com/this-page/';
    try { const u = new URL(at); site = u.origin + '/'; url = u.origin + u.pathname; } catch {}
    return text.replaceAll(URL_SLOT, () => url).replaceAll(SITE_SLOT, () => site);
  };
  const topicOf = (name, category) => category === 'crawler' ? 'unblock' : BY_NAME.get(String(name || '').toLowerCase()) || '';

  const guide = {
    PLATFORMS, PLACES, TOPICS, NAMES, topicOf,
    platform: () => platform,
    optional: name => OPTIONAL.has(topicOf(name)),
    // The same steps as data, for the MCP tool. Null when the issue is not one of ours.
    steps(name, onPlatform, url) {
      const id = topicOf(name) || (/crawler|\b\w*bot\b/i.test(name) ? 'unblock' : ''), t = TOPICS[id];
      return t ? { where: PLACES[t.place][PLATFORMS[onPlatform] ? onPlatform : 'other'], steps: t.steps, ...(t.snippet ? { code: fill(t.snippet, url || '') } : {}), optional: OPTIONAL.has(id) } : null;
    },
    // Called with each new result: which page it is, and the platform the Worker recognised (blank when unsure).
    start(url, found) { page = url || ''; detected = PLATFORMS[found] ? found : ''; platform = detected || 'other'; guide.refresh(); },
    refresh() {
      document.querySelectorAll('.howto [data-place]').forEach(el => { el.textContent = PLACES[el.dataset.place][platform]; });
      document.querySelectorAll('.platform-pick').forEach(el => {
        el.querySelector('select').value = platform;
        el.querySelector('.platform-note').textContent = detected ? 'Detected: ' + PLATFORMS[detected] : 'We could not tell which platform you use. Pick it to see the right menus.';
      });
    },
    picker() {
      return '<div class="platform-pick"><label>Show steps for <select>' + Object.entries(PLATFORMS).map(([k, v]) => '<option value="' + k + '"' + (k === platform ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label><span class="platform-note"></span></div>';
    },
    html(name, category) {
      const id = topicOf(name, category), t = TOPICS[id];
      if (!t) return '';
      return '<details class="howto"><summary>Where to go and how to fix it</summary>'
        + '<p><b>Where to go</b><span data-place="' + t.place + '">' + CW.esc(PLACES[t.place][platform]) + '</span></p>'
        + '<p><b>What to do</b></p><ol>' + t.steps.map(s => '<li>' + CW.esc(s) + '</li>').join('') + '</ol>'
        + (t.snippet ? '<div class="howto-code"><pre>' + CW.esc(fill(t.snippet)) + '</pre><button class="btn btn-sm" type="button" data-copy-code>Copy code</button></div>' : '')
        + (t.link ? '<p><a href="' + t.link[0] + '">' + CW.esc(t.link[1]) + '</a></p>' : '')
        + '</details>';
    },
    // Plain text for the PDF reports.
    text(name, category) {
      const t = TOPICS[topicOf(name, category)];
      return t ? 'Where to go (' + PLATFORMS[platform] + '): ' + PLACES[t.place][platform] + '. What to do: ' + t.steps.join(' ') + (t.snippet ? ' The code to copy is in the online report.' : '') : '';
    },
    // Many checks share one fix (four of them are about the canonical address), so list each fix once.
    merge(items) {
      const seen = new Map();
      for (const f of items) {
        const key = topicOf(f.name, f.category) || String(f.name).toLowerCase(), first = seen.get(key);
        if (!first) seen.set(key, { ...f, also: [] });
        else if (first.name.toLowerCase() !== f.name.toLowerCase() && !first.also.includes(f.name)) first.also.push(f.name);
      }
      return [...seen.values()];
    }
  };
  CW.guide = guide;
  if (typeof document === 'undefined') return;
  document.addEventListener('change', e => { if (e.target.matches('.platform-pick select')) { platform = e.target.value; guide.refresh(); } });
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy-code]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.previousElementSibling.textContent); b.textContent = 'Copied'; } catch { b.textContent = 'Copy failed'; }
    setTimeout(() => { b.textContent = 'Copy code'; }, 1600);
  });
})();

import { handleWorkspace, runScheduledChecks, currentUser, ensureWorkspaceSchema } from "./workspace.js";
import { handleMcp } from "./mcp.js";
import "../assets/cw/fix-guide.js"; // sets globalThis.CW.guide, the same fix steps the website shows
import { isArticlePage } from "./page-type.js";
import { aioChecks, sxoChecks, aioScore } from "./experience.js";
import { FEATURE_TIERS, premiumSwitchOn, gateDecision, effectivePlan } from "./plans.js";
import { extractPage, suggestTitle, suggestMeta, siteName, buildLlmsTxt, buildSitemapXml, robotsSuggestion, missingPages , buildListingKit, extractBusiness, detectPlatform, LISTING_KINDS, LISTING_COUNTRIES } from "./toolkit.js";
// Citewize API: SEO, AEO, GEO and agent-readiness audits for seo.falsewinger.com.
// Every check reads server-delivered HTML and well-known files only; scores are heuristic diagnostics,
// not ranking, citation or indexing predictions.

const DEFAULT_ORIGINS = [
  "https://seo.falsewinger.com",
  "http://localhost:8788",
  "http://127.0.0.1:8788"
];
function allowedOrigins(env) {
  const extra = String(env?.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  return new Set([...DEFAULT_ORIGINS, ...extra]);
}
function cors(origin, env) {
  return {
    "Access-Control-Allow-Origin": allowedOrigins(env).has(origin) ? origin : "null",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, CF-Access-Jwt-Assertion",
    "Vary": "Origin"
  };
}
function json(data, status, origin, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(origin, env) }
  });
}

let schemaReady = null;
async function ensureKitSchema(db) {
  if (!db || typeof db.prepare !== "function") return;
  if (!schemaReady) {
    schemaReady = db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS ai_audit_history (id TEXT PRIMARY KEY, url TEXT NOT NULL, score INTEGER NOT NULL, report_json TEXT NOT NULL, audited_at TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS ai_audit_rate_limits (ip_hash TEXT PRIMARY KEY, window_start INTEGER NOT NULL, request_count INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS agent_audit_history (id TEXT PRIMARY KEY, url TEXT NOT NULL, score INTEGER NOT NULL, grade TEXT NOT NULL, report_json TEXT NOT NULL, audited_at TEXT NOT NULL)")
    ]).catch(error => { schemaReady = null; throw error; });
  }
  await schemaReady;
}

function extractHtmlAttribute(tag,name){const re=new RegExp("\\b"+name+"\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))","i");const m=tag.match(re);return m?(m[1]||m[2]||m[3]||"").trim():"";}
function decodeHtml(value){return String(value||"").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n))).replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCharCode(parseInt(n,16)));}
const AUDIT_RATE_LIMITS=new Map();
async function allowAuditRequest(request,env,limit=5,bucket="audit"){
 const ip=bucket+":"+(request.headers.get("CF-Connecting-IP")||"unknown"),now=Date.now(),windowMs=60*60*1000;
 if(env.DB && typeof env.DB.prepare === "function")try{
  await ensureKitSchema(env.DB);
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(ip));
  const key=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,"0")).join("");
  const windowStart=Math.floor(now/windowMs)*windowMs;
  const row=await env.DB.prepare("INSERT INTO ai_audit_rate_limits (ip_hash,window_start,request_count) VALUES (?,?,1) ON CONFLICT(ip_hash) DO UPDATE SET request_count=CASE WHEN ai_audit_rate_limits.window_start < excluded.window_start THEN 1 ELSE ai_audit_rate_limits.request_count+1 END,window_start=CASE WHEN ai_audit_rate_limits.window_start < excluded.window_start THEN excluded.window_start ELSE ai_audit_rate_limits.window_start END RETURNING request_count").bind(key,windowStart).first();
  // shortcut: rows from past windows are pruned on about 1 in 50 requests rather than on a schedule.
  if(Math.random()<0.02)await env.DB.prepare("DELETE FROM ai_audit_rate_limits WHERE window_start < ?").bind(windowStart).run();
  return Number(row?.request_count||0)<=limit;
 }catch{ /* D1 unavailable: fall through to the per-isolate counter below */ }
 if(AUDIT_RATE_LIMITS.size>5000){for(const [key,value] of AUDIT_RATE_LIMITS)if(now-value.windowStart>=windowMs)AUDIT_RATE_LIMITS.delete(key);}
 const existing=AUDIT_RATE_LIMITS.get(ip);
 if(!existing||now-existing.windowStart>=windowMs){AUDIT_RATE_LIMITS.set(ip,{windowStart:now,count:1});return true;}
 existing.count++;return existing.count<=limit;
}
const AI_CRAWLERS=[
 {name:"GPTBot",ua:"GPTBot"},
 {name:"OAI-SearchBot",ua:"OAI-SearchBot"},
 {name:"ChatGPT-User",ua:"ChatGPT-User"},
 {name:"ClaudeBot",ua:"ClaudeBot"},
 {name:"Claude-SearchBot",ua:"Claude-SearchBot"},
 {name:"Claude-User",ua:"Claude-User"},
 {name:"anthropic-ai",ua:"anthropic-ai"},
 {name:"PerplexityBot",ua:"PerplexityBot"},
 {name:"Perplexity-User",ua:"Perplexity-User"},
 {name:"Google-Extended",ua:"Google-Extended"},
 {name:"Googlebot",ua:"Googlebot"},
 {name:"Bingbot",ua:"bingbot"},
 {name:"Applebot-Extended",ua:"Applebot-Extended"},
 {name:"Bytespider",ua:"Bytespider"},
 {name:"Meta-ExternalAgent",ua:"Meta-ExternalAgent"},
 {name:"Amazonbot",ua:"Amazonbot"},
 {name:"cohere-ai",ua:"cohere-ai"}
];
const AUDIT_WEIGHTS={crawler:25,html:18,structured:12,files:8,metadata:8,trust:6,aeo:11,geo:12};
function isSafePublicTarget(raw){
 let target;try{target=new URL(raw)}catch{return {error:"Enter a valid public website URL."}}
 if(!["http:","https:"].includes(target.protocol)||target.username||target.password)return {error:"Only public HTTP or HTTPS website URLs are supported."};
 const host=target.hostname.toLowerCase().replace(/^\[|\]$/g,"");
 if(!host||host==="localhost"||host.endsWith(".localhost")||host.endsWith(".local")||host.endsWith(".internal")||host==="metadata.google.internal"||host==="0.0.0.0"||host==="::1"||host==="::"||/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)||host.includes(":"))return {error:"Private, local and IP-literal destinations are not supported. Enter a public website hostname."};
 if(target.port&&target.port!=="80"&&target.port!=="443")return {error:"Only standard HTTP and HTTPS ports are supported."};
 target.hash="";
 return {url:target};
}
async function readResponseText(response,maxBytes){
 const reader=response.body?.getReader();let text="",bytes=0;
 if(!reader){const value=await response.text();if(new TextEncoder().encode(value).length>maxBytes)throw new Error("Response exceeds audit size limit.");return value;}
 const decoder=new TextDecoder();
 while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>maxBytes){await reader.cancel();throw new Error("Response exceeds audit size limit.");}text+=decoder.decode(part.value,{stream:true});}
 return text+decoder.decode();
}
async function publicFetch(url,headers={},timeout=7000){
 const safe=isSafePublicTarget(url.href||String(url));if(safe.error)throw new Error(safe.error);
 return fetch(safe.url.href,{redirect:"manual",headers,signal:AbortSignal.timeout(timeout)});
}
// Follows up to 5 redirects by hand, checking every hop is a public address. Returns the final response and URL.
async function fetchFollow(url,headers={},timeout=10000){
 let target=url instanceof URL?url:new URL(String(url));
 for(let hop=0;;hop++){
  const response=await publicFetch(target,headers,timeout);
  if(response.status<300||response.status>=400)return {response,url:target};
  const location=response.headers.get("location");
  if(response.body)await response.body.cancel().catch(()=>{});
  if(!location)throw new Error("The website returned a redirect without a destination.");
  if(hop>=5)throw new Error("The page redirects too many times.");
  const next=isSafePublicTarget(new URL(location,target).href);if(next.error)throw new Error(next.error);
  target=next.url;
 }
}
// Statuses a site sends when it turns a checker away. AWS WAF answers a visitor it wants to test with 405 and a CAPTCHA page.
// Citewize always says who it is and never tries to get past such a check. The user can paste the page's source instead.
const BLOCK_STATUSES=new Set([401,403,405,406,429,503]);
function pageError(response){
 const status=response?.status||0,plain={error:"The website returned HTTP "+(status||"unknown")+"."};
 if(!BLOCK_STATUSES.has(status))return plain;
 const waf=response.headers.get("x-amzn-waf-action")||"",challenge=/captcha|challenge/i.test(waf)||/challenge/i.test(response.headers.get("cf-mitigated")||"");
 const why=challenge?"This site asks visitors to prove they are human, so our checker could not read the page":status===429||status===503?"This site is busy or limiting visitors, so our checker could not read the page":"This site turned our checker away";
 return {error:why+" (HTTP "+status+").",blocked:{status,challenge}};
}
// The page to check: fetched live, or the source the user pasted for a site that turns checkers away.
async function loadPage(url,headers,timeout,pasted){
 if(pasted)return {response:new Response(pasted,{headers:{"content-type":"text/html; charset=utf-8"}}),url};
 const first=await fetchFollow(url,headers,timeout);
 // A few servers answer 405 or 406 only because of the Accept header. One plain retry settles that; a firewall's answer is left alone.
 if(![405,406].includes(first.response.status)||first.response.headers.get("x-amzn-waf-action"))return first;
 if(first.response.body)await first.response.body.cancel().catch(()=>{});
 return fetchFollow(url,{...headers,"Accept":"*/*"},timeout);
}
// robots.txt, sitemaps and llms.txt. Follows redirects (WordPress sends /sitemap.xml to /wp-sitemap.xml), and treats a web page
// served with status 200 as "no such file": single-page apps answer every address that way.
async function fetchSiteFile(url,headers={},timeout=7000,{allowHtml=false}={}){
 const {response}=await fetchFollow(url,headers,timeout);
 if(response.ok&&!allowHtml&&/text\/html|application\/xhtml/i.test(response.headers.get("content-type")||"")){
  if(response.body)await response.body.cancel().catch(()=>{});
  return new Response(null,{status:404});
 }
 return response;
}
// Sitemaps named in robots.txt, tried when the usual addresses have none.
const robotsSitemaps=text=>[...String(text||"").matchAll(/^\s*Sitemap:\s*(\S+)/gim)].map(m=>m[1]).slice(0,2);
function parseRobots(text){
 const groups=[];let agents=[],rules=[];
 const flush=()=>{if(agents.length)groups.push({agents:[...agents],rules:[...rules]});agents=[];rules=[];};
 for(const raw of String(text||"").split(/\r?\n/)){
  const line=raw.replace(/#.*$/,"").trim();if(!line)continue;
  const colon=line.indexOf(":");if(colon<0)continue;
  const key=line.slice(0,colon).trim().toLowerCase(),value=line.slice(colon+1).trim();
  if(key==="user-agent"){if(rules.length)flush();agents.push(value.toLowerCase());}
  else if((key==="allow"||key==="disallow")&&agents.length)rules.push({type:key,path:value});
 }
 flush();return groups;
}
function robotsRuleMatches(pattern,path){
 const anchored=pattern.endsWith("$"),raw=anchored?pattern.slice(0,-1):pattern;
 const escaped=raw.split("").map(ch=>".+?^${}()|[]\\".includes(ch)?"\\"+ch:ch).join("").replaceAll("*",".*");
 try{return new RegExp("^"+escaped+(anchored?"$":"")).test(path);}catch{return path.startsWith(pattern);}
}
function robotsDecision(groups,ua,path){
 const matches=groups.filter(g=>g.agents.some(a=>a==="*"||ua.toLowerCase().includes(a)));
 if(!matches.length)return {allowed:true,rule:"No matching robots.txt rule; allowed by default."};
 const specific=matches.filter(g=>g.agents.some(a=>a!=="*"&&ua.toLowerCase().includes(a)));
 const selected=specific.length?specific:matches;
 const rules=selected.flatMap(g=>g.rules).filter(r=>r.path!=="").filter(r=>robotsRuleMatches(r.path,path)).sort((a,b)=>b.path.length-a.path.length);
 if(!rules.length)return {allowed:true,rule:"No matching disallow rule."};
 const winner=rules[0],ties=rules.filter(r=>r.path.length===winner.path.length);
 const allowed=ties.some(r=>r.type==="allow");
 return {allowed,rule:(allowed?"Allow: ":"Disallow: ")+winner.path};
}
async function mapLimit(items,limit,fn){
 const results=new Array(items.length);let cursor=0;
 await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(true){const i=cursor++;if(i>=items.length)return;try{results[i]=await fn(items[i],i)}catch(error){results[i]={error:error.message||"Request failed"};}}}));
 return results;
}
async function auditSiteUrl(raw,options={}){
 const safe=isSafePublicTarget(raw);if(safe.error)return {error:safe.error};
 const started=Date.now();
 let pageResponse,target;
 try{({response:pageResponse,url:target}=await loadPage(safe.url,{"User-Agent":"Citewize-Audit/1.0 (+https://seo.falsewinger.com)","Accept":"text/html,application/xhtml+xml"},10000,options.html));}
 catch(error){return {error:error.message||"The page could not be fetched."};}
 const origin=target.origin;
 if(!pageResponse.ok)return pageError(pageResponse);
 const contentType=pageResponse.headers.get("content-type")||"";
 if(!/text\/html|application\/xhtml\+xml/i.test(contentType))return {error:"The URL did not return an HTML page ("+contentType+")."};
 const html=await readResponseText(pageResponse,1500000),responseTime=Date.now()-started;
 const [robotsResponse,sitemapResponse,llmsResponse]=options.skipSiteFiles?[null,null,null]:await Promise.all([
  fetchSiteFile(new URL("/robots.txt",origin),{"User-Agent":"Citewize-Audit/1.0","Accept":"text/plain"},7000,{allowHtml:true}).catch(()=>null),
  fetchSiteFile(new URL("/sitemap.xml",origin),{"User-Agent":"Citewize-Audit/1.0","Accept":"application/xml,text/xml"}).catch(()=>null),
  fetchSiteFile(new URL("/llms.txt",origin),{"User-Agent":"Citewize-Audit/1.0","Accept":"text/plain"}).catch(()=>null)
 ]);
 const robotsText=robotsResponse?.ok?await readResponseText(robotsResponse,300000).catch(()=> ""):"";
 let effectiveSitemapResponse=sitemapResponse;
 if(!options.skipSiteFiles&&!effectiveSitemapResponse?.ok){
  for(const path of [...robotsSitemaps(robotsText),"/sitemap_index.xml","/wp-sitemap.xml"]){
   const candidate=await fetchSiteFile(new URL(path,origin),{"User-Agent":"Citewize-Audit/1.0","Accept":"application/xml,text/xml"},5000).catch(()=>null);
   if(candidate?.ok){effectiveSitemapResponse=candidate;break;}
  }
 }
 let sitemapText="",llmsText="";
 if(effectiveSitemapResponse?.ok)sitemapText=await readResponseText(effectiveSitemapResponse,500000).catch(()=> "");
 if(llmsResponse?.ok)llmsText=await readResponseText(llmsResponse,300000).catch(()=> "");
 const robotsGroups=parseRobots(robotsText),robotsAvailable=!!robotsResponse&&robotsResponse.status===200;
 const titleMatch=html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
 const title=titleMatch?decodeHtml(titleMatch[1].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()):"";
 const metaTags=html.match(/<meta\b[^>]*>/gi)||[];
 const metaContent=name=>{const tag=metaTags.find(t=>extractHtmlAttribute(t,"name").toLowerCase()===name);return tag?decodeHtml(extractHtmlAttribute(tag,"content")):"";};
 const description=metaContent("description"),robotsMeta=metaContent("robots")||metaContent("googlebot");
 const canonicalTag=(html.match(/<link\b[^>]*>/gi)||[]).find(t=>extractHtmlAttribute(t,"rel").toLowerCase().split(/\s+/).includes("canonical"));
 const canonical=canonicalTag?extractHtmlAttribute(canonicalTag,"href"):"";
 const h1=(html.match(/<h1\b[^>]*>/gi)||[]).length,h2=(html.match(/<h2\b[^>]*>/gi)||[]).length;
 const images=html.match(/<img\b[^>]*>/gi)||[],missingAlt=images.filter(t=>!extractHtmlAttribute(t,"alt")).length;
 const scripts=(html.match(/<script\b[^>]*>/gi)||[]).length;
 const bodyText=html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi," ").replace(/<[^>]+>/g," ").replace(/&nbsp;|&#160;/g," ").replace(/\s+/g," ").trim();
 const wordCount=bodyText?bodyText.split(/\s+/).length:0;
 const jsonLd=[...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]);
 let validJsonLd=0,schemaTypes=[];
 for(const rawJson of jsonLd){try{const parsed=JSON.parse(rawJson);validJsonLd++;const walk=value=>{if(!value||typeof value!=="object")return;if(value["@type"])schemaTypes.push(...(Array.isArray(value["@type"])?value["@type"]:[value["@type"]]));for(const child of Object.values(value))if(child&&typeof child==="object")Array.isArray(child)?child.forEach(walk):walk(child);};walk(parsed);}catch{}}
 const crawlerResults=options.skipCrawlerProbes?[]:await mapLimit(AI_CRAWLERS,5,async crawler=>{
  const policy=robotsAvailable?robotsDecision(robotsGroups,crawler.ua,target.pathname+target.search):{allowed:true,rule:"robots.txt unavailable; no published restriction could be confirmed."};
  if(!policy.allowed)return {name:crawler.name,user_agent:crawler.ua,robots_allowed:false,robots_rule:policy.rule,http_status:null,reachable:false,redirected:false,content_type:"",status:"warning",detail:"Disallowed by robots.txt; live HTTP probe skipped."};
  let probe;
  try{probe=await publicFetch(target,{"User-Agent":crawler.ua,"Accept":"text/html,application/xhtml+xml"},6500);}
  catch(error){return {name:crawler.name,user_agent:crawler.ua,robots_allowed:policy.allowed,robots_rule:policy.rule,http_status:null,reachable:false,redirected:false,content_type:"",status:"warning",detail:"Crawler request failed: "+(error.message||"network error")};}
  if(probe.body)await probe.body.cancel().catch(()=>{});
  return {name:crawler.name,user_agent:crawler.ua,robots_allowed:policy.allowed,robots_rule:policy.rule,http_status:probe.status,reachable:probe.ok,redirected:probe.status>=300&&probe.status<400,content_type:probe.headers.get("content-type")||"",status:policy.allowed&&probe.ok?"pass":"warning",detail:!policy.allowed?"Blocked by robots.txt policy.":probe.ok?"Page endpoint returned HTTP "+probe.status+".": "Crawler request received HTTP "+probe.status+"."};
 });
 const checks=[];
 const add=(category,label,ok,detail,extra={})=>checks.push({category,label,status:ok?"pass":"warning",detail,...extra});
 crawlerResults.forEach(c=>add("crawler",c.name,c.status==="pass",c.detail,{user_agent:c.user_agent,robots_allowed:c.robots_allowed,http_status:c.http_status,robots_rule:c.robots_rule}));
 const mainText=/<main\b/i.test(html)||/<article\b/i.test(html);
 const hasNoscript=/\<noscript\b/i.test(html);
 add("html","Readable server-delivered content",wordCount>=120&&mainText,"Approx. "+wordCount+" visible words; "+(mainText?"main/article landmark found.":"no main/article landmark detected."),{word_count:wordCount});
 add("html","HTML structure and JavaScript dependency",wordCount>=120&&(!hasNoscript||wordCount>=250),"Detected "+scripts+" script tags; "+(hasNoscript?"noscript fallback exists.":"no noscript fallback detected.")+" This is a source-HTML heuristic, not a browser rendering test.",{script_count:scripts});
 add("structured","Valid JSON-LD structured data",validJsonLd>0,validJsonLd+" valid JSON-LD block(s) found.",{valid_jsonld_blocks:validJsonLd});
 add("structured","Recognised schema types",schemaTypes.length>0,"Schema types: "+(schemaTypes.length?[...new Set(schemaTypes)].join(", "):"none detected")+".",{schema_types:[...new Set(schemaTypes)]});
 if(!options.skipSiteFiles)add("files","AI and search discovery files",robotsAvailable&&effectiveSitemapResponse?.ok===true,"robots.txt: "+(robotsAvailable?"available":"not found")+". sitemap.xml: "+(effectiveSitemapResponse?.ok?"available":"not found")+". llms.txt: "+(llmsResponse?.ok?"available":"not found")+".",{robots_available:robotsAvailable,sitemap_available:!!effectiveSitemapResponse?.ok,llms_available:!!llmsResponse?.ok,llms_excerpt:llmsText.slice(0,1200),sitemap_excerpt:sitemapText.slice(0,500)});
 add("metadata","SEO and social metadata",!!title&&!!description&&!!canonical,"Title: "+(title?"present":"missing")+". Description: "+(description?"present":"missing")+". Canonical: "+(canonical?"present":"missing")+".",{title,meta_description:description,canonical});
 add("trust","Secure delivery and index directives",target.protocol==="https:"&&!/noindex/i.test(robotsMeta),"HTTPS: "+(target.protocol==="https:"?"yes":"no")+". Robots meta: "+(robotsMeta||"not specified")+".",{robots_meta:robotsMeta});
 add("trust","Accessible image descriptions",images.length===0||missingAlt===0,missingAlt+" of "+images.length+" images lack alt attributes.",{image_count:images.length,images_missing_alt:missingAlt});
 const article=isArticlePage({html,url:target,schemaTypes});
 const questionHeadings=(html.match(/<h[2-6]\b[^>]*>[^<]*(?:\?|\bwhat\b|\bwhy\b|\bhow\b|\bwhen\b|\bwhere\b|\bwho\b|\bwhich\b)[^<]*<\/h[2-6]>/gi)||[]).length;
 const answerBlocks=[...html.matchAll(/<h[2-6]\b[^>]*>[\s\S]*?<\/h[2-6]>\s*<p\b[^>]*>([\s\S]*?)<\/p>/gi)].filter(m=>{const n=m[1].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim().split(" ").length;return n>=25&&n<=110;}).length;
 const hasFaqSchema=schemaTypes.some(type=>String(type).toLowerCase()==="faqpage");
 const faqMarkup=hasFaqSchema||(/\bfaq\b/i.test(html)&&(/<details\b/i.test(html)||/<summary\b/i.test(html)));
 const definitionSignals=(html.match(/<dfn\b|<dt\b|<abbr\b|\b(?:is defined as|refers to|means that)\b/gi)||[]).length;
 const speakable=/\bSpeakableSpecification\b/i.test(html);
 add("aeo","Question-led headings",questionHeadings>0,questionHeadings+" question-style heading(s) detected. Use headings that mirror the questions readers ask.",{question_headings:questionHeadings});
 add("aeo","Concise answer blocks",answerBlocks>0,answerBlocks+" heading-following paragraph(s) contain a concise answer-length response.",{answer_blocks:answerBlocks});
 add("aeo","FAQ structure",faqMarkup,"FAQPage schema or visible FAQ/accordion markup "+(faqMarkup?"detected":"not detected")+".",{faq_schema:hasFaqSchema});
 add("aeo","Definitions and explanatory markup",definitionSignals>0,definitionSignals+" definition-style signals found (dfn, dt, abbr or explicit definitions).",{definition_signals:definitionSignals});
 if(article)add("aeo","Speakable content hints",speakable,"SpeakableSpecification "+(speakable?"detected":"not detected")+". This is an optional, limited-use schema signal.",{speakable});
 const authorMeta=metaContent("author")||metaContent("article:author")||metaContent("parsely-author");
 const authorSchema=/\"author\"\s*:\s*(?:\{[^}]*\"@type\"\s*:\s*\"Person\"|\"[^"]+\"|\[)/i.test(html);
 const dateSignals=metaContent("article:published_time")||metaContent("date")||metaContent("article:modified_time")||/\"datePublished\"|\"dateModified\"|<time\b[^>]*datetime=/i.test(html);
 const outboundLinks=[...html.matchAll(/<a\b[^>]*href=[\"'](https?:\/\/[^\"']+)[\"'][^>]*>/gi)].map(m=>m[1]).filter(href=>{try{return new URL(href,target.href).hostname!==target.hostname}catch{return false}});
 const citationSignals=/<cite\b|\b(references|sources|further reading|works cited)\b/i.test(html)||outboundLinks.length>=2;
 const publisherSchema=schemaTypes.some(type=>["Organization","NewsMediaOrganization","Person"].includes(String(type)));
 const transparencyLinks=/(?:about|contact|editorial|ethics|standards|authors|team)/i.test(html.match(/<a\b[^>]*href=[\"'][^\"']+[\"'][^>]*>[\s\S]*?<\/a>/gi)?.join(" ")||"");
 const entitySignals=!!metaContent("og:site_name")||publisherSchema||/\"sameAs\"\s*:/i.test(html);
 if(article)add("geo","Author and publisher identity",!!(authorMeta||authorSchema)&&publisherSchema,"Author "+(authorMeta||authorSchema?"identified":"not clearly identified")+"; publisher/person schema "+(publisherSchema?"present":"not detected")+".",{author:authorMeta||null,author_schema:authorSchema,publisher_schema:publisherSchema});
 else add("geo","Publisher identity",publisherSchema,"Organization or person markup "+(publisherSchema?"found":"not found")+". It tells AI search who stands behind the page.");
 if(article)add("geo","Publication and update dates",!!dateSignals,"Publication or modification date signals "+(dateSignals?"detected":"not detected")+".",{date_signals:Boolean(dateSignals)});
 if(article)add("geo","Source citations and references",citationSignals,outboundLinks.length+" external links detected; "+(citationSignals?"citation/reference signals found":"clear source-reference signals not detected")+".",{external_links:outboundLinks.length});
 add("geo","Publisher transparency signals",transparencyLinks,"About, contact, editorial standards or author/team links "+(transparencyLinks?"detected":"not detected")+".",{transparency_links:transparencyLinks});
 add("geo","Entity and organisation context",entitySignals,"Publisher/site identity signals "+(entitySignals?"detected":"not detected")+" via site name, publisher schema or sameAs references.",{entity_signals:entitySignals});
 const categories=Object.entries(AUDIT_WEIGHTS).map(([key,weight])=>{const rows=checks.filter(c=>c.category===key),passed=rows.filter(c=>c.status==="pass").length;return {id:key,label:({crawler:"AI crawler access",html:"Readable HTML content",structured:"Structured data",files:"AI crawl files and sitemap",metadata:"SEO metadata",trust:"Trust and accessibility",aeo:"Answer Engine Optimisation (AEO)",geo:"Generative Engine Optimisation (GEO)"})[key],weight,passed,total:rows.length,score:rows.length?Math.round(passed/rows.length*100):0};}).filter(c=>!options.html||c.total>0);
 // Pasted source is scored only on what it can show, so the crawler and site-file weights drop out.
 const fullWeight=options.html?categories.reduce((sum,c)=>sum+c.weight,0):100;
 const score=Math.round(categories.reduce((sum,c)=>sum+c.weight*c.score,0)/fullWeight);
 return {url:target.href,hostname:target.hostname,platform:detectPlatform(html),page_type:article?"article":"page",status:pageResponse.status,response_time_ms:responseTime,content_type:contentType,content_bytes:new TextEncoder().encode(html).length,title,meta_description:description,canonical,word_count:wordCount,script_count:scripts,robots_meta:robotsMeta,score,max_score:100,checks_count:checks.length,passed_count:checks.filter(c=>c.status==="pass").length,warning_count:checks.filter(c=>c.status!=="pass").length,categories,checks,crawlers:crawlerResults,robots:{available:robotsAvailable,status:robotsResponse?.status||null,excerpt:robotsText.slice(0,2000)},files:{sitemap_available:!!effectiveSitemapResponse?.ok,llms_available:!!llmsResponse?.ok},audited_at:new Date().toISOString(),limitations:["Crawler checks use representative User-Agent headers and the site's published robots.txt rules; they do not prove that a provider has indexed or will cite the page.","The audit reads the HTML the page serves to Citewize. It does not execute JavaScript or verify browser-rendered content.","A robots.txt allow rule is not a guarantee of crawl access, indexing or AI-search visibility."]};
}

async function discoverAuditPages(raw,maxPages){
 const target=new URL(raw),origin=target.origin,robotsUrl=new URL("/robots.txt",origin);
 let robotsText="";
 try{const response=await fetchSiteFile(robotsUrl,{"User-Agent":"Citewize-Audit/1.0","Accept":"text/plain"});if(response.ok)robotsText=await readResponseText(response,300000);}catch{}
 const groups=parseRobots(robotsText);
 const sitemapCandidates=[...robotsText.matchAll(/^\s*Sitemap:\s*(\S+)/gim)].map(m=>m[1]);
 sitemapCandidates.push(new URL("/sitemap.xml",origin).href);
 const sitemapQueue=[...new Set(sitemapCandidates)],visitedSitemaps=new Set(),found=new Set([target.href]),skipped=[];let sitemapsOk=0;
 while(sitemapQueue.length&&visitedSitemaps.size<5&&found.size<maxPages*5){
  const sitemapUrl=sitemapQueue.shift();if(visitedSitemaps.has(sitemapUrl))continue;visitedSitemaps.add(sitemapUrl);
  let xml="";try{const sitemapTarget=new URL(sitemapUrl);const response=await fetchSiteFile(sitemapTarget,{"User-Agent":"Citewize-Audit/1.0","Accept":"application/xml,text/xml"});if(!response.ok)continue;xml=await readResponseText(response,1000000);}catch{continue;}sitemapsOk++;
  const locations=[...xml.matchAll(/<loc\b[^>]*>\s*([\s\S]*?)\s*<\/loc>/gi)].map(m=>decodeHtml(m[1].trim())).filter(Boolean);
  const isIndex=/<sitemapindex\b/i.test(xml);
  for(const location of locations){
   let candidate;try{candidate=new URL(location,sitemapUrl);candidate.hash="";}catch{continue;}
   if((candidate.origin!==origin&&!isIndex)||isSafePublicTarget(candidate.href).error)continue;
   if(isIndex){if(sitemapQueue.length+visitedSitemaps.size<5&&!visitedSitemaps.has(candidate.href))sitemapQueue.push(candidate.href);continue;}
   if(/\.(?:pdf|jpg|jpeg|png|gif|webp|svg|xml|zip|mp4|mp3|css|js)(?:$|\?)/i.test(candidate.pathname))continue;
   const policy=robotsDecision(groups,"Citewize-Audit",candidate.pathname+candidate.search);
   if(!policy.allowed){skipped.push({url:candidate.href,reason:"Blocked by robots.txt: "+policy.rule});continue;}
   found.add(candidate.href);
   if(found.size>=maxPages*5)break;
  }
 }
 const urls=[...found].slice(0,maxPages);
 return {urls,discovered:found.size,skipped,sitemaps_checked:visitedSitemaps.size,robots_available:!!robotsText,robotsGroups:groups,robotsText,sitemapsOk};
}
function weightedPageScore(report){
 const categories=report.categories.filter(c=>!["crawler","files"].includes(c.id)&&c.total>0);
 const totalWeight=categories.reduce((n,c)=>n+c.weight,0);
 return totalWeight?Math.round(categories.reduce((n,c)=>n+c.weight*c.score/100,0)*100/totalWeight):0;
}
async function auditWholeSite(raw,maxPages=20){
 const safe=isSafePublicTarget(raw);if(safe.error)return {error:safe.error};
 const target=safe.url;
 const rootReport=await auditSiteUrl(target.href);
 if(rootReport.error)return rootReport;
 const discovery=await discoverAuditPages(rootReport.url,maxPages);
 const urls=discovery.urls.filter(url=>url!==rootReport.url).slice(0,Math.max(0,maxPages-1));
 const scanned=await mapLimit(urls,3,async url=>{try{const report=await auditSiteUrl(url,{skipCrawlerProbes:true,skipSiteFiles:true});return report.error?{...report,url}:report;}catch(error){return {url,error:error.message||"Page audit failed"};}});
 const pageReports=[rootReport,...scanned.filter(report=>report&&!report.error)];
 const aiBlocked=url=>{const path=new URL(url);return AI_CRAWLERS.filter(c=>!robotsDecision(discovery.robotsGroups,c.ua,path.pathname+path.search).allowed).map(c=>c.name);};
 const failed=scanned.filter(report=>!report||report.error);
 const checks=[
  ...rootReport.checks.filter(check=>check.category==="crawler"||check.category==="files"),
  ...pageReports.flatMap(report=>report.checks.filter(check=>check.category!=="crawler"&&check.category!=="files"))
 ];
 const categories=Object.entries(AUDIT_WEIGHTS).map(([id,weight])=>{
  const rows=checks.filter(check=>check.category===id),passed=rows.filter(check=>check.status==="pass").length;
  return {id,label:({crawler:"AI crawler access",html:"Readable HTML content",structured:"Structured data",files:"AI crawl files and sitemap",metadata:"SEO metadata",trust:"Trust and accessibility",aeo:"Answer Engine Optimisation (AEO)",geo:"Generative Engine Optimisation (GEO)"})[id],weight,passed,total:rows.length,score:rows.length?Math.round(passed/rows.length*100):0};
 });
 const score=Math.round(categories.reduce((sum,c)=>sum+c.weight*c.score/100,0));
 return {url:rootReport.url,hostname:rootReport.hostname,platform:rootReport.platform,score,max_score:100,categories,checks,checks_count:checks.length,passed_count:checks.filter(c=>c.status==="pass").length,warning_count:checks.filter(c=>c.status!=="pass").length,pages_discovered:discovery.discovered,pages_crawled:pageReports.length,pages_skipped:discovery.skipped.length+failed.length,page_limit:maxPages,pages:pageReports.map(report=>({url:report.url,title:report.title,word_count:report.word_count,status:report.status,score:weightedPageScore(report),ai_blocked:aiBlocked(report.url),checks_count:report.checks.filter(c=>!["crawler","files"].includes(c.category)).length,warning_count:report.checks.filter(c=>!["crawler","files"].includes(c.category)&&c.status!=="pass").length})),skipped_pages:[...discovery.skipped,...failed.map(report=>({url:report?.url||"Unknown",reason:report?.error||"Page could not be audited"}))].slice(0,50),crawler_coverage:{pages_checked:pageReports.length,pages_blocked:pageReports.filter(r=>aiBlocked(r.url).length).length,by_crawler:AI_CRAWLERS.map(c=>({name:c.name,pages_blocked:pageReports.filter(r=>aiBlocked(r.url).includes(c.name)).length})).filter(x=>x.pages_blocked>0),note:"Sub-pages are checked against robots.txt only. Live probes run on the homepage, so a server that blocks bots on other pages is not seen here."},
 crawler_summary:rootReport.crawlers.map(c=>({name:c.name,status:c.status,robots_allowed:c.robots_allowed,http_status:c.http_status})),audited_at:new Date().toISOString(),limitations:["Crawler access and discovery-file checks are performed once for the site origin; page-level content checks are sampled from sitemap URLs.","Only same-origin URLs discovered in up to five sitemap files are considered. The scan is capped at the requested page limit and does not crawl arbitrary internal links.","The report evaluates technical and editorial readiness signals. It does not establish AI provider indexing, citations, rankings or traffic."]};
}
function auditPrepublishDraft(input){
 const title=String(input.title||"").trim().slice(0,240);
 const raw=String(input.content||"").slice(0,60000);
 const author=String(input.author||"").trim().slice(0,120);
 const publisher=String(input.publisher||"").trim().slice(0,120);
 const articleUrl=String(input.url||"").trim().slice(0,2048);
 const sourceUrls=String(input.source_urls||"").split(/\r?\n|,/).map(x=>x.trim()).filter(x=>/^https?:\/\//i.test(x));
 const entities=String(input.entities||"").split(/,|\n/).map(x=>x.trim()).filter(Boolean).slice(0,20);
 const html=raw.replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>/gi," ");
 const text=decodeHtml(html.replace(/<[^>]+>/g," ").replace(/\s+/g," ")).trim();
 const words=text?text.split(/\s+/).filter(Boolean):[];
 const headings=[...raw.matchAll(/<h[2-6]\b[^>]*>([\s\S]*?)<\/h[2-6]>/gi)].map(m=>decodeHtml(m[1].replace(/<[^>]+>/g," ")).trim()).concat([...raw.matchAll(/^#{2,6}\s+(.+)$/gm)].map(m=>m[1].trim()));
 const plainParagraphs=raw.includes("<p")?[...raw.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m=>decodeHtml(m[1].replace(/<[^>]+>/g," ")).replace(/\s+/g," ").trim()).filter(Boolean):raw.split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean);
 const paragraphWords=plainParagraphs.map(p=>p.split(/\s+/).filter(Boolean).length);
 const leadWords=paragraphWords[0]||0,averageParagraph=paragraphWords.length?Math.round(paragraphWords.reduce((a,b)=>a+b,0)/paragraphWords.length):0;
 const questionHeadings=headings.filter(h=>/\?|^(what|why|how|when|where|who|which)\b/i.test(h)).length;
 const urlsInDraft=[...raw.matchAll(/https?:\/\/[^\s<>"')]+/gi)].map(m=>m[0]);
 const citations=[...new Set([...sourceUrls,...urlsInDraft])];
 const hasDate=!!String(input.published_at||"").trim();
 const entityCoverage=entities.filter(entity=>text.toLowerCase().includes(entity.toLowerCase()));
 const checks=[];
 const add=(category,label,ok,detail,weight)=>checks.push({category,label,status:ok?"pass":"warning",detail,weight});
 add("metadata","Headline length",title.length>=30&&title.length<=75,title.length+" characters; target 30–75 characters.",1);
 add("metadata","Article URL and canonical target",!!articleUrl&&!isSafePublicTarget(articleUrl).error,articleUrl?(isSafePublicTarget(articleUrl).error?"Invalid article URL: "+isSafePublicTarget(articleUrl).error:"A valid public HTTP/HTTPS article URL was supplied."):"No article URL supplied; add the canonical URL before publishing.",1);
 add("structure","Subheadings and content hierarchy",headings.length>=2,headings.length+" H2–H6 headings detected; aim for at least two meaningful sections.",1);
 add("structure","Paragraph readability",paragraphWords.length>0&&averageParagraph<=100&&Math.max(...paragraphWords)<=180,"Average paragraph: "+averageParagraph+" words; longest: "+(Math.max(0,...paragraphWords))+". Keep paragraphs concise and scannable.",1);
 add("aeo","Direct, self-contained opening",leadWords>=25&&leadWords<=100,"Opening paragraph: "+leadWords+" words; aim for a clear 25–100-word summary that answers the main news point.",2);
 add("aeo","Question-led subheadings",questionHeadings>0,questionHeadings+" question-led headings detected. Add a natural reader-question heading where useful.",1);
 const faqFound=/\bFAQ\b/i.test(raw)||/<details\b/i.test(raw)||/<summary\b/i.test(raw)||/\b(who|what|when|where|why|how)\b/i.test(headings.join(" "));
 add("aeo","FAQ or explanatory answers",faqFound,"FAQ or explanatory question structure "+(faqFound?"detected":"not detected")+". Only add FAQs when they answer genuine reader questions.",1);
 add("aeo","Clear subject and key entities",entities.length>0&&entityCoverage.length===entities.length,entities.length?entityCoverage.length+" of "+entities.length+" supplied key entities appear in the draft.":"No key entities supplied; add the main people, organisations and events.",2);
 add("geo","Named author",!!author,author?"Author supplied: "+author+".":"Add a named author or an explicit byline.",1);
 add("geo","Publisher identity",!!publisher,publisher?"Publisher supplied: "+publisher+".":"Identify the publishing organisation.",1);
 add("geo","Source references",citations.length>0,citations.length+" source URL(s) supplied or detected. Link to primary sources and original reporting where possible.",2);
 add("geo","Publication date",hasDate,"Publication date "+(hasDate?"supplied.":"not supplied; populate datePublished when publishing.") ,1);
 const categoryWeights={metadata:15,structure:15,aeo:35,geo:35};
 const categories=Object.entries(categoryWeights).map(([id,weight])=>{const rows=checks.filter(c=>c.category===id),passed=rows.filter(c=>c.status==="pass").length;return{id,label:({metadata:"Metadata",structure:"Content structure",aeo:"Answer Engine Optimisation (AEO)",geo:"Generative Engine Optimisation (GEO)"})[id],weight,passed,total:rows.length,score:Math.round(passed/rows.length*100)};});
 const score=Math.round(categories.reduce((sum,c)=>sum+c.weight*c.score/100,0));
 const publishedAt=String(input.published_at||"").trim();
 const schema={ "@context":"https://schema.org","@type":"NewsArticle",headline:title,author:author?{"@type":"Person",name:author}:undefined,publisher:publisher?{"@type":"Organization",name:publisher}:undefined,datePublished:publishedAt||undefined,mainEntityOfPage:articleUrl?{"@type":"WebPage","@id":articleUrl}:undefined};
 Object.keys(schema).forEach(key=>schema[key]===undefined&&delete schema[key]);
 return {score,max_score:100,title,word_count:words.length,paragraph_count:paragraphWords.length,heading_count:headings.length,question_heading_count:questionHeadings,citation_count:citations.length,citations,entities,entity_coverage:entityCoverage,categories,checks,checks_count:checks.length,passed_count:checks.filter(c=>c.status==="pass").length,warning_count:checks.filter(c=>c.status!=="pass").length,suggested_jsonld:schema,audited_at:new Date().toISOString(),limitations:["This is a deterministic editorial and markup checklist, not an AI-generated fact check or legal review.","The checker cannot verify whether a source supports a claim; editors must open and validate every citation.","FAQ, Speakable and structured-data enhancements should only be published when they accurately represent visible page content and current search-engine policies."]};
}

const QUESTION_START=/^(how|what|why|when|where|which|who|is|are|can|do|does|should|will|could)\b/i;
function isQuestionHeading(text){const t=String(text||"").trim();return t.endsWith("?")||QUESTION_START.test(t);}
const AI_TELLS=/\b(delve|delves|tapestry|pivotal|testament|underscore|game-changing|groundbreaking|revolutionary|seamless|cutting-edge|world-class|robust|leverage|crucial|vibrant|showcase|intricate|moreover|furthermore|additionally)\b/gi;
// Playbook triage: FATAL (blocks indexing or quoting) > REVENUE (on-page structure) > COMPOUNDING (builds over time) > FLUFF (last).
const CATEGORY_TIER={technical:"fatal",seo:"revenue",aeo:"revenue",content:"revenue",structured:"compounding",links:"compounding",trust:"compounding",geo:"compounding",discovery:"compounding",images:"fluff"};
const TIER_ORDER={fatal:0,revenue:1,compounding:2,fluff:3};
const TIER_PRIORITY={fatal:"high",revenue:"medium",compounding:"normal",fluff:"low"};
// One blunt sentence naming the bottleneck, with no score in front of it.
function fixVerdict(fixes){
 if(!fixes.length)return "Nothing to fix. Every check passed.";
 const top=fixes.find(f=>f.tier==="fatal")||fixes.find(f=>f.tier==="revenue")||fixes[0];
 const lead={fatal:"Fix first",revenue:"Biggest gap"}[top.tier]||"Next";
 return lead+": "+top.name+". "+top.detail;
}
async function auditSeoPublicUrl(raw,{html:pasted}={}) {
  const safe=isSafePublicTarget(raw);if(safe.error)return {error:safe.error};
  let target,response;const started=Date.now();
  try{({response,url:target}=await loadPage(safe.url,{"User-Agent":"Citewize-Audit/1.0 (+https://seo.falsewinger.com)","Accept":"text/html,application/xhtml+xml"},12000,pasted));}
  catch(error){return {error:error.message||"The page could not be fetched."};}
  const responseMs=Date.now()-started;
  if(!response?.ok)return pageError(response);
  const type=response.headers.get("content-type")||"";
  if(!/text\/html|application\/xhtml\+xml/i.test(type))return {error:"The URL did not return an HTML page."};
  const html=await readResponseText(response,2*1024*1024);
  const attr=(tag,name)=>extractHtmlAttribute(tag,name);
  const meta=(name)=>{for(const tag of html.match(/<meta\b[^>]*>/gi)||[])if(attr(tag,"name").toLowerCase()===name.toLowerCase())return attr(tag,"content");return "";};
  const titleMatch=html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const title=titleMatch?decodeHtml(titleMatch[1].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()):"";
  const description=meta("description");
  const links=html.match(/<link\b[^>]*>/gi)||[];
  const canonicalTag=links.find(tag=>attr(tag,"rel").toLowerCase().split(/\s+/).includes("canonical"));
  let canonical="";try{canonical=canonicalTag?new URL(attr(canonicalTag,"href"),target).href:"";}catch{}
  const headings=[...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)].map(m=>({level:Number(m[1]),text:decodeHtml(m[2].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()).slice(0,240)}));
  const body=(html.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)||[null,html])[1];
  const text=decodeHtml(body.replace(/<(script|style|noscript|svg|template|nav|footer|header|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi," ").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim());
  const wordCount=text?text.split(/\s+/).length:0;
  const paragraphs=[...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)].map(m=>m[1].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()).filter(Boolean);
  const schemas=[];
  for(const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
    try{const parsed=JSON.parse(match[1]);const visit=value=>{if(!value||typeof value!=="object")return;if(Array.isArray(value))return value.forEach(visit);const type=value["@type"];if(type)(Array.isArray(type)?type:[type]).forEach(x=>schemas.push(String(x)));Object.values(value).forEach(visit);};visit(parsed);}catch{}
  }
  const uniqueSchemas=[...new Set(schemas)],h1=headings.filter(h=>h.level===1).length;
  const images=html.match(/<img\b[^>]*>/gi)||[],linksCount=(html.match(/<a\b[^>]*href\s*=/gi)||[]).length;
  const robots=(meta("robots")+" "+meta("googlebot")).toLowerCase();
  const questions=(text.match(/\?/g)||[]).length,faq=/frequently asked questions|\bfaqs?\b/i.test(text)||uniqueSchemas.some(x=>["FAQPage","QAPage"].includes(x));
  const answerParagraph=paragraphs.some(p=>{const n=p.split(/\s+/).length;return n>=20&&n<=90;});
  const originUrl=new URL(target.origin);
  const [robotsResponse,sitemapResponse,llmsResponse,softResponse]=await Promise.all([
    fetchSiteFile(new URL("/robots.txt",originUrl),{"User-Agent":"Citewize-Audit/1.0","Accept":"text/plain"},5000,{allowHtml:true}).catch(()=>null),
    fetchSiteFile(new URL("/sitemap.xml",originUrl),{"User-Agent":"Citewize-Audit/1.0","Accept":"application/xml,text/xml"},5000).catch(()=>null),
    fetchSiteFile(new URL("/llms.txt",originUrl),{"User-Agent":"Citewize-Audit/1.0","Accept":"text/plain"},5000).catch(()=>null),
    publicFetch(new URL("/citewize-missing-"+Math.random().toString(36).slice(2,10)+"/",originUrl),{"User-Agent":"Citewize-Audit/1.0","Accept":"text/html"},5000).catch(()=>null)
  ]);
  const robotsText=robotsResponse?.ok?await readResponseText(robotsResponse,200000).catch(()=>""):"";
  let effectiveSitemapResponse=sitemapResponse;
  if(!effectiveSitemapResponse?.ok){
    for(const path of [...robotsSitemaps(robotsText),"/sitemap_index.xml","/wp-sitemap.xml"]){
      const candidate=await fetchSiteFile(new URL(path,originUrl),{"User-Agent":"Citewize-Audit/1.0","Accept":"application/xml,text/xml"},4000).catch(()=>null);
      if(candidate?.ok){effectiveSitemapResponse=candidate;break;}
    }
  }
  if(softResponse?.body)await softResponse.body.cancel().catch(()=>{});
  const sitemapText=effectiveSitemapResponse?.ok?await readResponseText(effectiveSitemapResponse,300000).catch(()=>""):"";
  const llmsText=llmsResponse?.ok?await readResponseText(llmsResponse,100000).catch(()=>""):"";
  const robotsPolicy=robotsResponse?.ok?robotsDecision(parseRobots(robotsText),"Googlebot",target.pathname+target.search):{allowed:true,rule:"robots.txt unavailable; policy could not be checked."};
  const propertyMeta=(property)=>{for(const tag of html.match(/<meta\b[^>]*>/gi)||[])if(extractHtmlAttribute(tag,"property").toLowerCase()===property.toLowerCase())return extractHtmlAttribute(tag,"content");return "";};
  const ogTitle=propertyMeta("og:title"),ogDescription=propertyMeta("og:description"),ogImage=propertyMeta("og:image");
  const twitterCard=meta("twitter:card")||propertyMeta("twitter:card");
  const imageAltMissing=images.filter(tag=>! /\balt\s*=/i.test(tag)).length;
  const imageAltEmpty=images.filter(tag=>/\balt\s*=\s*["']\s*["']/i.test(tag)).length;
  const imageWithoutDimensions=images.filter(tag=>! /\bwidth\s*=/i.test(tag)||! /\bheight\s*=/i.test(tag)).length;
  const lazyImages=images.filter(tag=>/\bloading\s*=\s*["']lazy["']/i.test(tag)).length;
  const anchorTags=html.match(/<a\b[^>]*>[\s\S]*?<\/a\s*>/gi)||[];
  const emptyAnchors=anchorTags.filter(tag=>!decodeHtml(tag.replace(/<[^>]+>/g," ").trim())&&!/\baria-label\s*=/i.test(tag)&&!/<img\b[^>]*\balt\s*=\s*["'][^"']+["']/i.test(tag)).length;
  const anchorsWithoutHref=anchorTags.filter(tag=>! /\bhref\s*=/i.test(tag)).length;
  const hrefs=[...html.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1/gi)].map(m=>m[2]).filter(Boolean);
  const resolvedLinks=hrefs.map(href=>{try{return new URL(href,target)}catch{return null}}).filter(Boolean);
  const internalLinks=resolvedLinks.filter(link=>link.origin===target.origin);
  const externalLinks=resolvedLinks.filter(link=>link.origin!==target.origin&&/^https?:$/.test(link.protocol));
  const schemaBlocks=[...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)].map(m=>m[1]);
  let validSchemaBlocks=0,invalidSchemaBlocks=0,schemaObjects=[];
  for(const rawSchema of schemaBlocks){try{const parsed=JSON.parse(rawSchema);validSchemaBlocks++;const walk=value=>{if(!value||typeof value!=="object")return;if(Array.isArray(value))return value.forEach(walk);schemaObjects.push(value);Object.values(value).forEach(walk)};walk(parsed);}catch{invalidSchemaBlocks++;}}
  const articleSchema=schemaObjects.find(obj=>{const t=Array.isArray(obj["@type"])?obj["@type"]:[obj["@type"]];return t.some(x=>["Article","NewsArticle","BlogPosting"].includes(String(x)))});
  const organizationSchema=schemaObjects.find(obj=>{const t=Array.isArray(obj["@type"])?obj["@type"]:[obj["@type"]];return t.includes("Organization")||t.includes("NewsMediaOrganization")});
  const authorSchema=articleSchema?.author;
  const hasAuthor=!!(authorSchema&&(typeof authorSchema==="string"||authorSchema.name||authorSchema["@id"]));
  const hasPublisher=!!(articleSchema?.publisher&&(typeof articleSchema.publisher==="string"||articleSchema.publisher.name||articleSchema.publisher["@id"]))||!!organizationSchema;
  const hasPublishedDate=!!(articleSchema?.datePublished);
  const hasModifiedDate=!!(articleSchema?.dateModified);
  const hasArticleHeadline=!!(articleSchema?.headline);
  const hasMainEntity=!!(articleSchema?.mainEntityOfPage);
  const canonicalResolved=canonical?(()=>{try{return new URL(canonical,target).href}catch{return ""}})():"";
  const canonicalMatches=!!canonicalResolved&&new URL(canonicalResolved).origin===target.origin&&new URL(canonicalResolved).pathname.replace(/\/$/,"")===target.pathname.replace(/\/$/,"");
  const hasAboutContact=/\b(about|contact|editorial|standards|corrections)\b/i.test(hrefs.map(h=>{try{return new URL(h,target).pathname}catch{return h}}).join(" "));
  const currentYear=new Date().getUTCFullYear();
  const h1Text=(headings.find(h=>h.level===1)||{}).text||"";
  const sharedWord=(a,b)=>{const words=new Set(String(a).toLowerCase().match(/[a-z]{4,}/g)||[]);return (String(b).toLowerCase().match(/[a-z]{4,}/g)||[]).some(w=>words.has(w));};
  const pastYears=s=>[...String(s).matchAll(/\b(?:19|20)\d{2}\b/g)].map(m=>Number(m[0])).filter(y=>y<currentYear);
  const stalePastYears=[...new Set([...pastYears(title),...pastYears(h1Text)])];
  const contextualBody=(body||"").replace(/<(header|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi," ");
  const contextualTargets=new Set([...contextualBody.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1/gi)].map(m=>{try{const u=new URL(m[2],target);return u.origin===target.origin?u.pathname:null;}catch{return null;}}).filter(p=>p&&p!==target.pathname));
  const aiTells=text.match(AI_TELLS)||[];
  const blockedBots=robotsResponse?.ok?["Bingbot","OAI-SearchBot","PerplexityBot"].filter(bot=>!robotsDecision(parseRobots(robotsText),bot,target.pathname+target.search).allowed):[];
  const checks={
    seo:[
      {ok:title.length>=40&&title.length<=60,name:"Title tag",detail:title?title.length+" characters; aim for 40–60.":"No title tag found.",tier:"revenue"},
      {ok:description.length>0,name:"Meta description",detail:description?description.length+" characters. Say plainly what the page offers; length is a minor factor.":"No meta description found.",tier:"revenue"},
      {ok:h1===1,name:"Single H1 heading",detail:h1+" H1 headings found.",tier:"revenue"},
      {ok:!h1Text||!title||sharedWord(title,h1Text),name:"Title and H1 agree",detail:h1Text&&title?(sharedWord(title,h1Text)?"The title and H1 share a key word.":"The title and H1 share no key word. Put the page's main query in both."):"Needs both a title and an H1.",tier:"revenue"},
      {ok:stalePastYears.length===0,name:"Current year in title or H1",detail:stalePastYears.length?"The title or H1 names "+stalePastYears.join(", ")+". Update it if the page should look current.":"No past year in the title or H1.",tier:"revenue"},
      {ok:headings.length>=2,name:"Heading hierarchy",detail:headings.length+" headings detected."},
      {ok:!!canonical,name:"Canonical URL",detail:canonical?"Canonical URL is declared.":"No canonical link found."},
      {ok:linksCount>0,name:"Links",detail:linksCount+" links detected in the HTML."},
      {ok:wordCount>=300,name:"Main content depth",detail:wordCount+" visible words extracted; context matters more than a fixed length."},
      {ok:!!ogTitle&&!!ogDescription&&!!ogImage,name:"Open Graph metadata",tier:"fluff",detail:"og:title: "+(ogTitle?"present":"missing")+". og:description: "+(ogDescription?"present":"missing")+". og:image: "+(ogImage?"present":"missing")+". This improves social sharing previews."},
      {ok:!!twitterCard,name:"X/Twitter card metadata",tier:"fluff",detail:twitterCard?"twitter:card is set to "+twitterCard+".":"Add a twitter:card meta tag, typically summary_large_image for article pages."}
    ],
    aeo:[
      {ok:wordCount>=120,name:"Answer context",detail:wordCount+" visible words extracted."},
      {ok:headings.length>=2,name:"Question-friendly structure",detail:headings.length+" headings detected."},
      {ok:questions>0||faq,name:"Questions and FAQs",detail:questions+" question marks detected; FAQ content "+(faq?"found.":"not found.")},
      {ok:headings.some(h=>h.level===2&&isQuestionHeading(h.text)),name:"Question headings",detail:headings.some(h=>h.level===2&&isQuestionHeading(h.text))?"At least one H2 is phrased as a question a buyer would ask.":"No H2 is phrased as a question. Turn vague headings into the questions people type.",tier:"revenue"},
      {ok:!/<table\b/i.test(html)||/<table\b[\s\S]*?<th\b/i.test(html),name:"Data table",detail:/<table\b[\s\S]*?<th\b/i.test(html)?"A table with a header row is present.":html.match(/<table\b/i)?"A table is present but has no header cells (th).":"No table found. Use one for pricing, specs or comparisons.",tier:"compounding"},
      {ok:answerParagraph,name:"Extractable answer paragraphs",detail:answerParagraph?"A 20–90 word paragraph was found.":"No concise extractable answer paragraph detected."},
      {ok:headings.some(h=>[2,3].includes(h.level)),name:"Semantic subheadings",detail:"H2/H3 sections "+(headings.some(h=>[2,3].includes(h.level))?"are present.":"are missing.")},
      {ok:(isArticlePage({html,url:target,schemaTypes:uniqueSchemas})?uniqueSchemas.some(x=>["Article","NewsArticle","BlogPosting","FAQPage","QAPage","HowTo"].includes(x)):uniqueSchemas.length>0),name:"Relevant structured data",detail:uniqueSchemas.length?uniqueSchemas.join(", "):"No JSON-LD schema types detected."}
    ],
    geo:[
      {ok:/\b(according to|said|told|reported by|confirmed by|announced by|source:|via )\b/i.test(text),name:"Source attribution",detail:"Attribute reporting, quotes and claims to identifiable sources."},
      {ok:/\b(?:20\d{2}|yesterday|today|on monday|on tuesday|on wednesday|on thursday|on friday|on saturday|on sunday)\b/i.test(text),name:"Temporal context",detail:"Make publication and event timing explicit."},
      {ok:headings.length>=2,name:"Information hierarchy",detail:headings.length+" headings detected."},
      {ok:uniqueSchemas.length>0,name:"Machine-readable entities",detail:uniqueSchemas.length?"Schema types: "+uniqueSchemas.join(", "):"No JSON-LD structured data detected."},
      {ok:!!title&&!!description,name:"Clear page framing",detail:title&&description?"Title and description are both present.":"Title or description is missing."}
    ],
    technical:[
      {ok:!!robotsResponse?.ok,name:"robots.txt availability",detail:robotsResponse?.ok?"robots.txt is reachable.":"robots.txt could not be fetched successfully.",tier:"compounding"},
      {ok:!!effectiveSitemapResponse?.ok,name:"XML sitemap availability",detail:effectiveSitemapResponse?.ok?"sitemap.xml is reachable.":"No accessible /sitemap.xml was found; verify the sitemap URL in robots.txt.",tier:"compounding"},
      {ok:!robots.includes("noindex")&&!/\bnoindex\b/i.test(robotsText),name:"Indexing directives",detail:robots.includes("noindex")?"A noindex directive appears in page metadata.":/\bnoindex\b/i.test(robotsText)?"A noindex directive appears in robots.txt.":"No noindex directive detected in page metadata or robots.txt."},
      {ok:robotsPolicy.allowed,name:"Googlebot robots.txt access",detail:robotsPolicy.rule},
      {ok:!softResponse||softResponse.status!==200,name:"Unknown pages return 404",detail:!softResponse?"Not checked: the test address could not be fetched.":softResponse.status===200?"A made-up address returns HTTP 200, so error or empty pages can be indexed as real content. Return 404 for unknown URLs.":"A made-up address returns HTTP "+softResponse.status+".",tier:"fatal"},
      {ok:!blockedBots.length,name:"Search and AI bot access",detail:robotsResponse?.ok?(blockedBots.length?"robots.txt blocks "+blockedBots.join(", ")+" from this page.":"Bingbot, OAI-SearchBot and PerplexityBot may crawl this page."):"robots.txt could not be fetched, so bot access was not checked.",tier:"fatal"},
      {ok:!!canonicalResolved,name:"Canonical URL validity",detail:canonicalResolved?"Canonical resolves to "+canonicalResolved: "Canonical URL is missing or invalid."},
      {ok:canonicalMatches,name:"Canonical consistency",detail:canonicalMatches?"Canonical points to this page.":canonicalResolved?"Canonical points to a different URL; verify that this is intentional.":"A valid canonical URL was not detected."},
      {ok:/name\s*=\s*["']viewport["']/i.test(html),name:"Mobile viewport",detail:/name\s*=\s*["']viewport["']/i.test(html)?"Viewport meta tag is present.":"Add a responsive viewport meta tag.",tier:"revenue"},
      {ok:!/<meta\b[^>]*http-equiv=["']refresh["']/i.test(html),name:"HTML redirect usage",detail:/<meta\b[^>]*http-equiv=["']refresh["']/i.test(html)?"Meta refresh redirect detected; use a server-side redirect where appropriate.":"No meta refresh redirect detected.",tier:"compounding"},
      {ok:!!response.headers.get("content-type")?.toLowerCase().includes("charset=utf-8")||/charset=["']?utf-8/i.test(html.slice(0,2000)),name:"Character encoding",detail:"Content-Type: "+(response.headers.get("content-type")||"not supplied")+". Check that UTF-8 is declared.",tier:"compounding"},
      {ok:!!response.headers.get("strict-transport-security"),name:"HSTS response header",detail:response.headers.get("strict-transport-security")?"Strict-Transport-Security header is present.":"HSTS header not observed; configure it at the HTTPS edge if appropriate.",tier:"fluff"}
    ],
    structured:[
      {ok:validSchemaBlocks>0,name:"Valid JSON-LD syntax",detail:validSchemaBlocks+" valid JSON-LD block(s); "+invalidSchemaBlocks+" invalid block(s)."},
      {ok:invalidSchemaBlocks===0,name:"JSON-LD parse errors",detail:invalidSchemaBlocks+" invalid JSON-LD block(s) detected."},
      {ok:!!articleSchema,name:"Article / NewsArticle schema",detail:articleSchema?"Article-type schema detected.":"Add accurate Article or NewsArticle schema for editorial content."},
      {ok:hasArticleHeadline,name:"Schema headline",detail:hasArticleHeadline?"Article schema contains a headline.":"Article schema headline is missing."},
      {ok:hasAuthor,name:"Schema author identity",detail:hasAuthor?"Article author is identified in structured data.":"Add a named Person or Organization author to Article schema."},
      {ok:hasPublisher,name:"Schema publisher identity",detail:hasPublisher?"Publisher or Organization schema detected.":"Add publisher identity to Article schema and site-wide Organization schema."},
      {ok:hasPublishedDate,name:"Schema publication date",detail:hasPublishedDate?"datePublished is present.":"Add an accurate datePublished value."},
      {ok:hasModifiedDate,name:"Schema modification date",detail:hasModifiedDate?"dateModified is present.":"Add dateModified when the article is materially updated."},
      {ok:hasMainEntity,name:"Schema canonical entity",detail:hasMainEntity?"mainEntityOfPage is present.":"Connect the Article entity to its canonical page using mainEntityOfPage."}
    ],
    content:[
      {ok:wordCount>=250,name:"Readable content volume",detail:wordCount+" visible words extracted; use editorial judgement rather than padding to a target."},
      {ok:h1===1,name:"Single primary heading",detail:h1+" H1 heading(s) found."},
      {ok:headings.every((h,i)=>i===0||h.level<=headings[i-1].level+1),name:"Heading hierarchy",detail:"Detected "+headings.length+" headings; avoid skipping heading levels."},
      {ok:!/(.)\1{7,}/i.test(text),name:"Repeated-character noise",detail:"Check the article body for accidental repeated characters or formatting debris."},
      {ok:aiTells.length<3,name:"Generic AI-writing phrases",detail:aiTells.length?aiTells.length+" generic phrase(s) found, such as "+[...new Set(aiTells.map(s=>s.toLowerCase()))].slice(0,3).join(", ")+". Replace them with specific facts.":"No stock AI-writing phrases found.",tier:"compounding"},
      {ok:paragraphs.length>0,name:"Paragraph structure",detail:paragraphs.length+" paragraph blocks detected in the article body."},
      {ok:!/<title[^>]*>\s*untitled/i.test(html),name:"Placeholder content",detail:"Check for placeholder or template text before publication."}
    ],
    images:[
      {ok:images.length===0||imageAltMissing===0,name:"Image alt attributes",detail:imageAltMissing+" of "+images.length+" images are missing alt attributes."},
      {ok:images.length<3||imageAltEmpty<images.length,name:"Non-empty image descriptions",detail:imageAltEmpty+" of "+images.length+" images are marked as decorative (empty alt). That is right for decoration; describe any that carry meaning."},
      {ok:imageWithoutDimensions<=images.length*0.2,name:"Image dimensions",detail:imageWithoutDimensions+" of "+images.length+" images lack width or height attributes."},
      {ok:images.length===0||lazyImages>0,name:"Lazy loading",detail:lazyImages+" of "+images.length+" images use loading=lazy. Keep the likely LCP/hero image eager."},
      {ok:images.every(tag=>!/(?:src|srcset)\s*=\s*["'][^"']+\.(?:bmp|tiff?)(?:[?#][^"']*)?["']/i.test(tag)),name:"Modern image formats",detail:"Review large images and prefer AVIF or WebP where supported."}
    ],
    links:[
      {ok:contextualTargets.size>=3,name:"Contextual internal links",detail:contextualTargets.size+" internal pages linked from the main content (navigation, header and footer excluded). Aim for 3 or more.",tier:"compounding"},
      {ok:externalLinks.length>0,name:"External references",detail:externalLinks.length+" external HTTP(S) links detected."},
      {ok:emptyAnchors===0,name:"Descriptive link names",detail:emptyAnchors+" links have no readable anchor text, aria-label or image alt text."},
      {ok:anchorsWithoutHref===0,name:"Anchor destinations",detail:anchorsWithoutHref+" anchor elements have no href attribute."}
    ],
    trust:[
      {ok:hasAuthor,name:"Author attribution",detail:hasAuthor?"A named author is present in Article schema.":"No structured author identity detected; make the byline visible and add author schema."},
      {ok:hasPublisher,name:"Publisher identity",detail:hasPublisher?"Publisher or organisation identity is present.":"Add a clear publisher identity in structured data."},
      {ok:hasPublishedDate,name:"Publication date transparency",detail:hasPublishedDate?"datePublished is present in Article schema.":"Provide a visible publication date and matching schema datePublished."},
      {ok:hasModifiedDate,name:"Update transparency",detail:hasModifiedDate?"dateModified is present.":"Add dateModified when the article is updated."},
      {ok:hasAboutContact,name:"Publisher transparency links",detail:hasAboutContact?"About, contact or editorial policy links detected.":"Link to About, Contact and editorial standards pages where available."}
    ],
    discovery:[
      {ok:!!robotsResponse?.ok,name:"robots.txt",detail:robotsResponse?.ok?"robots.txt is available.":"robots.txt was not found at the site root."},
      {ok:!!effectiveSitemapResponse?.ok,name:"XML sitemap",detail:effectiveSitemapResponse?.ok?"sitemap.xml is available.":"sitemap.xml was not found at the site root."},
      {ok:!!llmsResponse?.ok,name:"llms.txt",detail:llmsResponse?.ok?"llms.txt is available.":"llms.txt was not found at the site root; it is optional and not a search-engine requirement.",tier:"fluff"},
      {ok:!!llmsText.trim(),name:"llms.txt content",detail:llmsText.trim()?"llms.txt contains "+llmsText.trim().length+" characters.":"No readable llms.txt content found.",tier:"fluff"}
    ]
  };
  // An author, dates and Article markup matter on an article. On a homepage, shop or service page they are not problems.
  const article=isArticlePage({html,url:target,schemaTypes:uniqueSchemas});
  if(!article){
    const drop=(key,names)=>{checks[key]=checks[key].filter(c=>!names.includes(c.name));};
    drop("structured",["Article / NewsArticle schema","Schema headline","Schema author identity","Schema publisher identity","Schema publication date","Schema modification date","Schema canonical entity"]);
    drop("trust",["Author attribution","Publication date transparency","Update transparency"]);
    drop("geo",["Source attribution","Temporal context"]);
    drop("links",["External references"]);
  }
  checks.aio=aioChecks({html,robotsMeta:meta("robots")+","+meta("googlebot"),robotsHeader:response.headers.get("x-robots-tag")||"",googlebotAllowed:robotsPolicy.allowed,googlebotRule:robotsPolicy.rule,wordCount});
  checks.sxo=sxoChecks({html,title,h1:h1Text,images,responseMs,wordCount});
  if(pasted){
    // Pasted source says nothing about the server. Site files count only if the site let us read them.
    const unknown=new Set(["HSTS response header","Server answers quickly","Unknown pages return 404"]);
    if(!robotsResponse?.ok)for(const n of ["robots.txt availability","robots.txt","Googlebot robots.txt access","Search and AI bot access","Googlebot may read this page for AI Overviews"])unknown.add(n);
    if(!effectiveSitemapResponse?.ok)for(const n of ["XML sitemap availability","XML sitemap"])unknown.add(n);
    if(!llmsResponse?.ok)for(const n of ["llms.txt","llms.txt content"])unknown.add(n);
    for(const key of Object.keys(checks))checks[key]=checks[key].filter(c=>!unknown.has(c.name));
  }
  const score=items=>Math.round(items.filter(x=>x.ok).length/Math.max(1,items.length)*100);
  const categoryScores=Object.fromEntries(Object.entries(checks).map(([key,items])=>[key,key==="aio"?aioScore(items):score(items)]));
  const priorityFixes=Object.entries(checks).flatMap(([category,items])=>items.filter(item=>!item.ok).map(item=>{const tier=item.tier||CATEGORY_TIER[category]||"compounding";return {category,name:item.name,detail:item.detail,tier,priority:TIER_PRIORITY[tier],minutes:fixMinutes(category)};})).sort((a,b)=>TIER_ORDER[a.tier]-TIER_ORDER[b.tier]);
  const verdict=fixVerdict(priorityFixes);
  return {url:target.href,platform:detectPlatform(html),pageType:article?"article":"page",business:businessOf(html,title,target.hostname),status:response.status,auditedAt:new Date().toISOString(),title,metaDescription:description,canonical,wordCount,headingCount:headings.length,headings,schemaTypes:uniqueSchemas,metrics:{images:images.length,imagesMissingAlt:imageAltMissing,internalLinks:internalLinks.length,externalLinks:externalLinks.length,validJsonLdBlocks:validSchemaBlocks,invalidJsonLdBlocks:invalidSchemaBlocks},scores:{seo:score([...checks.seo,...checks.technical]),aeo:score(checks.aeo),geo:score(checks.geo),aio:aioScore(checks.aio),sxo:score(checks.sxo)},categoryScores,verdict,priorityFixes,checks};
}



// ---------------------------------------------------------------------------
// Agent-readiness audit: four layers (Discovery 20, Access 30, Usability 40, Payments 10),
// each scored by the share of its checks that pass, graded A+ 95+, A 86+, B 70+, C 48+, D 28+, F below.
// ---------------------------------------------------------------------------
// Rough time to fix, in minutes, by kind of fix. An estimate for planning, not a promise.
const FIX_MINUTES = { technical: 20, structured: 30, seo: 15, images: 15, links: 20, trust: 60, content: 45, aeo: 30, geo: 30, aio: 20, sxo: 30, discovery: 30 };
const AGENT_FIX_MINUTES = { discovery: 30, access: 45, usability: 120, payments: 240 };
const AGENT_CHECK_MINUTES = { "form-labels": 20, "link-names": 20, handoff: 15, "auth-entry": 15, lang: 5, h1: 10, canonical: 15, "title-description": 15, checkout: 30 };
export function fixMinutes(category) { return FIX_MINUTES[category] ?? 30; }
const AGENT_LAYERS = {
  discovery: { label: "Discovery", weight: 20, question: "Can an agent find and recommend the site?" },
  access: { label: "Access", weight: 30, question: "Can an agent fetch and understand what the product is, who it is for and what it costs?" },
  usability: { label: "Usability", weight: 40, question: "Can an agent sign in, operate the product and hand off to a human?" },
  payments: { label: "Payments", weight: 10, question: "Can an agent complete a machine-payable transaction?" }
};
const AGENT_GRADES = [
  [95, "A+", "Leading"], [86, "A", "Agent-ready"], [70, "B", "Competitive"],
  [48, "C", "Needs work"], [28, "D", "At risk"], [0, "F", "Unusable"]
];
// User-triggered assistants and AI search bots. Training crawlers (GPTBot, ClaudeBot, Google-Extended) are left out:
// blocking them does not stop an agent acting for a user. The AI search audit reports them separately.
const AGENT_USER_AGENTS = ["ChatGPT-User", "Claude-User", "Perplexity-User", "OAI-SearchBot", "Claude-SearchBot", "PerplexityBot"];
const AGENT_UA = "Citewize-Audit/1.0 (+https://seo.falsewinger.com)";

function agentGrade(score) {
  const [, grade, label] = AGENT_GRADES.find(([min]) => score >= min);
  return { grade, label };
}
function stripTags(html) {
  return decodeHtml(String(html || "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
function collectJsonLd(html) {
  const nodes = [];
  for (const m of String(html || "").matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = v => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (v && typeof v === "object") { nodes.push(v); if (v["@graph"]) walk(v["@graph"]); Object.values(v).forEach(x => typeof x === "object" && walk(x)); }
      };
      walk(JSON.parse(m[1].trim()));
    } catch { /* invalid JSON-LD is reported by the SEO audit */ }
  }
  return nodes;
}
function schemaTypes(nodes) {
  return new Set(nodes.flatMap(n => [].concat(n["@type"] || [])).map(t => String(t).toLowerCase()));
}
function extractLinks(html, base) {
  const links = [];
  for (const m of String(html || "").matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = decodeHtml(extractHtmlAttribute(m[1], "href"));
    const label = (stripTags(m[2]) || extractHtmlAttribute(m[1], "aria-label") || extractHtmlAttribute(m[1], "title")).trim();
    let abs = null; try { abs = href ? new URL(href, base) : null; } catch {}
    links.push({ href, url: abs, label, text: (label + " " + href).toLowerCase() });
  }
  return links;
}
function findLink(links, pattern) { return links.find(l => pattern.test(l.text)); }

async function agentProbe(url, accept, timeout = 5000) {
  try {
    const { response } = await fetchFollow(url, { "User-Agent": AGENT_UA, "Accept": accept }, timeout);
    const type = response.headers.get("content-type") || "";
    let body = "";
    if (response.status >= 200 && response.status < 300 && /^(text\/|application\/(json|xml|yaml|x-yaml|vnd\.oai\.openapi))/.test(type)) {
      body = await readResponseText(response, 400000).catch(() => "");
    }
    return { status: response.status, type, body, ok: response.status >= 200 && response.status < 300 };
  } catch (error) {
    return { status: 0, type: "", body: "", ok: false, error: error.message || "Request failed" };
  }
}

async function auditAgentReadiness(raw) {
  const safe = isSafePublicTarget(raw); if (safe.error) return { error: safe.error };
  const started = Date.now();
  let target, page;
  try {
    const { response, url } = await loadPage(safe.url, { "User-Agent": AGENT_UA, "Accept": "text/html,application/xhtml+xml" }, 10000);
    // Nothing can be graded from a block page, so say so instead of giving a poor grade.
    if (BLOCK_STATUSES.has(response.status)) { if (response.body) await response.body.cancel().catch(() => {}); return pageError(response); }
    const type = response.headers.get("content-type") || "";
    const body = response.ok && /^(text\/|application\/xhtml)/.test(type) ? await readResponseText(response, 400000).catch(() => "") : "";
    if (!body && response.body) await response.body.cancel().catch(() => {});
    target = url; page = { status: response.status, type, body, ok: response.ok };
  } catch (error) { return { error: "The page could not be fetched: " + (error.message || "no response") + "." }; }
  const origin = target.origin;

  const paths = {
    robots: ["/robots.txt", "text/plain"],
    sitemap: ["/sitemap.xml", "application/xml,text/xml"],
    llms: ["/llms.txt", "text/plain,text/markdown"],
    llmsFull: ["/llms-full.txt", "text/plain,text/markdown"],
    mcp: ["/.well-known/mcp.json", "application/json"],
    aiPlugin: ["/.well-known/ai-plugin.json", "application/json"],
    openapi: ["/openapi.json", "application/json,application/vnd.oai.openapi+json"],
    oauthAs: ["/.well-known/oauth-authorization-server", "application/json"],
    oauthPr: ["/.well-known/oauth-protected-resource", "application/json"],
    security: ["/.well-known/security.txt", "text/plain"],
    x402: ["/.well-known/x402", "application/json"],
    pricing: ["/pricing", "text/html"]
  };
  const keys = Object.keys(paths);
  const results = await mapLimit(keys, 4, key => agentProbe(new URL(paths[key][0], origin), paths[key][1]));
  const r = Object.fromEntries(keys.map((k, i) => [k, results[i] || { ok: false, status: 0, body: "" }]));
  const markdown = await agentProbe(target, "text/markdown, text/plain;q=0.5");

  const html = page.body || "";
  const text = stripTags(html);
  const words = text ? text.split(/\s+/).length : 0;
  const scriptBytes = [...html.matchAll(/<script\b[\s\S]*?<\/script>/gi)].reduce((n, m) => n + m[0].length, 0);
  const nodes = collectJsonLd(html);
  const types = schemaTypes(nodes);
  const links = extractLinks(html, target);
  const meta = name => { const m = html.match(new RegExp("<meta\\b[^>]*(?:name|property)\\s*=\\s*[\"']" + name + "[\"'][^>]*>", "i")); return m ? decodeHtml(extractHtmlAttribute(m[0], "content")) : ""; };
  const title = decodeHtml((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim();
  const description = meta("description") || meta("og:description");
  const lang = extractHtmlAttribute((html.match(/<html\b[^>]*>/i) || [""])[0], "lang");
  const canonical = (html.match(/<link\b[^>]*rel\s*=\s*["']?canonical[^>]*>/i) || [""])[0];
  const h1s = (html.match(/<h1\b/gi) || []).length;
  const llms = r.llms.ok && !/<html/i.test(r.llms.body) ? r.llms.body : "";
  const llmsFull = r.llmsFull.ok && !/<html/i.test(r.llmsFull.body) ? r.llmsFull.body : "";
  const robotsGroups = r.robots.ok ? parseRobots(r.robots.body) : [];
  const org = nodes.find(n => [].concat(n["@type"] || []).some(t => /^(organization|corporation|localbusiness|newsmediaorganization|website)$/i.test(t)));
  const offers = nodes.filter(n => [].concat(n["@type"] || []).some(t => /^(offer|aggregateoffer|pricespecification)$/i.test(t)));
  const pricedOffer = offers.find(o => (o.price !== undefined || o.lowPrice !== undefined) && o.priceCurrency);
  const inputs = [...html.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)].filter(m => !/type\s*=\s*["']?(hidden|submit|button|image|reset)/i.test(m[2]));
  const labelled = inputs.filter(m => /aria-label(ledby)?\s*=|\bid\s*=/.test(m[2]) || /placeholder\s*=/.test(m[2]));
  const emptyLinks = links.filter(l => !l.label);
  const challenge = /cf-chl|challenge-platform|captcha-delivery|px-captcha|_incapsula_|Just a moment\.\.\./i.test(html);
  const captcha = /recaptcha|hcaptcha|challenges\.cloudflare\.com\/turnstile/i.test(html);
  const linkRel = rel => new RegExp("<link\\b[^>]*rel\\s*=\\s*[\"']?[^\"'>]*" + rel, "i").test(html);
  const mentions = (body, re) => re.test(String(body || ""));

  const checks = [];
  // `applies` false: the check is about something this site does not have (an API, a shop) or an optional extra.
  // It is then listed as not counted, never as a failure. When the site does have it, it counts as a pass.
  // `applies` null: there is nothing on the page to check (no forms, no links), so it is not a pass either.
  const add = (layer, id, name, ok, detail, fix, applies = true) => checks.push({ layer, id, name, ok: !!ok && applies !== null, detail, fix: ok ? "" : fix, ...((ok && applies !== null) || applies ? {} : { na: true }) });

  // Discovery
  add("discovery", "reachable", "Page answers agents without a block or challenge", page.ok && !challenge,
    page.ok ? (challenge ? "A bot challenge page was served." : "HTTP " + page.status + ".") : "HTTP " + page.status + ".",
    "Let verified agents and assistants through your WAF/bot rules; serve the real page, not a challenge.");
  add("discovery", "robots", "robots.txt is published", r.robots.ok, r.robots.ok ? "Found /robots.txt." : "No /robots.txt (HTTP " + r.robots.status + ").",
    "Publish /robots.txt with explicit rules for AI user agents and a Sitemap line.");
  const blocked = AGENT_USER_AGENTS.filter(ua => !robotsDecision(robotsGroups, ua, target.pathname || "/").allowed);
  add("discovery", "robots-agents", "AI assistants and search agents may fetch this page", blocked.length === 0,
    blocked.length ? "Blocked by robots.txt: " + blocked.join(", ") + "." : "None of " + AGENT_USER_AGENTS.length + " agent user agents is disallowed.",
    "Allow user-triggered agents (ChatGPT-User, Claude-User, Perplexity-User) and AI search bots, even if you block training crawlers.");
  const sitemapFile = r.sitemap.ok && !/text\/html/i.test(r.sitemap.type);
  const sitemapInRobots = /^\s*sitemap\s*:/im.test(r.robots.body || "");
  add("discovery", "sitemap", "Sitemap is discoverable", sitemapFile || sitemapInRobots, sitemapFile ? "Found /sitemap.xml." : sitemapInRobots ? "Sitemap declared in robots.txt." : "No sitemap found.",
    "Publish an XML sitemap and reference it from robots.txt.");
  add("discovery", "llms", "llms.txt is published", !!llms, llms ? "Found /llms.txt (" + llms.length + " chars)." : "No /llms.txt.",
    "Publish /llms.txt: an H1 with the product name, a one-paragraph summary and links to key pages and docs.");
  add("discovery", "llms-structure", "llms.txt has a title, summary and links", !!llms && /^#\s+\S/m.test(llms) && /\[[^\]]+\]\([^)]+\)/.test(llms),
    llms ? "Checked for an H1 and Markdown links." : "No llms.txt to check.", "Follow the llms.txt format: '# Name', a '> summary' line, then '## Section' lists of [links](url).", !!llms);
  add("discovery", "title-description", "Title and description say what the site is", title.length >= 10 && description.length >= 50,
    "Title " + title.length + " chars, description " + description.length + " chars.", "Write a specific <title> and a 50–160 character meta description naming the product and audience.");
  add("discovery", "entity", "Organization/WebSite entity in JSON-LD", !!org, org ? "Found " + [].concat(org["@type"]).join("/") + "." : "No Organization or WebSite JSON-LD.",
    "Add Organization JSON-LD with name, url, logo and sameAs links to official profiles.");
  add("discovery", "sameas", "Entity links to official profiles (sameAs)", !!org && [].concat(org.sameAs || []).length > 0,
    org ? [].concat(org.sameAs || []).length + " sameAs links." : "No entity to check.", "List your official profiles in sameAs.", !!org);

  // Access
  add("access", "server-text", "Meaningful text without running JavaScript", words >= 150, words + " words in server-delivered HTML.",
    "Server-render the main content; many agents do not execute JavaScript.");
  add("access", "not-js-shell", "Page is not an empty JavaScript shell", words >= 40 || scriptBytes < html.length * 0.6,
    Math.round(scriptBytes / Math.max(1, html.length) * 100) + "% of the HTML is script.", "Pre-render or SSR the page so the HTML carries content, not only a script bundle.");
  const mdNegotiated = markdown.ok && /markdown/i.test(markdown.type);
  const mdAlternate = linkRel("alternate") && /<link\b[^>]*type\s*=\s*["']?text\/markdown/i.test(html);
  add("access", "markdown", "Markdown version is available to agents", mdNegotiated || mdAlternate || !!llmsFull,
    mdNegotiated ? "Serves text/markdown on Accept negotiation." : mdAlternate ? "Declares a text/markdown alternate." : llmsFull ? "Publishes /llms-full.txt." : "No Markdown version found.",
    "Serve Markdown when the request has Accept: text/markdown, or link a .md alternate, or publish /llms-full.txt.", false);
  add("access", "lang", "Language is declared", !!lang, lang ? "lang=\"" + lang + "\"." : "No lang attribute on <html>.", "Set <html lang=\"…\">.");
  add("access", "h1", "One clear H1", h1s === 1, h1s + " H1 elements.", "Use exactly one H1 that names the product or page subject.");
  add("access", "canonical", "Canonical URL declared", !!canonical, canonical ? "Canonical link present." : "No canonical link.", "Add <link rel=\"canonical\"> so agents cite one URL.");
  add("access", "product-schema", "Product/SoftwareApplication/Service described in JSON-LD", ["product", "softwareapplication", "webapplication", "service", "mobileapplication"].some(t => types.has(t)),
    "Schema types: " + ([...types].join(", ") || "none") + ".", "Describe the offering with Product, SoftwareApplication or Service JSON-LD.");
  const pricingLink = findLink(links, /\b(pricing|plans|price)\b/);
  const pricingPage = r.pricing.ok && /\bpric(e|es|ing)\b|\/\s*(mo|month|year|yr)\b/i.test(stripTags(r.pricing.body));
  add("access", "pricing", "Pricing is discoverable", !!pricingLink || pricingPage || !!pricedOffer,
    pricingLink ? "Linked: " + (pricingLink.label || pricingLink.href) + "." : pricingPage ? "/pricing shows prices." : pricedOffer ? "Price in JSON-LD." : "No pricing link or page.",
    "Link a pricing page from the homepage and state prices in text, not only in images or after sign-up.");
  const docsLink = findLink(links, /\b(docs|documentation|developers?|api reference|help center|help centre)\b/);
  add("access", "docs", "Docs or help are linked", !!docsLink || mentions(llms, /docs|documentation|api/i),
    docsLink ? "Linked: " + (docsLink.label || docsLink.href) + "." : "No docs/help link found.", "Link documentation or a help centre from the homepage and from llms.txt.");
  add("access", "faq", "Common questions are answered on-page", types.has("faqpage") || /<h[2-4][^>]*>[^<]{3,120}\?\s*<\/h[2-4]>/i.test(html),
    types.has("faqpage") ? "FAQPage JSON-LD present." : "Looked for question headings.", "Answer who it is for, what it costs and how it works as short Q&A sections.");

  // Usability
  const authLink = findLink(links, /\b(sign ?up|log ?in|sign ?in|get started|create account|register|start free)\b/);
  const onSite = l => l.url && l.url.hostname === target.hostname;
  const apiSite = r.openapi.ok && mentions(r.openapi.body, /"(openapi|swagger)"\s*:/) || linkRel("service-desc") || mentions(llms, /\bAPI\b|\bMCP\b/)
    || links.some(l => /\bAPI\b|\bfor developers\b|\bdevelopers? (?:docs|portal|hub|cent(?:er|re))\b/i.test(l.label) || (onSite(l) && /^\/(?:api|developers?)(?:\/|$)/i.test(l.url.pathname)));
  const openapiOk = r.openapi.ok && mentions(r.openapi.body, /"(openapi|swagger)"\s*:/);
  add("usability", "openapi", "Machine-readable API description", openapiOk || linkRel("service-desc") || mentions(llms, /openapi|swagger/i),
    openapiOk ? "Found /openapi.json." : linkRel("service-desc") ? "rel=service-desc link present." : "No OpenAPI description found.",
    "Publish an OpenAPI document (e.g. /openapi.json) and link it with rel=\"service-desc\" and from llms.txt.", apiSite);
  const mcpOk = (r.mcp.ok && mentions(r.mcp.body, /^\s*[{[]/)) || mentions(llms, /\bmcp\b|model context protocol/i) || !!findLink(links, /\bmcp\b|model context protocol/);
  add("usability", "mcp", "MCP server is advertised", mcpOk, mcpOk ? "MCP endpoint or docs referenced." : "No MCP server found at /.well-known/mcp.json, in llms.txt or in links.",
    "If you have an API, ship a remote MCP server and advertise it at /.well-known/mcp.json and in llms.txt.", apiSite);
  const webmcp = /navigator\.modelContext|\btoolname\s*=|\btooldescription\s*=/i.test(html);
  add("usability", "webmcp", "WebMCP tools exposed in the page", webmcp, webmcp ? "WebMCP tool declarations found." : "No navigator.modelContext or toolname attributes.",
    "Expose key actions (search, sign up, book) as WebMCP tools so in-browser agents can call them directly.", false);
  const oauthOk = (r.oauthAs.ok && mentions(r.oauthAs.body, /issuer/)) || (r.oauthPr.ok && mentions(r.oauthPr.body, /resource/));
  add("usability", "oauth", "OAuth metadata for agent sign-in", oauthOk, oauthOk ? "OAuth discovery document found." : "No /.well-known/oauth-authorization-server or oauth-protected-resource.",
    "Publish OAuth 2.0 discovery metadata so agents can authenticate on the user's behalf without scraping login forms.", apiSite && !!authLink && !(openapiOk && !/"securitySchemes"/.test(r.openapi.body)));
  add("usability", "auth-entry", "Sign-up or sign-in entry point is linked", !!authLink, authLink ? "Linked: " + (authLink.label || authLink.href) + "." : "No sign-up/sign-in link found.",
    "Make sign-up and sign-in plain, labelled links in the HTML.", false);
  add("usability", "form-labels", "Form fields are labelled", inputs.length === 0 || labelled.length / inputs.length >= 0.8,
    inputs.length ? labelled.length + " of " + inputs.length + " fields have an id/label hook, aria-label or placeholder." : "No form fields on this page.",
    "Give every field a <label for>, aria-label or clear name so agents know what to type.", inputs.length ? true : null);
  add("usability", "link-names", "Links have readable names", emptyLinks.length <= Math.max(2, links.length * 0.05),
    emptyLinks.length + " of " + links.length + " links have no text or aria-label.", "Add text or aria-label to icon-only links and buttons.", links.length ? true : null);
  add("usability", "no-captcha", "No CAPTCHA on the entry page", !captcha, captcha ? "A CAPTCHA script loads on this page." : "No CAPTCHA script detected.",
    "Avoid CAPTCHAs on landing pages; use risk-based checks that let verified agents through.");
  const contactLink = findLink(links, /\b(contact|support|help|talk to sales|book a demo)\b|mailto:/);
  add("usability", "handoff", "Human handoff is available", !!contactLink, contactLink ? "Linked: " + (contactLink.label || contactLink.href) + "." : "No contact/support link found.",
    "Link a contact, support or sales path so an agent can hand the user to a person.");
  add("usability", "security-txt", "security.txt lists an operator contact", r.security.ok && !/text\/html/i.test(r.security.type) && /contact\s*:/i.test(r.security.body),
    r.security.ok ? "Found /.well-known/security.txt." : "No /.well-known/security.txt.", "Publish /.well-known/security.txt with a Contact line.", false);

  // Payments
  const amounts = nodes.flatMap(n => [n.price, n.lowPrice]).filter(v => v !== undefined && v !== "").map(Number);
  const freeOnly = amounts.length > 0 && amounts.every(v => v === 0);
  const sells = !!pricedOffer || !!pricingLink || pricingPage || types.has("product");
  add("payments", "price-data", "Prices are machine-readable", !!pricedOffer, pricedOffer ? "Offer with price and currency in JSON-LD." : "No Offer with price + priceCurrency.",
    "Add Offer JSON-LD (price, priceCurrency, url) for each plan or product.", sells);
  const checkoutLink = findLink(links, /\b(buy|checkout|subscribe|upgrade|add to cart|purchase|order now)\b/);
  add("payments", "checkout", "Purchase path is linked", !!checkoutLink, checkoutLink ? "Linked: " + (checkoutLink.label || checkoutLink.href) + "." : "No buy/subscribe/checkout link found.",
    "Link a direct purchase or subscribe path that works without a sales call.", sells && !freeOnly);
  const agentPay = r.x402.ok || r.x402.status === 402 || mentions(llms, /x402|agentic commerce|agent payments|acp\b|ap2\b/i);
  add("payments", "agent-payments", "Agent payment protocol advertised", agentPay, agentPay ? "x402 / agentic-commerce signal found." : "No x402 endpoint or agentic-commerce mention.",
    "If agents should pay, support an agent payment protocol (x402, ACP or AP2) and say so in llms.txt.", false);

  // A layer with nothing to check (no prices, so no payment checks) is left out and the others are scaled up to 100.
  const counted = checks.filter(c => !c.na);
  const scale = 100 / Object.entries(AGENT_LAYERS).reduce((n, [key, l]) => n + (counted.some(c => c.layer === key) ? l.weight : 0), 0);
  const layers = Object.fromEntries(Object.entries(AGENT_LAYERS).map(([key, layer]) => {
    const items = counted.filter(c => c.layer === key), passed = items.filter(c => c.ok).length;
    const weight = items.length ? Math.round(layer.weight * scale * 10) / 10 : 0;
    const points = items.length ? layer.weight * scale * passed / items.length : 0;
    return [key, { ...layer, weight, passed, total: items.length, points: Math.round(points * 10) / 10, percent: items.length ? Math.round(passed / items.length * 100) : null }];
  }));
  const score = Math.round(Object.values(layers).reduce((n, l) => n + l.points, 0));
  const { grade, label } = agentGrade(score);
  const fixes = counted.filter(c => !c.ok).map(c => ({ layer: c.layer, id: c.id, name: c.name, fix: c.fix, impact: layers[c.layer].weight / Math.max(1, layers[c.layer].total), minutes: AGENT_CHECK_MINUTES[c.id] ?? AGENT_FIX_MINUTES[c.layer] ?? 30 }))
    .sort((a, b) => b.impact - a.impact).map(f => ({ ...f, impact: Math.round(f.impact * 10) / 10 }));

  return {
    url: target.href, platform: detectPlatform(html), status: page.status, audited_at: new Date().toISOString(), duration_ms: Date.now() - started,
    score, grade, grade_label: label, layers, checks, fixes,
    methodology: "Four weighted layers scored by the share of checks that pass. Checks that do not apply to the site, and optional extras it does not have, are not counted. Checks read server-delivered HTML and well-known files; they do not run a live agent."
  };
}

// ---------------------------------------------------------------------------
// Request handling
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Site tools: llms.txt, sitemap.xml, robots.txt, title and meta suggestions, and missing pages.
// One pass: the homepage, up to maxPages-1 sitemap pages and up to 5 homepage links (about 30 requests in all).
// ---------------------------------------------------------------------------
const TOOL_PAGES = 15;
// Which feature each paid-capable route belongs to. Routes not listed are free.
const FEATURE_OF_ROUTE = { "/api/ai-audit/site": "site-crawl", "/api/seo/site-tools": "site-tools", "/api/seo/listing-kit": "listing-kit" };
// Checked before the cache, so a free account never receives a cached Premium result.
async function planGate(request, env, feature) {
  const on = premiumSwitchOn(env);
  if (!on || !feature) return null;
  const db = env.DB && typeof env.DB.prepare === "function" ? env.DB : null;
  let user = null;
  if (db) { await ensureWorkspaceSchema(db); user = await currentUser(request, db); }
  return gateDecision({ on, feature, plan: user ? effectivePlan(user) : "free", signedIn: !!user });
}
const toolPages = body => { const n = Math.floor(Number(body?.max_pages || TOOL_PAGES)); return Math.min(TOOL_PAGES, Math.max(3, Number.isFinite(n) ? n : TOOL_PAGES)); };
const NON_HTML_PATH = /\.(?:pdf|jpg|jpeg|png|gif|webp|svg|xml|zip|mp4|mp3|css|js)(?:$|\?)/i;
const pathOf = url => { const u = new URL(url); return u.pathname + u.search; };

async function auditSiteTools(raw, maxPages = TOOL_PAGES) {
  const safe = isSafePublicTarget(raw); if (safe.error) return { error: safe.error };
  let home, homeResponse;
  try { ({ response: homeResponse, url: home } = await loadPage(safe.url, { "User-Agent": "Citewize-Audit/1.0 (+https://seo.falsewinger.com)", "Accept": "text/html,application/xhtml+xml" }, 10000)); }
  catch (error) { return { error: error.message || "The page could not be fetched." }; }
  if (!homeResponse.ok) return pageError(homeResponse);
  const homeHtml = await readResponseText(homeResponse, 2 * 1024 * 1024);
  const discovery = await discoverAuditPages(home.href, maxPages);
  const sitemapUrl = discovery.sitemapsOk ? new URL("/sitemap.xml", home.origin).href : null;
  const homePage = extractPage(homeHtml, home.href);
  const sitemapPages = discovery.urls.filter(url => url !== home.href).slice(0, maxPages - 1);
  const linkedPages = [...new Set([...homeHtml.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1/gi)].map(m => {
    try { const u = new URL(m[2], home); u.hash = ""; return u.origin === home.origin && /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
  }).filter(Boolean))]
    .filter(url => url !== home.href && !sitemapPages.includes(url) && !NON_HTML_PATH.test(pathOf(url)) && robotsDecision(discovery.robotsGroups, "Citewize-Audit", pathOf(url)).allowed)
    .slice(0, 5);

  const fetchPage = async (url, source) => {
    try {
      const { response, url: final } = await fetchFollow(url, { "User-Agent": "Citewize-Audit/1.0 (+https://seo.falsewinger.com)", "Accept": "text/html,application/xhtml+xml" }, 8000);
      if (!response.ok) { if (response.body) await response.body.cancel().catch(() => {}); return { url, final: final.href, status: response.status, source }; }
      const isHtml = /text\/html|application\/xhtml\+xml/i.test(response.headers.get("content-type") || "");
      if (!isHtml) { if (response.body) await response.body.cancel().catch(() => {}); return { url, final: final.href, status: 200, source, isPage: false }; }
      const html = await readResponseText(response, 1024 * 1024);
      return { ...extractPage(html, final.href), url, final: final.href, status: 200, source, isPage: true };
    } catch (error) { return { url, final: url, status: 0, source, error: error.message }; }
  };
  const queued = [...sitemapPages.map(url => [url, "sitemap"]), ...linkedPages.map(url => [url, "homepage link"])];
  const fetched = await mapLimit(queued, 3, ([url, source]) => fetchPage(url, source));
  const homeEntry = { ...homePage, url: home.href, final: home.href, status: 200, source: "homepage", isPage: true };
  const entries = [homeEntry, ...fetched.filter(Boolean)];
  const pages = entries.filter(e => e.status === 200 && e.isPage && new URL(e.final).origin === home.origin);
  const indexable = pages.filter(e => e.indexable !== false);
  const missing = missingPages(entries.filter(e => e !== homeEntry).map(e => ({ url: e.url, status: e.status, source: e.source })));
  const name = siteName(homePage.title, home.hostname);
  const suggestions = pages.flatMap(e => {
    const title = suggestTitle(e, name), meta = suggestMeta(e);
    return title || meta ? [{ url: e.final, title, meta }] : [];
  });
  return {
    url: home.href, hostname: home.hostname, platform: detectPlatform(homeHtml), audited_at: new Date().toISOString(),
    summary: { pages_checked: entries.length, pages_ok: pages.length, missing: missing.length, indexable: indexable.length, suggestions: suggestions.length, sitemap_found: !!sitemapUrl },
    llms_txt: buildLlmsTxt({ name, summary: homePage.description, pages: indexable.map(e => ({ title: e.title, url: e.final, description: e.description })) }),
    sitemap_xml: buildSitemapXml(indexable.map(e => e.final)),
    robots: robotsSuggestion({ robotsText: discovery.robotsText, sitemapUrl }),
    missing_pages: missing,
    suggestions,
    limitations: [
      "Checks the homepage, up to " + (maxPages - 1) + " sitemap pages and up to 5 homepage links. A larger site is sampled, not fully crawled.",
      "The llms.txt and sitemap are drafts from the pages checked. Your CMS sitemap is the full list; compare before replacing it.",
      "Title and meta suggestions come from each page's own H1 and opening sentence. Read each one before using it.",
      "robots.txt advice only adds lines. It never removes or rewrites an existing rule."
    ]
  };
}

// Listing copy and a directory checklist for one site. Reads the homepage only; submits nothing.
// Name and town only, to fill in the AI questions form.
const businessOf = (html, title, host) => { const b = extractBusiness(html); return { name: b.name || siteName(title, host), town: b.town }; };
const kitOptions = body => [Object.hasOwn(LISTING_KINDS, String(body?.category)) ? body.category : "software", Object.hasOwn(LISTING_COUNTRIES, String(body?.country)) ? body.country : "other"];
async function listingKitFor(raw, category, country) {
  const safe = isSafePublicTarget(raw); if (safe.error) return { error: safe.error };
  let home, response;
  try { ({ response, url: home } = await loadPage(safe.url, { "User-Agent": "Citewize-Audit/1.0 (+https://seo.falsewinger.com)", "Accept": "text/html,application/xhtml+xml" }, 10000)); }
  catch (error) { return { error: error.message || "The page could not be fetched." }; }
  if (!response.ok) return pageError(response);
  const html = await readResponseText(response, 2 * 1024 * 1024);
  const page = extractPage(html, home.href);
  return { url: home.href, hostname: home.hostname, audited_at: new Date().toISOString(), ...buildListingKit(page, siteName(page.title, home.hostname), category, country), business: extractBusiness(html) };
}

const CACHE_SECONDS = 900; // a repeat check of the same URL within 15 minutes is served from cache and not counted
const MAX_SITE_PAGES = 20; // keeps a site crawl under 50 outbound requests (Workers Free limit); raise on Workers Paid
const sitePages = body => { const n = Math.floor(Number(body?.max_pages || MAX_SITE_PAGES)); return Math.min(MAX_SITE_PAGES, Math.max(1, Number.isFinite(n) ? n : MAX_SITE_PAGES)); };
const URL_AUDITS = {
  "/api/seo/url-audit": { bucket: "seo-url", limit: 5, name: "Page check", paste: true, run: (url, body) => auditSeoPublicUrl(url, { html: body?.html }) },
  "/api/ai-audit": { bucket: "audit", limit: 5, name: "AI search check", history: "ai", paste: true, run: (url, body) => auditSiteUrl(url, body?.html ? { html: body.html, skipSiteFiles: true, skipCrawlerProbes: true } : {}) },
  "/api/agent-audit": { bucket: "agent", limit: 5, name: "Agents check", history: "agent", run: url => auditAgentReadiness(url) },
  "/api/ai-audit/site": { bucket: "site", limit: 5, name: "Site crawl", run: (url, body) => auditWholeSite(url, sitePages(body)), key: body => String(sitePages(body)) },
  "/api/seo/site-tools": { bucket: "tools", limit: 5, name: "Site tools", run: (url, body) => auditSiteTools(url, toolPages(body)), key: body => String(toolPages(body)) },
  "/api/seo/listing-kit": { bucket: "tools", limit: 5, name: "Listing kit", run: (url, body) => listingKitFor(url, ...kitOptions(body)), key: body => kitOptions(body).join("-") }
};

// History keeps only what the history lists show (no full report), never fails the check, and drops rows older than 90 days.
async function saveHistory(env, kind, r) {
  if (!kind || !env.DB || typeof env.DB.prepare !== "function") return false;
  try {
    await ensureKitSchema(env.DB);
    const at = r.audited_at || new Date().toISOString();
    if (kind === "agent") await env.DB.prepare("INSERT INTO agent_audit_history (id,url,score,grade,report_json,audited_at) VALUES (?,?,?,?,'',?)").bind(crypto.randomUUID(), r.url, r.score, r.grade, at).run();
    else await env.DB.prepare("INSERT INTO ai_audit_history (id,url,score,report_json,audited_at) VALUES (?,?,?,'',?)").bind(crypto.randomUUID(), r.url, r.score, at).run();
    // shortcut: old rows are pruned on about 1 in 100 saves rather than on a schedule.
    if (Math.random() < 0.01) {
      const cutoff = new Date(Date.now() - 90 * 864e5).toISOString();
      await env.DB.batch([env.DB.prepare("DELETE FROM ai_audit_history WHERE audited_at < ?").bind(cutoff), env.DB.prepare("DELETE FROM agent_audit_history WHERE audited_at < ?").bind(cutoff)]);
    }
    return true;
  } catch { return false; }
}

// People using the same AI service arrive from the same few addresses, so MCP gets a higher limit for each address.
// The overall cap protects the service, and the sites being checked, from one runaway agent.
const MCP_LIMIT = 40, MCP_TOTAL = 400;
const mcpAllowance = env => allowAuditRequest({ headers: new Headers({ "CF-Connecting-IP": "all" }) }, env, MCP_TOTAL, "mcp-total");
async function runUrlAudit(request, env, ctx, path, cfg) {
  const body = await request.json().catch(() => null);
  const raw = String(body?.url || "");
  if (!raw || raw.length > 2048) return [400, { error: "Provide a valid URL (maximum 2,048 characters)." }];
  const safe = isSafePublicTarget(raw);
  if (safe.error) return [400, { error: safe.error }];
  const pasted = body?.html !== undefined;
  if (pasted) {
    if (!cfg.paste) return [400, { error: cfg.name + " needs to read the live site, so pasted source cannot be used." }];
    if (typeof body.html !== "string" || body.html.length < 200 || !/<(?:html|head|body|title|main|div)\b/i.test(body.html)) return [400, { error: "That does not look like a page's source. Open the page, choose View source, then copy everything." }];
    if (body.html.length > 2000000) return [400, { error: "That page source is too long (2 million characters at most)." }];
    if (/awsWafCookieDomainList|AwsWafIntegration|cdn-cgi\/challenge-platform\/h\/|<title>Just a moment/i.test(body.html) && body.html.length < 60000) return [400, { error: "That is the source of the \"prove you are human\" page. Pass that check in your browser first, then copy the source of the real page." }];
  }
  // A pasted page is one person's copy, so it is never cached for others or saved to the address's history.
  const cache = !pasted && typeof caches !== "undefined" && caches.default ? caches.default : null;
  const cacheKey = new Request("https://cache.citewize.internal" + path + "?url=" + encodeURIComponent(safe.url.href) + "&k=" + (cfg.key ? cfg.key(body) : ""));
  if (cache) {
    const hit = await cache.match(cacheKey).catch(() => null);
    if (hit) return [200, { ...(await hit.json()), cached: true }];
  }
  if (!await allowAuditRequest(request, env, cfg.limit, cfg.bucket)) return [429, { error: cfg.name + " limit reached: " + cfg.limit + " new checks per hour. Checks of the same URL within 15 minutes do not count." }];
  if (cfg.allow && !await cfg.allow()) return [429, { error: "Citewize is very busy with agent requests. Try again within the hour." }];
  const result = await cfg.run(safe.url.href, body);
  if (result.error) return [400, { error: result.error, ...(result.blocked ? { blocked: result.blocked } : {}) }];
  if (pasted) result.pasted = true;
  result.history_saved = pasted ? false : await saveHistory(env, cfg.history, result);
  if (cache) {
    const put = cache.put(cacheKey, new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + CACHE_SECONDS } })).catch(() => {});
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(put); else await put;
  }
  return [200, result];
}

async function historyRows(env, table, url) {
  if (!env.DB || typeof env.DB.prepare !== "function") return { history_available: false, history: [] };
  try {
    await ensureKitSchema(env.DB);
    const cols = table === "agent_audit_history" ? "id,url,score,grade,audited_at" : "id,url,score,audited_at";
    const rows = await env.DB.prepare("SELECT " + cols + " FROM " + table + " WHERE url=? ORDER BY audited_at DESC LIMIT 20").bind(url || "").all();
    return { history_available: true, history: rows.results || [] };
  } catch { return { history_available: false, history: [] }; }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const url = new URL(request.url);
    const allowed = allowedOrigins(env);
    const reply = (data, status = 200) => json(data, status, origin, env);
    if (request.method === "OPTIONS") {
      if (!allowed.has(origin)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: cors(origin, env) });
    }
    // Extension routes: a private worker bound as env.EXT, reached only under the secret path prefix env.EXT_PREFIX.
    // Without the binding and the prefix this does nothing.
    if (env.EXT && env.EXT_PREFIX && (url.pathname === "/" + env.EXT_PREFIX || url.pathname.startsWith("/" + env.EXT_PREFIX + "/"))) return env.EXT.fetch(request);
    if (!allowed.has(origin) && origin !== "") return reply({ error: "Origin not allowed." }, 403);
    try {
      if (request.method === "GET" && url.pathname === "/api/health") {
        return reply({ ok: true, service: "citewize-api", database: env.DB && typeof env.DB.prepare === "function" ? "connected" : "not configured" });
      }
      if (url.pathname === "/mcp") return await handleMcp(request, {
        headers: cors(origin, env),
        guide: globalThis.CW.guide,
        runCheck: async (route, body) => {
          const denied = await planGate(request, env, FEATURE_OF_ROUTE[route]);
          if (denied) return [denied.status, { error: denied.error + " Use it on seo.falsewinger.com." }];
          const cfg = URL_AUDITS[route];
          return runUrlAudit({ headers: request.headers, json: async () => body }, env, ctx, route, { ...cfg, limit: MCP_LIMIT, bucket: "mcp-" + cfg.bucket, allow: () => mcpAllowance(env) });
        },
        runDraft: async input => {
          if (input.content.length < 80) return [400, { error: "Provide at least 80 characters of article text." }];
          if (!await allowAuditRequest(request, env, MCP_LIMIT, "mcp-draft")) return [429, { error: "Draft check limit reached. Try again in an hour." }];
          return [200, auditPrepublishDraft(input)];
        }
      });
      if (request.method === "GET" && url.pathname === "/api/plan") {
        const db = env.DB && typeof env.DB.prepare === "function" ? env.DB : null;
        let user = null;
        if (db) { await ensureWorkspaceSchema(db); user = await currentUser(request, db); }
        return reply({ premium_gating: premiumSwitchOn(env), features: FEATURE_TIERS, plan: user ? effectivePlan(user) : null });
      }
      if (request.method === "POST" && URL_AUDITS[url.pathname]) {
        const denied = await planGate(request, env, FEATURE_OF_ROUTE[url.pathname]);
        if (denied) return reply({ error: denied.error, upgrade: denied.upgrade }, denied.status);
        const [status, data] = await runUrlAudit(request, env, ctx, url.pathname, URL_AUDITS[url.pathname]);
        return reply(data, status);
      }
      if (request.method === "GET" && url.pathname === "/api/ai-audit/history") return reply(await historyRows(env, "ai_audit_history", url.searchParams.get("url")));
      if (request.method === "GET" && url.pathname === "/api/agent-audit/history") return reply(await historyRows(env, "agent_audit_history", url.searchParams.get("url")));
      if (request.method === "POST" && url.pathname === "/api/ai-audit/prepublish") {
        const body = await request.json().catch(() => null);
        if (!body || !String(body.title || "").trim() || String(body.content || "").trim().length < 80) return reply({ error: "Enter a headline and at least 80 characters of article copy." }, 400);
        if (!await allowAuditRequest(request, env, 20, "prepublish")) return reply({ error: "Draft check limit reached: 20 checks per hour." }, 429);
        return reply(auditPrepublishDraft(body));
      }
      if (request.method === "POST" && url.pathname === "/api/seo/public-resource") {
        const body = await request.json().catch(() => null), raw = String(body?.url || "");
        if (!raw || raw.length > 2048) return reply({ error: "Provide a valid public URL." }, 400);
        const safe = isSafePublicTarget(raw); if (safe.error) return reply({ error: safe.error }, 400);
        if (!await allowAuditRequest(request, env, 20, "seo-resource")) return reply({ error: "Page tools limit reached: 20 fetches per hour." }, 429);
        let response, final;
        try { ({ response, url: final } = await loadPage(safe.url, { "User-Agent": "Citewize-Audit/1.0", "Accept": "text/plain,text/markdown,application/json,application/xml,text/html;q=0.8,*/*;q=0.2" }, 8000)); }
        catch (error) { return reply({ error: error.message || "The page could not be fetched." }, 502); }
        const type = response.headers.get("content-type") || "";
        if (!/^(text\/|application\/(json|xml|xhtml\+xml))/.test(type)) return reply({ error: "Unsupported resource content type." }, 415);
        return reply({ url: final.href, status: response.status, content_type: type, body: await readResponseText(response, 250000) });
      }
      const workspace = await handleWorkspace(request, env, url, {
        reply,
        auditPage: target => URL_AUDITS["/api/seo/url-audit"].run(target),
        safeTarget: isSafePublicTarget,
        allow: (bucket, limit) => allowAuditRequest(request, env, limit, bucket)
      });
      if (workspace) return workspace;
      return reply({ error: "Not found." }, 404);
    } catch (error) {
      return reply({ error: error.message || "Request failed." }, 500);
    }
  },
  // Cron trigger (see wrangler.toml): re-checks the watched sites that were checked longest ago.
  scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduledChecks(env, target => URL_AUDITS["/api/seo/url-audit"].run(target)));
  }
};

export { auditAgentReadiness, agentGrade, isSafePublicTarget, robotsDecision, parseRobots, auditPrepublishDraft, auditSeoPublicUrl, auditSiteUrl, fetchFollow,auditWholeSite,auditSiteTools };

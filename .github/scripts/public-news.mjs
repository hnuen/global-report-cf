// Each RSS item must link back to its publisher. Keep headlines and links only.
export const feeds = [
  ["BBC News","bbc.co.uk","https://feeds.bbci.co.uk/news/world/rss.xml"],
  ["BBC News","bbc.co.uk","https://feeds.bbci.co.uk/news/business/rss.xml","economics"],
  ["Al Jazeera","aljazeera.com","https://www.aljazeera.com/xml/rss/all.xml"],
  ["DW","dw.com","https://rss.dw.com/rdf/rss-en-world"],
  ["NPR","npr.org","https://feeds.npr.org/1004/rss.xml"],
  ["CNBC","cnbc.com","https://www.cnbc.com/id/100727362/device/rss/rss.html","economics"],
  ["The Guardian","theguardian.com","https://www.theguardian.com/world/rss"],
  ["The New York Times","nytimes.com","https://rss.nytimes.com/services/xml/rss/nyt/World.xml"],
];
const outlets = {
  "france24.com":"France 24","wsj.com":"The Wall Street Journal","rferl.org":"RFE/RL",
  "reuters.com":"Reuters","apnews.com":"AP","afp.com":"AFP","bloomberg.com":"Bloomberg",
  "ft.com":"Financial Times","cnn.com":"CNN","politico.eu":"Politico Europe",
  "euronews.com":"Euronews","scmp.com":"South China Morning Post","nikkei.com":"Nikkei Asia",
  "channelnewsasia.com":"CNA","thehindu.com":"The Hindu","japantimes.co.jp":"Japan Times",
  "kyivindependent.com":"Kyiv Independent","themoscowtimes.com":"Moscow Times",
  "arabnews.com":"Arab News","thenationalnews.com":"The National","timesofisrael.com":"Times of Israel",
  "occrp.org":"OCCRP","icij.org":"ICIJ","complianceweek.com":"Compliance Week",
  "lloydslist.com":"Lloyd’s List","tradewindsnews.com":"TradeWinds","spglobal.com":"S&P Global",
  "maritime-executive.com":"Maritime Executive","law360.com":"Law360",
};
const matches = (host, domain) => host === domain || host.endsWith("." + domain);
function clean(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1").replace(/<[^>]*>/g,"")
    .replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&apos;|&#39;/g,"'")
    .replace(/&#(x[\da-f]+|\d+);/gi,(_,n) => {
      const code = Number(n.replace(/^x/i,"0x"));
      return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    }).replace(/\s+/g," ").trim();
}
function parse(xml) {
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([,block])=>{
    const tag = name => clean(block.match(new RegExp("<"+name+"\\b[^>]*>([\\s\\S]*?)</"+name+">","i"))?.[1] || "");
    return {title:tag("title"), url:tag("link"), publishedAt:tag("pubDate") || tag("dc:date")};
  });
}
function sectionFor(title, fallback) {
  if (/\b(export controls?|entity list|export restrictions?)\b/i.test(title)) return "bis";
  if (/\b(sanctions?|ofac|asset freeze|embargo|blacklists?|money laundering)\b/i.test(title)) return "sanctions";
  if (/\b(tariffs?|inflation|economy|oil prices?|markets?|interest rates?|trade deal|central bank)\b/i.test(title)) return "economics";
  return fallback || "regions";
}
export async function collectPublicNews({previous={},fetchImpl=fetch,now=new Date(),apiKey=process.env.NEWS_API_KEY}={}) {
  const sources = [...feeds];
  if (apiKey) {
    const params = new URLSearchParams({q:'sanctions OR "export controls" OR tariffs OR "money laundering"',domains:Object.keys(outlets).join(","),language:"en",sortBy:"publishedAt",pageSize:"100"});
    sources.push(["NewsAPI","", "https://newsapi.org/v2/everything?"+params]);
  }
  const health = {};
  const batches = await Promise.all(sources.map(async ([name,domain,url,section])=>{
    const feedId = domain ? url : name;
    const checkedAt = now.toISOString();
    const state = health[feedId] = {name,checkedAt,lastSuccessAt:previous.health?.[feedId]?.lastSuccessAt ?? null,parsed:0,accepted:0};
    try {
      const res = await fetchImpl(url,{signal:AbortSignal.timeout(10000),...(!domain && {headers:{"X-Api-Key":apiKey},redirect:"error"})});
      state.httpStatus = res.status;
      if (!res.ok) throw Error("http");
      const rows = domain ? parse(await res.text()) : (await res.json()).articles;
      state.parsed = rows.length;
      if (!rows.length && domain) throw Error("empty");
      const accepted = [];
      for (const row of rows) {
        let link;
        try { link = new URL(row.url); } catch { continue; }
        const host = link.hostname;
        const source = domain ? (matches(host,domain) || (domain==="bbc.co.uk" && matches(host,"bbc.com")) ? name : null)
          : outlets[Object.keys(outlets).find(d=>matches(host,d))];
        const title = clean(row.title || "");
        const time = Date.parse(row.publishedAt);
        if (!source || link.protocol!=="https:" || link.username || link.password || link.pathname==="/" || link.href.length>1900 ||
            title.length<12 || title.length>240 || /[\uFFFD\u0000-\u001f]/.test(title) ||
            !time || time>+now || +now-time>7*86400000) continue;
        link.hash="";
        const publishedAt = new Date(time).toISOString();
        accepted.push({feedId,source,title,url:link.href,publishedAt,date:new Date(time).toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric",timeZone:"America/New_York"}),section:sectionFor(title,section),discoveryOnly:!domain});
      }
      accepted.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
      if (!accepted.length && rows.length) throw Error("no eligible items");
      Object.assign(state,{status:"ok",lastSuccessAt:checkedAt,accepted:accepted.length,newestPublishedAt:accepted[0]?.publishedAt ?? null});
      return accepted.slice(0,domain?16:35);
    } catch (error) {
      const retained = (previous.items || []).filter(a=>a.feedId===feedId && +now-Date.parse(a.publishedAt)<=7*86400000);
      state.status = ["http","empty","no eligible items"].includes(error.message) ? error.message : "fetch or parse failed";
      state.retained = retained.length;
      return retained;
    }
  }));
  const items = [...new Map(batches.flat().reverse().map(i=>[i.url,i])).values()].sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
  return {items,health};
}

// Give each publisher a place before filling additional slots with the newest stories.
export function publicArticles(items) {
  const seen = new Map();
  const ordered = items.map(item=>{
    const key = item.section + ":" + item.source;
    const count = seen.get(key) || 0;
    seen.set(key,count+1);
    return {item,count};
  }).sort((a,b)=>a.item.publishedAt.slice(0,10) === b.item.publishedAt.slice(0,10)
    ? a.count-b.count : b.item.publishedAt.localeCompare(a.item.publishedAt));
  const counts = {};
  return ordered.flatMap(({item})=>{
    const n = counts[item.section] = (counts[item.section] || 0)+1;
    if (n > (item.section==="regions" ? 20 : 12)) return [];
    return [{section:item.section,category:"News",region:"International",impact:"medium",headline:item.title,
      source:item.source,sourceUrl:item.url,date:item.date,publishedAt:item.publishedAt,body:[item.title],
      discoveryMethod:item.discoveryOnly?"aggregator":"direct",aiGenerated:false}];
  });
}

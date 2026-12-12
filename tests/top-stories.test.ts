import test from "node:test";
import assert from "node:assert/strict";
import {selectTopStories} from "../src/lib/top-stories.ts";
import {collectPublicNews, publicArticles, feeds} from "../.github/scripts/public-news.mjs";
import {normalizeBriefingPayload} from "../.github/scripts/normalize-briefing.mjs";
import {validateBriefingPayload} from "../src/lib/request-validation.ts";
import type {Article} from "../src/lib/types.ts";

const now = Date.parse("2026-12-12T17:00:00Z");
const story = (id:number, host="bbc.co.uk", hours=1):Article => ({
  id,section:"regions",category:"News",region:"International",impact:"medium",
  headline:"Government announces major budget change "+id,body:[],source:host,
  sourceUrl:"https://"+host+"/news/"+id,date:new Date(now-hours*3600000).toISOString()
});

test("All excludes expired, future, AI and invalid articles and balances recent publishers",()=>{
  const list = Array.from({length:20},(_,i)=>story(i));
  for(let i=0;i<9;i++) list.push(story(20+i,"publisher"+i+".com",5));
  list.push(story(40,"old.com",73),story(41,"future.com",-2),{...story(42),date:"unknown"},{...story(43),aiGenerated:true});
  const top = selectTopStories(list,now);
  assert.equal(top.length,12);
  assert.equal(top.filter(a=>a.source==="bbc.co.uk").length,3);
  assert.ok(top.every(a=>a.id<40));
  assert.equal(selectTopStories(list,now+80*3600000).length,0);
});
test("coverage of one event has one lead with distinct publisher links",()=>{
  const a=story(1), b={...story(2,"apnews.com"),headline:a.headline};
  const top=selectTopStories([a,b,{...a,sourceUrl:a.sourceUrl+"?utm_medium=rss"}],now);
  assert.equal(top.length,1);
  assert.equal(top[0].relatedSources[0].source,"apnews.com");
});
test("a failed feed retains its last good row and the save schema keeps precise time and attribution",async()=>{
  const xml='<rss><item><title>Global trade deal signed today</title><link>https://www.bbc.co.uk/news/articles/12345</link><pubDate>Sat, 12 Dec 2026 15:00:00 GMT</pubDate></item></rss>';
  const options={apiKey:"",now:new Date(now)};
  const previous=await collectPublicNews({...options,fetchImpl:async()=>new Response(xml)});
  const result=await collectPublicNews({...options,previous,fetchImpl:async()=>new Response("",{status:403})});
  assert.equal(result.health[feeds[0][2]].httpStatus,403);
  const articles=publicArticles(result.items);
  const {payload}=normalizeBriefingPayload({articles});
  assert.equal(validateBriefingPayload(payload)?.articles[0].publishedAt,"2026-12-12T15:00:00.000Z");
  assert.equal(articles[0].source,"BBC News");
});

const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {parseFeed}=require('../src/lib/news/feeds/parser.cjs');
const {normalize,deduplicate}=require('../src/lib/news/feeds/normalizer.cjs');
const {collect,publishResult}=require('../src/lib/news/feeds/pipeline.cjs');
const {chooseSnapshot}=require('../src/lib/news/snapshot.cjs');
const sources=require('../src/data/feed-sources.json');const manifest=require('./fixtures/feeds/manifest.json');const local=require('../src/data/news.local.json');
const fixture=s=>fs.readFileSync(path.join(__dirname,'fixtures/feeds',manifest[s.id]),'utf8');
test('RSS, Atom, RDF namespaces, CDATA, XHTML and alternate links parse',()=>{
 for(const source of sources.filter(s=>manifest[s.id])){
  const parsed=parseFeed(fixture(source),source.url);assert.equal(parsed.errors.length,0);assert.ok(parsed.records.length);
  assert.ok(parsed.records.every(r=>r.title&&r.sourceUrl&&r.publishedAt));
 }
 const hf=sources.find(s=>s.id==='huggingface'),rows=parseFeed(fixture(hf),hf.url).records;
 assert.equal(rows[1].sourceUrl,'https://huggingface.co/__fixture__/multimodal');assert.ok(!rows[1].content.includes('<p>'));
 const ar=sources.find(s=>s.id==='arxiv-ai');assert.ok(!parseFeed(fixture(ar),ar.url).records[0].content.includes('unsafe()'));
});
test('malformed XML, DTDs, missing original dates and invalid namespaces fail safely',()=>{
 assert.throws(()=>parseFeed('<rss><item></rss>','https://openai.com'));
 assert.throws(()=>parseFeed('<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss/>','https://openai.com'));
 assert.throws(()=>parseFeed('<html><body>403</body></html>','https://openai.com'));
 const parsed=parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Test</title><link href="https://openai.com/test"/><updated>2026-10-02T00:00:00Z</updated></entry></feed>','https://openai.com');
 assert.equal(parsed.records.length,0);assert.equal(parsed.errors.length,1);
});
test('normalization keeps original URL, date instant and source; classifies GPU, robots, agents and crypto',()=>{
 const source=sources.find(s=>s.id==='openai');
 const raw={title:'Introducing agent tool calling',sourceUrl:'https://openai.com/test?utm_source=feed',publishedAt:'Fri, 02 Oct 2026 08:00:00 GMT',content:'Test'};
 const item=normalize(raw,source);assert.equal(item.category,'agents');assert.equal(item.sourceUrl,raw.sourceUrl);assert.equal(item.publishedAt,'2026-10-02T08:00:00.000Z');assert.equal(item.source,'OpenAI');
 for(const [title,category] of [['GPU chip release','chips'],['Humanoid robotics research','robotics'],['USDC stablecoin settlement','crypto']])assert.equal(normalize({...raw,title},source).category,category);
 assert.throws(()=>normalize({...raw,sourceUrl:'https://openai.com.evil.test/post'},source));
 assert.throws(()=>normalize({...raw,publishedAt:'invalid'},source));
});
test('dedup removes tracking duplicates and exact headline same-day syndication',()=>{
 const source=sources.find(s=>s.id==='openai');const raw={title:'A long identical official announcement headline',sourceUrl:'https://openai.com/post',publishedAt:'2026-10-02T08:00:00Z',content:'Test'};
 const a=normalize(raw,source),b=normalize({...raw,sourceUrl:raw.sourceUrl+'?utm_source=test#anchor'},source),c=normalize({...raw,sourceUrl:'https://openai.com/syndicated'},source);
 assert.equal(deduplicate([a,b,c]).length,1);assert.equal(a.id,b.id);assert.equal(a.sourceUrl,raw.sourceUrl);
});
test('saved synthetic feeds run end to end: 10 raw, 8 unique across five categories',async()=>{
 const result=await collect(sources.filter(s=>manifest[s.id]),async s=>fixture(s),{isDemo:true,asOf:'2026-10-03T12:00:00Z'});
 assert.equal(result.report.rawCount,10);assert.equal(result.batch.items.length,8);assert.equal(result.report.duplicatesRemoved,2);
 assert.deepEqual(result.report.categories,{ai:3,agents:1,chips:1,robotics:1,crypto:2});
 assert.equal(result.rawRecords[0].publishedAt,'Fri, 02 Oct 2026 08:00:00 GMT');
 assert.throws(()=>publishResult(result,path.join(os.tmpdir(),'must-not-write-fixture.json')));
});
test('one feed failure and one invalid entry do not abort successful sources',async()=>{
 const result=await collect(sources.filter(s=>['openai','nvidia'].includes(s.id)),async s=>{
  if(s.id==='nvidia')throw new Error('timeout');
  return fixture(s).replace('</channel>','<item><title>Broken</title></item></channel>');
 },{asOf:'2026-10-03T12:00:00Z'});
 assert.equal(result.batch.items.length,2);assert.equal(result.report.sources[1].status,'failed');assert.equal(result.report.sources[0].errors.length,1);
});
test('all-feed failure preserves prior snapshot; snapshot policy handles malformed, empty and demo data',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frontier-feeds-'));const file=path.join(dir,'generated.json');
 try{
  const good={...local,isDemo:false};fs.writeFileSync(file,JSON.stringify(good));const before=fs.readFileSync(file,'utf8');
  const failed=await collect(sources.filter(s=>s.enabled),async()=>{throw new Error('network blocked');});
  assert.equal(publishResult(failed,file).written,false);assert.equal(fs.readFileSync(file,'utf8'),before);
  assert.equal(chooseSnapshot(good,local).mode,'generated');
  for(const bad of [undefined,'malformed',{...good,items:[]},{...good,isDemo:true},{...good,items:[{...good.items[0],importance:999}]}])assert.equal(chooseSnapshot(bad,local).mode,'local-fallback');
  const result=await collect(sources.filter(s=>s.id==='openai'),async s=>fixture(s),{asOf:'2026-10-03T12:00:00Z'});
  assert.equal(publishResult(result,file).written,true);assert.equal(JSON.parse(fs.readFileSync(file)).items.length,2);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('source tiers preserve independent publishers and reserved adapters never silently fetch paid or unregistered content',async()=>{
 const {registry,metadataFor,createSourceAdapter}=require('../src/lib/news/sources.cjs');
 assert.equal(metadataFor({source:'The Verge',sourceUrl:'https://www.theverge.com/test'}).type,'news');assert.equal(metadataFor({source:'WIRED',sourceUrl:'https://www.wired.com/test'}).publisher,metadataFor({source:'Ars Technica',sourceUrl:'https://arstechnica.com/test'}).publisher);
 for(const id of ['reuters','financial-times','bloomberg','wsj','nyt']){const adapter=createSourceAdapter(id);assert.equal((await adapter.load()).status,'requires-lawful-agent-review');assert.equal((await adapter.enrich({url:'https://example.org'})).status,'not-configured');}
 const adapter=createSourceAdapter('reuters',{agentEnricher:async request=>request.policy});assert.equal((await adapter.enrich({url:'https://www.reuters.com/technology/real'})).bypassPaywalls,false);await assert.rejects(()=>adapter.enrich({url:'https://mirror.invalid/test'}),/Outside registered/);
 assert.ok(registry.some(s=>s.type==='research'));assert.deepEqual(metadataFor({source:'unknown',sourceUrl:'invalid'}),{adapterId:undefined,type:'official',publisher:'unknown'});
});

const {retainSources}=require('../src/lib/news/feeds/retention.cjs');
const {recover}=require('../scripts/restore-news-snapshot.cjs');
const {refreshStatus}=require('../src/lib/news/refresh-status.cjs');
const pair=sources.filter(s=>['openai','nvidia'].includes(s.id));
const asOf='2026-10-04T12:00:00Z';
test('one failed feed, one fresh feed: older source retained and mixed snapshot not success',async()=>{
 const old=(await collect(pair,async s=>fixture(s),{asOf:'2026-10-03T12:00:00Z'})).batch;
 const next=await collect(pair,async s=>{if(s.id==='nvidia')throw new Error('timeout');return fixture(s);},{asOf});
 const merged=retainSources(next,old,pair);
 const n=merged.batch.sourceHealth.find(h=>h.id==='nvidia');
 assert.equal(n.status,'failed');assert.equal(n.retainedCount,old.items.filter(i=>i.source==='NVIDIA').length);
 assert.equal(n.lastValidFetchAt,old.asOf);assert.equal(merged.report.sourceDegraded,true);
 assert.deepEqual(merged.batch.items.filter(i=>i.source==='NVIDIA').map(i=>i.id).sort(),old.items.filter(i=>i.source==='NVIDIA').map(i=>i.id).sort());
 assert.equal(refreshStatus({mode:'generated',batch:merged.batch},{...merged.report,publication:{written:true}}).lastRefreshStatus,'partial-using-last-good');
});
test('valid empty source, malformed entries and unexpectedly short feed preserve prior records',async()=>{
 const old=(await collect(pair,async s=>fixture(s),{asOf:'2026-10-03T12:00:00Z'})).batch;
 const next=await collect(pair,async s=>s.id==='nvidia'?'<rss><channel></channel></rss>':fixture(s).replace('</channel>','<item><title>Broken</title></item></channel>'),{asOf});
 const merged=retainSources(next,old,pair);
 assert.equal(merged.batch.sourceHealth.find(h=>h.id==='nvidia').status,'empty');
 assert.equal(merged.batch.sourceHealth.find(h=>h.id==='openai').status,'partial');
 assert.deepEqual(merged.batch.items.map(i=>i.id).sort(),old.items.map(i=>i.id).sort());
});
test('bounded rolling window prefers new representation and does not erase old records on a tiny valid feed',()=>{
 const source=pair[0];
 const make=(n,title='Event '+n)=>normalize({title,sourceUrl:'https://openai.com/event/'+n,publishedAt:new Date(Date.UTC(2026,8,1)+n*3600000).toISOString(),content:'Example'},source,{asOf});
 const old={schemaVersion:1,asOf:'2026-10-03T12:00:00Z',timeZone:'UTC',isDemo:false,items:Array.from({length:100},(_,i)=>make(i))};
 const fresh={...old,asOf,items:[make(100),make(99,'Corrected event 99')]};
 const result=retainSources({batch:fresh,report:{sources:[{id:source.id,status:'fetched',normalizedCount:2,errors:[]}]}},old,[source]);
 assert.equal(result.batch.items.length,100);assert.equal(result.batch.items.find(i=>i.id===make(99).id).title,'Corrected event 99');
 assert.ok(!result.batch.items.some(i=>i.id===make(0).id));assert.ok(result.batch.items.some(i=>i.id===make(1).id));
 assert.equal(result.report.retainedCount,98);
});
test('all feeds fail: retained in report, generated bytes remain exactly unchanged',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frontier-last-good-'));const file=path.join(dir,'news.json');
 try{
  const old=(await collect(pair,async s=>fixture(s),{asOf:'2026-10-03T12:00:00Z'})).batch;
  fs.writeFileSync(file,JSON.stringify(old));const before=fs.readFileSync(file,'utf8');
  const failed=await collect(pair,async()=>{throw new Error('network unavailable');},{asOf});
  const result=retainSources(failed,old,pair);
  assert.equal(result.report.freshArticleCount,0);assert.equal(result.batch.items.length,old.items.length);
  const publication=publishResult(result,file);assert.equal(publication.written,false);assert.equal(fs.readFileSync(file,'utf8'),before);
  const status=refreshStatus({mode:'generated',batch:old},{...result.report,publication});
  assert.equal(status.lastUpdated,old.asOf);assert.equal(status.lastRefreshStatus,'failed-using-last-good');
  assert.equal(chooseSnapshot(old,local,status).batch.sourceHealth[0].status,'failed');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('offline history recovery keeps current timestamp, provenance and latest representations',async()=>{
 const old=(await collect(pair,async s=>fixture(s),{asOf:'2026-10-03T12:00:00Z'})).batch;
 const current=(await collect([pair[0]],async s=>fixture(s),{asOf})).batch;
 const result=recover(current,[old],pair);
 assert.equal(result.batch.asOf,current.asOf);assert.equal(result.report.recoveredCount,old.items.length-current.items.length);
 const h=result.batch.sourceHealth.find(x=>x.id==='nvidia');assert.equal(h.status,'recovered');assert.equal(h.lastValidFetchAt,old.asOf);
 assert.throws(()=>recover(current,[{...old,isDemo:true}],pair));
 assert.throws(()=>recover(current,[{...old,asOf:'2027-01-01T00:00:00Z'}],pair));
});
test('actual refresh entrypoint keeps failing sources through partial and total outage without network',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'frontier-entry-retention-'));
 try{
  for(const folder of ['src','scripts','tests/fixtures'])fs.cpSync(path.join(__dirname,'..',folder),path.join(root,folder),{recursive:true});
  fs.writeFileSync(path.join(root,'src/data/feed-sources.json'),JSON.stringify(pair));
  const old=(await collect(pair,async s=>fixture(s),{asOf:'2026-10-03T12:00:00Z'})).batch;
  const file=path.join(root,'src/data/news.generated.json'),statusPath=path.join(root,'src/data/news-status.json');
  fs.writeFileSync(file,JSON.stringify(old));fs.writeFileSync(statusPath,JSON.stringify({lastUpdated:old.asOf,lastAttempt:old.asOf,lastRefreshStatus:'success',activeSnapshot:'generated'}));
  const {main}=require(path.join(root,'scripts/refresh-news.cjs'));
  const result=await main({argv:['--live'],env:{AI_PROVIDER:'rules'},log:false,fetcher:async url=>{if(url===pair[1].url)throw new Error('timeout');return fixture(pair[0]);}});
  const status=JSON.parse(fs.readFileSync(statusPath)),parsed=JSON.parse(fs.readFileSync(file));assert.equal(result.publication.written,true);
  assert.equal(status.lastRefreshStatus,'partial-using-last-good');assert.equal(parsed.items.length,old.items.length);
  const before=fs.readFileSync(file,'utf8');
  const failed=await main({argv:['--live'],env:{AI_PROVIDER:'rules'},log:false,fetcher:async()=>{throw new Error('network unavailable');}});
  assert.equal(failed.publication.written,false);assert.equal(fs.readFileSync(file,'utf8'),before);
  assert.equal(JSON.parse(fs.readFileSync(statusPath)).lastRefreshStatus,'failed-using-last-good');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

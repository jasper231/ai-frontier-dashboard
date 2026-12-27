// Keep a bounded window per enabled source instead of treating a missing
// response as deletion. Previous records are already published real records.
const {validateBatch}=require('../core.cjs');
const {deduplicate}=require('./normalizer.cjs');
const {associate}=require('../quality/rules.cjs');
const WINDOW=100;
const latest=(a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt)||b.importance-a.importance||a.id.localeCompare(b.id);
function realBatch(batch){
 if(!batch)return null;
 validateBatch(batch);
 if(batch.isDemo||batch.items.some(i=>i.intelligence?.origin==='mock'))throw new Error('Previous snapshot must contain real records only');
 return batch;
}
function belongs(item,source){
 if(item.source!==source.name)return false;
 try{
  const u=new URL(item.sourceUrl);
  return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&source.hosts.some(h=>u.hostname===h||u.hostname.endsWith('.'+h))&&
   (!source.articlePathPrefix||(u.hostname==='github.com'?u.pathname.toLowerCase().startsWith(source.articlePathPrefix.toLowerCase()):u.pathname.startsWith(source.articlePathPrefix)));
 }catch{return false;}
}
function validTime(value,limit){return typeof value==='string'&&Number.isFinite(Date.parse(value))&&Date.parse(value)<=Date.parse(limit)?value:null;}
// Preserve fresh records by source/ID, then retain prior records until the
// newest bounded source window is full. A source with no valid records keeps
// the entire previous window. No automatic disappearance is inferred from
// a truncated feed, parser errors, or filtered entries.
function retainSources(result,previous,sources,previousStatus={}){
 const fresh=realBatch(result.batch);if(!fresh)throw new Error('Missing fresh snapshot');
 const old=realBatch(previous),asOf=fresh.asOf,enabled=sources.filter(s=>s.enabled);
 const names=new Set();for(const s of enabled){if(names.has(s.name))throw new Error('Duplicate enabled source name');names.add(s.name);}
 const reports=new Map(result.report.sources.map(s=>[s.id,s]));
 const oldHealth=new Map((previousStatus.sourceHealth||old?.sourceHealth||[]).map(s=>[s.id,s]));
 const freshIds=new Set(fresh.items.map(i=>i.id)),merged=[],health=[];
 for(const s of enabled){
  const f=fresh.items.filter(i=>belongs(i,s)&&Date.parse(i.publishedAt)<=Date.parse(asOf));
  const prior=(old?.items||[]).filter(i=>belongs(i,s)&&Date.parse(i.publishedAt)<=Date.parse(asOf));
  const report=reports.get(s.id),previousTime=oldHealth.has(s.id)?validTime(oldHealth.get(s.id).lastValidFetchAt,asOf):((prior.length&&old)?validTime(old.asOf,asOf):null);
  const valid=report?.normalizedCount||0;
  const status=report?.status==='failed'?'failed':report?.status==='fetched'&&valid>0?
   ((report.errors||[]).some(e=>e.reason!=='Outside configured frontier topic scope')?'partial':'fresh'):
   report?.status==='recovered'?'recovered':report?.status==='observed'?'observed':'empty';
  let items;
  if(!f.length)items=[...prior].sort(latest);
  else{
   // Fresh representations take precedence for the same ID or canonical URL.
   // Select by time only after deduplication, so an old copy cannot displace it.
   items=deduplicate([...f,...prior]).sort(latest).slice(0,WINDOW);
  }
  merged.push(...items);
  health.push({id:s.id,name:s.name,status,validFetchedCount:valid,freshCount:f.length,retainedCount:0,publishedCount:0,
   lastValidFetchAt:(status==='fresh'||status==='partial')?asOf:previousTime});
 }
 // Prefer fresh copies for cross-source duplicates. Historical records keep
 // original source URLs, publication times, summaries and IDs.
 const items=associate(deduplicate(merged.sort((a,b)=>Number(freshIds.has(b.id))-Number(freshIds.has(a.id))||latest(a,b))).sort(latest));
 for(const h of health){
  const own=items.filter(i=>i.source===h.name);
  h.publishedCount=own.length;h.retainedCount=own.filter(i=>!freshIds.has(i.id)).length;
 }
 const degraded=health.some(h=>h.status!=='fresh');
 const batch=validateBatch({...fresh,items,sourceHealth:health});
 const categories=Object.fromEntries(['ai','agents','chips','robotics','crypto'].map(c=>[c,items.filter(i=>i.category===c).length]));
 return {...result,batch,report:{...result.report,sourceHealth:health,sourceDegraded:degraded,
  freshArticleCount:fresh.items.length,retainedCount:health.reduce((n,h)=>n+h.retainedCount,0),publishedCount:items.length,categories}};
}
module.exports={retainSources,WINDOW};

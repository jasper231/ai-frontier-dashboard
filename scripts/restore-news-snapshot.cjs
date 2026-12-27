// Offline recovery only. Current snapshot stays authoritative for shared IDs.
// Supply explicit verified historical generated snapshots, oldest first.
const fs=require('node:fs');
const {validateBatch}=require('../src/lib/news/core.cjs');
const {retainSources}=require('../src/lib/news/feeds/retention.cjs');
const {atomicWrite}=require('../src/lib/news/feeds/pipeline.cjs');
const sources=require('../src/data/feed-sources.json');
function recover(current,histories,config=sources){
 for(const batch of [current,...histories]){
  validateBatch(batch);
  if(batch.isDemo||batch.items.some(i=>i.intelligence?.origin==='mock'))throw new Error('Only real published snapshots may be restored');
  if(Date.parse(batch.asOf)>Date.parse(current.asOf))throw new Error('Historical snapshot is newer than current');
 }
 // Preserve latest observed representation for each historical record.
 const ordered=[...histories,current].sort((a,b)=>Date.parse(a.asOf)-Date.parse(b.asOf));
 const byId=new Map();const lastObserved=new Map();
 for(const batch of ordered){
  for(const item of batch.items){byId.set(item.id,item);const health=batch.sourceHealth?.find(h=>h.name===item.source);
    if(!health)lastObserved.set(item.source,batch.asOf);
    else if(health.lastValidFetchAt)lastObserved.set(item.source,health.lastValidFetchAt);}
 }
 const counts=(items,name)=>items.filter(i=>i.source===name).length;
 const known=ordered[0]?.asOf;
 const previous={...current,items:[...byId.values()]};
 const past={sourceHealth:config.filter(s=>s.enabled).map(s=>({id:s.id,lastValidFetchAt:lastObserved.get(s.name)||null}))};
 const result={batch:current,report:{sources:config.filter(s=>s.enabled).map(s=>({
  id:s.id,status:counts(previous.items,s.name)>counts(current.items,s.name)?'recovered':counts(current.items,s.name)?'observed':'empty',normalizedCount:0
 }))}};
 const restored=retainSources(result,previous,config,past);
 // No attempt is performed in recovery; keep original snapshot timestamp.
 return {batch:restored.batch,report:{...restored.report,mode:'offline-history-recovery',asOf:current.asOf,priorObservedSnapshotAt:known,recoveredCount:restored.batch.items.length-current.items.length}};
}
if(require.main===module){
 const [currentPath,statusPath,...historyPaths]=process.argv.slice(2);
 if(!currentPath||!statusPath||!historyPaths.length)throw new Error('Usage: node scripts/restore-news-snapshot.cjs CURRENT STATUS HISTORY [HISTORY...]');
 const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
 const current=read(currentPath),status=read(statusPath),result=recover(current,historyPaths.map(read));
 atomicWrite(currentPath,result.batch);
 atomicWrite(statusPath,{...status,lastUpdated:current.asOf,lastRefreshStatus:'partial-using-last-good',
  activeSnapshot:'generated',sourceHealth:result.batch.sourceHealth,historyRecovery:{restoredCount:result.report.recoveredCount,priorObservedSnapshotAt:result.report.priorObservedSnapshotAt,at:new Date().toISOString()}});
 console.log(JSON.stringify({previous:current.items.length,recovered:result.report.recoveredCount,total:result.batch.items.length,asOf:current.asOf,sourceHealth:result.batch.sourceHealth},null,2));
}
module.exports={recover};

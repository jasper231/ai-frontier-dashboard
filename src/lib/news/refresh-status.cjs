function refreshStatus(selection,report,previous={}){
 const written=report.publication.written;
 const generated=selection.mode==='generated';
 const degraded=report.sourceDegraded===true;
 const known=previous.sourceHealth||selection.batch?.sourceHealth;
 const sourceHealth=report.sourceHealth||((!written&&Array.isArray(known))?known.map(h=>{
  const attempt=report.sources?.find(s=>s.id===h.id);
  return {...h,status:attempt?.status==='failed'?'failed':attempt?.status==='disabled'?'disabled':'not-attempted',freshCount:0,validFetchedCount:0,retainedCount:h.publishedCount};
 }):known);
 const status={
  lastUpdated:generated?selection.batch.asOf:null,
  lastAttempt:report.asOf,
  lastRefreshStatus:written?(degraded?'partial-using-last-good':'success'):generated?'failed-using-last-good':'failed-using-local',
  activeSnapshot:selection.mode
 };
 if(sourceHealth)status.sourceHealth=sourceHealth;
 if(written&&!degraded)status.lastCompleteAt=selection.batch.asOf;
 else if(previous.lastCompleteAt)status.lastCompleteAt=previous.lastCompleteAt;
 return status;
}
module.exports={refreshStatus};

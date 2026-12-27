const {validateBatch}=require('./core.cjs');
function chooseSnapshot(generated,local,status){
 try{
  let batch=validateBatch(generated);if(batch.isDemo||!batch.items.length)throw new Error('No verified generated articles');
  // A global failed attempt does not rewrite the last-good data file. Carry
  // the current health receipt to the UI only if it belongs to that snapshot.
  if(status?.activeSnapshot==='generated'&&status.lastUpdated===batch.asOf&&Array.isArray(status.sourceHealth)){
   try{batch=validateBatch({...batch,sourceHealth:status.sourceHealth});}catch{/* keep validated snapshot metadata */}
  }
  return {batch,mode:'generated'};
 }catch(error){return {batch:validateBatch(local),mode:'local-fallback',reason:error.message};}
}
module.exports={chooseSnapshot};

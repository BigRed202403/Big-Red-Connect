// Private migration readiness predicate. Evidence must come from trusted
// operational controls, never request parameters or rider-provided headers.
// A configuration flag alone is not proof that previous Worker writes drained.
export function createLegacyProfileDrainCheck({readCutoverEvidence}={}){
 if(typeof readCutoverEvidence!=='function')throw Error('Cutover evidence unavailable');
 return async function legacyWritesFenced(){
  try{
   const e=await readCutoverEvidence();
   return e?.legacyIngressBlocked===true &&
    e?.directIngressBlocked===true &&
    e?.allLegacyWritersStopped===true &&
    e?.outstandingWritesDrained===true &&
    e?.sourceSnapshotVerified===true;
  }catch{return false}
 };
}

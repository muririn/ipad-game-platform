const repoId=1499292716;
const verifyWorkflowId=456588732;
const sha1=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v)&&!/^0{40}$/.test(v);
const sha256=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const hold=reason=>({state:'hold',reason});

const contextFields=['repositoryId','workflowId','revision','checkout','run','attempt','event','ref','private'];
const bindingFields=['repositoryId','workflowId','revision','run','attempt'];
const frontFields=['binding','buildProfile','revision','fileCount','manifestSha256','stagedBytesMatch'];
const lambdaFields=['binding','sourceShaFile','archiveEntryName','innerZipBytes','manifestZipBytes','innerZipSha256','manifestZipSha256'];
const matches=(part,context)=>exact(part,bindingFields)&&bindingFields.every(k=>part[k]===context[k]);

// Inputs are sanitized facts from a trusted build verifier. A match is not an
// assertion that GitHub stored either file, that the application was deployed,
// or that caller-supplied fields establish permission/provenance on their own.
export function makeSyntheticReleasePairReceipt(context,frontend,lambda){
 try {
  if(!exact(context,contextFields)||context.repositoryId!==repoId||context.workflowId!==verifyWorkflowId||
     context.event!=='push'||context.ref!=='refs/heads/main'||context.private!==true||
     !sha1(context.revision)||context.checkout!==context.revision||!positive(context.run)||!positive(context.attempt))
   return hold('main_verify_context_unverified');
  if(!exact(frontend,frontFields)||!matches(frontend.binding,context)||
     frontend.buildProfile!=='synthetic-fixture-v1'||frontend.revision!==context.revision||
     frontend.fileCount!==8||!sha256(frontend.manifestSha256)||frontend.stagedBytesMatch!==true)
   return hold('synthetic_frontend_unverified');
  if(!exact(lambda,lambdaFields)||!matches(lambda.binding,context)||
     lambda.sourceShaFile!==context.revision+'\n'||lambda.archiveEntryName!=='lambda.zip'||
     !positive(lambda.innerZipBytes)||lambda.innerZipBytes!==lambda.manifestZipBytes||
     !sha256(lambda.innerZipSha256)||lambda.innerZipSha256!==lambda.manifestZipSha256)
   return hold('lambda_content_unverified');
  const suffix=context.revision+'-'+context.attempt;
  return {
   state:'synthetic-content-bound',schema:'ipad-game.synthetic-release-pair.v1',
   repositoryId:repoId,workflowId:verifyWorkflowId,revision:context.revision,run:context.run,attempt:context.attempt,
   frontend:{logicalName:'ipad-pwa-synthetic-'+suffix,manifestSha256:frontend.manifestSha256,fileCount:8},
   lambda:{logicalName:'ipad-lambda-candidate-'+suffix,innerZipSha256:lambda.innerZipSha256,innerZipBytes:lambda.innerZipBytes},
   uploadAttested:false,deploymentAttested:false,
  };
 }catch{
  return hold('invalid_sanitized_input');
 }
}

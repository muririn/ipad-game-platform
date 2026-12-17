const runtime = 'ipad-game-platform-live-api';
const region = 'ap-northeast-1';
const allowed = new Set([
  'AWS::Cognito::UserPool','AWS::Cognito::UserPoolDomain','AWS::Cognito::UserPoolClient','AWS::Cognito::UserPoolResourceServer',
  'AWS::Lambda::Function','AWS::Lambda::Version','AWS::Lambda::Alias','AWS::IAM::Role','AWS::Logs::LogGroup',
]);
const deny = code => { throw new Error('HOLD: '+code); };

// Input must come from a trusted binder of fresh AWS readback and the reviewed change-set operation.
// NEVER infer ABSENT from an authorization error, timeout, or missing JSON.
export function checkUnreservedFirstCreate(template, evidence, expectedAccount) {
  if (!/^\d{12}$/.test(expectedAccount) || evidence?.account!==expectedAccount || evidence?.region!==region ||
      evidence?.stackRead!=='ValidationErrorStackDoesNotExist' ||
      evidence?.functionRead!=='ResourceNotFoundException' ||
      evidence?.changeSetType!=='CREATE' || evidence?.stackName!=='ipad-game-app-runtime') deny('CREATE_EVIDENCE');
  if (Object.hasOwn(template??{},'Transform')) deny('INGRESS_PRESENT');
  const resources=Object.values(template?.Resources ?? {});
  const functions=resources.filter(x=>x?.Type==='AWS::Lambda::Function');
  if (functions.length!==1 || functions[0].Properties?.FunctionName!==runtime ||
      Object.hasOwn(functions[0].Properties,'ReservedConcurrentExecutions')) deny('CAPACITY_OMISSION');
  if (resources.some(x=>!allowed.has(x?.Type) ||
      (x?.Type==='AWS::Lambda::Alias' && Object.hasOwn(x.Properties??{},'ProvisionedConcurrencyConfig')) ||
      (x?.Type==='AWS::Lambda::Version' && Object.hasOwn(x.Properties??{},'ProvisionedConcurrencyConfig')))) deny('INGRESS_PRESENT');
  return true;
}

// Defense-in-depth: attach to both future release role and any ingress CFN service role.
// Budget controller must be a different principal. General-purpose admin is not the release principal.
export const preserveBudgetStop = Object.freeze({
  Effect:'Deny',Action:['lambda:DeleteFunctionConcurrency','lambda:PutFunctionConcurrency'],Resource:'*',
});

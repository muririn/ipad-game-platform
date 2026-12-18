/** Shape inspection only for the offline review fixture, never AWS or apply evidence. */
const runtime = 'ipad-game-platform-live-api';
const resourceTypes = new Set([
  'AWS::Cognito::UserPool', 'AWS::Cognito::UserPoolDomain',
  'AWS::Cognito::UserPoolClient', 'AWS::Cognito::UserPoolResourceServer',
  'AWS::Lambda::Function', 'AWS::Lambda::Version', 'AWS::Lambda::Alias',
  'AWS::IAM::Role', 'AWS::Logs::LogGroup',
]);

export function inspectUnreservedFixture(template) {
  if (!template || typeof template !== 'object' || Array.isArray(template) ||
      Object.hasOwn(template, 'Transform') || !template.Resources ||
      typeof template.Resources !== 'object' || Array.isArray(template.Resources)) {
    return 'HOLD_TEMPLATE_SHAPE';
  }
  const resources = Object.values(template.Resources);
  if (resources.some((r) => !resourceTypes.has(r?.Type) ||
      Object.hasOwn(r?.Properties ?? {}, 'ProvisionedConcurrencyConfig'))) {
    return 'HOLD_ENTRYPOINT_OR_PROVISIONED_CAPACITY';
  }
  const functions = resources.filter((r) => r.Type === 'AWS::Lambda::Function');
  if (functions.length !== 1 || functions[0].Properties?.FunctionName !== runtime ||
      Object.hasOwn(functions[0].Properties ?? {}, 'ReservedConcurrentExecutions')) {
    return 'HOLD_EXPECTED_UNRESERVED_FIXTURE';
  }
  return 'FIXTURE_SHAPE_ONLY_NO_APPLY';
}

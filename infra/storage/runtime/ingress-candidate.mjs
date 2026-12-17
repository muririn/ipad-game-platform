import { BootstraplessSynthesizer, CfnOutput, Stack } from 'aws-cdk-lib';
import { bindFixedGameApi } from '../auth/gateway.mjs';
import { tagGameBilling } from '../budget-scope.mjs';

const region = 'ap-northeast-1';
const fixtureAccount = '111111111111';
const fields = ['account','clientId','handlerArn','mode','userPoolId'];

export function makeIngressCandidate(app, inputs) {
  if (typeof inputs !== 'object' || !inputs ||
      Object.keys(inputs).sort().join(',') !== fields.join(',')) {
    throw new Error('Exact pinned ingress inputs required');
  }
  const {account,clientId,handlerArn,mode,userPoolId} = inputs;
  const fixture = mode === 'SYNTH_ONLY';
  if (!(fixture || mode === 'PROTECTED_PLAN_ONLY') ||
      typeof account !== 'string' || !/^[0-9]{12}$/.test(account) || fixture !== (account === fixtureAccount)) {
    throw new Error('Explicit synthetic or separately protected account required');
  }
  const expectedAlias = 'arn:aws:lambda:' + region + ':' + account + ':function:ipad-game-platform-live-api:live';
  if (handlerArn !== expectedAlias) throw new Error('Exact qualified game alias required');
  if (typeof userPoolId !== 'string' || !/^ap-northeast-1_[0-9A-Za-z]+$/.test(userPoolId) ||
      typeof clientId !== 'string' || !/^[0-9A-Za-z]{16,128}$/.test(clientId) ||
      (!fixture && /fixture/i.test(userPoolId + clientId))) {
    throw new Error('Exact Tokyo Cognito identifiers required; live provenance is checked separately');
  }
  const stack = new Stack(app,'GameIngressCandidate',{
    env:{account,region},synthesizer:new BootstraplessSynthesizer(),
    ...(fixture ? {} : {stackName:'ipad-game-app-ingress'}),
    description:'Plan only: isolated gateway; no runtime concurrency mutation or deployment authorization',
  });
  tagGameBilling(stack);
  const {apiEndpoint} = bindFixedGameApi(stack,{
    handlerArn,clientId,issuer:'https://cognito-idp.' + region + '.amazonaws.com/' + userPoolId,
  });
  new CfnOutput(stack,'ApiOrigin',{value:apiEndpoint});
  return stack;
}

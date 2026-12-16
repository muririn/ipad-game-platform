import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

function template(name: string) {
  return JSON.parse(readFileSync(new URL('../infra/bootstrap/' + name, import.meta.url), 'utf8'));
}

describe('F07 AWS bootstrap draft', () => {
  const role = template('oidc-smoke-role.json').Resources;
  const props = role.GitHubOidcSmoke.Properties;
  const [trust] = props.AssumeRolePolicyDocument.Statement;
  const aud = 'token.actions.githubusercontent.com:aud';
  const sub = 'token.actions.githubusercontent.com:sub';
  const main = 'repo:muririn@51231871/ipad-game-platform@1499292716:ref:refs/heads/main';
  test('smoke has one role, no access policies, and exact federation conditions', () => {
    expect(Object.keys(role)).toEqual(['GitHubOidcSmoke']);
    expect(role.GitHubOidcSmoke.Type).toBe('AWS::IAM::Role');
    expect(Object.keys(props).sort()).toEqual(['AssumeRolePolicyDocument', 'MaxSessionDuration']);
    expect(props.MaxSessionDuration).toBe(3600);
    expect(props.AssumeRolePolicyDocument.Statement).toHaveLength(1);
    expect(trust).toEqual({
      Effect: 'Allow',
      Principal: { Federated: { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/token.actions.githubusercontent.com' } },
      Action: 'sts:AssumeRoleWithWebIdentity',
      Condition: { StringEquals: { [aud]: 'sts.amazonaws.com', [sub]: main } },
    });
  });
  test.each([
    ['sts.amazonaws.com', main, true],
    ['another-service', main, false],
    ['sts.amazonaws.com', main.replace('heads/main', 'heads/demo'), false],
    ['sts.amazonaws.com', main.replace('heads/main', 'tags/v1'), false],
    ['sts.amazonaws.com', main.replace('ref:refs/heads/main', 'pull_request'), false],
    ['sts.amazonaws.com', main.replace('ref:refs/heads/main', 'environment:production'), false],
    ['sts.amazonaws.com', main.replace('1499292716', '1'), false],
    ['sts.amazonaws.com', main.replace('muririn@51231871', 'fork@1'), false],
  ])('expected exact-match outcome %#', (audience, subject, expected) => {
    expect(audience === trust.Condition.StringEquals[aud] && subject === trust.Condition.StringEquals[sub]).toBe(expected);
  });
  test('optional provider is separate, exact, and grants no tenant permissions', () => {
    expect(template('oidc-provider-if-absent.json').Resources).toEqual({
      GitHubOidcProvider: {
        Type: 'AWS::IAM::OIDCProvider',
        Properties: { Url: 'https://token.actions.githubusercontent.com', ClientIdList: ['sts.amazonaws.com'] },
      },
    });
  });
});

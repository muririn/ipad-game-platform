# Game auth gateway candidate (#4 / #34)

This construct has been synthesized offline only. It is not a deployable runtime stack by itself.
Run `npm --prefix infra/storage test` on Node 24 after installing that workspace's dependencies. The construct uses the existing CDK lockfile.

## Wiring

In the Tokyo production stack, create `GameAuth` with a known canonical HTTPS
web origin and an unclaimed Cognito Hosted UI prefix. A CloudFront-assigned
domain must be known before synthesizing this candidate: pass its previously
created release URL or use a preassigned app origin. Avoid a same-stack cyclic
reference where a CloudFront distribution supplies the callback origin and
also depends on this API's domain.

1. Pass `auth.runtimeEnvironment` to #34's Lambda along with the separately
   configured table and secure server-only score key. Do not put the score key,
   deployment identities, emails, passcodes or tokens into this stack's output,
   repository or browser config. Use `server/runtime/entrypoint.handler` and
   bind the alias ARN with `auth.bindGameApi(gameAlias.functionArn)`. No direct
   Lambda Function URL, permissive invoke permissions, or additional API
   routes. The integration uses the same alias ARN in its target and policy.
2. Permit `/api/*` through CloudFront to the returned API domain over HTTPS.
   Preserve the Authorization header without forwarding the viewer Host header
   (for example, AWS's AllViewerExceptHostHeader origin request policy). Disable
   API caching and apply `Cache-Control: no-store` to gateway errors as well as
   Lambda responses. No global SPA fallback on gateway 403/404; route the exact
   `/auth/callback` path to the app shell without caching credentials or redirect
   queries. Keep logs/telemetry free of bearer headers and OAuth query strings.
3. Configure #37's OAuth frontend with the returned public issuer, client ID
   and auth origin, exact callback `/auth/callback` and logout `/`, and scopes
   `openid ipad-game-api/read ipad-game-api/write`. Use authorization code plus
   PKCE S256; the client config is code-only but does not itself enforce that
   clients send an S256 challenge for every request. Do not supply OAuth
   resource-indicator/audience binding on this app flow: the gateway audience
   is the client ID, matched to Cognito's access token `client_id` when `aud`
   is absent. #34 also checks `token_use=access`, issuer, client ID, scope and
   subject after native Gateway JWT authorization.
4. Invite only an explicitly authorized address with `AdminCreateUser` through
   a private admin path, using the email address as sign-in and
   `DesiredDeliveryMediums=[EMAIL]`; do not rely on the API's delivery default.
   No SMS role, phone attribute, public registration, Identity Pool or
   anonymous/guest account. User signup and recovery can be network-accessible
   Cognito endpoints; the invite policy, not obscurity, prevents arbitrary
   account creation. Check first-use temporary password change and
   email-verification status before relying on email-only recovery. Do not mark
   arbitrary email addresses as verified to bypass proof of control.
5. The AWS API endpoint is still reachable directly unless a future origin
   redesign provides a supported alternative. All five routes still require
   a signed scoped JWT, and no catch-all/OPTIONS route is created. Neither
   browser Origin checks nor the private bucket are authentication boundaries.
   Lambda IAM wildcard is confined to the dynamic identifier in the path shape;
   IAM cannot restrict it to one URI segment, so the five concrete Gateway
   routes and #34's strict path matching remain required. Ensure no other
   API, principals or workflow roles grant direct runtime invocation.

Player MFA is off in this candidate and is separate from AWS IAM MFA, which
must remain enabled. The Cognito Hosted UI uses classic branding/Lite, without
an SMS integration. The HTTP API's small throttle is a guardrail, not a
guarantee of a hard cost cap. Account policy, costs and release rollback
must be separately checked. The resource policy and stage rollout must be
previewed together with the existing production aliases and stack IDs.

## Acceptance still pending

- Private test-user invite, first sign-in, email verification, logout and
  password recovery under a real hosted origin. Verify no public sign-up and
  no history/cache restoration of a reusable authentication session.
- For every route: proper scoped access token succeeds, missing/ID/wrong
  scope/mismatched issuer/token expiry is rejected without invoking runtime.
  Cross-user save and finish protection: two authorized test users, distinct
  fixtures, no sensitive game data in logs or public Issues.
- Exact only routes, no Function URL and no accidental invoker roles against
  deployed resource policy, plus CloudFront no-store Authorization check and
  iPad Safari website-data clear then sign-in and restore.
- A rollback cannot revoke JWTs already accepted via offline signature
  verification. An already issued access JWT can remain usable until its
  short expiry; account-disable emergency response requires separately
  documented action if immediate invalidation is needed.

Relevant AWS references: [HTTP API JWT validation](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html),
[Lambda invocation policies](https://docs.aws.amazon.com/lambda/latest/dg/services-apigateway.html),
[Cognito account creation policy](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-admin-create-user-policy.html)
and [PKCE](https://docs.aws.amazon.com/cognito/latest/developerguide/using-pkce-in-authorization-code.html).

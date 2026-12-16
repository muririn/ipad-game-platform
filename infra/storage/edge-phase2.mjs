import {
  AllowedMethods, CachePolicy, Function as EdgeFunction, FunctionCode, FunctionEventType,
  FunctionRuntime, HeadersFrameOption, HeadersReferrerPolicy, OriginProtocolPolicy,
  OriginRequestPolicy, OriginSslPolicy, ResponseHeadersPolicy, ViewerProtocolPolicy,
} from 'aws-cdk-lib/aws-cloudfront';
import {HttpOrigin} from 'aws-cdk-lib/aws-cloudfront-origins';
import {Duration} from 'aws-cdk-lib';

const regionalApi = /^[a-z0-9]{10}\.execute-api\.ap-northeast-1\.amazonaws\.com$/u;
export function validatedGatewayHost(host) {
  // Explicit inputs only: do not accept URLs, tokens, aliases, stages, or any other region.
  if (typeof host !== 'string' || host.length !== '0000000000.execute-api.ap-northeast-1.amazonaws.com'.length ||
      !regionalApi.test(host)) throw new TypeError('Expected an exact Tokyo API Gateway hostname');
  return host;
}

export const callbackRequestCode = [
  'function handler(event) {',
  '  var r = event.request;',
  "  if (r.uri !== '/auth/callback' || (r.method !== 'GET' && r.method !== 'HEAD'))",
  "    return {statusCode:404, headers:{'cache-control':{value:'no-store'}}};",
  "  r.uri = '/index.html';",
  '  r.querystring = {};',
  '  r.cookies = {};',
  '  return r;',
  '}',
].join('\n');

export const apiRequestCode = [
  'function handler(event) {',
  '  var r = event.request;',
  "  if (r.method !== 'GET' && r.method !== 'PUT' && r.method !== 'POST')",
  "    return {statusCode:405, headers:{allow:{value:'GET, PUT, POST'}, 'cache-control':{value:'no-store'}}};",
  // These five authenticated routes have no query contract. Do not forward cookies or callback
  // referrers to the API; preserve Authorization and Content-Type for its native JWT/routing.
  '  r.querystring = {};',
  '  r.cookies = {};',
  '  delete r.headers.referer;',
  '  return r;',
  '}',
].join('\n');

// The response policy covers origin replies; suppress CloudFront error caching independently.
export function noCacheOriginErrors() {
  return [400,403,404,405,414,416,500,501,502,503,504].map(httpStatus => ({httpStatus,ttl:Duration.seconds(0)}));
}

export const suspendedApiRequestCode =
  "function handler() { return {statusCode:503, headers:{'cache-control':{value:'no-store'}}}; }";

export function attachAuthenticatedEdge(stack, cdn, staticOrigin, hostname) {
  const suspended = hostname === undefined;
  const apiOrigin = suspended ? staticOrigin : new HttpOrigin(validatedGatewayHost(hostname), {
    protocolPolicy: OriginProtocolPolicy.HTTPS_ONLY, originSslProtocols: [OriginSslPolicy.TLS_V1_2],
  });
  const noStore = new ResponseHeadersPolicy(stack, 'AuthenticatedNoStore', {
    responseHeadersPolicyName:'ipad-game-authenticated-no-store',
    customHeadersBehavior: {customHeaders:[{header:'Cache-Control', value:'no-store', override:true}]},
    securityHeadersBehavior: {
      contentTypeOptions: {override:true},
      frameOptions: {frameOption:HeadersFrameOption.DENY, override:true},
      referrerPolicy: {referrerPolicy:HeadersReferrerPolicy.NO_REFERRER, override:true},
      strictTransportSecurity: {accessControlMaxAge:Duration.days(180), includeSubdomains:false, preload:false, override:true},
    },
  });
  const guarded = (id, source) => ({
    eventType:FunctionEventType.VIEWER_REQUEST,
    function:new EdgeFunction(stack, id, {
      functionName:id==='ApiViewerGuard' ? 'ipad-game-api-viewer-guard' : 'ipad-game-callback-shell',
      runtime:FunctionRuntime.JS_2_0, code:FunctionCode.fromInline(source),
    }),
  });
  const common = {
    viewerProtocolPolicy:ViewerProtocolPolicy.HTTPS_ONLY,
    cachePolicy:CachePolicy.CACHING_DISABLED,
    responseHeadersPolicy:noStore,
  };

  // Allow_all is CloudFront's only method group containing PUT and POST. The method
  // guard drops unused verbs; native Gateway JWT auth remains the security boundary.
  cdn.addBehavior('/api/*', apiOrigin, {
    ...common,
    allowedMethods:AllowedMethods.ALLOW_ALL,
    ...(suspended ? {} : {originRequestPolicy:OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER}),
    functionAssociations:[guarded('ApiViewerGuard', suspended ? suspendedApiRequestCode : apiRequestCode)],
  });
  // Request URI rewriting happens after behavior selection. No redirect sends an
  // OAuth query to the S3 origin, and the original browser location stays intact for PKCE.
  cdn.addBehavior('/auth/callback', staticOrigin, {
    ...common, allowedMethods:AllowedMethods.ALLOW_GET_HEAD,
    functionAssociations:[guarded('CallbackShell', callbackRequestCode)],
  });
}

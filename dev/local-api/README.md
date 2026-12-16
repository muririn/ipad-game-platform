# Local-only Request handler
From this directory with Node 24: `npm test`. This invokes the actual Request → Response entrypoint with a fixture scorer and real local F05/F06 services. No install, AWS, GitHub, authentication setup or external network is required. Keep the three sibling directories together.

Compose once per dev process with `makeLocalApi({origin: 'http://127.0.0.1:5173', ownerId: 'local-dev', saves: new SaveService(new InMemorySaveStore()), scores: new InMemoryScoreService({ breakout: { version, score } }) })`. The caller passes a Fetch Request from a loopback-bound, same-origin adapter and returns the Response; this package does not open a socket or supply a real scorer. Fill in F09's version/score only when available. Production must use a separate authenticated adapter, never this handler. Owner is deployment fixture config, not extracted from the request; Cookie and Authorization are rejected, so isolate from a live session. State is volatile.

| Method and path | Input → output |
|---|---|
| GET /api/games/:gameId/save | → save record or null |
| PUT /api/games/:gameId/save | {expectedRevision, requestId, payload} → save record |
| POST /api/games/:gameId/runs | no body → 201 server-generated run |
| POST /api/runs/:runId/finish | {replay, displayName} → score receipt |
| GET /api/games/:gameId/ranking | → rank entries |

JSON errors are {code}; conflict and mismatched replay retry are 409. API responses are no-store. Invalid content type is 415; Request JSON is bounded before parsing and validated by services.

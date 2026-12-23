# Retired 2D breakout: saved-run compatibility
The cartridge shelf and practice links were removed before this change. This
step deletes the unreachable React screen, not stored saves or the replay
rules still used by the runtime. The controller is not wired to a launch
route. A restored checkpoint does not supply a save timestamp. A missing or
invalid record is not a restored save. If saving times out or reports an
invalid receipt, do not replace or restore a run until the same request is
acknowledged. A terminal save conflict requires a valid restore or a new
authoritative revision before saving again. A pending restore blocks a second
restore, saving and replacing the active run. The offline repair policy does not accept modifications to the
retired screen. The isolated deterministic recipe tests still use historical
in-memory bytes and do not grant approval or write files.

Run:
```sh
npx vitest run src/breakout-save-continuity.test.ts quality/retirement/breakout-preview.test.mjs quality/repair-rehearsal
npm run typecheck
```
The live shelf, direct URL and iPad must be checked independently after an
authorized deployment. This change does not deploy anything.

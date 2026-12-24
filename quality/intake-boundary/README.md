# Intake preview boundary

A future trusted adapter must verify the event with its source and enforce
tenant/repository/account scope before calling this helper. Build its metadata
separately; never derive `verifiedSource` from a comment, error body, user text,
or model output. Pass only bounded, plain records, never raw events or model responses.

Pass an independent fixed classification as the candidate. The helper only
returns `held` or a fixed classification marked `preview-only`. This does not
authorize publishing, assigning an issue, deploying, changing IAM, accessing
secrets, sending messages, or deleting data. Unknown sources, pairings, or
extra fields are held without copying inputs. No live adapters are connected.
The existing playtest symptom catalog is unchanged.

Run `npx --no-install vitest run quality/intake-boundary/preview.test.mjs`.

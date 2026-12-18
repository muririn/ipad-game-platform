# KPI observation freshness (#244)

A pure health layer for the existing quality/work-log occupancy metrics, not a
second occupancy denominator or collection job. The caller explicitly supplies
strict host clock epoch milliseconds and one authenticated sample with known
six slot states. The last valid observation time is distinct from the last
successful fetch time. An otherwise successful fetch can return malformed or
outdated observation data; it never converts unknown to zero active.

Fresh through exactly 40 minutes (30 scheduled + 10 grace), stale from +1 ms.
Known failure, incomplete observation, a clock which cannot be trusted, and
An invalid or out-of-order event reports unknown without corrupting the last durable state.
missing data do not assert a count. A run of unknown samples emits a single
outage notice descriptor and then a recovery descriptor (elapsed ms). These are
pure data, not sent notifications. Persisting reducer state through the existing
trusted collector is required to deduplicate across processes; this PR includes
no storage or collector changes. Successful HTTP alone does not recover an
active observation outage: only a strictly newer valid sample observed at or
after the outage start can clear it. A fresh-looking replay of the old sample
remains unknown.

Daily coverage uses the existing #220 measured slot-seconds if independently
known, dividing by six slots times 24 hours UTC. Missing measurements are
explicit null. Do not infer either daily occupancy or a full healthy interval
from periodic snapshots; coverage describes only measured capacity.

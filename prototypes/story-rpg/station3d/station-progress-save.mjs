const version = 1;
const namespace = 'empty-seat-station3d';
const stages = [
  'station.yui.first-talk',
  'station.bench.inspected',
  'station.yui.reported',
];

// Input must come from the Station's authorized reader. This verifies only
// the shape and ordering of a JSON record, not its owner or provenance.
export function restoreStationProgress(record) {
  if (
    record === null || typeof record !== 'object' || Array.isArray(record) ||
    record.namespace !== namespace || record.version !== version ||
    !Array.isArray(record.events)
  ) return null;

  let step = 0;
  for (const event of record.events) {
    const index = stages.indexOf(event);
    if (index < 0 || index > step) return null;
    if (index === step) step++;
  }
  return step || null;
}

// Internal policy boundary. The caller must verify source metadata before invoking
// this function. Neither argument is a live authorization or an execution instruction.
const allowed = new Map([
  ['github-comment', new Set(['maintenance-feedback'])],
  ['user-feedback', new Set(['product-feedback'])],
  ['cloudwatch-incident', new Set(['operational-incident'])],
]);

const hold = Object.freeze({ disposition: 'held' });

function exactField(record, field) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return undefined;
  const prototype = Object.getPrototypeOf(record);
  if (prototype !== null && prototype !== Object.prototype) return undefined;
  const keys = Reflect.ownKeys(record);
  if (keys.length !== 1 || keys[0] !== field) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(record, field);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

export function previewIntakeBoundary(verifiedMetadata, normalizedCandidate) {
  try {
    const source = exactField(verifiedMetadata, 'verifiedSource');
    const classification = exactField(normalizedCandidate, 'classification');
    if (!allowed.get(source)?.has(classification)) return hold;
    return Object.freeze({ disposition: 'preview-only', classification });
  } catch {
    return hold;
  }
}

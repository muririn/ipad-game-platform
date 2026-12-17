export type Snapshot = {score:number; lives:number; status:'playing'|'lost'|'won'};
export const feedback = (before:Snapshot, after:Snapshot) =>
  after.status === 'won' && before.status !== 'won' ? 'clear' :
  after.lives < before.lives ? 'miss' :
  after.score > before.score ? 'hit' : null;
export const notes = {hit:[660,880], miss:[300,180], clear:[523,659,784,1047]} as const;

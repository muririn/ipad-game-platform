const steps=Object.freeze(['yui-mentioned-board','station-board-examined','yui-heard-observation']);
const prompts=Object.freeze(['','待合室の掲示板をまだ調べていない。','ユイに、掲示板で見つけたことを伝えよう。','']);

// Read an ordered list of completed actions, not discovery text or save data.
// The scene adapter and any persistence belong to the caller.
export function nextTravelObjective(evidence){
 if(!Array.isArray(evidence)||evidence.length>128)return '';
 let progress=0;
 for(const item of evidence)if(item===steps[progress]&&progress<steps.length)progress++;
 return prompts[progress];
}

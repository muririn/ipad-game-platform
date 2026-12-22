/* global document, window */
import parentOrigin from './hub-parent.mjs';
import {receiptShape} from './receipt.mjs';
let visit=null,finished=false;
window.addEventListener('message',event=>{if(visit||finished||event.source!==window.parent||event.origin!==parentOrigin||!receiptShape(event.data,'clock-init'))return;visit=event.data;});
document.addEventListener('clock-fixture-solved',()=>{if(finished||!visit)return;finished=true;window.parent.postMessage({v:1,kind:'clock-done',visit:visit.visit,token:visit.token},parentOrigin);});

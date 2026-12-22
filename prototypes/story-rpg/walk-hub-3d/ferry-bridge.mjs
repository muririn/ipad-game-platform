/* global document, window */
import parentOrigin from './hub-parent.mjs';
import {receiptShape} from './receipt.mjs';
let visit=null,finished=false;
window.addEventListener('message',event=>{if(visit||finished||event.source!==window.parent||event.origin!==parentOrigin||!receiptShape(event.data,'ferry-init'))return;visit=event.data;document.dispatchEvent(new window.Event('ferry-card-enabled'));});
document.addEventListener('ferry-card-delivered',()=>{if(!visit||finished)return;finished=true;window.parent.postMessage({v:1,kind:'ferry-done',visit:visit.visit,token:visit.token},parentOrigin);});

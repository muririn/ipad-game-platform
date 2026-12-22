/* global document, window */
import parentOrigin from './hub-parent.mjs';
import {receiptShape} from './receipt.mjs';
let visit=null,finished=false;
window.addEventListener('message',event=>{if(visit||finished||event.source!==window.parent||event.origin!==parentOrigin||!receiptShape(event.data,'dispatch-init'))return;visit=event.data;document.dispatchEvent(new window.Event('warehouse-dispatch-enabled'));});
document.addEventListener('warehouse-dispatch-read',()=>{if(!visit||finished)return;finished=true;window.parent.postMessage({v:1,kind:'dispatch-done',visit:visit.visit,token:visit.token},parentOrigin);});

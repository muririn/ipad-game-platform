const perfect={kind:'perfect', line:'ぴったり！', notes:[[784,0,.09,.085,'sine']]};
const good={kind:'good',line:'いいね！',notes:[[587,0,.075,.072,'sine']]};
const miss={kind:'miss',line:'次の星をねらおう！',notes:[[196,0,.095,.072,'triangle'],[147,.065,.1,.06,'triangle']]};
const combo={kind:'combo',notes:[[784,0,.11,.075,'triangle'],[988,.08,.12,.07,'triangle'],[1175,.16,.15,.067,'sine']]};

export function tapFeedback(result, chain){
 if(result!=='PERFECT'&&result!=='GOOD')return miss;
 if(chain>=5&&chain%5===0)return {...combo,line:chain+'コンボ！'};
 return result==='PERFECT'?perfect:good;
}

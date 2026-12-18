const entries={
 'kasemaru':['キャラクター','カセまる','ゲーム屋の店長。困ったときは段階ヒントをくれる。'],
 'store-tool':['道具','星のフィルム','閉店後のゲーム屋で拾った、映写機に使う道具。'],
 'star-poron':['キャラクター','ポロン','ヘッドホンが目印。星拍のリズム案内役。'],
 'lantern-lou':['キャラクター','ルゥ','鍵を持ったランプの精。影の石室の見張り番。'],
 'miner-mogu':['キャラクター','モグ','鉱石を見つけるのが得意な、地底の採集家。'],
 'baker-cat':['キャラクター','こむぎ','夜市のパン屋さん。クロワッサンが得意。'],
 'shadow-emblem':['発見','石室の紋章','影の石室で、脱出後の視点を変えると見つかる。']
};
const origins={1:['star-poron'],4:['kasemaru','store-tool'],6:['baker-cat'],7:['miner-mogu'],8:['shadow-emblem','lantern-lou']};
const key='pico-preview-collection-v1';

export { entries, key };

export function createCatalog(storage) {
  const found = new Set();
  function mergeSaved() {
    try {
      const ids = JSON.parse(storage.getItem(key) || '[]');
      if (!Array.isArray(ids)) return;
      for (const id of ids) {
        if (typeof id === 'string' && Object.hasOwn(entries, id)) found.add(id);
      }
    } catch { /* unreadable/new storage */ }
  }
  mergeSaved();

  return {
    discover(event, active) {
      const m = event.data;
      if (!active || event.source !== active.frame.contentWindow || event.origin !== 'null' ||
          !m || m.type !== 'pico:collection-discovery' || typeof m.id !== 'string' ||
          !origins[active.mode]?.includes(m.id)) return false;
      mergeSaved();
      if (found.has(m.id)) return false;
      found.add(m.id);
      try { storage.setItem(key, JSON.stringify([...found])); } catch { /* still usable this session */ }
      return true;
    },
    snapshot() {
      mergeSaved();
      return { count: found.size, cards: Object.entries(entries).map(([id, [kind,title,note]]) => ({
        id, kind, discovered: found.has(id), title: found.has(id) ? title : '？？？',
        description: found.has(id) ? note : 'ゲームの中で見つけよう。'
      })) };
    },
  };
}

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { inventory } from './artifact.mjs';

const rev = 'a'.repeat(40);
const tool = fileURLToPath(new URL('artifact.mjs', import.meta.url));
async function fixture(t, mount = '<div id="root"></div>') {
  const home = await mkdtemp(join(tmpdir(), 'static-artifact-test-'));
  t.after(() => rm(home, {recursive: true, force: true}));
  const dist = join(home, 'dist'), src = join(home, 'src'), manifest = join(home, 'manifest.json');
  await mkdir(join(dist, 'assets'), {recursive:true});
  await mkdir(join(src, 'public'), {recursive:true});
  const html = '<head><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-180.png">\n';
  const body = '</head><body>' + mount + '</body>';
  await writeFile(join(src, 'index.html'), html + '<script type="module" src="/src/main.tsx"></script>' + body);
  await writeFile(join(dist, 'index.html'), html + '<script type="module" crossorigin src="/assets/index-12345678.js"></script>\n<link rel="stylesheet" crossorigin href="/assets/index-12345678.css">\n' + body);
  for (const name of ['manifest.webmanifest','sw.js','icon-180.png','icon-192.png','icon-512.png']) {
    await writeFile(join(src, 'public', name), 'sample '+name);
    await writeFile(join(dist, name), 'sample '+name);
  }
  await writeFile(join(dist, 'assets/index-12345678.js'), 'console.log("test")');
  await writeFile(join(dist, 'assets/index-12345678.css'), 'body{}');
  return {dist, src, manifest, verify: () => inventory(dist, src, rev)};
}

test('canonical complete inventory and one-byte mismatch against detached manifest', async t => {
  const f = await fixture(t);
  const m = await f.verify();
  assert.equal(m.files.length, 8);
  assert(m.files.every(entry => /^[a-f0-9]{64}$/.test(entry.sha256)));
  assert.equal(m.assurance, 'static-artifact-only');
  const cmd = op => execFileSync(process.execPath,[tool, op,f.dist,f.src,rev,f.manifest],{stdio:'pipe'});
  cmd('create'); cmd('verify');
  await writeFile(join(f.dist, 'assets/index-12345678.js'), 'console.log("teSt")');
  assert.throws(() => cmd('verify'), /Manifest does not match/);
});

test('rejects hidden/extra source-map and potentially unsafe filenames', async t => {
  const f = await fixture(t);
  for (const path of ['.env','assets/index-12345678.js.map','assets/%2e%2e.js','assets/%2fsecret.js']) {
    await writeFile(join(f.dist,path),'no');
    await assert.rejects(f.verify(), /Unexpected/);
    await rm(join(f.dist,path));
  }
  await writeFile(join(f.dist,'assets/index-12345678.js'),'x //# sourceMappingURL=abc.map');
  await assert.rejects(f.verify(), /source map/);
});

test('rejects linked files and directory aliases even if the bytes are trusted', async t => {
  const f = await fixture(t);
  await rm(join(f.dist,'sw.js'));
  await symlink(join(f.src,'public','sw.js'),join(f.dist,'sw.js'));
  await assert.rejects(f.verify(), /allowed regular file/);
  await rm(join(f.dist,'sw.js'));
  await writeFile(join(f.dist,'sw.js'),'sample sw.js');
  await rm(join(f.dist,'assets'), {recursive:true});
  await symlink(f.src,join(f.dist,'assets'));
  await assert.rejects(f.verify(), /real directory/);
});

test('rejects a stale service worker and an unmatched HTML asset even without a prior manifest', async t => {
  const f = await fixture(t);
  await writeFile(join(f.dist,'sw.js'),'stale');
  await assert.rejects(f.verify(), /Stale public artifact/);
  await writeFile(join(f.dist,'sw.js'),'sample sw.js');
  await writeFile(join(f.dist,'index.html'), '<script src="/assets/not-present.js"></script>');
  await assert.rejects(f.verify(), /Missing or duplicate Vite entry/);
});

test('accepts only the known offline boot fallback without weakening exact source equality', async t => {
  const root = '<div id="root"><main aria-labelledby="boot-title"><h1 id="boot-title">ゲームを読み込んでいます</h1><p>画面が切り替わらない場合は、インターネット接続を確認してから、トップを開き直してください。</p><p><a href="/">トップを開き直す</a></p></main></div>';
  const known = await fixture(t,root);
  assert.equal((await known.verify()).files.length,8);
  await writeFile(join(known.dist,'index.html'), (await readFile(join(known.dist,'index.html'),'utf8')).replace('トップを開き直す</a>', '改変</a>'));
  await assert.rejects(known.verify(), /Unexpected HTML entry shape/);
  const unknown = await fixture(t,root.replace('href="/"','href="/unknown"'));
  await assert.rejects(unknown.verify(), /Unexpected HTML entry shape/);
});

import { Buffer } from "node:buffer";
import process from "node:process";
import console from "node:console";
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const stable = new Set(['index.html', 'manifest.webmanifest', 'sw.js', 'icon-180.png', 'icon-192.png', 'icon-512.png']);
const asset = /^assets\/index-[A-Za-z0-9_-]{8}\.(js|css)$/;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = reason => { throw new Error(reason); };
const maxFile = 8 * 1024 * 1024;

export async function safeFile(path) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size === 0 || stat.size > maxFile) fail('Not an allowed regular file: ' + path);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const current = await handle.stat();
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size) fail('File changed before reading');
    // Allocate from the checked size, never from arbitrary growth on disk.
    const data = Buffer.alloc(current.size);
    if ((await handle.read(data, 0, data.length, 0)).bytesRead !== current.size) fail('Incomplete file');
    const end = await handle.stat();
    if (end.mtimeMs !== current.mtimeMs || end.ctimeMs !== current.ctimeMs || end.size !== current.size) fail('File changed while reading');
    return data;
  } finally { await handle.close(); }
}

const bootRoot = '<div id="root"><main aria-labelledby="boot-title"><h1 id="boot-title">ゲームを読み込んでいます</h1><p>画面が切り替わらない場合は、インターネット接続を確認してから、トップを開き直してください。</p><p><a href="/">トップを開き直す</a></p></main></div>';
const normalize = html => html.trim().replace(/>[\s]+</g, '><');
function checkEntrypoint(bytes, source, assets) {
  let built = bytes.toString('utf8');
  for (const path of assets) {
    const tag = path.endsWith('.js') ? `<script type="module" crossorigin src="/${path}"></script>` :
      `<link rel="stylesheet" crossorigin href="/${path}">`;
    if (built.split(tag).length !== 2) fail('Missing or duplicate Vite entry reference: ' + path);
    built = built.replace(tag, '');
  }
  const scaffold = source.toString('utf8').replace('<script type="module" src="/src/main.tsx"></script>', '');
  if (normalize(scaffold) !== normalize(built) || !['<div id="root"></div>', bootRoot].some(root => normalize(built).includes(root)) ||
      !built.includes('rel="manifest" href="/manifest.webmanifest"') ||
      !built.includes('rel="apple-touch-icon" href="/icon-180.png"')) fail('Unexpected HTML entry shape');
}

export async function inventory(root, trustedSource, revision) {
  if (!/^[0-9a-f]{40}$/.test(revision)) fail('Expected full source revision');
  const entries = await lstat(root);
  if (!entries.isDirectory()) fail('Artifact root is not a real directory');
  const names = await readdir(root);
  if (names.length !== stable.size + 1 || names.some(name => name !== 'assets' && !stable.has(name))) fail('Unexpected artifact inventory');
  const assetsDir = join(root, 'assets');
  if (!(await lstat(assetsDir)).isDirectory()) fail('assets must be a real directory');
  const assets = (await readdir(assetsDir)).map(name => 'assets/' + name);
  if (assets.length !== 2 || assets.some(path => !asset.test(path)) ||
      assets.filter(path => path.endsWith('.js')).length !== 1) fail('Unexpected Vite asset set');

  if (!(await lstat(join(trustedSource, 'public'))).isDirectory()) fail('Invalid trusted public source');
  const files = [];
  for (const path of [...stable, ...assets].sort()) {
    const bytes = await safeFile(join(root, path));
    if (path === 'index.html') checkEntrypoint(bytes, await safeFile(join(trustedSource, path)), assets);
    else if (stable.has(path) && !bytes.equals(await safeFile(join(trustedSource, 'public', path)))) fail('Stale public artifact: ' + path);
    else if (path.startsWith('assets/') && /[#@]\s*sourceMappingURL\s*=/.test(bytes.toString('utf8'))) fail('Unexpected source map directive');
    files.push({path, bytes: bytes.length, sha256: sha(bytes)});
  }
  return {schema: 'ipad-static-pwa-v1', revision, assurance: 'static-artifact-only', files};
}

const canonical = obj => JSON.stringify(obj, null, 2) + '\n';

async function main() {
  const [, , action, dist, source, revision, manifest, ...extra] = process.argv;
  if (!['create', 'verify'].includes(action) || !dist || !source || !revision || !manifest || extra.length) {
    fail('Usage: node artifact.mjs create|verify DIST TRUSTED_SOURCE COMMIT_SHA MANIFEST_OUTSIDE_DIST');
  }
  const rel = relative(resolve(dist), resolve(manifest));
  if (!rel || (rel !== '..' && !rel.startsWith('..' + sep))) fail('Manifest must be outside dist');
  const actual = canonical(await inventory(dist, source, revision));
  if (action === 'create') await writeFile(manifest, actual, {flag: 'wx'});
  else if (actual !== (await safeFile(manifest)).toString('utf8')) fail('Manifest does not match artifact bytes');
  console.log('Static PWA artifact checked; authentication and deployment are not verified.');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

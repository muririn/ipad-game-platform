import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isBuiltin } from 'node:module';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { argv, execPath, stdout, versions } from 'node:process';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import { rolldown, VERSION } from 'rolldown';

const root = fileURLToPath(new URL('../../', import.meta.url));
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceAllowlist = new Set([
  'ipad-f05/save-service.ts',
  'ipad-f05-dynamo/dynamo-save-store.ts',
  'ipad-f06-dynamo/keys.ts',
  'ipad-f06-dynamo/sdk-document-port.ts',
  'ipad-f06-dynamo/storage.ts',
  'ipad-f06/score-input.ts',
  'server/runtime/entrypoint.ts',
  'server/runtime/handler.ts',
  'server/runtime/incident-signal.ts',
  'server/runtime/production.ts',
  'server/runtime/score-owner-directory.ts',
  'src/breakout-rules.ts',
]);
const sdkSharedLicenseFallback = new Set([
  '@aws-sdk/credential-provider-http',
  '@aws-sdk/credential-provider-login',
  '@aws-sdk/nested-clients',
]);
const maxArchiveBytes = 2_000_000;
const bundleName = 'index.mjs';
const noticeName = 'THIRD-PARTY-NOTICES.txt';

/** ZIP32, fixed epoch (1980-01-01), stable order, no path or filesystem metadata. */
function zipArchive(files) {
  const locals = [], directory = [];
  let offset = 0;
  for (const {name, body} of files) {
    const file = Buffer.from(name, 'ascii');
    const packed = deflateRawSync(body, {level: 9});
    const crc = crc32(body);
    if (body.length > maxArchiveBytes || packed.length > maxArchiveBytes) throw new Error('Lambda member size limit');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(file.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x314, 4);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(0o100644 * 65536, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, file, packed);
    directory.push(central, file);
    offset += local.length + file.length + packed.length;
  }
  const tail = Buffer.alloc(22);
  tail.writeUInt32LE(0x06054b50, 0);
  tail.writeUInt16LE(files.length, 8);
  tail.writeUInt16LE(files.length, 10);
  tail.writeUInt32LE(directory.reduce((size, item) => size + item.length, 0), 12);
  tail.writeUInt32LE(offset, 16);
  const zip = Buffer.concat([...locals, ...directory, tail]);
  if (zip.length > maxArchiveBytes) throw new Error('Lambda ZIP size limit');
  return zip;
}

async function bundleDependencies(moduleIds, locks) {
  const modules = await realpath(join(root, 'node_modules'));
  const packages = new Set();
  const observed = new Set();
  for (const id of moduleIds) {
    if (id === '\0rolldown/runtime.js') continue;
    const local = relative(root, id);
    const dependency = relative(modules, id);
    if (!dependency.startsWith('..') && !isAbsolute(dependency)) {
      const {0: name} = /^(?:@[^/]+\/)?[^/]+/.exec(dependency) ?? [];
      if (!name || !(name.startsWith('@aws-sdk/') || name.startsWith('@aws/') ||
          name.startsWith('@smithy/') || ['bowser', 'mnemonist', 'obliterator'].includes(name))) {
        throw new Error('Unexpected non-SDK dependency: ' + name);
      }
      if (dependency.includes('/node_modules/')) throw new Error('Review nested Lambda dependency before packaging');
      packages.add(name);
    } else {
      if (!sourceAllowlist.has(local)) throw new Error('Unexpected Lambda source: ' + local);
      observed.add(local);
    }
  }
  if (observed.size !== sourceAllowlist.size) throw new Error('Lambda source graph changed');
  const dependencies = [], notices = [
    'Third-party notices for the self-contained Lambda bundle. The npm packages are bundled and transformed.',
    'rolldown@' + VERSION + ' generated runtime helper (MIT):\n' +
      (await readFile(join(modules, 'rolldown', 'LICENSE'), 'utf8')).trimEnd(),
  ];
  for (const name of [...packages].sort()) {
    const path = join(modules, name);
    const spec = await readJson(join(path, 'package.json'));
    const locked = locks['node_modules/' + name];
    if (name !== spec.name || !locked?.integrity || locked.version !== spec.version) {
      throw new Error('Unpinned/mismatched Lambda SDK dependency: ' + name);
    }
    dependencies.push({name, version: spec.version, integrity: locked.integrity});
    notices.push(name + '@' + spec.version + ' (' + spec.license + ')');
    const files = (await readdir(path)).filter(file => /^(?:LICENSE|LICENCE|COPYING|NOTICE)(?:$|[._-])/i.test(file)).sort();
    if (!files.some(file => !/^NOTICE/i.test(file))) {
      if (!sdkSharedLicenseFallback.has(name) || spec.license !== 'Apache-2.0') {
        throw new Error('No bundled license for ' + name);
      }
      notices.push('Same Apache-2.0 terms as @aws-sdk/client-dynamodb above (this AWS SDK package omits the standalone license).');
    }
    for (const file of files) notices.push(file + ':\n' + (await readFile(join(path, file), 'utf8')).trimEnd());
  }
  return {dependencies, notices: Buffer.from(notices.join('\n\n') + '\n')};
}

async function smokeImport(code) {
  const directory = await mkdtemp(join(tmpdir(), 'ipad-lambda-import-'));
  try {
    const file = join(directory, bundleName);
    await writeFile(file, code, {mode:0o600});
    execFileSync(execPath, [
      '--permission', '--allow-fs-read=' + file, '--input-type=module', '-e',
      'const m = await import(process.argv[1]); if (Object.keys(m).join() !== "handler" || typeof m.handler !== "function") process.exit(1);',
      pathToFileURL(file).href,
    ], {cwd: directory, env: {}, timeout: 10000, stdio: 'pipe'});
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
}

async function main() {
  const [destination] = argv.slice(2);
  if (argv.length !== 3 || !destination || destination.startsWith('-')) {
    throw new Error('Usage: npm run package:lambda -- <new-output-dir>');
  }
  if (!versions.node.startsWith('24.')) throw new Error('Node 24 required');
  const lockBytes = await readFile(join(root, 'package-lock.json'));
  const locks = JSON.parse(lockBytes).packages;
  const buildPin = locks[''].devDependencies.rolldown;
  if (buildPin !== VERSION || locks['node_modules/rolldown'].version !== buildPin) {
    throw new Error('Lambda bundler version does not match the exact lock pin');
  }
  const builder = await rolldown({
    cwd: root,
    input: 'server/runtime/entrypoint.ts',
    platform: 'node',
    onLog(level, log) {
      if (level === 'warn' || level === 'error') throw new Error('Lambda bundler: ' + log.code + ' ' + log.message);
    },
  });
  try {
    const {output} = await builder.generate({
      format:'esm', entryFileNames:bundleName, codeSplitting:false, sourcemap:false,
      comments:{legal:true},
      // Remove path-bearing module comments without identifier mangling.
      minify:{compress:false, mangle:false},
    });
    const [chunk] = output;
    if (output.length !== 1 || chunk?.type !== 'chunk' || !chunk.isEntry || chunk.fileName !== bundleName ||
        chunk.exports.join() !== 'handler' || [...chunk.imports, ...chunk.dynamicImports].some(id => !isBuiltin(id))) {
      throw new Error('Unexpected Lambda exports/assets/external modules');
    }
    if (/\b(?:InMemorySaveStore|InMemoryScoreService|VITE_DEV_OWNER)\b/.test(chunk.code) ||
        chunk.code.includes(root) || chunk.code.includes(await realpath(join(root, 'node_modules')))) {
      throw new Error('Lambda bundle includes a memory adapter, dev path, or build-machine path');
    }
    const sources = [...sourceAllowlist].sort();
    const {dependencies, notices} = await bundleDependencies(Object.keys(chunk.modules), locks);
    const files = [{name:bundleName,body:Buffer.from(chunk.code)},{name:noticeName,body:notices}];
    await smokeImport(files[0].body);
    const zip = zipArchive(files);
    const manifest = {
      format:1, runtime:'nodejs24.x', handler:'index.handler', buildNode:versions.node,
      rollDown:VERSION, packageLockSha256:hash(lockBytes), sourceFiles:sources,
      dependencies, files:files.map(({name,body}) => ({name,bytes:body.length,sha256:hash(body)})),
      zip:{name:'lambda.zip',bytes:zip.length,sha256:hash(zip)},
    };
    const outputDir = resolve(destination);
    const outputParent = await realpath(dirname(outputDir));
    if (outputParent === root.slice(0, -1) || outputParent.startsWith(root)) {
      throw new Error('Lambda package output must be outside the source checkout');
    }
    await mkdir(outputDir, {mode:0o700});
    await writeFile(join(outputDir, 'lambda.zip'), zip, {flag:'wx',mode:0o600});
    await writeFile(join(outputDir, 'manifest.json'), JSON.stringify(manifest,null,2) + '\n', {flag:'wx',mode:0o600});
    stdout.write('Packaged index.handler (Node 24) ZIP SHA-256: ' + manifest.zip.sha256 + '\n');
  } finally { await builder.close(); }
}

await main();

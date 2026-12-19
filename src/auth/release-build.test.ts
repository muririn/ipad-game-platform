import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env, execPath } from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const publicSettings = {
  VITE_GAME_APP_ORIGIN:'https://release-fixture.example.test',
  VITE_COGNITO_DOMAIN:'https://release-fixture.auth.ap-northeast-1.amazoncognito.com',
  VITE_COGNITO_ISSUER:'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_FixturePool',
  VITE_COGNITO_CLIENT_ID:'FixtureClient1',
};
const alternate = 'FixtureDotenvMustNotLoad';
const unrelated = 'FixtureProcessMustNotShip';
const invalid = 'FixtureInvalidInputMustNeverBeLogged';
const privateTourSettings = {
  HOME_TOUR_OWNER_SUB: 'FixtureHomeTourServerOwnerSUB81973',
  HOME_TOUR_SITES_URL: 'https://home-tour-fixture.example.test/private-server-path-81973',
  VITE_HOME_TOUR_OWNER_SUB: 'FixtureHomeTourViteOwnerSUB81973',
  VITE_HOME_TOUR_SITES_URL: 'https://home-tour-vite-fixture.example.test/private-vite-path-81973',
};
const tourCanaries = [...Object.values(privateTourSettings), 'private-server-path-81973', 'private-vite-path-81973'];
const dotenv = [
  'NODE_ENV=development',
  'VITE_COGNITO_CLIENT_ID=' + alternate,
  'VITE_UNRELATED_DOTENV=' + alternate,
].join('\n') + '\n';

function assets(path: string): Record<string, string> {
  return Object.fromEntries(readdirSync(path, {recursive:true,withFileTypes:true})
    .filter(file=>file.isFile())
    .map(file=>join(file.parentPath,file.name))
    .sort()
    .map(file=>[file.slice(path.length+1),readFileSync(file).toString('base64')]));
}

it('builds an allowlisted deterministic artifact; neither ambient VITE values nor dotenv reach the output', () => {
  const fixture = mkdtempSync(join(root,'.release-build-test-'));
  try {
    for (const file of ['src','public','index.html','package.json','tsconfig.json','vite.release.config.ts']) {
      cpSync(join(root,file),join(fixture,file),{recursive:true});
    }
    symlinkSync(realpathSync(join(root,'node_modules')),join(fixture,'node_modules'),'junction');
    // Exercise Vite's whole-env and HTML replacement paths, even if a future
    // frontend entry takes the whole env object again. Never run this browser probe.
    const entry=join(fixture,'src/main.tsx');
    writeFileSync(entry,readFileSync(entry,'utf8') + '\nObject.assign(window,{releaseTestProbe:import.meta.env});\n');
    const html=join(fixture,'index.html');
    writeFileSync(html,readFileSync(html,'utf8').replace('</body>', '<span>%VITE_UNRELATED_PROCESS% %VITE_UNRELATED_DOTENV%</span></body>'));
    const scripts: Record<string,string> = JSON.parse(readFileSync(join(fixture,'package.json'),'utf8')).scripts;
    expect(scripts['build:release-like']).toBe('vite build --config vite.release.config.ts');
    const cleanEnv = Object.fromEntries(Object.entries(env).filter(([key]) =>
      !key.startsWith('VITE') && !key.startsWith('HOME_TOUR_') && key !== 'NODE_ENV' && key !== 'DEBUG'));
    const build = (out: string, extra: NodeJS.ProcessEnv) => {
      const result = spawnSync(execPath,[join(root,'node_modules/vite/bin/vite.js'),
        'build','--config','vite.release.config.ts','--outDir',out],
      {cwd:fixture,env:{...cleanEnv,...extra},encoding:'utf8',timeout:9000});
      const log=result.stdout+result.stderr;
      expect(result.error).toBeUndefined();
      for (const canary of [...Object.values(publicSettings),alternate,unrelated,invalid,...tourCanaries]) expect(log).not.toContain(canary);
      return {status:result.status,log};
    };
    expect(build('one',publicSettings).status).toBe(0);
    for (const name of ['.env','.env.local','.env.production','.env.production.local']) writeFileSync(join(fixture,name),dotenv);
    expect(build('two',{...publicSettings,...privateTourSettings,VITE_UNRELATED_PROCESS:unrelated,VITE_USER_NODE_ENV:unrelated}).status).toBe(0);
    const one=assets(join(fixture,'one'));
    expect(assets(join(fixture,'two'))).toEqual(one);
    const content=Object.values(one).map(value=>Buffer.from(value,'base64').toString('utf8')).join('\n');
    for (const value of Object.values(publicSettings)) expect(content).toContain(value);
    expect(content).not.toContain(alternate);
    expect(content).not.toContain(unrelated);
    for (const canary of tourCanaries) expect(content).not.toContain(canary);
    expect(Object.keys(one).every(file=>!file.endsWith('.map'))).toBe(true);
    const partial={...publicSettings,VITE_COGNITO_CLIENT_ID:undefined};
    const missing=build('missing',partial);
    expect(missing.status).not.toBe(0);
    expect(missing.log).toContain('requires all four valid public auth settings');
    const bad=build('invalid',{...publicSettings,VITE_GAME_APP_ORIGIN:invalid});
    expect(bad.status).not.toBe(0);
    expect(bad.log).toContain('requires all four valid public auth settings');
    const debug=build('debug',{...publicSettings,DEBUG:'vite:config'});
    expect(debug.status).not.toBe(0);
    expect(debug.log).toContain('do not allow Vite debug logging');
    expect(['missing','invalid','debug'].some(dir=>existsSync(join(fixture,dir)))).toBe(false);
  } finally { rmSync(fixture,{recursive:true,force:true}); }
}, 20000);

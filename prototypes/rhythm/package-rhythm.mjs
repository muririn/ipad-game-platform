import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {URL,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import process from 'node:process';

const src=new URL('./',import.meta.url);
const load=name=>readFile(new URL(name,src));

export async function standalone(){
 const [html,art,chart,feedback,play]=await Promise.all(['index.html','art.webp','chart.mjs','feedback.mjs','play.mjs'].map(load));
 const document=html.toString(), asset='url(./art.webp)', moduleTag='<script type="module" src="./play.mjs"></script>';
 if(!document.includes(asset)||!document.includes(moduleTag))throw Error('Missing packaging anchor');
 const browserCode=[chart,feedback,play].map(buf=>buf.toString().replace(/^import .* from '\.\/(?:chart|feedback)\.mjs';\r?$/gm,'').replace(/^export (?=(?:const|function) )/gm,'')).join('\n');
 if(/^\s*(?:import\s|export\s)/m.test(browserCode)||/<\/script/i.test(browserCode))throw Error('Unsupported inline module syntax');
 return document.replace(asset,`url(data:image/webp;base64,${art.toString('base64')})`)
  .replace(moduleTag,()=>`<script>\n(()=>{\n'use strict';\n${browserCode}\n})();\n</script>`);
}

export async function bundle(dir){
 const folder=resolve(dir);
 await mkdir(folder,{recursive:true});
 const single=resolve(folder,'hoshiku.html');
 await writeFile(single,await standalone());
 // Stream ZIP to a new file so repeated runs cannot retain obsolete entries.
 const archive=execFileSync('zip',['-q','-X','-','hoshiku.html'],{cwd:folder});
 await writeFile(resolve(folder,'hoshiku.zip'),archive);
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 if(!process.argv[2])throw Error('Usage: node package-rhythm.mjs <output-directory>');
 await bundle(process.argv[2]);
}

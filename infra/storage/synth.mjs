import process from 'node:process';
import {App} from 'aws-cdk-lib';
import {makeStack} from './app.mjs';
const args = process.argv.slice(2);
const artifactCandidate = args.length === 1 && args[0] === '--runtime-artifacts-candidate';
if (args.length > 0 && !artifactCandidate) throw new Error('Unknown synthesis argument');
const app = new App({outdir:artifactCandidate ? 'cdk.runtime-artifacts-candidate.out' : 'cdk.out'});
makeStack(app, artifactCandidate ? {freshProject:true,includeRuntimeArtifacts:true} : {});
app.synth();

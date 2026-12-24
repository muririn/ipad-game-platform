import process from 'node:process';
import {App} from 'aws-cdk-lib';
import {makeStack} from './app.mjs';
const args = process.argv.slice(2);
const artifactCandidate = args.length === 1 && args[0] === '--runtime-artifacts-candidate';
const heldCandidate = args.length === 1 && args[0] === '--held-runtime-artifacts-candidate';
if (args.length > 0 && !artifactCandidate && !heldCandidate) throw new Error('Unknown synthesis argument');
const app = new App({outdir:heldCandidate ? 'cdk.held-runtime-artifacts-candidate.out'
  : artifactCandidate ? 'cdk.runtime-artifacts-candidate.out' : 'cdk.out'});
makeStack(app, heldCandidate ? {freshProject:true,holdFirstIngress:true,heldRuntimeArtifacts:true}
  : artifactCandidate ? {freshProject:true,includeRuntimeArtifacts:true} : {});
app.synth();

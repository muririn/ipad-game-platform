import {App} from 'aws-cdk-lib';
import {makeStack} from './app.mjs';
const app = new App({outdir:'cdk.out'});
makeStack(app);
app.synth();

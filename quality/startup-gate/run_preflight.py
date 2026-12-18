"""Run the offline fixture and emit one canonical PASS_LOCAL_PREFLIGHT/HOLD record."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from evidence import DIGEST, report

def preflight(args):
    try:
        candidate=args.candidate.read_bytes()
        baseline=args.baseline.read_bytes()
        if not DIGEST.fullmatch(args.candidate_sha) or sha256(candidate).hexdigest()!=args.candidate_sha:
            return hold('candidate_sha_mismatch')
        if not DIGEST.fullmatch(args.baseline_sha) or sha256(baseline).hexdigest()!=args.baseline_sha:
            return hold('baseline_sha_mismatch')
        runner=Path(__file__).with_name('browser_preflight.py')
        completed=subprocess.run([sys.executable,str(runner),'--baseline',str(args.baseline),
            '--baseline-sha',args.baseline_sha,'--candidate',str(args.candidate),'--candidate-sha',
            args.candidate_sha,'--chromium',str(args.chromium)],text=True,capture_output=True,timeout=180,check=False)
        if completed.returncode!=0 or len(completed.stdout)>32768:
            return hold('browser_runner_failed')
        if args.candidate.read_bytes()!=candidate or args.baseline.read_bytes()!=baseline:
            return hold('input_changed_during_run')
        return report(candidate,args.candidate_sha,[json.loads(line) for line in completed.stdout.splitlines()]),0
    except subprocess.TimeoutExpired:
        return hold('browser_runner_timeout')
    except (OSError,TypeError,ValueError):
        return hold('invalid_inputs_or_incomplete_cases')

def hold(reason):
    return {'status':'HOLD','reason':reason,'physical_safari':'pending','publish_authorized':False},2

def main():
    p=argparse.ArgumentParser()
    for name in ('baseline','candidate','chromium'):
        p.add_argument('--'+name,type=Path,required=True)
    for name in ('baseline-sha','candidate-sha'):
        p.add_argument('--'+name,required=True)
    result,rc=preflight(p.parse_args())
    print(json.dumps(result,ensure_ascii=True,sort_keys=True,separators=(',',':')))
    return rc

if __name__=='__main__':
    sys.exit(main())

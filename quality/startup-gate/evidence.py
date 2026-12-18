"""Deterministic release-candidate preflight; never grants production/iPad acceptance."""
import json
import re
import sys
from hashlib import sha256
from pathlib import Path

SIZES = ((390,844),(820,1180),(1180,820))
MODES = ('normal','missing','no-ready','throws','no-dialog','throws-dialog','partial-dialog')
EXPECTED = {(w,h,mode) for w,h in SIZES for mode in MODES}
DIGEST = re.compile(r'[0-9a-f]{64}')

def same_game_script(baseline, candidate):
    """Require one nonempty inline game script with identical bytes in both inputs."""
    pattern = rb'<script id="game">(.*?)</script>'
    before = re.findall(pattern, baseline, re.S)
    after = re.findall(pattern, candidate, re.S)
    return len(before) == len(after) == 1 and bool(before[0].strip()) and before[0] == after[0]

def report(candidate, expected, records):
    actual=sha256(candidate).hexdigest()
    seen=set()
    if not isinstance(expected,str) or not DIGEST.fullmatch(expected) or actual!=expected:
        raise ValueError('candidate_sha_mismatch')
    for row in records:
        if not isinstance(row,dict) or set(row)!={'width','height','case','status','sha256'}:
            raise ValueError('invalid_case_shape')
        k=(row['width'],row['height'],row['case'])
        if type(k[0]) is not int or type(k[1]) is not int or not isinstance(k[2],str):
            raise ValueError('invalid_case_shape')
        if row['sha256']!=expected or row['status']!='pass' or k not in EXPECTED or k in seen:
            raise ValueError('unexpected_failed_duplicate_or_stale_case')
        seen.add(k)
    if seen!=EXPECTED:
        raise ValueError('missing_cases')
    return {'status':'PASS_LOCAL_PREFLIGHT','candidate_sha256':actual,'cases_passed':len(seen),
            'engine':'chromium_fixture','physical_safari':'pending','publish_authorized':False}

def main(argv):
    try:
        candidate, expected, evidence=argv
        record_path=Path(evidence)
        if record_path.stat().st_size>32768:
            raise ValueError('evidence_too_large')
        result=report(Path(candidate).read_bytes(),expected,
                      [json.loads(line) for line in record_path.read_text().splitlines()])
        result_code=0
    except (OSError,TypeError,ValueError) as e:
        reason=str(e) if type(e)is ValueError and str(e) in {
            'candidate_sha_mismatch','invalid_case_shape','unexpected_failed_duplicate_or_stale_case',
            'missing_cases','evidence_too_large'} else 'invalid_inputs'
        result={'status':'HOLD','reason':reason,'physical_safari':'pending','publish_authorized':False}
        result_code=2
    print(json.dumps(result,ensure_ascii=True,sort_keys=True,separators=(',',':')))
    return result_code

if __name__=='__main__':
    sys.exit(main(sys.argv[1:]))

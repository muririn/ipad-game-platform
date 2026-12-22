"""Compile literal WebDriver JS function bodies without executing the tested source."""
import ast
import json
import subprocess
from pathlib import Path

HARNESS='quality/browser-smoke/chromedriver_fixture.py'
MAX_BYTES=4*1024*1024
MAX_CALLS=1500
COMPILER="""const fs=require('node:fs'),vm=require('node:vm');
const bodies=JSON.parse(fs.readFileSync(0,'utf8')), failed=[];
for(const [i,body] of bodies.entries()) {
    try{vm.compileFunction(body);}
    catch(error){if(error?.name!=='SyntaxError')throw error;failed.push(i);}
}
process.stdout.write(JSON.stringify(failed));"""


def scripts_in(text):
    static,unchecked=[],0
    for node in ast.walk(ast.parse(text)):
        if not isinstance(node,ast.Call) or not isinstance(node.func,ast.Attribute) or node.func.attr!='js':
            continue
        value=(node.args[0] if node.args else next((item.value for item in node.keywords if item.arg=='script'),None))
        if isinstance(value,ast.Constant) and type(value.value) is str:
            static.append((node.lineno,value.value))
        else:
            unchecked+=1
    return sorted(static),unchecked


def failed_scripts(bodies):
    if not bodies:
        return []
    encoded=json.dumps(bodies)
    if len(encoded)>MAX_BYTES:
        raise ValueError('Static browser check input exceeds limit')
    result=subprocess.run(['node','-e',COMPILER],input=encoded,text=True,
                          capture_output=True,check=True,timeout=15)
    failed=json.loads(result.stdout)
    if (not isinstance(failed,list) or len(failed)>len(bodies) or
        any(type(i) is not int or not 0<=i<len(bodies) for i in failed) or len(set(failed))!=len(failed)):
        raise ValueError('Invalid static browser check response')
    return failed


def main():
    try:
        from scope import SCRIPTS,registered
        registered()
        records,unchecked,remaining=[],0,MAX_BYTES
        for name in (*SCRIPTS.values(),HARNESS):
            path=Path(name)
            if not path.is_file() or path.is_symlink() or any(p.is_symlink() for p in path.parents):
                raise ValueError('Invalid static browser input path')
            with path.open('rb') as handle:
                raw=handle.read(remaining+1)
            if len(raw)>remaining:
                raise ValueError('Static browser input exceeds limit')
            remaining-=len(raw)
            scripts,dynamic=scripts_in(raw.decode('utf-8'))
            records.extend((name,line,code) for line,code in scripts)
            unchecked+=dynamic
            if len(records)+unchecked>MAX_CALLS:
                raise ValueError('Too many browser fixture calls')
        if not records:
            raise ValueError('No literal browser scripts found')
        failed=failed_scripts([code for _,_,code in records])
        print(f'WebDriver literal bodies parsed: {len(records)-len(failed)}/{len(records)}; dynamic/unresolved unchecked: {unchecked}')
        for index in failed:
            name,line,_=records[index]
            print(f'Invalid WebDriver JavaScript syntax: {name}:{line}')
        return int(bool(failed))
    except (OSError,ValueError,SyntaxError,subprocess.SubprocessError,RecursionError,TypeError):
        print('Static browser syntax verification could not finish.')
        return 1


if __name__=='__main__':
    raise SystemExit(main())

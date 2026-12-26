"""Bounded read adapter; caller supplies the runner. No executable entrypoint."""
import json
import re

import account_preflight as guard
import audit_held_storage as legacy
import historical_held_storage_audit as newer
import stopped_storage_preview as storage
from paired_storage_readonly import lookup_args

UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
MAX_RESPONSE = 2_000_000


def make_reader(account, *, invoke):
    storage.require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "PAIR_ADAPTER_ACCOUNT")
    base = f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/"
    current = storage.CHANGE + f"-{newer.RUN}-{newer.ATTEMPT}"
    allowed_names = (storage.CHANGE, current)

    def candidate(value, names):
        return isinstance(value,str) and any(re.fullmatch(re.escape(base + name + "/")+UUID,value) for name in names)

    def read(service, operation, **p):
        extras = None
        if (service,operation)==("cloudtrail","lookup-events"):
            for start,end,limit in ((legacy.START,legacy.END,25),(newer.START,newer.END,50)):
                if p == lookup_args(start,end,limit):
                    extras = ["--lookup-attributes","AttributeKey=EventName,AttributeValue=CreateChangeSet",
                              "--start-time",start,"--end-time",end,"--max-results",str(limit)]
        elif service=="cloudformation":
            stack,change = p.get("StackName"),p.get("ChangeSetName")
            valid_stack = isinstance(stack,str) and guard.stack_id(account,storage.STACK,stack)
            if operation=="describe-change-set":
                if set(p)=={"ChangeSetName"} and candidate(change,(current,)):
                    extras=["--change-set-name",change]
                elif set(p)=={"StackName","ChangeSetName"} and valid_stack and candidate(change,(storage.CHANGE,)):
                    extras=["--stack-name",stack,"--change-set-name",change]
            elif (operation=="get-template" and set(p)=={"StackName","ChangeSetName","TemplateStage"}
                  and valid_stack and candidate(change,allowed_names) and p["TemplateStage"]=="Original"):
                extras=["--stack-name",stack,"--change-set-name",change,"--template-stage","Original"]
            elif operation in ("describe-stacks","list-stack-resources","list-change-sets") and set(p)=={"StackName"} and valid_stack:
                extras=["--stack-name",stack]
        storage.require(extras is not None, "PAIR_ADAPTER_SCOPE")
        args=["aws","--region",storage.REGION,"--no-cli-pager","--no-cli-auto-prompt",
              "--no-paginate","--output","json",service,operation,*extras]
        try:
            result=invoke(args)
            data=result.stdout
            storage.require(type(result.returncode) is int and result.returncode==0 and isinstance(data,bytes)
                            and len(data)<=MAX_RESPONSE, "PAIR_ADAPTER_RESPONSE")
            decoded=json.loads(data,object_pairs_hook=guard._unique)
            storage.require(isinstance(decoded,dict),"PAIR_ADAPTER_RESPONSE")
            return decoded
        except Exception:
            raise guard.Hold("PAIR_ADAPTER_RESPONSE") from None

    return read

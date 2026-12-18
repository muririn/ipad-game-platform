"""Apply the collection UI to the exact, caller-supplied private shelf HTML."""
import argparse
import base64
from hashlib import sha256
from pathlib import Path
import re

EXPECTED = "a4c5ae586ce469db907ea04b068279b56061c6da76e9cc90a9f658ce01cfdb16"
START = "const entries="
END = "bookOpen.addEventListener('click',"


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError("expected exactly one replacement target")
    return text.replace(old, new, 1)


def signature(script):
    return "sha256-" + base64.b64encode(sha256(script.encode()).digest()).decode()


def rebuild(data, catalog, host):
    if sha256(data).hexdigest() != EXPECTED:
        raise ValueError("input is not the pinned shelf archive")
    text = data.decode("utf-8")
    scripts = re.findall(r"<script>(.*?)</script>", text, re.S)
    if len(scripts) != 1:
        raise ValueError("expected exactly one host script")
    old = scripts[0]
    if old.count(START) != 1 or old.count(END) != 1 or old.index(START) >= old.index(END):
        raise ValueError("unexpected host layout")
    module = replace_once(catalog, "export { entries, key };", "")
    module = replace_once(module, "export function createCatalog", "function createCatalog")
    new = old[:old.index(START)] + module + host + old[old.index(END):]
    return replace_once(replace_once(text, old, new), signature(old), signature(new)).encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="private historical dist/index.html")
    parser.add_argument("output", type=Path, help="new HTML file")
    args = parser.parse_args()
    here = Path(__file__).resolve().parent
    try:
        with args.input.open("rb") as stream:
            data = stream.read(3649048)
        result = rebuild(data, (here/"catalog.mjs").read_text(), (here/"catalog-host.js.txt").read_text())
        with args.output.open("xb") as stream:
            stream.write(result)
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()

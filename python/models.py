"""Download only the selected CTranslate2 model, anonymously, for offline reuse."""
import hashlib
import json
import os
from pathlib import Path
from urllib.request import urlopen

MODELS = ("tiny", "base", "small", "medium")


def model_path(name, report):
    if name not in MODELS:
        raise ValueError("Unknown Whisper model.")
    root = Path(os.environ["LOCALAPPDATA"]) / "secondfilmlab" / "models" / name
    root.mkdir(exist_ok=True, parents=True)
    files = ("config.json", "tokenizer.json", "vocabulary.txt", "model.bin")
    if all((root / file).is_file() for file in files):
        return str(root)
    repo = "Systran/faster-whisper-" + name
    report("Finding " + name + " speech model")
    with urlopen("https://huggingface.co/api/models/" + repo + "?blobs=true", timeout=30) as response:
        revision = json.load(response)
    entries = {s["rfilename"]: s for s in revision["siblings"]}
    for file in files:
        info = entries[file]
        target = root / file
        if target.is_file() and target.stat().st_size == info["size"]:
            continue
        url = f"https://huggingface.co/{repo}/resolve/{revision['sha']}/{file}"
        temp = target.with_suffix(".part")
        digest = hashlib.sha256()
        with urlopen(url, timeout=90) as response, temp.open("wb") as output:
            while chunk := response.read(2**20):
                output.write(chunk)
                digest.update(chunk)
                report(f"Downloading {name} · {file}", round(output.tell() * 100 / info["size"]), 100)
        if temp.stat().st_size != info["size"] or ("lfs" in info and digest.hexdigest() != info["lfs"]["sha256"]):
            raise ValueError(f"Incomplete download for {file}. Try again.")
        temp.replace(target)
    return str(root)


if __name__ == "__main__":
    import sys
    print(model_path(sys.argv[1], lambda stage, *parts: print(stage, *parts, flush=True)))

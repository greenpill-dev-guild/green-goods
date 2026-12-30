"""Package the C0b fixture files with stable ZIP metadata."""

import argparse
import hashlib
from pathlib import Path
from zipfile import ZipFile, ZipInfo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Path to a new ZIP file")
    target = parser.parse_args().output
    source = Path(__file__).parent
    members = ("app-link.html", "fixture.js", "index.html", "manifest.json", "offline.js")
    contents = {name: (source / name).read_bytes() for name in members}
    with ZipFile(target, "x") as archive:
        for name, payload in contents.items():
            archive.writestr(ZipInfo(name), payload)
    print(f"{hashlib.sha256(target.read_bytes()).hexdigest()}  {target}")


if __name__ == "__main__":
    main()

"""Rebuild the embedded FCS decoder using rustc with wasm32-unknown-unknown installed."""
import argparse
import base64
from pathlib import Path
import re
import subprocess
import tempfile


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--rustc', default='rustc')
    cli.add_argument('--tmp-dir', required=True, type=Path)
    args = cli.parse_args()
    scripts = Path(__file__).resolve().parent
    parser = scripts.parent / 'assets' / 'report' / 'fcs-parser.js'
    with tempfile.TemporaryDirectory(dir=args.tmp_dir) as directory:
        wasm = Path(directory) / 'fcs_decode.wasm'
        subprocess.run([args.rustc, str(scripts / 'fcs_decode.rs'), '--target', 'wasm32-unknown-unknown',
                        '--crate-type', 'cdylib', '-C', 'opt-level=3', '-C', 'panic=abort', '-C', 'lto',
                        '-C', 'strip=symbols', '-C', 'link-arg=-zstack-size=65536', '-o', str(wasm)], check=True)
        encoded = base64.b64encode(wasm.read_bytes()).decode('ascii')
    text = parser.read_text(encoding='utf-8')
    updated, matches = re.subn(r"(?m)^  const DECODE_WASM = '[A-Za-z0-9+/=]*';$",
                               f"  const DECODE_WASM = '{encoded}';", text)
    if matches != 1:
        raise RuntimeError('Expected exactly one embedded decoder slot in fcs-parser.js')
    parser.write_text(updated, encoding='utf-8')
    print(f'Embedded {len(encoded)} base64 characters in {parser.name}')


if __name__ == '__main__':
    main()

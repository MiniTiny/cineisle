#!/usr/bin/env python3
"""Index the actual packaged notice texts; exclude build metadata and source patches."""
import argparse
import hashlib
import json
import re
from pathlib import Path

MAX_FILE_BYTES = 2097152
MAX_TOTAL_BYTES = 33554432
MAX_CATALOGUE_BYTES = 262144
MAX_FILES = 512
MAX_PATH_CODE_UNITS = 240


def catalogue(root):
    files = []
    total = 0
    for group in ['ass', 'mpv', 'srt', 'webvtt']:
        directory = root / group
        if not directory.is_dir() or directory.is_symlink():
            raise ValueError('Missing prepared notice group: ' + group)
        count = 0
        for path in sorted(directory.rglob('*')):
            if path.is_symlink():
                raise ValueError('Notice symlinks are not allowed')
            relative = path.relative_to(root).as_posix()
            if group in ['srt', 'webvtt'] and relative != group + '/notice.txt':
                continue  # The adjacent SRT image is artwork, not a notice text.
            if not path.is_file() or relative == 'mpv/sources.json' or relative.startswith('mpv/patches/'):
                continue
            if len(relative) > MAX_PATH_CODE_UNITS or not re.fullmatch(r'(ass|mpv|srt|webvtt)/[A-Za-z0-9_./+\-]+', relative):
                raise ValueError('Invalid notice path')
            size = path.stat().st_size
            if not 0 < size <= MAX_FILE_BYTES:
                raise ValueError('Notice exceeds its byte budget: ' + relative)
            if len(files) >= MAX_FILES or total + size > MAX_TOTAL_BYTES:
                raise ValueError('Notice catalogue exceeds its budget')
            data = path.read_bytes()
            if len(data) != size:
                raise ValueError('Notice changed during preparation: ' + relative)
            if not data.decode('utf-8').strip():
                raise ValueError('Empty notice: ' + relative)
            total += len(data)
            files.append({'path': relative, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
            count += 1
        if not count:
            raise ValueError('Empty prepared notice group: ' + group)
    if len(files) > MAX_FILES or total > MAX_TOTAL_BYTES:
        raise ValueError('Notice catalogue exceeds its budget')
    output = (json.dumps({'schema': 1, 'files': files}, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    if len(output) > MAX_CATALOGUE_BYTES:
        raise ValueError('Notice catalogue exceeds its byte budget')
    return output, len(files)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--third-party-root', type=Path, default=Path(__file__).resolve().parents[1] / 'entry/src/main/resources/rawfile/third_party')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    try:
        output, count = catalogue(args.third_party_root)
        path = args.third_party_root / 'notices.json'
        if args.check:
            if not path.is_file() or path.read_bytes() != output:
                raise ValueError('Bundled notice catalogue is missing or stale')
        else:
            path.write_bytes(output)
        print('Bundled third-party notice catalogue verified: ' + str(count) + ' files')
    except (OSError, ValueError) as error:
        parser.exit(1, str(error) + '\n')


if __name__ == '__main__':
    main()

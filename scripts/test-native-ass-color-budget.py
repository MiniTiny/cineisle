#!/usr/bin/env python3
"""Execute real libass/FreeType color budgets on an existing native target.

The caller owns the device/emulator lifecycle. This command creates and removes
only its unique /data/local/tmp directory; it installs no app or system fonts.
"""
import argparse
import datetime
import hashlib
import json
import runpy
import shlex
import subprocess
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--production-defaults', action='store_true', help='also execute real128MiB FT,256MiB held-frame and100000 allocation boundaries')
    parser.add_argument('--serial', required=True, help='explicit hdc target identity')
    parser.add_argument('--hdc', type=Path, help='override the selected SDK hdc binary')
    parser.add_argument('--baseline-prefix', type=Path, help='optional original library negative control')
    parser.add_argument('--output', type=Path, help='new directory for bound raw evidence')
    args = parser.parse_args()
    run_id = str(uuid.uuid4())
    out = args.output or ROOT / '.local/test-results' / ('ass-color-budget-' + run_id)
    out.mkdir(parents=True, exist_ok=False)

    def command(argv, log):
        result = subprocess.run(list(map(str, argv)), cwd=ROOT, capture_output=True, text=True)
        log.write_text(result.stdout + result.stderr)
        if result.returncode:
            raise RuntimeError(str(log) + '\n' + result.stderr[-3000:])
        return result.stdout

    command([sys.executable, ROOT / 'scripts/prepare-native-ass.py', '--check', '--offline'], out / 'recipe-check.log')
    prefix = Path((ROOT / '.local/native-ass/active-prefix.txt').read_text().strip())
    workspace = prefix.parent
    toolchain = runpy.run_path(str(ROOT / 'scripts/deveco-runtime.py'))['resolve_deveco']()
    sdk = Path(toolchain['nativeHome'])
    hdc = args.hdc or sdk.parent / 'toolchains/hdc'
    fixture = ROOT / 'tests/native-ass-budget-fixture'
    fonts = ROOT / 'tests/fixtures/ass-color-budget'
    provenance = json.loads((fonts / 'provenance.json').read_text())
    for name, checksum in provenance['files'].items():
        if digest(fonts / name) != checksum:
            raise RuntimeError('native font fixture fingerprint mismatch: ' + name)
    source_files = [Path(__file__), ROOT / 'docs/native-ass-sources.json', fonts / 'provenance.json',
                    fonts / 'live-render-golden.json'] + [
        fixture / name for name in ['budget-probe.cpp', 'budget-bridge.c', 'budget-bridge.h', 'decode-probe.c',
                                    'live-control.cpp', 'live-public.h', 'geometry-control.c']
    ] + [fonts / name for name in provenance['files']]
    if args.production_defaults:
        source_files += [fixture / name for name in [
            'default-fonts.py', 'default-decode.c', 'default-live.cpp', 'default-live-bridge.c']]
        generated = out / 'default-fonts'
        command([sys.executable, fixture / 'default-fonts.py', '--input', fonts / 'sbix.ttf',
                 '--output', generated], out / 'default-fonts.log')
        default_fonts = json.loads((generated / 'manifest.json').read_text())['rows']
        source_files += [generated / 'manifest.json'] + [generated / row['file'] for row in default_fonts]
        for row in default_fonts:
            if digest(generated / row['file']) != row['sha256']:
                raise RuntimeError('generated default-budget font fingerprint mismatch')
    source_binding = {str(path): digest(path) for path in source_files}
    includes = [workspace / 'build/libass', workspace / 'sources/libass/libass', prefix / 'include',
                prefix / 'include/freetype2', prefix / 'include/harfbuzz', prefix / 'include/fribidi']
    common = ['--target=aarch64-linux-ohos', '--sysroot=' + str(sdk / 'sysroot'),
              '-D__OHOS_API__=12', '-O2'] + ['-I' + str(path) for path in includes]
    command([sdk / 'llvm/bin/clang', *common, '-std=c11', '-c', fixture / 'budget-bridge.c',
             '-o', out / 'bridge.o'], out / 'bridge-build.log')
    variants = [('candidate', prefix)]
    if args.baseline_prefix:
        variants.append(('baseline', args.baseline_prefix))
    builds = []
    for name, library_prefix in [('candidate', prefix)]:
        libraries = [library_prefix / 'lib/libass.a'] + [prefix / 'lib' / lib for lib in [
            'libharfbuzz.a', 'libfribidi.a', 'libfontconfig.a', 'libexpat.a',
            'libfreetype.a', 'libpng16.a', 'libz.a']]
        binary = out / ('probe-' + name)
        argv = [sdk / 'llvm/bin/clang++', *common, '-std=c++17', '-static-libstdc++', '-fPIE', '-pie',
                fixture / 'budget-probe.cpp', out / 'bridge.o', '-Wl,--wrap=ass_aligned_alloc',
                '-Wl,--wrap=FT_Load_Glyph', '-Wl,--wrap=FT_Done_Face', '-Wl,--wrap=FT_Done_FreeType',
                '-Wl,--wrap=ass_color_aligned_alloc', '-Wl,--wrap=malloc', '-Wl,--wrap=calloc', '-Wl,--wrap=free', '-Wl,--wrap=realloc',
                '-Wl,--start-group', *libraries, '-Wl,--end-group', '-lm', '-ldl', '-pthread', '-o', binary]
        command(argv, out / (name + '-build.log'))
        builds.append(dict(name=name, command=list(map(str, argv)), binary=str(binary),
                           binarySha256=digest(binary), libraries={str(path): digest(path) for path in libraries}))
    for name, library_prefix in variants:
        # A separate public-only program avoids interpreting old private structs.
        libraries = [library_prefix / 'lib/libass.a'] + [prefix / 'lib' / lib for lib in [
            'libharfbuzz.a', 'libfribidi.a', 'libfontconfig.a', 'libexpat.a',
            'libfreetype.a', 'libpng16.a', 'libz.a']]
        binary = out / ('live-control-' + name)
        argv = [sdk / 'llvm/bin/clang++', *common, '-std=c++17', '-static-libstdc++', '-fPIE', '-pie',
                fixture / 'live-control.cpp', '-Wl,--start-group', *libraries, '-Wl,--end-group',
                '-lm', '-ldl', '-pthread', '-o', binary]
        command(argv, out / ('live-control-' + name + '-build.log'))
        builds.append(dict(name='live-control-' + name, kind='live-control', baseline=name == 'baseline',
                           command=list(map(str, argv)), binary=str(binary), binarySha256=digest(binary),
                           libraries={str(path): digest(path) for path in libraries}))
    for name, library_prefix in variants:
        # The normal outline entry point/layout is unchanged. The baseline
        # never receives or interprets the new renderer/private budget fields.
        libraries = [library_prefix / 'lib/libass.a'] + [prefix / 'lib' / lib for lib in [
            'libharfbuzz.a', 'libfribidi.a', 'libfontconfig.a', 'libexpat.a',
            'libfreetype.a', 'libpng16.a', 'libz.a']]
        binary = out / ('geometry-control-' + name)
        argv = [sdk / 'llvm/bin/clang', *common, '-std=c11', '-fPIE', '-pie',
                fixture / 'geometry-control.c', '-Wl,--start-group', *libraries, '-Wl,--end-group',
                '-lm', '-ldl', '-pthread', '-o', binary]
        command(argv, out / ('geometry-control-' + name + '-build.log'))
        builds.append(dict(name='geometry-control-' + name, kind='geometry-control', baseline=name == 'baseline',
                           command=list(map(str, argv)), binary=str(binary), binarySha256=digest(binary),
                           libraries={str(path): digest(path) for path in libraries}))
    for name, library_prefix in variants:
        libraries = [library_prefix / 'lib/libfreetype.a', prefix / 'lib/libpng16.a', prefix / 'lib/libz.a']
        binary = out / ('decode-' + name)
        argv = [sdk / 'llvm/bin/clang', *common, '-std=c11', '-fPIE', '-pie', fixture / 'decode-probe.c',
                '-Wl,--start-group', *libraries, '-Wl,--end-group', '-lm', '-ldl', '-o', binary]
        command(argv, out / ('decode-' + name + '-build.log'))
        builds.append(dict(name='decode-' + name, kind='decode', baseline=name == 'baseline',
                           command=list(map(str, argv)), binary=str(binary), binarySha256=digest(binary),
                           libraries={str(path): digest(path) for path in libraries}))
    if args.production_defaults:
        command([sdk / 'llvm/bin/clang', *common, '-std=c11', '-c', fixture / 'default-live-bridge.c',
                 '-o', out / 'default-live-bridge.o'], out / 'default-live-bridge-build.log')
        all_libraries = [prefix / 'lib' / lib for lib in [
            'libass.a', 'libharfbuzz.a', 'libfribidi.a', 'libfontconfig.a', 'libexpat.a',
            'libfreetype.a', 'libpng16.a', 'libz.a']]
        for name, argv, libraries in [
            ('default-decode', [sdk / 'llvm/bin/clang', *common, '-std=c11', '-fPIE', '-pie',
                                fixture / 'default-decode.c'], all_libraries[-3:]),
            ('default-live', [sdk / 'llvm/bin/clang++', *common, '-std=c++17', '-static-libstdc++', '-fPIE', '-pie',
                              fixture / 'default-live.cpp', out / 'default-live-bridge.o',
                              '-Wl,--wrap=malloc', '-Wl,--wrap=calloc', '-Wl,--wrap=ass_color_aligned_alloc'], all_libraries)]:
            binary = out / name
            argv += ['-Wl,--start-group', *libraries, '-Wl,--end-group', '-lm', '-ldl', '-pthread', '-o', binary]
            command(argv, out / (name + '-build.log'))
            builds.append(dict(name=name, kind=name, command=list(map(str, argv)), binary=str(binary),
                               binarySha256=digest(binary), libraries={str(path): digest(path) for path in libraries}))
    (out / 'build.json').write_text(json.dumps(dict(runId=run_id, sources=source_binding,
        prefix=str(prefix), receiptSha256=digest(workspace / 'receipt.json'), builds=builds), indent=2) + '\n')

    def device(*argv):
        result = subprocess.run([str(hdc), '-t', args.serial, *map(str, argv)], capture_output=True,
                                text=True, timeout=45)
        with (out / 'hdc.jsonl').open('a') as log:
            log.write(json.dumps(dict(args=list(map(str, argv)), exitCode=result.returncode,
                                      stdout=result.stdout, stderr=result.stderr)) + '\n')
        if result.returncode or '[Fail]' in result.stdout:
            raise RuntimeError(result.stdout + result.stderr)
        return result.stdout

    remote = '/data/local/tmp/cineisle-color-budget-' + run_id
    created = False
    rows = []
    try:
        api = int(device('shell', 'param', 'get', 'const.ohos.apiversion').strip())
        if api < 12 or 'aarch64' not in device('shell', 'uname', '-m'):
            raise RuntimeError('API12+ arm64 native target required')
        if 'absent' not in device('shell', 'test', '!', '-e', remote, '&&', 'echo', 'absent'):
            raise RuntimeError('unique native directory already exists')
        device('shell', 'mkdir', remote)
        created = True

        def send(path, name):
            device('file', 'send', path, remote + '/' + name)
            if digest(path) not in device('shell', 'sha256sum', remote + '/' + name):
                raise RuntimeError('native input readback mismatch')

        send(fonts / 'sbix.ttf', 'color.ttf')
        send(fonts / 'vector.ttf', 'vector.ttf')
        send(fonts / 'background.ttf', 'background.ttf')
        golden = json.loads((fonts / 'live-render-golden.json').read_text())
        for build in builds:
            name = build['name']
            send(Path(build['binary']), 'probe')
            device('shell', 'chmod', '700', remote + '/probe')
            if build.get('kind') == 'default-decode':
                for font in default_fonts:
                    send(generated / font['file'], 'default.ttf')
                    argv = [remote + '/probe', remote + '/default.ttf', str(font['recordBytes']), str(font['recordOffset']),
                            font['format'], str(font['width']), str(font['height']), font['stage']]
                    label = name + '-' + font['format'] + '-' + font['stage']
                    shell = ' '.join(map(shlex.quote, argv)) + ' > ' + shlex.quote(remote + '/stdout.json') + \
                        ' 2> ' + shlex.quote(remote + '/stderr.log') + '; echo $? > ' + shlex.quote(remote + '/exit')
                    device('shell', shell)
                    for filename in ['stdout.json', 'stderr.log', 'exit']:
                        device('file', 'recv', remote + '/' + filename, out / (label + '-' + filename))
                    code = int((out / (label + '-exit')).read_text())
                    result = json.loads((out / (label + '-stdout.json')).read_text())
                    expected_limit = 33177600 if font['stage'] == 'pixels' else 134217728
                    if code or result.get('passed') is not True or result.get('defaultLimit') != expected_limit:
                        raise RuntimeError('FreeType production-default stage test failed; inspect raw evidence')
                    rows.append(dict(name=label, exitCode=code, result=result))
                continue
            if build.get('kind') == 'decode':
                for font in provenance['decodeFixtures']:
                    send(fonts / font['file'], 'decode.ttf')
                    argv = [remote + '/probe', remote + '/decode.ttf', str(font['encodedRecordBytes']),
                            str(font['encodedRecordOffset']), font['format']]
                    if build['baseline']:
                        argv.append('baseline')
                    label = name + '-' + font['format']
                    shell = ' '.join(map(shlex.quote, argv)) + ' > ' + shlex.quote(remote + '/stdout.json') + \
                        ' 2> ' + shlex.quote(remote + '/stderr.log') + '; echo $? > ' + shlex.quote(remote + '/exit')
                    device('shell', shell)
                    for filename in ['stdout.json', 'stderr.log', 'exit']:
                        device('file', 'recv', remote + '/' + filename, out / (label + '-' + filename))
                    code = int((out / (label + '-exit')).read_text())
                    result = json.loads((out / (label + '-stdout.json')).read_text())
                    if build['baseline']:
                        if code != 96 or result.get('budgetAvailable') is not False or result.get('recordReads', 0) <= 0:
                            raise RuntimeError('previous FreeType does not demonstrate missing cumulative read guard')
                    elif code or result.get('passed') is not True or result.get('checks', 0) <= 0:
                        raise RuntimeError('FreeType native stage test failed; inspect raw evidence')
                    rows.append(dict(name=label, exitCode=code, result=result))
                continue
            argv = [remote + '/probe', remote + '/color.ttf', provenance['family'], remote + '/vector.ttf']
            if build.get('kind') == 'default-live':
                argv = [remote + '/probe', remote + '/color.ttf']
            elif build.get('kind') == 'geometry-control':
                argv = [remote + '/probe']
            elif build.get('kind') == 'live-control':
                argv = [remote + '/probe', remote + '/color.ttf', provenance['family'], remote + '/background.ttf']
            else:
                argv.append(remote + '/background.ttf')
            shell = ' '.join(map(shlex.quote, argv)) + ' > ' + shlex.quote(remote + '/stdout.json') + \
                ' 2> ' + shlex.quote(remote + '/stderr.log') + '; echo $? > ' + shlex.quote(remote + '/exit')
            device('shell', shell)
            for filename in ['stdout.json', 'stderr.log', 'exit']:
                device('file', 'recv', remote + '/' + filename, out / (name + '-' + filename))
            code = int((out / (name + '-exit')).read_text())
            result = json.loads((out / (name + '-stdout.json')).read_text())
            if build.get('kind') == 'default-live':
                if code or result.get('passed') is not True or result.get('defaultLiveBytes') != 268435456 or result.get('defaultLiveAllocations') != 100000:
                    raise RuntimeError('real held-frame or allocation-count default test failed; inspect raw evidence')
            elif build.get('kind') == 'geometry-control':
                if build['baseline']:
                    if code != 96 or result.get('positiveGeometry') is not True or result.get('available') is not False or result.get('rejected') is not False:
                        raise RuntimeError('previous outline path did not demonstrate missing geometry quota')
                elif code or result.get('positiveGeometry') is not True or result.get('available') is not True or result.get('rejected') is not True:
                    raise RuntimeError('geometry quota negative-control contract failed')
            elif name == 'candidate':
                if code or result.get('passed') is not True or result.get('checks') != 1367:
                    raise RuntimeError('native candidate failed; inspect raw evidence')
                if result.get('profiles') != golden['profiles']:
                    raise RuntimeError('current pixels/placement/order differ from independent pre-live-budget native captures')
            elif build['baseline']:
                if code != 96 or result.get('positiveVisible') is not True or result.get('available') is not False or result.get('rejected') is not False:
                    raise RuntimeError('previous renderer did not demonstrate missing live-memory quota')
            elif code or result.get('available') is not True or result.get('rejected') is not True or result.get('status') != 2:
                raise RuntimeError('zero live quota control failed')
            rows.append(dict(name=name, exitCode=code, result=result))
        if any(digest(Path(path)) != checksum for path, checksum in source_binding.items()):
            raise RuntimeError('native probe inputs changed during execution')
        for build in builds:
            if digest(Path(build['binary'])) != build['binarySha256'] or any(
                    digest(Path(path)) != checksum for path, checksum in build['libraries'].items()):
                raise RuntimeError('native binary/library inputs changed during execution')
        (out / 'result.json').write_text(json.dumps(dict(runId=run_id, api=api, passed=True, rows=rows,
            at=datetime.datetime.now(datetime.timezone.utc).isoformat(), productionDefaultsExercised=args.production_defaults,
            scope='native libass/FreeType allocation,record read,pixel work,recovery and deferred frames; '
                  'live aligned buffers and cumulative contour/raster/filter work are bounded;not app/NAPI/MPV playback or whole-renderer memory'), indent=2) + '\n')
        print('Native ASS color allocation/decode probes passed:', out)
    finally:
        if created:
            device('shell', 'rm', '-rf', remote)
            if 'absent' not in device('shell', 'test', '!', '-e', remote, '&&', 'echo', 'absent'):
                raise RuntimeError('owned native directory cleanup failed')
        (out / 'cleanup.json').write_text(json.dumps(dict(ownDirectoryRemoved=created,
            appInstalled=False, systemFontsWritten=False, emulatorLifecycleOwned=False), indent=2) + '\n')


if __name__ == '__main__':
    main()

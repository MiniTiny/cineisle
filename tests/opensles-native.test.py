"""Compile the patched AO and exercise ownership against explicit MPV/SL fixtures.

This is a host behavioral test using the real SDK's public SL declarations.
Target compilation and device playback remain separate acceptance gates.
"""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]

STUBS = {
    'ao.h': r'''#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
struct mp_chmap { int num; };
struct ao { void *priv; int format, samplerate, sstride; struct mp_chmap channels; };
#define MPCLAMP(v, lo, hi) ((v)<(lo)?(lo):((v)>(hi)?(hi):(v)))
#define AO_AUDIO_INTERRUPT_STOP 2
void mp_chmap_from_channels(struct mp_chmap *, int);
void ao_read_data(struct ao *, void **, int, int64_t, void *, bool, bool);
void ao_request_audio_interrupt(struct ao *, unsigned, bool);
''',
    'internal.h': r'''#pragma once
struct ao_driver { const char *description, *name; int (*init)(struct ao *); void (*uninit)(struct ao *); void (*reset)(struct ao *); void (*start)(struct ao *); bool (*set_pause)(struct ao *, bool); size_t priv_size; };
''',
    'audio/format.h': '#pragma once\n#define AF_FORMAT_S16 16\n',
    'common/msg.h': '#pragma once\nvoid mock_error(struct ao *, const char *, ...);\n#define MP_ERR mock_error\n',
    'osdep/threads.h': r'''#pragma once
#include <pthread.h>
typedef pthread_mutex_t mp_mutex;
int mock_mutex_init(mp_mutex *);
void mock_mutex_destroy(mp_mutex *);
#define mp_mutex_init(m) mock_mutex_init(m)
#define mp_mutex_destroy(m) mock_mutex_destroy(m)
#define mp_mutex_lock(m) pthread_mutex_lock(m)
#define mp_mutex_unlock(m) pthread_mutex_unlock(m)
''',
    'osdep/timer.h': '#pragma once\n#define MP_TIME_S_TO_NS(v) ((int64_t)(v) * 1000000000LL)\nstatic inline int64_t mp_time_ns(void) { return 1000000000LL; }\n',
}


class OpenSlesNative(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='cineisle-opensles-')
        cls.addClassCleanup(cls.temp.cleanup)
        directory = Path(cls.temp.name)
        patch = (ROOT / 'native/mpv/opensles-ohos.patch').read_text().splitlines(keepends=True)
        marker = '+++ b/audio/out/ao_opensles_ohos.c\n'
        body = patch[patch.index(marker) + 2:]
        if not body or any(not line.startswith('+') for line in body):
            raise AssertionError('Expected a complete new AO source hunk')
        (directory / 'ao_opensles_ohos.c').write_text(''.join(line[1:] for line in body))
        for name, content in STUBS.items():
            path = directory / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
        paths = subprocess.check_output([sys.executable, str(ROOT / 'scripts/deveco-runtime.py'), '--null']).decode().strip('\0').split('\0')
        sdk = Path(paths[2]) / 'default/openharmony/native/sysroot/usr/include'
        compiler = shutil.which('clang')
        if not compiler or not (sdk / 'SLES/OpenSLES_OpenHarmony.h').is_file():
            raise AssertionError('Host clang and the real OpenHarmony SL headers are required')
        # Keep only the actual public SL headers in the host include path; the
        # target sysroot's libc headers cannot be used by a macOS executable.
        shutil.copytree(sdk / 'SLES', directory / 'SLES')
        cls.binary = directory / 'opensles-test'
        subprocess.run([compiler, '-std=c11', '-D_DEFAULT_SOURCE', '-Wall', '-Wextra', '-Werror', '-pthread',
                        '-I' + str(directory),
                        str(ROOT / 'tests/native-opensles-fixture/harness.c'), '-o', str(cls.binary)], check=True)

    def check_case(self, name):
        result = subprocess.run([str(self.binary), name], capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(result.stdout.strip(), 'passed ' + name)

    def test_partial_initialization_and_mutex_failure(self):
        self.check_case('init-failures')

    def test_pcm_lifecycle_reset_and_late_callback_guard(self):
        self.check_case('lifecycle')

    def test_borrowed_buffer_boundaries(self):
        self.check_case('buffers')

    def test_platform_failures_stop_once(self):
        self.check_case('platform-errors')

    def test_callback_overlaps_reset(self):
        self.check_case('overlap-reset')

    def test_callback_overlaps_close(self):
        self.check_case('overlap-close')


if __name__ == '__main__':
    unittest.main()

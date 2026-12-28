"""Read bound native Swedish captures; this is separate from fixture regressions."""
import hashlib
import json
import os
from pathlib import Path
import re
import unittest

D = Path(os.environ.get('CINEISLE_UI_CAPTURE_DIR', '.local/ui-captures'))
# This native matrix uses an empty download fixture. Counts are part of the visible caption.
LABELS = {'active': 'Pågår (0)', 'complete': 'Klart (0)', 'failed': 'Åtgärd (0)'}
MODES = {'portrait-1x', 'portrait-2x', 'landscape-1x', 'landscape-2x'}


def bounds(node):
    return tuple(map(int, re.findall(r'-?\d+', node['bounds'])))


def captions(value, parents=()):
    if isinstance(value, dict):
        node = value.get('attributes')
        ancestors = parents + ((node,) if node else ())
        if node and node.get('type') == 'Text':
            yield node, parents
        for key, child in value.items():
            if key != 'attributes':
                yield from captions(child, ancestors)
    elif isinstance(value, list):
        for child in value:
            yield from captions(child, parents)


class SwedishDownloads(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.matrix = json.loads((D / 'swedish-download-matrix.json').read_text())

    def frame(self, name):
        for suffix in ['json', 'jpeg']:
            key = 'native/' + name + '.' + suffix
            self.assertEqual(hashlib.sha256((D / key).read_bytes()).hexdigest(),
                             self.matrix['attachments'][key])
        return json.loads((D / 'native' / (name + '.json')).read_text())

    def test_current_native_identity_and_complete_matrix(self):
        binding = json.loads((D / 'binding.json').read_text())
        self.assertEqual(self.matrix['runId'], binding['runId'])
        self.assertEqual(self.matrix['hapSha256'], binding['hapSha256'])
        self.assertGreaterEqual(self.matrix['nativeApi'], 12)
        self.assertEqual(set(self.matrix['modes']), MODES)
        for mode, row in self.matrix['modes'].items():
            self.assertEqual(set(row['actions']), set(LABELS))
            frame = self.frame(row['actions']['active']['frame'])
            left, top, right, bottom = bounds(frame['attributes'])
            self.assertEqual(right - left > bottom - top, mode.startswith('landscape'))

    def test_all_actual_captions_fit_inside_complete_clickable_targets(self):
        for mode, row in self.matrix['modes'].items():
            for key, action in row['actions'].items():
                with self.subTest(mode=mode, category=key):
                    nodes = [(n, parents) for n, parents in captions(self.frame(action['frame']))
                             if n.get('text') == LABELS[key] and n.get('visible') == 'true']
                    self.assertEqual(len(nodes), 1)
                    text, parents = nodes[0]
                    button = next(n for n in reversed(parents) if n.get('type') == 'Button')
                    for node in [button, text]:
                        self.assertEqual(node['bounds'], node.get('origBounds', node['bounds']))
                        self.assertEqual(node['visible'], 'true')
                    self.assertEqual(button['clickable'], 'true')
                    self.assertEqual(button['enabled'], 'true')
                    l, t, r, b = bounds(text)
                    x, y, xx, yy = bounds(button)
                    self.assertTrue(x <= l < r <= xx and y <= t < b <= yy)
                    metrics = action['metrics']
                    self.assertEqual(metrics['runId'], self.matrix['runId'])
                    self.assertEqual(metrics['choice'], 'sv-SE')
                    self.assertEqual(metrics['measuredText'], LABELS[key])
                    self.assertEqual(metrics['measureMaxLines'], 2)
                    self.assertEqual(metrics['widthPx'], r - l)
                    self.assertGreater(metrics['fullHeight'], 0)
                    self.assertLess(abs(metrics['fullHeight'] - metrics['clippedHeight']), 1)
                    self.assertLess(abs(metrics['fullHeight'] - (b - t)), 6)

    def test_each_real_click_changes_the_actual_selected_background(self):
        for row in self.matrix['modes'].values():
            for key, action in row['actions'].items():
                before = self.frame(action['beforeFrame'])
                after = self.frame(action['frame'])
                colors = []
                for frame in [before, after]:
                    text, parents = next((n, p) for n, p in captions(frame)
                                         if n.get('text') == LABELS[key] and n.get('visible') == 'true')
                    colors.append(next(n['backgroundColor'] for n in reversed(parents)
                                       if n.get('type') == 'Button'))
                self.assertNotEqual(colors[0], colors[1], key)
                self.assertNotIn(colors[1], ['', '#00000000'])

    def test_double_font_size_was_actually_applied(self):
        for orientation in ['portrait', 'landscape']:
            modes = self.matrix['modes']
            # Filter widths change with font scale. Compare the same native probe at a fixed
            # width, since a wrapped 1x caption and an unwrapped 2x caption can be equally tall.
            normal = modes[orientation + '-1x']['actions']['active']['metrics']['fontProbeHeight']
            large = modes[orientation + '-2x']['actions']['active']['metrics']['fontProbeHeight']
            self.assertGreater(normal, 0)
            self.assertTrue(1.8 < large / normal < 2.2)

    def test_original_truncation_is_retained_as_an_independent_negative(self):
        old = self.matrix['negative']
        nodes = list(captions(self.frame(old['frame'])))
        text = next(n for n, _ in nodes if n.get('text') == 'Behöver åtgärdas')
        self.assertEqual(old['metrics']['measuredText'], 'Behöver åtgärdas')
        self.assertEqual(old['metrics']['measureMaxLines'], 2)
        self.assertEqual(old['metrics']['widthPx'], bounds(text)[2] - bounds(text)[0])
        self.assertGreater(old['metrics']['fullHeight'], old['metrics']['clippedHeight'] + 1)
        self.assertLess(abs(old['metrics']['clippedHeight'] - (bounds(text)[3] - bounds(text)[1])), 6)


if __name__ == '__main__':
    unittest.main(verbosity=2)

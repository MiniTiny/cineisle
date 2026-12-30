"""Replay raw uitest layouts from the isolated Chinese two-server PIN scenario."""
import hashlib
import json
import math
import os
from pathlib import Path
import unittest


ROOT = Path(os.environ.get('CINEISLE_UI_CAPTURE_DIR', '.local/ui-captures'))
STEPS = ('dialog1', 'brief', 'dialog2', 'expired', 'unlocked', 'dialog3', 'removed', 'cold', 'restored')
TARGET = 'QA Maple'
ACTIVE = 'QA Cedar'
SOUTH = 'QA South'
NORTH = 'QA North'


def nodes(tree, button=None):
    attrs = tree['attributes']
    if attrs.get('type') == 'Button':
        button = attrs
    yield attrs, button
    for child in tree.get('children') or []:
        yield from nodes(child, button)


class AccountLockReturn(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.evidence = json.loads((ROOT / 'account-lock.json').read_bytes())

    def frame(self, name):
        raw = (ROOT / ('dump-' + name + '.json')).read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(), self.evidence['frames'][name]['sha256'])
        tree = json.loads(raw)
        return list(nodes(tree))

    def rows(self, name):
        return [(a['text'], b) for a, b in self.frame(name)
                if a.get('text') and a.get('visible') == 'true']

    def test_return_in_same_process_then_cold_start(self):
        binding = json.loads((ROOT / 'binding.json').read_bytes())
        self.assertTrue(binding['runId'])
        self.assertEqual(self.evidence['runId'], binding['runId'])
        self.assertEqual(self.evidence['hapSha256'], binding['hapSha256'])
        self.assertRegex(self.evidence['hapSha256'], r'^[0-9a-f]{64}$')
        pids = [self.evidence['frames'][name]['pid'] for name in STEPS]
        self.assertTrue(all(type(pid) is int and pid > 0 for pid in pids))
        self.assertEqual(set(pids[:-2]), {pids[0]})
        self.assertNotEqual(pids[-2], pids[0])
        self.assertEqual(pids[-1], pids[-2])

    def test_background_duration(self):
        for clock in ('device', 'host'):
            short = self.evidence['briefSeconds'][clock]
            elapsed = self.evidence['expiredSeconds'][clock]
            self.assertTrue(type(short) in (float, int) and math.isfinite(short) and 0 < short < 900)
            self.assertTrue(math.isfinite(elapsed) and elapsed > 900)

    def test_fresh_consent_names_only_the_selected_account(self):
        for step in ('dialog1', 'dialog2', 'dialog3'):
            with self.subTest(step=step):
                labels = [text for text, _ in self.rows(step)]
                self.assertEqual(labels.count('取消'), 1)
                self.assertEqual(labels.count('确认'), 1)
                messages = [text for text in labels if '仅移除本机登录凭据' in text]
                self.assertEqual(len(messages), 1)
                self.assertEqual(messages[0].splitlines()[0], TARGET + ' · ' + SOUTH)
                self.assertNotIn(ACTIVE, messages[0])
                self.assertNotIn(NORTH, messages[0])

    def test_locked_views_hide_private_content_and_obsolete_actions(self):
        for step in ('expired', 'cold'):
            with self.subTest(step=step):
                labels = {text for text, _ in self.rows(step)}
                self.assertTrue({'应用锁', '输入 PIN', '解锁映屿'} <= labels)
                # Include hidden nodes and accessibility metadata, not just visible text.
                attrs = [a for a, _ in self.frame(step)]
                metadata = json.dumps(attrs, ensure_ascii=False)
                for private in (TARGET, ACTIVE, SOUTH, NORTH, '127.0.0.1', '账户与服务器',
                                '移除账户', '移除服务器', '切换账户', '当前账户', '取消', '确认'):
                    self.assertFalse(private in metadata, 'Private account data or actions in lock layout')
                # The system clock description also uses the verb for switching formats.
                self.assertFalse(any(value.strip() == '切换' for a in attrs
                                     for value in a.values() if isinstance(value, str)))

    def check_accounts(self, step, before):
        rows = self.rows(step)
        labels = [text for text, _ in rows]
        for dismissed in ('确认', '取消', '解锁映屿'):
            self.assertNotIn(dismissed, labels)
        self.assertFalse(any('仅移除本机登录凭据' in text for text in labels))
        self.assertEqual(labels.count('当前账户'), 1)
        cards = [(text, button['description']) for text, button in rows if text in (TARGET, ACTIVE)]
        expected = [(ACTIVE, NORTH)]
        if before:
            expected.insert(0, (TARGET, SOUTH))
        self.assertEqual(cards, expected)
        actions = [button['enabled'] for text, button in rows if text == '移除账户']
        self.assertEqual(actions, ['true', 'false'] if before else ['false'])
        if not before:
            self.assertIn(SOUTH, labels)  # Removing the credential must retain its server.
            self.assertFalse(any(TARGET in text for text in labels))

    def test_background_and_unlock_discard_consent_without_removing_users(self):
        for step in ('brief', 'unlocked'):
            with self.subTest(step=step):
                self.check_accounts(step, before=True)

    def test_only_target_removed_and_current_user_protected_after_restart(self):
        for step in ('removed', 'restored'):
            with self.subTest(step=step):
                self.check_accounts(step, before=False)


if __name__ == '__main__':
    unittest.main()

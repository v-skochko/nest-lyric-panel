"""Cast zone timing: when to show the panel, retry and close it."""
import unittest

from custom_components.nest_lyric_panel import cast_policy as module


class PolicyTest(unittest.TestCase):
    def test_idle_updates_do_not_schedule_closing(self):
        p = module.CastPolicy(('main',))
        p.update_source('main', False, 1)
        self.assertEqual(p.decision(500, True, True), 'idle')

    def test_retry_and_independent_sources(self):
        p = module.CastPolicy(('main', 'extra'))
        p.update_source('main', True, 0)
        self.assertEqual(p.decision(0, False, True), 'cast')
        p.attempted(0)
        self.assertEqual(p.decision(29, False, True), 'waiting_retry')
        self.assertEqual(p.decision(30, False, True), 'cast')
        p.update_source('extra', True, 31)
        p.update_source('main', True, 32)
        self.assertEqual(p.active_source, 'extra')
        p.update_source('extra', False, 33)
        self.assertEqual(p.active_source, 'main')
        self.assertEqual(p.decision(34, True, True), 'showing')
        self.assertEqual(p.decision(34, False, False), 'unavailable')

    def test_stop_only_owned_panel_and_resume(self):
        p = module.CastPolicy(('main',))
        p.update_source('main', True, 1)
        p.update_source('main', False, 10)
        self.assertEqual(p.decision(129, True, True), 'idle')
        self.assertEqual(p.decision(130, False, True), 'idle')
        self.assertEqual(p.decision(130, True, True), 'close')
        p.update_source('main', True, 131)
        self.assertEqual(p.decision(132, True, True), 'showing')

    def test_automatic_showing_off_starts_nothing_but_leaves_a_panel_alone(self):
        p = module.CastPolicy(('main',))
        p.update_source('main', True, 1)
        self.assertEqual(p.decision(2, False, True, auto=False), 'idle')
        self.assertEqual(p.decision(2, True, True, auto=False), 'showing')
        p.show(3)
        self.assertEqual(p.decision(3, False, True, auto=False), 'cast')
        p.update_source('main', False, 10)
        self.assertEqual(p.decision(20, True, True, auto=False), 'showing')
        self.assertEqual(p.decision(130, True, True, auto=False), 'close')
        self.assertFalse(p.manual)

    def test_hidden_until_playback_starts_anew(self):
        p = module.CastPolicy(('main', 'extra'))
        p.update_source('main', True, 1)
        p.hide()
        self.assertEqual(p.decision(2, True, True), 'close')
        self.assertEqual(p.decision(3, False, True), 'idle')
        p.update_source('extra', True, 4)  # another source joins: playback did not start anew
        self.assertEqual(p.decision(5, False, True), 'idle')
        p.update_source('main', False, 6)
        p.update_source('extra', False, 7)
        p.update_source('main', True, 8)
        self.assertEqual(p.decision(9, False, True), 'cast')

    def test_new_playback_starts_without_old_retry_delay(self):
        p = module.CastPolicy(('main',))
        p.update_source('main', True, 1)
        p.attempted(1)
        p.update_source('main', False, 2)
        p.update_source('main', True, 3)
        self.assertEqual(p.decision(3, False, True), 'cast')


if __name__ == '__main__':
    unittest.main()

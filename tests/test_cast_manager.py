"""Exercise Cast orchestration using a fake Home Assistant service registry."""
import asyncio
import importlib.util
import sys
import types
import unittest
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'custom_components/nest_lyric_panel'
for name in ('homeassistant', 'homeassistant.helpers', 'homeassistant.helpers.event', 'fake_nlp'):
    sys.modules[name] = types.ModuleType(name)
sys.modules['fake_nlp'].__path__ = [str(root)]
events = sys.modules['homeassistant.helpers.event']
events.async_track_state_change_event = lambda *args: lambda: None
events.async_track_time_interval = lambda *args: lambda: None
spec = importlib.util.spec_from_file_location('fake_nlp.cast_policy', root / 'cast_policy.py')
policy = importlib.util.module_from_spec(spec); sys.modules[spec.name] = policy; spec.loader.exec_module(policy)
spec = importlib.util.spec_from_file_location('fake_nlp.cast_manager', root / 'cast_manager.py')
manager = importlib.util.module_from_spec(spec); sys.modules[spec.name] = manager; spec.loader.exec_module(manager)

class States:
    def __init__(self): self.values = {}
    def get(self, key): return self.values.get(key)
class State:
    def __init__(self, state, **attrs): self.state = state; self.attributes = attrs
class Services:
    def __init__(self, states): self.calls = []; self.states = states
    async def async_call(self, domain, service, data, blocking=True):
        self.calls.append((domain, service, dict(data)))
        if service == 'volume_mute': self.states.get(data['entity_id']).attributes['is_volume_muted'] = data['is_volume_muted']
class Hass:
    def __init__(self): self.states = States(); self.services = Services(self.states)

class CastTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.h = Hass()
        self.h.states.values['screen'] = State('idle', is_volume_muted=False)
        self.z = manager.CastZone(self.h, {'name':'Kitchen', 'display':'screen', 'primary_player':'music', 'dashboard_path':'lovelace', 'view_path':'nest', 'view_title':'Nest'})

    async def test_cast_and_restore_mute(self):
        self.z.policy.update_source('music', True, 1)
        original = manager.asyncio.sleep
        async def no_sleep(_): pass
        manager.asyncio.sleep = no_sleep
        try: await self.z.evaluate()
        finally: manager.asyncio.sleep = original
        self.assertEqual([(x[0],x[1]) for x in self.h.services.calls], [('media_player','volume_mute'), ('cast','show_lovelace_view'), ('media_player','volume_mute')])
        self.assertFalse(self.h.states.get('screen').attributes['is_volume_muted'])

    async def test_unavailable_source_stops_being_active(self):
        self.z.policy.update_source('music', True, 1)
        event = types.SimpleNamespace(data={'entity_id':'music', 'new_state':State('unavailable')})
        await self.z.changed(event)
        self.assertIsNone(self.z.policy.active_source)
        self.assertIsNotNone(self.z.policy.stopped_at)

    async def test_never_casts_before_mute_is_confirmed(self):
        self.z.policy.update_source('music', True, 1)
        async def call(domain, service, data, blocking=True):
            self.h.services.calls.append((domain, service, dict(data)))
        self.h.services.async_call = call
        original = manager.asyncio.sleep
        async def no_sleep(_): pass
        manager.asyncio.sleep = no_sleep
        try: await self.z.evaluate()
        finally: manager.asyncio.sleep = original
        self.assertEqual(self.z.reason, 'mute_unconfirmed')
        self.assertFalse(any(call[0] == 'cast' for call in self.h.services.calls))

    async def test_failure_reason_survives_retry_wait(self):
        self.h.states.values['screen'] = State('idle')
        self.z.policy.update_source('music', True, 1)
        await self.z.evaluate()
        self.assertEqual(self.z.reason, 'mute_unconfirmed')
        await self.z.evaluate()
        self.assertEqual(self.z.status, 'waiting_retry')
        self.assertEqual(self.z.reason, 'mute_unconfirmed')

    async def test_unconfirmed_cast_is_reported(self):
        self.z.config['mute_before_cast'] = False
        self.z.policy.update_source('music', True, 1)
        original = manager.asyncio.sleep
        async def no_sleep(_): pass
        manager.asyncio.sleep = no_sleep
        try: await self.z.evaluate()
        finally: manager.asyncio.sleep = original
        self.assertEqual(self.z.reason, 'cast_not_confirmed')
        await self.z.evaluate()
        self.assertEqual(self.z.reason, 'cast_not_confirmed')

    async def test_stale_queue_cannot_override_speaker_track(self):
        self.z = manager.CastZone(self.h, {'name':'Kitchen', 'display':'screen', 'primary_player':'ma', 'additional_players':['wiim', 'cast'], 'control_player':'wiim', 'dashboard_path':'lovelace', 'view_path':'nest', 'view_title':'Nest'})
        self.h.states.values.update({
            'ma': State('playing', media_title='Old', media_artist='Other'),
            'wiim': State('playing', media_title='Current', media_artist='Artist'),
            'cast': State('playing', media_title='Current', media_artist='Artist'),
        })
        self.z.policy.update_source('wiim', True, 1)
        self.z.policy.update_source('cast', True, 2)
        self.z.policy.update_source('ma', True, 3)
        self.assertEqual(self.z.policy.active_source, 'ma')
        self.assertEqual(self.z.active_source, 'cast')
        self.h.states.values['wiim'].attributes.update(media_title='Old', media_artist='Other')
        self.assertEqual(self.z.active_source, 'ma')

    async def test_pause_does_not_switch_to_stale_playing_queue(self):
        self.z = manager.CastZone(self.h, {'name':'Kitchen', 'display':'screen', 'primary_player':'ma', 'additional_players':['cast'], 'control_player':'wiim', 'dashboard_path':'lovelace', 'view_path':'nest', 'view_title':'Nest'})
        self.h.states.values.update({'ma': State('playing', media_title='Old', media_artist='Other'), 'cast': State('playing', media_title='Current', media_artist='Artist'), 'wiim': State('playing', media_title='Current', media_artist='Artist')})
        self.z.policy.update_source('ma', True, 1)
        self.z.policy.update_source('cast', True, 2)
        self.assertEqual(self.z.active_source, 'cast')
        self.h.states.values['wiim'].state = 'paused'
        self.h.states.values['cast'].state = 'paused'
        self.z.policy.update_source('cast', False, 3)
        self.assertEqual(self.z.active_source, 'cast')

    async def test_paused_session_without_control_ignores_older_playing_source(self):
        self.z = manager.CastZone(self.h, {'name':'Kitchen', 'display':'screen', 'primary_player':'ma', 'additional_players':['cast'], 'dashboard_path':'lovelace', 'view_path':'nest', 'view_title':'Nest'})
        self.h.states.values.update({'ma': State('playing'), 'cast': State('playing')})
        now = manager.time.monotonic()
        self.z.policy.update_source('ma', True, now - 2)
        self.z.policy.update_source('cast', True, now - 1)
        self.assertEqual(self.z.active_source, 'cast')
        self.h.states.values['cast'].state = 'paused'
        self.z.policy.update_source('cast', False, now)
        self.assertEqual(self.z.active_source, 'cast')
        self.z.policy.update_source('ma', False, now + 1)
        self.z.policy.update_source('ma', True, now + 2)
        self.assertEqual(self.z.active_source, 'ma')

    async def test_missing_hardware_metadata_never_falls_back_to_stale_queue(self):
        self.z = manager.CastZone(self.h, {'name':'Kitchen', 'display':'screen', 'primary_player':'ma', 'additional_players':['cast'], 'control_player':'wiim', 'dashboard_path':'lovelace', 'view_path':'nest', 'view_title':'Nest'})
        self.h.states.values.update({'ma': State('playing', media_title='Old', media_artist='Other'), 'cast': State('playing', media_title='Current', media_artist='Artist'), 'wiim': State('playing', media_title='Current', media_artist='Artist')})
        self.z.policy.update_source('ma', True, 1)
        self.z.policy.update_source('cast', True, 2)
        self.assertEqual(self.z.active_source, 'cast')
        self.h.states.values['wiim'] = State('playing')
        self.assertEqual(self.z.active_source, 'cast')
        self.z.last_confirmed_at -= 9
        self.assertIsNone(self.z.active_source)

    async def test_sleeping_screen_without_mute_state_can_cast(self):
        self.h.states.values['screen'] = State('off')
        self.z.policy.update_source('music', True, 1)
        original = manager.asyncio.sleep
        async def no_sleep(_): pass
        manager.asyncio.sleep = no_sleep
        try: await self.z.evaluate()
        finally: manager.asyncio.sleep = original
        self.assertEqual([call[1] for call in self.h.services.calls], ['show_lovelace_view'])

    async def test_buffering_keeps_active_source(self):
        self.z = manager.CastZone(self.h, {'name':'Kitchen', 'display':'screen', 'primary_player':'old', 'additional_players':['youtube'], 'dashboard_path':'lovelace', 'view_path':'nest', 'view_title':'Nest'})
        self.z.policy.update_source('old', True, 1)
        self.z.policy.update_source('youtube', True, 2)
        self.z.config['enabled'] = False
        await self.z.changed(types.SimpleNamespace(data={'entity_id':'youtube', 'new_state':State('buffering')}))
        self.assertEqual(self.z.policy.active_source, 'youtube')
        await self.z.changed(types.SimpleNamespace(data={'entity_id':'youtube', 'new_state':State('playing')}))
        self.assertEqual(self.z.policy.active_source, 'youtube')

    async def test_can_cast_without_muting(self):
        self.z.config['mute_before_cast'] = False
        self.z.policy.update_source('music', True, 1)
        original = manager.asyncio.sleep
        async def no_sleep(_): pass
        manager.asyncio.sleep = no_sleep
        try: await self.z.evaluate()
        finally: manager.asyncio.sleep = original
        self.assertEqual([call[1] for call in self.h.services.calls], ['show_lovelace_view'])

    async def test_never_closes_other_app(self):
        self.h.states.values['screen'] = State('playing', app_id='other', media_title='Video')
        self.z.policy.update_source('music', True, 1); self.z.policy.update_source('music', False, 2)
        self.z.policy.stopped_at = manager.time.monotonic() - 121
        await self.z.evaluate()
        self.assertEqual(self.h.services.calls, [])

    async def test_different_dashboard_with_same_view_is_not_closed(self):
        self.z.config['dashboard_title'] = 'Music'
        self.h.states.values['screen'] = State('playing', app_id=manager.APP_ID, media_title='Other: Nest')
        self.z.policy.update_source('music', True, 1); self.z.policy.update_source('music', False, 2)
        self.z.policy.stopped_at = manager.time.monotonic() - 121
        await self.z.evaluate()
        self.assertEqual(self.h.services.calls, [])

    async def test_close_only_owned_view(self):
        self.h.states.values['screen'] = State('playing', app_id=manager.APP_ID, media_title='Home Assistant: Nest')
        self.z.policy.update_source('music', True, 1); self.z.policy.update_source('music', False, 2)
        self.z.policy.stopped_at = manager.time.monotonic() - 121
        await self.z.evaluate()
        self.assertEqual(self.h.services.calls[0][1], 'turn_off')

if __name__ == '__main__': unittest.main()

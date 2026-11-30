"""Background translation: priorities, batches, the shared cache and failures."""
import asyncio

from custom_components.nest_lyric_panel.translation import PRIORITY_CURRENT, PRIORITY_NEXT, TranslationService

URL = "http://translator.test/translate"
LINES = ["line one", "line two", "", "line three", "line two", "line four", "line five", "line six"]


class Translator:
    """A scripted endpoint that records every batch it receives."""

    def __init__(self, delay=0.005):
        self.batches = []
        self.delay = delay
        self.failures = 0
        self.url = URL
        self.ttl = 3600.0

    async def post(self, url, lines):
        self.batches.append(list(lines))
        await asyncio.sleep(self.delay)
        if self.failures:
            self.failures -= 1
            raise ConnectionError("translator is down")
        return [f"uk:{line}" for line in lines]

    def service(self, **options):
        return TranslationService(self.post, lambda: self.url, lambda: self.ttl, retry_seconds=0.01, **options)


async def finished(service, key, timeout=2.0):
    for _ in range(int(timeout / 0.01)):
        if service.state(key) in ("ready", "error"):
            return service.state(key)
        await asyncio.sleep(0.01)
    raise AssertionError(f"translation of {key} did not finish: {service.info()}")


async def test_lines_start_at_the_sung_line_and_the_first_request_is_a_single_line():
    translator = Translator()
    service = translator.service()
    progress = []
    service.add_listener(lambda key, indexes, state: progress.append((key, indexes, state)))
    assert service.request("a", LINES, PRIORITY_CURRENT, lambda: 3) == "pending"
    assert await finished(service, "a") == "ready"
    assert translator.batches == [["line three"], ["line two", "line four", "line five", "line six"], ["line one"]]
    assert service.translated("a") == {0: "uk:line one", 1: "uk:line two", 3: "uk:line three", 4: "uk:line two", 5: "uk:line four", 6: "uk:line five", 7: "uk:line six"}
    assert progress[0] == ("a", [3], "pending")
    assert progress[1] == ("a", [1, 4, 5, 6, 7], "pending"), "a repeated line is reported for every place it occurs"
    assert progress[-1] == ("a", [0], "ready")
    service.stop()


async def test_the_current_track_overtakes_one_prepared_in_advance():
    translator = Translator(delay=0.04)
    service = translator.service(batch_size=2)
    service.request("next", ["n1", "n2", "n3", "n4", "n5", "n6"], PRIORITY_NEXT)
    await asyncio.sleep(0.01)  # the first "next" batch is in flight
    service.request("current", ["c1", "c2", "c3"], PRIORITY_CURRENT)
    assert await finished(service, "current") == "ready"
    assert await finished(service, "next") == "ready"
    assert translator.batches[0] == ["n1", "n2"]
    assert translator.batches[1:3] == [["c1"], ["c2", "c3"]], "the current track goes first as soon as the running request ends"
    assert translator.batches[3:] == [["n3", "n4"], ["n5", "n6"]]
    service.stop()


async def test_translated_lines_are_shared_between_tracks_and_expire():
    translator = Translator()
    service = translator.service()
    service.request("a", ["shared line", "only in a"], PRIORITY_CURRENT)
    await finished(service, "a")
    count = len(translator.batches)
    assert service.request("b", ["shared line"], PRIORITY_CURRENT) == "ready", "nothing to send"
    assert service.translated("b") == {0: "uk:shared line"}
    assert len(translator.batches) == count
    translator.ttl = 0.0
    assert service.request("c", ["shared line"], PRIORITY_CURRENT) == "pending", "an expired line is translated again"
    await finished(service, "c")
    service.stop()


async def test_a_failing_endpoint_is_retried_then_reported_and_a_new_request_tries_again():
    translator = Translator()
    translator.failures = 3
    service = translator.service()
    progress = []
    service.add_listener(lambda key, indexes, state: progress.append((indexes, state)))
    service.request("a", ["line one", "line two"], PRIORITY_CURRENT)
    assert await finished(service, "a") == "error"
    assert len(translator.batches) == 3 and progress == [([], "error")]
    assert service.request("a", ["line one", "line two"], PRIORITY_CURRENT) == "pending"
    assert await finished(service, "a") == "ready"
    assert service.translated("a") == {0: "uk:line one", 1: "uk:line two"}
    service.stop()


async def test_one_failure_is_survived_without_reporting_an_error():
    translator = Translator()
    translator.failures = 1
    service = translator.service()
    service.request("a", ["line one"], PRIORITY_CURRENT)
    assert await finished(service, "a") == "ready"
    assert translator.batches == [["line one"], ["line one"]]
    service.stop()


async def test_a_malformed_answer_counts_as_a_failure():
    async def post(url, lines):
        return ["only one"] * (len(lines) + 1)

    service = TranslationService(post, lambda: URL, lambda: 3600.0, retry_seconds=0.005)
    service.request("a", ["line one"], PRIORITY_CURRENT)
    assert await finished(service, "a") == "error"
    service.stop()


async def test_without_an_endpoint_translation_is_off():
    translator = Translator()
    translator.url = ""
    service = translator.service()
    assert not service.enabled
    assert service.request("a", ["line one"], PRIORITY_CURRENT) == "off"
    assert service.state("a") == "off" and service.translated("a") == {}
    assert translator.batches == []


async def test_a_released_track_keeps_its_lines_in_the_cache_only():
    translator = Translator(delay=0.02)
    service = translator.service()
    service.request("a", ["line one"], PRIORITY_CURRENT)
    await asyncio.sleep(0.005)
    service.release("a")
    await asyncio.sleep(0.05)
    assert service.state("a") == "off"
    assert service.request("b", ["line one"], PRIORITY_CURRENT) == "ready"
    service.clear()
    assert service.request("c", ["line one"], PRIORITY_CURRENT) == "pending", "clear() forgets the cache, e.g. after the endpoint changed"
    await finished(service, "c")
    service.stop()

from pathlib import Path
from types import SimpleNamespace
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from media_stream import telegram_range


class MediaStreamTests(unittest.IsolatedAsyncioTestCase):
    async def test_overlapping_and_unaligned_ranges_keep_every_cached_block_correct(self):
        source = bytes(range(32))
        blocks = {}
        fetched = []

        class Download:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                pass

            async def __anext__(self):
                return source[self.offset:self.offset + 8]

        def download(document, offset, request_size, limit, dc_id):
            self.assertEqual(limit, 1)
            fetched.append(offset)
            stream = Download()
            stream.offset = offset
            return stream

        async def get(key):
            return blocks.get(key)

        async def put(key, value):
            blocks[key] = value

        client = SimpleNamespace(iter_download=download)
        cache = SimpleNamespace(get=get, put=put)
        document = SimpleNamespace(size=len(source))
        async def read(start, length):
            return b''.join([chunk async for chunk in telegram_range(client, document, 'channel', 1, start, length, cache, 8)])
        self.assertEqual(await read(3, 21), source[3:24])
        self.assertEqual(await read(0, 16), source[:16])
        self.assertEqual(await read(15, 17), source[15:])
        self.assertEqual(fetched, [0, 8, 16, 24])

"""Read exact HTTP ranges while caching individual Telegram blocks by their offsets."""
import asyncio


async def telegram_range(client, document, chat_id, message_id, start, length, cache, block_size):
    sent = 0
    while sent < length:
        position = start + sent
        aligned = position // block_size * block_size
        skip = position - aligned
        key = (str(chat_id), message_id, aligned)
        block = await cache.get(key)
        expected_size = min(block_size, document.size - aligned)
        if block is None:
            for attempt in range(3):
                try:
                    async with client.iter_download(document, offset=aligned, request_size=block_size,
                                                    limit=1, dc_id=getattr(document, 'dc_id', None)) as download:
                        block = await download.__anext__()
                    block = bytes(block)
                    if len(block) != expected_size:
                        raise IOError('Telegram returned an incomplete media block')
                    await cache.put(key, block)
                    break
                except Exception:
                    if attempt == 2:
                        raise
                    await asyncio.sleep(0.1)
        chunk = block[skip:skip + length - sent]
        if not chunk:
            raise IOError('Telegram range ended before the advertised Content-Length')
        sent += len(chunk)
        yield chunk

"""Read exact HTTP ranges while caching individual Telegram blocks by their offsets."""
import asyncio
import re


def video_range(header, size):
    """Return inclusive bounds or raise ValueError for an unsatisfiable single range."""
    if not header:
        return 0, size - 1
    match = re.fullmatch(r'bytes=(\d*)-(\d*)', header.strip())
    if not match or not any(match.groups()) or size <= 0:
        raise ValueError('Invalid byte range')
    first, last = match.groups()
    if not first:
        length = int(last)
        if length <= 0:
            raise ValueError('Empty suffix')
        return max(0, size - length), size - 1
    start = int(first)
    end = min(int(last), size - 1) if last else size - 1
    if start > end:
        raise ValueError('Unsatisfiable byte range')
    return start, end


async def telegram_range(client, document, chat_id, message_id, start, length, cache, block_size):
    sent = 0
    while sent < length:
        position = start + sent
        aligned = position // block_size * block_size
        skip = position - aligned
        key = (str(chat_id), message_id, getattr(document, 'id', None), aligned)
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

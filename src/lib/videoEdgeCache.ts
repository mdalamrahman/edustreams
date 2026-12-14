const blockSize = 512 * 1024;
const encoder = new TextEncoder();
type WaitUntil = (work: Promise<unknown>) => void;
declare const FixedLengthStream: {
  new(byteLength: number): TransformStream<Uint8Array, Uint8Array>;
};

async function validTicket(url: URL, secret: string) {
  const expires = url.searchParams.get('expires') || '';
  const signature = url.searchParams.get('signature') || '';
  const remaining = Number(expires) - Date.now() / 1000;
  if (!/^\d+$/.test(expires) || !/^[a-f0-9]{64}$/.test(signature) || remaining <= 0 || remaining > 3600) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Uint8Array.from(signature.match(/../g)!, hex => Number.parseInt(hex, 16));
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode(`${url.pathname}:${expires}`));
}

function byteRange(response: Response) {
  const match = response.headers.get('Content-Range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  return response.status === 206 && match ? match.slice(1).map(Number) : [];
}

export async function serveCachedVideo(
  request: Request, target: URL, secret: string, openCache: () => Promise<Cache>, waitUntil: WaitUntil,
): Promise<Response | undefined> {
  if (request.method !== 'GET' || !/^\/stream\/-?\d+\/\d+$/.test(target.pathname)) return;
  const match = request.headers.get('Range')?.match(/^bytes=(\d+)-(\d*)$/);
  if (!match || request.headers.has('If-Range')) return;
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : Number.MAX_SAFE_INTEGER;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || requestedEnd < start) return;

  const headers = new Headers({
    'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  });
  if (!await validTicket(target, secret)) return new Response('Video session expired', { status: 401, headers });

  const offset = Math.floor(start / blockSize) * blockSize;
  const blockEnd = offset + blockSize - 1;
  if (!Number.isSafeInteger(blockEnd)) return;
  const key = new URL(request.url);
  key.pathname = `/video-cache/v1${target.pathname}/${offset}`;
  key.search = '';
  const cache = await openCache().catch(() => undefined);
  const cached = await cache?.match(key.href).catch(() => undefined);
  const controller = new AbortController();
  const upstream = (from: number, to: number, timeout?: number) => fetch(target, {
    headers: { Range: `bytes=${from}-${to}` },
    redirect: 'manual',
    signal: timeout ? AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]) : controller.signal,
  });

  let block: ArrayBuffer;
  let fileSize: number;
  let contentType: string;
  if (cached) {
    block = await cached.arrayBuffer();
    fileSize = Number(cached.headers.get('X-Video-Size'));
    contentType = cached.headers.get('Content-Type') || 'video/mp4';
  } else {
    const response = await upstream(offset, blockEnd, 20_000);
    if (response.status >= 400 && response.status !== 416) {
      await response.body?.cancel();
      return new Response('Video source unavailable', { status: response.status, headers });
    }
    const [first, last, total] = byteRange(response);
    if (first !== offset || last !== Math.min(blockEnd, total - 1)) {
      await response.body?.cancel();
      return; // Preserve the origin's response for missing media and older origin deployments.
    }
    block = await response.arrayBuffer();
    fileSize = total;
    contentType = response.headers.get('Content-Type') || 'video/mp4';
    if (block.byteLength !== last - first + 1) throw new Error('Incomplete video block');
    if (cache) {
      waitUntil(cache.put(key.href, new Response(block, {
        headers: { 'Cache-Control': 'public, max-age=3600', 'Content-Type': contentType, 'X-Video-Size': String(fileSize) },
      })).catch(() => {}));
    }
  }

  if (start >= fileSize) {
    headers.set('Content-Range', `bytes */${fileSize}`);
    return new Response(null, { status: 416, headers });
  }
  const end = Math.min(requestedEnd, fileSize - 1);
  const prefix = new Uint8Array(block, start - offset, Math.min(end, blockEnd) - start + 1);
  const next = start + prefix.byteLength;
  headers.set('Content-Type', /^video\/[\w.+-]+$/i.test(contentType) ? contentType : 'application/octet-stream');
  headers.set('Content-Range', `bytes ${start}-${end}/${fileSize}`);
  headers.set('Content-Length', String(end - start + 1));
  headers.set('X-SDETube-Video-Cache', cached ? 'HIT' : 'MISS');
  if (next > end) return new Response(prefix, { status: 206, headers });

  // Stream the rest directly. This keeps memory and origin requests bounded for long videos.
  let sentPrefix = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async pull(output) {
      if (!sentPrefix) {
        sentPrefix = true;
        output.enqueue(prefix);
        return;
      }
      if (!reader) {
        const response = await upstream(next, end);
        const [first, last, total] = byteRange(response);
        if (!response.body || first !== next || last !== end || total !== fileSize) {
          await response.body?.cancel();
          throw new Error('Video source returned an unexpected range');
        }
        reader = response.body.getReader();
      }
      const result = await reader.read();
      if (result.done) output.close();
      else output.enqueue(result.value);
    },
    cancel() {
      controller.abort();
      return reader?.cancel();
    },
  });
  // Workers derive Content-Length from the stream type rather than the header.
  if (typeof FixedLengthStream !== 'undefined') {
    const fixed = new FixedLengthStream(end - start + 1);
    void stream.pipeTo(fixed.writable).catch(() => controller.abort());
    return new Response(fixed.readable, { status: 206, headers });
  }
  return new Response(stream, { status: 206, headers });
}

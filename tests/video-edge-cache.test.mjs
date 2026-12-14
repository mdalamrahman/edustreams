import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { serveCachedVideo } from '../src/lib/videoEdgeCache.ts';

test('Cloudflare reuses a video block across session tickets and preserves exact range bytes', async (t) => {
  const secret = 'edge-test-signing-key-for-fixtures-only';
  const path = '/stream/-10042/6006';
  const blockSize = 512 * 1024;
  const file = Uint8Array.from({ length: blockSize + 12 }, (_, i) => i % 251);
  const cache = new Map();
  const fetches = [];
  const deferred = [];
  const openCache = async () => ({
    match: async key => cache.get(key)?.clone(),
    put: async (key, response) => {
      assert.equal(response.status, 200);
      assert.ok(!key.includes('?'));
      cache.set(key, response);
    },
  });
  t.mock.method(globalThis, 'fetch', async (_url, { headers }) => {
    const range = headers.Range;
    fetches.push(range);
    const [, from, to] = range.match(/^bytes=(\d+)-(\d+)$/);
    const end = Math.min(Number(to), file.length - 1);
    return new Response(file.slice(Number(from), end + 1), { status: 206, headers: {
      'Content-Type': 'video/mp4', 'Content-Range': `bytes ${from}-${end}/${file.length}`,
    } });
  });
  const requestRange = (range, lifetime, valid = true) => {
    const expires = Math.floor(Date.now() / 1000) + lifetime;
    const signature = valid ? createHmac('sha256', secret).update(`${path}:${expires}`).digest('hex') : 'a'.repeat(64);
    const target = new URL(`https://origin.example${path}?expires=${expires}&signature=${signature}`);
    const request = new Request('https://student.example/api/video/-10042/6006', { headers: { Range: range } });
    return serveCachedVideo(request, target, secret, openCache, promise => deferred.push(promise));
  };

  const first = await requestRange('bytes=20-40', 100);
  assert.equal(first.headers.get('X-SDETube-Video-Cache'), 'MISS');
  assert.equal(first.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(new Uint8Array(await first.arrayBuffer()), file.slice(20, 41));
  await Promise.all(deferred);

  const seek = await requestRange(`bytes=${blockSize - 4}-`, 200);
  assert.equal(seek.status, 206);
  assert.equal(seek.headers.get('X-SDETube-Video-Cache'), 'HIT');
  assert.equal(seek.headers.get('Content-Range'), `bytes ${blockSize - 4}-${file.length - 1}/${file.length}`);
  assert.deepEqual(new Uint8Array(await seek.arrayBuffer()), file.slice(blockSize - 4));

  assert.equal((await requestRange('bytes=20-40', -10)).status, 401);
  assert.equal((await requestRange('bytes=20-40', 100, false)).status, 401);
  assert.deepEqual(fetches, [`bytes=0-${blockSize - 1}`, `bytes=${blockSize}-${file.length - 1}`]);
});

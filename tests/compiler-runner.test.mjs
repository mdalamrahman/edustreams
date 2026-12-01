import assert from 'node:assert/strict';
import test from 'node:test';

process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'test-public-key';
process.env.VITE_BACKEND_URL = 'https://backend.example.com';
globalThis.window = { location: { origin: 'https://student.example.com' } };
let backendStatus = 200;
let backendResult = { stdout: '0', stderr: '', exitCode: 0, execution_time: null, memory: null, status: 'Accepted' };
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url.includes('ce.judge0.com')) return new Response('Origin DNS error', { status: 530 });
  assert.equal(request.url, 'https://backend.example.com/api/compile');
  assert.equal(request.headers.get('Authorization'), 'Bearer student-session');
  return Response.json(backendResult, { status: backendStatus });
};
const { setSessionTokenProvider } = await import('../src/lib/apiFetch.ts');
setSessionTokenProvider(async () => 'student-session');
const { executeCode } = await import('../src/lib/compiler.ts');

test('compiler uses authenticated backend when Judge0 is offline and preserves zero output', async () => {
  const result = await executeCode('class Solution { public: int strStr(string h, string n) { return h.find(n); } };', 'cpp', 'haystack = "sadbutsad", needle = "sad"');
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.stdout, '0');
  assert.equal(result.execution_time_ms, null);
  assert.equal(result.memory_used_kb, null);
});

test('compiler outage stays unavailable and never records a successful execution', async () => {
  backendStatus = 503;
  backendResult = { stderr: 'Both compiler services are unavailable', runnerUnavailable: true };
  const result = await executeCode('code', 'cpp');
  assert.equal(result.status, 'ERROR');
  assert.equal(result.runnerUnavailable, true);
  assert.equal(result.stderr, backendResult.stderr);
});

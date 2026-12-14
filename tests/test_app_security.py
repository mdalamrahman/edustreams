"""Real app smoke tests: isolated storage, no lifespan jobs, no external requests."""
from contextlib import closing
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))


@unittest.skipUnless(importlib.util.find_spec('telethon'), 'Install backend requirements to run full-app tests')
class AppSecurityTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.env = patch.dict(os.environ, {'MEDIA_STORAGE_DIR': cls.temp.name,
            'SQLITE_DB_PATH': str(Path(cls.temp.name) / 'test.db'), 'LOAD_LOCAL_ENV': '0',
            'SUPABASE_URL': '', 'SUPABASE_SERVICE_ROLE_KEY': '', 'SUPABASE_ANON_KEY': '',
            'GROQ_API_KEY': '', 'MISTRAL_API_KEY': '', 'TELEGRAM_BOT_TOKEN': '',
            'UPSTASH_REDIS_REST_URL': '', 'UPSTASH_REDIS_REST_TOKEN': ''})
        cls.env.start()
        import security
        async def verify(token):
            if token == 'student': return {'id': 'student-id', 'email': 'student@example.com', 'app_metadata': {}}
            if token == 'admin': return {'id': 'admin-id', 'email': 'admin@example.com', 'app_metadata': {'role': 'admin'}}
            return None
        cls.verifier = patch.object(security, 'verify_user', verify)
        cls.verifier.start()
        cls.network = patch('requests.sessions.Session.request', side_effect=RuntimeError('External network disabled in tests'))
        cls.network.start()
        import main
        cls.main = main
        cls.original_cloud_save = staticmethod(main.save_wallet_to_cloud)
        cls.cloud_save = patch.object(main, 'save_wallet_to_cloud', lambda wallet: None)
        cls.cloud_load = patch.object(main, 'load_wallet_from_cloud', lambda email: None)
        cls.cloud_save.start()
        cls.cloud_load.start()

    @classmethod
    def tearDownClass(cls):
        cls.cloud_load.stop()
        cls.cloud_save.stop()
        cls.network.stop()
        cls.verifier.stop()
        cls.env.stop()
        cls.temp.cleanup()

    async def asyncSetUp(self):
        import httpx
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.main.app), base_url='http://test')

    async def asyncTearDown(self):
        await self.client.aclose()

    async def test_health_and_protected_admin_routes(self):
        self.assertEqual((await self.client.get('/api/health')).status_code, 200)
        self.assertEqual((await self.client.post('/api/billing/admin/adjust', json={})).status_code, 401)
        self.assertEqual((await self.client.post('/api/billing/admin/adjust', json={}, headers={'Authorization': 'Bearer student'})).status_code, 403)

    async def test_lecture_notes_retry_reuses_transcript_and_replaces_legacy_placeholder(self):
        student = {'Authorization': 'Bearer student'}
        path = '/api/transcript/ch-sd-02/6006'
        key = 'ch-sd-02_6006'
        transcript = 'A factory method lets subclasses decide which product to create. ' * 4
        notes = '# Factory Method\n\n' + transcript
        legacy = {'transcript': transcript, 'notes': '# Factory Method\n\nStudy notes based on lecture transcript.'}
        main = self.main
        self.assertEqual((await self.client.get(path)).status_code, 401)
        self.assertEqual((await self.client.post(path + '/retry?force=true', headers=student)).status_code, 403)
        self.addCleanup(main.active_transcription_jobs.pop, key, None)
        with patch.object(main, 'load_lecture_artifacts', return_value=legacy), patch.object(
            main, 'generate_all_ai_artifacts_from_transcript', side_effect=[RuntimeError('provider busy'), {'notes': notes}]
        ) as generate, patch.object(main, 'sync_artifacts_to_supabase') as save:
            response = await self.client.get(path, headers=student)
            self.assertEqual(response.json()['status'], 'processing')
            if task := main.active_background_tasks.get(key):
                await task
            failed = await self.client.get(path, headers=student)
            self.assertEqual(failed.json()['status'], 'error')
            self.assertEqual(generate.call_count, 1)
            save.assert_not_called()
            await self.client.post(path + '/retry', headers=student)
            if task := main.active_background_tasks.get(key):
                await task
            completed = await self.client.get('/api/artifacts/ch-sd-02/6006', headers=student)
            self.assertEqual(completed.json()['status'], 'completed')
            self.assertEqual(completed.json()['notes'], notes)
            self.assertEqual(generate.call_args.args[0], transcript)
            save.assert_called_once()

    async def test_signed_origin_serves_full_and_seek_ranges_with_private_headers(self):
        channel, message = -1004329144420, 999999
        payload = bytes(range(32))
        path = f'/stream/{channel}/{message}'
        video = Path(self.temp.name) / f'video_{channel}_{message}.mp4'
        video.write_bytes(payload)
        self.addCleanup(video.unlink, missing_ok=True)
        with patch.dict(os.environ, {'MEDIA_SIGNING_KEY': 'test-signing-key-for-video-fixtures'}):
            ticket = await self.client.post('/api/media/ticket', json={'path': path},
                                            headers={'Authorization': 'Bearer student'})
            params = {key: ticket.json()[key] for key in ('signature', 'expires')}
            full = await self.client.get(path, params=params)
            self.assertEqual((full.status_code, full.content), (200, payload))
            for header, data in [('bytes=3-', payload[3:]), ('bytes=-5', payload[-5:]), ('bytes=4-9', payload[4:10])]:
                ranged = await self.client.get(path, params=params, headers={'Range': header})
                self.assertEqual((ranged.status_code, ranged.content), (206, data))
                self.assertEqual(ranged.headers['Cache-Control'], 'private, no-store')
            invalid = await self.client.get(path, params=params, headers={'Range': 'bytes=32-'})
            self.assertEqual(invalid.status_code, 416)
            self.assertEqual(invalid.headers['Content-Range'], 'bytes */32')

    async def test_admin_bounty_review_credits_once_and_ignores_client_identity(self):
        import asyncio
        import sqlite3

        student = {'Authorization': 'Bearer student'}
        admin = {'Authorization': 'Bearer admin'}
        payload = {'slug': 'bounty-test', 'problemTitle': 'Bounty test', 'issueType': 'testcase',
                   'language': 'python', 'note': 'The published expectation disagrees with the example.',
                   'testInput': 'nums = [1, 2]', 'requestId': 'app-report-1',
                   'status': 'approved', 'rewardedAmount': 100}
        self.assertEqual((await self.client.get('/api/admin/bounties')).status_code, 401)
        self.assertEqual((await self.client.get('/api/admin/bounties', headers=student)).status_code, 403)
        spoof = await self.client.post('/api/problem-reports', headers=student, json={**payload, 'userEmail': 'another@example.com'})
        self.assertEqual(spoof.status_code, 403)
        first = await self.client.post('/api/problem-reports', headers=student, json=payload)
        self.assertEqual(first.status_code, 201, first.text)
        replay = await self.client.post('/api/problem-reports', headers=student, json=payload)
        self.assertEqual(first.json(), replay.json())
        self.assertEqual(first.json()['status'], 'pending')
        queue = await self.client.get('/api/admin/bounties', headers=admin)
        [pending] = queue.json()['reports']
        self.assertEqual(pending['userEmail'], 'student@example.com')
        self.assertEqual(pending['rewardedAmount'], 0)
        endpoint = '/api/admin/bounties/' + pending['id'] + '/review'
        decision = {'decision': 'approve', 'note': 'Reproduced against the canonical example.'}
        self.assertEqual((await self.client.post(endpoint, headers=student, json=decision)).status_code, 403)
        self.assertEqual((await self.client.post(endpoint, headers=admin, json={**decision, 'note': ' '})).status_code, 422)
        results = await asyncio.gather(*(self.client.post(endpoint, headers=admin, json=decision) for _ in range(2)))
        for result in results:
            self.assertEqual(result.status_code, 200, result.text)
            self.assertEqual(result.json()['report']['rewardedAmount'], 1)
        report, repeated = (result.json()['report'] for result in results)
        self.assertEqual(report['transactionId'], repeated['transactionId'])

        duplicate = await self.client.post('/api/problem-reports', headers=student, json={
            **payload, 'testInput': 'nums=[1,2]', 'requestId': 'app-report-2'})
        resolution = await self.client.post('/api/admin/bounties/' + duplicate.json()['id'] + '/review', headers=admin, json=decision)
        self.assertEqual(resolution.json()['report']['status'], 'duplicate')
        with closing(sqlite3.connect(self.main.SQLITE_DB_PATH)) as ledger:
            self.assertEqual(ledger.execute('SELECT amount FROM billing_transactions WHERE id = ? AND user_email = ?',
                                            (report['transactionId'], 'student@example.com')).fetchone(), (1,))

        with patch.object(self.main.r2_storage, 'fetch_json', return_value=[{'id': 'legacy-rep', 'status': 'open'}]):
            archive = await self.client.get('/api/admin/bounties?status=legacy', headers=admin)
        self.assertEqual(archive.json()['reports'], [
            {'id': 'legacy-rep', 'status': 'legacy', 'archivedStatus': 'open', 'rewardedAmount': 0}])
        legacy_credit = await self.client.post('/api/admin/bounties/legacy-rep/review', headers=admin, json=decision)
        self.assertEqual(legacy_credit.status_code, 404)

    async def test_routes_have_no_shadowed_method_path_pairs(self):
        import re
        seen = set()
        for route in self.main.app.routes:
            for method in getattr(route, 'methods', []):
                key = (method, re.sub(r'\{[^}]+\}', '{}', route.path))
                self.assertNotIn(key, seen, f'Shadowed route: {key}')
                seen.add(key)

    async def test_hidden_grading_and_publication_access(self):
        payload = {'language': 'python', 'code': 'def solve(): return 42'}
        self.assertEqual((await self.client.post('/api/problem/example/grade', json=payload)).status_code, 401)
        headers = {'Authorization': 'Bearer student'}
        self.assertEqual((await self.client.post('/api/admin/problems/example/hidden-suite', headers=headers, json={})).status_code, 403)
        self.assertEqual((await self.client.post('/api/admin/problems/example/hidden-candidates', headers=headers, json={})).status_code, 403)
        with patch.object(self.main, 'load_hidden_suite', return_value=None):
            res = await self.client.post('/api/problem/example/grade', headers=headers, json=payload)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {'verdict': 'hidden_unavailable', 'passedCount': 0, 'totalCount': 0, 'measurements': []})

    async def test_hidden_candidates_use_upstream_statement_when_storage_is_empty(self):
        from fastapi.responses import JSONResponse
        from unittest.mock import Mock

        provider = Mock()
        provider.json.return_value = {'choices': [{'message': {'content': '{"inputs":["[1]","[2]","[2]"]}'}}]}
        upstream = JSONResponse({'data': {'question': {'content': '<p>Count the test values.</p>'}}})
        with patch.object(self.main.r2_storage, 'fetch_problem', return_value=None), patch.object(
            self.main, 'get_leetcode_problem_raw_endpoint', return_value=upstream
        ), patch.object(self.main, 'MISTRAL_API_KEY', 'test-key'), patch.object(self.main.requests, 'post', return_value=provider):
            result = await self.client.post('/api/admin/problems/upstream-fixture/hidden-candidates',
                                            headers={'Authorization': 'Bearer admin'}, json={
                                                'language': 'python', 'official_samples': [{'input': '[1]', 'output': '1'}]})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json(), {'inputs': ['[2]']})

    async def test_hidden_candidates_fall_back_when_the_provider_is_unavailable(self):
        with patch.object(self.main.r2_storage, 'fetch_problem', return_value={'description': 'Test statement'}), patch.object(
            self.main, 'MISTRAL_API_KEY', 'test-key'
        ), patch.object(self.main.requests, 'post', side_effect=self.main.requests.HTTPError):
            result = await self.client.post('/api/admin/problems/provider-offline/hidden-candidates',
                                            headers={'Authorization': 'Bearer admin'}, json={
                                                'language': 'python', 'official_samples': [{'input': '[1,2]', 'output': '1'}]})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json(), {'inputs': ['[2,1]', '[1]', '[2]']})

    async def test_testcase_repair_uses_official_output_without_releasing_bounty(self):
        from fastapi.responses import JSONResponse

        student = {'Authorization': 'Bearer student'}
        admin = {'Authorization': 'Bearer admin'}
        response = await self.client.post('/api/problem-reports', headers=student, json={
            'slug': 'repair-fixture', 'problemTitle': 'Repair fixture', 'issueType': 'testcase',
            'language': 'python', 'note': 'Expected should match the source.', 'testInput': 'arr=[1,2]',
            'expectedOutput': '0', 'actualOutput': '999',
        })
        self.assertEqual(response.status_code, 201, response.text)
        report_id = response.json()['id']
        path = '/api/problem-reports/' + report_id + '/testcase-repair'
        self.assertEqual((await self.client.post(path, headers=admin)).status_code, 404)
        upstream = JSONResponse({'data': {'question': {'content':
            '<pre><b>Input:</b> arr[] = [1, 2]\n<b>Output:</b> 3\n<b>Explanation:</b> Add the numbers.</pre>'}}})
        with patch.object(self.main, 'get_leetcode_problem_raw_endpoint', return_value=upstream):
            verification = await self.client.post(path, headers=student)
        self.assertEqual(verification.json(), {'status': 'repaired', 'input': 'arr=[1,2]', 'expectedOutput': '3',
                                               'source': 'published_example'})
        queue = await self.client.get('/api/admin/bounties', headers=admin)
        report = next(item for item in queue.json()['reports'] if item['id'] == report_id)
        self.assertEqual(report['status'], 'pending')
        self.assertEqual(report['rewardedAmount'], 0)

    async def test_real_wallet_validation_and_idempotency(self):
        headers = {'Authorization': 'Bearer student', 'Idempotency-Key': 'app-debit-1'}
        body = {'email': 'student@example.com', 'amount': -1, 'category': 'TEST', 'description': 'test'}
        self.assertEqual((await self.client.post('/api/billing/deduct', json=body, headers=headers)).status_code, 422)
        body['amount'] = 1
        first = await self.client.post('/api/billing/deduct', json=body, headers=headers)
        second = await self.client.post('/api/billing/deduct', json=body, headers=headers)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()['newBalance'], second.json()['newBalance'])
        self.assertTrue(second.json()['alreadyProcessed'])

    async def test_missing_provider_configuration_does_not_contact_upstream(self):
        response = await self.client.post('/api/provider/groq/chat/completions', json={}, headers={'Authorization': 'Bearer student'})
        self.assertEqual(response.status_code, 503)

    async def test_progress_uses_verified_account_identity(self):
        headers = {'Authorization': 'Bearer student'}
        saved = await self.client.post('/api/user-progress', headers=headers, json={
            'user_email': 'student@example.com', 'user_id': 'browser-provided-id', 'solved_sde': [123]})
        self.assertEqual(saved.status_code, 200, saved.text)
        loaded = await self.client.get('/api/user-progress/student@example.com', headers=headers)
        self.assertEqual(loaded.json()['progress']['user_id'], 'student-id')
        self.assertEqual(loaded.json()['progress']['solved_sde'], [123])
        denied = await self.client.post('/api/user-progress', headers=headers, json={'user_email': 'other@example.com'})
        self.assertEqual(denied.status_code, 403)

    async def test_financial_backup_never_expands_auth_metadata(self):
        with patch.object(self.main.r2_storage, 'upload_json', return_value='saved') as upload, patch(
            'requests.get') as read_auth, patch('requests.put') as write_auth:
            self.original_cloud_save({'userEmail': 'student@example.com', 'balance': 8})
            upload.assert_called_once()
            read_auth.assert_not_called()
            write_auth.assert_not_called()

    async def test_provider_uses_server_key_and_preserves_stream(self):
        import httpx
        import secure_routes
        real_client = httpx.AsyncClient
        def upstream(request):
            self.assertEqual(request.headers['Authorization'], 'Bearer test-provider-key')
            return httpx.Response(200, headers={'Content-Type': 'text/event-stream'}, content=b'data: test\n\n')
        with patch.dict(os.environ, {'MISTRAL_API_KEY': 'test-provider-key'}), patch.object(
            secure_routes.httpx, 'AsyncClient', lambda **kwargs: real_client(transport=httpx.MockTransport(upstream), **kwargs)):
            response = await self.client.post('/api/provider/mistral/chat/completions', json={'stream': True}, headers={'Authorization': 'Bearer student'})
            self.assertEqual(response.status_code, 200)
            self.assertIn('text/event-stream', response.headers['content-type'])
            self.assertEqual(response.content, b'data: test\n\n')

    async def test_saved_code_round_trip_and_language_validation(self):
        storage = {}
        def save(key, value): storage[key] = value.encode(); return key
        headers = {'Authorization': 'Bearer student'}
        body = {'email': 'student@example.com', 'language': 'python', 'code': 'print(42)'}
        with patch.object(self.main.r2_storage, 'save_note', save), patch.object(self.main.r2_storage, 'fetch_file', lambda key: storage.get(key)):
            result = await self.client.post('/api/problem/two-sum/user-code', json=body, headers=headers)
            self.assertEqual(result.status_code, 200)
            result = await self.client.get('/api/problem/two-sum/user-code?email=student@example.com&language=python', headers=headers)
            self.assertEqual(result.json()['code'], 'print(42)')
            body['language'] = '../../other-user'
            self.assertEqual((await self.client.post('/api/problem/two-sum/user-code', json=body, headers=headers)).status_code, 422)
        body['language'] = 'python'
        with patch.object(self.main.r2_storage, 'save_note', lambda *_: None):
            self.assertEqual((await self.client.post('/api/problem/two-sum/user-code', json=body, headers=headers)).status_code, 503)

    async def test_unauthenticated_media_and_missing_signing_key(self):
        self.assertEqual((await self.client.get('/stream/-100/42')).status_code, 401)
        response = await self.client.post('/api/media/ticket', json={'path': '/stream/-100/42'}, headers={'Authorization': 'Bearer student'})
        self.assertEqual(response.status_code, 503)

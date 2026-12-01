import base64
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from code_runner import execute_remote


@patch.dict(os.environ, {'ONLINE_COMPILER_API_KEY': ''})
class RunnerTests(unittest.TestCase):
    @patch('code_runner.requests.post')
    def test_configured_onlinecompiler_key_is_used_with_real_measurements(self, post):
        post.return_value = Mock(json=lambda: {'output': '0\n', 'error': '', 'exit_code': 0, 'time': '0.021', 'memory': '7636'})
        with patch.dict(os.environ, {'ONLINE_COMPILER_API_KEY': 'test-server-key'}):
            result = execute_remote('code', 'cpp')
        self.assertEqual(post.call_args.args[0], 'https://api.onlinecompiler.io/api/run-code-sync/')
        self.assertEqual(post.call_args.kwargs['headers']['Authorization'], 'test-server-key')
        self.assertEqual(result['stdout'], '0')
        self.assertEqual(result['execution_time'], 0.021)
        self.assertEqual(result['memory'], 7636)

    @patch('code_runner.wandbox_compilers', return_value=[{'language': 'C++', 'name': 'gcc-head'}])
    @patch('code_runner.requests.post')
    def test_dns_outage_runs_backup_without_inventing_metrics(self, post, _compilers):
        post.side_effect = [requests.HTTPError('530 origin DNS error'), Mock(json=lambda: {
            'status': '0', 'program_output': '0', 'compiler_output': 'compiler banner'})]
        result = execute_remote('int main() {}', 'cpp')
        self.assertEqual(result['stdout'], '0')
        self.assertEqual(result['exitCode'], 0)
        self.assertIsNone(result['execution_time'])
        self.assertIsNone(result['memory'])
        self.assertFalse(result['runnerUnavailable'])

    @patch('code_runner.time.sleep')
    @patch('code_runner.requests.get')
    @patch('code_runner.requests.post')
    def test_queued_submission_is_polled_to_completion(self, post, get, _sleep):
        post.return_value = Mock(json=lambda: {'token': 'test-token', 'status': {'id': 1}})
        get.return_value = Mock(json=lambda: {'status': {'id': 3}, 'stdout': base64.b64encode(b'0').decode(), 'time': '0.003', 'memory': 1024})
        result = execute_remote('code', 'cpp')
        self.assertEqual(result['stdout'], '0')
        self.assertEqual(result['execution_time'], 0.003)
        self.assertEqual(result['memory'], 1024)
        self.assertEqual(get.call_count, 1)

    @patch('code_runner.requests.post')
    def test_compile_errors_are_returned_without_rerunning_the_program(self, post):
        post.return_value = Mock(json=lambda: {'status': {'id': 6, 'description': 'Compilation Error'}, 'compile_output': base64.b64encode(b'error: invalid source').decode()})
        result = execute_remote('bad code', 'cpp')
        self.assertEqual(result['exitCode'], 1)
        self.assertIn('error:', result['stderr'])
        self.assertFalse(result['runnerUnavailable'])
        self.assertEqual(post.call_count, 1)

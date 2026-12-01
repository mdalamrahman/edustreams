"""Run untrusted programs only in remote compiler sandboxes."""
import base64
import math
import os
import time
from functools import lru_cache

import requests

LANGUAGES = {'cpp': 54, 'python': 71, 'java': 62, 'javascript': 63, 'go': 60, 'rust': 73, 'sql': 82}
WANDBOX_LANGUAGES = {'cpp': 'C++', 'python': 'Python', 'java': 'Java', 'javascript': 'JavaScript', 'go': 'Go', 'rust': 'Rust', 'sql': 'SQL'}
ONLINE_COMPILERS = {'cpp': 'g++-15', 'python': 'python-3.14', 'java': 'openjdk-25', 'javascript': 'nodejs-24', 'go': 'go-1.26', 'rust': 'rust-1.93', 'sql': 'sqlite-3'}


def metric(value):
    try:
        number = float(value)
        return number if math.isfinite(number) and number >= 0 else None
    except (TypeError, ValueError):
        return None


def decode(value):
    return base64.b64decode(value or '').decode('utf-8', errors='replace').strip()


@lru_cache(maxsize=1)
def wandbox_compilers(bucket):
    response = requests.get('https://wandbox.org/api/list.json', timeout=4)
    response.raise_for_status()
    return response.json()


def execute_remote(code, language, stdin=''):
    language = {'c++': 'cpp', 'py': 'python', 'js': 'javascript'}.get(language, language)
    if language not in LANGUAGES:
        return unavailable('This language is unavailable in the configured compiler services.')
    if os.getenv('ONLINE_COMPILER_API_KEY'):
        try:
            response = requests.post('https://api.onlinecompiler.io/api/run-code-sync/',
                                     headers={'Authorization': os.environ['ONLINE_COMPILER_API_KEY']},
                                     json={'compiler': ONLINE_COMPILERS[language], 'code': code, 'input': stdin}, timeout=35)
            response.raise_for_status()
            data = response.json()
            exit_code = data.get('exit_code')
            if type(exit_code) is int:
                return {'stdout': (data.get('output') or '').strip(), 'stderr': (data.get('error') or '').strip(),
                        'exitCode': exit_code, 'execution_time': metric(data.get('time')), 'memory': metric(data.get('memory')),
                        'status': 'Accepted' if exit_code == 0 else 'Time Limit Exceeded' if exit_code == 124 else 'Execution Error',
                        'runnerUnavailable': False}
        except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError):
            pass
    base = os.getenv('JUDGE0_URL', 'https://ce.judge0.com').rstrip('/')
    headers = {}
    if os.getenv('JUDGE0_AUTH_TOKEN'):
        headers['X-Auth-Token'] = os.environ['JUDGE0_AUTH_TOKEN']
    payload = {'language_id': LANGUAGES[language], 'source_code': base64.b64encode(code.encode()).decode(),
               'stdin': base64.b64encode(stdin.encode()).decode()}
    if language == 'cpp':
        payload['compiler_options'] = '-std=c++17 -O2'
    try:
        deadline = time.monotonic() + 14
        response = requests.post(base + '/submissions', params={'wait': 'true', 'base64_encoded': 'true'},
                                 headers=headers, json=payload, timeout=8)
        response.raise_for_status()
        data = response.json()
        while data.get('status', {}).get('id') in (1, 2) and data.get('token') and time.monotonic() < deadline - 3:
            token = data['token']
            time.sleep(0.5)
            response = requests.get(base + '/submissions/' + token, params={'base64_encoded': 'true'}, headers=headers, timeout=3)
            response.raise_for_status()
            data = response.json()
            data.setdefault('token', token)
        status = data.get('status', {}).get('id')
        if status in range(3, 13):
            return {'stdout': decode(data.get('stdout')), 'stderr': '\n'.join(filter(None, [decode(data.get('stderr')), decode(data.get('compile_output'))])),
                    'exitCode': 0 if status == 3 and data.get('exit_code') in (None, 0) else 1,
                    'execution_time': metric(data.get('time')), 'memory': metric(data.get('memory')),
                    'status': 'Accepted' if status == 3 else data['status'].get('description', 'Execution Error'),
                    'runnerUnavailable': False}
    except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError):
        pass
    try:
        compiler = {'cpp': 'gcc-head', 'python': 'cpython-head'}.get(language)
        if not compiler:
            compiler = next((item['name'] for item in wandbox_compilers(int(time.time() // 300))
                             if item.get('language') == WANDBOX_LANGUAGES[language]), None)
        if not compiler:
            return unavailable('No backup compiler is currently available for this language.')
        response = requests.post('https://wandbox.org/api/compile.json', json={
            'compiler': compiler, 'code': code, 'stdin': stdin,
            **({'options': 'c++17'} if language == 'cpp' else {}),
        }, timeout=20)
        response.raise_for_status()
        data = response.json()
        if 'status' not in data:
            return unavailable('The backup compiler did not return a completed execution.')
        success = str(data['status']) == '0' and not data.get('signal')
        return {'stdout': (data.get('program_output') or '').strip(),
                'stderr': '\n'.join(filter(None, [data.get('compiler_error'), data.get('program_error'), data.get('signal')])).strip(),
                'exitCode': 0 if success else 1, 'execution_time': None, 'memory': None,
                'status': 'Accepted' if success else 'Execution Error', 'runnerUnavailable': False}
    except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError):
        return unavailable('The primary and backup compiler services could not complete execution. Retry your code shortly.')


def unavailable(detail):
    return {'stdout': '', 'stderr': detail, 'exitCode': 1, 'execution_time': None, 'memory': None,
            'status': 'Runner unavailable', 'runnerUnavailable': True}

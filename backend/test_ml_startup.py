"""Optional ML packages must not prevent the core API from importing."""
import subprocess
import sys
import unittest
from pathlib import Path


class OptionalMlStartupTest(unittest.TestCase):
    def test_core_api_starts_without_ml_dependencies(self):
        code = '''
import builtins
original = builtins.__import__
def guarded(name, *args, **kwargs):
    if name.split('.')[0] in {'ml_forecast', 'pandas', 'sklearn', 'joblib'}:
        raise ModuleNotFoundError('ML dependency unavailable for startup test')
    return original(name, *args, **kwargs)
builtins.__import__ = guarded
import app
from fastapi import HTTPException
for endpoint in (app.ml_demand, app.ml_forecast):
    try:
        endpoint()
    except HTTPException as error:
        assert error.status_code == 503
        assert 'ML dependency unavailable' in error.detail
    else:
        raise AssertionError('Expected explicit ML-unavailable response')
'''
        result = subprocess.run([sys.executable, '-c', code],
                                cwd=Path(__file__).resolve().parent,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == '__main__':
    unittest.main()

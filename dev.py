"""Start the complete local app: python dev.py (Python 3.11+, Node 22+)."""
from pathlib import Path
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
import venv

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / 'backend'
PYTHON = ROOT / '.venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')


def run(args, cwd=ROOT):
    subprocess.run([str(a) for a in args], cwd=cwd, check=True)


def check_ports():
    """Do not mistake an old API's response for this run becoming ready."""
    for port, service in [(8000, 'API'), (5173, 'Vite')]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            if sock.connect_ex(('127.0.0.1', port)) == 0:
                raise RuntimeError(
                    f'{service} port {port} is already in use. Stop the old dev terminal '
                    'with Ctrl+C, then rerun python dev.py. On Windows, find the PID with '
                    f'Get-NetTCPConnection -LocalPort {port} -State Listen; '
                    'if it belongs to this project, stop its tree with taskkill /PID <PID> /T /F. '
                    'Do not bypass the Vite lock or kill an unrelated process.')


def spawn(args, **kwargs):
    # npm launches node as a child: terminating npm alone leaves Vite orphaned.
    options = ({'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP}
               if os.name == 'nt' else {'start_new_session': True})
    return subprocess.Popen(args, **kwargs, **options)


def stop_child(child):
    if os.name == 'nt':
        # /T cleans up npm's node children as well as the launcher process.
        if child.poll() is None:
            subprocess.run(['taskkill', '/PID', str(child.pid), '/T', '/F'],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        try:
            os.killpg(child.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    try:
        child.wait(timeout=10)
    except subprocess.TimeoutExpired:
        if os.name != 'nt':
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        else:
            child.kill()
        child.wait()


def main():
    check_ports()
    npm = shutil.which('npm')
    if not npm:
        raise RuntimeError('Install Node.js 22+ (including npm), then rerun python dev.py.')
    if not PYTHON.exists():
        print('Creating Python environment…', flush=True)
        venv.create(ROOT / '.venv', with_pip=True)
    run([PYTHON, '-m', 'pip', 'install', '-r', BACKEND / 'requirements.txt'])
    if not (ROOT / 'frontend/node_modules').exists():
        run([npm, 'ci'], ROOT / 'frontend')
    # Only seed a genuinely empty database. Never replace existing readings.
    run([PYTHON, '-c', '''import db
from seed import seed
con = db.connect()
cur = con.cursor()
cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='readings'" if not db.is_pg() else "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename='readings'")
if cur.fetchone() is None:
    print('Initializing history for a new database…', flush=True)
    print(seed(con), flush=True)
else:
    cur.execute('SELECT 1 FROM readings LIMIT 1')
    if cur.fetchone() is None:
        raise SystemExit('Existing database has no readings. Populate it with python seed.py in backend/ (this resets data).')
con.close()
'''], BACKEND)
    env = dict(os.environ)
    env.setdefault('OMP_NUM_THREADS', '1')
    children = []
    try:
        api = spawn([str(PYTHON), '-m', 'uvicorn', 'app:app', '--host', '0.0.0.0', '--port', '8000'], cwd=BACKEND, env=env)
        children.append(api)
        deadline = time.monotonic() + 120
        while True:
            if api.poll() is not None:
                raise RuntimeError('Backend exited. Fix the startup error above; the frontend has not been started.')
            try:
                with urllib.request.urlopen('http://127.0.0.1:8000/api/network', timeout=2) as response:
                    if response.status == 200:
                        break
            except OSError:
                pass
            if time.monotonic() > deadline:
                raise RuntimeError('Backend did not become ready on port 8000 within 120 seconds.')
            time.sleep(.5)
        print('\nAPI ready. Open the Vite URL below → Forecast & actions → Trained ML.\n', flush=True)
        web = spawn([npm, 'run', 'dev', '--', '--host', '0.0.0.0', '--port', '5173', '--strictPort'], cwd=ROOT / 'frontend')
        children.append(web)
        while all(p.poll() is None for p in children):
            time.sleep(.5)
        raise RuntimeError('A service exited. See its error above.')
    finally:
        for child in reversed(children):
            stop_child(child)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (RuntimeError, subprocess.CalledProcessError) as error:
        print(f'\nStartup failed: {error}', file=sys.stderr)
        sys.exit(1)

import ctypes
import logging
import msvcrt
import os
import secrets
import socket
import subprocess
import sys
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
from zoneinfo import ZoneInfo


APP_DIR = Path(__file__).resolve().parents[1]
PG_BIN = APP_DIR.parent / 'pgsql' / 'bin'
HOST = '127.0.0.1'
TITLE = 'Рельс'


def postgres_command(log, program, *args, check=True, timeout=45):
    return subprocess.run(
        [PG_BIN / f'{program}.exe', *args],
        stdin=subprocess.DEVNULL, stdout=log, stderr=log,
        creationflags=subprocess.CREATE_NO_WINDOW, check=check, timeout=timeout,
    )


def initialize_cluster(root, log):
    cluster = root / 'cluster'
    if not cluster.exists():
        with TemporaryDirectory(prefix='init-', dir=root) as staging:
            initial = Path(staging) / 'cluster'
            initial.mkdir()
            password = initial / 'password'
            password.write_text(secrets.token_urlsafe(32) + '\n', encoding='ascii')
            postgres_command(
                log, 'initdb', '-D', initial / 'data', '--username=raildesk',
                '--auth=scram-sha-256', f'--pwfile={password}', '--locale=C',
                '--encoding=UTF8', '--wal-segsize=4', '--no-instructions', timeout=90,
            )
            initial.rename(cluster)
    return cluster / 'data', (cluster / 'password').read_text(encoding='ascii').strip()


@contextmanager
def local_database(root, log):
    data, password = initialize_cluster(root, log)
    if (data / 'postmaster.pid').exists():
        status = postgres_command(log, 'pg_ctl', 'status', '-D', data, check=False)
        if status.returncode == 0:
            postgres_command(log, 'pg_ctl', 'stop', '-D', data, '-m', 'fast', '-w', '-t', '20')

    with socket.socket() as probe:
        probe.bind((HOST, 0))
        port = probe.getsockname()[1]

    try:
        postgres_command(
            log, 'pg_ctl', 'start', '-D', data, '-l', root / 'postgres.log', '-w', '-t', '25',
            '-o', f'-h {HOST} -p {port} -c shared_buffers=16MB -c max_connections=24 '
                  '-c min_wal_size=8MB -c max_wal_size=64MB',
        )
        os.environ['DATABASE_URL'] = f'postgresql+psycopg://raildesk:{password}@{HOST}:{port}/postgres'
        yield
    finally:
        if (data / 'postmaster.pid').exists():
            postgres_command(log, 'pg_ctl', 'stop', '-D', data, '-m', 'fast', '-w', '-t', '20', check=False)


def prepare_database(root):
    from alembic import command
    from alembic.config import Config
    from scripts.seed import generate

    command.upgrade(Config(str(APP_DIR / 'alembic.ini')), 'head')
    seed_marker = root / 'demo-initialized'
    today = datetime.now(ZoneInfo('Europe/Moscow')).date()
    revision = f'expanded-1:{today.isoformat()}'
    if not seed_marker.exists() or seed_marker.read_text(encoding='utf-8').strip() != revision:
        logging.info('Обновление демонстрационного расписания на %s', today)
        generate(today, 'demo', 2026)
        seed_marker.write_text(revision, encoding='utf-8')


@contextmanager
def local_api():
    import uvicorn
    from backend.main import app

    config = uvicorn.Config(app, log_config=None, access_log=False, timeout_graceful_shutdown=5)
    server = uvicorn.Server(config)
    with socket.socket() as listener:
        listener.bind((HOST, 0))
        url = f'http://{HOST}:{listener.getsockname()[1]}'
        worker = Thread(target=server.run, kwargs={'sockets': [listener]}, daemon=True)
        worker.start()
        try:
            deadline = monotonic() + 15
            while not server.started:
                if not worker.is_alive() or monotonic() >= deadline:
                    raise RuntimeError('Не удалось запустить локальный сервер')
                sleep(0.05)
            logging.info('Локальный сервер %s', url)
            yield url
        finally:
            server.should_exit = True
            worker.join(timeout=8)


def open_interface(url):
    try:
        from webview.platforms import winforms
        from desktop.main import open_window

        if winforms.is_chromium:
            open_window(url, gui='edgechromium')
            return
    except Exception:
        logging.exception('Не удалось открыть окно WebView2')

    os.startfile(url)
    ctypes.windll.user32.MessageBoxW(
        None, '«Рельс» открыт в браузере. Нажмите «ОК», чтобы завершить работу приложения.', TITLE, 0x40,
    )


def main():
    os.chdir(APP_DIR)
    root = Path(os.environ['LOCALAPPDATA']) / 'Rels'
    root.mkdir(parents=True, exist_ok=True)
    with (root / 'app.lock').open('a+b') as lock:
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            ctypes.windll.user32.MessageBoxW(None, 'Приложение уже запущено.', TITLE, 0x40)
            return 0

        with (root / 'app.log').open('w', encoding='utf-8', buffering=1) as log:
            with redirect_stdout(log), redirect_stderr(log):
                logging.basicConfig(stream=log, level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
                try:
                    with local_database(root, log):
                        from backend.db import engine

                        try:
                            prepare_database(root)
                            with local_api() as url:
                                open_interface(url)
                        finally:
                            engine.dispose()
                except Exception:
                    logging.exception('Ошибка запуска или завершения приложения')
                    return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())

import argparse
import os
import subprocess
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
PG_BINARIES = (
    'initdb.exe', 'pg_ctl.exe', 'postgres.exe', 'icudt67.dll', 'icuin67.dll', 'icuuc67.dll',
    'libcrypto-3-x64.dll', 'libiconv-2.dll', 'libintl-9.dll', 'liblz4.dll', 'libpq.dll',
    'libssl-3-x64.dll', 'libxml2.dll', 'libzstd.dll', 'zlib1.dll',
)
UNUSED_PACKAGES = {'_pytest', 'bin', 'httpcore', 'httpx', 'iniconfig', 'pip', 'pluggy', 'py', 'pytest', 'pygments'}
UNUSED_PYTHON_FILES = {'_msi.pyd', '_sqlite3.pyd', 'sqlite3.dll', 'python.cat', 'pythonw.exe'}


def add_python(payload, source):
    with ZipFile(source) as runtime:
        for item in runtime.infolist():
            if not item.is_dir() and item.filename not in UNUSED_PYTHON_FILES | {'python312._pth'}:
                payload.writestr(f'python/{item.filename}', runtime.read(item))
    payload.writestr('python/python312._pth', 'python312.zip\n.\n../app\n../packages\n')


def add_postgres(payload, source, vc_runtime, manifest_tool, work):
    manifest = work / 'PostgresUtf8.manifest'
    manifest.write_bytes((ROOT / 'desktop/PostgresUtf8.manifest').read_bytes())
    with ZipFile(source) as postgres:
        required = [f'pgsql/bin/{name}' for name in PG_BINARIES]
        required += [f'pgsql/lib/{name}.dll' for name in ('btree_gist', 'dict_snowball', 'plpgsql')]
        required += ['pgsql/server_license.txt', 'pgsql/commandlinetools_3rd_party_licenses.txt']
        for name in required:
            data = postgres.read(name)
            if name.endswith('.exe'):
                exe = work / PurePosixPath(name).name
                exe.write_bytes(data)
                resource = f'{exe.name};#1'
                subprocess.run([
                    manifest_tool, '-nologo', f'-inputresource:{resource}',
                    '-manifest', manifest.name, f'-outputresource:{resource}',
                ], cwd=work, check=True)
                data = exe.read_bytes()
            payload.writestr(name, data)

        for item in postgres.infolist():
            path = PurePosixPath(item.filename)
            if item.is_dir() or path.parts[:2] != ('pgsql', 'share'):
                continue
            if (len(path.parts) == 3 or path.parts[2] in {'timezone', 'timezonesets', 'tsearch_data'}
                    or path.name.startswith(('btree_gist', 'plpgsql'))):
                payload.writestr(item.filename, postgres.read(item))

    for name in ('msvcp140.dll', 'vcruntime140.dll'):
        payload.write(vc_runtime / name, f'pgsql/bin/{name}')


def add_packages(payload, source):
    for path in source.rglob('*'):
        relative = path.relative_to(source)
        package = relative.parts[0].split('-', 1)[0].split('.', 1)[0]
        if package.casefold() in UNUSED_PACKAGES or '__pycache__' in relative.parts or not path.is_file():
            continue
        if package == 'PIL' and path.suffix == '.pyd' and path.name.startswith(('_avif.', '_webp.', '_imagingtk.')):
            continue
        payload.write(path, f'packages/{relative.as_posix()}')


def add_app(payload):
    sources = [ROOT / 'alembic.ini']
    for folder in ('alembic', 'backend', 'desktop', 'scripts', 'sql'):
        sources.extend(path for path in (ROOT / folder).rglob('*.py') if path.name != 'build_exe.py')
    sources.extend((ROOT / 'sql').glob('*.sql'))
    sources.extend(path for path in (ROOT / 'frontend/dist').rglob('*') if path.is_file())
    for path in sources:
        payload.write(path, f'app/{path.relative_to(ROOT).as_posix()}')


def main():
    parser = argparse.ArgumentParser(description='Build the standalone Windows x64 executable')
    parser.add_argument('--python-zip', required=True, type=Path)
    parser.add_argument('--postgres-zip', required=True, type=Path)
    parser.add_argument('--vc-runtime', required=True, type=Path)
    parser.add_argument('--manifest-tool', required=True, type=Path, help='Path to mt.exe in the Windows SDK')
    parser.add_argument('--packages', default=ROOT / '.venv/Lib/site-packages', type=Path)
    parser.add_argument('--output', default=ROOT / 'Rels.exe', type=Path)
    args = parser.parse_args()
    if not (ROOT / 'frontend/dist/index.html').is_file():
        parser.error('Build the frontend first with npm run build.')
    if not (args.packages / 'psycopg_binary').is_dir() or not (args.packages / 'tzdata').is_dir():
        parser.error('Install the Windows x64 runtime requirements and tzdata in --packages.')

    compiler = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    build_dir = ROOT / '.runtime'
    build_dir.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix='rels-build-', dir=build_dir) as work:
        archive = Path(work) / 'payload.zip'
        with ZipFile(archive, 'w', compression=ZIP_DEFLATED, compresslevel=9) as payload:
            add_python(payload, args.python_zip)
            add_postgres(payload, args.postgres_zip, args.vc_runtime, args.manifest_tool.resolve(), Path(work))
            add_packages(payload, args.packages)
            add_app(payload)

        exe = Path(work) / 'Rels.exe'
        subprocess.run([
            compiler, '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
            '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
            f'/resource:{archive},Rels.Payload', f'/out:{exe}', ROOT / 'desktop/PortableLauncher.cs',
        ], check=True)
        exe.replace(args.output)
    print(f'{args.output.resolve()} ({args.output.stat().st_size / 1024 ** 2:.1f} MiB)')


if __name__ == '__main__':
    main()

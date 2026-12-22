import hashlib
import json
import os
import re
import shutil
import sys
import zipfile
from pathlib import Path
from urllib.request import urlopen
from xml.etree import ElementTree

from bundle_sumatrapdf import bundle_sumatrapdf

root = Path(__file__).resolve().parents[1]
server = root / 'src' / 'WebLabel.Server'
publish = Path(sys.argv[1])
tag = sys.argv[2]
version = ElementTree.parse(server / 'WebLabel.Server.csproj').findtext('PropertyGroup/Version')
if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+', tag) or tag != f'v{version}':
    raise SystemExit(f'Release tag must match application version v{version}')
for required in ('CongxinFastLabel.exe', 'appsettings.json', 'wwwroot/index.html', '.playwright/node/win32_x64/node.exe'):
    if not (publish / required).is_file():
        raise SystemExit(f'Missing publish output: {required}')
if any(publish.glob('*.dll')):
    raise SystemExit('Unbundled DLLs in the Windows distribution root')

artifacts = root / 'artifacts'
artifacts.mkdir(exist_ok=True)
for filename in ('LICENSE', 'README.md'):
    shutil.copyfile(root / filename, publish / filename)
for filename in ('install-service.cmd', 'uninstall-service.cmd', 'windows-service.ps1'):
    dest = publish / 'scripts' / filename if filename.endswith('.ps1') else publish / filename
    dest.parent.mkdir(exist_ok=True)
    shutil.copyfile(root / 'scripts' / filename, dest)
(publish / 'doc').mkdir(exist_ok=True)
for filename in ('OPERATIONS.md', 'DYNAMIC_PRINTING.md'):
    shutil.copyfile(root / 'doc' / filename, publish / 'doc' / filename)

notices = publish / 'third-party-licenses'
notices.mkdir(exist_ok=True)
cache = Path(os.environ.get('NUGET_PACKAGES', Path.home() / '.nuget' / 'packages'))
libraries = json.loads((server / 'bin' / 'Release' / 'net8.0' / 'win-x64' / 'CongxinFastLabel.deps.json').read_text(encoding='utf-8'))['libraries']
for library in libraries:
    if library.startswith('runtimepack.'):
        name, version = library.removeprefix('runtimepack.').split('/')
        for entry in (cache / name.lower() / version).iterdir():
            if entry.is_file() and re.search('license|notice', entry.name, re.IGNORECASE):
                shutil.copyfile(entry, notices / f'{name}-{entry.name}')
    elif library.startswith('PdfSharpCore/'):
        name, version = library.split('/')
        shutil.copyfile(cache / name.lower() / version / 'LICENSE.md', notices / f'{name}-LICENSE.md')

modules = root / 'client' / 'node_modules'
for name in ('konva', 'lucide-preact', 'pdf-lib', 'pdfjs-dist', 'preact', 'pako', '@pdf-lib/standard-fonts', '@pdf-lib/upng', 'tslib'):
    for entry in (modules / name).iterdir():
        if entry.is_file() and re.search('license|notice', entry.name, re.IGNORECASE):
            shutil.copyfile(entry, notices / f'{name.replace("/", "-")}-{entry.name}')

upstream = {
    'Dapper-LICENSE.txt': 'DapperLib/Dapper/bd4f75b512de3e00f2c2631d5309961a1ecfea23/License.txt',
    'SharpZipLib-LICENSE.txt': 'icsharpcode/SharpZipLib/v1.4.2/LICENSE.txt',
    'SixLabors.Fonts-LICENSE.txt': 'SixLabors/Fonts/v1.0.0-beta17/LICENSE',
    'SixLabors.ImageSharp-LICENSE.txt': 'SixLabors/ImageSharp/v1.0.4/LICENSE',
    'SixLabors.ImageSharp-THIRD-PARTY-NOTICES.txt': 'SixLabors/ImageSharp/v1.0.4/THIRD-PARTY-NOTICES.TXT',
    'SQLitePCLRaw-LICENSE.txt': 'ericsink/SQLitePCL.raw/v2.1.12/LICENSE.TXT',
    'Microsoft.Playwright-LICENSE.txt': 'microsoft/playwright-dotnet/v1.56.0/LICENSE',
    'fontkit-LICENSE.txt': 'foliojs/fontkit/d8ad0a53e3f7c1e47035f5fa5fe4ad1eb5d4ee72/LICENSE',
    'jsbarcode-LICENSE.txt': 'lindell/JsBarcode/fbe17cbff898ae6a4797b4489bd66034d2ae8e7e/MIT-LICENSE.txt',
}
for filename, source in upstream.items():
    with urlopen(f'https://raw.githubusercontent.com/{source}', timeout=30) as response:
        (notices / filename).write_bytes(response.read())

source = bundle_sumatrapdf(publish, artifacts, tag)
archive = artifacts / f'congxin-fast-label-{tag}-win-x64.zip'
excluded_dirs = {'data', 'logs', 'tools', 'fonts', 'tmp', 'backups'}
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as bundle:
    for directory, subdirs, filenames in os.walk(publish):
        relative = Path(directory).relative_to(publish)
        if relative == Path('.'):
            subdirs[:] = [entry for entry in subdirs if entry not in excluded_dirs]
        for filename in filenames:
            if filename.endswith(('.pdb', '.db', '.sqlite', '.sqlite3')) or (filename.startswith('appsettings.') and filename != 'appsettings.json'):
                continue
            if relative == Path('.') and filename not in {'CongxinFastLabel.exe', 'appsettings.json', 'install-service.cmd', 'uninstall-service.cmd', 'LICENSE', 'README.md'}:
                continue
            bundle.write(Path(directory) / filename, (relative / filename).as_posix())
with zipfile.ZipFile(archive) as bundle:
    bad = bundle.testzip()
    if bad is not None:
        raise SystemExit(f'Invalid archive member: {bad}')
for asset in (archive, source):
    with asset.open('rb') as compressed:
        digest = hashlib.file_digest(compressed, 'sha256').hexdigest()
    asset.with_name(asset.name + '.sha256').write_text(f'{digest}  {asset.name}\n', encoding='ascii')
    print(asset)

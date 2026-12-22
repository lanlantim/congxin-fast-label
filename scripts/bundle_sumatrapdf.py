import hashlib
import shutil
import tarfile
import zipfile
from pathlib import Path
from urllib.request import Request, urlopen

VERSION = '3.6.1'
COMMIT = '16c59fde8b824ab54c56f23aef910a6fdd874ad0'
PORTABLE = f'https://www.sumatrapdfreader.org/dl/rel/{VERSION}/SumatraPDF-{VERSION}-64.zip'
SOURCE = f'https://codeload.github.com/sumatrapdfreader/sumatrapdf/tar.gz/{COMMIT}'
SOURCE_NAME = f'sumatrapdf-{VERSION}-corresponding-source.tar.gz'


def download(url, target, expected):
    if not target.exists():
        partial = target.with_suffix('.download')
        try:
            request = Request(url, headers={'User-Agent': 'Congxin-Fast-Label-release-packager/1.0'})
            with urlopen(request, timeout=60) as response, partial.open('wb') as out:
                shutil.copyfileobj(response, out)
            partial.replace(target)
        finally:
            partial.unlink(missing_ok=True)
    with target.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
            target.unlink()
            raise SystemExit(f'SHA-256 mismatch: {url}')


def bundle_sumatrapdf(publish, artifacts, tag):
    cache = artifacts / 'sumatrapdf-cache'
    cache.mkdir(exist_ok=True)
    portable = cache / f'SumatraPDF-{VERSION}-64.zip'
    source = artifacts / SOURCE_NAME
    download(PORTABLE, portable, '98b33a518d42986856d225064b0cd2d3643ecf78cbf84ab873d26cc51877a544')
    download(SOURCE, source, '3fdab83f40a152741aef263b2d10405f5d1094252b456cfbd86f8557ae6b92b2')
    third_party = publish / 'third-party'
    third_party.mkdir()
    with zipfile.ZipFile(portable) as bundle, bundle.open(f'SumatraPDF-{VERSION}-64.exe') as exe:
        with (third_party / 'SumatraPDF.exe').open('wb') as out:
            shutil.copyfileobj(exe, out)

    notices = publish / 'third-party-licenses' / 'SumatraPDF'
    notices.mkdir(parents=True, exist_ok=True)
    download('https://creativecommons.org/licenses/by/3.0/legalcode.txt', notices / 'CC-BY-3.0.txt',
             'e6bc9e9c474700b708f568bac9e5a8a9bcb2b1dad53442f5ba449fcb848b8e76')
    required = {'AUTHORS', 'COPYING', 'COPYING.BSD', 'docs/TRANSLATORS', 'mupdf/COPYING',
                'ext/CHMLib/COPYING', 'ext/unarr/COPYING', 'ext/unrar/license.txt',
                'ext/freetype/docs/FTL.TXT', 'ext/libjpeg-turbo/README', 'ext/libjpeg-turbo/README-turbo.txt'}
    extras = {'mupdf/docs/other/third-party.rst', 'ext/lzma/lzma.txt', 'ext/freetype/docs/GPLv2.TXT'}
    cmaps = set()
    with tarfile.open(source, 'r|gz') as upstream:
        for member in upstream:
            path = member.name.removeprefix(f'sumatrapdf-{COMMIT}/')
            if not member.isfile():
                continue
            name = path.rsplit('/', 1)[-1].lower()
            if path in required | extras or name.startswith(('license', 'copying', 'notice', 'copyright', 'authors', 'ofl', 'patents')):
                with upstream.extractfile(member) as entry:
                    dest = notices / path
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(entry.read())
                required.discard(path)
            elif path.startswith('mupdf/resources/cmaps/'):
                with upstream.extractfile(member) as entry:
                    text = b''.join(line for line in entry if line.startswith(b'%%Copyright:'))
                if text:
                    cmaps.add(text)
    if required or not cmaps:
        raise SystemExit(f'Incomplete SumatraPDF notices: {sorted(required)}')
    (notices / 'Adobe-CMap-Copyright.txt').write_bytes(b'\n'.join(sorted(cmaps)))
    (notices / 'README.txt').write_text(f'''SumatraPDF {VERSION} (Windows x64 portable)
Copyright: see AUTHORS and the notices in this directory.

This is the official, unmodified executable, renamed to SumatraPDF.exe.
It is a separate program invoked by command line, not part of the MIT-licensed Congxin Fast Label code.
SumatraPDF is distributed under GNU GPL version 3 (COPYING); COPYING.BSD covers certain code.
MuPDF is covered by GNU AGPL version 3 (mupdf/COPYING), whose section 13 applies as explained in AUTHORS.
The notices retain additional terms and attributions for upstream components. The LGPLv3 text used by libheif
is also provided in ext/unarr/COPYING. For the JPEG component: this software is based in part on the
work of the Independent JPEG Group. See ext/libjpeg-turbo/README and README-turbo.txt.
The Windows icon attribution and CC BY 3.0 terms are in AUTHORS and CC-BY-3.0.txt.

Upstream binary: {PORTABLE}
Corresponding Source (including vendored sources and build scripts), at no charge:
https://github.com/lanlantim/congxin-fast-label/releases/download/{tag}/{SOURCE_NAME}
Original source revision: {COMMIT} (tag {VERSION}rel)
{SOURCE}
See docs/md/Build-system.md and vs2022/SumatraPDF.sln in the source archive for build instructions.
''', encoding='utf-8')
    return source

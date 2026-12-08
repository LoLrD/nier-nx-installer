#!/usr/bin/env python3
import argparse
import hashlib
import json
import os

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REL = os.path.join(HERE, 'release')
MODULES = [('tools/lang', n) for n in ('build.py', 'cpk.py', 'textfiles.py', 'font.py', 'kpky.py', 'title.py', 'badges.py',
                                       'flash.py')] + [('tools/switch_prompts', n) for n in ('draw.py', 'typeface.py',
                                                                                              'xenos_dxt.py')]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', required=True)
    ap.add_argument('--code', default='ru')
    ap.add_argument('--label', default='Russian')
    ap.add_argument('--reads', required=True)
    a = ap.parse_args()

    files = {}
    for folder, name in MODULES:
        files[f'{folder}/{name}'] = open(os.path.join(a.port, folder, name), encoding='utf-8').read()
    tables = os.path.join(a.port, 'lang', a.code)
    for root, _, names in os.walk(tables):
        for name in names:
            path = os.path.join(root, name)
            files[os.path.relpath(path, a.port).replace(os.sep, '/')] = open(path, encoding='utf-8').read()
    bundle = {'code': a.code, 'entries': json.load(open(a.reads, encoding='utf-8')), 'files': files}
    data = json.dumps(bundle, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    name = f'lang_{a.code}.json'
    with open(os.path.join(REL, name), 'wb') as w:
        w.write(data)

    manifest_path = os.path.join(REL, 'manifest.json')
    manifest = json.load(open(manifest_path, encoding='utf-8'))
    for build in manifest['builds']:
        languages = [l for l in build.get('languages', []) if l['code'] != a.code]
        languages.append({'code': a.code, 'label': a.label, 'bundle': name, 'sha256': hashlib.sha256(data).hexdigest()})
        build['languages'] = languages
    with open(manifest_path, 'w', encoding='utf-8') as w:
        json.dump(manifest, w, indent=2)
        w.write('\n')
    print(f'{name}: {len(files)} files, {len(bundle["entries"])} archive entries, {len(data):,} bytes')


if __name__ == '__main__':
    main()

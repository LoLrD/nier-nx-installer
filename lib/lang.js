const TYPE_SIZES = [1, 1, 2, 2, 4, 4, 8, 8, 4, 8, 4, 8, 16];

function utfRows(input) {
  let data = input;
  if (!(data[0] === 0x40 && data[1] === 0x55 && data[2] === 0x54 && data[3] === 0x46)) {
    data = new Uint8Array(input);
    let key = 0x5f;
    for (let i = 0; i < data.length; i++) {
      data[i] ^= key;
      key = (key * 0x15) & 0xff;
    }
  }
  const big = (at, size) => {
    let v = 0n;
    for (let i = 0; i < size; i++) v = (v << 8n) | BigInt(data[at + i]);
    return Number(v);
  };
  const decoder = new TextDecoder();
  const rowsOffset = big(10, 2), strings = big(12, 4), columns = big(24, 2), width = big(26, 2), count = big(28, 4);
  const string = (offset) => {
    const start = 8 + strings + offset;
    let end = start;
    while (data[end]) end++;
    return decoder.decode(data.subarray(start, end));
  };
  const schema = [];
  let at = 32;
  for (let c = 0; c < columns; c++) {
    const flags = data[at];
    const name = string(big(at + 1, 4));
    at += 5;
    let fallback = null;
    if (flags & 0x20) {
      fallback = [flags & 0xf, at];
      at += TYPE_SIZES[flags & 0xf];
    }
    schema.push([name, flags, fallback]);
  }
  const value = (kind, where) => (kind === 0xa ? string(big(where, 4)) : big(where, TYPE_SIZES[kind]));
  const rows = [];
  for (let r = 0; r < count; r++) {
    let pos = 8 + rowsOffset + r * width;
    const values = {};
    for (const [name, flags, fallback] of schema) {
      if (flags & 0x40) {
        values[name] = value(flags & 0xf, pos);
        pos += TYPE_SIZES[flags & 0xf];
      } else if (fallback) {
        values[name] = value(...fallback);
      }
    }
    rows.push(values);
  }
  return rows;
}

async function chunk(file, offset) {
  const h = await file.read(offset, 16);
  const size = (h[8] | (h[9] << 8) | (h[10] << 16) | (h[11] << 24)) >>> 0;
  return file.read(offset + 16, size);
}

export async function cpkListing(file) {
  const header = utfRows(await chunk(file, 0))[0];
  const toc = utfRows(await chunk(file, header.TocOffset));
  const base = Math.min(header.TocOffset, header.ContentOffset ?? header.TocOffset);
  const listing = new Map();
  for (const row of toc) {
    const dir = row.DirName || '';
    const path = dir && dir !== '<NULL>' ? `${dir}/${row.FileName}` : row.FileName;
    listing.set(path, [base + row.FileOffset, row.FileSize]);
  }
  return listing;
}

const GLUE = (code) => `
import sys
from pathlib import Path
sys.path.insert(0, '/nier/tools/lang')
import cpk
cpk.read = lambda archive, path: Path('/nier/entries', Path(archive).name, path).read_bytes()
import build
sys.argv = ['build.py', ${JSON.stringify(code)}, '--archive', '/nier/media/layer2.cpk', '--title-archive',
            '/nier/media/layer1.cpk', '--out', '/nier/out']
build.main()
`;

function parent(path) {
  return path.slice(0, path.lastIndexOf('/'));
}

export async function buildLanguage(bundle, files, { loadPyodide, pyodideIndex }, log = () => {}) {
  const byPath = new Map(files.map((f) => [f.path.toLowerCase(), f]));
  const py = await loadPyodide({ indexURL: pyodideIndex });
  await py.loadPackage(['numpy', 'pillow'], { messageCallback: () => {} });
  for (const [path, text] of Object.entries(bundle.files)) {
    py.FS.mkdirTree(parent(`/nier/${path}`));
    py.FS.writeFile(`/nier/${path}`, text);
  }
  const listings = new Map();
  for (const [archive, path] of bundle.entries) {
    const file = byPath.get(`media/${archive}`.toLowerCase());
    if (!file) throw new Error(`the ${bundle.code} language pack needs media/${archive} of the game`);
    if (!listings.has(archive)) listings.set(archive, await cpkListing(file));
    const found = listings.get(archive).get(path);
    if (!found) throw new Error(`media/${archive} has no ${path}: is this the game's disc as it was released?`);
    const target = `/nier/entries/${archive}/${path}`;
    py.FS.mkdirTree(parent(target));
    py.FS.writeFile(target, await file.read(found[0], found[1]));
  }
  let printed = '';
  py.setStdout({ batched: (line) => { printed += `${line}\n`; } });
  try {
    py.runPython(GLUE(bundle.code));
  } catch (e) {
    throw new Error(`the ${bundle.code} language pack could not be built: ${String(e.message || e).split('\n').slice(-2).join(' ')}`);
  }
  const lines = printed.trim().split('\n');
  if (lines.length) log(lines[lines.length - 1]);
  const out = [];
  const walk = (dir, rel) => {
    for (const name of py.FS.readdir(dir)) {
      if (name === '.' || name === '..') continue;
      const full = `${dir}/${name}`;
      const sub = rel ? `${rel}/${name}` : name;
      if (py.FS.isDir(py.FS.stat(full).mode)) walk(full, sub);
      else out.push({ path: sub, bytes: py.FS.readFile(full) });
    }
  };
  walk(`/nier/out/${bundle.code}`, '');
  return out;
}

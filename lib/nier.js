// nier-nx-installer: NieR's codings of the shader records (nier-nx's tools/nier_shader_records.py, from its
// tools/nier_shader_extract.py): a CPK entry compressed with CRI's LAYLA, and the game's block LZO1X file ("lzo\0":
// blocks of LZO1X-1 data, each with its offset and sizes).

const PREFIX = 0x100;
const LEVELS = [2, 3, 5, 8];

function le32(d, o) { return (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0; }
function be32(d, o) { return ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0; }

export function isCrilayla(d) {
  return d.length >= 16 && String.fromCharCode(...d.subarray(0, 8)) === 'CRILAYLA';
}

export function crilayla(block) {
  const uncompressed = le32(block, 8);
  const compressed = le32(block, 12);
  const prefixStart = 0x10 + compressed;
  const out = new Uint8Array(PREFIX + uncompressed);
  out.set(block.subarray(prefixStart, prefixStart + PREFIX), 0);
  let position = prefixStart - 1;
  let pool = 0;
  let left = 0;
  const bits = (count) => {
    let value = 0;
    while (count) {
      if (!left) {
        pool = block[position--];
        left = 8;
      }
      const take = Math.min(left, count);
      value = (value << take) | ((pool >> (left - take)) & ((1 << take) - 1));
      left -= take;
      count -= take;
    }
    return value;
  };
  const end = PREFIX + uncompressed - 1;
  let written = 0;
  while (written < uncompressed) {
    if (bits(1)) {
      let source = end - written + bits(13) + 3;
      let length = 3;
      let all = true;
      for (const width of LEVELS) {
        const level = bits(width);
        length += level;
        if (level !== (1 << width) - 1) {
          all = false;
          break;
        }
      }
      if (all) {
        for (;;) {
          const level = bits(8);
          length += level;
          if (level !== 255) break;
        }
      }
      for (let i = 0; i < length; i++) out[end - written++] = out[source--];
    } else {
      out[end - written++] = bits(8);
    }
  }
  return out;
}

function lzo1x(src, outSize) {
  const out = new Uint8Array(outSize);
  let op = 0;
  let ip = 0;
  let state = 0;
  const copyIn = (n) => {
    out.set(src.subarray(ip, ip + n), op);
    op += n;
    ip += n;
  };
  const copyMatch = (m, n) => {
    if (m < 0) throw new Error('lzo1x: a match before the start');
    for (let k = 0; k < n; k++) out[op++] = out[m + k];
  };
  if (src[0] > 17) {
    const t = src[0] - 17;
    ip = 1;
    copyIn(t);
    state = t < 4 ? t : 4;
  }
  for (;;) {
    let t = src[ip++];
    let m;
    let length;
    let next;
    if (t < 16) {
      if (state === 0) {
        if (t === 0) {
          while (src[ip] === 0) {
            t += 255;
            ip++;
          }
          t += 15 + src[ip++];
        }
        copyIn(t + 3);
        state = 4;
        continue;
      }
      if (state !== 4) {
        next = t & 3;
        m = op - 1 - (t >> 2) - (src[ip++] << 2);
        copyMatch(m, 2);
        copyIn(next);
        state = next;
        continue;
      }
      next = t & 3;
      m = op - 1 - 0x800 - (t >> 2) - (src[ip++] << 2);
      length = 3;
    } else if (t >= 64) {
      next = t & 3;
      m = op - 1 - ((t >> 2) & 7) - (src[ip++] << 3);
      length = (t >> 5) + 1;
    } else if (t >= 32) {
      length = (t & 31) + 2;
      if (length === 2) {
        while (src[ip] === 0) {
          length += 255;
          ip++;
        }
        length += 31 + src[ip++];
      }
      const v = src[ip] | (src[ip + 1] << 8);
      ip += 2;
      m = op - 1 - (v >> 2);
      next = v & 3;
    } else {
      m = op - ((t & 8) << 11);
      length = (t & 7) + 2;
      if (length === 2) {
        while (src[ip] === 0) {
          length += 255;
          ip++;
        }
        length += 7 + src[ip++];
      }
      const v = src[ip] | (src[ip + 1] << 8);
      ip += 2;
      m -= v >> 2;
      next = v & 3;
      if (m === op) break;
      m -= 0x4000;
    }
    copyMatch(m, length);
    copyIn(next);
    state = next;
  }
  if (op !== outSize || ip !== src.length) {
    throw new Error(`lzo1x: ${op} of ${outSize} bytes, ${ip} of ${src.length} read`);
  }
  return out;
}

// The game's "lzo\0" file: its whole decoded bytes.
export function nierLzo(data) {
  if (be32(data, 0) !== 0x6c7a6f00) throw new Error('not a NieR LZO file');
  const size = be32(data, 16);
  const align = be32(data, 8);
  const count = be32(data, 12);
  const out = new Uint8Array(size);
  for (let i = 0; i < count; i++) {
    const pos = i === 0 ? 0x20 : i * align;
    const at = be32(data, pos);
    const usize = be32(data, pos + 4);
    const csize = be32(data, pos + 8);
    const raw = data.subarray(pos + 12, pos + 12 + csize);
    out.set(usize === csize ? raw : lzo1x(raw, usize), at);
  }
  return out;
}

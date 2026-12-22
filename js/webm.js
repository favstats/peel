// Writes a WebM file with one VP9 track that has transparency.
// Browsers can only encode opaque VP9, so transparency travels as a second picture attached to each frame (WebM's alpha mode).

const bytes = (...parts) => {
  const list = parts.map(p => (typeof p === 'number' ? Uint8Array.of(p) : p));
  const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of list) { out.set(p, at); at += p.length; }
  return out;
};

const id = n => { const out = []; for (; n > 0; n = Math.floor(n / 256)) out.unshift(n & 255); return Uint8Array.from(out); };

function size(n) {
  let length = 1;
  while (n >= 2 ** (7 * length) - 1) length++;
  const out = new Uint8Array(length);
  for (let i = length - 1, v = n; i >= 0; i--, v = Math.floor(v / 256)) out[i] = v & 255;
  out[0] |= 1 << (8 - length);
  return out;
}

const element = (name, ...content) => { const body = bytes(...content); return bytes(id(name), size(body.length), body); };
const uint = (name, value) => element(name, value ? id(value) : 0);
const text = (name, value) => element(name, new TextEncoder().encode(value));
const float = (name, value) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, value); return element(name, b); };

/** @param frames [{ time (ms), key, colour: Uint8Array, alpha: Uint8Array }] */
export function webm({ width, height, fps, duration, frames }) {
  const header = element(0x1a45dfa3,
    uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8), text(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2));
  const info = element(0x1549a966, uint(0x2ad7b1, 1000000), float(0x4489, duration), text(0x4d80, 'Peel'), text(0x5741, 'Peel'));
  const tracks = element(0x1654ae6b, element(0xae,
    uint(0xd7, 1), uint(0x73c5, 1), uint(0x9c, 0), uint(0x83, 1), text(0x86, 'V_VP9'),
    uint(0x23e383, Math.round(1e9 / fps)), uint(0x55ee, 1),
    element(0xe0, uint(0xb0, width), uint(0xba, height), uint(0x53c0, 1))));
  const blocks = frames.map(({ time, key, colour, alpha }, i) => element(0xa0,
    element(0xa1, 0x81, time >> 8, time & 255, 0, colour),
    element(0x75a1, element(0xa6, uint(0xee, 1), element(0xa5, alpha))),
    uint(0x9b, Math.round((frames[i + 1]?.time ?? duration) - time)),
    ...(key ? [] : [element(0xfb, signed(frames[i - 1].time - time))])));
  const cluster = element(0x1f43b675, uint(0xe7, 0), ...blocks);
  const cues = element(0x1c53bb6b, element(0xbb, uint(0xb3, 0), element(0xb7, uint(0xf7, 1), uint(0xf1, info.length + tracks.length))));
  return bytes(header, element(0x18538067, info, tracks, cluster, cues));
}

function signed(value) {
  return Uint8Array.of((value >> 8) & 255, value & 255);
}

// Minimal ZIP writer. Stickers are already compressed, so files are stored as is.
const table = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param files [{ name, bytes: Uint8Array }] */
export function zip(files, date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const local = [];
  const central = [];
  let offset = 0;
  for (const { name, bytes } of files) {
    const label = new TextEncoder().encode(name);
    const header = (signature, isCentral) => {
      const out = new Uint8Array((isCentral ? 46 : 30) + label.length);
      const v = new DataView(out.buffer);
      v.setUint32(0, signature, true);
      let p = 4;
      if (isCentral) { v.setUint16(p, 20, true); p += 2; }
      v.setUint16(p, 20, true);
      v.setUint16(p + 2, 0x0800, true); // names are UTF-8
      v.setUint16(p + 6, time, true);
      v.setUint16(p + 8, day, true);
      v.setUint32(p + 10, crc32(bytes), true);
      v.setUint32(p + 14, bytes.length, true);
      v.setUint32(p + 18, bytes.length, true);
      v.setUint16(p + 22, label.length, true);
      if (isCentral) v.setUint32(42, offset, true);
      out.set(label, isCentral ? 46 : 30);
      return out;
    };
    const head = header(0x04034b50, false);
    central.push(header(0x02014b50, true));
    local.push(head, bytes);
    offset += head.length + bytes.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end.buffer], { type: 'application/zip' });
}

// Minimal ZIP extractor (stored + deflate, no zip64) so the updater needs no dependencies.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { pipeline } = require('stream/promises');
async function unzip(zipFile, outDir, want) {
  fs.mkdirSync(outDir, { recursive: true });
  const fd = fs.openSync(zipFile, 'r'), size = fs.fstatSync(fd).size, tail = Buffer.alloc(Math.min(size, 70000));
  fs.readSync(fd, tail, 0, tail.length, size - tail.length);
  const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); if (e < 0) throw new Error('not a zip file');
  const n = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
  if (cdOff === 0xffffffff) throw new Error('zip64 archives are not supported');
  const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOff);
  const found = []; let p = 0;
  for (let i = 0; i < n; i++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = cd.readUInt16LE(p + 10), csize = cd.readUInt32LE(p + 20), nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32), off = cd.readUInt32LE(p + 42);
    const name = cd.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + el + cl;
    if (name.includes('/') || name.includes('\\') || name.includes('..') || (want && !want.includes(name))) continue;   // flat files only: no path tricks
    const lh = Buffer.alloc(30); fs.readSync(fd, lh, 0, 30, off);
    const start = off + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    const src = fs.createReadStream(zipFile, { start, end: start + csize - 1 });
    await pipeline(src, ...(method === 8 ? [zlib.createInflateRaw()] : method === 0 ? [] : (() => { throw new Error('unsupported zip method ' + method); })()), fs.createWriteStream(path.join(outDir, name)));
    found.push(name);
  }
  fs.closeSync(fd); return found;
}
module.exports = { unzip };

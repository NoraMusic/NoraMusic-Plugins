import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { crc32, deflateSync } from 'node:zlib';
import { examples } from './examples.mjs';

const { values } = parseArgs({ options: { out: { type: 'string', default: join(examples, 'demo-media') } } });
await mkdir(values.out, { recursive: true });
await Promise.all([
  writeFile(join(values.out, 'tone.wav'), tone()),
  writeFile(join(values.out, 'cover.png'), cover()),
]);

function tone() {
  const rate = 8000;
  const samples = 8 * rate;
  const pcm = Buffer.alloc(44 + samples * 2);
  pcm.write('RIFF', 0);
  pcm.writeUInt32LE(pcm.length - 8, 4);
  pcm.write('WAVEfmt ', 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24);
  pcm.writeUInt32LE(rate * 2, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write('data', 36);
  pcm.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) {
    const level = Math.min(1, index / 400, (samples - 1 - index) / 400);
    const wave = Math.sin(2 * Math.PI * 440 * index / rate);
    pcm.writeInt16LE(Math.round(2200 * level * wave), 44 + index * 2);
  }
  return pcm;
}

function cover() {
  const side = 64;
  const stride = 1 + side * 3;
  const rows = Buffer.alloc(side * stride);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const offset = y * stride + 1 + x * 3;
      const wave = 32 + 12 * Math.sin(x * Math.PI / 10) * Math.sin(x * Math.PI / 64);
      const rgb = Math.abs(wave - y) < 2 ? [192, 246, 226] : [26 + (x >> 1), 39 + (y >> 1), 72 + (x >> 1)];
      rows.set(rgb, offset);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type, bytes) {
  const contents = Buffer.concat([Buffer.from(type), bytes]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(contents));
  return Buffer.concat([size, contents, checksum]);
}

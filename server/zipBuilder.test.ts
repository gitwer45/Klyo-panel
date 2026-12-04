import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { buildZipArchive } from './zipBuilder';

test('buildZipArchive produces valid PKZIP headers and deflates entries losslessly', () => {
  const sampleText = 'KLYO_PANEL_URL=https://panel.klyo-vpn.example\norg.gradle.jvmargs=-Xmx2048m\n';
  const zip = buildZipArchive([
    { name: 'klyo-android/gradle.properties', content: sampleText },
    { name: 'klyo-android/README.txt', content: 'ok' },
  ]);

  // Verify PK\x03\x04 local header and PK\x05\x06 EOCD
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 2); // entry count

  const method = zip.readUInt16LE(8);
  const compSize = zip.readUInt32LE(18);
  const nameLen = zip.readUInt16LE(26);
  const name = zip.subarray(30, 30 + nameLen).toString('utf8');
  assert.equal(name, 'klyo-android/gradle.properties');

  const payload = zip.subarray(30 + nameLen, 30 + nameLen + compSize);
  const restored =
    method === 8 ? zlib.inflateRawSync(payload).toString('utf8') : payload.toString('utf8');
  assert.equal(restored, sampleText);
});

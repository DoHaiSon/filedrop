import { describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createZip, sanitizeZipPath, dedupePaths } from '../../src/zip.js';

describe('zip builder', () => {
  it('sanitizes unsafe paths and deduplicates colliding entry names', () => {
    expect(sanitizeZipPath('../secret/./file.txt')).toBe('secret/file.txt');
    expect(sanitizeZipPath('\\a\\b\\c.txt')).toBe('a/b/c.txt');
    expect(sanitizeZipPath('///')).toBe('file');

    const deduped = dedupePaths([
      { path: 'dir/photo.jpg', blob: null },
      { path: 'dir/photo.jpg', blob: null },
      { path: 'dir/photo.jpg', blob: null },
      { path: 'README', blob: null },
      { path: 'README', blob: null },
    ]);
    expect(deduped.map((e) => e.path)).toEqual([
      'dir/photo.jpg',
      'dir/photo (2).jpg',
      'dir/photo (3).jpg',
      'README',
      'README (2)',
    ]);
  });

  it('creates a valid ZIP readable by Python zipfile with nested UTF-8 paths', async () => {
    const a = new TextEncoder().encode('Hello File Drop!');
    const b = new Uint8Array(600 * 1024);
    for (let i = 0; i < b.length; i++) b[i] = i & 0xff;
    const c = new Uint8Array(0);

    const revoked = [];
    const origRevoke = URL.revokeObjectURL;
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = () => 'blob:zip-test';
    URL.revokeObjectURL = (u) => revoked.push(u);

    try {
      const { result, file } = await createZip([
        { path: 'Thư mục/báo cáo.txt', blob: new Blob([a]) },
        { path: 'Thư mục/con/big.bin', blob: new Blob([b]) },
        { path: 'empty.txt', blob: new Blob([c]) },
      ], { name: 'Thư mục.zip' });

      expect(file.name).toBe('Thư mục.zip');
      expect(result.size).toBeGreaterThan(b.length);

      const dir = mkdtempSync(join(tmpdir(), 'fd-zip-test-'));
      try {
        const zipPath = join(dir, 'test.zip');
        writeFileSync(zipPath, new Uint8Array(await result.blob.arrayBuffer()));
        const out = execFileSync('python3', ['-c', `
import zipfile, json, hashlib, sys
with zipfile.ZipFile(sys.argv[1], 'r') as z:
    bad = z.testzip()
    assert bad is None, f"CRC mismatch: {bad}"
    data = {info.filename: hashlib.sha256(z.read(info.filename)).hexdigest() for info in z.infolist()}
    print(json.dumps(data, ensure_ascii=False))
`, zipPath], { encoding: 'utf8' });

        const hashes = JSON.parse(out);
        const sha = async (u8) => Buffer.from(await crypto.subtle.digest('SHA-256', u8)).toString('hex');
        expect(hashes['Thư mục/báo cáo.txt']).toBe(await sha(a));
        expect(hashes['Thư mục/con/big.bin']).toBe(await sha(b));
        expect(hashes['empty.txt']).toBe(await sha(c));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }

      // Calling dispose() revokes the object URL.
      await file.dispose();
      expect(revoked).toContain('blob:zip-test');
    } finally {
      URL.revokeObjectURL = origRevoke;
      URL.createObjectURL = origCreate;
    }
  });
});

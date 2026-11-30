'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { looksLikeUrl, buildShortUrl, formatClicks, truncate } = require('../public/validate');
const { build } = require('../scripts/build');

describe('looksLikeUrl', () => {
  test.each(['https://example.com', 'http://a.b/c?d=e', '  https://x.io  '])('accepts %s', (u) => {
    expect(looksLikeUrl(u)).toBe(true);
  });

  test.each(['', 'example.com', 'javascript:alert(1)', 'ftp://x.y', null, 12, `https://a.b/${'x'.repeat(2100)}`])(
    'rejects %p',
    (u) => {
      expect(looksLikeUrl(u)).toBe(false);
    },
  );
});

describe('formatting helpers', () => {
  test('buildShortUrl joins origin and path without double slashes', () => {
    expect(buildShortUrl('http://lb.example.com/', '/r/abc1234')).toBe('http://lb.example.com/r/abc1234');
    expect(buildShortUrl('http://lb.example.com', '/r/abc1234')).toBe('http://lb.example.com/r/abc1234');
  });

  test('formatClicks pluralises', () => {
    expect(formatClicks(1)).toBe('1 click');
    expect(formatClicks(0)).toBe('0 clicks');
    expect(formatClicks('7')).toBe('7 clicks');
    expect(formatClicks(undefined)).toBe('0 clicks');
  });

  test('truncate shortens long text with an ellipsis', () => {
    expect(truncate('short', 10)).toBe('short');
    expect(truncate('abcdefghij', 5)).toBe('abcd…');
  });

  test('exposes the API on the global object for the browser', () => {
    expect(globalThis.LinklyValidate.looksLikeUrl).toBe(looksLikeUrl);
  });
});

describe('build script', () => {
  test('copies public files and writes version.json', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'linkly-fe-'));
    const src = path.join(tmp, 'src');
    const out = path.join(tmp, 'dist');
    fs.mkdirSync(path.join(src, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(src, 'index.html'), '<html></html>');
    const { files, meta } = build({ srcDir: src, outDir: out, version: 'v9.9.9' });
    expect(files).toEqual(['index.html', 'version.json']);
    expect(meta.version).toBe('v9.9.9');
    expect(JSON.parse(fs.readFileSync(path.join(out, 'version.json'), 'utf8')).version).toBe('v9.9.9');
    expect(fs.existsSync(path.join(out, 'nested'))).toBe(false);
  });
});

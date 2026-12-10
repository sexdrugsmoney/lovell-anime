import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleHlsProxy, proxyPath} from '../lib/hls-proxy.js';

test('oynatma listesi kaynak başına bir kez imzalanır, sahte parça türü düzelir', async () => {
  const secret = 'test-secret';
  const real = globalThis.fetch;
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('master.m3u8')) return new Response('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="https://cdn.example/a.m3u8"\nhttps://cdn.example/v.m3u8\nhttps://other.example/v.m3u8\n', {headers: {'content-type': 'text/plain'}});
    if (u.includes('/seg.ts')) return new Response(Uint8Array.from([0x47, 0x40, 0x11, 0x10]), {headers: {'content-type': 'text/html'}});
    return new Response('no', {status: 404});
  };
  try {
    const path = await proxyPath(secret, 'https://player.example/master.m3u8', 'https://player.example/');
    const res = await handleHlsProxy(secret, path, null);
    const text = await res.text();
    assert.equal(res.headers.get('content-type'), 'application/vnd.apple.mpegurl');
    const tokens = new Set([...text.matchAll(/\/api\/hls\/[^?"\s]+/g)].map(m => m[0]));
    assert.equal(tokens.size, 2);
    const token = [...text.matchAll(/\/api\/hls\/([^?"\s]+)/g)].find(m => decodeURIComponent(text).includes('cdn.example'))?.[1];
    assert.ok(token);
    assert.equal((await handleHlsProxy(secret, '/api/hls/' + token, null, '?u=' + encodeURIComponent('https://evil.example/x'))).status, 403);
    const seg = await handleHlsProxy(secret, '/api/hls/' + token, null, '?u=' + encodeURIComponent('https://cdn.example/seg.ts'));
    assert.equal(seg.headers.get('content-type'), 'video/mp2t');
    assert.equal(new Uint8Array(await seg.arrayBuffer())[0], 0x47);
  } finally {
    globalThis.fetch = real;
  }
});

test('Türkçe olmayan varsayılan altyazı kendiliğinden açılmaz, Türkçe varsayılan korunur', async () => {
  const secret = 'test-secret';
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",LANGUAGE="st",AUTOSELECT=YES,DEFAULT=YES,URI="https://cdn.example/st.vtt"\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",LANGUAGE="tr",AUTOSELECT=YES,DEFAULT=YES,URI="https://cdn.example/tr.vtt"\nhttps://cdn.example/v.m3u8\n');
  try {
    const text = await (await handleHlsProxy(secret, await proxyPath(secret, 'https://player.example/master.m3u8', 'https://player.example/'), null)).text();
    const [st, tr] = text.split('\n').filter(l => l.includes('TYPE=SUBTITLES'));
    assert.match(st, /AUTOSELECT=NO,DEFAULT=NO/);
    assert.match(tr, /AUTOSELECT=YES,DEFAULT=YES/);
  } finally {
    globalThis.fetch = real;
  }
});

test('SRT altyazı geçitte WEBVTT\'ye çevrilir; Windows-1254 Türkçe harfler korunur', async () => {
  const secret = 'test-secret';
  const real = globalThis.fetch;
  const cp1254 = Uint8Array.from([...'1\r\n00:00:58,308 --> 00:01:01,853\r\n<font face="Serif">'].map(c => c.charCodeAt(0)).concat([0xfe, 0x69, 0x6d, 0x64, 0x69, 0x20, 0xdd, 0x6e, 0x73, 0x61, 0x6e, 0x20, 0xf0, 0xfd]).concat([...'</font>\r\n'].map(c => c.charCodeAt(0))));
  globalThis.fetch = async () => new Response(cp1254, {headers: {'content-type': 'application/octet-stream'}});
  try {
    const res = await handleHlsProxy(secret, await proxyPath(secret, 'https://cdn.example/Subtitle/', 'https://cdn.example/'), null);
    assert.equal(res.headers.get('content-type'), 'text/vtt; charset=utf-8');
    const text = await res.text();
    assert.ok(text.startsWith('WEBVTT\n\n1\n00:00:58.308 --> 00:01:01.853\n'));
    assert.ok(text.includes('şimdi İnsan ğı'));
    assert.ok(!text.includes('font'));
  } finally {
    globalThis.fetch = real;
  }
});

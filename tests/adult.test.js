import {test, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {ADULT_SITES, adultEmbed, searchAdult, searchPornhub, searchXvideos, searchDoeda, fetchXvideosStream, fetchDoedaStream, resetAdultState} from '../lib/adult.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; resetAdultState(); });

test('embed üretici yalnızca tanımlı site ve geçerli kimlikle çalışır', () => {
  assert.equal(adultEmbed({site: 'pornhub', id: '67e3e3dcc2b8e'})?.url, 'https://www.pornhub.com/embed/67e3e3dcc2b8e');
  assert.equal(adultEmbed({site: 'xvideos', id: 'oubhokl557b'})?.url, 'https://www.xvideos.com/embedframe/oubhokl557b');
  assert.equal(adultEmbed({site: 'xhamster', id: '14780951'})?.url, 'https://xhamster.com/embed/14780951');
  assert.equal(adultEmbed({site: 'eporner', id: 'Y5GuEHq1f23'})?.url, 'https://www.eporner.com/embed/Y5GuEHq1f23/');
  // bilinmeyen site, boş kimlik, kısa kimlik
  assert.equal(adultEmbed({site: 'yok', id: 'abcdef'}), null);
  assert.equal(adultEmbed({site: 'pornhub', id: ''}), null);
  assert.equal(adultEmbed({site: 'pornhub', id: 'ab'}), null);
});

test('embed kaydı ad, küçük resim, süre ve +18 işaretini taşır', () => {
  const e = adultEmbed({site: 'pornhub', id: '67e3e3dcc2b8e', name: 'Türk Kızı', thumb: 'https://ei.phncdn.com/a.jpg', duration: '12:34'});
  assert.equal(e.adult, true);
  assert.equal(e.kind, 'embed');
  assert.equal(e.lang, 'en');
  assert.match(e.name, /Pornhub · Türk Kızı/);
  assert.equal(e.duration, '12:34');
  // güvensiz küçük resim elenir, ham adres gömülmez
  assert.equal(adultEmbed({site: 'pornhub', id: '67e3e3dcc2b8e', thumb: 'http://x/a.jpg'}).thumb, '');
});

test('Pornhub araması API kaydını embed kaynağına çevirir', async () => {
  globalThis.fetch = async url => {
    assert.match(String(url), /pornhub\.com\/webmasters\/search\?search=turk/);
    return new Response(JSON.stringify({videos: [
      {video_id: '67e3e3dcc2b8e', title: 'Annemin Köyden Bulduğu', default_thumb: 'https://ei.phncdn.com/a.jpg', duration: '15:22', views: '1545430'},
      {video_id: '', title: 'Boş kimlik'},
    ]}));
  };
  const list = await searchPornhub('turk');
  assert.equal(list.length, 1);
  assert.equal(list[0].url, 'https://www.pornhub.com/embed/67e3e3dcc2b8e');
  assert.equal(list[0].views, 1545430);
});

test('XVideos araması sayfadaki video kimliklerini çıkarır', async () => {
  globalThis.fetch = async () => new Response(
    '<a href="https://www.xvideos.com/video.oubhokl557b/turk-kizi-izle/"><img data-src="https://img-cdn77.xvideos-cdn.com/1.jpg"></a>'
    + '<a href="https://www.xvideos.com/video.oubhokl557b/turk-kizi-izle/">tekrar</a>',
  );
  const list = await searchXvideos('turk');
  assert.equal(list.length, 1);   // aynı kimlik tek kez
  assert.equal(list[0].url, 'https://www.xvideos.com/embedframe/oubhokl557b');
  assert.equal(list[0].thumb, 'https://img-cdn77.xvideos-cdn.com/1.jpg');
});

test('arama site hatasını yutsun, boş sorgu istek atmaz', async () => {
  let calls = 0;
  globalThis.fetch = async url => {
    calls++;
    if (String(url).includes('pornhub')) throw Error('kapalı');
    return new Response(JSON.stringify({videos: [{id: 'Y5GuEHq1f23', title: 'x'}]}));
  };
  const list = await searchAdult('turk', {sites: ['pornhub', 'eporner']});
  assert.ok(list.some(x => x.site === 'eporner'));
  assert.equal(calls, 2);
  const before = calls;
  assert.deepEqual(await searchAdult('   '), []);
  assert.equal(calls, before);
});

test('XVideos HLS akışı yalnız embed sayfasındaki oynatıcı çağrısından alınır', async () => {
  globalThis.fetch = async url => {
    assert.match(String(url), /xvideos\.com\/embedframe\/oubhokl557b/);
    return new Response(`html5player.setVideoHLS('https://hls-cdn77.xvideos-cdn.com/x/hls.m3u8');`);
  };
  const list = await fetchXvideosStream({id: 'oubhokl557b'});
  assert.equal(list.length, 1);
  assert.equal(list[0].type, 'hls');
  assert.equal(list[0].direct, true);
  assert.deepEqual(await fetchXvideosStream({id: 'x'}), []);   // kısa kimlik
});

test('Doeda TR olarak işaretlenir ve video sayfası adresini üretir', () => {
  const e = adultEmbed({site: 'doeda', id: 'turk-cuckold-compilation', name: 'Türk'});
  assert.equal(e.url, 'https://www.doeda.one/turk-cuckold-compilation/');
  assert.equal(e.lang, 'tr');
  assert.equal(e.tr, true);
  assert.equal(e.adult, true);
});

test('Doeda araması ?s= sayfasındaki video bağlantılarını toplar', async () => {
  globalThis.fetch = async url => {
    assert.match(String(url), /doeda\.one\/\?s=turk/);
    return new Response(`
      <a href="https://www.doeda.one/turk-cuckold-compilation/" title="Türk Cuckold">x</a>
      <a href="https://www.doeda.one/kategori/turkce/">Kategori</a>
      <a href="https://www.doeda.one/turk-cuckold-compilation/" title="tekrar">x</a>`);
  };
  const list = await searchDoeda('turk');
  assert.equal(list.length, 1);
  assert.equal(list[0].url, 'https://www.doeda.one/turk-cuckold-compilation/');
  assert.equal(list[0].name, 'Doeda · Türk Cuckold');
});

test('Doeda akışı jetplayer ajax ucundan MP4 çıkarır, referer jetplayer olur', async () => {
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    seen.push(u);
    if (u.includes('doeda.one/turk-cuckold-compilation')) {
      return new Response('<iframe src="https://jetplayer.net/jet/play.php?vid=2fdffe95244a7855edb0aa374b3bfd01"></iframe>');
    }
    if (u.includes('ajax_sources.php')) {
      assert.equal(init.method, 'POST');
      assert.equal(init.body, 'vid=2fdffe95244a7855edb0aa374b3bfd01');
      return new Response(JSON.stringify({source: [{file: 'https://s1.jetplayer.net/2026/x.mp4', label: 'HLS', type: 'mp4'}], status: 'true'}));
    }
    return new Response('', {status: 404});
  };
  const list = await fetchDoedaStream({slug: 'turk-cuckold-compilation'});
  assert.equal(list.length, 1);
  assert.equal(list[0].url, 'https://s1.jetplayer.net/2026/x.mp4');
  assert.equal(list[0].referer, 'https://jetplayer.net/');
  assert.deepEqual(await fetchDoedaStream({slug: 'kisa'}), []);   // kısa kimlik
});

test('kayıt defterindeki her sitenin embed üreticisi ve etiketi var', () => {
  assert.ok(ADULT_SITES.length >= 5);
  for (const s of ADULT_SITES) {
    assert.ok(s.id && s.name && typeof s.embed === 'function');
    assert.ok(adultEmbed({site: s.id, id: 'abc1234'})?.url.startsWith('https://'));
  }
});
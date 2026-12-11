import {test, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {ADULT_SITES, adultEmbed, searchAdult, searchPornhub, searchXvideos, searchDoeda, searchKopeda, searchAzgin, azginItem, fetchXvideosStream, fetchDoedaStream, fetchDoedaFrame, fetchDoedaCategory, fetchDoedaRandom, fetchKopedaStream, resetAdultState} from '../lib/adult.js';
import {adultCode, adultCodeOk} from '../lib/adult-gate.js';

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

test('Doeda çerçevesi komple siteyi değil jetplayer oynatıcısını verir', async () => {
  globalThis.fetch = async () => new Response(
    '<iframe src="https://jetplayer.net/jet/play.php?vid=0a7d4226c017c081fcbb79424d1768e5"></iframe>',
  );
  const src = await fetchDoedaFrame({slug: 'turk-cuckold-compilation'});
  assert.equal(src, 'https://jetplayer.net/jet/play.php?vid=0a7d4226c017c081fcbb79424d1768e5');
  assert.ok(!/doeda\.one\/turk/.test(src));
  assert.equal(await fetchDoedaFrame({slug: 'kisa'}), '');
});

test('Doeda kategori sayfasından kart çıkarır, kategori önekini eler', async () => {
  globalThis.fetch = async url => {
    assert.match(String(url), /doeda\.one\/category\/amator-101\//);
    return new Response(`
      <div class="thumb"><a class="clip-link" data-id="67485" title="Türk Kızı" href="https://www.doeda.one/turk-kizi-video-bir/">
        <span class="clip"><img src="https://www.doeda.one/wp-content/uploads/2026/12/x-320x180.jpg"></span></a></div>
      <a class="clip-link" title="İkinci" href="https://www.doeda.one/ikinci-video-iki/">
        <img src="https://www.doeda.one/wp-content/uploads/2026/12/y-320x180.jpg"></a>`);
  };
  const list = await fetchDoedaCategory('amator-101', {limit: 5});
  assert.equal(list.length, 2);
  assert.equal(list[0].url, 'https://www.doeda.one/turk-kizi-video-bir/');
  assert.equal(list[0].thumb, 'https://www.doeda.one/wp-content/uploads/2026/12/x.jpg');   // boyut eki atılır
  assert.equal(list[0].name, 'Doeda · Türk Kızı');
});

test('gizli kapı kodu anahtara bağlıdır: aynı anahtar aynı, başka anahtar farklı kod', async () => {
  const a = await adultCode({}, 'abcdefghjk');
  const b = await adultCode({}, 'abcdefghjk');
  const c = await adultCode({}, 'zyxwvutsrq');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[a-z2-9]{5}-[a-z2-9]{5}$/);   // I/O/0/1 yok
  assert.equal(await adultCode({}, ''), '');
  // doğrulama büyük/küçük harf ve tireden bağımsız
  assert.equal(await adultCodeOk({}, 'abcdefghjk', a), true);
  assert.equal(await adultCodeOk({}, 'abcdefghjk', a.toUpperCase().replace('-', '')), true);
  assert.equal(await adultCodeOk({}, 'abcdefghjk', 'yanlis-kod'), false);
  assert.equal(await adultCodeOk({}, '', a), false);
  // tuz değişince kod da değişir
  assert.notEqual(await adultCode({ADULT_SALT: 'baska'}, 'abcdefghjk'), a);
});

test('Kopeda araması /video/ adresli kartları toplar, akışı HLS e çevirir', async () => {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/?s=')) {
      return new Response('<a class="clip-link" data-id="1" title="Türk Kızı" href="https://www.kopeda.com/video/turk-kizi-video-bir/">'
        + '<img src="https://cdn.kopeda.com/wp-content/uploads/2026/12/x-330x185.jpg"></a>');
    }
    if (u.endsWith('/video/turk-kizi-video-bir/')) {
      return new Response('<iframe src="/pornolar/ks1.html"></iframe>');
    }
    if (u.includes('/pornolar/ks1.html')) {
      return new Response(`var API_URL = "https://api.example/url.php?id=ks1";`);
    }
    if (u.includes('api.example')) return new Response(JSON.stringify({url: 'https://cdn.example/x.m3u8'}));
    return new Response('', {status: 404});
  };
  const list = await searchKopeda('turk');
  assert.equal(list.length, 1);
  assert.equal(list[0].url, 'https://www.kopeda.com/video/turk-kizi-video-bir/');
  const streams = await fetchKopedaStream({slug: list[0].id.replace(/^kopeda-/, '')});
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://cdn.example/x.m3u8');
  assert.equal(streams[0].type, 'hls');
});

test('Azgın gönderisi gofile bağlantısı, görsel, açıklama ve puanla döner', async () => {
  globalThis.fetch = async () => new Response(`
    <title>Evli Çift - Azgın Kızlar</title>
    <meta property="og:image" content="https://azginkizlar.com/wp-content/uploads/2026/12/x.png">
    <meta name="description" content="Açıklama metni">
    <p>Boşalma Keyfi: 7.7/10</p><a href="https://gofile.io/d/49oOK902">İfşaya Git</a>`);
  const item = await azginItem('turk-ifsa-evli-cift');
  assert.equal(item.gofile, 'https://gofile.io/d/49oOK902');
  assert.equal(item.score, '7.7');
  assert.equal(item.link, true);
  assert.equal(item.thumb, 'https://azginkizlar.com/wp-content/uploads/2026/12/x.png');
  assert.ok(item.desc.length > 5);
});

test('gofile bağlantısı olmayan Azgın gönderisi elenir', async () => {
  globalThis.fetch = async () => new Response('<title>Boş</title><p>açıklama</p>');
  assert.equal(await azginItem('bir-gonderi-adi'), null);
});

test('rulet rastgele kategori sayfasından tek video döner', async () => {
  globalThis.fetch = async url => {
    assert.match(String(url), /doeda\.one\/category\//);
    return new Response('<a class="clip-link" title="Rastgele Video" href="https://www.doeda.one/rastgele-bir-video-adi/">'
      + '<img src="https://www.doeda.one/wp-content/uploads/x-320x180.jpg"></a>');
  };
  const item = await fetchDoedaRandom({shelves: ['turk-101', 'milf']});
  assert.equal(item.url, 'https://www.doeda.one/rastgele-bir-video-adi/');
  assert.ok(item.cat === 'turk-101' || item.cat === 'milf');
});

test('kayıt defterindeki her sitenin embed üreticisi ve etiketi var', () => {
  assert.ok(ADULT_SITES.length >= 5);
  for (const s of ADULT_SITES) {
    assert.ok(s.id && s.name && typeof s.embed === 'function');
    assert.ok(adultEmbed({site: s.id, id: 'abc1234'})?.url.startsWith('https://'));
  }
});
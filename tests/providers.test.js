import {test, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {buildEmbeds, isTurkishSource, isTurkishEmbed, fetchRemoteSources, fetchDizi78Embed, fetchHdFilmizleEmbed, fetchZenkaiiReanime, fetchAnimecixEmbed, fetchTurkanimeEmbed, fetchFilmizyonDub, fetchAnimeizleSources, fetchAnimelerEmbed, fetchSinemaizleDub, pickSinemaizle, parseSinemaizleKeys, fetchDiziYouDub, fetchDizillaDub, fetchHdFilmCehennemiDub, fetchFullHdDub, fetchCloseLoadDub, fetchDizifonEmbed, fetchDizimomDub, normalizeSources, resetProviderState} from '../lib/providers.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; resetProviderState(); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const jsonRes = (data, status = 200) => ({ok: status < 400, status, json: async () => data});

test('yabancı dildeki embed oynatıcıları üretilmez', () => {
  for (const [kind, id, alId] of [['movie', 372058, null], ['tv', 94605, null], ['tv', 127532, 151807], ['al', 21, null]]) {
    const list = buildEmbeds(kind, id, alId, 1, 1, {malId: 52299});
    assert.ok(list.every(e => isTurkishEmbed(e)), `${kind}/${id} yalnızca Türkçe embed döner`);
    assert.ok(!list.some(e => /vidsrc|vidly|videasy|2embed|anixo|megaplay/i.test(e.url)));
  }
});

test('Türkçe süzgeç: dublaj ve Türkçe altyazı izi kalır, diğer diller elenir', () => {
  assert.equal(isTurkishSource({name: 'JetFilm · Dublaj', lang: 'tr', dub: true}), true);
  assert.equal(isTurkishSource({name: 'Orijinal ses', lang: 'en', subtitles: [{lang: 'tr', url: 'https://x/tr.vtt'}]}), true);
  assert.equal(isTurkishSource({name: 'MovieBoxIN Hindi Audio (CNC) · 1080p', lang: 'hi'}), false);
  assert.equal(isTurkishSource({name: 'Orijinal ses', subtitles: [{lang: 'en'}]}), false);
  assert.equal(isTurkishEmbed({id: 'tr-arsiv', tr: true, lang: 'sub'}), true);
  assert.equal(isTurkishEmbed({id: 'vidly', name: 'Vidly'}), false);
  assert.equal(isTurkishEmbed({id: 'anixo-sub', lang: 'sub', anime: true}), false);
});

test('Zenkaii ReAnime gömüsü FlixCloud adresine yönlendirir', async () => {
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /zenkaii\.pages\.dev\/api\/embed\/reanime\?id=195539&ep=1&audio=sub/);
    assert.equal(init.redirect, 'manual');
    return {ok: false, status: 302, headers: {get: k => k === 'location' ? 'https://flixcloud.cc/e/doh59dcdu2qx?v=2' : null}, text: async () => ''};
  };
  const list = await fetchZenkaiiReanime({alId: 195539, episode: 1});
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'reanime');
  assert.equal(list[0].url, 'https://flixcloud.cc/e/doh59dcdu2qx?v=2');
  assert.equal(list[0].lang, 'sub');
});

test('AnimeciX Tau Video Türkçe altyazılı gömü döner, reklam hostlarını almaz', async () => {
  const seen = [];
  globalThis.fetch = async url => {
    seen.push(String(url));
    if (String(url).includes('/secure/search/')) {
      return jsonRes({results: [
        {id: 9, name: 'Naruto x UT', name_english: 'Naruto x UT', mal_id: 10075, year: 2011},
        {id: 11130, name: 'Sousou no Frieren', name_english: "Frieren: Beyond Journey's End", mal_id: 52991, anilist_id: 0, year: 2023},
      ]});
    }
    if (String(url).includes('episode-videos-points')) {
      return jsonRes({videos: [
        {language: 'tr', extra: 'HakaiRyuu', name: 'Tau Video', url: 'https://tau-video.xyz/embed/abc123'},
        {language: 'tr', extra: 'Shikisubs', name: 'Doodstream', url: 'https://doodstream.com/e/ads'},
        {language: 'en', extra: 'Eng', name: 'Tau Video', url: 'https://tau-video.xyz/embed/enonly'},
      ]});
    }
    throw Error('beklenmeyen ' + url);
  };
  const list = await fetchAnimecixEmbed({malId: 52991, titles: ['Frieren: Beyond Journey\'s End'], year: 2023, season: 1, episode: 1});
  assert.equal(list.length, 1);
  assert.equal(list[0].url, 'https://tau-video.xyz/embed/abc123');
  assert.equal(list[0].tr, true);
  assert.equal(list[0].lang, 'sub');
  assert.match(list[0].name, /HakaiRyuu/);
  assert.match(seen[0], /secure\/search\/Frieren/);
  assert.match(seen[1], /titleId=11130&episode=1&season=1/);
});

test('TurkAnime: imzalı sarmalayıcıdan içteki host gömülür, reklam hostları ve sahte host alınmaz', async () => {
  const textRes = (body, status = 200) => ({ok: status < 400, status, text: async () => body});
  const btn = (id, fansub, label) => `<button class="btn izle-kaynak-btn" data-source="https://turkanime.to/embed/${id}?expires=1&amp;signature=ab" data-fansub="${fansub}" data-kaynak-id="${id}" data-yukleyen="1">
    <span class="fa fa-play fa-fw"></span> ${label}
  </button>`;
  const frames = {1: 'https://sendvid.com/embed/abc', 2: 'https://doodstream.com/e/ads', 3: 'https://evil.example/shell.php', 4: 'https://video.sibnet.ru/shell.php?videoid=42'};
  const seen = [];
  globalThis.fetch = async url => {
    const u = String(url);
    seen.push(u);
    if (u.includes('graphql.anilist.co')) return jsonRes({data: {Media: {title: {romaji: 'SOUSOU NO FRIEREN', english: "Frieren: Beyond Journey's End"}, synonyms: []}}});
    if (u.endsWith('/ajax/tamliste')) return textRes('<a href="https://turkanime.to/anime/sousou-no-frieren/" rel="dofollow" title="Sousou no Frieren">x</a>');
    if (u.endsWith('/video/sousou-no-frieren-3-bolum/')) return textRes(`
      <button class="btn izle-kaynak-btn" data-fansub-sec="7"><span class="fa fa-heart fa-fw"></span> HolySubs</button>
      ${btn(1, 7, 'SENDVID')}${btn(2, 7, 'DOODSTREAM')}${btn(3, 7, 'SIBNET')}${btn(4, 7, 'SIBNET')}`);
    const id = u.match(/\/embed\/(\d+)\?/)?.[1];
    if (id) return textRes(`<iframe  src="${frames[id]}" allowfullscreen></iframe>`);
    throw Error('beklenmeyen ' + u);
  };
  const list = await fetchTurkanimeEmbed({alId: 154587, episode: 3});
  assert.deepEqual(list.map(e => e.url), ['https://sendvid.com/embed/abc', 'https://video.sibnet.ru/shell.php?videoid=42']);
  assert.equal(list[0].name, 'HolySubs · SendVid');
  assert.equal(list[0].lang, 'sub');
  assert.equal(list[0].tr, true);
  assert.equal(list[0].referrer, 'no-referrer');
  assert.ok(!seen.some(u => u.includes('/embed/2?')), 'reklam hostunun sarmalayıcısı hiç açılmaz');
  assert.deepEqual(await fetchTurkanimeEmbed({titles: ['Frieren'], episode: 1}), [], 'AniList/MAL id olmadan eşleştirme yapılmaz');
});

test('uzak kaynaklar: yavaş servis beklenmez, biten sonuçlar döner', async () => {
  globalThis.fetch = async url => {
    if (String(url).startsWith('https://ant.example/')) { await sleep(400); return jsonRes({sources: [{url: 'https://cdn.example/a.m3u8', name: 'AnimeciX'}]}); }
    if (String(url).startsWith('https://vr.example/')) return jsonRes({sources: [{url: 'https://cdn.example/b.mp4', server: 'S1', quality: '1080p'}]});
    throw Error('beklenmeyen ' + url);
  };
  const t0 = Date.now();
  const r = await fetchRemoteSources({kind: 'tv', id: 1, season: 1, episode: 1}, {anthologyUrl: 'https://ant.example', vidrockUrl: 'https://vr.example', deadline: 120});
  assert.ok(Date.now() - t0 < 350, 'süre sınırında dönmeli');
  assert.deepEqual(r.sources.map(s => s.url), ['https://cdn.example/b.mp4']);
  assert.deepEqual(r.timedOut, ['anthology']);
  assert.equal(r.report.find(x => x.id === 'vidrock').count, 1);
});

test('uzak kaynaklar: başlık ipucu iletilir, güvensiz ve Referer isteyen akışlar elenir', async () => {
  let seen;
  globalThis.fetch = async url => {
    seen = new URL(url);
    return jsonRes({sources: [
      {url: 'https://cdn.example/ok.m3u8', name: 'TR', lang: 'tr', quality: '1080p'},
      {url: 'http://cdn.example/insecure.mp4', name: 'x'},
      {url: 'https://cdn.example/ref.m3u8', name: 'y', needsReferer: true},
      {url: 'https://cdn.example/ok.m3u8', name: 'dup'},
      {url: 'https://cdn.example/sub.mp4', name: 'z', subtitles: [{url: 'https://cdn.example/s.vtt', lang: 'tr'}, {url: 'http://bad/s.vtt'}]},
    ]});
  };
  const r = await fetchRemoteSources({kind: 'movie', id: 372058, hint: {title: 'Senin Adın', original: '君の名は。', year: '2016', imdb: 'tt5311514'}}, {anthologyUrl: 'https://ant.example/'});
  assert.equal(seen.pathname, '/api/all');
  assert.equal(seen.searchParams.get('title'), 'Senin Adın');
  assert.equal(seen.searchParams.get('imdb'), 'tt5311514');
  assert.equal(seen.searchParams.get('type'), 'movie');
  assert.deepEqual(r.sources.map(s => s.url), ['https://cdn.example/ok.m3u8', 'https://cdn.example/sub.mp4']);
  assert.equal(r.sources[0].name, 'TR · 1080p');
  assert.equal(r.sources[0].type, 'hls');
  assert.equal(r.sources[1].subtitles.length, 1);
});

test('uzak kaynaklar: AniList kimlikli başlıklar TMDB servislerine gönderilmez, hata raporlanır', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return jsonRes({}, 500); };
  const al = await fetchRemoteSources({kind: 'al', id: 21}, {anthologyUrl: 'https://ant.example', vidrockUrl: 'https://vr.example'});
  assert.equal(calls, 0);
  assert.deepEqual(al.sources, []);
  const tv = await fetchRemoteSources({kind: 'tv', id: 1}, {anthologyUrl: 'https://ant.example', deadline: 500});
  assert.equal(tv.report[0].ok, false);
  assert.match(tv.report[0].error, /HTTP 500/);
});

test('Türkçe dublaj tek biçimde işaretlenir ve en öne alınır', async () => {
  globalThis.fetch = async () => jsonRes({sources: [
    {url: 'https://cdn.example/sub.m3u8', name: 'DiziYou · Altyazılı', lang: 'tr'},
    {url: 'https://cdn.example/dub1.m3u8', name: 'SineWix (TR Dublaj)', lang: 'tr-dub'},
    {url: 'https://cdn.example/dub2.m3u8', name: 'DiziYou · Türkçe Dublaj', lang: 'tr'},
  ]});
  const r = await fetchRemoteSources({kind: 'tv', id: 1}, {anthologyUrl: 'https://ant.example'});
  assert.deepEqual(r.sources.map(s => [s.name, s.lang, !!s.dub]), [
    ['SineWix (TR Dublaj)', 'tr', true], ['DiziYou · Türkçe Dublaj', 'tr', true], ['DiziYou · Altyazılı', 'tr', false]]);
});

test('Dizi78 aramada yıl ve ad eşleşen filmin gömme oynatıcısını alır', async () => {
  const search = `<a href="https://dizi83.life/film/baska-film"><span>1999</span></a><a href="https://dizi83.life/film/harry-potter-ve-felsefe-tasi"><span>2001</span></a><a href="https://dizi83.life/dizi/harry-potter"><span>2001</span></a>`;
  const page = `<iframe src="https://player.example/player/abcdefghijk" title="film"></iframe><iframe src="javascript:alert(1)"></iframe>`;
  globalThis.fetch = async url => ({ok: true, status: 200, text: async () => String(url).includes('/ara?') ? search : page});
  const hit = await fetchDizi78Embed({kind: 'movie', titles: ['Harry Potter ve Felsefe Taşı'], year: '2001'});
  assert.equal(hit.length, 1);
  assert.equal(hit[0].name, 'Dizi78');
  assert.equal(hit[0].url, 'https://player.example/player/abcdefghijk');
  assert.equal(hit[0].dub, true);
  assert.equal(hit[0].pin, true);
  const en = await fetchDizi78Embed({kind: 'movie', titles: ['Harry Potter and the Sorcerer\'s Stone'], year: '2001'});
  assert.equal(en[0]?.url, 'https://player.example/player/abcdefghijk');
  const miss = await fetchDizi78Embed({kind: 'movie', titles: ['Harry Potter ve Felsefe Taşı'], year: '1990'});
  assert.deepEqual(miss, []);
});

test('DiziYou dublaj ve Türkçe altyazılı HLS adreslerini player id ile üretir', async () => {
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('/?s=')) return new Response('<a href="https://www.diziyou.love/breaking-bad2/">x</a><a href="https://www.diziyou.love/breaking-bad-5-sezon-16-bolum/">Breaking Bad</a>');
    if (u.includes('breaking-bad-1-sezon-1-bolum')) return new Response('<span class="diziyouOption" id="turkceDublaj"></span><iframe id="diziyouPlayer" src="https://www.diziyou.love/player/10551.html"></iframe>');
    if (u.endsWith('/subtitles/10551/tr.vtt')) return new Response('WEBVTT\n\n1');
    return new Response('', {status: 404});
  };
  const hit = await fetchDiziYouDub({kind: 'tv', titles: ['Breaking Bad'], season: 1, episode: 1});
  assert.equal(hit.length, 2);
  assert.equal(hit[0].url, 'https://storage.diziyou.love/episodes/10551_tr/play.m3u8');
  assert.equal(hit[0].dub, true);
  assert.equal(hit[0].name, 'DiziYou · Dublaj');
  assert.equal(hit[1].url, 'https://storage.diziyou.love/episodes/10551/play.m3u8');
  assert.equal(hit[1].dub, false);
  assert.equal(hit[1].subtitles[0].lang, 'tr');
  assert.deepEqual(await fetchDiziYouDub({kind: 'movie', titles: ['Breaking Bad']}), []);
});

test('Dizilla dublaj pichive iframe\'inden m3u8 çözer', async () => {
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('dizilla.la') && u.includes('sezon')) {
      return new Response('{"key":"dub-1","lang":"dub","langLabel":"Türkçe Dublaj","src":"https://four.pichive.online/iframe.php?v=abc123"}');
    }
    if (u.includes('iframe.php')) return new Response("openPlayer('tok123')");
    if (u.includes('source2.php')) return new Response(JSON.stringify({playlist: [{sources: [{file: 'https://cdn.example/master.m3u8'}]}]}));
    return new Response('', {status: 404});
  };
  const hit = await fetchDizillaDub({kind: 'tv', titles: ['Breaking Bad'], season: 1, episode: 1});
  assert.equal(hit.length, 1);
  assert.equal(hit[0].url, 'https://cdn.example/master.m3u8');
  assert.equal(hit[0].dub, true);
  assert.equal(hit[0].name, 'Dizilla · Dublaj');
});

test('HDFilmCehennemi TR alternatifinden packed file_link çözer', async () => {
  const b64 = Buffer.from('https://cdn.example/hdfc.m3u8').toString('base64');
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('/search?q=')) return new Response(JSON.stringify({results: ['<h4 class="title">Inception</h4><a href="https://www.hdfilmcehennemi.nl/inception-izle/">']}));
    if (u.endsWith('/inception-izle/') || u.includes('/inception-izle')) {
      return new Response('<div class="alternative-links" data-lang="tr"><button class="alternative-link" data-video="9">Vip TR</button></div>');
    }
    if (u.includes('/video/9/')) return new Response('{"html":"data-src=\\"https://www.hdfilmcehennemi.nl/playerr/abc\\""}');
    if (u.includes('/playerr/')) return new Response(`file_link="${b64}";`);
    return new Response('', {status: 404});
  };
  const hit = await fetchHdFilmCehennemiDub({kind: 'movie', titles: ['Inception'], year: '2010'});
  assert.equal(hit.length, 1);
  assert.equal(hit[0].url, 'https://cdn.example/hdfc.m3u8');
  assert.equal(hit[0].dub, true);
});

test('FullHDFilmizlesene scx TR kaydından VidMoly m3u8 alır', async () => {
  const embed = 'https://vidmoly.to/embed-abc.html';
  const enc = Buffer.from(embed).toString('base64').replace(/[a-zA-Z]/g, c => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('/arama/')) return new Response('<a href="https://www.fullhdfilmizlesene.now/inception-izle/">Inception</a>');
    if (u.includes('inception-izle')) return new Response(`var scx = {"atom":{"sx":{"t":{"tr":"${enc}"}}}};`);
    if (u.includes('vidmoly.to')) return new Response("file: 'https://cdn.example/fullhd.m3u8'");
    return new Response('', {status: 404});
  };
  const hit = await fetchFullHdDub({kind: 'movie', titles: ['Inception'], year: '2010'});
  assert.equal(hit.length, 1);
  assert.equal(hit[0].url, 'https://cdn.example/fullhd.m3u8');
  assert.equal(hit[0].name, 'FullHDFilmizlesene · Dublaj');
});

test('Dizifon bölüm sayfasındaki OK.ru gömüsünü Türkçe iframe olarak döner', async () => {
  const gomodAt = link => link;
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('/?s=')) {
      return new Response('<a href="https://www.dizifon.cc/dizi/signal-izle/">Signal</a>');
    }
    if (u.includes('/bolum/')) {
      // sayfa gövdesinde bölüm numarası geçer (kod bunu doğrular)
      return new Response(`<h1>Signal 1-bolum</h1><p>Türkçe Altyazı</p><iframe src="//odnoklassniki.ru/videoembed/18001574824671"></iframe>`);
    }
    return new Response('', {status: 404});
  };
  const hit = await fetchDizifonEmbed({kind: 'tv', titles: ['Signal'], season: 1, episode: 1});
  assert.equal(hit.length, 1);
  // odnoklassniki.ru → ok.ru çevrilir; iframe için doğru adres bu
  assert.equal(hit[0].url, gomodAt('https://ok.ru/videoembed/18001574824671'));
  assert.equal(hit[0].kind, 'embed');
  assert.equal(hit[0].lang, 'tr');
  assert.equal(hit[0].dub, false);   // sayfada "Türkçe Altyazı" yazıyor
  assert.deepEqual(await fetchDizifonEmbed({kind: 'movie', titles: ['Signal']}), []);
});

test('DiziDAD aramadan bölüme gidip dublaj çerçevesini döner', async () => {
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('/?s=')) {
      return new Response('<a class="dd-archive-art" href="https://www.dizidad.com/diziler/3-breaking-bad-izle-hd1/">x</a>');
    }
    if (u.includes('/diziler/3-breaking-bad-izle-hd1/')) {
      return new Response('<a href="https://www.dizidad.com/i-a-a-a-breaking-bad-1-sezon-1-bolum-izle-hd-full/">1. Bölüm</a>');
    }
    if (u.includes('1-sezon-1-bolum')) {
      return new Response('<p>Türkçe Dublaj</p><iframe src="https://peacemakerst.com/tv/video/beeb1024d6d782530220e25ff8b80caa"></iframe>');
    }
    return new Response('', {status: 404});
  };
  const hit = await fetchDizimomDub({kind: 'tv', titles: ['Breaking Bad'], season: 1, episode: 1});
  assert.equal(hit.length, 1);
  assert.equal(hit[0].url, 'https://peacemakerst.com/tv/video/beeb1024d6d782530220e25ff8b80caa');
  assert.equal(hit[0].kind, 'embed');
  assert.equal(hit[0].dub, true);
  assert.deepEqual(await fetchDizimomDub({kind: 'movie', titles: ['Breaking Bad']}), []);
});

test('CloseLoad lema id + packed POST ile HLS çözer', async () => {
  const innerB64 = Buffer.from('|https://cdn.example/cl.m3u8', 'utf8').toString('base64');
  const b64 = Buffer.from(innerB64.split('').reverse().join(''), 'utf8').toString('base64');
  const packed = `eval(function(p,a,c,k,e,d){return p}('("${b64}")',62,1,''.split('|'),0,{}))`;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/lema/v1/search')) return new Response(JSON.stringify({closeload_id: 'vid1'}));
    if (u.includes('/video/embed/vid1/') && init.method === 'POST') return new Response(packed);
    if (u.includes('/video/embed/vid1/')) return new Response('var h = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";');
    return new Response('', {status: 404});
  };
  const hit = await fetchCloseLoadDub({kind: 'movie', id: 27205, titles: ['Inception']});
  assert.equal(hit.length, 1);
  assert.equal(hit[0].url, 'https://cdn.example/cl.m3u8');
  assert.equal(hit[0].name, 'FilmMakinesi · Dublaj');
});

test('HDFilmizle Türkçe iframe döner, yalnızca İngilizce olanı almaz', async () => {
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.endsWith('/search/')) return new Response(JSON.stringify([
      {name: 'Başka', year: 1999, slug: 'baska-film'},
      {name: 'Harry Potter 1 Felsefe Taşı', year: 2001, slug: 'harry-potter-1-felsefe-tasi-hdf-izle-1'},
    ]));
    if (u.endsWith('.to/')) return new Response('<meta name="csrf-token" content="tok">', {headers: {'content-type': 'text/html', 'set-cookie': 'XSRF-TOKEN=abc; Path=/'}});
    return new Response('let parts=[{"lang":"en","data":"<iframe src=\\"https://player.example/en\\"></iframe>"},{"lang":"tr","data":"<iframe src=\\"https://vidmoxy.com/ml/v1x93f91898\\"></iframe>"}];');
  };
  const hit = await fetchHdFilmizleEmbed({kind: 'movie', titles: ['Harry Potter ve Felsefe Taşı'], year: '2001'});
  assert.equal(hit.length, 1);
  assert.equal(hit[0].url, 'https://vidmoxy.com/ml/v1x93f91898');
  assert.equal(hit[0].pin, true);
  assert.equal(hit[0].name, 'HDFilmizle');
});

test('geçersiz ya da boş adresler yok sayılır', async () => {
  globalThis.fetch = async () => { throw Error('çağrılmamalı'); };
  const r = await fetchRemoteSources({kind: 'tv', id: 1}, {anthologyUrl: '\n', vidrockUrl: 'http://insecure.example', cineproUrl: ''});
  assert.deepEqual(r, {sources: [], report: [], timedOut: []});
  assert.deepEqual(normalizeSources([{url: 'javascript:alert(1)'}, null, {url: 'https://a.example/x.mpd'}], 'x').map(s => s.type), ['dash']);
});

test('devre kesici: hata veren servis kısa süre tekrar sorulmaz, yavaş servis kesilmez', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return jsonRes({}, 404); };
  const cfg = {cineproUrl: 'https://cine.example', deadline: 500};
  const first = await fetchRemoteSources({kind: 'tv', id: 1}, cfg);
  assert.match(first.report[0].error, /HTTP 404/);
  const second = await fetchRemoteSources({kind: 'tv', id: 1}, cfg);
  assert.equal(calls, 1);
  assert.match(second.report[0].error, /atlandı/);
  // Zaman aşımı "kapalı" sayılmaz
  resetProviderState();
  globalThis.fetch = async () => { await sleep(300); return jsonRes({sources: []}); };
  const slow = await fetchRemoteSources({kind: 'tv', id: 1}, {anthologyUrl: 'https://ant.example', deadline: 60});
  assert.deepEqual(slow.timedOut, ['anthology']);
  let again = 0;
  globalThis.fetch = async () => { again++; return jsonRes({sources: []}); };
  await fetchRemoteSources({kind: 'tv', id: 1}, {anthologyUrl: 'https://ant.example', deadline: 500});
  assert.equal(again, 1);
});

test('gömme adresleri Mail, OK, Drive ve Sibnet biçimine çevrilir', async () => {
  const {toEmbedUrl} = await import('../lib/providers.js');
  assert.equal(toEmbedUrl('https://drive.google.com/file/d/abc_123/view'), 'https://drive.google.com/file/d/abc_123/preview');
  assert.equal(toEmbedUrl('https://ok.ru/video/1888128207418'), 'https://ok.ru/videoembed/1888128207418');
  assert.equal(toEmbedUrl('https://video.sibnet.ru/video12345'), 'https://video.sibnet.ru/shell.php?videoid=12345');
  assert.equal(toEmbedUrl('https://my.mail.ru/video/embed/917'), 'https://my.mail.ru/video/embed/917');
  assert.equal(toEmbedUrl('javascript:alert(1)'), '');
});

test('Türkçe fansub arşivi: AniList + bölüm → sıralı fansub embed\'leri', async () => {
  const {fetchTrArchive} = await import('../lib/providers.js');
  let asked;
  globalThis.fetch = async url => {
    asked = String(url);
    return jsonRes({anilist: 999, bolumler: [
      {n: 1, src: [['SIBNET', 'A', 'https://video.sibnet.ru/shell.php?videoid=1', 'ok'], ['MAIL', 'Grup', 'https://my.mail.ru/video/embed/1', 'ok'], ['UQLOAD', 'Grup', 'https://uqload.com/embed-x.html', 'ok'], ['VK', 'B', 'https://href.li/?https://vk.com/video_ext.php?oid=1&id=2', 'ok'], ['UQLOAD', 'C', 'https://uqload.com/embed-y.html', null], ['MEGA', 'D', 'https://mega.nz/embed/x', 'ok']]},
      {n: 2, src: [['UQLOAD', 'Grup', 'https://uqload.com/embed-2.html', 'ok']]},
    ]});
  };
  const list = await fetchTrArchive({index: {map: {999: 'ornek-anime'}}, alId: 999, episode: 1});
  assert.match(asked, /\/public\/data\/anime\/ornek-anime\.json$/);
  assert.deepEqual(list.map(e => e.name), ['Grup · Uqload', 'Grup · Mail.ru', 'B · VK', 'A · Sibnet', 'C · Uqload'], 'doğrulanmışlar önce, Mega gömülmez');
  assert.equal(list[2].url, 'https://vk.com/video_ext.php?oid=1&id=2', 'href.li sarmalayıcısı çıkarılır');
  assert.ok(list.every(e => e.tr && e.referrer === 'no-referrer' && e.lang === 'sub'));
  assert.deepEqual(await fetchTrArchive({index: {map: {}}, alId: 1, episode: 1}), [], 'dizinde yoksa istek atılmaz');
  assert.deepEqual(await fetchTrArchive({index: {map: {999: 'ornek-anime'}}, alId: 999, episode: 7}), []);
});

test('Türkçe altyazı: anahtar yoksa istek atılmaz, varsa srt/vtt listesi döner', async () => {
  const {fetchTurkishSubs} = await import('../lib/providers.js');
  let calls = 0;
  globalThis.fetch = async url => { calls++; assert.match(String(url), /language=tr/); return jsonRes([{url: 'https://sub.example/1.srt', format: 'srt', release: 'Arcane.S01E01'}, {url: 'http://bad/2.srt', format: 'srt'}, {url: 'https://sub.example/3.ass', format: 'ass'}]); };
  assert.deepEqual(await fetchTurkishSubs({kind: 'tv', id: 1, key: ''}), []);
  assert.equal(calls, 0);
  const subs = await fetchTurkishSubs({kind: 'tv', id: 94605, season: 1, episode: 1, key: 'k'});
  assert.deepEqual(subs.map(s => [s.type, s.url]), [['srt', 'https://sub.example/1.srt']]);
  assert.match(subs[0].label, /^Türkçe · Arcane/);
});


test('verified Turkish YouTube film is restricted to its exact TMDB movie', () => {
  const source = buildEmbeds('movie', 984249, null, 1, 1).find(e => e.id === 'weco-ruthless-tr');
  assert.ok(source);
  assert.equal(source.url, 'https://www.youtube.com/embed/4T726OAFonM?rel=0');
  assert.equal(source.lang, 'tr');
  assert.equal(source.dub, true);
  assert.equal(source.kind, 'embed');
  for (const [kind, id] of [['tv', 984249], ['al', 984249], ['movie', 37504], ['movie', 100575], ['movie', '984249other']]) {
    assert.ok(!buildEmbeds(kind, id, null, 1, 1).some(e => e.id === source.id));
  }
});


test('dub flags and provider names do not invent Turkish audio', async () => {
  const list = normalizeSources([
    {url: 'https://cdn.example/en.m3u8', lang: 'en', dub: true},
    {url: 'https://cdn.example/unknown.m3u8', dub: true},
    {url: 'https://cdn.example/name.m3u8', name: 'Dublaj'},
    {url: 'https://cdn.example/tr.m3u8', language: 'tr-TR', dub: true},
  ], 'test');
  assert.equal(list[0].lang, 'en');
  assert.equal(list[1].lang, undefined);
  assert.equal(list[2].lang, undefined);
  assert.equal(list[2].dub, undefined);
  assert.equal(list[3].lang, 'tr');
  assert.equal(list[3].dub, true);
  assert.equal(normalizeSources([{url: 'https://cdn.example/compact.m3u8', lang: 'trdub'}], 'test')[0].lang, 'tr');
  globalThis.fetch = async () => jsonRes({sources: [{url: 'https://cdn.example/no-language.m3u8'}]});
  const remote = await fetchRemoteSources({kind: 'movie', id: 1}, {anthologyUrl: 'https://ant.example'});
  assert.equal(remote.sources[0].lang, undefined);
  assert.equal(remote.sources[0].name, 'Anthology');
});

test('Filmizyon: IMDb kimliğinden vixolity HLS adresi, Türkçe ses izi varsa dublaj, yoksa altyazılı', async () => {
  const asked = [];
  globalThis.fetch = async url => {
    const u = String(url);
    asked.push(u);
    const media = '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Türkçe",LANGUAGE="tr",URI="https://ha.vixolity.com/vtt/x/sub_tr.gif"\nhttps://ha.vixolity.com/mm/x/v.gif\n';
    if (u.endsWith('/vtt/x/sub_tr.gif')) return new Response('#EXTM3U\n#EXTINF:6934.2,\nhttps://ha.vixolity.com/vtt/x/sub_tr.jpg\n#EXT-X-ENDLIST\n');
    if (u.endsWith('/vs/tt0133093')) return new Response('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Türkçe",LANGUAGE="tr",URI="https://ha.vixolity.com/a1.gif"\n' + media);
    if (u.endsWith('/vs/tt0903747/s1/e03')) return new Response('#EXTM3U\n' + media);
    if (u.endsWith('/vs/tt0000002')) return new Response('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",URI="https://ha.vixolity.com/a.gif"\nhttps://ha.vixolity.com/v.gif\n');
    return new Response('404 Not Found', {status: 404});
  };
  const film = await fetchFilmizyonDub({kind: 'movie', imdb: 'tt0133093'});
  assert.equal(film.length, 1);
  assert.equal(film[0].url, 'https://ha.vixolity.com/vs/tt0133093');
  assert.equal(film[0].dub, true);
  assert.equal(film[0].name, 'Filmizyon · Dublaj');
  assert.equal(film[0].subtitles[0].url, 'https://ha.vixolity.com/vtt/x/sub_tr.jpg');
  const ep = await fetchFilmizyonDub({kind: 'tv', imdb: 'tt0903747', season: 1, episode: 3});
  assert.equal(ep[0].dub, false);
  assert.equal(ep[0].name, 'Filmizyon · Altyazılı');
  assert.deepEqual(await fetchFilmizyonDub({kind: 'movie', imdb: 'tt0000002'}), []);
  assert.deepEqual(await fetchFilmizyonDub({kind: 'movie', imdb: 'tt0000003'}), []);
  assert.deepEqual(await fetchFilmizyonDub({kind: 'al', imdb: 'tt0133093'}), []);
  assert.ok(!asked.some(u => !u.startsWith('https://ha.vixolity.com/')));
});

// CryptoJS AES biçiminde (OpenSSL "Salted", EVP_BytesToKey/MD5) vidmixi bePlayer yapılandırması üretir
async function vidmixiPage(pass, settings) {
  const {createHash, createCipheriv, randomBytes} = await import('node:crypto');
  const salt = randomBytes(8);
  let d = Buffer.alloc(0), p = Buffer.alloc(0);
  while (d.length < 48) { p = createHash('md5').update(Buffer.concat([p, Buffer.from(pass), salt])).digest(); d = Buffer.concat([d, p]); }
  const c = createCipheriv('aes-256-cbc', d.subarray(0, 32), d.subarray(32, 48));
  const ct = Buffer.concat([c.update(JSON.stringify(settings)), c.final()]).toString('base64');
  return `<script>bePlayer('${pass}', '${JSON.stringify({ct, iv: d.subarray(32, 48).toString('hex'), s: salt.toString('hex')})}');</script>`;
}

test('SinemaIzle: arama adayları yıl ve ada göre seçilir, oynatıcı anahtarları sayfadan okunur', () => {
  const films = [
    {title: 'John Wick 4', year: 2023, url: 'https://sinemaizle.org/film/john-wick-4-izle', ilgi: 4},
    {title: 'John Wick', year: 2014, url: 'https://sinemaizle.org/film/john-wick-izle', ilgi: 4},
    {title: 'Kötü', year: 2014, url: 'https://evil.example/film/x', ilgi: 9},
  ];
  const picked = pickSinemaizle(films, {titles: ['John Wick'], year: 2014});
  assert.deepEqual(picked.map(p => p.url), ['https://sinemaizle.org/film/john-wick-izle']);
  const keys = parseSinemaizleKeys(`<div x-data="bx(JSON.parse('[{\\u0022i\\u0022:2031,\\u0022s\\u0022:\\u0022249455.00e072d0\\u0022}]'))">`);
  assert.deepEqual(keys, [{i: 2031, s: '249455.00e072d0'}]);
  assert.deepEqual(parseSinemaizleKeys('<div>oynatıcı yok</div>'), []);
});

test('SinemaIzle: dublaj etiketi ana listedeki Türkçe ses izinden gelir, başka yapımın kaydı alınmaz', async () => {
  const pages = {};
  pages['0123456789abcdef0123456789abcdef'] = await vidmixiPage('k1', {title: 'Oppenheimer', video_location: 'https://vidmixi.com/list/tr', strSubtitles: [{language: 'tur', file: '/upload/sub.srt'}, {language: 'eng', file: '/upload/en.srt'}]});
  pages['fedcba9876543210fedcba9876543210'] = await vidmixiPage('k2', {title: 'Breaking Bad', video_location: 'https://vidmixi.com/list/sub', strSubtitles: [{language: 'tur', file: '/upload/bb.vtt'}]});
  pages['aaaaaaaaaaaaaaaabbbbbbbbbbbbbbbb'] = await vidmixiPage('k3', {title: 'Tamamen Başka Bir Film', video_location: 'https://vidmixi.com/list/tr', strSubtitles: []});
  const posted = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/arama/oneri')) return Response.json({
      films: [{title: 'Oppenheimer', year: 2023, url: 'https://sinemaizle.org/film/oppenheimer-izle', ilgi: 4}, {title: 'Yanlış', year: 2023, url: 'https://sinemaizle.org/film/yanlis-izle', ilgi: 1}],
      series: [{title: 'Breaking Bad', year: 2008, url: 'https://sinemaizle.org/dizi/breaking-bad', ilgi: 4}],
    });
    const page = key => new Response(`<meta name="csrf-token" content="tok"><div x-data="bx(JSON.parse('[{\\u0022i\\u0022:${key},\\u0022s\\u0022:\\u0022249455.abcdef01\\u0022}]'))">`, {headers: {'set-cookie': 'sinemaizle-session=abc; path=/; httponly'}});
    if (u.endsWith('/film/oppenheimer-izle')) return page(1);
    if (u.endsWith('/film/yanlis-izle')) return page(3);
    if (u.endsWith('/dizi/breaking-bad/sezon-1/bolum-2')) return page(2);
    if (u.endsWith('/px')) {
      posted.push({cookie: opts.headers.cookie, csrf: opts.headers['x-csrf-token'], body: opts.body});
      const i = new URLSearchParams(opts.body).get('i');
      const id = {1: '0123456789abcdef0123456789abcdef', 2: 'fedcba9876543210fedcba9876543210', 3: 'aaaaaaaaaaaaaaaabbbbbbbbbbbbbbbb'}[i];
      return Response.json({u: `https://vidmixi.com/embed/${id}`, pr: []});
    }
    const embed = u.match(/vidmixi\.com\/embed\/([a-f0-9]+)$/)?.[1];
    if (embed) return new Response(pages[embed]);
    if (u.endsWith('/list/tr')) return new Response('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="tur",NAME="Turkish",URI="a1.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="eng",NAME="English",URI="a2.m3u8"\nv.m3u8\n');
    if (u.endsWith('/list/sub')) return new Response('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="eng",NAME="English",URI="a2.m3u8"\nv.m3u8\n');
    return new Response('', {status: 404});
  };
  const film = await fetchSinemaizleDub({kind: 'movie', titles: ['Oppenheimer'], year: 2023});
  assert.equal(film.length, 1);
  assert.equal(film[0].name, 'SinemaIzle · Dublaj');
  assert.equal(film[0].dub, true);
  assert.equal(film[0].url, 'https://vidmixi.com/list/tr');
  assert.deepEqual(film[0].subtitles.map(s => s.url), ['https://vidmixi.com/upload/sub.srt']);
  assert.equal(posted[0].cookie, 'sinemaizle-session=abc');
  assert.equal(posted[0].csrf, 'tok');
  const ep = await fetchSinemaizleDub({kind: 'tv', titles: ['Breaking Bad'], year: 2008, season: 1, episode: 2});
  assert.equal(ep[0].name, 'SinemaIzle · Altyazılı');
  assert.equal(ep[0].dub, false);
  // Yıl tutan ama vidmixi kaydı başka yapım olan aday eklenmez
  assert.deepEqual(await fetchSinemaizleDub({kind: 'movie', titles: ['Yanlış'], year: 2023}), []);
  assert.deepEqual(await fetchSinemaizleDub({kind: 'al', titles: ['Oppenheimer'], year: 2023}), []);
});

// Next.js RSC yükü: sayfa verisi kaçışlı JSON olarak gelir
const rsc = obj => JSON.stringify(JSON.stringify(obj)).slice(1, -1);

test('AnimeIzle: AniList kimliği og:image ile doğrulanır, dil bölüm bilgi satırından okunur', async () => {
  const episodePage = (format, facts, subs) => `<script>self.__next_f.push([1,"${rsc([['$', 'dl', null, {children: facts.map(([k, v]) => [['$', 'dt', null, {children: k}], ['$', 'dd', null, {children: v}]])}], ['$', '$L36', '1890', {epId: 1890, src: `/v/1796112593.1890.0DNkOYy-53YmRoV0-3cFTzjLl5vKV8SX/${format === 'hls' ? 'master.m3u8' : 'external.mp4'}`, format, alternateAudio: '$undefined', subs}]])}"])</script>`;
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('graphql.anilist.co')) return Response.json({data: {Media: {title: {romaji: 'Cyberpunk: Edgerunners', english: 'Cyberpunk: Edgerunners'}, synonyms: []}}});
    if (u.endsWith('/anime/cyberpunk-edgerunners')) return new Response('<meta property="og:image" content="https://animeizle.org/p/1280/anilist/120377-banner.jpg"/>');
    if (u.endsWith('/anime/one-piece')) return new Response('<meta property="og:image" content="https://animeizle.org/p/1280/anilist/21-banner.jpg"/>');
    if (u.endsWith('/izle/cyberpunk-edgerunners/1')) return new Response(episodePage('hls', [['Altyazı', ['Türkçe', ' + 5 dil']]], [
      {key: 'emb0-tur.ass', label: 'Türkçe', lang: 'tr', turkish: true, src: '/s/1796112593.1890.0DNkOYy-53YmRoV0-3cFTzjLl5vKV8SX/emb0-tur.ass.vtt'},
      {key: 'emb0-eng.ass', label: 'English', lang: 'en', turkish: false, src: '/s/1796112593.1890.0DNkOYy-53YmRoV0-3cFTzjLl5vKV8SX/emb0-eng.ass.vtt'},
    ]));
    if (u.endsWith('/izle/cyberpunk-edgerunners/2')) return new Response(episodePage('mp4', [['Ses', 'Türkçe dublaj']], []));
    if (u.endsWith('/izle/cyberpunk-edgerunners/3')) return new Response(episodePage('mp4', [['Ses', 'Japonca']], []));
    return new Response('', {status: 404});
  };
  const sub = await fetchAnimeizleSources({alId: 120377, episode: 1});
  assert.equal(sub.length, 1);
  assert.equal(sub[0].name, 'AnimeIzle · Altyazılı');
  assert.equal(sub[0].type, 'hls');
  assert.equal(sub[0].dub, false);
  assert.ok(!sub[0].direct);
  assert.deepEqual(sub[0].subtitles.map(s => s.url), ['https://animeizle.org/s/1796112593.1890.0DNkOYy-53YmRoV0-3cFTzjLl5vKV8SX/emb0-tur.ass.vtt']);
  const dub = await fetchAnimeizleSources({alId: 120377, episode: 2});
  assert.equal(dub[0].name, 'AnimeIzle · Dublaj');
  assert.equal(dub[0].type, 'mp4');
  assert.equal(dub[0].direct, true);
  // Ne Türkçe ses ne Türkçe altyazı: eklenmez
  assert.deepEqual(await fetchAnimeizleSources({alId: 120377, episode: 3}), []);
  // Slug var ama kimlik tutmuyor (one-piece sayfası 21 diyor): eklenmez
  globalThis.fetch = async url => String(url).includes('graphql') ? Response.json({data: {Media: {title: {romaji: 'One Piece'}, synonyms: []}}}) : String(url).endsWith('/anime/one-piece') ? new Response('<meta property="og:image" content="https://animeizle.org/p/1280/anilist/21-banner.jpg"/>') : new Response('', {status: 404});
  assert.deepEqual(await fetchAnimeizleSources({alId: 4242, episode: 1}), []);
});

test('Animeler.live: kimlik anilist.co bağlantısıyla doğrulanır, yalnız güvenli hostlar gömülür', async () => {
  const records = [
    {id: 1, fansubName: 'Varsayılan', serverName: 'Sendvid', sourceUrl: 'https://sendvid.com/embed/s2p3oim4', sourceType: 'iframe', status: 1},
    {id: 2, fansubName: 'Varsayılan', serverName: 'Sendvid', sourceUrl: 'https://sendvid.com/embed/8m1cm5qk', sourceType: 'iframe', status: 1},
    {id: 3, fansubName: 'Varsayılan', serverName: 'Sendvid', sourceUrl: 'https://sendvid.com/embed/fczdkrsx', sourceType: 'iframe', status: 1},
    {id: 4, fansubName: 'Anime Takımı', serverName: 'Mail.ru', sourceUrl: 'https://my.mail.ru/video/embed/5727601449156739419', sourceType: 'iframe', status: 1},
    {id: 5, fansubName: 'Varsayılan', serverName: 'Kurisu', sourceUrl: 'https://makisekurisu.site/embed/art/uz9bpbgclo7o', sourceType: 'iframe', status: 1},
    {id: 6, fansubName: 'Varsayılan', serverName: 'Sendvid', sourceUrl: 'https://evil.example/embed/x', sourceType: 'iframe', status: 1},
    {id: 7, fansubName: 'Varsayılan', serverName: 'Mail.ru', sourceUrl: 'https://my.mail.ru/video/embed/111', sourceType: 'iframe', status: 0},
  ];
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('graphql.anilist.co')) return Response.json({data: {Media: {title: {romaji: 'One Piece'}, synonyms: []}}});
    if (u.endsWith('animeler.live/one-piece')) return new Response('<a href="https://anilist.co/anime/21">AniList</a>');
    if (u.endsWith('/one-piece/bolum-1')) return new Response(`<script>self.__next_f.push([1,"${rsc({sources: records})}"])</script>`);
    return new Response('', {status: 404});
  };
  const list = await fetchAnimelerEmbed({alId: 21, episode: 1});
  assert.deepEqual(list.map(e => e.name), ['Animeler · SendVid', 'Animeler · SendVid 2', 'Anime Takımı · Mail.ru']);
  assert.ok(list.every(e => e.kind === 'embed' && e.tr && e.lang === 'sub'));
  assert.ok(!list.some(e => /makisekurisu|evil\.example|\/111/.test(e.url)));
  assert.deepEqual(await fetchAnimelerEmbed({alId: 4242, episode: 1}), []);
});

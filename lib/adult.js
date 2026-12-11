// +18 oynatıcıları — yerel sunucu (server.js) ve Cloudflare Worker aynı kodu kullanır.
// Yalnızca fetch kullanır; Node 20+ ve Workers'ta çalışır.
//
// Sözleşme providers.js ile aynıdır: buradaki embed üreticileri ağ isteği yapmaz (iframe adresi kurar),
// fetchAdultSources() ise doğrudan HLS/MP4 bulan servisleri paralel sorar ve normalizeSources() biçiminde döner.
//
// Gömülebilirlik 2026-12-10'da ölçüldü: hiçbirinde X-Frame-Options / frame-ancestors yok,
// bu yüzden iframe ile gömülürler. Embed sayfası açılmayanlar (SpankBang, HQPorner: Cloudflare bot duvarı)
// yalnızca cihazın kendi tarayıcısında açılır; sunucu taraflı ayrıştırma yapılmaz.

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const httpsOnly = v => { try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; } };

// Kayıt defteri: her kaynağın kimliği, adı, embed adresi kurucusu ve (varsa) doğrudan akış çözücüsü.
// kind: 'embed' | 'stream'. stream kaynakları yalnızca playwrightsiz çözülebilenlerdir.
export const ADULT_SITES = [
  {
    id: 'eporner', name: 'Eporner', lang: 'en',
    // Eporner API'si kayıtta hazır embed adresi de verir; arama çözücüsü onu kullanır.
    api: 'https://www.eporner.com/api/v2/video/',
    embed: id => `https://www.eporner.com/embed/${id}/`,
  },
  {
    id: 'pornhub', name: 'Pornhub', lang: 'en',
    embed: id => `https://www.pornhub.com/embed/${id}`,
  },
  {
    id: 'xvideos', name: 'XVideos', lang: 'en',
    embed: id => `https://www.xvideos.com/embedframe/${id}`,
  },
  {
    id: 'xhamster', name: 'xHamster', lang: 'en',
    embed: id => `https://xhamster.com/embed/${id}`,
  },
  {
    id: 'youporn', name: 'YouPorn', lang: 'en',
    embed: id => `https://www.youporn.com/embed/${id}/`,
  },
  {
    id: 'redtube', name: 'RedTube', lang: 'en',
    embed: id => `https://www.redtube.com/embed/${id}`,
  },
  {
    id: 'spankbang', name: 'SpankBang', lang: 'en',
    embed: id => `https://spankbang.com/${id}/embed/`,
  },
  {
    id: 'hqporner', name: 'HQPorner', lang: 'en',
    // HQPorner yol tabanlı: /hdporn/{id}-{slug}
    embed: (id, slug) => `https://hqporner.com/hdporn/${id}${slug ? '-' + slug : ''}`,
  },
  {
    // Türkçe site; içerik Türkçe dublajlı/altyazılı yerli-yabancı sahneler. Kimlik videonun adresidir (slug),
    // oynatıcı jetplayer'dır (komple site değil, yalnız video çerçevesi). Akış MP4 olarak çıkarılır.
    id: 'doeda', name: 'Doeda', lang: 'tr', tr: true,
    // embed yolu videonun kendi çerçevesidir; gerçek oynatıcı adresi adultVideo() içinde kurulur (jetplayer).
    embed: (id, slug) => `https://www.doeda.one/${slug || id}/`,
    frame: (id, slug) => `/api/adult/frame/doeda-${slug || id}`,
  },
  {
    // Kopeda: doeda ile aynı şablon (clip-link + /video/{slug}/), oynatıcısı reqcdn üzerinden HLS verir.
    id: 'kopeda', name: 'Kopeda', lang: 'tr', tr: true,
    embed: (id, slug) => `https://www.kopeda.com/video/${slug || id}/`,
  },
  {
    // Pizde: Romen sitesi; kendi kategorileri ve videothumb kartları vardır.
    id: 'pizde', name: 'Pizde', lang: 'en',
    embed: id => `https://pizde.live/video/${id}/`,
  },
  {
    // Azgın Kızlar: Türk ifşa arşivi. Videolar gofile'da; akış yerine gofile bağlantısı verilir.
    id: 'azgin', name: 'Azgın İfşa', lang: 'tr', tr: true,
    embed: (id, slug) => `https://azginkizlar.com/${slug || id}/`,
  },
];

const site = id => ADULT_SITES.find(s => s.id === id);

/**
 * Arama sonucu kaydını (site id + video kimliği) gömülebilir kaynağa çevirir.
 * Kimlik biçimi kaynak başına doğrulanır; uymayan kayıt elenir.
 */
export function adultEmbed({site: siteId, id, slug, name, thumb, duration, quality}) {
  const s = site(siteId);
  if (!s?.embed) return null;
  const vid = String(id || '').trim();
  if (!/^[A-Za-z0-9_-]{3,90}$/.test(vid)) return null;
  const url = s.embed(vid, slug ? String(slug).trim().replace(/^\/+|\/+$/g, '') : '').replace(/\/+$/, '/');
  if (!httpsOnly(url)) return null;
  return {
    id: `${s.id}-${vid}`,
    name: `${s.name} · ${String(name || 'Video').slice(0, 70)}`,
    url,
    kind: 'embed',
    origin: 'adult',
    lang: s.lang,
    ...(s.tr ? {tr: true} : {}),
    // Yalnızca +18 içerik: politika süzgecinde Türkçe şartı aranmaz, ayrı sekmede gösterilir.
    adult: true,
    site: s.id,
    thumb: httpsOnly(thumb) ? thumb : '',
    duration: String(duration || '').slice(0, 12),
    quality: String(quality || '').slice(0, 12),
    // Pornhub/YouPorn/RedTube/XHamster kendi alanı dışından gömülmeye izin verir; tam Referer gönderilir.
    referrer: 'strict-origin-when-cross-origin',
  };
}

// ---------------------------------------------------------------------------
// Arama (TMDB gerekmez; doesğrudan sitelerin kendi arama uçları)
// ---------------------------------------------------------------------------
const CACHE = new Map();
const CACHE_MS = 10 * 60 * 1000;
async function cached(key, run) {
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await run();
  CACHE.set(key, {at: Date.now(), value});
  if (CACHE.size > 120) CACHE.delete(CACHE.keys().next().value);
  return value;
}
export const resetAdultState = () => CACHE.clear();

const getText = (url, ms, headers = {}) => fetch(url, {
  signal: AbortSignal.timeout(ms),
  headers: {'user-agent': BROWSER_UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'tr-TR,tr;q=0.9,en;q=0.8', ...headers},
});
const getJson = async (url, ms, headers = {}) => {
  const res = await fetch(url, {signal: AbortSignal.timeout(ms), headers: {'user-agent': BROWSER_UA, accept: 'application/json', ...headers}});
  if (!res.ok) throw Error(`HTTP ${res.status}`);
  return res.json();
};
const one = (text, re) => (String(text).match(re) || [])[1] || '';
const uniqBy = (list, key) => { const seen = new Set(); return list.filter(x => x && !seen.has(x[key]) && seen.add(x[key])); };
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

// Pornhub resmî webmasters API'si (ücretsiz, anahtarsız): video_id, title, default_thumb, duration "mm:ss".
// Kayıt başına arama sonucu; dil etiketi yok (video başlığı Türkçe olabilir, site ayırmaz).
export async function searchPornhub(q, {page = 1, timeout = 9000, limit = 24} = {}) {
  const data = await getJson(`https://www.pornhub.com/webmasters/search?search=${encodeURIComponent(q)}&page=${Math.max(1, num(page, 1))}&thumbsize=medium`, timeout);
  return (Array.isArray(data?.videos) ? data.videos : []).slice(0, limit).flatMap(v => {
    const item = adultEmbed({site: 'pornhub', id: v?.video_id, name: v?.title, thumb: v?.default_thumb || v?.thumb, duration: v?.duration});
    return item ? [{...item, views: num(v?.views), rating: num(v?.rating)}] : [];
  });
}

// Eporner: arama uç noktası JSON döner, kayıtta hazır embed adresi vardır.
export async function searchEporner(q, {page = 1, timeout = 9000, limit = 24} = {}) {
  const data = await getJson(`https://www.eporner.com/api/v2/video/search/?query=${encodeURIComponent(q)}&per_page=${Math.min(50, Math.max(1, limit))}&page=${Math.max(1, num(page, 1))}&thumbsize=big&format=json`, timeout);
  return (Array.isArray(data?.videos) ? data.videos : []).slice(0, limit).flatMap(v => {
    const item = adultEmbed({site: 'eporner', id: v?.id, name: v?.title, thumb: v?.default_thumb?.src, duration: v?.length_min});
    return item ? [{...item, views: num(v?.views), rating: num(v?.rate)}] : [];
  });
}

// XVideos: arama sayfası HTML; kimlik /video.{id}/ biçiminde geçer. Embed'e çevrilir, sayfa ayrıştırması gerekmez.
export async function searchXvideos(q, {page = 1, timeout = 9000, limit = 24} = {}) {
  const html = await getText(`https://www.xvideos.com/?k=${encodeURIComponent(q)}${num(page, 1) > 1 ? `&p=${num(page, 1) - 1}` : ''}`, timeout, {referer: 'https://www.xvideos.com/'}).then(r => r.ok ? r.text() : '');
  const hits = [...html.matchAll(/\/video\.([a-z0-9]{6,})\/([a-z0-9-]{0,80})/g)]
    .map(m => ({id: m[1], slug: m[2]}));
  const thumbs = [...html.matchAll(/data-src="(https:\/\/[^"]+\.(?:jpg|webp)[^"]*)"/g)].map(m => m[1]);
  return uniqBy(hits, 'id').slice(0, limit).flatMap((h, i) => {
    const item = adultEmbed({site: 'xvideos', id: h.id, name: h.slug.replace(/-/g, ' '), thumb: thumbs[i]});
    return item ? [item] : [];
  });
}

// xHamster: arama sayfası HTML; kimlik /videos/{slug}-{sayı} → sondaki sayı embed kimliğidir.
export async function searchXhamster(q, {page = 1, timeout = 9000, limit = 24} = {}) {
  const html = await getText(`https://xhamster.com/search/${encodeURIComponent(q)}${num(page, 1) > 1 ? `?page=${num(page, 1)}` : ''}`, timeout, {referer: 'https://xhamster.com/'}).then(r => r.ok ? r.text() : '');
  const hits = [...html.matchAll(/\/videos\/([a-z0-9-]{3,120}?)-(\d{5,})/g)].map(m => ({slug: m[1], id: m[2]}));
  return uniqBy(hits, 'id').slice(0, limit).flatMap(h => {
    const item = adultEmbed({site: 'xhamster', id: h.id, name: h.slug.replace(/-/g, ' ')});
    return item ? [item] : [];
  });
}

// Doeda: Türkçe site, WordPress. Arama `?s=` ile çalışır; kartlar tam adresle bağlanır.
// Videonun kendi sayfası doeda'da, oynatıcı jetplayer.net'te açılır; akış jetplayer'ın
// ajax_sources.php ucundan MP4 olarak çıkar. Akış referer'sız 403 verir, bu yüzden geçitten oynar.
const DOEDA = 'https://www.doeda.one';
export async function searchDoeda(q, {page = 1, timeout = 9000, limit = 24} = {}) {
  const html = await getText(`${DOEDA}/?s=${encodeURIComponent(q)}${num(page, 1) > 1 ? `&paged=${num(page, 1)}` : ''}`, timeout, {referer: `${DOEDA}/`}).then(r => r.ok ? r.text() : '');
  // Başlık title niteliğidir; href'ten önce ya da sonra gelebilir
  const hits = [...html.matchAll(/<a\b[^>]*>/g)].flatMap(tag => {
    const href = one(tag[0], /href="https:\/\/www\.doeda\.one\/([a-z0-9-]{8,90})\/"/);
    if (!href) return [];
    return [{slug: href, name: one(tag[0], /title="([^"]*)"/) || href.replace(/-/g, ' ')}];
  })
    // Menü/kategori sayfaları da aynı kalıba uyar; bilinen sabit yollar ve tek kelimelikler elenir
    .filter(h => !/^(kategori|etiket|sayfa|feed|wp-json|tag|category|gizlilik|iletisim|dmca|hakkimizda|arama|tum-|en-|mobil|apk|favori)/.test(h.slug) && h.slug.split('-').length >= 3);
  return uniqBy(hits, 'slug').slice(0, limit).flatMap(h => {
    const item = adultEmbed({site: 'doeda', id: h.slug, name: h.name});
    return item ? [item] : [];
  });
}

// Doeda videosunun jetplayer kimliği: video sayfasındaki çerçeveden okunur.
export async function doedaPlayer({slug, timeout = 12000} = {}) {
  const id = String(slug || '').replace(/^doeda-/, '').replace(/^\/+|\/+$/g, '');
  if (!/^[a-z0-9-]{8,90}$/.test(id)) return null;
  const page = await getText(`${DOEDA}/${id}/`, timeout, {referer: `${DOEDA}/`}).then(r => r.ok ? r.text() : '');
  const play = one(page, /<iframe[^>]+src="(https:\/\/jetplayer\.net\/jet\/play\.php\?vid=[a-f0-9]+)"/);
  const vid = one(play, /vid=([a-f0-9]+)/);
  return vid ? {play, vid, referer: 'https://jetplayer.net/'} : null;
}

// Oynatıcıya verilecek adres: jetplayer çerçevesi (komple doeda sayfası değil).
export async function fetchDoedaFrame({slug, timeout = 12000} = {}) {
  const p = await doedaPlayer({slug, timeout});
  return p ? p.play : '';
}

// Doeda akışı: ajax_sources.php (POST) → MP4. Adres referer ister; çağıran imzalı geçitten geçirir.
export async function fetchDoedaStream({slug, timeout = 12000} = {}) {
  const p = await doedaPlayer({slug, timeout});
  if (!p) return [];
  const res = await fetch('https://jetplayer.net/jet/ajax_sources.php', {
    method: 'POST', signal: AbortSignal.timeout(timeout),
    headers: {'user-agent': BROWSER_UA, accept: 'application/json', referer: p.play, origin: 'https://jetplayer.net', 'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/x-www-form-urlencoded'},
    body: `vid=${p.vid}`,
  }).catch(() => null);
  if (!res?.ok) return [];
  const data = await res.json().catch(() => null);
  const files = (Array.isArray(data?.source) ? data.source : []).flatMap(s => {
    const file = String(s?.file || '');
    if (!httpsOnly(file)) return [];
    const type = /\.m3u8(?:$|[?#])/i.test(file) ? 'hls' : 'video';
    return [{name: `Doeda · ${type === 'hls' ? 'HLS' : 'Türkçe'}`, url: file, type, lang: 'tr', dub: false, referer: p.referer, adult: true}];
  });
  return uniqBy(files, 'url');
}

// ---- Doeda vitrini: aramasız kategori rafları (ana sayfa için) ----
// Ana sayfadaki "kanallar" bölümü 190+ /category/{slug}/ bağlantısı taşır; slug'lar doğrudan kullanılır.
// Kartlar `a.clip-link` + `data-id` + `img src` + `title` yapısındadır.
// Vitrin rafları: Türkçe ilk sıralarda, ardından tür ve köken çeşitleri. Anahtar = doeda kategori yolu.
const DOEDA_SHELF_TITLES = {
  yeni: 'Yeni eklenenler',
  'en-cok-izlenen': 'En çok izlenen',
  'tr-turkce-102': 'Türkçe',
  'turk-101': 'Türk',
  'turkce-konulu-porno': 'Konulu Türkçe',
  'tr-altyazili': 'Türkçe altyazılı',
  zenci: 'Zenci / Ebony',
  'blacked-siyah-101': 'Blacked',
  esmer: 'Esmer',
  'beyaz-tenli-seks': 'Beyaz tenli',
  milf: 'MILF',
  olgun: 'Olgun',
  'asyali-cekik-gozlu': 'Asyalı',
  japon: 'Japon',
  'koreli-p': 'Koreli',
  'latin-p': 'Latin',
  rus: 'Rus',
  'sarisin-p': 'Sarışın',
  arap: 'Arap',
  'buyuk-meme-gogus-101': 'Büyük göğüs',
  'anal-arka': 'Anal',
  'oral-porno': 'Oral',
  'sert-p': 'Sert',
  'grup-groups': 'Grup',
  'lezbiyen-leziz': 'Lezbiyen',
  asure: 'Aşure (karışık)',
  'amator-101': 'Amatör',
  'genc-speed': 'Genç',
  'erotik-99': 'Erotik',
  'full-hd-101': 'Full HD',
};
// Kart sarmalayıcıları: <div class="thumb"> … <a class="clip-link" …>. Sınıf sırası değişebildiği için
// yalnız "clip-link" geçen açılış etiketleri taranır, ardından o kartın kendi bloğu içinde adres/başlık/görsel aranır.
// doeda ve kopeda aynı şablonu kullanır; adres kalıbı siteden gelir
const clipCards = (html, host) => [...html.matchAll(/<a\b[^>]*clip-link[^>]*>/g)].flatMap(m => {
  const t = m[0];
  const slug = one(t, new RegExp(`href="https:\\/\\/www\\.${host}\\/${host === 'kopeda.com' ? 'video\\/' : ''}([a-z0-9-]{8,120})\\/"`));
  if (!slug) return [];
  const after = html.slice(m.index, m.index + 700);
  const rawThumb = one(after, new RegExp(`(https:\\/\\/[a-z0-9.-]*${host.replace('.', '\\.')}\\/wp-content\\/uploads\\/[^"']+?\\.(?:jpe?g|png|webp))`));
  return [{
    slug,
    name: one(t, /title="([^"]*)"/) || one(t, /alt="([^"]*)"/) || slug.replace(/-/g, ' '),
    id: one(t, /data-id="(\d+)"/),
    // küçük resim -320x180 olarak istenir; orijinal ad varsa boyut eki değiştirilir
    thumb: rawThumb ? rawThumb.replace(/-\d+x\d+(\.\w+)$/, '$1') : '',
  }];
});
const doedaCards = html => clipCards(html, 'doeda.com'.replace('doeda.com', 'doeda.one'));

/** Tek kategori sayfasından video kartları; görseller 320x180 küçük resimdir. */
export async function fetchDoedaCategory(slug, {page = 1, timeout = 9000, limit = 18} = {}) {
  const p = Math.max(1, num(page, 1));
  // Yeni eklenenler sayfa kökündedir; /page/1/ bazı kurulumlarda 404 döndüğü için ilk sayfa sade yoldur
  // Kök sekmeler (yeni / en çok izlenen) kategori değil, doğrudan yol
  const ROOT_PATHS = {yeni: '', 'en-cok-izlenen': '/en-cok-izlenen'};
  const base = slug in ROOT_PATHS ? DOEDA + ROOT_PATHS[slug] : `${DOEDA}/category/${slug}`;
  const path = p > 1 ? `${base}/page/${p}/` : `${base}/`;
  const html = await getText(path, timeout, {referer: `${DOEDA}/`}).then(r => r.ok ? r.text() : '');
  return uniqBy(doedaCards(html), 'slug').slice(0, limit).flatMap(c => {
    const item = adultEmbed({site: 'doeda', id: c.slug, name: c.name, thumb: c.thumb});
    return item ? [item] : [];
  });
}

// ---- Rulet: rastgele kategori sayfasından rastgele video (sürpriz beni) ----
// Her çağrıda farklı kategori seçilir, sayfalar arasından rastgele biri açılır ve içinden tek video döner.
export async function fetchDoedaRandom({shelves, timeout = 9000} = {}) {
  const pool = (Array.isArray(shelves) && shelves.length ? shelves : Object.keys(DOEDA_SHELF_TITLES))
    .filter(s => s && !/^(yeni|en-cok-izlenen)$/.test(s));
  if (!pool.length) return null;
  // 3 farklı kategoriyi sırayla dene; biri boş dönerse sonrakine geç
  for (let i = 0; i < 3; i++) {
    const cat = pool[Math.floor(Math.random() * pool.length)];
    const page = 1 + Math.floor(Math.random() * 3);
    const list = await fetchDoedaCategory(cat, {page, limit: 24, timeout}).catch(() => []);
    if (!list.length) continue;
    const pick = list[Math.floor(Math.random() * list.length)];
    return {...pick, cat};
  }
  return null;
}

/** Vitrin: raflar paralel dolar; her raf kendi başlığıyla döner. */
export async function fetchDoedaShelves({shelves, perShelf = 12, timeout = 9000} = {}) {
  const wanted = (Array.isArray(shelves) && shelves.length ? shelves : Object.keys(DOEDA_SHELF_TITLES));
  const lists = await Promise.allSettled(wanted.slice(0, 30).map(slug => fetchDoedaCategory(slug, {limit: perShelf, timeout})));
  return lists.flatMap((r, i) => r.status === 'fulfilled' && r.value.length
    ? [{id: `doeda-${wanted[i]}`, title: DOEDA_SHELF_TITLES[wanted[i]] || wanted[i], cat: wanted[i], items: r.value}]
    : []);
}

// ---- Kopeda: doeda ile aynı WordPress şablonu. Akış reqcdn API'sinden HLS olarak gelir (CORS açık). ----
const KOPEDA = 'https://www.kopeda.com';
export async function searchKopeda(q, {page = 1, timeout = 9000, limit = 24} = {}) {
  const html = await getText(`${KOPEDA}/?s=${encodeURIComponent(q)}${num(page, 1) > 1 ? `&paged=${num(page, 1)}` : ''}`, timeout, {referer: `${KOPEDA}/`}).then(r => r.ok ? r.text() : '');
  return uniqBy(clipCards(html, 'kopeda.com'), 'slug').slice(0, limit).flatMap(c => {
    const item = adultEmbed({site: 'kopeda', id: c.slug, name: c.name, thumb: c.thumb});
    return item ? [item] : [];
  });
}
// Video sayfası → /pornolar/{id}.html oynatıcısı → API_URL → playlist.m3u8
export async function fetchKopedaStream({slug, timeout = 12000} = {}) {
  const id = String(slug || '').replace(/^kopeda-/, '').replace(/^\/+|\/+$/g, '');
  if (!/^[a-z0-9-]{8,120}$/.test(id)) return [];
  const page = await getText(`${KOPEDA}/video/${id}/`, timeout, {referer: `${KOPEDA}/`}).then(r => r.ok ? r.text() : '');
  const playerPath = one(page, /<iframe[^>]+src="(\/pornolar\/[a-z0-9]+\.html)"/);
  if (!playerPath) return [];
  const player = await getText(`${KOPEDA}${playerPath}`, timeout, {referer: `${KOPEDA}/video/${id}/`}).then(r => r.ok ? r.text() : '');
  const api = one(player, /API_URL\s*=\s*["']([^"']+)/);
  if (!api) return [];
  const json = await fetch(api, {signal: AbortSignal.timeout(timeout), headers: {'user-agent': BROWSER_UA, accept: 'application/json', referer: `${KOPEDA}${playerPath}`}}).then(r => r.ok ? r.json() : null).catch(() => null);
  const hls = String(json?.url || '');
  if (!httpsOnly(hls)) return [];
  return [{name: 'Kopeda · HLS', url: hls, type: 'hls', lang: 'tr', dub: false, direct: true, adult: true}];
}

// ---- Pizde: kart sınıfı videothumb; arama ve video sayfası aynı şablonu kullanır ----
const PIZDE = 'https://pizde.live';
// Kart: <article><div class="video-item"><a class="videothumb" href="/video/{id}/" title="…"><img …>
const pizdeCards = html => [...html.matchAll(/<a\b[^>]*class="[^"]*videothumb[^"]*"[^>]*>/g)].flatMap(m => {
  const t = m[0];
  const id = one(t, /href="https:\/\/pizde\.live\/video\/(\d{4,9})\//);
  if (!id) return [];
  const after = html.slice(m.index, m.index + 400);
  return [{
    id,
    name: one(t, /title="([^"]*)"/) || id,
    thumb: one(after, /(https:\/\/pizde\.live\/wp-content\/uploads\/[^"']+?\.(?:jpe?g|png|webp))/),
    dur: one(after, /class="dur"[^>]*>([^<]+)/),
  }];
});
export async function searchPizde(q, {page = 1, timeout = 9000, limit = 24} = {}) {
  const html = await getText(`${PIZDE}/?s=${encodeURIComponent(q)}${num(page, 1) > 1 ? `&page=${num(page, 1)}` : ''}`, timeout, {referer: `${PIZDE}/`}).then(r => r.ok ? r.text() : '');
  return uniqBy(pizdeCards(html), 'id').slice(0, limit).flatMap(c => {
    const item = adultEmbed({site: 'pizde', id: c.id, name: c.name, thumb: c.thumb, duration: c.dur});
    return item ? [item] : [];
  });
}
// Video sayfasındaki iframe ya da doğrudan akış çıkarılır
export async function fetchPizdeStream({slug, timeout = 12000} = {}) {
  const id = String(slug || '').replace(/^pizde-/, '').replace(/^\/+|\/+$/g, '');
  if (!/^\d{4,9}$/.test(id)) return [];
  const page = await getText(`${PIZDE}/video/${id}/`, timeout, {referer: `${PIZDE}/`}).then(r => r.ok ? r.text() : '');
  const direct = one(page, /(https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)/);
  if (httpsOnly(direct)) return [{name: 'Pizde · HLS', url: direct, type: 'hls', lang: 'en', dub: false, direct: true, adult: true}];
  const frame = one(page, /<iframe[^>]+src="(https?:\/\/[^"]+)"/);
  if (!httpsOnly(frame)) return [];
  const inner = await getText(frame, timeout, {referer: `${PIZDE}/${id}/`}).then(r => r.ok ? r.text() : '');
  const hls = one(inner, /(https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)/);
  return httpsOnly(hls) ? [{name: 'Pizde · HLS', url: hls, type: 'hls', lang: 'en', dub: false, direct: true, adult: true, referer: frame}] : [];
}

// ---- Azgın Kızlar: Türk ifşa arşivi. Her gönderi bir gofile klasörüne gider; kart görsel + açıklama taşır. ----
// Oynatıcı yok (gofile sayfası açılır), bu yüzden kayıt 'link' türündedir: adres doğrudan gofile'dur.
const AZGIN = 'https://azginkizlar.com';
export async function searchAzgin(q, {page = 1, timeout = 9000, limit = 24} = {}) {
  // Sabit sayfalar (yasal, duyuru, iletişim) sonuçlara karışmasın
  const html = await getText(`${AZGIN}/?s=${encodeURIComponent(q)}`, timeout, {referer: `${AZGIN}/`}).then(r => r.ok ? r.text() : '');
  const posts = [...new Set([...html.matchAll(/href="(https:\/\/azginkizlar\.com\/([a-z0-9-]{10,90})\/)"/g)].map(m => m[1]))]
    .filter(u => !/(yasal-uyari|hakkimizda|iletisim|dmca|gizlilik|onemli-duyuru|arsiv|kategori|etiket|tag|page|turk-ifsa|universiteli)\/?$/.test(u));
  const out = [];
  for (const url of posts.slice(0, limit)) out.push({url, slug: url.replace(/^https:\/\/azginkizlar\.com\//, '').replace(/\/$/, '')});
  const items = await Promise.all(out.map(p => azginItem(p.slug, timeout).catch(() => null)));
  return items.filter(Boolean);
}
// Tek gönderi: og:image + meta açıklama + "İfşaya Git" gofile bağlantısı
export async function azginItem(slug, timeout = 9000) {
  const id = String(slug || '').replace(/^azgin-/, '').replace(/^\/+|\/+$/g, '');
  if (!/^[a-z0-9-]{6,90}$/.test(id)) return null;
  const html = await getText(`${AZGIN}/${id}/`, timeout, {referer: `${AZGIN}/`}).then(r => r.ok ? r.text() : '');
  if (!html) return null;
  const gofile = one(html, /https:\/\/gofile\.io\/d\/([A-Za-z0-9]+)/);
  const thumb = one(html, /property="og:image"\s+content="([^"]+)"/);
  const desc = one(html, /name="description"\s+content="([^"]*)"/);
  const title = one(html, /<title>([^<]*?)(?:\s*-\s*Azgın|<\/title>)/) || id.replace(/-/g, ' ');
  // "Boşalma Keyfi: 7.7/10" gibi puan; ondalık zorunlu (350/10 gibi bit hızları elenir)
  const score = one(html, /(?:Keyfi|Puan)\D{0,12}(\d{1,2}[.,]\d)\s*\/\s*10/);
  // gofile yoksa kayıt işe yaramaz (ifşa bağlantısı o)
  const base = adultEmbed({site: 'azgin', id, name: title, thumb: httpsOnly(thumb) ? thumb : ''});
  if (!base || !gofile) return null;
  return {
    ...base,
    desc: String(desc).replace(/\s+/g, ' ').slice(0, 200),
    gofile: `https://gofile.io/d/${gofile}`,
    score,
    link: true,
  };
}

/** Birden çok siteyi paralel arar; site hatası diğerlerini engellemez. */
export async function searchAdult(q, {sites, page = 1, timeout = 9000, limit = 24} = {}) {
  const query = String(q || '').trim().slice(0, 90);
  if (!query) return [];
  const wanted = (Array.isArray(sites) && sites.length ? sites : ['doeda', 'kopeda', 'azgin', 'pornhub', 'xvideos']).filter(id => site(id));
  const key = `search:${wanted.join(',')}:${query.toLowerCase()}:${page}:${limit}`;
  return cached(key, async () => {
    const runners = {pornhub: searchPornhub, eporner: searchEporner, xvideos: searchXvideos, xhamster: searchXhamster, doeda: searchDoeda, kopeda: searchKopeda, pizde: searchPizde, azgin: searchAzgin};
    const lists = await Promise.allSettled(wanted.map(id => runners[id](query, {page, timeout, limit})));
    // Sıralama: site sırası korunur (kullanıcı seçimine saygı), her sitede kendi popülerlik sırası.
    return lists.flatMap(r => r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : []).slice(0, limit * wanted.length);
  });
}

// ---------------------------------------------------------------------------
// Doğrudan akış (HLS/MP4) — yalnızca embed açılmazsa yedek olarak kullanılır
// ---------------------------------------------------------------------------
// XVideos embed sayfası HTML5 oynatıcıyı `html5player.setVideoHLS(...)` ile kurar; HLS CDN'i CORS verir.
export async function fetchXvideosStream({id, timeout = 8000} = {}) {
  const vid = String(id || '');
  if (!/^[a-z0-9]{6,20}$/i.test(vid)) return [];
  const html = await getText(`https://www.xvideos.com/embedframe/${vid}`, timeout, {referer: 'https://www.xvideos.com/'}).then(r => r.ok ? r.text() : '');
  const hls = one(html, /html5player\.setVideoHLS\('([^']+)'/) || one(html, /"hlsUrl":"([^"]+)"/).replace(/\\\//g, '/');
  if (!httpsOnly(hls)) return [];
  return [{name: 'XVideos · HLS', url: hls, type: 'hls', lang: 'en', dub: false, direct: true, adult: true}];
}

// xHamster embed sayfası akışı JS ile kurar (window.initials içinde yalnız oynatıcı betiği vardır);
// akış adresi sunucu tarafında çıkarılamadığı için kendi oynatıcısı gömülür.
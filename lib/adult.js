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
    // akış jetplayer üzerinden çıkarılır; çerçeve gömülebilir (X-Frame-Options yok).
    id: 'doeda', name: 'Doeda', lang: 'tr', tr: true,
    embed: (id, slug) => `https://www.doeda.one/${slug || id}/`,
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

// Doeda videosunun akışı: video sayfası → jetplayer iframe → ajax_sources.php (POST) → MP4.
// Dönen adres referer ister; çağıran imzalı geçitten geçirir.
export async function fetchDoedaStream({slug, timeout = 12000} = {}) {
  const id = String(slug || '').replace(/^doeda-/, '').replace(/^\/+|\/+$/g, '');
  if (!/^[a-z0-9-]{8,90}$/.test(id)) return [];
  const pageUrl = `${DOEDA}/${id}/`;
  const page = await getText(pageUrl, timeout, {referer: `${DOEDA}/`}).then(r => r.ok ? r.text() : '');
  const src = one(page, /<iframe[^>]+src="(https:\/\/jetplayer\.net\/jet\/play\.php\?vid=[a-f0-9]+)"/);
  const vid = one(src, /vid=([a-f0-9]+)/);
  if (!vid) return [];
  const referer = 'https://jetplayer.net/';
  const res = await fetch(`https://jetplayer.net/jet/ajax_sources.php`, {
    method: 'POST', signal: AbortSignal.timeout(timeout),
    headers: {'user-agent': BROWSER_UA, accept: 'application/json', referer: src, origin: 'https://jetplayer.net', 'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/x-www-form-urlencoded'},
    body: `vid=${vid}`,
  }).catch(() => null);
  if (!res?.ok) return [];
  const data = await res.json().catch(() => null);
  const files = (Array.isArray(data?.source) ? data.source : []).flatMap(s => {
    const file = String(s?.file || '');
    if (!httpsOnly(file)) return [];
    const type = /\.m3u8(?:$|[?#])/i.test(file) ? 'hls' : 'video';
    return [{name: `Doeda · ${/hls/i.test(String(s?.label || '')) || type === 'hls' ? 'HLS' : 'Türkçe'}`, url: file, type, lang: 'tr', dub: false, referer, adult: true}];
  });
  return uniqBy(files, 'url');
}

/** Birden çok siteyi paralel arar; site hatası diğerlerini engellemez. */
export async function searchAdult(q, {sites, page = 1, timeout = 9000, limit = 24} = {}) {
  const query = String(q || '').trim().slice(0, 90);
  if (!query) return [];
  const wanted = (Array.isArray(sites) && sites.length ? sites : ['pornhub', 'eporner', 'xvideos', 'doeda']).filter(id => site(id));
  const key = `search:${wanted.join(',')}:${query.toLowerCase()}:${page}:${limit}`;
  return cached(key, async () => {
    const runners = {pornhub: searchPornhub, eporner: searchEporner, xvideos: searchXvideos, xhamster: searchXhamster, doeda: searchDoeda};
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
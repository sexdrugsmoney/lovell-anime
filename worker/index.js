// LOVELL — Cloudflare Workers sürümü.
// Statik dosyalar (dist/) Workers Static Assets ile, /api/* uçları bu betikle sunulur.
// TMDB ve görseller Cloudflare üzerinden çekildiği için ziyaretçinin DNS'i önemli değildir.
import {configure, browse, search, home, detail, trailer, episodes, airingWeek, GENRES, MEDIA_GENRES, genresFor, dataErrors} from '../lib/catalog-core.js';
import offlineEpisodes from '../src/data/offline-episodes.js';
import {buildEmbeds, isTurkishSource, isTurkishEmbed, fetchRemoteSources, normalizeSources, fetchTrArchive, fetchTurkishSubs, fetchDubSources, fetchDizi78Embed, fetchHdFilmizleEmbed, fetchZenkaiiReanime, fetchAnimecixEmbed, fetchTurkanimeEmbed, fetchAnimelerEmbed, fetchDizifonEmbed} from '../lib/providers.js';
import {handleHlsProxy, isHlsProxyPath} from '../lib/hls-proxy.js';
import {proxyPath} from '../lib/hls-proxy.js';
import {kvProfileStore, profileRequest, requestKey, profileOpen, passCookie, clearPassCookie, normalizeKey, hashKey} from '../lib/profiles.js';
import {adminConfig, adminRequest} from '../lib/admin.js';
import {lookupMusic} from '../lib/music.js';
import {searchManga, popularManga, mangaDetail, mangaChapters, chapterPages} from '../lib/readfy.js';
import {submitSpeed, listSpeedBoard} from '../lib/speed.js';
import {kvCommentStore, listComments, postComment, deleteComment} from '../lib/comments.js';
import {searchAdult, adultEmbed, fetchXvideosStream, fetchDoedaStream, fetchDoedaFrame, fetchDoedaShelves, fetchDoedaCategory, fetchKopedaStream, fetchPizdeStream, azginItem, fetchDoedaRandom} from '../lib/adult.js';
import {adultCodeOk} from '../lib/adult-gate.js';
import trArchiveIndex from '../src/data/tr-archive-index.js';

const ALLOWED_IMG_HOSTS = new Set(['s4.anilist.co', 's3.anilist.co', 'img.anili.st']);

// ---- CloseLoad (filmmakinesi.to) — Worker üzerinden TR Dublaj HLS ----
function packedUnpack(packed) {
  try {
    const m = packed.match(/\(function\(p,a,c,k,e,(?:d|r)\)\{([\s\S]+?)\}\('([\s\S]+?)',\s*(\d+),\s*(\d+),\s*'([\s\S]+?)'\.split\('\|'\)/);
    if (!m) return packed;
    let [,, p,, a, k] = m;
    a = parseInt(a, 10);
    k = k.split('|');
    const e = (c) => c ? (c < a ? '' : e(Math.floor(c / a))) + ((c %= a) > 35 ? String.fromCharCode(c + 29) : c.toString(36)) : c;
    for (let i = k.length - 1; i >= 0; i--) {
      if (k[i]) p = p.replace(new RegExp(`\\b${e(i)}\\b`, 'g'), k[i]);
    }
    return p;
  } catch { return packed; }
}

function closeloadDecode(b64) {
  try {
    // decode → reverse bytes → decode → split("|")[1]
    const buf1 = atob(b64);
    const reversed = buf1.split('').reverse().join('');
    const buf2 = atob(reversed);
    return buf2.split('|')[1] || null;
  } catch { return null; }
}

async function fetchCloseLoad(tmdbId, env) {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
  const FM_BASE = 'https://filmmakinesi.to';
  const CL_BASE = 'https://closeload.filmmakinesi.to';

  // 1. filmmakinesi.to'dan film sayfasını ara — lema/v1 API
  const searchRes = await fetch(`${FM_BASE}/lema/v1/search?tmdb=${tmdbId}&type=movie`, {
    signal: AbortSignal.timeout(8000),
    headers: {'User-Agent': UA, 'Accept': 'application/json', 'Referer': FM_BASE + '/'},
    cf: {cacheTtl: 3600, cacheEverything: false},
  });

  let videoId = null;
  if (searchRes.ok) {
    const data = await searchRes.json().catch(() => null);
    videoId = data?.closeload_id || data?.video_id || data?.embed_id
      || data?.data?.[0]?.closeload_id || data?.results?.[0]?.closeload_id
      || data?.film?.closeload_id;
  }

  // Eğer lema/v1 API çalışmıyorsa film sayfasından videoId çek
  if (!videoId) {
    // TMDB'den Türkçe adı al
    const tmdbRes = await fetch(
      `https://api.themoviedb.org/3/movie/${tmdbId}?api_key=500330721680edb6d5f7f12ba7cd9023&language=tr-TR`,
      {signal: AbortSignal.timeout(6000), cf: {cacheTtl: 3600, cacheEverything: true}}
    );
    if (!tmdbRes.ok) return [];
    const tmdbData = await tmdbRes.json();
    const title = (tmdbData.title || tmdbData.original_title || '').toLowerCase()
      .replace(/[ığüşöçİĞÜŞÖÇ]/g, c => ({'i':'i','ı':'i','ğ':'g','ü':'u','ş':'s','ö':'o','ç':'c','İ':'i','Ğ':'g','Ü':'u','Ş':'s','Ö':'o','Ç':'c'}[c]||c))
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const year = (tmdbData.release_date || '').slice(0,4);

    // filmmakinesi.to'da slug tahmin et: {title}-izle-{year}-fm{id}
    // Önce arama sayfasını dene
    const fmSearchRes = await fetch(`${FM_BASE}/?s=${encodeURIComponent(tmdbData.title || '')}`, {
      signal: AbortSignal.timeout(8000),
      headers: {'User-Agent': UA, 'Referer': FM_BASE + '/'},
    });
    if (fmSearchRes.ok) {
      const html = await fmSearchRes.text();
      // closeload embed URL'sini doğrudan HTML'den çıkar
      const clMatch = html.match(/closeload\.filmmakinesi\.to\/video\/embed\/([A-Za-z0-9]+)/);
      if (clMatch) videoId = clMatch[1];
    }
  }

  if (!videoId) return [];

  // 2. CloseLoad embed sayfasını GET ile çek
  const embedUrl = `${CL_BASE}/video/embed/${videoId}/ah/`;
  const getRes = await fetch(embedUrl, {
    signal: AbortSignal.timeout(8000),
    headers: {
      'User-Agent': UA,
      'Referer': FM_BASE + '/',
      'Accept': 'text/html',
      'sec-fetch-dest': 'iframe',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'same-site',
    },
  });
  if (!getRes.ok) return [];
  const getHtml = await getRes.text();

  // 3. Hash çıkar
  const hashMatch = getHtml.match(/var\s+\w+\s*=\s*["']([a-f0-9]{32})["']/i)
    || getHtml.match(/["']([a-f0-9]{32})["']/);
  if (!hashMatch) return [];
  const hash = hashMatch[1];

  // 4. POST → packed JS
  const postRes = await fetch(embedUrl, {
    signal: AbortSignal.timeout(8000),
    method: 'POST',
    headers: {
      'User-Agent': UA,
      'Origin': CL_BASE,
      'Referer': embedUrl,
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      'sec-fetch-dest': 'empty',
      'sec-fetch-mode': 'same-origin',
      'sec-fetch-site': 'same-origin',
    },
    body: `hash=${hash}`,
  });
  if (!postRes.ok) return [];
  const postHtml = await postRes.text();

  // 5. Packed JS unpack
  const scriptMatch = postHtml.match(/eval\(function\(p,a,c,k,e,(?:d|r)\)[\s\S]+?\)\)/);
  if (!scriptMatch) return [];
  const unpacked = packedUnpack(scriptMatch[0]);

  // 6. Base64 data çıkar ve decode et
  const dataMatch = unpacked.match(/return result\}[^(]*\(["']([A-Za-z0-9+/=]{20,})["']\)/)
    || unpacked.match(/\(["']([A-Za-z0-9+/=]{20,})["']\)/);
  if (!dataMatch) return [];

  const m3u8Url = closeloadDecode(dataMatch[1]);
  if (!m3u8Url || !m3u8Url.startsWith('http')) return [];

  return [{
    name: 'FilmMakinesi (TR Dublaj)',
    origin: 'closeload',
    url: m3u8Url,
    type: 'hls',
    subtitles: [],
  }];
}

let configured = false;
let authProblem = null;
let lastOk = null;

const json = (data, status = 200, maxAge = 0) => new Response(JSON.stringify(data), {
  status,
  headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store'},
});
const int = (v, d = 1) => (/^\d{1,4}$/.test(v || '') ? Number(v) : d);
const esc = s => String(s).replace(/[<>&"']/g, c => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'}[c]));

async function fallbackTmdb(env, endpoint, params) {
  if (!env.TMDB_FALLBACK_URL) throw Error('TMDB anahtarı tanımlı değil (Worker secret: TMDB_READ_TOKEN)');
  let upstream;
  try { upstream = new URL(env.TMDB_FALLBACK_URL); } catch { throw Error('TMDB yedek adresi geçersiz'); }
  if (upstream.protocol !== 'https:' || upstream.username || upstream.password || upstream.port) throw Error('TMDB yedek adresi güvenli değil');
  upstream.searchParams.set('endpoint', '/' + String(endpoint).replace(/^\/+/, ''));
  Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== '') upstream.searchParams.set(key, value); });
  const res = await fetch(upstream, {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(9000), cf: {cacheTtl: 600, cacheEverything: true}});
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw Object.assign(Error(`TMDB yedek kaynağı HTTP ${res.status}`), {status: res.status});
  authProblem = null;
  lastOk = {at: new Date().toISOString(), route: 'Cloudflare yedek kataloğu'};
  return body;
}

// Worker'a video adresleri gömülmez. MEDIA_SOURCES KV bağlamasında her bölüm
// "tv:127532:1:1" gibi kendi anahtarıyla tutulur. Küçük kataloglar için
// MEDIA_SOURCES_JSON, ayrı bir yetkili servis için MEDIA_SOURCE_API kullanılabilir.
const mediaKey = (kind, id, season, episode) => `${kind}:${id}:${season}:${episode}`;
const mediaType = (url, declared) => declared === 'hls' || /\.m3u8(?:$|[?#])/i.test(url) ? 'hls' : 'video';
function safeSources(value) {
  const list = Array.isArray(value) ? value : value?.sources;
  if (!Array.isArray(list)) return [];
  return list.slice(0, 50).flatMap((item, i) => {
    if (!item || typeof item.url !== 'string') return [];
    let url;
    try { url = new URL(item.url); } catch { return []; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return [];
    const subtitles = Array.isArray(item.subtitles) ? item.subtitles.slice(0, 8).flatMap(subtitle => {
      if (!subtitle || typeof subtitle.url !== 'string') return [];
      try {
        const subUrl = new URL(subtitle.url);
        if (subUrl.protocol !== 'https:' || subUrl.username || subUrl.password || subUrl.port) return [];
        return [{label: String(subtitle.label || subtitle.lang || 'Altyazı').slice(0, 60), lang: String(subtitle.lang || 'tr').slice(0, 12), url: subUrl.href}];
      } catch { return []; }
    }) : [];
    const declared = String(item.type || '').toLowerCase();
    const type = declared === 'dash' ? 'dash' : mediaType(url.href, declared);
    return [{name: String(item.name || `Kaynak ${i + 1}`).slice(0, 90), url: url.href, type, subtitles, origin: 'manifest', lang: item.dub === true ? 'tr' : String(item.lang || item.language || '').slice(0, 12), dub: item.dub === true}];
  });
}
async function cloudSources(env, key) {
  let entry = null;
  if (env.MEDIA_SOURCES?.get) entry = await env.MEDIA_SOURCES.get(key, {type: 'json'}).catch(() => null);
  if (!entry && env.MEDIA_SOURCES_JSON) { try { entry = JSON.parse(env.MEDIA_SOURCES_JSON)[key]; } catch {} }
  if (!entry && env.MEDIA_SOURCE_API) {
    const headers = {accept: 'application/json'};
    if (env.MEDIA_SOURCE_TOKEN) headers.authorization = `Bearer ${env.MEDIA_SOURCE_TOKEN}`;
    const base = env.MEDIA_SOURCE_API.replace(/\/$/, '');
    const res = await fetch(`${base}/${encodeURIComponent(key)}`, {headers, signal: AbortSignal.timeout(8000)});
    if (res.ok) entry = await res.json().catch(() => null);
  }
  return safeSources(entry);
}

function setup(env) {
  if (configured) return;
  configured = true;
  configure({
    offlineEpisodes,
    region: env.WATCH_REGION || 'TR',
    localPosters: true,
    async tmdbJson(endpoint, params = {}) {
      const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
      const headers = {accept: 'application/json'};
      if (env.TMDB_READ_TOKEN) headers.authorization = `Bearer ${env.TMDB_READ_TOKEN}`;
      else if (env.TMDB_API_KEY) q.set('api_key', env.TMDB_API_KEY);
      else return fallbackTmdb(env, endpoint, params);
      try {
        const res = await fetch(`https://api.themoviedb.org/3/${endpoint}?${q}`, {headers, signal: AbortSignal.timeout(9000), cf: {cacheTtl: 600, cacheEverything: true}});
        const body = await res.json().catch(() => null);
        if (res.status === 401) {
          authProblem = {at: new Date().toISOString(), message: body?.status_message || 'API anahtarı reddedildi'};
          throw Object.assign(Error('TMDB API anahtarı geçersiz'), {status: 401});
        }
        if (!res.ok || !body) throw Object.assign(Error(body?.status_message || `TMDB HTTP ${res.status}`), {status: res.status});
        authProblem = null;
        lastOk = {at: new Date().toISOString(), route: 'Cloudflare Worker'};
        return body;
      } catch (error) {
        if (!env.TMDB_FALLBACK_URL) throw error;
        return fallbackTmdb(env, endpoint, params);
      }
    },
  });
}

function placeholder(title = '') {
  const t = esc(title.slice(0, 32));
  return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513" viewBox="0 0 342 513"><rect width="342" height="513" fill="#1c2140"/><path d="M0 400 342 300V513H0Z" fill="#232951"/><g transform="translate(139 190)" fill="none" stroke="#3a4280" stroke-width="6"><rect x="0" y="0" width="64" height="64" rx="14"/><path d="M26 20v24l18-12z" fill="#3a4280" stroke="none"/></g><text x="171" y="310" text-anchor="middle" fill="#aab0d6" font-family="system-ui,sans-serif" font-size="17">${t}</text></svg>`, {headers: {'content-type': 'image/svg+xml', 'cache-control': 'no-store'}});
}

async function image(url) {
  const p = url.searchParams.get('p');
  const remote = url.searchParams.get('u');
  let target;
  if (p) {
    if (!/^\/t\/p\/(w\d{2,4}|original)\/[\w-]+\.(jpg|png|webp|svg)$/.test(p)) return json({error: 'Geçersiz görsel yolu'}, 400);
    target = 'https://image.tmdb.org' + p;
  } else if (remote) {
    let u;
    try { u = new URL(remote); } catch {}
    if (!u || u.protocol !== 'https:' || !ALLOWED_IMG_HOSTS.has(u.hostname) || u.port || u.username) return json({error: 'Bu görsel sunucusuna izin verilmiyor'}, 400);
    target = u.href;
  } else return placeholder(url.searchParams.get('t') || '');
  try {
    const res = await fetch(target, {cf: {cacheTtl: 604800, cacheEverything: true}, signal: AbortSignal.timeout(9000)});
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !type.startsWith('image/')) throw Error('görsel yok');
    return new Response(res.body, {headers: {'content-type': type, 'cache-control': 'public, max-age=604800, immutable'}});
  } catch {
    return placeholder(url.searchParams.get('t') || '');
  }
}

async function api(url, env) {
  setup(env);
  const q = url.searchParams;
  const path = url.pathname;
  if (path === '/api/status') return json({mode: 'cloud', tmdb: authProblem ? 'anahtar geçersiz' : lastOk ? 'bağlı' : 'henüz denenmedi', authProblem, lastSuccess: lastOk, auth: env.TMDB_READ_TOKEN ? 'okuma jetonu (v4)' : env.TMDB_API_KEY ? 'API anahtarı' : 'yok', dataErrors, library: 0, subs: !!env.WYZIE_API_KEY});
  if (path === '/api/genres') return json(genresFor(q.get('section')), 200, 86400);
  if (path === '/api/home') return json(await home(q.get('section')), 200, 300);
  if (path === '/api/week') return json(await airingWeek(), 200, 600);
  if (path === '/api/browse') return json(await browse({kind: q.get('kind'), genre: q.get('genre') || '', sort: q.get('sort') || 'popular', page: int(q.get('page')), q: q.get('q') || '', section: q.get('section')}), 200, 300);
  // Rulet: rastgele tür + sayfa + başlık (film/dizi)
  if (path === '/api/rulet') {
    const kind = q.get('kind') === 'tv' ? 'tv' : 'movie';
    const section = q.get('section') === 'anime' ? 'anime' : 'media';
    const pool = (section === 'anime' ? GENRES : MEDIA_GENRES) || [];
    const genre = pool.length ? pool[Math.floor(Math.random() * pool.length)].id : '';
    for (let t = 0; t < 3; t++) {
      const page = 1 + Math.floor(Math.random() * (t === 0 ? 20 : 8));
      const data = await browse({kind, genre, sort: 'popular', page, section}).catch(() => null);
      const items = (data?.items || []).filter(x => x?.id && x?.title);
      if (!items.length) continue;
      return json({item: items[Math.floor(Math.random() * items.length)], genre});
    }
    return json({error: 'Uygun başlık bulunamadı'}, 404);
  }
  if (path === '/api/search') return json(await search(q.get('q'), q.get('section')), 200, 300);
  let m = path.match(/^\/api\/trailer\/(tv|movie|al)\/(\d{1,9})$/);
  if (m) return json(await trailer(m[1], m[2]), 200, 86400);
  m = path.match(/^\/api\/title\/(tv|movie|al)\/(\d{1,9})$/);
  if (m) {
    const titleData = await detail(m[1], m[2]);

    // OMDb ile zenginleştir (sadece film/dizi, anime değil)
    if (m[1] !== 'al' && env.OMDB_API_KEY) {
      try {
        if (!titleData.imdb) throw Error('imdb id yok');
        const omdbUrl = `https://www.omdbapi.com/?i=${encodeURIComponent(titleData.imdb)}&apikey=${env.OMDB_API_KEY}&plot=short`;
        const omdbRes = await fetch(omdbUrl, {signal: AbortSignal.timeout(4000), cf: {cacheTtl: 3600, cacheEverything: true}});
        if (omdbRes.ok) {
          const omdb = await omdbRes.json().catch(() => ({}));
          if (omdb.Response === 'True') {
            titleData.ratings = titleData.ratings || [];
            if (omdb.imdbRating && omdb.imdbRating !== 'N/A') titleData.imdbRating = omdb.imdbRating;
            if (omdb.Metascore && omdb.Metascore !== 'N/A') titleData.metascore = omdb.Metascore;
            if (omdb.Ratings) {
              const rt = omdb.Ratings.find(r => r.Source === 'Rotten Tomatoes');
              if (rt) titleData.rottenTomatoes = rt.Value;
            }
            if (omdb.Awards && omdb.Awards !== 'N/A') titleData.awards = omdb.Awards;
            if (omdb.BoxOffice && omdb.BoxOffice !== 'N/A') titleData.boxOffice = omdb.BoxOffice;
          }
        }
      } catch { /* OMDb timeout — orijinal data ile devam */ }
    }

    return json(titleData, 200, 600);
  }
  m = path.match(/^\/api\/episodes\/(tv|movie|al)\/(\d{1,9})$/);
  if (m) return json(await episodes(m[1], m[2], int(q.get('season'))), 200, 600);
  m = path.match(/^\/api\/play\/(tv|movie|al)\/(\d{1,9})$/);
  if (m) {
    const season = int(q.get('s'));
    const episode = int(q.get('e'));
    const alId = /^\d{1,9}$/.test(q.get('alId') || '') ? Number(q.get('alId')) : null;
    const malId = /^\d{1,9}$/.test(q.get('malId') || '') ? Number(q.get('malId')) : null;
    const animeEpisode = /^\d{1,5}$/.test(q.get('aep') || '') ? Number(q.get('aep')) : null;
    const kind = m[1];
    const id = m[2];
    // phase=fast: KV kaynakları + embed adresleri (anında). phase=remote: doğrudan akış bulan servisler.
    const phase = q.get('phase');
    const out = {folder: `${kind}-${id}`, cloud: true};
    if (phase !== 'remote') {
      out.sources = await cloudSources(env, mediaKey(kind, id, season, episode));
      // Türkçe fansub arşivi (anime) en başta; arşive ulaşılamazsa 2,5 sn'de vazgeçilir
      const arcAl = kind === 'al' ? Number(id) : alId;
      const trEmbeds = arcAl ? await fetchTrArchive({index: trArchiveIndex, alId: arcAl, episode: animeEpisode || episode}).catch(() => []) : [];
      out.embeds = [...trEmbeds, ...buildEmbeds(kind, id, alId, season, episode, {brand: (env.VIDRIFT_BRAND || 'LOVELL').slice(0, 28), brandColor: env.VIDRIFT_COLOR || 'e4202b', brandLogo: env.VIDRIFT_LOGO || '', malId, animeEpisode})];
      out.vidrift = out.embeds.find(e => e.id === 'vidrift')?.url || null;
    }
    if (phase !== 'fast') {
      const info = await Promise.race([detail(kind, id).catch(() => null), new Promise(r => setTimeout(r, 4000))]);
      const hint = info ? {title: info.title, original: info.original, year: info.year, imdb: info.imdb} : null;
      const trEmbed = hint && (!/^\d{4,5}$/.test(q.get('budget') || '') || Number(q.get('budget')) >= 7000);
      const arcAl = kind === 'al' ? Number(id) : alId;
      const [remote, diziEmbeds, filmizleEmbeds, reanimeEmbeds, cixEmbeds, turkanimeEmbeds, animelerEmbeds, dizifonEmbeds] = await Promise.all([
        fetchRemoteSources({kind, id, alId, season, episode, hint}, {
        anthologyUrl: env.ANTHOLOGY_SCRAPER_URL,
        vidrockUrl: env.VIDROCK_RESOLVER_URL,
        cineproUrl: env.CINEPRO_URL,
        deadline: /^\d{4,5}$/.test(q.get('budget') || '') ? Math.min(20000, Math.max(2500, Number(q.get('budget')))) : 14000,
        extra: [
          ...((hint || arcAl) ? [{id: 'dublaj', run: () => fetchDubSources({kind, id, alId: arcAl, animeEpisode, imdb: hint?.imdb, titles: [info?.original, info?.title].filter(Boolean), year: info?.year, season, episode, origin: url.origin, secret: proxySecret(env)})}] : []),
        ],
      }),
        trEmbed ? fetchDizi78Embed({kind, titles: [info.title, info.original], year: info.year, season, episode, timeout: 9000}).catch(() => []) : [],
        trEmbed ? fetchHdFilmizleEmbed({kind, titles: [info.title, info.original], year: info.year, season, episode, timeout: 9000}).catch(() => []) : [],
        arcAl ? fetchZenkaiiReanime({alId: arcAl, episode: animeEpisode || episode, timeout: 8000}).catch(() => []) : [],
        (arcAl || malId || hint?.title) ? fetchAnimecixEmbed({
          alId: arcAl, malId,
          titles: [hint?.title, hint?.original].filter(Boolean),
          year: hint?.year,
          season: kind === 'al' ? 1 : season,
          episode: animeEpisode || episode,
          timeout: 8000,
        }).catch(() => []) : [],
        (arcAl || malId) ? fetchTurkanimeEmbed({alId: arcAl, malId, titles: [hint?.title, hint?.original].filter(Boolean), episode: animeEpisode || episode, timeout: 8000}).catch(() => []) : [],
        arcAl ? fetchAnimelerEmbed({alId: arcAl, titles: [hint?.title, hint?.original].filter(Boolean), episode: animeEpisode || episode, timeout: 8000}).catch(() => []) : [],
        trEmbed && kind === 'tv' ? fetchDizifonEmbed({kind, titles: [info.title, info.original], season, episode, timeout: 9000}).catch(() => []) : [],
      ]);
      out.sources = [...(out.sources || []), ...remote.sources];
      const extraEmbeds = [...diziEmbeds, ...filmizleEmbeds, ...reanimeEmbeds, ...dizifonEmbeds];
      if (cixEmbeds.length || turkanimeEmbeds.length || animelerEmbeds.length || extraEmbeds.length) out.embeds = [...cixEmbeds, ...turkanimeEmbeds, ...animelerEmbeds, ...(out.embeds || []), ...extraEmbeds];
      // Dublaj yolu hem akış hem embed döndürebilir (ör. DiziDAD yalnız çerçeve verir); embed'ler üste eklenir.
      const dubEmbeds = (remote.sources || []).filter(s => s.kind === 'embed');
      out.embeds = [...dubEmbeds, ...(out.embeds || [])];
      out.report = remote.report;
      out.timedOut = remote.timedOut;
    }
    // Yalnızca Türkçe dublaj ya da Türkçe altyazılı kaynaklar gönderilir.
    // Embed kayıtları oynatıcıya değil çerçeveye gider; listede kalmazlar.
    if (out.sources) out.sources = out.sources.filter(s => s.kind !== 'embed' && (s.origin === 'local' || s.origin === 'manifest' || isTurkishSource(s)));
    if (out.embeds) out.embeds = out.embeds.filter(isTurkishEmbed);
    out.vidrift = null;
    return json(out);
  }
  m = path.match(/^\/api\/subs\/(tv|movie)\/(\d{1,9})$/);
  if (m) return json({subtitles: await fetchTurkishSubs({kind: m[1], id: m[2], season: int(q.get('s')), episode: int(q.get('e')), key: env.WYZIE_API_KEY})}, 200, 3600);
  // +18 arama: kaynak sitelerin kendi arama uçları; TMDB gerekmez. Sonuçlar gömülebilir iframe adresleridir.
  if (path === '/api/adult/search') {
    const qq = String(q.get('q') || '').trim();
    const sites = String(q.get('sites') || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 5);
    const cat = String(q.get('cat') || '').replace(/[^a-z0-9-]/g, '');
    if (!qq && !cat) return json({site: 'adult', items: []});
    const items = cat
      ? await fetchDoedaCategory(cat, {page: int(q.get('page')), limit: Math.min(48, int(q.get('limit'), 24))}).catch(() => [])
      : await searchAdult(qq, {sites, page: int(q.get('page')), limit: Math.min(48, int(q.get('limit'), 24))}).catch(() => []);
    return json({site: 'adult', query: qq, items}, 200, 600);
  }
  // +18 vitrin: aramasız kategori rafları (Doeda). Türkçe içerik en başta.
  if (path === '/api/adult/home') {
    const shelves = await fetchDoedaShelves({perShelf: Math.min(18, int(q.get('per'), 12))}).catch(() => []);
    return json({site: 'adult', shelves}, 200, 600);
  }
  if (path === '/api/adult/random') {
    const item = await fetchDoedaRandom({}).catch(() => null);
    if (!item) return json({error: 'Video bulunamadı'}, 404);
    return json({site: 'adult', item});
  }
  // Oynatıcı çerçevesi: komple site sayfası değil, yalnız video oynatıcısı (Doeda → jetplayer).
  m = path.match(/^\/api\/adult\/frame\/([a-z0-9-]+)$/);
  if (m) {
    const src = await fetchDoedaFrame({slug: m[1]}).catch(() => '');
    if (!src) return json({error: 'Oynatıcı bulunamadı'}, 404);
    return json({url: src}, 200, 3600);
  }
  // Tek video kaydı (paylaşılan bağlantıyla açılan oynatıcı): doğrudan akış da varsa 'sources' alanında döner.
  m = path.match(/^\/api\/adult\/video\/([a-z0-9-]+)$/);
  if (m) {
    const [siteId, ...rest] = m[1].split('-');
    const vid = rest.join('-');
    const embed = adultEmbed({site: siteId, id: vid});
    if (!embed) return json({error: 'Video bulunamadı'}, 404);
    if (siteId === 'azgin') {
      const item = await azginItem(vid).catch(() => null);
      return json({site: siteId, embed: {...embed, ...(item || {})}, frame: null, sources: []});
    }
    const frame = siteId === 'doeda' ? await fetchDoedaFrame({slug: vid}).catch(() => '') : '';
      let streams = siteId === 'xvideos' ? await fetchXvideosStream({id: vid}).catch(() => []) : [];
    if (siteId === 'kopeda') streams = await fetchKopedaStream({slug: vid}).catch(() => []);
    if (siteId === 'pizde') streams = await fetchPizdeStream({slug: vid}).catch(() => []);
      if (siteId === 'doeda') {
        // Doeda akışı referer ister: imzalı geçitten geçirilir, oynatıcı doğrudan oynatır.
        const secret = proxySecret(env);
        const raw = await fetchDoedaStream({slug: vid}).catch(() => []);
        streams = secret ? await Promise.all(raw.map(async s => ({...s, url: url.origin + await proxyPath(secret, s.url, s.referer), proxied: true}))) : [];
      }
    return json({site: siteId, embed, frame: frame || null, sources: streams}, 200, 3600);
  }
  if (path === '/api/readfy/search') return json(await searchManga(q.get('q')));
  if (path === '/api/readfy/popular') return json(await popularManga(q.get('offset')), 200, 600);
  m = path.match(/^\/api\/readfy\/manga\/([a-f0-9-]{16,48})\/chapters$/i);
  if (m) return json(await mangaChapters(m[1], q.get('offset'), q.get('lang')));
  m = path.match(/^\/api\/readfy\/manga\/([a-f0-9-]{16,48})$/i);
  if (m) return json(await mangaDetail(m[1]));
  m = path.match(/^\/api\/readfy\/chapter\/([a-f0-9-]{16,48})$/i);
  if (m) return json(await chapterPages(m[1]));
  if (path === '/api/library' || path === '/api/rescan') return json({items: []});
  if (path === '/api/img') return image(url);
  return json({error: 'Bilinmeyen uç nokta'}, 404);
}

// Geçit imza anahtarı: PROXY_SECRET yoksa mevcut gizli değerden türetilir (her dağıtımda aynı kalır)
const proxySecret = env => env.PROXY_SECRET || (env.TMDB_READ_TOKEN ? `lovell-hls:${env.TMDB_READ_TOKEN}` : '');

// okey.lovell.love tek tıkla giriş bileti: base64url(json).base64url(HMAC-SHA256) — okey/worker/auth.ts ile aynı biçim
async function okeyTicket(secret, payload) {
  const enc = new TextEncoder();
  const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const body = b64(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  return `${body}.${b64(sig)}`;
}

function profileKv(env) {
  const kv = env.PROFILES?.put ? env.PROFILES : env.MEDIA_SOURCES?.put ? env.MEDIA_SOURCES : null;
  return kv ? kvProfileStore(kv) : null;
}

function adminResponse(out) {
  const headers = {'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer'};
  if (out.cookie) headers['set-cookie'] = out.cookie;
  if (out.html != null) {
    headers['content-type'] = 'text/html; charset=utf-8';
    return new Response(out.html, {status: out.status, headers});
  }
  headers['content-type'] = 'application/json; charset=utf-8';
  return new Response(JSON.stringify(out.data || {}), {status: out.status, headers});
}

// Herkese aynı dönen katalog yanıtları Cloudflare edge önbelleğinde tutulur (kendi max-age süreleri kadar).
// Böylece yeni bir Worker örneği her ziyaretçi için TMDB/AniList'e baştan gitmez. Anahtar kontrolü önbellekten
// önce yapılır; kaynak/profil gibi kişiye ya da ana göre değişen uçlar (no-store) hiç önbelleğe girmez.
const EDGE_CACHED = /^\/api\/(home|week|browse|search|genres|trailer|title|episodes)(\/|$)/;
async function cachedApi(url, env, ctx) {
  const cache = EDGE_CACHED.test(url.pathname) ? globalThis.caches?.default : null;
  const key = cache && new Request(url.href, {method: 'GET'});
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) return hit;
  }
  const res = await api(url, env);
  if (cache && res.status === 200 && /(^|[\s,])public, max-age=[1-9]/.test(res.headers.get('cache-control') || '')) {
    const put = cache.put(key, res.clone()).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(put);
  }
  return res;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const gateConfig = adminConfig(env);
    if (gateConfig && url.pathname === '/' + gateConfig.path) {
      let body = {};
      if (request.method === 'POST') {
        const text = await request.text();
        if (text.length > 350000) return json({error: 'İstek çok büyük'}, 413);
        try { body = text ? JSON.parse(text) : {}; } catch { return json({error: 'Geçersiz JSON'}, 400); }
      }
      const store = profileKv(env);
      if (!store) return json({error: 'Profil kaydı bu sunucuda kapalı'}, 503);
      const out = await adminRequest({
        method: request.method,
        pathname: url.pathname,
        cookieHeader: request.headers.get('cookie'),
        body,
        store,
        ip: request.headers.get('cf-connecting-ip') || '',
        secure: url.protocol === 'https:',
        config: gateConfig,
      });
      return adminResponse(out);
    }
    const secure = url.protocol === 'https:';
    if (url.pathname === '/api/profile') {
      if (!['GET', 'POST', 'PUT', 'DELETE'].includes(request.method)) return json({error: 'Desteklenmeyen istek'}, 405);
      const store = profileKv(env);
      if (!store) return json({error: 'Profil kaydı bu sunucuda kapalı'}, 503);
      let body = {};
      if (request.method === 'POST' || request.method === 'PUT') {
        const text = await request.text();
        if (text.length > 350000) return json({error: 'İstek çok büyük'}, 413);
        try { body = text ? JSON.parse(text) : {}; } catch { return json({error: 'Geçersiz JSON'}, 400); }
      }
      if (request.method === 'POST' && body?.leave) {
        return new Response(JSON.stringify({ok: true}), {headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': clearPassCookie(secure)}});
      }
      const key = requestKey(request.headers.get('x-lovell-key'), request.headers.get('cookie'));
      const out = await profileRequest({
        method: request.method,
        key,
        body,
        store,
        ip: request.headers.get('cf-connecting-ip') || '',
      });
      const res = json(out.data, out.status);
      const shown = normalizeKey(key);
      if (shown && (out.status === 200 || out.status === 201)) res.headers.set('set-cookie', passCookie(shown, secure));
      return res;
    }
    let open = null;
    if (url.pathname.startsWith('/api/') || isHlsProxyPath(url.pathname)) {
      const store = profileKv(env);
      open = store && await profileOpen(store, requestKey(request.headers.get('x-lovell-key'), request.headers.get('cookie')));
      if (!open) return json({error: 'Anahtar gerekli'}, 401);
    }
    // Korumalı indirmeler (R2). Yalnız anahtarla girenler erişir; dosya adı sabit listeden gelir (keyfi R2 erişimi yok).
    {
      const dl = url.pathname.match(/^\/api\/indir\/([a-z0-9.-]+)$/);
      if (dl) {
        if (request.method !== 'GET' && request.method !== 'HEAD') return json({error: 'Desteklenmeyen istek'}, 405);
        const DOWNLOADS = {'lovell.msi': {object: 'lovell.msi', filename: 'Lovell.msi', type: 'application/x-msi'}};
        const item = DOWNLOADS[dl[1]];
        if (!item) return json({error: 'Dosya bulunamadı'}, 404);
        if (!env.DOWNLOADS) return json({error: 'İndirme kaynağı ayarlanmamış'}, 503);
        const range = request.headers.get('range');
        const m = range && range.match(/^bytes=(\d*)-(\d*)$/);
        const opt = {};
        if (m) {
          if (m[1] && m[2]) opt.range = {offset: Number(m[1]), length: Number(m[2]) - Number(m[1]) + 1};
          else if (m[1]) opt.range = {offset: Number(m[1])};
          else if (m[2]) opt.range = {suffix: Number(m[2])};
        }
        const obj = request.method === 'HEAD' ? await env.DOWNLOADS.head(item.object) : await env.DOWNLOADS.get(item.object, opt);
        if (!obj) return json({error: 'Dosya bulunamadı'}, 404);
        const h = new Headers();
        h.set('content-type', item.type);
        h.set('content-disposition', `attachment; filename="${item.filename}"`);
        h.set('cache-control', 'private, no-store');
        h.set('accept-ranges', 'bytes');
        if (request.method === 'HEAD') { h.set('content-length', String(obj.size)); return new Response(null, {headers: h}); }
        const r = obj.range;
        if (r && (r.offset || (r.length != null && r.length !== obj.size))) {
          const start = r.offset || 0;
          const len = r.length != null ? r.length : obj.size - start;
          h.set('content-range', `bytes ${start}-${start + len - 1}/${obj.size}`);
          h.set('content-length', String(len));
          return new Response(obj.body, {status: 206, headers: h});
        }
        h.set('content-length', String(obj.size));
        return new Response(obj.body, {headers: h});
      }
    }
    // Lovell Okey (okey.lovell.love) tek tıkla giriş: 2 dk geçerli, OKEY_SECRET ile imzalı bilet.
    // Ham anahtar okey tarafına hiç gitmez; okey worker'ı imzayı doğrulayıp profili aynı KV'den okur.
    if (url.pathname === '/api/okey-ticket') {
      if (request.method !== 'POST') return json({error: 'Desteklenmeyen istek'}, 405);
      if (!env.OKEY_SECRET) return json({error: 'Okey bağlantısı ayarlanmamış'}, 503);
      const hash = await hashKey(requestKey(request.headers.get('x-lovell-key'), request.headers.get('cookie')));
      if (!hash) return json({error: 'Anahtar gerekli'}, 401);
      let body = {};
      try { body = JSON.parse(await request.text() || '{}'); } catch {}
      const next = /^\/[A-Za-z0-9/_\-?=&.]*$/.test(String(body.next || '')) && !String(body.next).startsWith('//') ? String(body.next) : '/';
      const ticket = await okeyTicket(env.OKEY_SECRET, {h: hash, aud: 'okey', exp: Date.now() + 120000});
      return json({url: `${env.OKEY_URL || 'https://okey.lovell.love'}/api/sso?t=${encodeURIComponent(ticket)}&next=${encodeURIComponent(next)}`});
    }
    // +18 gizli kapı: kod anahtara bağlıdır (bkz. lib/adult-gate.js)
    if (url.pathname === '/api/adult/gate') {
      if (request.method !== 'POST') return json({error: 'Desteklenmeyen istek'}, 405);
      if (String(env.ADULT_PUBLIC || '') === '1') return json({ok: true});
      const text = await request.text();
      let body = {};
      try { body = text ? JSON.parse(text) : {}; } catch { return json({error: 'Geçersiz JSON'}, 400); }
      const hash = await hashKey(requestKey(request.headers.get('x-lovell-key'), request.headers.get('cookie')));
      const ok = await adultCodeOk(env, hash, body?.code);
      return ok ? json({ok: true}) : json({error: 'Kod yanlış'}, 403);
    }
    if (url.pathname === '/api/music/lookup') {
      if (request.method !== 'POST') return json({error: 'Desteklenmeyen istek'}, 405);
      try {
        const text = await request.text();
        if (text.length > 4000) return json({error: 'İstek çok büyük'}, 413);
        const body = text ? JSON.parse(text) : {};
        return json(await lookupMusic(body?.urlOrId, env.SEARCHIFY_URL));
      } catch (e) {
        if (e instanceof SyntaxError) return json({error: 'Geçersiz JSON'}, 400);
        return json({error: e.message || 'Parça bilgisi alınamadı'}, e.status || 502);
      }
    }
    if (url.pathname === '/api/speed/result') {
      if (request.method !== 'POST') return json({error: 'Desteklenmeyen istek'}, 405);
      try {
        const text = await request.text();
        if (text.length > 4000) return json({error: 'İstek çok büyük'}, 413);
        const body = text ? JSON.parse(text) : {};
        const key = requestKey(request.headers.get('x-lovell-key'), request.headers.get('cookie'));
        const hash = await hashKey(key);
        const store = profileKv(env);
        const out = await submitSpeed({store, hash, rec: open, body, ip: request.headers.get('cf-connecting-ip') || ''});
        return json(out.data, out.status);
      } catch (e) {
        if (e instanceof SyntaxError) return json({error: 'Geçersiz JSON'}, 400);
        return json({error: e.message || 'Kayıt alınamadı'}, e.status || 400);
      }
    }
    if (url.pathname === '/api/speed/board') {
      if (!['GET', 'HEAD'].includes(request.method)) return json({error: 'Desteklenmeyen istek'}, 405);
      const key = requestKey(request.headers.get('x-lovell-key'), request.headers.get('cookie'));
      const hash = await hashKey(key);
      const store = profileKv(env);
      const out = await listSpeedBoard({store, hash, duration: url.searchParams.get('duration'), lang: url.searchParams.get('lang')});
      return json(out);
    }
    if (url.pathname === '/api/comments') {
      const kv = env.PROFILES?.put ? env.PROFILES : env.MEDIA_SOURCES?.put ? env.MEDIA_SOURCES : null;
      if (!kv) return json({error: 'Yorumlar bu sunucuda kapalı'}, 503);
      const store = kvCommentStore(kv);
      const hash = await hashKey(requestKey(request.headers.get('x-lovell-key'), request.headers.get('cookie')));
      const q = url.searchParams;
      let out;
      if (request.method === 'GET' || request.method === 'HEAD') out = await listComments({store, hash, kind: q.get('kind'), id: q.get('id')});
      else if (request.method === 'DELETE') out = await deleteComment({store, hash, kind: q.get('kind'), id: q.get('id'), cid: q.get('cid')});
      else if (request.method === 'POST') {
        const text = await request.text();
        if (text.length > 4000) return json({error: 'İstek çok büyük'}, 413);
        let body;
        try { body = text ? JSON.parse(text) : {}; } catch { return json({error: 'Geçersiz JSON'}, 400); }
        out = await postComment({store, hash, rec: open, body});
      } else return json({error: 'Desteklenmeyen istek'}, 405);
      return json(out.data, out.status);
    }
    if (!['GET', 'HEAD'].includes(request.method)) return json({error: 'Desteklenmeyen istek'}, 405);
    if (isHlsProxyPath(url.pathname)) return handleHlsProxy(proxySecret(env), url.pathname, request.headers.get('range'), url.search);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await cachedApi(url, env, ctx);
      } catch (e) {
        return json({error: e.message || 'İstek başarısız', details: e.details}, e.status === 400 ? 400 : 503);
      }
    }
    return env.ASSETS.fetch(request);
  },
};

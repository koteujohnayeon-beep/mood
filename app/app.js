'use strict';

/* =========================================================================
   mood — desktop music player
   Search: YouTube Data API v3 (user's own key)
   Playback: official YouTube IFrame Player API
   ========================================================================= */

const API_BASE = 'https://www.googleapis.com/youtube/v3';
const LIB_KEY = 'mood.library.v1';
const API_KEY_KEY = 'mood.apiKey';
const RECENT_MAX = 60;

const MOODS = [
  { label: '요즘 K-POP', q: 'K-POP 신곡', c: '#ff4d6d' },
  { label: '감성 발라드', q: '감성 발라드', c: '#8b7bff' },
  { label: '인디 & 밴드', q: '한국 인디 밴드', c: '#3ddc84' },
  { label: '힙합 · R&B', q: '국내 힙합 R&B', c: '#ffb020' },
  { label: '시티팝', q: 'city pop', c: '#ff8fd6' },
  { label: '로파이 공부', q: 'lofi hip hop', c: '#4cc9f0' },
  { label: '재즈 카페', q: 'jazz cafe', c: '#e0a26b' },
  { label: '드라이브 팝', q: 'driving pop songs', c: '#ff8f5c' },
  { label: 'OST 명곡', q: '드라마 OST 명곡', c: '#b4e05a' },
  { label: '운동할 때', q: 'workout music', c: '#ff5a36' },
];

/* ---------- DOM helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const SVG_NS = 'http://www.w3.org/2000/svg';

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function icon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `ic ${cls}`.trim());
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function setIcon(button, name) {
  const use = button.querySelector('use');
  if (use) use.setAttribute('href', `#i-${name}`);
}

function bars() {
  return h('span', { class: 'bars' }, h('i'), h('i'), h('i'));
}

/* ---------- Formatting ---------- */
const decoder = document.createElement('textarea');
function decodeEntities(s) {
  decoder.innerHTML = s || '';
  return decoder.value;
}

function cleanArtist(name) {
  return (name || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .replace(/\s*(official|공식)\s*(channel|채널)?$/i, '')
    .trim() || name;
}

function parseDuration(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  if (!m) return 0;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const hh = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

function fmtTotal(sec) {
  const hh = Math.floor(sec / 3600);
  const mm = Math.round((sec % 3600) / 60);
  return hh ? `${hh}시간 ${mm}분` : `${mm}분`;
}

const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 });
const fmtViews = (n) => (n ? `조회수 ${compact.format(n)}회` : '');

/* ---------- Library (persisted) ---------- */
function loadLibrary() {
  let d = {};
  try { d = JSON.parse(localStorage.getItem(LIB_KEY)) || {}; } catch { d = {}; }
  return {
    likes: Array.isArray(d.likes) ? d.likes : [],
    recent: Array.isArray(d.recent) ? d.recent : [],
    playlists: Array.isArray(d.playlists) ? d.playlists : [],
    albums: Array.isArray(d.albums) ? d.albums : [],
    artists: Array.isArray(d.artists) ? d.artists : [],
    volume: Number.isFinite(d.volume) ? d.volume : 80,
    muted: !!d.muted,
    shuffle: !!d.shuffle,
    repeat: ['off', 'all', 'one'].includes(d.repeat) ? d.repeat : 'off',
    npOpen: d.npOpen !== false,
  };
}

const lib = loadLibrary();
let saveTimer = 0;
function saveLibrary() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => localStorage.setItem(LIB_KEY, JSON.stringify(lib)), 150);
}
window.addEventListener('beforeunload', () => localStorage.setItem(LIB_KEY, JSON.stringify(lib)));

const pick = (t) => {
  const o = { id: t.id, title: t.title, artist: t.artist, thumb: t.thumb, duration: t.duration || 0 };
  if (t.channelId) o.channelId = t.channelId;
  if (t.lookup) o.lookup = t.lookup; // not on YouTube yet: searched when played
  return o;
};
const isLiked = (id) => lib.likes.some((t) => t.id === id);
const isFollowing = (id) => lib.artists.some((a) => a.id === id);
const isAlbumSaved = (id) => lib.albums.some((a) => a.id === id);

/* ---------- Persistent API cache (saves quota across restarts) ---------- */
const CACHE_KEY = 'mood.cache.v1';
const CACHE_MAX = 150;
const HOUR = 3600 * 1000;
let apiCache = {};
try { apiCache = JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { apiCache = {}; }
let cacheTimer = 0;

async function cached(key, ttl, fn) {
  const hit = apiCache[key];
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  const v = await fn();
  if (v && v.partial) return v; // incomplete result: show it, but try again next time
  apiCache[key] = { t: Date.now(), v };
  const keys = Object.keys(apiCache);
  if (keys.length > CACHE_MAX) {
    keys.sort((a, b) => apiCache[a].t - apiCache[b].t).slice(0, keys.length - CACHE_MAX).forEach((k) => delete apiCache[k]);
  }
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(apiCache)); } catch { apiCache = {}; localStorage.removeItem(CACHE_KEY); }
  }, 300);
  return v;
}

/* ---------- App state ---------- */
const state = {
  apiKey: localStorage.getItem(API_KEY_KEY) || '',
  view: 'home',
  viewArg: null,
  queue: [],
  index: -1,
  history: [],
  played: new Set(),
  player: null,
  playerReady: false,
  playing: false,
  errorStreak: 0,
  seeking: false,
  theater: false,
  sheet: false,
  search: { query: '', type: 'song', items: [], next: null, loading: false, error: '', token: 0 },
  navDepth: 0,
};
const currentTrack = () => state.queue[state.index] || null;
const mobileQuery = matchMedia('(max-width: 760px)');
const isMobile = () => mobileQuery.matches;

/* =========================================================================
   YouTube Data API
   ========================================================================= */
class ApiError extends Error {}

function apiErrorMessage(reasons, status) {
  const has = (...r) => r.some((x) => reasons.includes(x));
  if (has('quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'))
    return '오늘의 검색 한도를 다 썼어요. 한국 시간 오후 4~5시쯤 초기화돼요. (이미 검색한 곡과 보관함은 계속 재생 가능)';
  if (has('keyInvalid', 'API_KEY_INVALID', 'keyExpired'))
    return 'API 키가 올바르지 않아요. 설정에서 키를 다시 확인해 주세요.';
  if (has('accessNotConfigured', 'SERVICE_DISABLED'))
    return 'Google Cloud 프로젝트에서 YouTube Data API v3를 "사용"으로 설정해 주세요.';
  if (has('ipRefererBlocked', 'API_KEY_HTTP_REFERRER_BLOCKED', 'API_KEY_SERVICE_BLOCKED', 'forbidden'))
    return `API 키 제한에 ${location.origin}/* 주소를 허용해 주세요.`;
  return `YouTube 요청에 실패했어요 (${status}).`;
}

async function ytApi(path, params, key = state.apiKey) {
  const url = new URL(`${API_BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('key', key);
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new ApiError('인터넷 연결을 확인해 주세요.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data.error || {};
    const reasons = [
      ...(e.errors || []).map((x) => x.reason),
      ...(e.details || []).map((x) => x.reason),
      e.status,
    ].filter(Boolean);
    throw new ApiError(apiErrorMessage(reasons, res.status));
  }
  return data;
}

/* ---------- Builders ---------- */
const thumbUrl = (thumbs, ...sizes) => {
  for (const s of sizes) if (thumbs && thumbs[s] && thumbs[s].url) return thumbs[s].url;
  return '';
};

// raw: { id, title, channelTitle, channelId, thumbs }
async function buildTracks(raws, { dropShort = true } = {}) {
  raws = raws.filter((r) => r.id);
  const details = {};
  for (let i = 0; i < raws.length; i += 50) {
    const ids = raws.slice(i, i + 50).map((r) => r.id).join(',');
    const v = await ytApi('videos', { part: 'contentDetails,statistics', id: ids });
    for (const x of v.items || []) details[x.id] = x;
  }
  return raws.map((r) => {
    const d = details[r.id];
    return {
      id: r.id,
      title: decodeEntities(r.title),
      artist: cleanArtist(decodeEntities(r.channelTitle)),
      channelId: r.channelId || '',
      thumb: thumbUrl(r.thumbs, 'medium', 'default') || `https://i.ytimg.com/vi/${r.id}/mqdefault.jpg`,
      duration: d ? parseDuration(d.contentDetails && d.contentDetails.duration) : 0,
      views: d && d.statistics ? +d.statistics.viewCount || 0 : 0,
    };
  }).filter((t) => !dropShort || t.duration === 0 || t.duration > 30); // drop Shorts-length clips
}

const fromSearchItem = (i) => ({
  id: i.id && i.id.videoId, title: i.snippet.title, channelTitle: i.snippet.channelTitle,
  channelId: i.snippet.channelId, thumbs: i.snippet.thumbnails,
});

const ALBUM_PREFIX = /^(Album|EP|Single)\s*-\s*/i;
function makeAlbum(p) {
  const id = typeof p.id === 'string' ? p.id : p.id && p.id.playlistId;
  const sn = p.snippet || {};
  const raw = decodeEntities(sn.title || '');
  const m = ALBUM_PREFIX.exec(raw);
  const isAlbum = id && id.startsWith('OLAK5uy_');
  const kind = m ? { album: '앨범', ep: 'EP', single: '싱글' }[m[1].toLowerCase()] : isAlbum ? '앨범' : '재생목록';
  return {
    id,
    title: raw.replace(ALBUM_PREFIX, ''),
    kind,
    isAlbum: !!(isAlbum || m),
    artist: cleanArtist(decodeEntities(sn.channelTitle || '')),
    channelId: sn.channelId || '',
    thumb: thumbUrl(sn.thumbnails, 'medium', 'high', 'default'),
    count: p.contentDetails ? p.contentDetails.itemCount || 0 : 0,
    published: sn.publishedAt || '',
  };
}

const norm = (s) => (s || '').toLowerCase().replace(/[\s\-_.·()[\]'"]/g, '');

/* ---------- Loaders ---------- */
async function fetchSearchPage(query, type, pageToken) {
  const key = `search2|${type}|${query.toLowerCase()}|${pageToken || ''}`;
  return cached(key, 12 * HOUR, async () => {
    const base = { part: 'snippet', maxResults: '25', q: query, regionCode: 'KR', relevanceLanguage: 'ko' };
    if (pageToken) base.pageToken = pageToken;

    if (type === 'album') {
      // Only YouTube's official album releases; fan-made playlists are dropped.
      const data = await ytApi('search', { ...base, type: 'playlist', maxResults: '50' });
      const items = await officialAlbums((data.items || []).map(makeAlbum));
      return { items, next: data.nextPageToken || null };
    }
    if (type === 'artist') {
      const data = await ytApi('search', { ...base, type: 'channel' });
      const ids = (data.items || []).map((i) => i.id && i.id.channelId).filter(Boolean);
      const items = ids.length ? await fetchChannels(ids) : [];
      return { items, next: data.nextPageToken || null };
    }
    const data = await ytApi('search', {
      ...base,
      type: 'video',
      q: type === 'mv' ? `${query} MV` : query,
      videoCategoryId: '10',
      videoEmbeddable: 'true',
      videoSyndicated: 'true',
    });
    const items = await buildTracks((data.items || []).map(fromSearchItem));
    return { items, next: data.nextPageToken || null };
  });
}

async function fetchChannels(ids) {
  const data = await ytApi('channels', { part: 'snippet,statistics', id: ids.join(',') });
  const byId = {};
  for (const c of data.items || []) {
    byId[c.id] = {
      id: c.id,
      name: cleanArtist(decodeEntities(c.snippet.title)),
      thumb: thumbUrl(c.snippet.thumbnails, 'medium', 'high', 'default'),
      subs: c.statistics && !c.statistics.hiddenSubscriberCount ? +c.statistics.subscriberCount || 0 : 0,
    };
  }
  return ids.map((id) => byId[id]).filter(Boolean);
}

async function playlistTracks(playlistId, max = 200) {
  const raws = [];
  let pageToken = '';
  do {
    const params = { part: 'snippet', playlistId, maxResults: '50' };
    if (pageToken) params.pageToken = pageToken;
    const data = await ytApi('playlistItems', params);
    for (const it of data.items || []) {
      const sn = it.snippet || {};
      if (!sn.resourceId || !sn.videoOwnerChannelId) continue; // private / deleted
      raws.push({ id: sn.resourceId.videoId, title: sn.title, channelTitle: sn.videoOwnerChannelTitle, channelId: sn.videoOwnerChannelId, thumbs: sn.thumbnails });
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken && raws.length < max);
  return buildTracks(raws.slice(0, max), { dropShort: false });
}

/* ---------- Official albums ----------
   YouTube auto-generates a playlist for every official release (id starts with OLAK5uy_),
   and every song in it is uploaded by the artist's own (Topic) channel. Fan-made playlists
   never have that, so we keep an album only if its songs really belong to the artist. */
const sameArtist = (a, b) => {
  const x = norm(a);
  const y = norm(b);
  return x.length >= 2 && y.length >= 2 && (x === y || x.includes(y) || y.includes(x));
};

// The album's artist is whoever uploaded most of its songs.
function applyOwner(album, tracks) {
  const counts = {};
  for (const t of tracks) if (t.channelId) counts[t.channelId] = (counts[t.channelId] || 0) + 1;
  const topId = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  album.ownerShare = topId ? counts[topId] / tracks.length : 0;
  if (topId && album.ownerShare >= 0.5) {
    album.channelId = topId;
    album.artist = tracks.find((t) => t.channelId === topId).artist;
  } else if (tracks.length) {
    album.channelId = '';
    album.artist = '여러 아티스트';
  }
  if (!album.thumb && tracks[0]) album.thumb = tracks[0].thumb;
  album.count = tracks.length;
  return album;
}

function cachePut(key, v) {
  apiCache[key] = { t: Date.now(), v };
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(apiCache)); } catch { apiCache = {}; localStorage.removeItem(CACHE_KEY); }
  }, 300);
}

// Loads an album's songs (≈2 quota units) and keeps them so the album opens instantly later.
async function inspectAlbum(album) {
  const key = `album|${album.id}`;
  const hit = apiCache[key];
  if (hit && Date.now() - hit.t < 7 * 24 * HOUR) return hit.v;
  const tracks = await playlistTracks(album.id, 200);
  const data = { album: applyOwner({ ...album }, tracks), tracks };
  if (tracks.length) cachePut(key, data);
  return data;
}

async function officialAlbums(candidates, artist = null, limit = 15) {
  const releases = candidates.filter((a) => a.id && a.id.startsWith('OLAK5uy_'));
  const seen = new Set();
  const unique = releases.filter((a) => !seen.has(a.id) && seen.add(a.id)).slice(0, limit);
  const results = await Promise.all(unique.map((a) => inspectAlbum(a).catch(() => null)));
  return results
    .filter((r) => r && r.tracks.length)
    .filter((r) => !artist || r.album.channelId === artist.id || (r.album.ownerShare >= 0.5 && sameArtist(r.album.artist, artist.name)))
    .map((r) => r.album)
    .sort((a, b) => (b.published || '').localeCompare(a.published || ''));
}

/* ---------- Apple (iTunes Search API): full discography with release dates ----------
   Free, no key, no YouTube quota. Used for the album list only; playback stays on YouTube. */
const ITUNES = 'https://itunes.apple.com';
const albumMeta = new Map(); // route id -> Apple album info (year, cover, link)

async function itunes(path, params) {
  const url = new URL(`${ITUNES}/${path}`);
  for (const [k, v] of Object.entries({ country: 'KR', lang: 'ko_kr', ...params })) url.searchParams.set(k, v);
  let res;
  try { res = await fetch(url); } catch { throw new ApiError('Apple 음악 정보에 연결하지 못했어요.'); }
  if (!res.ok) throw new ApiError(`Apple 음악 정보를 불러오지 못했어요 (${res.status}).`);
  return res.json();
}

const RELEASE_SUFFIX = /\s*-\s*(Single|EP)$/i;
function makeItunesAlbum(c) {
  const name = decodeEntities(c.collectionName || '');
  const m = RELEASE_SUFFIX.exec(name);
  const date = (c.releaseDate || '').slice(0, 10);
  return {
    id: `itunes:${c.collectionId}`,
    itunesId: c.collectionId,
    title: name.replace(RELEASE_SUFFIX, ''),
    kind: m ? (m[1].toLowerCase() === 'ep' ? 'EP' : '싱글') : '앨범',
    isAlbum: true,
    artist: c.artistName || '',
    channelId: '',
    thumb: (c.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/600x600bb.'),
    count: c.trackCount || 0,
    date,
    year: date.slice(0, 4),
    appleUrl: c.collectionViewUrl || '',
  };
}

const normTitle = (s) => norm((s || '').replace(/[([]\s*(feat|with|prod)[^)\]]*[)\]]/gi, ''));
function titlesMatch(a, b) {
  const x = normTitle(a);
  const y = normTitle(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x));
}

function mostCommon(list) {
  const c = {};
  for (const x of list) c[x] = (c[x] || 0) + 1;
  return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || '';
}

// Finds the artist on Apple and returns their releases. The match is confirmed by
// album titles shared with YouTube's official albums, so a same-named artist isn't picked.
async function itunesDiscography(name, ytAlbums) {
  const found = await itunes('search', { term: name, entity: 'musicArtist', limit: '5' });
  const cands = (found.results || []).filter((r) => r.artistId);
  const ordered = [
    ...cands.filter((c) => sameArtist(c.artistName, name)),
    ...cands.filter((c) => !sameArtist(c.artistName, name)),
  ].slice(0, 3);

  for (const c of ordered) {
    const d = await itunes('lookup', { id: c.artistId, entity: 'album', limit: '200' });
    const cols = (d.results || []).filter((x) => x.wrapperType === 'collection');
    const local = mostCommon(cols.filter((x) => x.artistId === c.artistId).map((x) => x.artistName)) || c.artistName;
    // Their own releases plus duets ("A & B"); songs where they're only featured belong to others.
    const own = cols.filter((x) => x.artistId === c.artistId || norm(x.artistName).includes(norm(local)));
    const seen = new Set();
    const albums = own.map(makeItunesAlbum).filter((a) => {
      const k = `${a.kind}|${normTitle(a.title)}`;
      return !seen.has(k) && seen.add(k);
    });
    const nameOk = sameArtist(c.artistName, name) || sameArtist(local, name);
    const overlap = ytAlbums.some((y) => albums.some((a) => titlesMatch(a.title, y.title)));
    if (overlap || (nameOk && !ytAlbums.length)) return { artistId: c.artistId, name: local, albums };
  }
  return null;
}

// Apple list + YouTube links. Albums YouTube has play right away; the rest are looked up when opened.
function mergeAlbums(appleAlbums, ytAlbums) {
  const used = new Set();
  const pickYt = (a, test) => ytAlbums.find((y) => !used.has(y.id) && test(y, a));
  const merged = appleAlbums.map((a) => {
    const y = pickYt(a, (y, x) => normTitle(y.title) === normTitle(x.title)) || pickYt(a, (y, x) => titlesMatch(y.title, x.title));
    if (!y) return a;
    used.add(y.id);
    return { ...a, id: y.id, ytId: y.id, channelId: y.channelId };
  });
  for (const y of ytAlbums) if (!used.has(y.id)) merged.push({ ...y, date: (y.published || '').slice(0, 10), year: '' });
  return merged.sort((p, q) => (q.date || '').localeCompare(p.date || ''));
}

// Opening an Apple-only album: find YouTube's official release of it (≈100 units, once a week).
// If YouTube doesn't have it, show Apple's track list and look each song up when it's played.
function loadItunesAlbum(collectionId, hint = {}) {
  return cached(`italbum|${collectionId}`, 7 * 24 * HOUR, async () => {
    const d = await itunes('lookup', { id: collectionId, entity: 'song', limit: '200' });
    const col = (d.results || []).find((x) => x.wrapperType === 'collection');
    if (!col) throw new ApiError('앨범 정보를 찾을 수 없어요.');
    const album = { ...makeItunesAlbum(col), hint };
    let partial = false;

    if (state.apiKey) {
      try {
        const s = await ytApi('search', { part: 'snippet', type: 'playlist', q: `${hint.name || album.artist} ${album.title}`, maxResults: '10', regionCode: 'KR' });
        const found = await officialAlbums((s.items || []).map(makeAlbum), null, 6);
        const y = found.find((f) => titlesMatch(f.title, album.title)
          && (f.channelId === hint.channelId || sameArtist(f.artist, album.artist) || sameArtist(f.artist, hint.name)));
        if (y) {
          const yt = await inspectAlbum(y);
          return { album: { ...album, ytId: y.id, channelId: yt.album.channelId }, tracks: yt.tracks, source: 'youtube' };
        }
      } catch {
        partial = true; // e.g. quota ran out: show Apple's list now, try YouTube again next time
      }
    }

    let songs = (d.results || []).filter((x) => x.wrapperType === 'track');
    if (!songs.length) {
      // The Korean store often has no track lists; the US store does (titles may be in English).
      const us = await itunes('lookup', { id: collectionId, entity: 'song', limit: '200', country: 'US', lang: 'en_us' }).catch(() => ({}));
      songs = (us.results || []).filter((x) => x.wrapperType === 'track');
    }
    songs.sort((a, b) => (a.discNumber - b.discNumber) || (a.trackNumber - b.trackNumber));
    const tracks = songs.map((s) => ({
      id: `lookup:${s.trackId}`,
      lookup: `${hint.name || s.artistName} ${s.trackName}`,
      title: s.trackName,
      artist: hint.name || s.artistName,
      channelId: hint.channelId || '',
      thumb: album.thumb,
      duration: Math.round((s.trackTimeMillis || 0) / 1000),
    }));
    return { album, tracks, source: 'itunes', partial };
  });
}

// One YouTube search per song (≈100 units), remembered for a month.
function resolveLookup(t) {
  return cached(`lookup|${norm(t.lookup)}`, 30 * 24 * HOUR, async () => {
    const d = await ytApi('search', {
      part: 'snippet', type: 'video', q: t.lookup, maxResults: '5',
      videoCategoryId: '10', videoEmbeddable: 'true', videoSyndicated: 'true', regionCode: 'KR',
    });
    const items = (d.items || []).filter((i) => i.id && i.id.videoId);
    if (!items.length) throw new ApiError(`YouTube에서 “${t.title}”을(를) 찾지 못했어요.`);
    // Prefer the official audio from the artist's Topic channel
    const best = items.find((i) => / - Topic$/i.test(i.snippet.channelTitle || '')) || items[0];
    const [track] = await buildTracks([fromSearchItem(best)], { dropShort: false });
    return track;
  });
}

function albumLoader(id) {
  if (id.startsWith('itunes:')) {
    const meta = albumMeta.get(id) || lib.albums.find((a) => a.id === id) || {};
    return () => loadItunesAlbum(id.slice(7), meta.hint || {});
  }
  return () => loadAlbum(id);
}

// Apple's details (title, year, cover, link) win over YouTube's when we have them.
function withAppleInfo(id, album) {
  const meta = albumMeta.get(id) || lib.albums.find((a) => a.id === id && a.itunesId);
  if (!meta || !meta.itunesId) return album;
  return {
    ...album,
    title: meta.title || album.title,
    kind: meta.kind || album.kind,
    thumb: meta.thumb || album.thumb,
    date: meta.date, year: meta.year, appleUrl: meta.appleUrl, itunesId: meta.itunesId,
  };
}

const fmtDate = (d) => (d ? d.replace(/-/g, '.') : '');

// ~230 YouTube quota units the first time (Apple data is free), then cached for a day.
function loadArtist(channelId) {
  return cached(`artist3|${channelId}`, 24 * HOUR, async () => {
    const ch = await ytApi('channels', { part: 'snippet,statistics,brandingSettings,contentDetails', id: channelId });
    const c = (ch.items || [])[0];
    if (!c) throw new ApiError('아티스트 정보를 찾을 수 없어요.');
    const sn = c.snippet || {};
    const st = c.statistics || {};
    const name = cleanArtist(decodeEntities(sn.title));
    const banner = c.brandingSettings && c.brandingSettings.image && c.brandingSettings.image.bannerExternalUrl;
    const uploads = c.contentDetails && c.contentDetails.relatedPlaylists && c.contentDetails.relatedPlaylists.uploads;
    let partial = false;
    const soft = (p) => p.catch(() => { partial = true; return []; });

    const [popular, latest, albumHits, playlists] = await Promise.all([
      soft(ytApi('search', { part: 'snippet', type: 'video', channelId, order: 'viewCount', maxResults: '20', videoEmbeddable: 'true' })
        .then((d) => buildTracks((d.items || []).map(fromSearchItem)))),
      uploads ? soft(playlistTracks(uploads, 12)) : [],
      soft(ytApi('search', { part: 'snippet', type: 'playlist', q: name, maxResults: '50', regionCode: 'KR' })
        .then((d) => officialAlbums((d.items || []).map(makeAlbum), { id: channelId, name }))),
      soft(ytApi('playlists', { part: 'snippet,contentDetails', channelId, maxResults: '25' })
        .then((d) => (d.items || []).map(makeAlbum).filter((p) => p.count > 0))),
    ]);
    let albums = albumHits;
    try {
      const disc = await itunesDiscography(name, albumHits);
      if (disc) albums = mergeAlbums(disc.albums.map((x) => ({ ...x, hint: { name, channelId } })), albumHits);
    } catch {
      partial = true; // Apple unreachable: show YouTube's albums now, retry later
    }

    return {
      id: channelId,
      name,
      thumb: thumbUrl(sn.thumbnails, 'high', 'medium', 'default'),
      banner: banner ? `${banner}=w2120-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj` : '',
      description: decodeEntities(sn.description || ''),
      subs: st.hiddenSubscriberCount ? 0 : +st.subscriberCount || 0,
      videos: +st.videoCount || 0,
      popular,
      latest,
      albums,
      playlists: playlists.filter((p) => !albums.some((a) => a.id === p.id)),
      partial,
    };
  });
}

// ~3 quota units, cached for a week.
function loadAlbum(playlistId) {
  return cached(`album|${playlistId}`, 7 * 24 * HOUR, async () => {
    const pl = await ytApi('playlists', { part: 'snippet,contentDetails', id: playlistId });
    const p = (pl.items || [])[0];
    if (!p) throw new ApiError('앨범을 찾을 수 없어요. 비공개로 바뀌었을 수 있어요.');
    const tracks = await playlistTracks(playlistId, 200);
    return { album: applyOwner(makeAlbum(p), tracks), tracks };
  });
}

function resolveArtistId(name) {
  return cached(`artistid|${norm(name)}`, 30 * 24 * HOUR, async () => {
    const d = await ytApi('search', { part: 'snippet', type: 'channel', q: name, maxResults: '1', regionCode: 'KR' });
    const it = (d.items || [])[0];
    if (!it) throw new ApiError('아티스트를 찾지 못했어요.');
    return it.id.channelId;
  });
}

/* Async page data for artist/album views */
const pages = new Map();
function usePage(key, loader) {
  let p = pages.get(key);
  if (!p) {
    p = { loading: true, data: null, error: '' };
    pages.set(key, p);
    loader()
      .then((d) => { p.data = d; })
      .catch((e) => { p.error = e.message || '불러오지 못했어요.'; })
      .finally(() => {
        p.loading = false;
        const visible = `${state.view}:${state.viewArg}` === key
          || (state.view === 'artist' && key === `album:${state.openAlbum}`);
        if (visible) renderMainKeepScroll();
      });
  }
  return p;
}

async function runSearch(query, type = state.search.type, more = false) {
  query = (query || '').trim();
  if (!query) return;
  if (!state.apiKey) {
    openSettings();
    toast('검색하려면 먼저 YouTube API 키를 설정해 주세요.');
    return;
  }
  const s = state.search;
  if (!more) {
    Object.assign(s, { query, type, items: [], next: null, error: '' });
    $('#search-input').value = query;
    if (state.view !== 'search') go('search');
  }
  const token = ++s.token;
  s.loading = true;
  renderMainKeepScroll();
  try {
    const page = await fetchSearchPage(query, type, more ? s.next : null);
    if (token !== s.token) return;
    const seen = new Set(s.items.map((t) => t.id));
    s.items = s.items.concat(page.items.filter((t) => !seen.has(t.id)));
    s.next = page.next;
  } catch (e) {
    if (token !== s.token) return;
    s.error = e.message;
    toast(e.message);
  } finally {
    if (token === s.token) {
      s.loading = false;
      if (state.view === 'search') renderMainKeepScroll();
    }
  }
}

/* =========================================================================
   Player (YouTube IFrame API)
   ========================================================================= */
const ytReady = new Promise((resolve) => {
  window.onYouTubeIframeAPIReady = resolve;
  const s = document.createElement('script');
  s.src = 'https://www.youtube.com/iframe_api';
  s.onerror = () => toast('YouTube 플레이어를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');
  document.head.append(s);
});

async function playIndex(i, { fromHistory = false } = {}) {
  if (i < 0 || i >= state.queue.length) return;
  if (!fromHistory && state.index >= 0 && state.index !== i) {
    state.history.push(state.index);
    if (state.history.length > 200) state.history.shift();
  }
  state.index = i;
  const t = state.queue[i];
  updateNowPlaying();

  if (t.id.startsWith('lookup:')) {
    const oldId = t.id;
    try {
      const found = await resolveLookup(t);
      Object.assign(t, { id: found.id, channelId: found.channelId || t.channelId, duration: t.duration || found.duration });
      delete t.lookup;
      // Update the same song in any loaded album so it highlights and won't be searched again
      for (const p of pages.values()) {
        for (const x of (p.data && p.data.tracks) || []) {
          if (x.id === oldId) { Object.assign(x, { id: t.id, channelId: t.channelId }); delete x.lookup; }
        }
      }
      for (const x of state.queue) if (x.id === oldId) { Object.assign(x, { id: t.id, channelId: t.channelId }); delete x.lookup; }
    } catch (e) {
      if (currentTrack() !== t) return;
      toast(e.message);
      setTimeout(() => { if (currentTrack() === t) next(true); }, 1200);
      return;
    }
    if (currentTrack() !== t) return;
    renderMainKeepScroll();
    updateNowPlaying();
  }

  state.played.add(t.id);
  addRecent(t);

  await ytReady;
  if (currentTrack() !== t) return; // user moved on while the API loaded

  if (!state.player) {
    $('#player-host').classList.remove('empty');
    syncHost();
    state.player = new YT.Player('yt-player', {
      width: '100%',
      height: '100%',
      videoId: t.id,
      playerVars: { autoplay: 1, playsinline: 1, rel: 0, origin: location.origin },
      events: {
        onReady: onPlayerReady,
        onStateChange: onPlayerState,
        onError: onPlayerError,
      },
    });
  } else if (state.playerReady) {
    state.player.loadVideoById(t.id);
    watchAutoplay();
  }
}

/* Phones may block autoplay until the video itself is tapped once. */
let autoplayTimer = 0;
function watchAutoplay() {
  clearTimeout(autoplayTimer);
  if (!isMobile()) return;
  autoplayTimer = setTimeout(() => {
    if (!state.playerReady || !state.player.getPlayerState) return;
    const s = state.player.getPlayerState();
    if (s === -1 || s === 5) {
      openSheet();
      toast('영상을 한 번 탭하면 재생이 시작돼요');
    }
  }, 2500);
}

function onPlayerReady(e) {
  state.playerReady = true;
  const p = e.target;
  p.setVolume(lib.volume);
  if (lib.muted) p.mute(); else p.unMute();
  const t = currentTrack();
  const loaded = p.getVideoData && p.getVideoData().video_id;
  if (t && loaded !== t.id) p.loadVideoById(t.id);
  else p.playVideo();
  syncHost();
  watchAutoplay();
}

function onPlayerState(e) {
  const S = YT.PlayerState;
  if (e.data === S.PLAYING) {
    state.playing = true;
    state.errorStreak = 0;
  } else if (e.data === S.PAUSED || e.data === S.ENDED) {
    state.playing = false;
  }
  updatePlayButton();
  if (e.data === S.ENDED) onEnded();
}

function onPlayerError() {
  const t = currentTrack();
  state.errorStreak += 1;
  state.playing = false;
  updatePlayButton();
  if (state.queue.length <= 1) {
    toast('이 영상은 업로더 설정 때문에 앱에서 재생할 수 없어요. 다른 버전을 골라 보세요.');
    state.errorStreak = 0;
    return;
  }
  if (state.errorStreak >= Math.min(state.queue.length, 8)) {
    toast('재생할 수 있는 곡이 없어요. 다른 곡을 검색해 보세요.');
    state.errorStreak = 0;
    return;
  }
  toast(`“${t ? t.title : '이 영상'}”은(는) 앱 재생이 막혀 있어 다음 곡으로 넘어갈게요.`);
  setTimeout(() => { if (currentTrack() === t) next(true); }, 1200);
}

function onEnded() {
  if (lib.repeat === 'one' && state.player) {
    state.player.seekTo(0, true);
    state.player.playVideo();
    return;
  }
  next(true);
}

function next(auto = false) {
  const q = state.queue;
  if (!q.length) return;
  let i;
  if (lib.shuffle && q.length > 1) {
    let pool = q.map((_, k) => k).filter((k) => k !== state.index && !state.played.has(q[k].id));
    if (!pool.length) {
      if (auto && lib.repeat !== 'all') return stopAtEnd();
      state.played.clear();
      pool = q.map((_, k) => k).filter((k) => k !== state.index);
    }
    i = pool[Math.floor(Math.random() * pool.length)];
  } else {
    i = state.index + 1;
    if (i >= q.length) {
      if (auto && lib.repeat !== 'all') return stopAtEnd();
      i = 0;
    }
  }
  playIndex(i);
}

function prev() {
  if (state.playerReady && state.player.getCurrentTime() > 3) {
    state.player.seekTo(0, true);
    return;
  }
  if (state.history.length) playIndex(state.history.pop(), { fromHistory: true });
  else if (state.index > 0) playIndex(state.index - 1, { fromHistory: true });
  else if (state.playerReady) state.player.seekTo(0, true);
}

function stopAtEnd() {
  state.playing = false;
  updatePlayButton();
}

function togglePlay() {
  if (!currentTrack()) {
    const fallback = lib.recent.length ? lib.recent : lib.likes;
    if (fallback.length) playList(fallback, 0);
    return;
  }
  if (!state.playerReady) return;
  if (state.playing) state.player.pauseVideo();
  else state.player.playVideo();
}

function playList(tracks, i = 0, { shuffle = false } = {}) {
  if (!tracks.length) return;
  state.queue = tracks.map(pick);
  state.history = [];
  state.played.clear();
  if (shuffle) {
    lib.shuffle = true;
    saveLibrary();
    updateModeButtons();
    i = Math.floor(Math.random() * tracks.length);
  }
  playIndex(i);
}

function playNext(t) {
  if (!currentTrack()) return playList([t], 0);
  state.queue.splice(state.index + 1, 0, pick(t));
  renderQueue();
  toast(`다음에 재생: ${t.title}`);
}

function addToQueue(t) {
  if (!currentTrack()) return playList([t], 0);
  state.queue.push(pick(t));
  renderQueue();
  toast(`대기열에 추가했어요: ${t.title}`);
}

function removeFromQueue(k) {
  const wasCurrent = k === state.index;
  state.queue.splice(k, 1);
  state.history = state.history.filter((x) => x !== k).map((x) => (x > k ? x - 1 : x));
  if (k < state.index) state.index -= 1;
  if (wasCurrent) {
    if (!state.queue.length) {
      state.index = -1;
      if (state.playerReady) state.player.stopVideo();
      state.playing = false;
      updateNowPlaying();
      return;
    }
    playIndex(Math.min(k, state.queue.length - 1), { fromHistory: true });
    return;
  }
  renderQueue();
}

function clearQueue() {
  const t = currentTrack();
  if (!t) return;
  state.queue = [t];
  state.index = 0;
  state.history = [];
  renderQueue();
}

/* Progress loop */
setInterval(() => {
  if (!state.playerReady || !state.player.getCurrentTime) return;
  const d = state.player.getDuration() || 0;
  const c = state.player.getCurrentTime() || 0;
  if (!state.seeking) setSeek(c, d);
}, 250);

function setSeek(c, d) {
  for (const el of [$('#seek'), $('#np-seek')]) {
    el.max = d || 0;
    el.value = c;
    el.style.setProperty('--p', d ? `${(c / d) * 100}%` : '0%');
  }
  $('#pb-time').textContent = `${fmt(c)} / ${fmt(d)}`;
  $('#np-cur').textContent = fmt(c);
  $('#np-dur').textContent = fmt(d);
}

/* =========================================================================
   Library actions
   ========================================================================= */
function addRecent(t) {
  lib.recent = [pick(t), ...lib.recent.filter((x) => x.id !== t.id)].slice(0, RECENT_MAX);
  saveLibrary();
  if (state.view === 'recent' || state.view === 'home') renderMainKeepScroll();
}

function toggleLike(t) {
  if (isLiked(t.id)) {
    lib.likes = lib.likes.filter((x) => x.id !== t.id);
    toast('좋아요를 취소했어요');
  } else {
    lib.likes.unshift(pick(t));
    toast('좋아요 표시한 곡에 추가했어요');
  }
  saveLibrary();
  syncLikeButtons();
  renderSidebar();
  if (state.view === 'liked' || state.view === 'home') renderMainKeepScroll();
}

function syncLikeButtons() {
  for (const b of $$('.like-btn[data-id]')) {
    const liked = isLiked(b.dataset.id);
    b.classList.toggle('liked', liked);
    setIcon(b, liked ? 'heart-fill' : 'heart');
    b.title = liked ? '좋아요 취소' : '좋아요';
  }
  const t = currentTrack();
  if (t) {
    const liked = isLiked(t.id);
    for (const b of [$('#pb-like'), $('#np-like')]) {
      b.classList.toggle('liked', liked);
      setIcon(b, liked ? 'heart-fill' : 'heart');
    }
  }
  $('#liked-count').textContent = lib.likes.length || '';
}

async function createPlaylist(withTrack) {
  const name = await askText('새 재생목록 이름', '');
  if (!name) return null;
  const pl = { id: `pl_${Date.now().toString(36)}`, name, tracks: withTrack ? [pick(withTrack)] : [] };
  lib.playlists.push(pl);
  saveLibrary();
  renderSidebar();
  toast(withTrack ? `“${name}”에 추가했어요` : `“${name}” 재생목록을 만들었어요`);
  return pl;
}

function addToPlaylist(pl, t) {
  if (pl.tracks.some((x) => x.id === t.id)) {
    toast(`이미 “${pl.name}”에 있는 곡이에요`);
    return;
  }
  pl.tracks.push(pick(t));
  saveLibrary();
  renderSidebar();
  toast(`“${pl.name}”에 추가했어요`);
  if (state.view === 'playlist' && state.viewArg === pl.id) renderMainKeepScroll();
}

function toggleFollow(a) {
  if (isFollowing(a.id)) {
    lib.artists = lib.artists.filter((x) => x.id !== a.id);
    toast(`${a.name} 팔로우를 취소했어요`);
  } else {
    lib.artists.unshift({ id: a.id, name: a.name, thumb: a.thumb });
    toast(`${a.name}을(를) 팔로우했어요`);
  }
  saveLibrary();
  renderSidebar();
  renderMainKeepScroll();
}

function toggleSaveAlbum(a) {
  if (isAlbumSaved(a.id)) {
    lib.albums = lib.albums.filter((x) => x.id !== a.id);
    toast('보관함에서 앨범을 뺐어요');
  } else {
    const saved = { id: a.id, title: a.title, artist: a.artist, channelId: a.channelId || '', thumb: a.thumb, kind: a.kind, count: a.count || 0 };
    for (const k of ['itunesId', 'date', 'year', 'appleUrl', 'hint']) if (a[k]) saved[k] = a[k];
    lib.albums.unshift(saved);
    toast('보관함에 앨범을 저장했어요');
  }
  saveLibrary();
  renderSidebar();
  renderMainKeepScroll();
}

async function openArtist(channelId, name) {
  if (!state.apiKey) { openSettings(); return; }
  if (channelId) { go('artist', channelId); return; }
  if (!name) return;
  try {
    toast(`${name} 아티스트 정보를 찾는 중…`);
    go('artist', await resolveArtistId(name));
  } catch (e) {
    toast(e.message);
  }
}

async function playAlbum(id, { shuffle = false } = {}) {
  if (!state.apiKey) { openSettings(); return; }
  try {
    if (id.startsWith('itunes:')) toast('YouTube에서 앨범을 찾는 중…');
    const { tracks } = await albumLoader(id)();
    if (!tracks.length) { toast('재생할 수 있는 곡이 없어요'); return; }
    playList(tracks, 0, { shuffle });
  } catch (e) {
    toast(e.message);
  }
}

/* =========================================================================
   Menus, toast, dialogs
   ========================================================================= */
const menuEl = $('#menu');

function openMenu(anchor, items) {
  menuEl.replaceChildren(...items.map((it) => {
    if (it.sep) return h('div', { class: 'menu-sep' });
    if (it.label && !it.action) return h('div', { class: 'menu-label' }, it.label);
    return h('button', {
      class: `menu-item${it.danger ? ' danger' : ''}`,
      type: 'button',
      onclick: () => { closeMenu(); it.action(); },
    }, icon(it.icon || 'note'), h('span', {}, it.text));
  }));
  menuEl.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = menuEl.offsetWidth;
  const mh = menuEl.offsetHeight;
  let x = Math.min(r.right - mw, innerWidth - mw - 8);
  if (x < 8) x = 8;
  let y = r.bottom + 4;
  if (y + mh > innerHeight - 8) y = r.top - mh - 4;
  if (y < 8) y = 8;
  menuEl.style.left = `${x}px`;
  menuEl.style.top = `${y}px`;
}

function closeMenu() { menuEl.hidden = true; }

document.addEventListener('pointerdown', (e) => {
  if (!menuEl.hidden && !menuEl.contains(e.target)) closeMenu();
}, true);
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);
$('#main').addEventListener('scroll', closeMenu, { passive: true });

function trackMenu(anchor, t, ctx = {}) {
  const liked = isLiked(t.id);
  const items = [
    { text: '다음에 재생', icon: 'play-next', action: () => playNext(t) },
    { text: '대기열에 추가', icon: 'queue', action: () => addToQueue(t) },
    { text: '재생목록에 추가', icon: 'playlist-add', action: () => playlistMenu(anchor, t) },
    { text: '아티스트 정보 보기', icon: 'person', action: () => openArtist(t.channelId, t.artist) },
    { text: liked ? '좋아요 취소' : '좋아요', icon: liked ? 'heart-fill' : 'heart', action: () => toggleLike(t) },
    { sep: true },
    { text: '뮤직비디오로 크게 보기', icon: 'video', action: () => { playList([t], 0); openTheater(); } },
    { text: 'YouTube에서 열기', icon: 'open', action: () => window.open(`https://www.youtube.com/watch?v=${t.id}`, '_blank', 'noopener') },
  ];
  if (ctx.kind === 'playlist') {
    items.push({ sep: true }, {
      text: '재생목록에서 삭제', icon: 'delete', danger: true,
      action: () => {
        const pl = lib.playlists.find((p) => p.id === ctx.id);
        if (!pl) return;
        pl.tracks.splice(ctx.index, 1);
        saveLibrary();
        renderSidebar();
        renderMainKeepScroll();
      },
    });
  }
  if (ctx.kind === 'recent') {
    items.push({ sep: true }, {
      text: '기록에서 삭제', icon: 'delete', danger: true,
      action: () => {
        lib.recent = lib.recent.filter((x) => x.id !== t.id);
        saveLibrary();
        renderMainKeepScroll();
      },
    });
  }
  openMenu(anchor, items);
}

function playlistMenu(anchor, t) {
  openMenu(anchor, [
    { label: '재생목록에 추가' },
    ...lib.playlists.map((pl) => ({ text: pl.name, icon: 'queue', action: () => addToPlaylist(pl, t) })),
    ...(lib.playlists.length ? [{ sep: true }] : []),
    { text: '새 재생목록 만들기', icon: 'add', action: () => createPlaylist(t) },
  ]);
}

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function askText(title, value = '') {
  return new Promise((resolve) => {
    const d = $('#prompt-dialog');
    const input = $('#prompt-input');
    $('#prompt-title').textContent = title;
    input.value = value;
    d.returnValue = '';
    d.showModal();
    input.select();
    d.addEventListener('close', () => resolve(d.returnValue === 'ok' ? input.value.trim() || null : null), { once: true });
  });
}
$('#prompt-cancel').addEventListener('click', () => $('#prompt-dialog').close('cancel'));

/* =========================================================================
   Components
   ========================================================================= */
function likeButton(t) {
  const liked = isLiked(t.id);
  return h('button', {
    class: `icon-btn like-btn${liked ? ' liked' : ''}`,
    type: 'button',
    title: liked ? '좋아요 취소' : '좋아요',
    dataset: { id: t.id },
    onclick: (e) => { e.stopPropagation(); toggleLike(t); },
  }, icon(liked ? 'heart-fill' : 'heart'));
}

function moreButton(t, ctx) {
  return h('button', {
    class: 'icon-btn', type: 'button', title: '더보기',
    onclick: (e) => { e.stopPropagation(); trackMenu(e.currentTarget, t, ctx); },
  }, icon('more'));
}

function trackRow(t, i, tracks, ctx = {}) {
  const cur = currentTrack();
  const isCur = !!cur && cur.id === t.id;
  return h('div', {
    class: `track-row${isCur ? ' is-current' : ''}`,
    dataset: { id: t.id },
    onclick: () => (isCur ? togglePlay() : playList(tracks, i)),
  },
  ctx.numbered
    ? h('div', { class: 'tr-num' }, h('span', { class: 'tr-n' }, i + 1), h('span', { class: 'tr-play' }, isCur ? bars() : icon('play')))
    : h('div', { class: 'tr-art' },
      h('img', { src: t.thumb, alt: '', loading: 'lazy' }),
      h('span', { class: 'tr-play' }, isCur ? bars() : icon('play'))),
  h('div', { class: 'tr-main' },
    h('div', { class: 'tr-title', title: t.title }, t.title),
    h('div', { class: 'tr-artist' }, artistLink(t))),
  h('div', { class: 'tr-dur' }, t.duration ? fmt(t.duration) : ''),
  likeButton(t),
  moreButton(t, { ...ctx, index: i }));
}

function trackList(tracks, ctx = {}) {
  return h('div', { class: 'track-list' }, tracks.map((t, i) => trackRow(t, i, tracks, ctx)));
}

function trackCard(t, i, tracks, { wide = false, ctx = {} } = {}) {
  const cur = currentTrack();
  const isCur = !!cur && cur.id === t.id;
  const views = wide ? fmtViews(t.views) : '';
  const sub = h('div', { class: 'card-sub' }, artistLink(t), views ? ` · ${views}` : '');
  return h('div', {
    class: `card${wide ? ' wide' : ''}${isCur ? ' is-current' : ''}`,
    dataset: { id: t.id },
    onclick: () => {
      if (isCur) return wide ? openTheater() : togglePlay();
      playList(tracks, i);
      if (wide) openTheater();
    },
  },
  h('div', { class: 'card-art' },
    h('img', { src: t.thumb, alt: '', loading: 'lazy' }),
    t.duration ? h('span', { class: 'card-dur' }, fmt(t.duration)) : null,
    h('span', { class: 'card-play' }, isCur ? bars() : icon('play'))),
  h('div', { class: 'card-row' },
    h('div', { class: 'card-text' },
      h('div', { class: 'card-title', title: t.title }, t.title),
      sub),
    moreButton(t, { ...ctx, index: i })));
}

/* Artist name that opens the artist page */
function artistLink(t, cls = '') {
  return h('span', {
    class: `artist-link ${cls}`.trim(),
    role: 'link',
    title: `${t.artist} 아티스트 정보`,
    onclick: (e) => { e.stopPropagation(); openArtist(t.channelId, t.artist); },
  }, t.artist);
}

function albumCard(a, { selected = false, onSelect = null } = {}) {
  return h('div', {
    class: `card album-card${selected ? ' selected' : ''}`,
    onclick: onSelect || (() => go('album', a.id)),
  },
    h('div', { class: 'card-art' },
      a.thumb ? h('img', { src: a.thumb, alt: '', loading: 'lazy' }) : icon('library'),
      h('button', {
        class: 'card-play', type: 'button', title: '재생',
        onclick: (e) => { e.stopPropagation(); playAlbum(a.id); },
      }, icon('play'))),
    h('div', { class: 'card-title', title: a.title }, a.title),
    h('div', { class: 'card-sub' }, [a.kind, a.year || a.artist].filter(Boolean).join(' · ')));
}

function artistCard(a) {
  return h('div', { class: 'card artist-card', onclick: () => go('artist', a.id) },
    h('div', { class: 'card-art round' }, a.thumb ? h('img', { src: a.thumb, alt: '', loading: 'lazy' }) : icon('note')),
    h('div', { class: 'card-title' }, a.name),
    h('div', { class: 'card-sub' }, a.subs ? `구독자 ${compact.format(a.subs)}명` : '아티스트'));
}

function artistRow(a) {
  return h('button', { class: 'lib-row', type: 'button', onclick: () => go('artist', a.id) },
    h('div', { class: 'lib-art round' }, a.thumb ? h('img', { src: a.thumb, alt: '', loading: 'lazy' }) : icon('note')),
    h('div', { class: 'lib-text' },
      h('div', { class: 'lib-name' }, a.name),
      h('div', { class: 'lib-sub' }, a.subs ? `아티스트 · 구독자 ${compact.format(a.subs)}명` : '아티스트')),
    icon('chevron'));
}

function loadingView(title) {
  return h('section', { class: 'view' },
    h('div', { class: 'coll-head' }, h('div', { class: 'coll-art skeleton-box' }),
      h('div', { class: 'coll-info' }, h('small', {}, '불러오는 중'), h('h1', {}, title || '…'))),
    h('div', {}, Array.from({ length: 6 }, () => h('div', { class: 'skeleton-row' }))));
}

function errorView(key, message) {
  return h('section', { class: 'view' },
    emptyBox('key', '불러오지 못했어요', message),
    h('div', { class: 'more-row' }, h('button', {
      class: 'btn ghost', type: 'button',
      onclick: () => { pages.delete(key); renderMain(); },
    }, '다시 시도')));
}

function emptyBox(iconName, title, text) {
  return h('div', { class: 'empty' }, icon(iconName), h('b', {}, title), h('span', {}, text));
}

/* =========================================================================
   Views
   ========================================================================= */
function go(view, arg = null) {
  const entry = { moodView: { view, arg }, depth: state.navDepth + 1 };
  if (state.sheet) {
    // Leaving the "now playing" sheet: reuse its history entry instead of stacking another.
    state.sheet = false;
    document.body.classList.remove('sheet-open');
    syncHost();
    history.replaceState(entry, '');
  } else {
    history.pushState(entry, '');
  }
  state.navDepth = entry.depth;
  showView(view, arg);
}

function showView(view, arg) {
  if (view === 'artist' && arg !== state.albumArtist) {
    state.albumArtist = arg;
    state.openAlbum = null;
    state.albumFilter = 'all';
  }
  state.view = view;
  state.viewArg = arg;
  if (state.theater) closeTheater();
  closeMenu();
  renderMain();
  renderSidebar();
  $('#main').scrollTop = 0;
  $('#nav-back').hidden = state.navDepth <= 0;
  document.body.classList.toggle('can-go-back', state.navDepth > 0);
}

function renderMainKeepScroll() {
  const main = $('#main');
  const top = main.scrollTop;
  renderMain();
  main.scrollTop = top;
}

function renderMain() {
  const views = {
    home: viewHome, search: viewSearch, library: viewLibrary,
    liked: viewCollection, recent: viewCollection, playlist: viewCollection,
    artist: viewArtist, album: viewAlbum, artists: viewArtists, albums: viewAlbums,
  };
  const el = (views[state.view] || viewHome)();
  $('#main').replaceChildren(el);
}

function viewHome() {
  const hr = new Date().getHours();
  const greet = hr < 6 ? '깊은 밤이에요' : hr < 12 ? '좋은 아침이에요' : hr < 18 ? '좋은 오후예요' : '좋은 저녁이에요';
  const v = h('section', { class: 'view' },
    h('div', { class: 'hello' }, h('small', {}, 'MOOD FOR TODAY'), h('h1', {}, `${greet}. 무엇을 들어볼까요?`)));

  if (!state.apiKey) {
    v.append(h('div', { class: 'setup-card' },
      icon('key'),
      h('div', {}, h('b', {}, 'YouTube 연결이 필요해요'), h('p', {}, '무료 API 키를 한 번만 등록하면 모든 노래와 뮤직비디오를 검색할 수 있어요.')),
      h('button', { class: 'btn primary', type: 'button', onclick: openSettings }, '연결하기')));
  }

  v.append(h('div', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', {}, '무드 & 장르')),
    h('div', { class: 'moods' }, MOODS.map((m) => h('button', {
      class: 'mood', type: 'button', style: `--c:${m.c}`, onclick: () => runSearch(m.q, 'song'),
    }, m.label)))));

  if (lib.recent.length) {
    const tracks = lib.recent.slice(0, 20);
    v.append(h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', {}, '최근 재생한 곡'),
        h('button', { class: 'text-btn', type: 'button', onclick: () => go('recent') }, '모두 보기')),
      h('div', { class: 'shelf' }, tracks.map((t, i) => trackCard(t, i, tracks, { ctx: { kind: 'recent' } })))));
  }

  if (lib.likes.length) {
    const tracks = lib.likes.slice(0, 20);
    v.append(h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', {}, '좋아요 표시한 곡'),
        h('button', { class: 'text-btn', type: 'button', onclick: () => go('liked') }, '모두 보기')),
      h('div', { class: 'shelf' }, tracks.map((t, i) => trackCard(t, i, tracks)))));
  }

  if (lib.artists.length) {
    v.append(h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', {}, '팔로우한 아티스트'),
        h('button', { class: 'text-btn', type: 'button', onclick: () => go('artists') }, '모두 보기')),
      h('div', { class: 'shelf' }, lib.artists.slice(0, 20).map(artistCard))));
  }

  if (lib.albums.length) {
    v.append(h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', {}, '저장한 앨범'),
        h('button', { class: 'text-btn', type: 'button', onclick: () => go('albums') }, '모두 보기')),
      h('div', { class: 'shelf' }, lib.albums.slice(0, 20).map(albumCard))));
  }

  if (lib.playlists.length) {
    v.append(h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', {}, '내 재생목록')),
      h('div', { class: 'shelf' }, lib.playlists.map((pl) => h('div', {
        class: 'card pl-tile', onclick: () => go('playlist', pl.id),
      },
      h('div', { class: 'card-art' }, pl.tracks[0] ? h('img', { src: pl.tracks[0].thumb, alt: '' }) : icon('queue')),
      h('div', { class: 'card-title' }, pl.name),
      h('div', { class: 'card-sub' }, `${pl.tracks.length}곡`))))));
  }

  if (!lib.recent.length && !lib.likes.length && state.apiKey) {
    v.append(emptyBox('search', '위의 검색창에서 듣고 싶은 노래를 찾아보세요', '곡을 재생하면 여기에 최근 재생 기록이 쌓여요.'));
  }
  return v;
}

function viewSearch() {
  const s = state.search;
  const chip = (type, label) => h('button', {
    class: `chip${s.type === type ? ' active' : ''}`, type: 'button',
    onclick: () => s.type !== type && s.query && runSearch(s.query, type),
  }, label);

  const v = h('section', { class: 'view' },
    h('div', { class: 'view-head' },
      h('h1', {}, s.query ? `“${s.query}”` : '검색'),
      h('div', { class: 'chips' }, chip('song', '노래'), chip('mv', '뮤직비디오'), chip('album', '앨범'), chip('artist', '아티스트'))));

  if (!s.query) {
    v.append(emptyBox('search', '무엇이든 검색해 보세요', '노래 제목, 아티스트, 앨범 이름으로 찾을 수 있어요.'));
    return v;
  }

  if (s.items.length) {
    const ctx = { kind: 'search' };
    if (s.type === 'mv') v.append(h('div', { class: 'grid' }, s.items.map((t, i) => trackCard(t, i, s.items, { wide: true, ctx }))));
    else if (s.type === 'album') v.append(h('div', { class: 'grid square' }, s.items.map(albumCard)));
    else if (s.type === 'artist') v.append(h('div', { class: 'lib-list' }, s.items.map(artistRow)));
    else v.append(trackList(s.items, ctx));
  }

  if (s.loading) {
    v.append(h('div', {}, Array.from({ length: s.items.length ? 3 : 8 }, () => h('div', { class: 'skeleton-row' }))));
  } else if (!s.items.length) {
    v.append(s.error
      ? emptyBox('key', '검색하지 못했어요', s.error)
      : emptyBox('search', '검색 결과가 없어요', '다른 검색어로 다시 찾아보세요.'));
  } else if (s.next) {
    v.append(h('div', { class: 'more-row' },
      h('button', { class: 'btn ghost', type: 'button', onclick: () => runSearch(s.query, s.type, true) }, '더 보기')));
  }
  return v;
}

function viewArtist() {
  const id = state.viewArg;
  const key = `artist:${id}`;
  const p = usePage(key, () => loadArtist(id));
  const known = lib.artists.find((a) => a.id === id);
  if (p.loading) return loadingView(known && known.name);
  if (p.error) return errorView(key, p.error);
  const a = p.data;
  for (const al of a.albums) if (al.itunesId) albumMeta.set(al.id, al);
  const following = isFollowing(a.id);

  const hero = h('div', { class: 'artist-hero' },
    a.banner ? h('div', { class: 'artist-banner', style: `background-image:url("${a.banner.replace(/["\\()\s]/g, '')}")` }) : null,
    h('div', { class: 'artist-hero-inner' },
      h('div', { class: 'artist-avatar' }, a.thumb ? h('img', { src: a.thumb, alt: '' }) : icon('person')),
      h('div', { class: 'coll-info' },
        h('small', {}, '아티스트'),
        h('h1', {}, a.name),
        h('div', { class: 'coll-meta' }, [
          a.subs ? `구독자 ${compact.format(a.subs)}명` : '',
          a.videos ? `동영상 ${a.videos.toLocaleString('ko-KR')}개` : '',
        ].filter(Boolean).join(' · ')),
        h('div', { class: 'coll-actions' },
          h('button', { class: 'btn light', type: 'button', disabled: !a.popular.length, onclick: () => playList(a.popular, 0) }, icon('play'), '재생'),
          h('button', { class: 'btn ghost', type: 'button', disabled: !a.popular.length, onclick: () => playList(a.popular, 0, { shuffle: true }) }, icon('shuffle'), '셔플'),
          h('button', {
            class: `btn ${following ? 'ghost following' : 'primary'}`, type: 'button',
            onclick: () => toggleFollow(a),
          }, following ? '팔로잉' : '팔로우'),
          h('button', {
            class: 'icon-btn', type: 'button', title: 'YouTube 채널 열기',
            onclick: () => window.open(`https://www.youtube.com/channel/${a.id}`, '_blank', 'noopener'),
          }, icon('open'))))));

  const v = h('section', { class: 'view' }, hero);

  /* 1. Official albums first: pick one and its songs show right below */
  v.append(albumsSection(a));

  /* 2. Popular songs */
  if (a.popular.length) {
    const showAll = state.artistShowAll === a.id;
    const list = showAll ? a.popular : a.popular.slice(0, 5);
    v.append(h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', {}, '인기곡'),
        a.popular.length > 5 ? h('button', {
          class: 'text-btn', type: 'button',
          onclick: () => { state.artistShowAll = showAll ? null : a.id; renderMainKeepScroll(); },
        }, showAll ? '접기' : `모두 보기 (${a.popular.length})`) : null),
      trackList(list, { kind: 'artist' })));
  }

  /* 3. Latest uploads, about, the artist channel's own playlists */
  if (a.latest.length) {
    v.append(h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', {}, '최근 업로드')),
      h('div', { class: 'shelf wide' }, a.latest.map((t, i) => trackCard(t, i, a.latest, { wide: true })))));
  }

  if (a.description) {
    const about = h('p', { class: 'artist-about' }, a.description);
    const toggle = h('button', {
      class: 'text-btn', type: 'button',
      onclick: () => { about.classList.toggle('open'); toggle.textContent = about.classList.contains('open') ? '접기' : '더보기'; },
    }, '더보기');
    v.append(h('div', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', {}, '소개')), about, toggle));
  }

  if (a.playlists.length) {
    v.append(h('div', { class: 'section' },
      h('div', { class: 'section-head' },
        h('h2', {}, '아티스트 채널의 재생목록'),
        h('span', { class: 'section-note' }, '아티스트가 직접 만든 목록')),
      h('div', { class: 'shelf' }, a.playlists.map((p) => albumCard(p)))));
  }
  return v;
}

const KIND_FILTERS = [
  { key: 'all', label: '전체', test: () => true },
  { key: 'album', label: '앨범', test: (x) => x.kind === '앨범' },
  { key: 'single', label: '싱글 · EP', test: (x) => x.kind !== '앨범' },
];

function albumsSection(a) {
  const section = h('div', { class: 'section albums-section' });
  if (!a.albums.length) {
    section.append(
      h('div', { class: 'section-head' }, h('h2', {}, '앨범')),
      h('p', { class: 'section-empty' }, a.partial
        ? '앨범 정보를 불러오지 못했어요. 잠시 후 다시 열어 보세요.'
        : 'YouTube에 등록된 공식 앨범을 찾지 못했어요. 아래 인기곡에서 노래를 들어 보세요.'));
    return section;
  }

  // Filter chips only when there's something to split
  const available = KIND_FILTERS.filter((f) => f.key === 'all' || a.albums.some(f.test));
  const filterKey = available.some((f) => f.key === state.albumFilter) ? state.albumFilter : 'all';
  const filter = KIND_FILTERS.find((f) => f.key === filterKey);
  const shown = a.albums.filter(filter.test);
  if (!shown.some((x) => x.id === state.openAlbum)) {
    // Open the newest album YouTube already has (free); Apple-only ones cost a search, so wait for a tap.
    const ready = shown.find((x) => !x.id.startsWith('itunes:'));
    state.openAlbum = ready ? ready.id : null;
  }
  const fromApple = a.albums.some((x) => x.itunesId);

  section.append(
    h('div', { class: 'section-head' },
      h('h2', {}, '앨범', h('span', { class: 'section-count' }, ` ${a.albums.length}`)),
      fromApple ? h('span', { class: 'section-note apple-credit' }, '앨범 정보: Apple Music') : null,
      available.length > 2 ? h('div', { class: 'chips small' }, available.map((f) => h('button', {
        class: `chip${f.key === filterKey ? ' active' : ''}`, type: 'button',
        onclick: () => { state.albumFilter = f.key; renderMainKeepScroll(); },
      }, f.label))) : null),
    h('div', { class: 'shelf album-shelf' }, shown.map((x) => albumCard(x, {
      selected: x.id === state.openAlbum,
      onSelect: () => { state.openAlbum = x.id; renderMainKeepScroll(); },
    }))));
  if (state.openAlbum) section.append(albumPanel(state.openAlbum));
  return section;
}

/* The selected album's songs, shown right on the artist page */
function albumMetaLine(album, tracks) {
  const total = tracks.reduce((s, t) => s + (t.duration || 0), 0);
  return [album.date ? fmtDate(album.date) : '', `${tracks.length}곡`, total ? fmtTotal(total) : ''].filter(Boolean).join(' · ');
}

// Shown when YouTube has no official playlist for an album: songs are found one by one.
function lookupNotice(p) {
  if (p.data.source !== 'itunes' || !p.data.tracks.length) return null;
  return h('p', { class: 'lookup-note' },
    p.data.partial
      ? 'YouTube 검색 한도 때문에 공식 앨범을 확인하지 못했어요. 곡을 누르면 한 곡씩 찾아서 재생하고, 나중에 다시 열면 다시 확인해요.'
      : 'YouTube에 이 앨범의 공식 재생목록이 없어서, 곡을 재생할 때 YouTube에서 한 곡씩 찾아요. 곡마다 검색 1회의 한도를 쓰고, 한 번 찾은 곡은 기억해요.');
}

function appleButton(album) {
  if (!album.appleUrl) return null;
  return h('button', {
    class: 'btn ghost apple-btn', type: 'button', title: 'Apple Music에서 보기',
    onclick: () => window.open(album.appleUrl, '_blank', 'noopener'),
  }, 'Apple Music');
}

function albumPanel(id) {
  const key = `album:${id}`;
  const p = usePage(key, albumLoader(id));
  if (p.loading) {
    return h('div', { class: 'album-panel' },
      id.startsWith('itunes:') ? h('p', { class: 'lookup-note' }, 'YouTube에서 이 앨범을 찾는 중이에요…') : null,
      Array.from({ length: 4 }, () => h('div', { class: 'skeleton-row' })));
  }
  if (p.error) {
    return h('div', { class: 'album-panel' }, h('p', { class: 'section-empty' }, p.error),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { pages.delete(key); renderMainKeepScroll(); } }, '다시 시도'));
  }
  const { tracks } = p.data;
  const album = withAppleInfo(id, p.data.album);
  const saved = isAlbumSaved(album.id);
  return h('div', { class: 'album-panel' },
    h('div', { class: 'album-panel-head' },
      h('div', { class: 'album-panel-art' }, album.thumb ? h('img', { src: album.thumb, alt: '' }) : icon('library')),
      h('div', { class: 'album-panel-info' },
        h('small', {}, album.kind),
        h('div', { class: 'album-panel-title' }, album.title),
        h('div', { class: 'coll-meta' }, albumMetaLine(album, tracks))),
      h('div', { class: 'coll-actions' },
        h('button', { class: 'btn light', type: 'button', disabled: !tracks.length, onclick: () => playList(tracks, 0) }, icon('play'), '앨범 재생'),
        h('button', {
          class: 'icon-btn', type: 'button', title: '셔플', disabled: !tracks.length,
          onclick: () => playList(tracks, 0, { shuffle: true }),
        }, icon('shuffle')),
        h('button', {
          class: `icon-btn${saved ? ' active' : ''}`, type: 'button', title: saved ? '보관함에서 빼기' : '보관함에 저장',
          onclick: () => toggleSaveAlbum(album),
        }, icon(saved ? 'library-check' : 'library-add')),
        h('button', { class: 'icon-btn', type: 'button', title: '앨범 페이지로', onclick: () => go('album', id) }, icon('chevron')))),
    lookupNotice(p),
    tracks.length
      ? trackList(tracks, { kind: 'album', numbered: true })
      : h('p', { class: 'section-empty' }, '재생할 수 있는 곡이 없어요.'));
}

function viewAlbum() {
  const id = state.viewArg;
  const key = `album:${id}`;
  const p = usePage(key, albumLoader(id));
  const known = albumMeta.get(id) || lib.albums.find((a) => a.id === id);
  if (p.loading) return loadingView(known && known.title);
  if (p.error) return errorView(key, p.error);
  const { tracks } = p.data;
  const album = { ...withAppleInfo(id, p.data.album), id };
  const saved = isAlbumSaved(id);
  const ytList = album.ytId || (id.startsWith('itunes:') ? '' : id);

  return h('section', { class: 'view' },
    h('div', { class: 'coll-head' },
      h('div', { class: 'coll-art album-art' }, album.thumb ? h('img', { src: album.thumb, alt: '' }) : icon('library')),
      h('div', { class: 'coll-info' },
        h('small', {}, album.kind),
        h('h1', {}, album.title),
        h('div', { class: 'coll-meta' },
          album.artist ? artistLink({ artist: album.artist, channelId: album.channelId }, 'strong') : null,
          album.artist ? ' · ' : '',
          albumMetaLine(album, tracks)),
        h('div', { class: 'coll-actions' },
          h('button', { class: 'btn light', type: 'button', disabled: !tracks.length, onclick: () => playList(tracks, 0) }, icon('play'), '재생'),
          h('button', { class: 'btn ghost', type: 'button', disabled: !tracks.length, onclick: () => playList(tracks, 0, { shuffle: true }) }, icon('shuffle'), '셔플'),
          h('button', {
            class: `icon-btn${saved ? ' active' : ''}`, type: 'button', title: saved ? '보관함에서 빼기' : '보관함에 저장',
            onclick: () => toggleSaveAlbum(album),
          }, icon(saved ? 'library-check' : 'library-add')),
          ytList ? h('button', {
            class: 'icon-btn', type: 'button', title: 'YouTube에서 열기',
            onclick: () => window.open(`https://www.youtube.com/playlist?list=${ytList}`, '_blank', 'noopener'),
          }, icon('open')) : null,
          appleButton(album)),
        album.appleUrl ? h('div', { class: 'apple-credit' }, '앨범 정보 제공: Apple Music') : null)),
    lookupNotice(p),
    tracks.length
      ? trackList(tracks, { kind: 'album', numbered: album.isAlbum })
      : emptyBox('note', '재생할 수 있는 곡이 없어요', '모든 곡이 비공개이거나 삭제됐어요.'));
}

function viewArtists() {
  const v = h('section', { class: 'view' }, h('div', { class: 'view-head' }, h('h1', {}, '팔로우한 아티스트')));
  v.append(lib.artists.length
    ? h('div', { class: 'grid square' }, lib.artists.map(artistCard))
    : emptyBox('person', '팔로우한 아티스트가 없어요', '아티스트 이름을 누르고 “팔로우”를 눌러 보세요.'));
  return v;
}

function viewAlbums() {
  const v = h('section', { class: 'view' }, h('div', { class: 'view-head' }, h('h1', {}, '저장한 앨범')));
  v.append(lib.albums.length
    ? h('div', { class: 'grid square' }, lib.albums.map(albumCard))
    : emptyBox('library', '저장한 앨범이 없어요', '앨범 페이지에서 저장 버튼을 눌러 보세요.'));
  return v;
}

function viewCollection() {
  const kind = state.view;
  let title; let eyebrow; let tracks; let pl = null; let artIcon; let colors;
  if (kind === 'liked') {
    title = '좋아요 표시한 곡'; eyebrow = '자동 재생목록'; tracks = lib.likes; artIcon = 'heart-fill'; colors = ['#ff4d6d', '#5b2340'];
  } else if (kind === 'recent') {
    title = '최근 재생'; eyebrow = '자동 재생목록'; tracks = lib.recent; artIcon = 'history'; colors = ['#3a6df0', '#1b2347'];
  } else {
    pl = lib.playlists.find((p) => p.id === state.viewArg);
    if (!pl) { state.view = 'home'; return viewHome(); }
    title = pl.name; eyebrow = '재생목록'; tracks = pl.tracks; artIcon = 'queue'; colors = ['#7d5cff', '#262038'];
  }

  const total = tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const art = h('div', { class: 'coll-art', style: `--c1:${colors[0]};--c2:${colors[1]}` });
  if (pl && tracks.length >= 4) {
    art.classList.add('mosaic');
    tracks.slice(0, 4).forEach((t) => art.append(h('img', { src: t.thumb, alt: '' })));
  } else if (pl && tracks.length) {
    art.append(h('img', { src: tracks[0].thumb, alt: '' }));
  } else {
    art.append(icon(artIcon));
  }

  const actions = h('div', { class: 'coll-actions' },
    h('button', { class: 'btn light', type: 'button', disabled: !tracks.length, onclick: () => playList(tracks, 0) }, icon('play'), '재생'),
    h('button', { class: 'btn ghost', type: 'button', disabled: !tracks.length, onclick: () => playList(tracks, 0, { shuffle: true }) }, icon('shuffle'), '셔플'));

  if (pl) {
    actions.append(
      h('button', {
        class: 'icon-btn', type: 'button', title: '이름 바꾸기',
        onclick: async () => {
          const name = await askText('재생목록 이름 바꾸기', pl.name);
          if (!name) return;
          pl.name = name; saveLibrary(); renderSidebar(); renderMainKeepScroll();
        },
      }, icon('edit')),
      h('button', {
        class: 'icon-btn', type: 'button', title: '재생목록 삭제',
        onclick: () => {
          if (!confirm(`“${pl.name}” 재생목록을 삭제할까요?`)) return;
          lib.playlists = lib.playlists.filter((p) => p !== pl);
          saveLibrary(); go('home');
        },
      }, icon('delete')));
  }
  if (kind === 'recent' && tracks.length) {
    actions.append(h('button', {
      class: 'text-btn', type: 'button',
      onclick: () => { if (confirm('최근 재생 기록을 모두 지울까요?')) { lib.recent = []; saveLibrary(); renderMain(); } },
    }, '기록 지우기'));
  }

  const v = h('section', { class: 'view' },
    h('div', { class: 'coll-head' }, art,
      h('div', { class: 'coll-info' },
        h('small', {}, eyebrow),
        h('h1', {}, title),
        h('div', { class: 'coll-meta' }, `${tracks.length}곡${total ? ` · ${fmtTotal(total)}` : ''}`),
        actions)));

  v.append(tracks.length
    ? trackList(tracks, { kind, id: pl && pl.id })
    : emptyBox('note', '아직 곡이 없어요',
      kind === 'liked' ? '곡 옆의 하트를 눌러 좋아요 표시해 보세요.'
        : kind === 'recent' ? '곡을 재생하면 여기에 기록돼요.'
          : '곡의 ⋮ 메뉴에서 “재생목록에 추가”를 눌러 보세요.'));
  return v;
}

function viewLibrary() {
  const row = ({ art, title, sub, onclick, colors }) => h('button', { class: 'lib-row', type: 'button', onclick },
    h('div', { class: 'lib-art', style: colors ? `--c1:${colors[0]};--c2:${colors[1]}` : null }, art),
    h('div', { class: 'lib-text' }, h('div', { class: 'lib-name' }, title), h('div', { class: 'lib-sub' }, sub)),
    icon('chevron'));

  const v = h('section', { class: 'view' },
    h('div', { class: 'view-head' }, h('h1', {}, '보관함')),
    h('div', { class: 'lib-list' },
      row({ art: icon('heart-fill'), title: '좋아요 표시한 곡', sub: `${lib.likes.length}곡`, colors: ['#ff4d6d', '#5b2340'], onclick: () => go('liked') }),
      row({ art: icon('history'), title: '최근 재생', sub: `${lib.recent.length}곡`, colors: ['#3a6df0', '#1b2347'], onclick: () => go('recent') }),
      row({ art: icon('person'), title: '팔로우한 아티스트', sub: `${lib.artists.length}명`, colors: ['#1fa37a', '#123a30'], onclick: () => go('artists') }),
      row({ art: icon('library'), title: '저장한 앨범', sub: `${lib.albums.length}개`, colors: ['#e0a26b', '#3b2a1c'], onclick: () => go('albums') })),
    h('div', { class: 'section-head' }, h('h2', {}, '재생목록'),
      h('button', { class: 'text-btn', type: 'button', onclick: async () => { const pl = await createPlaylist(null); if (pl) go('playlist', pl.id); } }, '+ 새 재생목록')),
    h('div', { class: 'lib-list' },
      lib.playlists.length
        ? lib.playlists.map((pl) => row({
          art: pl.tracks[0] ? h('img', { src: pl.tracks[0].thumb, alt: '' }) : icon('queue'),
          title: pl.name, sub: `재생목록 · ${pl.tracks.length}곡`, colors: ['#7d5cff', '#262038'],
          onclick: () => go('playlist', pl.id),
        }))
        : h('p', { class: 'nav-empty', style: 'display:block' }, '아직 재생목록이 없어요')),
    h('div', { class: 'section-head' }, h('h2', {}, '설정')),
    h('div', { class: 'lib-list' },
      row({ art: icon('key'), title: 'YouTube 연결', sub: state.apiKey ? '연결됨' : '연결 설정 필요', onclick: openSettings }),
      row({ art: icon('download'), title: '보관함 백업하기', sub: '좋아요·재생목록을 파일로 저장', onclick: exportLibrary }),
      row({ art: icon('upload'), title: '백업 가져오기', sub: '다른 기기의 백업 파일을 합치기', onclick: () => $('#import-file').click() })));
  return v;
}

function exportLibrary() {
  const data = { app: 'mood', version: 1, exportedAt: new Date().toISOString(), likes: lib.likes, recent: lib.recent, playlists: lib.playlists, albums: lib.albums, artists: lib.artists };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `mood-backup-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('백업 파일을 저장했어요');
}

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'mood') throw new Error('bad file');
    const valid = (t) => t && typeof t.id === 'string' && typeof t.title === 'string';
    const merge = (a, b) => {
      const ids = new Set(a.map((t) => t.id));
      return a.concat((b || []).filter(valid).map(pick).filter((t) => !ids.has(t.id) && ids.add(t.id)));
    };
    lib.likes = merge(lib.likes, data.likes);
    lib.recent = merge(lib.recent, data.recent).slice(0, RECENT_MAX);
    const mergeById = (a, b, ok) => {
      const ids = new Set(a.map((x) => x.id));
      return a.concat((Array.isArray(b) ? b : []).filter((x) => x && typeof x.id === 'string' && ok(x) && !ids.has(x.id) && ids.add(x.id)));
    };
    lib.albums = mergeById(lib.albums, data.albums, (x) => typeof x.title === 'string');
    lib.artists = mergeById(lib.artists, data.artists, (x) => typeof x.name === 'string');
    let added = 0;
    for (const pl of data.playlists || []) {
      if (!pl || typeof pl.name !== 'string' || !Array.isArray(pl.tracks)) continue;
      const existing = lib.playlists.find((p) => p.id === pl.id);
      if (existing) existing.tracks = merge(existing.tracks, pl.tracks);
      else { lib.playlists.push({ id: String(pl.id || `pl_${Date.now().toString(36)}${added}`), name: pl.name, tracks: merge([], pl.tracks) }); added += 1; }
    }
    saveLibrary();
    renderSidebar();
    renderMain();
    syncLikeButtons();
    toast('백업을 가져왔어요');
  } catch {
    toast('mood 백업 파일이 아니에요');
  }
});

function renderSidebar() {
  const navKey = state.view;
  const tab = ['liked', 'recent', 'playlist', 'library', 'artists', 'albums'].includes(navKey) ? 'library' : navKey;
  for (const b of $$('.nav-item[data-nav]')) b.classList.toggle('active', b.dataset.nav === navKey);
  for (const b of $$('.bn-item[data-nav]')) b.classList.toggle('active', b.dataset.nav === tab);
  const box = $('#playlist-nav');
  box.replaceChildren(...lib.playlists.map((pl) => h('button', {
    class: `nav-item${state.view === 'playlist' && state.viewArg === pl.id ? ' active' : ''}`,
    type: 'button', title: pl.name,
    onclick: () => go('playlist', pl.id),
  }, icon('queue'), h('span', { class: 'nav-label' }, pl.name), h('span', { class: 'nav-count' }, pl.tracks.length))));
  if (!lib.playlists.length) box.append(h('p', { class: 'nav-empty' }, '+ 를 눌러 재생목록을 만들어 보세요'));
  $('#liked-count').textContent = lib.likes.length || '';
}

/* =========================================================================
   Now playing UI
   ========================================================================= */
function updateNowPlaying() {
  const t = currentTrack();
  $('#np-title').textContent = t ? t.title : '재생 중인 곡이 없어요';
  $('#np-artist').textContent = t ? t.artist : '검색해서 바로 들어 보세요';
  $('#pb-title').textContent = t ? t.title : '';
  $('#pb-artist').textContent = t ? t.artist : '';
  $('#theater-title').textContent = t ? t.title : '';
  $('#theater-artist').textContent = t ? t.artist : '';
  for (const id of ['#np-artist', '#pb-artist', '#theater-artist']) $(id).classList.toggle('artist-link', !!t);
  const thumb = $('#pb-thumb');
  thumb.hidden = !t;
  if (t) thumb.src = t.thumb;
  for (const id of ['#pb-like', '#pb-more', '#np-like', '#np-more']) $(id).hidden = !t;
  $('#theater-bg').style.backgroundImage = t ? `url("https://i.ytimg.com/vi/${t.id}/hqdefault.jpg")` : '';
  document.title = t ? `${t.title} · ${t.artist} — mood` : 'mood';
  if (!t) setSeek(0, 0);

  // Highlight the current track everywhere without re-rendering lists
  for (const el of $$('.track-row[data-id], .card[data-id]')) {
    const isCur = !!t && el.dataset.id === t.id;
    if (el.classList.contains('is-current') === isCur) continue;
    el.classList.toggle('is-current', isCur);
    const slot = el.querySelector('.tr-play, .card-play');
    if (slot) slot.replaceChildren(isCur ? bars() : icon('play'));
  }
  syncLikeButtons();
  renderQueue();
  updatePlayButton();
}

function renderQueue() {
  const box = $('#np-queue');
  if (!state.queue.length) {
    box.replaceChildren(h('div', { class: 'np-empty' }, '노래를 재생하면 다음 트랙이 여기에 보여요'));
    return;
  }
  box.replaceChildren(...state.queue.map((t, k) => h('div', {
    class: `q-row${k === state.index ? ' is-current' : ''}`,
    onclick: () => (k === state.index ? togglePlay() : playIndex(k)),
  },
  h('img', { src: t.thumb, alt: '', loading: 'lazy' }),
  h('div', { class: 'q-main', style: 'min-width:0' },
    h('div', { class: 'q-title', title: t.title }, t.title),
    h('div', { class: 'q-artist' }, t.artist)),
  h('span', { class: 'q-dur' }, t.duration ? fmt(t.duration) : ''),
  h('button', {
    class: 'icon-btn sm', type: 'button', title: '대기열에서 삭제',
    onclick: (e) => { e.stopPropagation(); removeFromQueue(k); },
  }, icon('close')))));
  const cur = box.children[state.index];
  if (cur) cur.scrollIntoView({ block: 'nearest' });
}

function updatePlayButton() {
  setIcon($('#btn-play'), state.playing ? 'pause' : 'play');
  setIcon($('#np-play'), state.playing ? 'pause' : 'play');
  document.body.classList.toggle('is-playing', state.playing);
}

function updateModeButtons() {
  for (const rep of [$('#btn-repeat'), $('#np-repeat')]) {
    rep.classList.toggle('active', lib.repeat !== 'off');
    setIcon(rep, lib.repeat === 'one' ? 'repeat-one' : 'repeat');
    rep.title = { off: '반복 안 함', all: '전체 반복', one: '한 곡 반복' }[lib.repeat];
  }
  for (const sh of [$('#btn-shuffle'), $('#np-shuffle')]) {
    sh.classList.toggle('active', lib.shuffle);
    sh.title = lib.shuffle ? '셔플 켜짐' : '셔플';
  }
}

function toggleRepeat() {
  lib.repeat = { off: 'all', all: 'one', one: 'off' }[lib.repeat];
  saveLibrary();
  updateModeButtons();
  toast({ off: '반복 안 함', all: '전체 반복', one: '한 곡 반복' }[lib.repeat]);
}

function toggleShuffle() {
  lib.shuffle = !lib.shuffle;
  state.played.clear();
  const t = currentTrack();
  if (t) state.played.add(t.id);
  saveLibrary();
  updateModeButtons();
  toast(lib.shuffle ? '셔플 켜짐' : '셔플 꺼짐');
}

function updateVolumeUI() {
  const vol = $('#volume');
  const v = lib.muted ? 0 : lib.volume;
  vol.value = v;
  vol.style.setProperty('--p', `${v}%`);
  setIcon($('#btn-mute'), lib.muted || lib.volume === 0 ? 'volume-off' : 'volume');
}

/* ---------- Player positioning: one iframe follows the active slot ---------- */
let hostRaf = 0;
function syncHost() {
  cancelAnimationFrame(hostRaf);
  hostRaf = requestAnimationFrame(() => {
    const host = $('#player-host');
    let slot = null;
    let mode = '';
    if (isMobile()) {
      slot = state.sheet ? $('#np-slot') : $('#pb-slot');
      mode = state.sheet ? 'in-sheet' : 'in-bar';
    } else if (state.theater) {
      slot = $('#theater-slot');
    } else if (lib.npOpen) {
      slot = $('#np-slot');
    }
    host.classList.toggle('in-sheet', mode === 'in-sheet');
    host.classList.toggle('in-bar', mode === 'in-bar');
    const r = slot && slot.getBoundingClientRect();
    if (r && r.width > 0) {
      host.classList.remove('mini');
      Object.assign(host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    } else {
      host.classList.add('mini');
      Object.assign(host.style, { left: '', top: '', width: '', height: '' });
    }
  });
}
window.addEventListener('resize', syncHost);
new ResizeObserver(syncHost).observe($('#np-slot'));
new ResizeObserver(syncHost).observe($('#theater-slot'));
new ResizeObserver(syncHost).observe($('#pb-slot'));

/* Phone: full-screen "now playing" sheet. Android's back button closes it. */
function openSheet() {
  if (!isMobile()) { setNpOpen(true); return; }
  if (state.sheet) return;
  state.sheet = true;
  closeMenu();
  document.body.classList.add('sheet-open');
  history.pushState({ moodSheet: true, depth: state.navDepth }, '');
  syncHost();
  renderQueue();
}

function closeSheet(fromPopState = false) {
  if (!state.sheet) return;
  state.sheet = false;
  document.body.classList.remove('sheet-open');
  syncHost();
  if (!fromPopState && history.state && history.state.moodSheet) history.back();
}
window.addEventListener('popstate', (e) => {
  closeSheet(true);
  const s = e.state;
  if (!s || !s.moodView) return;
  state.navDepth = s.depth || 0;
  const { view, arg } = s.moodView;
  if (view !== state.view || arg !== state.viewArg) showView(view, arg);
  else { $('#nav-back').hidden = state.navDepth <= 0; document.body.classList.toggle('can-go-back', state.navDepth > 0); }
});
mobileQuery.addEventListener('change', () => {
  if (!isMobile()) closeSheet();
  else if (state.theater) closeTheater();
  syncHost();
});

function setNpOpen(open) {
  lib.npOpen = open;
  saveLibrary();
  document.body.classList.toggle('np-closed', !open);
  $('#toggle-np').classList.toggle('active', open);
  syncHost();
}

function openTheater() {
  if (!currentTrack()) { toast('먼저 곡이나 뮤직비디오를 재생해 주세요'); return; }
  if (isMobile()) { openSheet(); return; }
  state.theater = true;
  closeMenu();
  $('#theater').hidden = false;
  document.body.classList.add('theater-open');
  setIcon($('#btn-theater'), 'collapse');
  $('#btn-theater').classList.add('active');
  syncHost();
}

function closeTheater() {
  state.theater = false;
  $('#theater').hidden = true;
  document.body.classList.remove('theater-open');
  setIcon($('#btn-theater'), 'expand');
  $('#btn-theater').classList.remove('active');
  syncHost();
}

/* =========================================================================
   Settings (API key)
   ========================================================================= */
function updateConnection() {
  $('#status-dot').classList.toggle('ok', !!state.apiKey);
  $('#status-label').textContent = state.apiKey ? 'YouTube 연결됨' : 'YouTube 연결 설정';
}

function openSettings() {
  $('#api-key-input').value = state.apiKey;
  $('#settings-msg').textContent = '';
  $('#settings-msg').className = 'field-msg';
  $('#referrer-value').textContent = `${location.origin}/*`;
  $('#settings-dialog').showModal();
}

$('#settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const key = $('#api-key-input').value.trim();
  const msg = $('#settings-msg');
  if (!key) { msg.textContent = 'API 키를 입력해 주세요.'; return; }
  const btn = $('#save-key');
  btn.disabled = true;
  msg.className = 'field-msg';
  msg.textContent = '연결 확인 중…';
  try {
    await ytApi('videos', { part: 'id', id: 'jNQXAC9IVRw' }, key);
    state.apiKey = key;
    localStorage.setItem(API_KEY_KEY, key);
    msg.className = 'field-msg ok';
    msg.textContent = '연결되었어요!';
    updateConnection();
    setTimeout(() => { $('#settings-dialog').close(); if (state.view === 'home') renderMain(); }, 600);
    toast('YouTube에 연결되었어요. 이제 검색해 보세요!');
    $('#search-input').focus();
  } catch (err) {
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

$('#remove-key').addEventListener('click', () => {
  state.apiKey = '';
  localStorage.removeItem(API_KEY_KEY);
  $('#api-key-input').value = '';
  updateConnection();
  $('#settings-dialog').close();
  renderMain();
});
$('#settings-close').addEventListener('click', () => $('#settings-dialog').close());
$('#open-settings').addEventListener('click', openSettings);

/* =========================================================================
   Wiring
   ========================================================================= */
$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#search-input').value.trim();
  if (q) { runSearch(q, state.search.type); $('#search-input').blur(); }
});

for (const b of $$('[data-nav]')) {
  b.addEventListener('click', () => {
    if (b.dataset.nav === 'search' && !state.search.query) $('#search-input').focus();
    go(b.dataset.nav);
  });
}
$('#new-playlist').addEventListener('click', async () => {
  const pl = await createPlaylist(null);
  if (pl) go('playlist', pl.id);
});

$('#btn-play').addEventListener('click', togglePlay);
$('#btn-next').addEventListener('click', () => next(false));
$('#btn-prev').addEventListener('click', prev);
$('#btn-repeat').addEventListener('click', toggleRepeat);
$('#btn-shuffle').addEventListener('click', toggleShuffle);
$('#np-play').addEventListener('click', togglePlay);
$('#np-next').addEventListener('click', () => next(false));
$('#np-prev').addEventListener('click', prev);
$('#np-repeat').addEventListener('click', toggleRepeat);
$('#np-shuffle').addEventListener('click', toggleShuffle);
$('#np-close').addEventListener('click', () => closeSheet());
$('#np-like').addEventListener('click', () => { const t = currentTrack(); if (t) toggleLike(t); });
$('#np-more').addEventListener('click', (e) => { const t = currentTrack(); if (t) trackMenu(e.currentTarget, t); });
$('#host-tap').addEventListener('click', openSheet);
for (const id of ['#np-artist', '#pb-artist', '#theater-artist']) {
  $(id).addEventListener('click', (e) => {
    const t = currentTrack();
    if (!t || (id === '#pb-artist' && isMobile())) return; // on phones the mini bar opens the sheet
    e.stopPropagation();
    openArtist(t.channelId, t.artist);
  });
}
$('#nav-back').addEventListener('click', () => history.back());
$('#btn-theater').addEventListener('click', () => (state.theater ? closeTheater() : openTheater()));
$('#np-theater').addEventListener('click', openTheater);
$('#theater-close').addEventListener('click', closeTheater);
$('#toggle-np').addEventListener('click', () => setNpOpen(!lib.npOpen));
$('#mini-expand').addEventListener('click', () => setNpOpen(true));
$('#clear-queue').addEventListener('click', clearQueue);
$('#pb-like').addEventListener('click', () => { const t = currentTrack(); if (t) toggleLike(t); });
$('#pb-more').addEventListener('click', (e) => { const t = currentTrack(); if (t) trackMenu(e.currentTarget, t); });
$('#pb-thumb').addEventListener('click', (e) => {
  if (isMobile()) return; // the whole mini bar opens the sheet on phones
  e.stopPropagation();
  if (state.theater) closeTheater(); else openTheater();
});
$('.pb-center').addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  if (currentTrack()) openSheet();
});

for (const el of [$('#seek'), $('#np-seek')]) {
  el.addEventListener('input', () => {
    state.seeking = true;
    const d = +el.max || 0;
    el.style.setProperty('--p', d ? `${(el.value / d) * 100}%` : '0%');
    $('#pb-time').textContent = `${fmt(el.value)} / ${fmt(d)}`;
    $('#np-cur').textContent = fmt(el.value);
  });
  el.addEventListener('change', () => {
    if (state.playerReady) state.player.seekTo(+el.value, true);
    state.seeking = false;
  });
}

$('#volume').addEventListener('input', (e) => {
  lib.volume = +e.target.value;
  lib.muted = lib.volume === 0;
  if (state.playerReady) {
    state.player.setVolume(lib.volume);
    if (lib.muted) state.player.mute(); else state.player.unMute();
  }
  updateVolumeUI();
  saveLibrary();
});

function toggleMute() {
  lib.muted = !lib.muted;
  if (!lib.muted && lib.volume === 0) lib.volume = 50;
  if (state.playerReady) {
    state.player.setVolume(lib.volume);
    if (lib.muted) state.player.mute(); else state.player.unMute();
  }
  updateVolumeUI();
  saveLibrary();
}
$('#btn-mute').addEventListener('click', toggleMute);

document.addEventListener('keydown', (e) => {
  const tag = e.target.tagName;
  const typing = (tag === 'INPUT' && e.target.type !== 'range') || tag === 'TEXTAREA' || e.target.isContentEditable;
  if (e.key === 'Escape') {
    if (!menuEl.hidden) closeMenu();
    else if (state.theater) closeTheater();
    else if (state.sheet) closeSheet();
    if (typing) e.target.blur();
    return;
  }
  if (typing || e.ctrlKey || e.altKey || e.metaKey || $('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (e.key === ' ' || k === 'k') { e.preventDefault(); togglePlay(); }
  else if (e.key === '/') { e.preventDefault(); $('#search-input').focus(); $('#search-input').select(); }
  else if (k === 'n') next(false);
  else if (k === 'p') prev();
  else if (k === 'f') (state.theater ? closeTheater() : openTheater());
  else if (k === 'm') toggleMute();
  else if (k === 'l') { const t = currentTrack(); if (t) toggleLike(t); }
  else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && state.playerReady && tag !== 'INPUT') {
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 10 : -10;
    state.player.seekTo(Math.max(0, state.player.getCurrentTime() + delta), true);
  }
});

/* ---------- Boot ---------- */
history.replaceState({ moodView: { view: 'home', arg: null }, depth: 0 }, '');
updateConnection();
updateVolumeUI();
updateModeButtons();
setNpOpen(lib.npOpen);
updateNowPlaying();
renderSidebar();
renderMain();
if (!state.apiKey) setTimeout(openSettings, 400);

// Installable app on phones (needs HTTPS hosting)
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

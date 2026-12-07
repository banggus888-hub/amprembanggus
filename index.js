const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const tls = require('tls');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const Go = require('@xof/fetch');
const { initializeApp } = require('firebase/app');
const { getDatabase, ref, get, set, child, remove, update, increment, runTransaction } = require('firebase/database');

// ====== KONFIGURASI ======
const config = {
  base: 'https://app.kyzznekoo.my.id',
  kyzznekooApiKey: 'sk_xof_a0b3eb00b5fe84548b33e1a0af8620e9'
};

const firebaseConfig = {
  apiKey: "AIzaSyCg1K6T7IZ4ldhX6ehn9uC_KfRrFSSv9ec",
  authDomain: "jualakunbs.firebaseapp.com",
  databaseURL: "https://jualakunbs-default-rtdb.firebaseio.com",
  projectId: "jualakunbs",
  storageBucket: "jualakunbs.firebasestorage.app",
  messagingSenderId: "341323679179",
  appId: "1:341323679179:web:0167d4d9e3661c553d624e"
};

const firebaseApp = initializeApp(firebaseConfig);
const db = getDatabase(firebaseApp);

// ====== KONFIGURASI PEMBAYARAN QR OTOMATIS (INVOICE API) ======
// API key sebaiknya disimpan di environment variable QR_PAY_API_KEY (nilai di bawah hanya cadangan)
const QR_PAY_API_KEY = process.env.QR_PAY_API_KEY || 'sk_live_847f571682ccb5e89642d69d6b3a2dd9d8150cf1f72804c4';
// Base URL API invoice (akhiran /v1 otomatis dibuang karena path /v1/invoices sudah ditambahkan di kode)
const QR_PAY_BASE_URL = (process.env.QR_PAY_BASE_URL || 'https://api.sayabayar.com/v1').replace(/\/+$/, '').replace(/\/v1$/, '');
const QR_PAY_TIMEOUT = 20 * 1000;
const QR_PAID_STATUSES = ['paid', 'success', 'succeeded', 'settled', 'completed', 'confirmed', 'sukses', 'berhasil', 'lunas'];
const QR_FAILED_STATUSES = ['expired', 'failed', 'cancelled', 'canceled', 'void', 'rejected', 'kedaluwarsa', 'gagal'];
const QR_DEFAULT_VALID_MS = 25 * 60 * 1000;
const qrActivationLocks = new Set();
const qrConfirmCooldown = new Map();
const qrPendingIds = new Set();
const QR_CREATE_COOLDOWN_MS = 10 * 1000;   // jeda minimal antar pembuatan invoice baru per user (anti-spam)
const QR_CONFIRM_COOLDOWN_MS = 3 * 1000;   // jeda minimal antar klik "Saya sudah bayar" per transaksi
const qrCreateCooldown = new Map();
const qrCreateLocks = new Set();

// ====== KONFIGURASI ONLINE TRACKING ======
const ONLINE_TIMEOUT = 45 * 1000;
const ONLINE_CLEANUP_INTERVAL = 60 * 1000;

// ====== KONFIGURASI PIN ADMIN ======
// PIN sebaiknya disimpan di environment variable ADMIN_PIN (nilai di bawah hanya cadangan)
const ADMIN_PIN = String(process.env.ADMIN_PIN || '210310');
const ADMIN_PIN_MAX_ATTEMPTS = 5;
const ADMIN_PIN_LOCK_MS = 5 * 60 * 1000;
const adminPinAttempts = new Map();
const adminSessionTokens = new Map();
function isAdminPinValid(pin) {
  const a = crypto.createHash('sha256').update(String(pin || '')).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PIN).digest();
  return crypto.timingSafeEqual(a, b);
}

// ====== KONFIGURASI MASA BERLAKU BONUS LIMIT REQUEST ======
const BONUS_EXPIRY_MS = Number.MAX_SAFE_INTEGER; // bonus request dari redeem tidak kedaluwarsa
const BASE_QUOTA = 2;

// ====== FITUR CAPCUT PRO ======
// API key dapat dipindahkan ke environment variable CAPCUT_API_KEY untuk keamanan.
const CAPCUT_API_URL = 'https://api.izzxd.my.id/api/tools/capcut-pro';
const CAPCUT_API_KEY = String(process.env.CAPCUT_API_KEY || 'izzxd-i3fvfjr');


// ====== INSTAGRAM LIKES (LEOFAME) ======
const INSTAGRAM_LIKES_BASE = 'https://leofame.com';
const INSTAGRAM_LIKES_PAGE = INSTAGRAM_LIKES_BASE + '/free-instagram-likes';
const INSTAGRAM_LIKES_TIMEOUT = 120000;

// ====== VOTE SALURAN (POLLING SALURAN WHATSAPP) ======
// Endpoint layanan vote. Bisa diganti lewat environment variable CHANNEL_VOTE_URL.
const CHANNEL_VOTE_URL = process.env.CHANNEL_VOTE_URL || 'https://demontools-jere.deniponjong.workers.dev/api/whatsapp/votech';
const CHANNEL_VOTE_ORIGIN = process.env.CHANNEL_VOTE_ORIGIN || 'https://demon-tools.web.app';
const CHANNEL_VOTE_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const CHANNEL_VOTE_MAX = 10;            // batas maksimal vote per proses (1 vote = 1 request, 10 request = 1 poin limit)
const CHANNEL_VOTE_TIMEOUT = 60000;     // layanan vote melakukan otomasi WhatsApp, beri waktu lebih panjang agar tidak dianggap gagal saat sebenarnya terkirim
const CHANNEL_VOTE_DELAY_MS = 700;      // jeda antar vote agar tidak mengirim request beruntun sekaligus
// Khusus fitur Vote Saluran: limit request TETAP berkurang baik request gagal maupun berhasil (tidak dikembalikan/refund).
// Fitur lain tetap mengembalikan limit bila gagal; perubahan ini hanya berlaku di endpoint /api/channel-vote.
const CHANNEL_VOTE_REFUND_ON_FAIL = false;

const FEATURE_ACCESS_DEFAULTS = {
  generator: { enabled: true, vipOnly: false },
  hdfoto: { enabled: true, vipOnly: false },
  hdvideo: { enabled: true, vipOnly: false },
  capcutPro: { enabled: true, vipOnly: false },
  instagramLikes: { enabled: true, vipOnly: false },
  channelVote: { enabled: true, vipOnly: false },
  orders: { enabled: true, vipOnly: false },
  vipshop: { enabled: true, vipOnly: false },
  chat: { enabled: true, vipOnly: false },
  profile: { enabled: true, vipOnly: false },
  announcement: { enabled: true, vipOnly: false },
  request: { enabled: true, vipOnly: false },
  contact: { enabled: true, vipOnly: false }
};
// Fitur yang dapat dikontrol admin melalui panel akses fitur.
const ADMIN_CONTROLLABLE_FEATURES = ['generator', 'hdfoto', 'hdvideo', 'capcutPro', 'instagramLikes', 'channelVote'];
function resolveFeatureId(id) {
  const s = String(id || '').toLowerCase();
  return ADMIN_CONTROLLABLE_FEATURES.find(f => f.toLowerCase() === s) || null;
}
function getFeatureAccessDefaults() { return JSON.parse(JSON.stringify(FEATURE_ACCESS_DEFAULTS)); }
async function getFeatureAccessFromDb() {
  const snapshot = await get(child(ref(db), 'settings/featureAccess'));
  const saved = snapshot.exists() ? snapshot.val() : {};
  const defaults = getFeatureAccessDefaults();
  Object.keys(defaults).forEach(id => {
    if (!ADMIN_CONTROLLABLE_FEATURES.includes(id)) return;
    const item = saved && saved[id] ? saved[id] : {};
    defaults[id] = { enabled: item.enabled !== undefined ? !!item.enabled : defaults[id].enabled, vipOnly: item.vipOnly !== undefined ? !!item.vipOnly : defaults[id].vipOnly };
  });
  return defaults;
}
async function checkFeatureAccessForUser(username, featureId) {
  const access = await getFeatureAccessFromDb();
  const feature = access[featureId] || { enabled: false, vipOnly: false };
  const userObj = await getUserFromDb(String(username || '').toLowerCase());
  if (!userObj) throw Object.assign(new Error('User tidak valid!'), { statusCode: 403 });
  const usedQuota = userObj.activatedEmails ? userObj.activatedEmails.length : 0;
  const totalQuota = Number(userObj.baseQuota || BASE_QUOTA) + Number(userObj.bonusQuota || 0);
  const isVipActive = !!(userObj.isVipAccount && usedQuota < totalQuota);
  if (!feature.enabled && !userObj.isAdmin) throw Object.assign(new Error('Fitur sedang dinonaktifkan admin.'), { statusCode: 403 });
  if (feature.vipOnly && !isVipActive && !userObj.isAdmin) throw Object.assign(new Error('Fitur ini khusus user VIP.'), { statusCode: 403 });
  return { userObj, feature, isVipActive, usedQuota, totalQuota };
}

async function saveFeatureAccessToDb(settings) {
  await set(ref(db, 'settings/featureAccess'), settings);
}

// ====== DETEKSI RESPON API: true = berhasil, false = gagal ======
// Respon asli dari API eksternal TIDAK pernah dikirim ke user. Hanya dicatat di log server.
// User hanya menerima pesan sukses / gagal yang sudah ditentukan di sini.
function apiToBool(v) {
  if (v === true || v === false) return v;
  if (typeof v === 'string') {
    const t = v.trim().toLowerCase();
    if (t === 'true') return true;
    if (t === 'false') return false;
  }
  return null;
}
// Mengembalikan true / false jika respon membawa flag eksplisit, atau null jika tidak ada flag.
function apiExplicitFlag(data) {
  if (typeof data === 'boolean' || typeof data === 'string') return apiToBool(data);
  if (data && typeof data === 'object') {
    const keys = ['status', 'success', 'ok', 'result', 'verified', 'valid'];
    for (const src of [data, data.data]) {
      if (src && typeof src === 'object') {
        for (const k of keys) { const b = apiToBool(src[k]); if (b !== null) return b; }
      }
    }
  }
  return null;
}
function apiIsSuccess(httpStatus, data) {
  if (!(httpStatus >= 200 && httpStatus < 300)) return false;
  const flag = apiExplicitFlag(data);
  return flag === null ? true : flag;
}
// Error yang pesannya aman ditampilkan ke user (bukan pesan asli dari API eksternal).
function safeErr(msg) { return Object.assign(new Error(msg), { isSafe: true }); }
function publicErr(err, fallback) {
  const m = (err && err.isSafe && err.message) ? err.message : (fallback || 'Terjadi kesalahan pada layanan, coba lagi nanti');
  return String(m).replace(/\.+$/, '');
}

function externalJsonGet(url, timeoutMs, failMsg) {
  failMsg = failMsg || 'Server sedang bermasalah, coba lagi nanti';
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch (e) { console.error('[API] URL tidak valid'); return reject(safeErr(failMsg)); }
    const label = target.hostname + target.pathname;
    const lib = target.protocol === 'http:' ? http : https;
    let done = false;
    const fail = (why) => { if (done) return; done = true; console.error('[API ' + label + '] GAGAL', why); reject(safeErr(failMsg)); };
    const req = lib.request(target, {
      method: 'GET',
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'User-Agent': AM_UA || 'Mozilla/5.0'
      },
      timeout: timeoutMs || 60000
    }, (resp) => {
      let raw = '';
      resp.setEncoding('utf8');
      resp.on('data', c => { if (raw.length < 2 * 1024 * 1024) raw += c; });
      resp.on('end', () => {
        if (done) return;
        let data = null, parsed = true;
        try { data = raw ? JSON.parse(raw) : {}; } catch (e) { parsed = false; }
        if (parsed && apiIsSuccess(resp.statusCode, data)) { done = true; return resolve({ status: resp.statusCode, ok: true, data }); }
        fail('HTTP ' + resp.statusCode + ' ' + raw.substring(0, 300));
      });
      resp.on('error', (e) => fail(e && e.message));
    });
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', (e) => fail(e && e.message));
    req.end();
  });
}

async function consumeFeatureQuota(username, featureId) {
  const cleanUser = String(username || '').toLowerCase();
  await checkAndExpireBonusQuota(cleanUser);
  const userObj = await getUserFromDb(cleanUser);
  if (!userObj) throw Object.assign(new Error('User tidak valid!'), { statusCode: 403 });
  const access = await getFeatureAccessFromDb();
  const feature = access[featureId] || { enabled: false, vipOnly: false };
  if (!feature.enabled && !userObj.isAdmin) throw Object.assign(new Error('Fitur sedang dinonaktifkan admin.'), { statusCode: 403 });
  const usedQuota = userObj.activatedEmails ? userObj.activatedEmails.length : 0;
  const totalQuota = Number(userObj.baseQuota || BASE_QUOTA) + Number(userObj.bonusQuota || 0);
  const isVipActive = !!(userObj.isVipAccount && usedQuota < totalQuota);
  if (feature.vipOnly && !isVipActive && !userObj.isAdmin) throw Object.assign(new Error('Fitur ini khusus user VIP.'), { statusCode: 403 });
  if (!userObj.isAdmin && usedQuota >= totalQuota) throw Object.assign(new Error('Limit request habis!'), { statusCode: 403 });
  const quotaEntry = featureId + '_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
  if (!userObj.isAdmin) {
    if (!userObj.activatedEmails) userObj.activatedEmails = [];
    userObj.activatedEmails.push(quotaEntry);
    if (userObj.activatedEmails.length >= totalQuota) userObj.requestExhaustedAt = Date.now();
    if (userObj.bonusQuota > 0) { userObj.lastBonusActivity = Date.now(); userObj.bonusGrantedAt = userObj.bonusGrantedAt || Date.now(); }
    await saveUserToDb(cleanUser, userObj);
  }
  return { userObj, quotaEntry, isVipActive, usedQuota: userObj.activatedEmails ? userObj.activatedEmails.length : usedQuota, totalQuota };
}



// Ambil token CSRF dan cookie sesi Leofame, lalu kirim permintaan likes.
async function requestLeofameInstagramLikes(postUrl, quantity, speed) {
  const page = await httpRequestBuffer(INSTAGRAM_LIKES_PAGE, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/json,*/*'
    },
    timeout: INSTAGRAM_LIKES_TIMEOUT
  }, 3);
  if (page.status < 200 || page.status >= 300) throw safeErr('Tidak dapat membuka layanan Instagram Likes.');
  const html = page.body.toString('utf8');
  const inputs = html.match(/<input\b[^>]*>/gi) || [];
  let token = null;
  for (const input of inputs) {
    if (!/\bname\s*=\s*["']token["']/i.test(input)) continue;
    const m = input.match(/\bvalue\s*=\s*["']([^"']+)["']/i);
    if (m) { token = m[1]; break; }
  }
  if (!token) throw safeErr('Token layanan Instagram Likes tidak ditemukan.');
  const cookies = page.headers && page.headers['set-cookie'] ? page.headers['set-cookie'] : [];
  const cookieHeader = (Array.isArray(cookies) ? cookies : [cookies]).map(v => String(v).split(';')[0]).filter(Boolean).join('; ');
  const form = new URLSearchParams({
    token, timezone_offset: 'empty', timezone_offset_2: '1234',
    free_link: postUrl, quantity: String(quantity), speed: String(speed)
  }).toString();
  const response = await httpRequestBuffer(INSTAGRAM_LIKES_PAGE + '?api=1', {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/json,*/*',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': String(Buffer.byteLength(form)),
      'Origin': INSTAGRAM_LIKES_BASE, 'Referer': INSTAGRAM_LIKES_PAGE,
      'Cookie': cookieHeader, 'X-Requested-With': 'XMLHttpRequest'
    },
    body: form, timeout: INSTAGRAM_LIKES_TIMEOUT
  }, 3);
  const raw = response.body.toString('utf8');
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch (e) { data = null; }
  if (response.status !== 200 || !data || !apiIsSuccess(response.status, data)) {
    console.error('[INSTAGRAM LIKES] Layanan menolak request:', response.status, raw.slice(0, 400));
    throw safeErr('Layanan Instagram Likes gagal memproses permintaan. Coba lagi nanti.');
  }
  return data;
}

// ====== VOTE SALURAN: kirim satu vote ke polling saluran ======
// Mengirim POST form-urlencoded (url, number) ke layanan vote, format yang sama persis
// dengan klien resmi demon-tools.web.app agar tidak salah dibaca oleh layanan.
async function postOneChannelVote(channelUrl, optionNumber) {
  const form = new URLSearchParams({ url: String(channelUrl), number: String(optionNumber) });
  const payload = form.toString();
  let resp;
  try {
    resp = await httpRequestBuffer(CHANNEL_VOTE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'Accept': 'application/json, text/plain, */*',
        'Origin': CHANNEL_VOTE_ORIGIN,
        'Referer': CHANNEL_VOTE_ORIGIN + '/',
        'User-Agent': CHANNEL_VOTE_UA,
        'Content-Length': String(Buffer.byteLength(payload))
      },
      body: payload,
      timeout: CHANNEL_VOTE_TIMEOUT
    }, 3);
  } catch (netErr) {
    // Timeout / putus koneksi: request bisa saja sudah sampai ke layanan dan vote tetap terkirim,
    // jadi ditandai "tidak terkonfirmasi" dan tidak dihitung sebagai penolakan tegas.
    const err = safeErr('Layanan vote saluran tidak merespons (timeout/koneksi). Vote tidak terkonfirmasi.');
    err.unconfirmed = true;
    err.httpStatus = 0;
    console.error('[CHANNEL VOTE] error jaringan/timeout:', netErr && netErr.message);
    throw err;
  }
  const rawText = (resp.body ? resp.body.toString('utf8') : '').replace(/^\uFEFF/, '').trim();
  let data = null;
  if (rawText) {
    try { data = JSON.parse(rawText); } catch (e) { data = null; }
  }
  // Penanda gagal eksplisit dari layanan. Body 2xx tanpa penanda false dianggap terkirim.
  const negativeFlag = data && typeof data === 'object' && (
    data.status === false || data.success === false || data.ok === false ||
    data.verified === false || data.valid === false
  );
  if (resp.status >= 200 && resp.status < 300 && !negativeFlag) {
    return { data: data || {}, status: resp.status, raw: rawText };
  }
  // Gagal: ambil pesan aman dari body JSON layanan; body non-JSON (mis. halaman error Cloudflare)
  // jangan ditampilkan mentah ke user, cukup dicatat di log server.
  const bodyMsg = data && typeof data === 'object' ? (data.error || data.message || data.detail) : null;
  if (!bodyMsg) console.error('[CHANNEL VOTE] respons tidak dikenal:', resp.status, rawText.slice(0, 300));
  const msg = bodyMsg || ('Layanan vote saluran merespons HTTP ' + resp.status + ' (vote tidak terkonfirmasi).');
  const err = safeErr(msg);
  err.httpStatus = resp.status;
  err.unconfirmed = resp.status >= 500 || /timeout|ECONNRESET|ETIMEDOUT|52[0-9]|502|503|504/i.test(rawText);
  throw err;
}

// Kirim vote sebanyak `count` (maks CHANNEL_VOTE_MAX) secara berurutan dengan jeda anti-spam.
// 1 proses memakai 1 poin limit request (10 request) dari sistem limit yang sama dengan fitur lain.
// Catatan: fungsi ini TIDAK melempar error lagi — hasil dikembalikan apa adanya (sukses/sebagian/gagal)
// agar limit request Vote Saluran tetap dipakai dan riwayat tetap tersimpan untuk semua kondisi.
async function sendChannelVotes(channelUrl, optionNumber, count) {
  const requested = Math.min(CHANNEL_VOTE_MAX, Math.max(1, Number.isInteger(count) ? count : 1));
  const result = { requested, successCount: 0, failedCount: 0, unconfirmedCount: 0, allFailed: false, errors: [] };
  for (let i = 1; i <= requested; i++) {
    try {
      await postOneChannelVote(channelUrl, optionNumber);
      result.successCount++;
    } catch (e) {
      result.failedCount++;
      if (e && e.unconfirmed) result.unconfirmedCount++;
      const label = e && e.unconfirmed ? 'tidak terkonfirmasi' : 'gagal';
      if (result.errors.length < 5) result.errors.push('Vote ke-' + i + ' (' + label + '): ' + (e && e.message ? e.message : 'gagal'));
      console.error('[CHANNEL VOTE] vote ke-' + i + ' ' + label + ':', e && (e.message || e.code || e.httpStatus));
    }
    if (i < requested) await new Promise(resolve => setTimeout(resolve, CHANNEL_VOTE_DELAY_MS));
  }
  result.allFailed = result.successCount === 0;
  return result;
}

// ====== KONFIGURASI CHAT GLOBAL ======
// Pesan chat TIDAK dihapus otomatis. Batas di bawah hanya membatasi jumlah pesan terbaru yang dikirim ke browser (data di database tetap utuh).
const CHAT_MAX_RETURN = 1000;
const CHAT_REACTIONS_LEGACY = ['like', 'love', 'haha', 'wow', 'sad', 'fire'];
// Katalog emoji reaksi chat. ID reaksi baru = 'e' + kode unicode (hex) dipisah '-'.
const CHAT_EMOJI_GROUPS = [
  { name: 'Wajah', list: '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😛 😜 🤪 🤔 🤨 😐 😑 😶 🙄 😏 😴 😎 🤓 😕 😟 🙁 😮 😯 😲 😳 🥺 😢 😭 😤 😠 😡 🤯 😱 😨 😰 😓 🤗 🤭 🥳 🤩 💀 👻 🤡'.split(' ') },
  { name: 'Tangan', list: '👍 👎 👊 ✊ 🤝 👏 🙌 👐 🤲 🙏 ✌️ 🤞 🤟 🤘 👌 🤌 👈 👉 👆 👇 💪 🫶 🫡 👀'.split(' ') },
  { name: 'Hati', list: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 💕 💖 💗 💘 💝 💯 💢 💥 💫 ✨ 🔥 ⭐ 🌟'.split(' ') },
  { name: 'Lainnya', list: '🎉 🎊 🎁 🏆 👑 💎 🚀 ⚡ 🌈 ☀️ 🌙 ☕ 🍕 🍔 🍟 🍿 🍺 🎮 🎵 ⚽ 🐶 🐱 🐼 🐸 🙈 🙉 🙊'.split(' ') }
];
function chatEmojiId(emoji) { return 'e' + Array.from(String(emoji)).map(c => c.codePointAt(0).toString(16)).join('-'); }
const CHAT_REACTIONS = CHAT_REACTIONS_LEGACY.concat([].concat(...CHAT_EMOJI_GROUPS.map(g => g.list.map(chatEmojiId))));
const CHAT_POLL_MAX_OPTIONS = 6;

const go = Go.create({
  baseURL: config.base,
  browser: true,
  headers: { 'X-apikey': config.kyzznekooApiKey },
  cookieJar: true,
  keepAlive: true
});

// ====== STORAGE UNTUK CHUNK UPLOAD ======
const UPLOAD_DIR = path.join(os.tmpdir(), 'am-uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

setInterval(() => {
  try {
    const files = fs.readdirSync(UPLOAD_DIR);
    const now = Date.now();
    files.forEach(f => {
      const fp = path.join(UPLOAD_DIR, f);
      try {
        const stat = fs.statSync(fp);
        if (now - stat.mtimeMs > 3600000) {
          if (fs.statSync(fp).isDirectory()) fs.rmSync(fp, { recursive: true, force: true });
          else fs.unlinkSync(fp);
        }
      } catch (e) {}
    });
  } catch (e) {}
}, 3600000);

// ====== FIREBASE HELPERS ======
async function getServerStatusFromDb() {
  const snapshot = await get(child(ref(db), `settings/serverStatus`));
  return snapshot.exists() ? snapshot.val() : 'online';
}
async function saveServerStatusToDb(status) { await set(ref(db, `settings/serverStatus`), status); }
async function getUserFromDb(username) {
  if (!username) return null;
  const snapshot = await get(child(ref(db), `users/${username}`));
  return snapshot.exists() ? snapshot.val() : null;
}
async function saveUserToDb(username, userData) { await set(ref(db, `users/${username}`), userData); }
async function deleteUserFromDb(username) { await set(ref(db, `users/${username}`), null); }

function makeReferralCode() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = 'bngus';
  const bytes = crypto.randomBytes(10);
  for (let i = 0; i < 8; i++) out += chars[bytes[i] % chars.length];
  return out;
}

async function ensureUserReferralCode(username, userData) {
  const u = userData || await getUserFromDb(username);
  if (!u) return null;
  if (u.referralCode) return String(u.referralCode).toLowerCase();
  let code = '';
  for (let i = 0; i < 8; i++) {
    const candidate = makeReferralCode();
    const snap = await get(child(ref(db), 'referralCodes/' + candidate));
    if (!snap.exists()) { code = candidate; break; }
  }
  if (!code) throw new Error('Gagal membuat kode referral unik.');
  u.referralCode = code;
  u.referralUsed = !!u.referralUsed;
  u.referralCreatedAt = u.referralCreatedAt || Date.now();
  await saveUserToDb(username, u);
  await set(ref(db, 'referralCodes/' + code), String(username).toLowerCase());
  return code;
}

async function getReferralOwner(code) {
  const clean = String(code || '').trim().toLowerCase();
  if (!/^bngus[a-z0-9]{8}$/.test(clean)) return null;
  const snap = await get(child(ref(db), 'referralCodes/' + clean));
  return snap.exists() ? String(snap.val()).toLowerCase() : null;
}

// ====== SESI LOGIN PERMANEN (disimpan di database, tahan refresh / tutup Chrome / restart server) ======
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // sesi berlaku 30 hari, otomatis diperpanjang saat dipakai
const sessionMemoryFallback = new Map();
function hashSessionToken(token) { return crypto.createHash('sha256').update(String(token || '')).digest('hex'); }
async function createSessionToken(username) {
  const token = 'token_' + crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const data = { username: String(username).toLowerCase(), createdAt: now, lastSeen: now, expiresAt: now + SESSION_TTL_MS };
  sessionMemoryFallback.set(hashSessionToken(token), data);
  try { await set(ref(db, 'sessions/' + hashSessionToken(token)), data); } catch (e) { console.error('Gagal simpan sesi ke database:', e.message); }
  return token;
}
async function validateSessionToken(username, token) {
  if (!username || !token) return false;
  const key = hashSessionToken(token);
  const uname = String(username).toLowerCase();
  let s = null;
  try {
    const snap = await get(child(ref(db), 'sessions/' + key));
    if (snap.exists()) s = snap.val();
  } catch (e) {}
  if (!s) s = sessionMemoryFallback.get(key) || null;
  if (!s || s.username !== uname) return false;
  const now = Date.now();
  if (!s.expiresAt || s.expiresAt < now) { await deleteSessionToken(token); return false; }
  if (now - (s.lastSeen || 0) > 60 * 60 * 1000) {
    const upd = { ...s, lastSeen: now, expiresAt: now + SESSION_TTL_MS };
    sessionMemoryFallback.set(key, upd);
    try { await set(ref(db, 'sessions/' + key), upd); } catch (e) {}
  }
  return true;
}
async function deleteSessionToken(token) {
  if (!token) return;
  const key = hashSessionToken(token);
  sessionMemoryFallback.delete(key);
  try { await set(ref(db, 'sessions/' + key), null); } catch (e) {}
}
async function renameSessionUser(token, oldUser, newUser) {
  if (!token) return;
  const key = hashSessionToken(token);
  try {
    const snap = await get(child(ref(db), 'sessions/' + key));
    const s = snap.exists() ? snap.val() : sessionMemoryFallback.get(key);
    if (s && s.username === oldUser) {
      const upd = { ...s, username: newUser };
      sessionMemoryFallback.set(key, upd);
      await set(ref(db, 'sessions/' + key), upd);
    }
  } catch (e) {}
}
async function getRedeemFromDb(code) {
  const snapshot = await get(child(ref(db), `redeems/${code}`));
  return snapshot.exists() ? snapshot.val() : null;
}
async function saveRedeemToDb(code, data) { await set(ref(db, `redeems/${code}`), data); }
async function removeRedeemFromDb(code) { await set(ref(db, `redeems/${code}`), null); }
async function getAllRedeemsFromDb() {
  const snapshot = await get(child(ref(db), `redeems`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function getAllAnnouncementsFromDb() {
  const snapshot = await get(child(ref(db), `announcements`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function saveAnnouncementToDb(id, data) { await set(ref(db, `announcements/${id}`), data); }
async function removeAnnouncementFromDb(id) { await set(ref(db, `announcements/${id}`), null); }
async function getAllUsersFromDb() {
  const snapshot = await get(child(ref(db), `users`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function getVideoFromDb() {
  const snapshot = await get(child(ref(db), `settings/featuredVideo`));
  return snapshot.exists() ? snapshot.val() : 'https://assets.mixkit.co/videos/preview/mixkit-digital-animation-of-screens-and-lights-31910-large.mp4';
}
async function saveVideoToDb(videoUrl) { await set(ref(db, `settings/featuredVideo`), videoUrl); }

// ====== GLOBAL CHAT HELPERS ======
async function getGlobalChatFromDb() {
  const snapshot = await get(child(ref(db), `globalChat`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function saveGlobalChatMessageToDb(id, data) { await set(ref(db, `globalChat/${id}`), data); }
async function deleteGlobalChatMessageFromDb(id) { await set(ref(db, `globalChat/${id}`), null); }
async function getGlobalChatMessageFromDb(id) {
  const snapshot = await get(child(ref(db), `globalChat/${id}`));
  return snapshot.exists() ? snapshot.val() : null;
}
function isValidChatMessageId(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id); }

// ====== VIP ACCOUNTS HELPERS ======
async function getVipAccountsFromDb() {
  const snapshot = await get(child(ref(db), `vipAccounts`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function saveVipAccountToDb(id, data) { await set(ref(db, `vipAccounts/${id}`), data); }
async function removeVipAccountFromDb(id) { await set(ref(db, `vipAccounts/${id}`), null); }

// ====== FEATURE REQUESTS HELPERS ======
async function getFeatureRequestsFromDb() {
  const snapshot = await get(child(ref(db), `featureRequests`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function saveFeatureRequestToDb(id, data) { await set(ref(db, `featureRequests/${id}`), data); }
async function removeFeatureRequestFromDb(id) { await set(ref(db, `featureRequests/${id}`), null); }

// ====== VIP SHOP HELPERS ======
async function getVipShopFromDb() {
  const snapshot = await get(child(ref(db), `vipShop`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function saveVipShopToDb(id, data) { await set(ref(db, `vipShop/${id}`), data); }
async function removeVipShopFromDb(id) { await set(ref(db, `vipShop/${id}`), null); }

// ====== TRANSACTIONS HELPERS ======
async function getTransactionsFromDb() {
  const snapshot = await get(child(ref(db), `transactions`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function getTransactionFromDb(id) {
  const snapshot = await get(child(ref(db), `transactions/${id}`));
  return snapshot.exists() ? snapshot.val() : null;
}
async function saveTransactionToDb(id, data) { await set(ref(db, `transactions/${id}`), data); }
async function removeTransactionFromDb(id) { await set(ref(db, `transactions/${id}`), null); }

// ====== HELPER PEMBAYARAN QR OTOMATIS ======
function qrPayRequest(method, apiPath, bodyObj) {
  const failMsg = 'Layanan pembayaran sedang bermasalah, coba lagi nanti';
  return new Promise((resolve, reject) => {
    if (!QR_PAY_BASE_URL || QR_PAY_BASE_URL.includes('ISI-BASE-URL')) {
      console.error('[QR PAY] QR_PAY_BASE_URL belum diisi di index.js / environment variable');
      return reject(safeErr(failMsg));
    }
    let target;
    try { target = new URL(QR_PAY_BASE_URL + apiPath); } catch (e) { console.error('[QR PAY] QR_PAY_BASE_URL tidak valid'); return reject(safeErr(failMsg)); }
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = {
      'Accept': 'application/json',
      'X-API-Key': QR_PAY_API_KEY
    };
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(payload); }
    const lib = target.protocol === 'http:' ? http : https;
    let done = false;
    const fail = (why) => { if (done) return; done = true; console.error('[QR PAY] GAGAL', method, apiPath, why); reject(safeErr(failMsg)); };
    const reqApi = lib.request(target, { method, headers, timeout: QR_PAY_TIMEOUT }, (resp) => {
      let raw = '';
      resp.on('data', (c) => { raw += c; });
      resp.on('end', () => {
        if (done) return;
        let json = null;
        try { json = raw ? JSON.parse(raw) : {}; } catch (e) { json = null; }
        // true = berhasil, false = gagal. Respon asli tidak dikirim ke user.
        if (json && apiIsSuccess(resp.statusCode, json)) { done = true; return resolve(json); }
        fail('HTTP ' + resp.statusCode + ' ' + raw.substring(0, 300));
      });
      resp.on('error', (e) => fail(e && e.message));
    });
    reqApi.on('timeout', () => reqApi.destroy(new Error('Timeout')));
    reqApi.on('error', (e) => fail(e && e.message));
    if (payload) reqApi.write(payload);
    reqApi.end();
  });
}

function qrPick(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of keys) { if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k]; }
  return null;
}

// Cari data QR di mana pun di dalam respons API (qr string QRIS / gambar QR)
function qrDeepFind(node, out, depth) {
  out = out || { str: null, img: null };
  depth = depth || 0;
  if (node === null || node === undefined || depth > 6) return out;
  if (typeof node === 'string') {
    const s = node.trim();
    if (!out.str && /^000201/.test(s) && s.length >= 60 && !/[\s<>"]/.test(s.replace(/ /g, ''))) out.str = s;
    else if (!out.img && /^data:image\//i.test(s)) out.img = s;
    return out;
  }
  if (Array.isArray(node)) { node.forEach(n => qrDeepFind(n, out, depth + 1)); return out; }
  if (typeof node === 'object') {
    Object.keys(node).forEach(k => {
      const v = node[k];
      if (!out.img && typeof v === 'string' && /qr.*(image|img|url|png)|image.*qr/i.test(k) && /^https?:\/\/\S+$/i.test(v.trim())) out.img = v.trim();
      qrDeepFind(v, out, depth + 1);
    });
  }
  return out;
}

// Cadangan: baca halaman checkout dari gateway di sisi server, lalu ambil QR-nya (user tidak perlu membuka link)
async function qrScrapeCheckout(url) {
  try {
    const r = await httpRequestBuffer(url, { method: 'GET', headers: { 'Accept': 'application/json,text/html;q=0.9,*/*;q=0.5', 'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36' }, timeout: 12000 }, 3);
    if (r.status < 200 || r.status >= 300) return null;
    const text = r.body.toString('utf8');
    const out = { str: null, img: null };
    let j = null;
    try { j = JSON.parse(text); } catch (e) { j = null; }
    if (j) qrDeepFind(j, out);
    if (!out.str) { const m = text.match(/000201[^"'<>\\]{40,700}?6304[0-9A-Fa-f]{4}/); if (m) out.str = m[0]; }
    if (!out.img && !out.str) { const im = text.match(/data:image\/(?:png|jpeg|svg\+xml);base64,[A-Za-z0-9+\/=]{200,}/); if (im) out.img = im[0]; }
    return (out.str || out.img) ? out : null;
  } catch (e) { return null; }
}

// Ambil QR secara real-time dari gateway: ulangi baca invoice sampai QR tersedia
async function qrEnrichInvoice(inv) {
  const has = () => !!(inv.qrImage || inv.qrString);
  if (has() || !inv.id) return inv;
  const merge = (n) => {
    if (!n) return;
    if (!inv.qrImage && n.qrImage) inv.qrImage = n.qrImage;
    if (!inv.qrString && n.qrString) inv.qrString = n.qrString;
    if (!inv.checkoutUrl && n.checkoutUrl) inv.checkoutUrl = n.checkoutUrl;
    if (!inv.expiresAt && n.expiresAt) inv.expiresAt = n.expiresAt;
    if (!inv.amount && n.amount) inv.amount = n.amount;
  };
  const enc = encodeURIComponent(inv.id);
  for (let i = 0; i < 4 && !has(); i++) {
    if (i > 0) await new Promise(r => setTimeout(r, 1200));
    try { merge(normalizeQrInvoice(await qrPayRequest('GET', '/v1/invoices/' + enc))); } catch (e) {}
  }
  if (!has()) {
    for (const sub of ['/qris', '/qr']) {
      try { merge(normalizeQrInvoice(await qrPayRequest('GET', '/v1/invoices/' + enc + sub))); } catch (e) {}
      if (has()) break;
    }
  }
  if (!has() && inv.checkoutUrl) {
    const sc = await qrScrapeCheckout(inv.checkoutUrl);
    if (sc) { if (sc.str) inv.qrString = sc.str; if (sc.img) inv.qrImage = sc.img; }
  }
  return inv;
}

function normalizeQrInvoice(raw) {
  const d = (raw && raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) ? raw.data : (raw || {});
  const nested = (d.qris && typeof d.qris === 'object') ? d.qris : ((d.qr && typeof d.qr === 'object') ? d.qr : {});
  const id = qrPick(d, ['id', 'invoice_id', 'invoiceId', 'qris_invoiceid']);
  const status = String(qrPick(d, ['status', 'payment_status', 'state']) || '').toLowerCase();
  const isPaidFlag = d.paid === true || !!d.paid_at || !!d.paidAt;
  const amountRaw = Number(qrPick(d, ['amount', 'total', 'gross_amount', 'total_amount']));
  let qrImage = qrPick(d, ['qr_image', 'qrImage', 'qr_url', 'qrUrl', 'qr_image_url', 'qris_url']) || qrPick(nested, ['image', 'url', 'qr_image', 'qr_url']);
  let qrString = qrPick(d, ['qr_string', 'qrString', 'qris_string', 'qris_content', 'qr_content']) || qrPick(nested, ['string', 'content', 'qr_string', 'qris_content']);
  const qrCode = qrPick(d, ['qr_code', 'qrCode', 'qr']);
  if (typeof qrCode === 'string') {
    if (/^(data:image|https?:\/\/)/i.test(qrCode)) { if (!qrImage) qrImage = qrCode; } else if (!qrString) { qrString = qrCode; }
  }
  const checkoutUrl = qrPick(d, ['checkout_url', 'payment_url', 'invoice_url', 'url']);
  let expiresAt = qrPick(d, ['expires_at', 'expired_at', 'expiresAt', 'expiry_time', 'expiry']);
  if (expiresAt !== null) {
    if (typeof expiresAt === 'number') expiresAt = expiresAt < 1e12 ? expiresAt * 1000 : expiresAt;
    else { const t = Date.parse(expiresAt); expiresAt = isNaN(t) ? null : t; }
  }
  const deepQr = qrDeepFind(raw);
  return {
    id: id !== null ? String(id) : null,
    status,
    isPaidFlag,
    amount: isNaN(amountRaw) ? null : amountRaw,
    qrImage: typeof qrImage === 'string' ? qrImage : deepQr.img,
    qrString: typeof qrString === 'string' ? qrString : deepQr.str,
    checkoutUrl: typeof checkoutUrl === 'string' && /^https?:\/\//i.test(checkoutUrl) ? checkoutUrl : null,
    expiresAt
  };
}

function qrClassify(inv) {
  if (inv.isPaidFlag || QR_PAID_STATUSES.includes(inv.status)) return 'paid';
  if (QR_FAILED_STATUSES.includes(inv.status)) return 'failed';
  return 'pending';
}

function buildSessionPayload(username, userObj) {
  const now = Date.now();
  return {
    success: true,
    username,
    isAdmin: !!userObj.isAdmin,
    usedQuota: userObj.activatedEmails ? userObj.activatedEmails.length : 0,
    bonusQuota: userObj.bonusQuota || 0,
    totalQuota: (userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0),
    isVip: !!(userObj.isVipAccount && (userObj.activatedEmails ? userObj.activatedEmails.length : 0) < ((userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0))),
    vipUntil: userObj.vipUntil || 0
  };
}

function qrTrxClientView(trx) {
  return {
    transactionId: trx.transactionId,
    invoiceId: trx.invoiceId,
    vipName: trx.vipName,
    vipDays: trx.vipRequestLimit || trx.vipDays,
    amount: trx.qrAmount || trx.vipPrice,
    qrString: trx.qrString || null,
    qrImage: trx.qrImage || null,
    expiresAt: trx.qrExpiresAt || (trx.createdAt + QR_DEFAULT_VALID_MS)
  };
}

// Aktivasi VIP otomatis setelah pembayaran terkonfirmasi (aman dipanggil berulang: hanya sekali aktif)
async function activateVipFromTransaction(transactionId) {
  if (qrActivationLocks.has(transactionId)) return { activated: false, busy: true };
  qrActivationLocks.add(transactionId);
  try {
    const trx = await getTransactionFromDb(transactionId);
    if (!trx) return { activated: false };
    if (trx.status === 'success') return { activated: false, already: true, trx };
    const targetUser = await getUserFromDb(trx.username);
    if (!targetUser) return { activated: false };
    const now = Date.now();
    const requestLimit = Number(trx.vipRequestLimit || trx.vipDays || 0);
    targetUser.baseQuota = Number(targetUser.baseQuota || BASE_QUOTA) + Math.ceil(requestLimit / 10);
    targetUser.vipUntil = 0;
    targetUser.isVipAccount = true;
    targetUser.requestLimit = Number(targetUser.requestLimit || 0) + requestLimit;
    await saveUserToDb(trx.username, targetUser);
    trx.status = 'success';
    trx.paidAt = now;
    trx.updatedAt = now;
    trx.adminNote = trx.adminNote || 'Dikonfirmasi otomatis via pembayaran QR';
    await saveTransactionToDb(transactionId, trx);
    pushInBackground({ title: 'VIP Aktif!', body: 'Pembayaran diterima. ' + (trx.vipName || 'VIP') + ' mendapat ' + (trx.vipRequestLimit || trx.vipDays) + ' request.', tag: 'vip-' + transactionId, type: 'vip', url: '/' }, { onlyUsers: [String(trx.username).toLowerCase()] });
    return { activated: true, trx, user: targetUser };
  } finally {
    qrActivationLocks.delete(transactionId);
  }
}

// Cek otomatis di server: pembayaran QR yang terdeteksi lunas langsung mengaktifkan VIP (walau halaman user sudah ditutup)
let qrSweepRunning = false;
async function sweepPendingQrTransactions() {
  if (qrSweepRunning || qrPendingIds.size === 0) return;
  qrSweepRunning = true;
  try {
    for (const trxId of Array.from(qrPendingIds)) {
      try {
        const trx = await getTransactionFromDb(trxId);
        if (!trx || trx.method !== 'qris' || trx.status !== 'pending' || (Date.now() - trx.createdAt) > 60 * 60 * 1000) { qrPendingIds.delete(trxId); continue; }
        const inv = normalizeQrInvoice(await qrPayRequest('GET', '/v1/invoices/' + encodeURIComponent(trx.invoiceId)));
        const state = qrClassify(inv);
        if (state === 'paid') {
          await activateVipFromTransaction(trxId);
          qrPendingIds.delete(trxId);
        } else if (state === 'failed') {
          trx.status = 'failed'; trx.adminNote = 'Invoice ' + (inv.status || 'gagal') + ' (QR)'; trx.updatedAt = Date.now();
          await saveTransactionToDb(trxId, trx);
          qrPendingIds.delete(trxId);
        }
      } catch (e) {}
    }
  } finally { qrSweepRunning = false; }
}
(async () => {
  try {
    const all = await getTransactionsFromDb();
    Object.values(all).forEach(t => { if (t && t.method === 'qris' && t.status === 'pending' && t.invoiceId && (Date.now() - t.createdAt) < 60 * 60 * 1000) qrPendingIds.add(t.transactionId); });
  } catch (e) {}
})();
setInterval(sweepPendingQrTransactions, 15000);

// ====== ORDER HELPERS ======
async function getOrdersFromDb() {
  const snapshot = await get(child(ref(db), `orders`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function saveOrderToDb(id, data) { await set(ref(db, `orders/${id}`), data); }

// ====== ONLINE TRACKING HELPERS ======
async function getOnlineUsersFromDb() {
  const snapshot = await get(child(ref(db), `onlineUsers`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function saveOnlineUserToDb(username, data) { await set(ref(db, `onlineUsers/${username}`), data); }
async function removeOnlineUserFromDb(username) { await set(ref(db, `onlineUsers/${username}`), null); }

// ====== NOTIFICATION HELPERS (BARU) ======
async function getNotificationSubscribersFromDb() {
  const snapshot = await get(child(ref(db), `notificationSubscribers`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function saveNotificationSubscriberToDb(username, data) { await set(ref(db, `notificationSubscribers/${username}`), data); }
async function removeNotificationSubscriberFromDb(username) { await set(ref(db, `notificationSubscribers/${username}`), null); }

// ====== WEB PUSH (VAPID) - NOTIFIKASI REAL-TIME (BARU) ======
// Kunci VAPID sebaiknya disimpan di environment variable VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (nilai di bawah hanya cadangan)
const VAPID_PUBLIC_KEY = String(process.env.VAPID_PUBLIC_KEY || 'BPi2IjFozUh4FJQ6_X6ZHN5BzWePZiuCBE-VrccqOfq5QSqcvbDEdFTCTYBWc-YVB3ibZCkaUUXBLgTG-vpN4yU').trim();
const VAPID_PRIVATE_KEY = String(process.env.VAPID_PRIVATE_KEY || 'Kt1J628d87Qy5oV_AecNiTiTHTZNbNP8lG2AwQl9AGs').trim();
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || config.base;
const PUSH_SEND_TIMEOUT = 15 * 1000;
const PUSH_CONCURRENCY = 20;
const PUSH_ALLOWED_HOST_SUFFIXES = ['.googleapis.com', '.mozilla.com', '.windows.com', '.apple.com'];

function b64uEncode(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function b64uDecode(str) { str = String(str || '').replace(/-/g, '+').replace(/_/g, '/'); while (str.length % 4) str += '='; return Buffer.from(str, 'base64'); }

let vapidPrivateKeyObj = null;
let pushEnabled = false;
try {
  const vapidPub = b64uDecode(VAPID_PUBLIC_KEY);
  const vapidPriv = b64uDecode(VAPID_PRIVATE_KEY);
  if (vapidPub.length !== 65 || vapidPub[0] !== 4 || vapidPriv.length !== 32) throw new Error('format kunci VAPID tidak valid');
  const vapidCheck = crypto.createECDH('prime256v1');
  vapidCheck.setPrivateKey(vapidPriv);
  if (!vapidCheck.getPublicKey().equals(vapidPub)) throw new Error('public key tidak cocok dengan private key');
  vapidPrivateKeyObj = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64uEncode(vapidPriv), x: b64uEncode(vapidPub.subarray(1, 33)), y: b64uEncode(vapidPub.subarray(33, 65)) }, format: 'jwk' });
  pushEnabled = true;
} catch (e) { console.error('[PUSH] Web Push dinonaktifkan:', e.message); }

function pushHkdf(salt, ikm, info, len) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  return crypto.createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len);
}

// Enkripsi payload sesuai RFC 8291 (aes128gcm)
function encryptPushPayload(subscription, payloadBuf) {
  const uaPublic = b64uDecode(subscription.keys.p256dh);
  const authSecret = b64uDecode(subscription.keys.auth);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = crypto.randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = pushHkdf(authSecret, shared, keyInfo, 32);
  const cek = pushHkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = pushHkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(Buffer.concat([payloadBuf, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(65, 20);
  return Buffer.concat([header, asPublic, encrypted]);
}

function buildVapidAuthHeader(endpointUrl) {
  const aud = new URL(endpointUrl).origin;
  const h = b64uEncode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const p = b64uEncode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUBJECT }));
  const sig = crypto.sign('sha256', Buffer.from(h + '.' + p), { key: vapidPrivateKeyObj, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + h + '.' + p + '.' + b64uEncode(sig) + ', k=' + VAPID_PUBLIC_KEY;
}

// Hanya endpoint dari layanan push resmi browser yang diizinkan (anti penyalahgunaan server)
function isAllowedPushEndpoint(endpoint) {
  try {
    const u = new URL(String(endpoint));
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return PUSH_ALLOWED_HOST_SUFFIXES.some(sfx => host.endsWith(sfx));
  } catch (e) { return false; }
}

function sendWebPush(subscription, payloadObj, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    try {
      const target = new URL(subscription.endpoint);
      const body = encryptPushPayload(subscription, Buffer.from(JSON.stringify(payloadObj)));
      const headers = {
        'Authorization': buildVapidAuthHeader(subscription.endpoint),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'Content-Length': body.length,
        'TTL': String(typeof opts.ttl === 'number' ? opts.ttl : 86400),
        'Urgency': opts.urgency || 'high'
      };
      const reqPush = https.request(target, { method: 'POST', headers, timeout: PUSH_SEND_TIMEOUT }, (resp) => {
        let raw = '';
        resp.on('data', (c) => { if (raw.length < 500) raw += c; });
        resp.on('end', () => resolve({ ok: resp.statusCode >= 200 && resp.statusCode < 300, status: resp.statusCode, body: raw }));
      });
      reqPush.on('timeout', () => reqPush.destroy(new Error('Timeout push service')));
      reqPush.on('error', (e) => resolve({ ok: false, status: 0, error: e.message }));
      reqPush.write(body);
      reqPush.end();
    } catch (e) { resolve({ ok: false, status: 0, error: e.message }); }
  });
}

function pushSubKey(endpoint) { return crypto.createHash('sha256').update(String(endpoint)).digest('hex').substring(0, 40); }
async function getAllPushSubscriptionsFromDb() {
  const snapshot = await get(child(ref(db), `pushSubscriptions`));
  return snapshot.exists() ? snapshot.val() : {};
}
async function savePushSubscriptionToDb(username, key, data) { await set(ref(db, `pushSubscriptions/${username}/${key}`), data); }
async function removePushSubscriptionFromDb(username, key) { await set(ref(db, `pushSubscriptions/${username}/${key}`), null); }

// Kirim notifikasi push ke semua perangkat yang berlangganan.
// opts: { category: 'announcements'|'chat'|'status', onlyUsers: [..], excludeUsers: [..], ttl, urgency }
async function sendPushNotification(payload, opts) {
  opts = opts || {};
  if (!pushEnabled) return { sent: 0, failed: 0, removed: 0 };
  const all = await getAllPushSubscriptionsFromDb();
  const jobs = [];
  for (const [uname, subs] of Object.entries(all || {})) {
    if (opts.onlyUsers && opts.onlyUsers.indexOf(uname) === -1) continue;
    if (opts.excludeUsers && opts.excludeUsers.indexOf(uname) !== -1) continue;
    for (const [key, sub] of Object.entries(subs || {})) {
      if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) continue;
      if (opts.category === 'announcements' && sub.enableAnnouncements === false) continue;
      if (opts.category === 'chat' && sub.enableChat === false) continue;
      if (opts.category === 'status' && sub.enableStatus === false) continue;
      jobs.push({ uname, key, sub });
    }
  }
  const stats = { sent: 0, failed: 0, removed: 0 };
  for (let i = 0; i < jobs.length; i += PUSH_CONCURRENCY) {
    const batch = jobs.slice(i, i + PUSH_CONCURRENCY);
    await Promise.all(batch.map(async (j) => {
      const r = await sendWebPush(j.sub, payload, opts);
      if (r.ok) stats.sent++;
      else if (r.status === 404 || r.status === 410) { stats.removed++; try { await removePushSubscriptionFromDb(j.uname, j.key); } catch (e) {} }
      else { stats.failed++; console.error('[PUSH] gagal kirim ke ' + j.uname + ' (' + (r.status || r.error) + ')'); }
    }));
  }
  return stats;
}
// Kirim di latar belakang (tidak menahan respons API & tidak pernah melempar error)
function pushInBackground(payload, opts) {
  sendPushNotification(payload, opts).catch((e) => console.error('[PUSH] Error:', e && e.message));
}

// Service Worker (disajikan di /sw.js agar bisa menerima push walau tab/browser ditutup)
const SERVICE_WORKER_JS = `
self.addEventListener('install', function() { self.skipWaiting(); });
self.addEventListener('activate', function(event) { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', function(event) {
  var data = { title: 'AM PREMIUM', body: 'Notifikasi baru' };
  try { if (event.data) data = Object.assign(data, event.data.json()); } catch (e) { try { data.body = event.data.text(); } catch (e2) {} }
  var ua = self.navigator.userAgent || '';
  var isAppleWebKit = ua.indexOf('Safari') !== -1 && ua.indexOf('Chrome') === -1 && ua.indexOf('Android') === -1 && ua.indexOf('Edg') === -1 && ua.indexOf('Firefox') === -1;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list) {
      var visible = false;
      list.forEach(function(c) {
        if (c.visibilityState === 'visible') visible = true;
        try { c.postMessage({ type: 'push', kind: data.type || '', tag: data.tag || '' }); } catch (e) {}
      });
      // Tab sedang dibuka: tidak perlu mengganggu (kecuali pesan penting / Safari yang wajib menampilkan notifikasi)
      if (visible && !data.force && !isAppleWebKit) return;
      var options = {
        body: data.body || '',
        tag: data.tag || 'am-premium',
        data: { url: data.url || '/' },
        vibrate: [100, 50, 100],
        requireInteraction: !!data.requireInteraction
      };
      if (data.icon) options.icon = data.icon;
      if (data.badge) options.badge = data.badge;
      return self.registration.showNotification(data.title || 'AM PREMIUM', options);
    })
  );
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(self.location.origin) !== -1 && 'focus' in c) return c.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});
`;

// ====== MASA BERLAKU BONUS LIMIT REQUEST ======
async function checkAndExpireBonusQuota(username) {
  try {
    const userObj = await getUserFromDb(username);
    if (!userObj) return null;
    const now = Date.now();
    let changed = false;
    if (userObj.baseQuota === undefined) { userObj.baseQuota = BASE_QUOTA; changed = true; }
    const limitUnits = (userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0);
    const usedUnits = userObj.activatedEmails ? userObj.activatedEmails.length : 0;
    if (usedUnits >= limitUnits && userObj.requestExhaustedAt && now - userObj.requestExhaustedAt >= 3 * 24 * 60 * 60 * 1000) {
      userObj.activatedEmails = [];
      userObj.bonusQuota = 0;
      userObj.requestExhaustedAt = 0;
      userObj.isVipAccount = false;
      userObj.requestLimit = 20;
      userObj.baseQuota = BASE_QUOTA;
      changed = true;
    }
    if (changed) await saveUserToDb(username, userObj);
    return userObj;
  } catch (e) {
    console.error('[REQUEST LIMIT] Error:', e.message);
    return null;
  }
}

// Sapu otomatis: reset bonus semua user yang sudah lewat 2 hari (walau user tidak sedang online)
async function sweepExpiredBonusQuotas() {
  try {
    const allUsers = await getAllUsersFromDb();
    for (const [uname, udata] of Object.entries(allUsers || {})) {
      if (udata && udata.bonusQuota > 0) await checkAndExpireBonusQuota(uname);
    }
  } catch (e) {
    console.error('[BONUS SWEEP] Error:', e.message);
  }
}
setTimeout(sweepExpiredBonusQuotas, 15 * 1000);
setInterval(sweepExpiredBonusQuotas, 10 * 60 * 1000);

// ====== HD FOTO (UPSCALE) - tanpa dependensi tambahan ======
const UPSCALE_ENDPOINT = 'https://api.kyzznekoo.my.id/api/imgbb/upscale-image';
// API key dapat dipindahkan ke environment variable UPSCALE_API_KEY untuk keamanan.
const UPSCALE_API_KEY = String(process.env.UPSCALE_API_KEY || 'sk_xof_c55534e72b71ed35f19e214cdd8d4717');
const UPSCALE_RESOLUSI = 4; // dikirim ke API sebagai field "upscale" (string)
const UPSCALE_UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

// Penyimpanan sementara agar gambar upload user punya URL publik (API upscale butuh parameter ?image=)
const hdTempImages = new Map();
function hdTempStore(buffer, contentType) {
  const token = crypto.randomBytes(16).toString('hex');
  hdTempImages.set(token, { buffer, contentType, exp: Date.now() + 5 * 60 * 1000 });
  return token;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hdTempImages) if (v.exp < now) hdTempImages.delete(k);
}, 60 * 1000).unref();
const HD_MAX_BYTES = 10 * 1024 * 1024;

function httpRequestBuffer(urlStr, options, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error('URL tidak valid')); }
    const lib = u.protocol === 'http:' ? http : https;
    const reqOpts = {
      method: options.method || 'GET',
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      headers: options.headers || {}
    };
    const r = lib.request(reqOpts, (resp) => {
      if ([301, 302, 303, 307, 308].includes(resp.statusCode) && resp.headers.location && redirectsLeft > 0) {
        resp.resume();
        const next = new URL(resp.headers.location, urlStr).toString();
        // 307/308 wajib mempertahankan method + body (POST tetap POST);
        // 301/302/303 dikonversi ke GET seperti perilaku browser umum.
        const keepMethod = resp.statusCode === 307 || resp.statusCode === 308;
        const nextHeaders = Object.assign({}, options.headers || {});
        delete nextHeaders['Content-Length'];
        if (!keepMethod) delete nextHeaders['Content-Type'];
        return resolve(httpRequestBuffer(next, {
          method: keepMethod ? (options.method || 'POST') : 'GET',
          headers: nextHeaders,
          body: keepMethod ? options.body : undefined,
          timeout: options.timeout
        }, redirectsLeft - 1));
      }
      const chunks = [];
      let total = 0;
      resp.on('data', (c) => {
        total += c.length;
        if (total > 40 * 1024 * 1024) { r.destroy(new Error('Respon terlalu besar')); return; }
        chunks.push(c);
      });
      resp.on('end', () => resolve({ status: resp.statusCode, headers: resp.headers, body: Buffer.concat(chunks) }));
      resp.on('error', reject);
    });
    r.setTimeout(options.timeout || 120000, () => r.destroy(new Error('Request timeout')));
    r.on('error', reject);
    if (options.body) r.write(options.body);
    r.end();
  });
}

function sniffImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

// Cek apakah host bersifat lokal/internal (tidak bisa diakses API upscale dari internet)
function isPrivateOrLocalBase(base) {
  try {
    const h = new URL(base).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (h === 'localhost' || h === '::1' || h === '0.0.0.0') return true;
    if (!h.includes('.') && !h.includes(':')) return true;            // hostname tanpa titik (mis. nama container)
    if (/\.(local|internal|lan|home|localdomain)$/.test(h)) return true;
    const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (m) {
      const o1 = +m[1], o2 = +m[2];
      if (o1 === 10 || o1 === 127 || o1 === 0) return true;
      if (o1 === 169 && o2 === 254) return true;
      if (o1 === 172 && o2 >= 16 && o2 <= 31) return true;
      if (o1 === 192 && o2 === 168) return true;
      if (o1 === 100 && o2 >= 64 && o2 <= 127) return true;           // CGNAT
    }
    if (/^(fc|fd|fe80)/.test(h)) return true;
    return false;
  } catch (e) { return true; }
}

// Unggah gambar ke hosting publik sementara -> URL publik yang bisa dibaca API upscale
async function uploadToPublicHost(buffer, contentType, filename) {
  const mkMultipart = (fields, fileField) => {
    const boundary = '----amboundary' + crypto.randomBytes(12).toString('hex');
    const parts = [];
    Object.keys(fields).forEach(k => parts.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n' + fields[k] + '\r\n')));
    parts.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="' + fileField + '"; filename="' + filename + '"\r\nContent-Type: ' + contentType + '\r\n\r\n'));
    parts.push(buffer);
    parts.push(Buffer.from('\r\n--' + boundary + '--\r\n'));
    const body = Buffer.concat(parts);
    return { body, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary, 'Content-Length': body.length, 'User-Agent': AM_UA, 'Accept': '*/*' } };
  };
  const errors = [];
  // 1) catbox.moe
  try {
    const m = mkMultipart({ reqtype: 'fileupload' }, 'fileToUpload');
    const r = await httpRequestBuffer('https://catbox.moe/user/api.php', { method: 'POST', headers: m.headers, body: m.body, timeout: 60000 }, 0);
    const t = r.body.toString('utf8').trim();
    if (r.status >= 200 && r.status < 300 && /^https?:\/\//i.test(t)) return t;
    errors.push('catbox ' + r.status + ' ' + t.substring(0, 80));
  } catch (e) { errors.push('catbox ' + e.message); }
  // 2) uguu.se
  try {
    const m = mkMultipart({}, 'files[]');
    const r = await httpRequestBuffer('https://uguu.se/upload', { method: 'POST', headers: m.headers, body: m.body, timeout: 60000 }, 0);
    let j = null; try { j = JSON.parse(r.body.toString('utf8')); } catch (e) {}
    const u = j && j.files && j.files[0] && j.files[0].url;
    if (r.status >= 200 && r.status < 300 && u && /^https?:\/\//i.test(u)) return u;
    errors.push('uguu ' + r.status + ' ' + r.body.toString('utf8').substring(0, 80));
  } catch (e) { errors.push('uguu ' + e.message); }
  console.error('[HD] Upload hosting publik gagal:', errors.join(' | '));
  throw safeErr('Gagal menyiapkan gambar. Coba lagi beberapa saat.');
}

// Cari URL http(s) pertama di dalam objek respon (kunci umum didahulukan)
function upscalePickUrl(o, depth) {
  depth = depth || 0;
  if (!o || depth > 4) return null;
  if (typeof o === 'string') return /^https?:\/\//i.test(o) ? o : null;
  if (typeof o !== 'object') return null;
  const keys = ['url', 'result', 'image', 'output', 'download', 'link', 'upscaled', 'hd', 'data'];
  for (const k of keys) { const r = upscalePickUrl(o[k], depth + 1); if (r) return r; }
  for (const k of Object.keys(o)) { const r = upscalePickUrl(o[k], depth + 1); if (r) return r; }
  return null;
}

// POST JSON ke API upscale: { file, upscale } + header X-apikey
function upscaleCallApi(fileValue, resolusi) {
  const body = Buffer.from(JSON.stringify({ file: fileValue, upscale: String(resolusi) }), 'utf8');
  return httpRequestBuffer(UPSCALE_ENDPOINT, {
    method: 'POST',
    headers: {
      'User-Agent': UPSCALE_UA,
      'Content-Type': 'application/json',
      'Accept': '*/*',
      'X-apikey': UPSCALE_API_KEY,
      'Content-Length': body.length
    },
    body,
    timeout: 180000
  }, 3);
}

// POST multipart/form-data: field "file" (biner gambar) + field "upscale"
function upscaleCallMultipart(buffer, contentType, filename, resolusi) {
  const boundary = '----WebKitFormBoundary' + crypto.randomBytes(12).toString('hex');
  const head = Buffer.from(
    '--' + boundary + '\r\nContent-Disposition: form-data; name="upscale"\r\n\r\n' + String(resolusi) + '\r\n' +
    '--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' + filename + '"\r\nContent-Type: ' + contentType + '\r\n\r\n'
  );
  const tail = Buffer.from('\r\n--' + boundary + '--\r\n');
  const body = Buffer.concat([head, buffer, tail]);
  return httpRequestBuffer(UPSCALE_ENDPOINT, {
    method: 'POST',
    headers: {
      'User-Agent': UPSCALE_UA,
      'Content-Type': 'multipart/form-data; boundary=' + boundary,
      'Accept': '*/*',
      'X-apikey': UPSCALE_API_KEY,
      'Content-Length': body.length
    },
    body,
    timeout: 180000
  }, 3);
}

// Ubah respon API menjadi { buffer, contentType }, atau lempar error jika gagal
async function upscaleParseResponse(resp, label) {
  if (resp.status < 200 || resp.status >= 300) {
    console.error('[HD] Upscale API error (' + (label || '?') + ')', resp.status, resp.body.toString('utf8').substring(0, 500));
    throw safeErr('Server upscale sedang bermasalah. Coba lagi nanti.');
  }
  const ct = String(resp.headers['content-type'] || '').split(';')[0].toLowerCase();
  const sniffed = sniffImageType(resp.body);
  if (ct.indexOf('image/') === 0 || sniffed) {
    return { buffer: resp.body, contentType: ct.indexOf('image/') === 0 ? ct : (sniffed || 'image/png') };
  }

  let j;
  try { j = JSON.parse(resp.body.toString('utf8')); } catch (e) { j = null; }
  if (j) {
    if (apiExplicitFlag(j) === false) {
      console.error('[HD] Upscale API mengembalikan false:', JSON.stringify(j).substring(0, 300));
      throw safeErr('Upscale gagal. Coba lagi nanti.');
    }
    const cand = upscalePickUrl(j);
    if (cand) {
      const dl = await httpRequestBuffer(cand, { method: 'GET', headers: { 'User-Agent': UPSCALE_UA } }, 3);
      const t2 = sniffImageType(dl.body);
      if (dl.status >= 200 && dl.status < 300 && t2) return { buffer: dl.body, contentType: t2 };
      console.error('[HD] Gagal unduh hasil upscale:', dl.status);
    }
    // Hasil bisa juga berupa base64 / data URI
    const findB64 = (o, d) => {
      d = d || 0;
      if (!o || d > 4) return null;
      if (typeof o === 'string') {
        const m = o.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
        if (m) return Buffer.from(m[2], 'base64');
        if (o.length > 200 && /^[A-Za-z0-9+/=\r\n]+$/.test(o)) return Buffer.from(o, 'base64');
        return null;
      }
      if (typeof o === 'object') { for (const k of Object.keys(o)) { const r = findB64(o[k], d + 1); if (r) return r; } }
      return null;
    };
    const b64 = findB64(j);
    const t3 = b64 && sniffImageType(b64);
    if (b64 && t3) return { buffer: b64, contentType: t3 };
    const msg = j.message || j.error || (j.result && j.result.message);
    if (msg && typeof msg === 'string') console.error('[HD] Upscale gagal:', msg.substring(0, 200));
  }
  throw safeErr('Upscale gagal. Coba lagi nanti.');
}

async function upscaleImage(input, meta) {
  let tempToken = null;
  try {
    meta = meta || {};
    const resolusi = meta.resolusi || UPSCALE_RESOLUSI;
    let buf = Buffer.isBuffer(input) ? input : null;
    let imgType = buf ? (meta.contentType || sniffImageType(buf) || 'image/jpeg') : null;
    let imgName = meta.filename || 'image.jpg';

    if (!buf) {
      if (typeof input !== 'string' || !/^https?:\/\//i.test(input)) throw safeErr('URL gambar tidak valid.');
      const dl = await httpRequestBuffer(input, { method: 'GET', headers: { 'User-Agent': UPSCALE_UA } }, 3);
      const t = sniffImageType(dl.body);
      if (dl.status < 200 || dl.status >= 300 || !t) throw safeErr('Gambar dari URL tidak bisa diunduh.');
      buf = dl.body; imgType = t; imgName = 'image.' + (t === 'image/png' ? 'png' : t === 'image/webp' ? 'webp' : 'jpg');
    }

    // Utama: upload file (multipart) -> field "file"
    let firstErr;
    try {
      return await upscaleParseResponse(await upscaleCallMultipart(buf, imgType, imgName, resolusi), 'multipart');
    } catch (e1) { firstErr = e1; }

    // Cadangan: JSON dengan URL publik gambar
    try {
      let imageUrl;
      if (!meta.publicBase || isPrivateOrLocalBase(meta.publicBase)) {
        imageUrl = await uploadToPublicHost(buf, imgType, imgName);
      } else {
        tempToken = hdTempStore(buf, imgType);
        imageUrl = String(meta.publicBase).replace(/\/+$/, '') + '/hd-tmp/' + tempToken;
      }
      return await upscaleParseResponse(await upscaleCallApi(imageUrl, resolusi), 'json-url');
    } catch (e2) {
      throw firstErr || e2;
    }
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  } finally {
    if (tempToken) setTimeout(() => hdTempImages.delete(tempToken), 10 * 1000).unref();
  }
}

// ====== HD VIDEO (FFMPEG) ======
// Memakai limit request yang sama dengan fitur lain (1 proses sukses = 1 poin limit = 10 request).
// ffmpeg diambil dari paket @ffmpeg-installer/ffmpeg; jika tidak ada, dipakai ffmpeg sistem (atau env FFMPEG_PATH).
// FFmpeg untuk Vercel: gunakan binary dari npm package ffmpeg-static.
// FFMPEG_PATH tetap didukung untuk server lain yang menyediakan binary FFmpeg sendiri.
let HV_FFMPEG = process.env.FFMPEG_PATH || null;
if (!HV_FFMPEG) {
  try {
    HV_FFMPEG = require('ffmpeg-static');
  } catch (e) {
    HV_FFMPEG = 'ffmpeg';
  }
}
const HV_MAX_DIRECT_BYTES = 4 * 1024 * 1024; // Batas aman body request langsung ke Vercel
const HV_MAX_URL_BYTES = 200 * 1024 * 1024; // Video besar gunakan URL
const HV_MAX_CHUNKED_BYTES = 200 * 1024 * 1024; // Upload bertahap (chunk) dari perangkat user, maks 200MB
const HV_MAX_CHUNK_BYTES = 4 * 1024 * 1024; // Ukuran 1 chunk (client mengirim 3MB, aman di bawah batas body Vercel)
const HV_MAX_CHUNKS = 120;
const HV_CHUNK_DIR = path.join(os.tmpdir(), 'am-hdvideo-chunks');
if (!fs.existsSync(HV_CHUNK_DIR)) fs.mkdirSync(HV_CHUNK_DIR, { recursive: true });
const HV_MAX_SECONDS = 60;
const HV_MAX_PIXELS = 1920 * 1080;
const HV_TIMEOUT_MS = (Number(process.env.HV_TIMEOUT_SECONDS) || 480) * 1000; // total waktu proses (semua percobaan), bisa diatur lewat env HV_TIMEOUT_SECONDS
const HV_MAX_OUT_PIXELS = 2560 * 1440; // batas resolusi hasil agar video besar tidak menjadi 4K yang terlalu berat
const HV_MAX_FPS = 30; // video 60fps diturunkan ke 30fps saat proses agar lebih cepat
const HV_FFMPEG_BUFFER = 32 * 1024 * 1024;
const HV_RESULT_TTL_MS = 15 * 60 * 1000;
const HV_MAX_CONCURRENT = 1;
const HV_DIR = path.join(os.tmpdir(), 'am-hdvideo');
if (!fs.existsSync(HV_DIR)) fs.mkdirSync(HV_DIR, { recursive: true });
const hdVideoResults = new Map();
let hdVideoBusy = 0;
function hdVideoEven(n) { n = Math.round(n); return Math.max(2, n - (n % 2)); }
// Rencana proses menyesuaikan beban video: video besar/berat memakai filter lebih ringan & preset lebih cepat
function hdVideoPlan(meta) {
  const w = meta.width, h = meta.height;
  let f = Math.min(2, Math.sqrt(HV_MAX_OUT_PIXELS / (w * h)));
  if (f < 1.1) f = 1;
  const ow = hdVideoEven(w * f), oh = hdVideoEven(h * f);
  const limitFps = !!(meta.fps && meta.fps > HV_MAX_FPS + 0.5);
  const outFps = limitFps ? HV_MAX_FPS : (meta.fps || 30);
  const load = ow * oh * Math.max(1, meta.duration || 1) * outFps;
  const pre = (limitFps ? ['fps=' + HV_MAX_FPS] : []);
  const mk = (parts) => { const a = parts.filter(Boolean); return a.length ? a.join(',') : 'null'; };
  const scaleLanczos = f > 1 ? 'scale=' + ow + ':' + oh + ':flags=lanczos' : '';
  const scaleBicubic = f > 1 ? 'scale=' + ow + ':' + oh + ':flags=bicubic' : '';
  const tiers = [
    { vf: mk([...pre, scaleLanczos, 'hqdn3d=1:0.8:6:6', 'unsharp=5:5:0.8:5:5:0.4', 'eq=contrast=1.06:saturation=1.10:brightness=0.02']), preset: 'veryfast', crf: 20 },
    { vf: mk([...pre, scaleLanczos, 'unsharp=5:5:0.8:5:5:0.4']), preset: 'veryfast', crf: 21 },
    { vf: mk([...pre, scaleBicubic]), preset: 'ultrafast', crf: 23 }
  ];
  const start = load > 5e9 ? 2 : (load > 2.5e9 ? 1 : 0);
  return { attempts: tiers.slice(start), outW: ow, outH: oh, factor: f };
}
function hdVideoUnlink(p) { try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch (e) {} }
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hdVideoResults) if (v.exp < now) { hdVideoUnlink(v.path); hdVideoResults.delete(k); }
  try {
    for (const f of fs.readdirSync(HV_DIR)) {
      const fp = path.join(HV_DIR, f);
      try { if (now - fs.statSync(fp).mtimeMs > 30 * 60 * 1000) fs.unlinkSync(fp); } catch (e) {}
    }
  } catch (e) {}
}, 60 * 1000).unref();

// ====== HD VIDEO: UPLOAD BERTAHAP (CHUNK) ======
function hvChunkSessionDir(username, uploadId) {
  const owner = crypto.createHash('sha1').update(String(username)).digest('hex').slice(0, 8);
  return path.join(HV_CHUNK_DIR, owner + '_' + uploadId);
}
function hvChunkName(i) { return 'chunk_' + String(i).padStart(6, '0'); }
function hvChunkMissing(dir, total) {
  const missing = [];
  for (let i = 0; i < total; i++) { if (!fs.existsSync(path.join(dir, hvChunkName(i)))) missing.push(i); }
  return missing;
}
function hvChunkCleanup(dir) { try { if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }
function hvAssembleChunks(dir, total, outPath, maxBytes) {
  const fd = fs.openSync(outPath, 'w');
  let size = 0;
  try {
    for (let i = 0; i < total; i++) {
      const buf = fs.readFileSync(path.join(dir, hvChunkName(i)));
      size += buf.length;
      if (size > maxBytes) throw safeErr('Ukuran video terlalu besar (maks ' + Math.round(maxBytes / 1048576) + 'MB).');
      fs.writeSync(fd, buf, 0, buf.length);
    }
  } finally { try { fs.closeSync(fd); } catch (e) {} }
  return size;
}
setInterval(() => {
  const now = Date.now();
  try {
    for (const f of fs.readdirSync(HV_CHUNK_DIR)) {
      const fp = path.join(HV_CHUNK_DIR, f);
      try { if (now - fs.statSync(fp).mtimeMs > 30 * 60 * 1000) fs.rmSync(fp, { recursive: true, force: true }); } catch (e) {}
    }
  } catch (e) {}
}, 5 * 60 * 1000).unref();

function saveRequestToFile(req, filePath, maxBytes) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(filePath);
    let size = 0, failed = false;
    const fail = (err) => { if (failed) return; failed = true; out.destroy(); reject(err); };
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > maxBytes) return fail(safeErr('Ukuran video terlalu besar (maks ' + Math.round(maxBytes / 1048576) + 'MB).'));
      out.write(c);
    });
    req.on('end', () => { if (!failed) out.end(() => resolve(size)); });
    req.on('error', (e) => fail(e));
    out.on('error', (e) => fail(e));
  });
}

function isUnsafeRemoteVideoHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0') return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    if (a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return true;
  }
  return false;
}

function downloadRemoteVideoToFile(urlStr, filePath, maxBytes, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(String(urlStr || '')); } catch (e) { return reject(safeErr('URL video tidak valid.')); }
    if (!['http:', 'https:'].includes(u.protocol)) return reject(safeErr('URL video harus menggunakan http:// atau https://.'));
    if (isUnsafeRemoteVideoHost(u.hostname)) return reject(safeErr('URL video tidak diizinkan.'));
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.get(u, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/138 Safari/537.36', 'Accept': 'video/*,*/*;q=0.8' },
      timeout: 30000
    }, (resp) => {
      if ([301,302,303,307,308].includes(resp.statusCode) && resp.headers.location && redirectsLeft > 0) {
        resp.resume();
        const next = new URL(resp.headers.location, u.toString()).toString();
        return resolve(downloadRemoteVideoToFile(next, filePath, maxBytes, redirectsLeft - 1));
      }
      if (resp.statusCode < 200 || resp.statusCode >= 300) {
        resp.resume();
        return reject(safeErr('Gagal mengambil video dari URL (HTTP ' + resp.statusCode + ').'));
      }
      const declared = Number(resp.headers['content-length'] || 0);
      if (declared > maxBytes) {
        resp.resume();
        return reject(safeErr('Video dari URL terlalu besar (maks ' + Math.round(maxBytes / 1048576) + 'MB).'));
      }
      const out = fs.createWriteStream(filePath);
      let total = 0, settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        try { out.destroy(); } catch (e) {}
        hdVideoUnlink(filePath);
        reject(err);
      };
      resp.on('data', (chunk) => {
        if (settled) return;
        total += chunk.length;
        if (total > maxBytes) {
          resp.destroy();
          return fail(safeErr('Video dari URL terlalu besar (maks ' + Math.round(maxBytes / 1048576) + 'MB).'));
        }
        out.write(chunk);
      });
      resp.on('end', () => {
        if (settled) return;
        out.end(() => { settled = true; resolve(total); });
      });
      resp.on('error', fail);
      out.on('error', fail);
    });
    req.setTimeout(30000, () => req.destroy(new Error('Timeout mengambil video dari URL.')));
    req.on('error', reject);
  });
}

// Pilih ffmpeg yang benar-benar bisa dijalankan (ffmpeg-static bisa gagal di Termux/ARM/izin eksekusi)
let HV_FFMPEG_CHECKED = false;
async function hvEnsureFfmpeg() {
  if (HV_FFMPEG_CHECKED) return;
  const cands = [];
  if (process.env.FFMPEG_PATH) cands.push(process.env.FFMPEG_PATH);
  if (HV_FFMPEG) cands.push(HV_FFMPEG);
  try { const p = require('ffmpeg-static'); if (p) cands.push(p); } catch (e) {}
  cands.push('ffmpeg', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/data/data/com.termux/files/usr/bin/ffmpeg');
  for (const c of Array.from(new Set(cands))) {
    try {
      await execFileAsync(c, ['-version'], { timeout: 10000, maxBuffer: 1024 * 1024 });
      HV_FFMPEG = c; HV_FFMPEG_CHECKED = true;
      console.log('[HD VIDEO] ffmpeg dipakai:', c);
      return;
    } catch (e) {
      console.error('[HD VIDEO] ffmpeg tidak bisa dijalankan:', c, '->', e && (e.code || e.message));
    }
  }
  throw safeErr('Layanan HD Video belum siap di server (ffmpeg tidak bisa dijalankan).');
}

async function hdVideoProbe(filePath) {
  await hvEnsureFfmpeg();
  let size = 0; try { size = fs.statSync(filePath).size; } catch (e) {}
  let stderr = '';
  try {
    await execFileAsync(HV_FFMPEG, ['-hide_banner', '-i', filePath], { timeout: 30000, maxBuffer: HV_FFMPEG_BUFFER });
  } catch (error) {
    stderr = String((error && error.stderr) || '');
    // Gagal menjalankan ffmpeg itu sendiri (bukan sekadar "tanpa output" yang normal)
    if (!stderr && error && (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'ENOEXEC' || error.killed)) {
      console.error('[HD VIDEO] ffmpeg gagal dijalankan:', HV_FFMPEG, error.code || error.message);
      HV_FFMPEG_CHECKED = false;
      throw safeErr(error.killed ? 'Membaca video terlalu lama. Coba video yang lebih kecil.' : 'Layanan HD Video belum siap di server.');
    }
  }
  const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  // Ambil baris stream video, buang tag hex (mis. "avc1 / 0x31637661") lalu cari WxH
  const vLine = (stderr.split('\n').find(l => /Stream #.*Video:/.test(l) && !/attached pic/i.test(l)) || stderr.split('\n').find(l => /Stream #.*Video:/.test(l)) || '');
  const vClean = vLine.replace(/(?<![0-9A-Za-z])0x[0-9a-fA-F]+/g, '').replace(/\[[^\]]*\]/g, ' ');
  const resMatch = vClean.match(/[\s,](\d{2,5})x(\d{2,5})(?=[\s,]|$)/);
  const fpsMatch = vLine.match(/,\s*(\d+(?:\.\d+)?)\s*fps/);
  const meta = {
    fps: fpsMatch ? Number(fpsMatch[1]) : null,
    width: resMatch ? Number(resMatch[1]) : null,
    height: resMatch ? Number(resMatch[2]) : null,
    duration: durMatch ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3]) : 0,
    audio: /Stream.*Audio:/i.test(stderr)
  };
  if (!meta.width || !meta.height) {
    console.error('[HD VIDEO] Probe gagal membaca video. ukuran=' + size + ' byte | stderr=' + stderr.replace(/\s+/g, ' ').slice(-600));
    if (size === 0) meta.hint = 'Video gagal terkirim (file kosong). Coba upload ulang.';
    else if (/moov atom not found/i.test(stderr)) meta.hint = 'Video tidak lengkap/rusak (upload terpotong). Coba upload ulang atau pakai video lain.';
    else if (/Invalid data found|could not find codec|Unsupported|does not contain any stream/i.test(stderr) || !/Stream #.*Video:/.test(stderr)) meta.hint = 'Format video tidak didukung atau file rusak. Coba konversi ke MP4 (H.264).';
  }
  return meta;
}

async function hdVideoEnhance(inputPath, outPath, meta) {
  const plan = hdVideoPlan(meta);
  const deadline = Date.now() + HV_TIMEOUT_MS;
  let lastErr = null, timedOut = false;
  for (let i = 0; i < plan.attempts.length; i++) {
    const a = plan.attempts[i];
    const isLast = i === plan.attempts.length - 1;
    const remaining = deadline - Date.now();
    if (remaining < 15000) break;
    // Percobaan pertama tidak boleh menghabiskan seluruh waktu: sisakan waktu untuk percobaan yang lebih ringan
    const timeout = isLast ? remaining : Math.max(15000, Math.floor(remaining * 0.6));
    try {
      await execFileAsync(HV_FFMPEG, [
        '-y', '-hide_banner', '-nostdin', '-loglevel', 'error',
        '-i', inputPath, '-vf', a.vf,
        '-c:v', 'libx264', '-preset', a.preset, '-crf', String(a.crf), '-pix_fmt', 'yuv420p', '-threads', '0',
        ...(meta.audio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']),
        '-movflags', '+faststart', outPath
      ], { timeout, maxBuffer: HV_FFMPEG_BUFFER });
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 1024) throw new Error('Output video kosong/tidak valid.');
      return;
    } catch (error) {
      lastErr = error;
      if (error && (error.killed || error.signal === 'SIGTERM')) timedOut = true;
      console.error('[HD VIDEO] Percobaan ' + (i + 1) + '/' + plan.attempts.length + ' gagal:', String((error && (error.stderr || error.message)) || '').slice(0, 300));
      hdVideoUnlink(outPath);
    }
  }
  const finalErr = lastErr || new Error('Semua filter enhance gagal.');
  if (timedOut) finalErr.hvTimeout = true;
  throw finalErr;
}

// ====== GENERATE ORDER ID ======
function generateOrderId(prefix = 'ORD') {
  const now = new Date();
  const dateStr = now.getFullYear().toString() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
  const timeStr = String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0') + String(now.getSeconds()).padStart(2, '0');
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}-${dateStr}-${timeStr}-${random}`;
}

// ====== PENGEMBALIAN LIMIT REQUEST OTOMATIS ======
async function refillQuotaIfNeeded(username, quotaEntry) {
  try {
    const userObj = await getUserFromDb(username);
    if (!userObj) return false;
    if (userObj.activatedEmails && quotaEntry) {
      const idx = userObj.activatedEmails.indexOf(quotaEntry);
      if (idx > -1) {
        userObj.activatedEmails.splice(idx, 1);
        if (userObj.activatedEmails.length < ((userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0))) userObj.requestExhaustedAt = 0;
        await saveUserToDb(username, userObj);
        console.log(`[LIMIT REFILL] User ${username} - "${quotaEntry}" dikembalikan`);
        return true;
      }
    }
    return false;
  } catch (e) {
    console.error('[LIMIT REFILL] Error:', e.message);
    return false;
  }
}

async function initAdmin() {
  const adminData = await getUserFromDb('adminbaguss');
  if (!adminData) {
    await saveUserToDb('adminbaguss', {
      password: 'baguss', isAdmin: true, activatedEmails: [], bonusQuota: 0,
      baseQuota: BASE_QUOTA, lastResetTime: Date.now(), vipUntil: 0
    });
  }
}
initAdmin();

async function initDefaultVipShop() {
  const shop = await getVipShopFromDb();
  const defaultItems = [
    { id: 'req_500', name: '500 Request', price: 1000, requestLimit: 500, active: true, order: 1 },
    { id: 'req_1000', name: '1.000 Request', price: 2000, requestLimit: 1000, active: true, order: 2 },
    { id: 'req_2500', name: '2.500 Request', price: 5000, requestLimit: 2500, active: true, order: 3 },
    { id: 'req_5000', name: '5.000 Request', price: 9000, requestLimit: 5000, active: true, order: 4 },
    { id: 'req_10000', name: '10.000 Request', price: 15000, requestLimit: 10000, active: true, order: 5 },
    { id: 'req_25000', name: '25.000 Request', price: 30000, requestLimit: 25000, active: true, order: 6 }
  ];
  for (const item of defaultItems) if (!shop[item.id]) await saveVipShopToDb(item.id, item);
}
initDefaultVipShop();

// ====== CLEANUP ONLINE USERS ======
setInterval(async () => {
  try {
    const onlineUsers = await getOnlineUsersFromDb();
    const now = Date.now();
    for (const [username, data] of Object.entries(onlineUsers)) {
      if (now - (data.lastSeen || 0) > ONLINE_TIMEOUT) {
        await removeOnlineUserFromDb(username);
        console.log(`[ONLINE CLEANUP] ${username} timeout`);
      }
    }
  } catch (e) { console.error('[ONLINE CLEANUP]', e.message); }
}, ONLINE_CLEANUP_INTERVAL);

// ====== ALIGHT MOTION ======
const AM_UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36';

// ====== API KYZZNEKOO (kirim magic link & verifikasi link) ======
// Memakai config.base + config.kyzznekooApiKey. Path endpoint bisa diubah lewat environment variable.
const KYZZ_MAGIC_PATH = process.env.KYZZ_MAGIC_PATH || '/api/alightmotion/v5/magiclink';
const KYZZ_VERIF_PATH = process.env.KYZZ_VERIF_PATH || '/api/alightmotion/v5/premium';
function kyzzRequest(method, apiPath, query, body) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(config.base + apiPath); } catch (e) { return reject(safeErr('Konfigurasi API tidak valid')); }
    if (query) Object.keys(query).forEach(k => u.searchParams.set(k, query[k]));
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || 443,
      path: u.pathname + u.search, method,
      headers: Object.assign(
        { 'Accept': 'application/json', 'X-apikey': config.kyzznekooApiKey, 'User-Agent': AM_UA },
        payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
      ),
      timeout: 60000
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data;
        try { data = JSON.parse(text); } catch (e) { data = { status: false, data: { message: text.substring(0, 200) } }; }
        resolve({ httpStatus: res.statusCode, data });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', (e) => { console.error('[KYZZ API] Koneksi gagal:', e && e.message); reject(safeErr('Tidak dapat terhubung ke server, coba lagi nanti')); });
    if (payload) req.write(payload);
    req.end();
  });
}

const KYZZ_DEBUG = process.env.KYZZ_DEBUG === '1';
function kyzzHint(code) {
  if (code === 401 || code === 403) return 'API key kyzznekoo salah / expired / tidak punya akses';
  if (code === 404) return 'path endpoint salah (cek KYZZ_MAGIC_PATH)';
  if (code === 429) return 'kena rate limit dari API';
  if (code >= 500) return 'server API kyzznekoo sedang error / down';
  if (code >= 200 && code < 300) return 'HTTP sukses tapi isi respon berflag gagal (status:false), lihat body di log';
  return 'tidak diketahui';
}
function kyzzCheck(r, failMsg) {
  const ok = !!r && apiIsSuccess(r.httpStatus, r.data);
  if (!ok) {
    const code = r && r.httpStatus;
    console.error('[KYZZ API] GAGAL HTTP', code, '=>', kyzzHint(code), '| body:', JSON.stringify(r && r.data).substring(0, 500));
    throw safeErr(KYZZ_DEBUG ? failMsg.replace(/\.+$/, '') + ' [HTTP ' + code + ': ' + kyzzHint(code) + ']' : failMsg);
  }
  return { ok: true };
}

const am = {
  async magiclink(email) {
    email = String(email || '').trim();
    if (!email || !email.includes('@') || !email.includes('.')) throw safeErr('Email tidak valid.');
    const r = await kyzzRequest('GET', KYZZ_MAGIC_PATH, { email });
    return kyzzCheck(r, 'Magic link gagal dikirim.');
  },
  async verif(url, email) {
    url = String(url || '').trim();
    email = String(email || '').trim();
    if (!url) throw safeErr('Link verifikasi tidak valid.');
    if (!email || !email.includes('@') || !email.includes('.')) throw safeErr('Email tidak valid.');
    const r = await kyzzRequest('POST', KYZZ_VERIF_PATH, null, { url, email });
    return kyzzCheck(r, 'Verifikasi gagal.');
  }
};

// 1 poin limit di database = 10 request. Semua angka limit dibaca langsung dari data akun user di database.
function userRequestStats(userObj) {
  const u = userObj || {};
  const baseQuota = Number(u.baseQuota || BASE_QUOTA);
  const bonusQuota = Number(u.bonusQuota || 0);
  const usedQuota = u.activatedEmails ? u.activatedEmails.length : 0;
  const totalRequests = (baseQuota + bonusQuota) * 10;
  const usedRequests = usedQuota * 10;
  return {
    usedRequests, totalRequests,
    remainingRequests: Math.max(0, totalRequests - usedRequests),
    baseRequests: baseQuota * 10,
    bonusRequests: bonusQuota * 10
  };
}

// ==========================================
// ENDPOINT TIAP FITUR (halaman + daftar API per fitur)
// ==========================================
// Setiap fitur punya alamat halaman sendiri (contoh: /hd-foto, /chat-global) yang langsung membuka fitur tersebut.
// Daftar lengkap fitur beserta endpoint API-nya bisa dilihat di GET /api/features dan GET /api/features/:id
const FEATURE_ROUTES = [
  { id: 'generator', name: 'Alight Motion Premium', path: '/alight-motion', aliases: ['/generator', '/alight', '/am'],
    api: ['/api/verif', '/api/magiclink', '/api/status', '/api/video', '/api/redeem', '/api/redeems/active', '/api/redeems/claimed'] },
  { id: 'hdfoto', name: 'HD Foto', path: '/hd-foto', aliases: ['/hdfoto', '/hd'],
    api: ['/api/hd/check-quota', '/api/hd/upscale'] },
  { id: 'hdvideo', name: 'HD Video', path: '/hd-video', aliases: ['/hdvideo', '/hdvid'],
    api: ['/api/hd-video', '/api/hd-video/result/:token'] },
  { id: 'capcutpro', name: 'CapCut Pro', path: '/capcut-pro', aliases: ['/capcut', '/capcutpro'],
    api: ['/api/capcut-pro'] },
  { id: 'instagramLikes', name: 'Instagram Likes', path: '/instagram-likes', aliases: ['/ig-likes', '/instagramlikes'],
    api: ['/api/instagram-likes'] },
  { id: 'channelVote', name: 'Vote Saluran', path: '/vote-saluran', aliases: ['/vote-channel', '/votesaluran'],
    api: ['/api/channel-vote'] },
  { id: 'orders', name: 'Orderan Saya', path: '/orderan', aliases: ['/orders', '/order'],
    api: ['/api/orders/my'] },
  { id: 'vipshop', name: 'Beli VIP', path: '/beli-vip', aliases: ['/vip', '/vipshop', '/vip-shop'],
    api: ['/api/vip-shop', '/api/transaction/my', '/api/qris/create', '/api/qris/status'] },
  { id: 'chat', name: 'Chat Global', path: '/chat-global', aliases: ['/chat'],
    api: ['/api/chat/messages', '/api/chat/send', '/api/chat/delete', '/api/chat/react', '/api/chat/poll', '/api/chat/vote', '/api/chat/poll-close'] },
  { id: 'profile', name: 'Profil Akun', path: '/profil', aliases: ['/profile'],
    api: ['/api/user/my-emails', '/api/user/change-password', '/api/user/username', '/api/auth', '/api/auth/session', '/api/auth/logout'] },
  { id: 'announcement', name: 'Pengumuman', path: '/pengumuman', aliases: ['/announcement', '/announcements'],
    api: ['/api/announcements'] },
  { id: 'request', name: 'Request Fitur', path: '/request-fitur', aliases: ['/request', '/feature-request'],
    api: ['/api/feature-request/submit', '/api/feature-request/my'] },
  { id: 'contact', name: 'Hubungi Kami', path: '/hubungi-kami', aliases: ['/contact', '/kontak', '/hubungi'],
    api: [] },
  { id: 'admin', name: 'Panel Admin', path: '/admin', aliases: ['/panel-admin'], adminOnly: true,
    api: ['/api/admin/*'] },
  { id: 'analytics', name: 'Analitik Server', path: '/analitik-server', aliases: ['/analitik', '/analytics'], adminOnly: true,
    api: ['/api/admin/analytics'] }
];
function normalizeFeaturePath(p) {
  let s = String(p || '/').toLowerCase();
  while (s.length > 1 && s.charAt(s.length - 1) === '/') s = s.slice(0, -1);
  return s;
}
const FEATURE_ROUTE_MAP = {};
const FEATURE_PATHS = {};
FEATURE_ROUTES.forEach(f => {
  FEATURE_PATHS[f.id] = f.path;
  [f.path].concat(f.aliases || []).forEach(p => { FEATURE_ROUTE_MAP[p] = f.id; });
});
function findFeatureByPath(p) {
  const id = FEATURE_ROUTE_MAP[normalizeFeaturePath(p)];
  return id ? FEATURE_ROUTES.find(f => f.id === id) : null;
}
function featureToJson(f) {
  return { id: f.id, name: f.name, page: f.path, aliases: f.aliases || [], adminOnly: !!f.adminOnly, api: f.api };
}

// ==========================================
// ANALITIK SERVER (khusus admin)
// ==========================================
// Semua angka dibaca langsung dari database (orders, users, transactions), bukan hitungan memori.
// 1 order sukses = 10 request (sama dengan sistem limit: 1 poin limit = 10 request).
const ANALYTICS_HOUR = 60 * 60 * 1000;

let analyticsCpuSample = { cpu: process.cpuUsage(), time: process.hrtime.bigint() };
function getServerRuntimeStats() {
  const nowCpu = process.cpuUsage();
  const nowTime = process.hrtime.bigint();
  const elapsedUs = Number(nowTime - analyticsCpuSample.time) / 1000;
  const cpuUs = (nowCpu.user - analyticsCpuSample.cpu.user) + (nowCpu.system - analyticsCpuSample.cpu.system);
  const cpuPercent = elapsedUs > 0 ? Math.min(100, Math.max(0, (cpuUs / elapsedUs) * 100)) : 0;
  analyticsCpuSample = { cpu: nowCpu, time: nowTime };
  const mem = process.memoryUsage();
  return {
    cpuPercent: Number(cpuPercent.toFixed(2)),
    rssMb: Number((mem.rss / 1048576).toFixed(1)),
    heapUsedMb: Number((mem.heapUsed / 1048576).toFixed(1)),
    heapTotalMb: Number((mem.heapTotal / 1048576).toFixed(1)),
    uptimeSeconds: Math.round(process.uptime()),
    node: process.version,
    platform: process.platform,
    cpus: os.cpus().length
  };
}

async function analyticsReport(range) {
  const is7d = range === '7d';
  const hours = is7d ? 168 : 24;
  const step = is7d ? 6 : 1;
  const endCur = Math.floor(Date.now() / ANALYTICS_HOUR) * ANALYTICS_HOUR + ANALYTICS_HOUR;
  const startCur = endCur - hours * ANALYTICS_HOUR;
  const startPrev = startCur - hours * ANALYTICS_HOUR;
  const [orders, users, transactions] = await Promise.all([getOrdersFromDb(), getAllUsersFromDb(), getTransactionsFromDb()]);

  const blank = () => ({ o: 0, req: 0, rev: 0 });
  const total = blank(), previous = blank();
  const points = [];
  for (let i = 0; i < hours / step; i++) points.push(Object.assign({ t: startCur + i * step * ANALYTICS_HOUR }, blank()));
  const bucket = (ts) => points[Math.min(points.length - 1, Math.floor((ts - startCur) / (step * ANALYTICS_HOUR)))];
  const byType = {}, perUser = {}, prevUsers = new Set();

  for (const o of Object.values(orders || {})) {
    if (!o) continue;
    const ts = Number(o.timestamp) || 0;
    if (ts >= startCur && ts < endCur) {
      total.o++; total.req += 10;
      const bk = bucket(ts); bk.o++; bk.req += 10;
      const type = String(o.type || 'lainnya');
      byType[type] = (byType[type] || 0) + 10;
      const name = String(o.username || '-');
      perUser[name] = (perUser[name] || 0) + 10;
    } else if (ts >= startPrev && ts < startCur) {
      previous.o++; previous.req += 10;
      prevUsers.add(String(o.username || ''));
    }
  }

  for (const t of Object.values(transactions || {})) {
    if (!t || t.status !== 'success') continue;
    const ts = Number(t.paidAt || t.updatedAt || t.createdAt) || 0;
    const price = Number(t.vipPrice) || 0;
    if (ts >= startCur && ts < endCur) { total.rev += price; bucket(ts).rev += price; }
    else if (ts >= startPrev && ts < startCur) previous.rev += price;
  }

  const snapshot = { users: 0, vip: 0, exhausted: 0, limit: 0, used: 0, remaining: 0 };
  for (const u of Object.values(users || {})) {
    if (!u || u.isAdmin) continue;
    const st = userRequestStats(u);
    snapshot.users++;
    snapshot.limit += st.totalRequests;
    snapshot.used += st.usedRequests;
    snapshot.remaining += st.remainingRequests;
    if (st.remainingRequests <= 0) snapshot.exhausted++;
    if (u.isVipAccount && st.remainingRequests > 0) snapshot.vip++;
  }

  const topUsers = Object.entries(perUser).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([username, requests]) => ({ username, requests }));
  return {
    range: is7d ? '7d' : '24h',
    total, previous, points, byType, topUsers, snapshot,
    activeUsers: Object.keys(perUser).length,
    previousActiveUsers: prevUsers.size,
    server: getServerRuntimeStats()
  };
}

// Halaman HTML dengan ETag: browser yang masih menyimpan versi sama cukup menerima 304
let htmlEtag = '';
function sendHtmlPage(req, res) {
  if (!htmlEtag) htmlEtag = '"' + crypto.createHash('sha1').update(htmlTemplate).digest('hex') + '"';
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'ETag': htmlEtag };
  if (String(req.headers['if-none-match'] || '').indexOf(htmlEtag) !== -1) { res.writeHead(304, headers); return res.end(); }
  headers['Content-Length'] = Buffer.byteLength(htmlTemplate);
  res.writeHead(200, headers);
  res.end(htmlTemplate);
}

// ==========================================
// HTML TEMPLATE
// ==========================================
// ====== UI PANEL BANGGUS AI (HTML + CSS + JS client) ======
// Memakai String.raw agar backslash/regex di script client tidak berubah saat dimasukkan ke template halaman.
const BANGGUS_AI_UI = String.raw`<section id="banggus-ai-panel" role="dialog" aria-modal="true" aria-label="AI Banggus">
<div class="bai-shell">
  <header class="bai-head">
    <div class="bai-brand">
      <div class="bai-logo"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg></div>
      <div class="bai-title"><b>Banggus AI</b><span id="banggus-ai-status" class="bai-status"><i class="bai-dot"></i><em>Siap membantu</em></span></div>
    </div>
    <div class="bai-actions">
      <button type="button" id="banggus-ai-admin-btn" class="bai-icon hide" onclick="BanggusAI.toggleAdmin()" title="Kontrol AI" aria-label="Kontrol AI"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>
      <button type="button" class="bai-icon" onclick="BanggusAI.clear()" title="Chat baru" aria-label="Chat baru"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
      <button type="button" class="bai-icon" onclick="BanggusAI.toggle()" title="Tutup (Esc)" aria-label="Tutup"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
    </div>
  </header>

  <div class="bai-bar">
    <select id="banggus-ai-model" aria-label="Pilih model AI"></select>
    <div class="bai-quota">
      <span id="banggus-ai-quota">Memuat...</span>
      <div class="bai-meter"><i id="banggus-ai-meter"></i></div>
    </div>
  </div>

  <div id="banggus-ai-admin">
    <div class="bai-admin-top"><b>Kontrol AI Banggus</b><label class="bai-check"><input id="banggus-ai-enabled" type="checkbox"> AI aktif</label></div>
    <div class="bai-admin-grid">
      <label>Level user biasa<select id="banggus-free-level"><option value="low">Rendah</option><option value="medium">Sedang</option><option value="high">Tinggi</option></select></label>
      <label>Level VIP<select id="banggus-vip-level"><option value="low">Rendah</option><option value="medium">Sedang</option><option value="high">Tinggi</option></select></label>
    </div>
    <div class="bai-admin-top" style="margin-top:12px"><b>Daftar model AI</b><button type="button" class="bai-btn bai-btn-soft" onclick="BanggusAI.addModel()">+ Tambah model</button></div>
    <div id="banggus-ai-model-editor" class="bai-models"></div>
    <div class="bai-admin-foot"><button type="button" class="bai-btn" onclick="BanggusAI.saveAdmin()">Simpan pengaturan</button><span id="banggus-ai-admin-note" role="status"></span></div>
  </div>

  <main id="banggus-ai-messages" class="bai-messages" aria-live="polite"></main>

  <footer class="bai-composer">
    <div id="banggus-ai-attach" class="bai-attach hide"><span id="banggus-ai-file-name"></span><button type="button" onclick="BanggusAI.removeFile()" aria-label="Hapus lampiran">&times;</button></div>
    <div id="banggus-ai-img-attach" class="bai-attach hide"><div class="bai-attach-main"><img id="banggus-ai-thumb" alt="Pratinjau foto"><span id="banggus-ai-img-name"></span></div><button type="button" onclick="BanggusAI.removeImage()" aria-label="Hapus foto">&times;</button></div>
    <div class="bai-input-row">
      <label class="bai-icon bai-clip" title="Lampirkan file teks" aria-label="Lampirkan file teks"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg><input id="banggus-ai-file" type="file" accept=".txt,.md,.csv,.json,.js,.html,.css,.py,.log,text/plain" onchange="BanggusAI.fileChanged(this)"></label>
      <label class="bai-icon bai-clip" title="Kirim foto (PNG/JPG)" aria-label="Kirim foto PNG atau JPG"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><input id="banggus-ai-photo" type="file" accept="image/png,image/jpeg" onchange="BanggusAI.photoChanged(this)"></label>
      <button type="button" class="bai-icon" onclick="BanggusAI.openCamera()" title="Ambil foto dari kamera" aria-label="Ambil foto dari kamera"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></button>
      <input id="banggus-ai-cam-fallback" type="file" accept="image/*" capture="environment" style="display:none" onchange="BanggusAI.photoChanged(this)">
      <textarea id="banggus-ai-input" rows="1" maxlength="12000" placeholder="Tulis pesan ke Banggus..." aria-label="Pesan"></textarea>
      <button type="button" id="banggus-ai-send" class="bai-send" onclick="BanggusAI.send()" aria-label="Kirim"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg></button>
    </div>
    <div class="bai-foot"><span>Enter kirim &middot; Shift+Enter baris baru</span></div>
  </footer>

  <div id="banggus-ai-cam" role="dialog" aria-modal="true" aria-label="Kamera">
    <video id="banggus-ai-video" playsinline muted autoplay></video>
    <div class="bai-cam-bar">
      <button type="button" class="bai-cam-btn" onclick="BanggusAI.closeCamera()">Batal</button>
      <button type="button" class="bai-cam-shot" onclick="BanggusAI.takePhoto()" aria-label="Ambil foto"></button>
      <button type="button" class="bai-cam-btn" onclick="BanggusAI.switchCamera()">Ganti kamera</button>
    </div>
  </div>
</div>
</section>
<style>
#banggus-ai-panel{display:none;position:fixed;inset:0;z-index:9990;align-items:center;justify-content:center;background:rgba(6,8,12,.78);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);font-family:'Inter',system-ui,-apple-system,'Segoe UI',sans-serif;font-size:14px;color:var(--text-0,#e8ebf0)}
#banggus-ai-panel.open{display:flex}
#banggus-ai-panel *{box-sizing:border-box}
.bai-shell{display:flex;flex-direction:column;width:100%;height:100%;height:100dvh;background:var(--bg-0,#0e1013);overflow:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}
@media(min-width:760px){.bai-shell{width:min(920px,calc(100vw - 48px));height:min(860px,calc(100vh - 48px));height:min(860px,calc(100dvh - 48px));border:1px solid var(--line-2,#2d333f);border-radius:18px;box-shadow:0 24px 80px rgba(0,0,0,.55);padding:0}}
.bai-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;background:var(--bg-1,#15181d);border-bottom:1px solid var(--line,#232832)}
.bai-brand{display:flex;align-items:center;gap:11px;min-width:0}
.bai-logo{flex:0 0 38px;width:38px;height:38px;border-radius:11px;display:flex;align-items:center;justify-content:center;color:#fff;background:linear-gradient(135deg,var(--accent,#3b7de6),var(--accent-2,#2f6cc7));box-shadow:0 6px 18px var(--accent-soft,rgba(59,125,230,.25))}
.bai-logo-lg{width:56px;height:56px;flex-basis:56px;border-radius:16px;margin:0 auto 14px}
.bai-logo-lg svg{width:28px;height:28px}
.bai-title{display:flex;flex-direction:column;min-width:0;line-height:1.25}
.bai-title b{font-size:15px;font-weight:700;letter-spacing:-.01em}
.bai-status{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--text-2,#727b8a)}
.bai-status em{font-style:normal}
.bai-dot{width:7px;height:7px;border-radius:50%;background:var(--ok,#4cbf8b);display:inline-block}
.bai-status[data-s="busy"] .bai-dot{background:var(--warn,#e0a63c);animation:baiPulse 1s infinite}
.bai-status[data-s="off"] .bai-dot,.bai-status[data-s="err"] .bai-dot{background:var(--err,#e8686a)}
.bai-actions{display:flex;gap:4px;flex-shrink:0}
.bai-icon{width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:var(--text-1,#a4acba);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s,color .15s}
.bai-icon:hover{background:var(--bg-2,#1b1f26);color:var(--text-0,#e8ebf0)}
.bai-icon:focus-visible,.bai-btn:focus-visible,.bai-chip:focus-visible,.bai-send:focus-visible{outline:2px solid var(--accent,#3b7de6);outline-offset:2px}
.bai-bar{display:flex;align-items:center;gap:12px;padding:9px 14px;border-bottom:1px solid var(--line,#232832);background:var(--bg-1,#15181d)}
#banggus-ai-model{flex:0 1 220px;min-width:0;background:var(--bg-0,#0e1013);color:var(--text-0,#e8ebf0);border:1px solid var(--line-2,#2d333f);border-radius:9px;padding:7px 10px;font:inherit;font-size:12.5px}
.bai-quota{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px;align-items:flex-end;font-size:11.5px;color:var(--text-1,#a4acba)}
.bai-meter{width:100%;max-width:200px;height:5px;border-radius:99px;background:var(--bg-2,#1b1f26);overflow:hidden}
.bai-meter i{display:block;height:100%;width:0;border-radius:99px;background:var(--accent,#3b7de6);transition:width .35s}
.bai-meter i[data-s="ok"]{background:var(--ok,#4cbf8b)}
.bai-meter i[data-s="warn"]{background:var(--warn,#e0a63c)}
.bai-meter i[data-s="err"]{background:var(--err,#e8686a)}
.bai-messages{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:20px 14px;display:flex;flex-direction:column;gap:16px;scroll-behavior:smooth}
.bai-msg{display:flex;gap:10px;align-items:flex-start;animation:baiIn .22s ease-out}
.bai-user{justify-content:flex-end}
.bai-av{flex:0 0 30px;width:30px;height:30px;border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;color:#fff;background:linear-gradient(135deg,var(--accent,#3b7de6),var(--accent-2,#2f6cc7))}
.bai-body{min-width:0;max-width:min(88%,720px)}
.bai-user .bai-body{display:flex;flex-direction:column;align-items:flex-end}
.bai-bubble{padding:10px 14px;border-radius:14px;line-height:1.65;font-size:14px;overflow-wrap:anywhere;max-width:100%}
.bai-assistant .bai-bubble{background:var(--bg-2,#1b1f26);border:1px solid var(--line-2,#2d333f);border-top-left-radius:4px}
.bai-user .bai-bubble{background:var(--accent,#3b7de6);color:#fff;border-top-right-radius:4px;white-space:pre-wrap}
.bai-err .bai-bubble{background:var(--err-soft,rgba(232,104,106,.12));border-color:rgba(232,104,106,.4);color:#f4c3c4}
.bai-bubble p{margin:0 0 .65em}
.bai-bubble p:last-child,.bai-bubble ul:last-child,.bai-bubble ol:last-child{margin-bottom:0}
.bai-bubble ul,.bai-bubble ol{margin:0 0 .65em;padding-left:1.3em}
.bai-bubble li{margin:.15em 0}
.bai-bubble a{color:var(--info,#5aa6e0);text-decoration:underline;text-underline-offset:2px}
.bai-bubble strong{font-weight:700}
.bai-bubble blockquote{margin:0 0 .65em;padding:2px 0 2px 12px;border-left:3px solid var(--accent,#3b7de6);color:var(--text-1,#a4acba)}
.bai-bubble code{font-family:'IBM Plex Mono',ui-monospace,monospace;font-size:12.5px;background:rgba(127,127,127,.2);padding:1px 6px;border-radius:5px}
.bai-h{font-weight:700;margin:.2em 0 .45em;line-height:1.35}
.bai-h1{font-size:17px}.bai-h2{font-size:16px}.bai-h3,.bai-h4{font-size:14.5px}
.bai-code{margin:.2em 0 .75em;border:1px solid var(--line-2,#2d333f);border-radius:10px;overflow:hidden;background:#090b0f}
.bai-code-bar{display:flex;align-items:center;justify-content:space-between;padding:6px 10px;background:#12151b;font-size:11px;color:var(--text-2,#727b8a)}
.bai-code pre{margin:0;padding:12px;overflow-x:auto}
.bai-code pre code{background:none;padding:0;font-size:12.5px;line-height:1.6;color:#d7dce5;white-space:pre}
.bai-meta{display:flex;align-items:center;gap:10px;margin-top:5px;padding:0 4px;font-size:10.5px;color:var(--text-2,#727b8a)}
.bai-copy{border:0;background:none;color:var(--text-2,#727b8a);font:inherit;font-size:11px;cursor:pointer;padding:2px 4px;border-radius:5px}
.bai-copy:hover{color:var(--text-0,#e8ebf0);background:rgba(127,127,127,.18)}
.bai-file{display:inline-block;margin-top:7px;padding:7px 12px;border-radius:9px;border:1px solid var(--line-2,#2d333f);background:var(--bg-1,#15181d);color:var(--info,#5aa6e0);font-size:12.5px;text-decoration:none}
.bai-typing{display:flex;gap:5px;align-items:center;padding:14px 16px}
.bai-typing i{width:7px;height:7px;border-radius:50%;background:var(--text-2,#727b8a);animation:baiBounce 1.1s infinite ease-in-out}
.bai-typing i:nth-child(2){animation-delay:.15s}.bai-typing i:nth-child(3){animation-delay:.3s}
.bai-welcome{margin:auto;max-width:520px;text-align:center;padding:24px 8px}
.bai-welcome h2{margin:0 0 6px;font-size:21px;font-weight:700;letter-spacing:-.02em}
.bai-welcome p{margin:0 0 20px;color:var(--text-2,#727b8a);font-size:13.5px;line-height:1.55}
.bai-chips{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
.bai-chip{border:1px solid var(--line-2,#2d333f);background:var(--bg-1,#15181d);color:var(--text-1,#a4acba);padding:9px 13px;border-radius:999px;font:inherit;font-size:12.5px;cursor:pointer;transition:border-color .15s,color .15s,background .15s}
.bai-chip:hover{border-color:var(--accent,#3b7de6);color:var(--text-0,#e8ebf0);background:var(--accent-soft,rgba(59,125,230,.14))}
.bai-composer{padding:10px 12px 8px;background:var(--bg-1,#15181d);border-top:1px solid var(--line,#232832)}
.bai-attach{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;padding:6px 8px 6px 12px;border-radius:9px;background:var(--accent-soft,rgba(59,125,230,.14));border:1px solid var(--accent,#3b7de6);font-size:12px}
.bai-attach span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bai-attach button{border:0;background:none;color:inherit;font-size:18px;line-height:1;cursor:pointer;padding:0 6px}
.bai-input-row{display:flex;align-items:flex-end;gap:6px;padding:6px;border-radius:16px;background:var(--bg-0,#0e1013);border:1px solid var(--line-2,#2d333f);transition:border-color .15s,box-shadow .15s}
.bai-input-row:focus-within{border-color:var(--accent,#3b7de6);box-shadow:0 0 0 3px var(--accent-soft,rgba(59,125,230,.14))}
.bai-clip input{display:none}
#banggus-ai-input{flex:1;min-width:0;resize:none;max-height:160px;border:0;outline:0;background:transparent;color:var(--text-0,#e8ebf0);font:inherit;font-size:14px;line-height:1.5;padding:8px 4px}
.bai-send{flex:0 0 36px;width:36px;height:36px;border-radius:11px;border:0;background:var(--accent,#3b7de6);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:filter .15s,opacity .15s}
.bai-send:hover:not(:disabled){filter:brightness(1.12)}
.bai-send:disabled{opacity:.45;cursor:not-allowed}
.bai-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:7px;padding:0 4px;font-size:11px;color:var(--text-2,#727b8a)}
.bai-foot button{border:0;background:none;color:var(--accent,#3b7de6);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;padding:2px 0}
.bai-foot button:hover{text-decoration:underline}
#banggus-ai-admin{display:none;max-height:46vh;max-height:46dvh;overflow-y:auto;padding:14px;background:var(--bg-1,#15181d);border-bottom:1px solid var(--line,#232832)}
#banggus-ai-admin.open{display:block}
.bai-admin-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;font-size:13px}
.bai-check{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-1,#a4acba)}
.bai-admin-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
#banggus-ai-admin label{font-size:11px;color:var(--text-1,#a4acba)}
#banggus-ai-admin input:not([type="checkbox"]),#banggus-ai-admin select{display:block;width:100%;margin-top:4px;padding:8px 10px;background:var(--bg-0,#0e1013);color:var(--text-0,#e8ebf0);border:1px solid var(--line-2,#2d333f);border-radius:8px;font:inherit;font-size:12.5px}
.bai-btn{border:0;border-radius:9px;padding:8px 14px;background:var(--accent,#3b7de6);color:#fff;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
.bai-btn:hover{filter:brightness(1.1)}
.bai-btn-soft{background:var(--bg-2,#1b1f26);color:var(--text-0,#e8ebf0);border:1px solid var(--line-2,#2d333f)}
.bai-models{display:grid;gap:8px}
.bai-admin-foot{display:flex;align-items:center;gap:12px;margin-top:12px}
#banggus-ai-admin-note{font-size:12px;color:var(--ok,#4cbf8b)}
#banggus-ai-admin-note.bad{color:var(--err,#e8686a)}
.banggus-model-card{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:11px;background:var(--bg-0,#0e1013);border:1px solid var(--line-2,#2d333f);border-radius:11px}
.banggus-model-card label{min-width:0}
.banggus-model-card .model-flags{grid-column:1/-1;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.banggus-model-card .model-flags label{display:flex;align-items:center;gap:6px}
.banggus-model-card .model-flags input{width:auto;margin:0}
.banggus-model-card .model-flags button{margin-left:auto;padding:6px 10px;border:1px solid rgba(232,104,106,.45);border-radius:8px;background:var(--err-soft,rgba(232,104,106,.12));color:#f4c3c4;font:inherit;font-size:12px;cursor:pointer}
@keyframes baiIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes baiBounce{0%,80%,100%{transform:translateY(0);opacity:.45}40%{transform:translateY(-5px);opacity:1}}
@keyframes baiPulse{0%,100%{opacity:1}50%{opacity:.35}}
@media(max-width:560px){.bai-bar{flex-wrap:wrap}#banggus-ai-model{flex:1 1 100%}.bai-quota{align-items:stretch}.bai-meter{max-width:none}.bai-body{max-width:92%}.bai-foot span{display:none}.bai-foot{justify-content:flex-end}.banggus-model-card{grid-template-columns:1fr}}
.bai-attach-main{display:flex;align-items:center;gap:8px;min-width:0}
.bai-attach img{width:36px;height:36px;object-fit:cover;border-radius:6px;flex:none}
.bai-msg-img{display:block;max-width:220px;max-height:220px;border-radius:12px;margin-bottom:6px;object-fit:cover}
#banggus-ai-cam{display:none;position:fixed;inset:0;z-index:9995;background:#000;flex-direction:column}
#banggus-ai-cam.open{display:flex}
#banggus-ai-video{flex:1;min-height:0;width:100%;object-fit:contain;background:#000}
.bai-cam-bar{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:16px 18px calc(16px + env(safe-area-inset-bottom,0px));background:rgba(0,0,0,.9)}
.bai-cam-shot{width:64px;height:64px;border-radius:50%;border:4px solid #fff;background:rgba(255,255,255,.28);cursor:pointer;flex:none}
.bai-cam-shot:active{background:#fff}
.bai-cam-btn{padding:10px 14px;border-radius:10px;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;font:inherit;font-size:13px;cursor:pointer}
@media(prefers-reduced-motion:reduce){.bai-msg,.bai-typing i,.bai-dot{animation:none!important}.bai-messages{scroll-behavior:auto}}
</style>
<script>
(function(){
 var BT=String.fromCharCode(96);
 var LOGO='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';
 var SUGGEST=['Tulis caption promosi yang singkat dan menarik','Jelaskan sesuatu dengan bahasa yang sederhana','Bantu saya memperbaiki kode program','Beri ide konten video pendek'];
 var TEXT_EXT=/\.(txt|md|csv|json|js|html|css|py|log)$/i;
 var state={file:null,image:null,history:[],msgs:[],settings:null,adminSettings:null,busy:false,restoredFor:null,adminLoaded:false};
 function el(id){return document.getElementById(id);}
 function auth(){return {username:localStorage.getItem('savedUsername')||'',token:localStorage.getItem('authToken')||''};}
 function toast(m,t){if(typeof showToast==='function')showToast(m,t||'error',3500);}
 function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
 function chatKey(){return 'banggus_ai_chat_'+(auth().username||'tamu');}
 function modelKey(){return 'banggus_ai_model_'+(auth().username||'tamu');}
 function saveChat(){try{localStorage.setItem(chatKey(),JSON.stringify(state.msgs.slice(-40)));}catch(e){}}
 function loadChat(){try{var r=JSON.parse(localStorage.getItem(chatKey())||'[]');return Array.isArray(r)?r:[];}catch(e){return [];}}
 function fmtTime(t){try{return new Date(t).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'});}catch(e){return '';}}
 function fmtDateTime(t){try{return new Date(t).toLocaleString('id-ID',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});}catch(e){return '';}}

 function copyText(text,btn){
  function done(){if(!btn)return;var o=btn.textContent;btn.textContent='Tersalin';setTimeout(function(){btn.textContent=o;},1400);}
  function fallback(){try{var ta=document.createElement('textarea');ta.value=text;ta.style.cssText='position:fixed;opacity:0;top:0';document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();done();}catch(e){toast('Gagal menyalin');}}
  if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(done,fallback);else fallback();
 }

 /* ===== Markdown ringan (aman: semua teks di-escape dulu) ===== */
 function inline(raw){
  var keep=[];
  function hold(h){keep.push(h);return '@@k'+(keep.length-1)+'@@';}
  var s=String(raw);
  s=s.replace(new RegExp(BT+'([^'+BT+']+)'+BT,'g'),function(_,c){return hold('<code>'+esc(c)+'</code>');});
  s=s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,function(_,t,u){return hold('<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(t)+'</a>');});
  s=s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g,function(u){return hold('<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(u)+'</a>');});
  s=esc(s);
  s=s.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
  s=s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g,'$1<em>$2</em>');
  s=s.replace(/@@k(\d+)@@/g,function(_,i){return keep[+i];});
  return s;
 }
 function codeBlock(code,lang){
  return '<div class="bai-code"><div class="bai-code-bar"><span>'+esc(lang||'kode')+'</span><button type="button" class="bai-copy" data-copy="code">Salin</button></div><pre><code>'+esc(code)+'</code></pre></div>';
 }
 function render(md){
  var fence=BT+BT+BT,lines=String(md).replace(/\r/g,'').split('\n'),out=[],i=0;
  var reUl=/^\s*[-*\u2022]\s+/,reOl=/^\s*\d+[.)]\s+/,reQ=/^>\s?/,reH=/^(#{1,4})\s+(.*)$/;
  function special(l){return l.trim().indexOf(fence)===0||reH.test(l)||reUl.test(l)||reOl.test(l)||reQ.test(l);}
  while(i<lines.length){
   var ln=lines[i],m;
   if(ln.trim().indexOf(fence)===0){
    var lang=ln.trim().slice(3).trim(),buf=[];i++;
    while(i<lines.length&&lines[i].trim().indexOf(fence)!==0){buf.push(lines[i]);i++;}
    i++;out.push(codeBlock(buf.join('\n'),lang));continue;
   }
   if((m=reH.exec(ln))){out.push('<div class="bai-h bai-h'+m[1].length+'">'+inline(m[2])+'</div>');i++;continue;}
   if(reUl.test(ln)){var ul=[];while(i<lines.length&&reUl.test(lines[i])){ul.push('<li>'+inline(lines[i].replace(reUl,''))+'</li>');i++;}out.push('<ul>'+ul.join('')+'</ul>');continue;}
   if(reOl.test(ln)){var ol=[];while(i<lines.length&&reOl.test(lines[i])){ol.push('<li>'+inline(lines[i].replace(reOl,''))+'</li>');i++;}out.push('<ol>'+ol.join('')+'</ol>');continue;}
   if(reQ.test(ln)){var q=[];while(i<lines.length&&reQ.test(lines[i])){q.push(inline(lines[i].replace(reQ,'')));i++;}out.push('<blockquote>'+q.join('<br>')+'</blockquote>');continue;}
   if(!ln.trim()){i++;continue;}
   var p=[inline(ln)];i++;
   while(i<lines.length&&lines[i].trim()&&!special(lines[i])){p.push(inline(lines[i]));i++;}
   out.push('<p>'+p.join('<br>')+'</p>');
  }
  return out.join('');
 }

 /* ===== UI helpers ===== */
 function scrollEnd(){var m=el('banggus-ai-messages');m.scrollTop=m.scrollHeight;}
 function setStatus(s){
  var box=el('banggus-ai-status');if(!box)return;
  box.setAttribute('data-s',s);
  box.querySelector('em').textContent=s==='busy'?'Sedang mengetik...':s==='off'?'Dinonaktifkan admin':s==='err'?'Tidak terhubung':'Siap membantu';
 }
 function setQuota(text,pct,cls){
  el('banggus-ai-quota').textContent=text;
  var m=el('banggus-ai-meter');m.style.width=Math.max(0,Math.min(100,pct))+'%';
  if(cls)m.setAttribute('data-s',cls);else m.removeAttribute('data-s');
 }
 function updateQuota(d){
  setQuota(d.vip?'VIP \u00b7 tanpa batas':'Tanpa batas untuk semua user',100,'ok');
  var eb=el('banggus-ai-extend');if(eb)eb.classList.add('hide');
 }
 function setBusy(b){
  el('banggus-ai-send').disabled=b;
  el('banggus-ai-input').disabled=b;
  setStatus(b?'busy':(state.settings&&state.settings.enabled===false?'off':'on'));
 }
 function autoGrow(){var t=el('banggus-ai-input');t.style.height='auto';t.style.height=Math.min(t.scrollHeight,160)+'px';}
 function showAttach(){
  var box=el('banggus-ai-attach');
  if(state.file){el('banggus-ai-file-name').textContent='\ud83d\udcce '+state.file.name+' ('+Math.max(1,Math.round(state.file.size/1024))+' KB)';box.classList.remove('hide');}
  else{el('banggus-ai-file-name').textContent='';box.classList.add('hide');}
 }
 function showImage(){
  var box=el('banggus-ai-img-attach');
  if(state.image){el('banggus-ai-thumb').src=state.image.preview;el('banggus-ai-img-name').textContent=(state.image.name||'Foto');box.classList.remove('hide');}
  else{el('banggus-ai-thumb').removeAttribute('src');el('banggus-ai-img-name').textContent='';box.classList.add('hide');}
 }
 function jpegOf(src,q){
  var c=document.createElement('canvas');c.width=src.width;c.height=src.height;
  var x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(src,0,0);
  return c.toDataURL('image/jpeg',q);
 }
 function imageToPayload(file){
  return new Promise(function(resolve,reject){
   var url=URL.createObjectURL(file),img=new Image();
   img.onload=function(){
    var max=1280,w=img.naturalWidth||1,h=img.naturalHeight||1,s=Math.min(1,max/Math.max(w,h));
    var c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*s));c.height=Math.max(1,Math.round(h*s));
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);
    URL.revokeObjectURL(url);
    var isPng=/png/i.test(file.type)||/\.png$/i.test(file.name||'');
    var out=isPng?c.toDataURL('image/png'):jpegOf(c,0.85);
    if(out.length>3500000)out=jpegOf(c,0.8);
    resolve({name:file.name||'foto',data:out,preview:out});
   };
   img.onerror=function(){URL.revokeObjectURL(url);reject(new Error('Gagal membaca foto. Pastikan formatnya PNG atau JPG.'));};
   img.src=url;
  });
 }
 async function setImage(file){
  if(!file)return;
  if(!/^image\/(png|jpe?g)$/i.test(file.type)&&!/\.(png|jpe?g)$/i.test(file.name||''))return toast('Foto harus berformat PNG atau JPG.');
  if(file.size>15*1024*1024)return toast('Ukuran foto terlalu besar (maksimal 15 MB).');
  try{state.image=await imageToPayload(file);showImage();}catch(e){toast(e.message||'Gagal memproses foto.');}
 }
 var cam={stream:null,facing:'environment'};
 function stopCam(){
  if(cam.stream){cam.stream.getTracks().forEach(function(t){t.stop();});cam.stream=null;}
  var v=el('banggus-ai-video');if(v)v.srcObject=null;
  var box=el('banggus-ai-cam');if(box)box.classList.remove('open');
 }
 async function startCam(){
  if(cam.stream){cam.stream.getTracks().forEach(function(t){t.stop();});cam.stream=null;}
  var v=el('banggus-ai-video');
  cam.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:cam.facing},width:{ideal:1920},height:{ideal:1080}},audio:false});
  v.srcObject=cam.stream;
  try{await v.play();}catch(e){}
 }
 function welcome(){
  var root=el('banggus-ai-messages');root.innerHTML='';
  var w=document.createElement('div');w.className='bai-welcome';
  w.innerHTML='<div class="bai-logo bai-logo-lg">'+LOGO+'</div><h2>Halo, ada yang bisa dibantu?</h2><p>Tanya apa saja, minta dibuatkan teks, atau lampirkan file teks, kirim foto (PNG/JPG), atau ambil foto langsung dari kamera.</p><div class="bai-chips"></div>';
  var chips=w.querySelector('.bai-chips');
  SUGGEST.forEach(function(s){
   var b=document.createElement('button');b.type='button';b.className='bai-chip';b.textContent=s;
   b.onclick=function(){el('banggus-ai-input').value=s;autoGrow();BanggusAI.send();};
   chips.appendChild(b);
  });
  root.appendChild(w);
 }
 function addMsg(role,content,o){
  o=o||{};
  var root=el('banggus-ai-messages');
  var w=root.querySelector('.bai-welcome');if(w)w.remove();
  var row=document.createElement('div');
  row.className='bai-msg bai-'+role+(o.error?' bai-err':'');
  row.setAttribute('data-raw',content);
  if(role==='assistant'){var av=document.createElement('div');av.className='bai-av';av.textContent='B';row.appendChild(av);}
  var body=document.createElement('div');body.className='bai-body';
  var bub=document.createElement('div');bub.className='bai-bubble';
  if(role==='user')bub.textContent=content;else bub.innerHTML=render(content);
  if(o.image){var im=document.createElement('img');im.className='bai-msg-img';im.src=o.image;im.alt='Foto terkirim';bub.insertBefore(im,bub.firstChild);}
  body.appendChild(bub);
  if(o.file&&o.file.url){
   var a=document.createElement('a');a.className='bai-file';a.href=o.file.url;a.download=o.file.name||'banggus.txt';
   a.textContent='\u2b07 Unduh '+(o.file.name||'file');body.appendChild(a);
  }
  var meta=document.createElement('div');meta.className='bai-meta';
  var ts=document.createElement('span');ts.textContent=fmtTime(o.time||Date.now());meta.appendChild(ts);
  if(role==='assistant'&&!o.error){
   var cb=document.createElement('button');cb.type='button';cb.className='bai-copy';cb.setAttribute('data-copy','msg');cb.textContent='Salin';meta.appendChild(cb);
  }
  body.appendChild(meta);row.appendChild(body);root.appendChild(row);scrollEnd();
  return row;
 }
 function typing(on){
  var root=el('banggus-ai-messages'),t=el('banggus-ai-typing');
  if(!on){if(t)t.remove();return;}
  if(t)return;
  var w=root.querySelector('.bai-welcome');if(w)w.remove();
  t=document.createElement('div');t.id='banggus-ai-typing';t.className='bai-msg bai-assistant';
  t.innerHTML='<div class="bai-av">B</div><div class="bai-body"><div class="bai-bubble bai-typing"><i></i><i></i><i></i></div></div>';
  root.appendChild(t);scrollEnd();
 }
 function restore(){
  var saved=loadChat();
  state.msgs=saved;
  state.history=saved.slice(-12).map(function(m){return {role:m.role,content:m.content};});
  var root=el('banggus-ai-messages');root.innerHTML='';
  if(!saved.length){welcome();return;}
  saved.forEach(function(m){addMsg(m.role,m.content,{time:m.t});});
 }

 /* ===== Jaringan ===== */
 async function post(url,data){
  var r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.assign({},auth(),data))});
  var d;try{d=await r.json();}catch(e){throw new Error('Server tidak merespons dengan benar. Coba lagi.');}
  if(!r.ok||d.success===false)throw new Error(d.message||'Permintaan gagal');
  return d;
 }
 async function load(){
  var a=auth();
  if(!a.username||!a.token){setQuota('Login untuk menggunakan',0,'');return;}
  try{
   var r=await fetch('/api/banggus-ai/settings?username='+encodeURIComponent(a.username),{headers:{'X-Token':a.token}});
   var d=await r.json();
   if(!r.ok||!d.success)throw new Error(d.message||'Gagal memuat');
   state.settings=d;
   var sel=el('banggus-ai-model'),want=sel.value||localStorage.getItem(modelKey())||'';
   sel.innerHTML='';
   (d.models||[]).forEach(function(m){var o=document.createElement('option');o.value=m.id;o.textContent=(m.vipOnly?'[VIP] ':'')+m.name+(m.speed?' \u00b7 '+m.speed:'')+(m.locked?' \ud83d\udd12':'');if(m.locked)o.dataset.locked='1';sel.appendChild(o);});
   if(want&&Array.prototype.some.call(sel.options,function(o){return o.value===want;}))sel.value=want;
   var curOpt=sel.options[sel.selectedIndex];
   if(curOpt&&curOpt.dataset.locked){for(var qi=0;qi<sel.options.length;qi++){if(!sel.options[qi].dataset.locked){sel.selectedIndex=qi;break;}}}
   updateQuota(d);
   setStatus(d.enabled===false?'off':'on');
   if(typeof isAdminUser!=='undefined'&&isAdminUser){
    el('banggus-ai-admin-btn').classList.remove('hide');
    var nav=el('nav-banggus-ai-admin');if(nav)nav.classList.remove('hide');
   }
  }catch(e){setQuota('Gagal memuat. Coba lagi.',0,'');setStatus('err');}
 }
 async function loadAdmin(){
  var a=auth();
  try{
   var ar=await fetch('/api/banggus-ai/admin-settings?username='+encodeURIComponent(a.username),{headers:{'X-Token':a.token}});
   var ad=await ar.json();
   if(!ad.success)throw new Error(ad.message||'Gagal');
   state.adminSettings=ad.settings;state.adminLoaded=true;
   el('banggus-ai-enabled').checked=ad.settings.enabled!==false;
   el('banggus-free-level').value=ad.settings.freeLevel||'medium';
   el('banggus-vip-level').value=ad.settings.vipLevel||'high';
   renderAdminModels(ad.settings.models||[]);
  }catch(e){adminNote('Gagal memuat pengaturan admin.',true);}
 }
 function adminNote(text,bad){var n=el('banggus-ai-admin-note');n.textContent=text;n.className=bad?'bad':'';clearTimeout(adminNote.t);adminNote.t=setTimeout(function(){n.textContent='';},4000);}
 function collectModels(){
  return Array.from(el('banggus-ai-model-editor').querySelectorAll('.banggus-model-card')).map(function(card){
   var m={};card.querySelectorAll('[data-field]').forEach(function(x){m[x.dataset.field]=x.type==='checkbox'?x.checked:x.value;});return m;
  });
 }
 function renderAdminModels(models){
  var root=el('banggus-ai-model-editor');root.innerHTML='';
  (models||[]).forEach(function(m,index){
   var card=document.createElement('div');card.className='banggus-model-card';card.dataset.index=String(index);
   function field(label,key,type,value){
    var wrap=document.createElement('label');wrap.textContent=label;
    var input=document.createElement(type==='select'?'select':'input');
    if(type!=='select')input.type=type;
    input.dataset.field=key;
    if(type==='select'){[['low','Rendah'],['medium','Sedang'],['high','Tinggi']].forEach(function(p){var o=document.createElement('option');o.value=p[0];o.textContent=p[1];input.appendChild(o);});}
    input.value=value==null?'':String(value);wrap.appendChild(input);return wrap;
   }
   card.appendChild(field('ID Model','id','text',m.id));
   card.appendChild(field('Nama model','name','text',m.name));
   card.appendChild(field('Provider model','providerModel','text',m.providerModel));
   card.appendChild(field('Level','level','select',m.level||'medium'));
   card.appendChild(field('Kecepatan','speed','text',m.speed||'normal'));
   var flags=document.createElement('div');flags.className='model-flags';
   [['vipOnly','Khusus VIP',!!m.vipOnly],['active','Aktif',m.active!==false]].forEach(function(f){
    var l=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.dataset.field=f[0];c.checked=f[2];l.appendChild(c);l.append(' '+f[1]);flags.appendChild(l);
   });
   var rm=document.createElement('button');rm.type='button';rm.textContent='Hapus';rm.onclick=function(){card.remove();};flags.appendChild(rm);
   card.appendChild(flags);root.appendChild(card);
  });
 }
 function fileToPayload(file){
  return new Promise(function(resolve,reject){
   var reader=new FileReader();
   reader.onload=function(){resolve({name:file.name,type:'text/plain',data:String(reader.result)});};
   reader.onerror=function(){reject(new Error('Gagal membaca file.'));};
   reader.readAsDataURL(file);
  });
 }
 function setNavActive(isAi){
  document.querySelectorAll('[data-nav]').forEach(function(n){
   var cur=(typeof currentView!=='undefined')?currentView:'generator';
   n.classList.toggle('active',isAi?n.dataset.nav==='banggusai':n.dataset.nav===cur);
  });
 }

 window.BanggusAI={
  open:function(){
   var drawer=el('nav-drawer');
   if(drawer&&drawer.classList.contains('open')&&typeof toggleMenu==='function')toggleMenu();
   el('banggus-ai-panel').classList.add('open');
   document.body.style.overflow='hidden';
   setNavActive(true);
   var user=auth().username;
   if(state.restoredFor!==user){state.restoredFor=user;state.adminLoaded=false;restore();}
   load();
   if(window.innerWidth>760)setTimeout(function(){el('banggus-ai-input').focus();},60);
  },
  close:function(){
   el('banggus-ai-panel').classList.remove('open');
   stopCam();
   document.body.style.overflow='';
   setNavActive(false);
  },
  toggle:function(){if(el('banggus-ai-panel').classList.contains('open'))this.close();else this.open();},
  openAdmin:function(){
   if(typeof isAdminUser==='undefined'||!isAdminUser)return;
   this.open();
   var box=el('banggus-ai-admin');
   if(!box.classList.contains('open'))this.toggleAdmin();
  },
  toggleAdmin:function(){
   var box=el('banggus-ai-admin');box.classList.toggle('open');
   if(box.classList.contains('open')&&!state.adminLoaded)loadAdmin();
  },
  addModel:function(){
   var models=collectModels(),id='banggus-model-baru',n=2;
   while(models.some(function(m){return m.id===id;})){id='banggus-model-baru-'+(n++);}
   models.push({id:id,name:'Model AI Baru',providerModel:'standard',level:'medium',speed:'normal',vipOnly:false,active:true});
   renderAdminModels(models);
  },
  clear:function(){
   state.msgs=[];state.history=[];
   try{localStorage.removeItem(chatKey());}catch(e){}
   welcome();
  },
  fileChanged:function(input){
   var f=input.files&&input.files[0];input.value='';
   if(!f)return;
   if(!TEXT_EXT.test(f.name))return toast('Hanya file teks yang didukung (.txt, .md, .csv, .json, .js, .html, .css, .py, .log).');
   if(f.size>2*1024*1024)return toast('Ukuran file maksimal 2 MB.');
   state.file=f;showAttach();
  },
  removeFile:function(){state.file=null;showAttach();},
  removeImage:function(){state.image=null;showImage();},
  photoChanged:function(input){var f=input.files&&input.files[0];input.value='';setImage(f);},
  async openCamera(){
   if(!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia)){el('banggus-ai-cam-fallback').click();return;}
   el('banggus-ai-cam').classList.add('open');
   try{await startCam();}
   catch(e){
    stopCam();
    if(e&&(e.name==='NotAllowedError'||e.name==='SecurityError'))toast('Izin kamera ditolak. Aktifkan izin kamera di browser, lalu coba lagi.');
    else el('banggus-ai-cam-fallback').click();
   }
  },
  async switchCamera(){
   cam.facing=cam.facing==='environment'?'user':'environment';
   try{await startCam();}catch(e){toast('Tidak bisa mengganti kamera.');}
  },
  closeCamera:function(){stopCam();},
  takePhoto:function(){
   var v=el('banggus-ai-video');
   if(!v.videoWidth)return toast('Kamera belum siap, tunggu sebentar.');
   var c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;
   c.getContext('2d').drawImage(v,0,0);
   c.toBlob(function(b){
    stopCam();
    if(!b)return toast('Gagal mengambil foto.');
    setImage(new File([b],'kamera-'+Date.now()+'.jpg',{type:'image/jpeg'}));
   },'image/jpeg',0.92);
  },
  async send(){
   if(state.busy)return;
   var input=el('banggus-ai-input'),message=input.value.trim(),file=state.file,image=state.image;
   if(!message&&!file&&!image)return;
   state.busy=true;
   var shown=message||(file?('Lampiran: '+file.name):'\ud83d\udcf7 Foto');
   addMsg('user',shown+(message&&file?'\n\ud83d\udcce '+file.name:''),{image:image?image.preview:null});
   input.value='';autoGrow();setBusy(true);typing(true);
   try{
    var payload={message:message,model:el('banggus-ai-model').value,history:state.history};
    if(file)payload.file=await fileToPayload(file);
    if(image)payload.image={name:image.name,data:image.data};
    var d=await post('/api/banggus-ai/chat',payload);
    typing(false);
    addMsg('assistant',d.response,{file:d.file});
    var now=Date.now();
    state.msgs.push({role:'user',content:shown,t:now},{role:'assistant',content:d.response,t:now});
    state.history.push({role:'user',content:message||(image?'[Pengguna mengirim foto]':'Periksa lampiran')},{role:'assistant',content:d.response});
    state.history=state.history.slice(-12);
    saveChat();
    try{localStorage.setItem(modelKey(),el('banggus-ai-model').value);}catch(e){}
    BanggusAI.removeFile();BanggusAI.removeImage();
    await load();
   }catch(e){
    typing(false);addMsg('assistant',e.message||'Terjadi kesalahan.',{error:true});
   }finally{
    state.busy=false;setBusy(false);
    if(window.innerWidth>760)input.focus();
   }
  },
  async extend(){
   try{
    var d=await post('/api/banggus-ai/extend',{});
    addMsg('assistant',d.message||'Akses AI diperpanjang.');
    if(d.quotaInfo&&typeof updateQuotaDisplay==='function'){try{updateQuotaDisplay(d.quotaInfo);}catch(e){}}
    await load();
   }catch(e){addMsg('assistant',e.message||'Gagal memperpanjang.',{error:true});}
  },
  async saveAdmin(){
   try{
    var cur=Object.assign({},state.adminSettings||{});
    cur.enabled=el('banggus-ai-enabled').checked;
    cur.freeLevel=el('banggus-free-level').value;cur.vipLevel=el('banggus-vip-level').value;
    cur.models=collectModels();
    if(!cur.models.length)throw new Error('Minimal harus ada satu model AI.');
    var ids=cur.models.map(function(m){return String(m.id||'').trim();});
    if(ids.some(function(id,i){return !id||ids.indexOf(id)!==i;}))throw new Error('ID model wajib diisi dan tidak boleh duplikat.');
    if(cur.models.some(function(m){return !String(m.name||'').trim()||!String(m.providerModel||'').trim();}))throw new Error('Nama dan provider model wajib diisi.');
    var d=await post('/api/banggus-ai/admin-settings',{settings:cur});
    state.adminSettings=d.settings;adminNote('Pengaturan tersimpan.');await load();
   }catch(e){adminNote('Gagal: '+e.message,true);}
  }
 };

 el('banggus-ai-model').addEventListener('change',function(){
  var o=this.options[this.selectedIndex];
  if(o&&o.dataset.locked){
   toast('Model [VIP] ini khusus user VIP. Beli VIP untuk memakainya.');
   for(var i=0;i<this.options.length;i++){if(!this.options[i].dataset.locked){this.selectedIndex=i;break;}}
  }
 });
 var inp=el('banggus-ai-input');
 inp.addEventListener('input',autoGrow);
 inp.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();BanggusAI.send();}});
 el('banggus-ai-messages').addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('[data-copy]');if(!b)return;
  var t='';
  if(b.dataset.copy==='code'){var pre=b.closest('.bai-code').querySelector('pre');t=pre?pre.textContent:'';}
  else{var msg=b.closest('.bai-msg');t=msg?(msg.getAttribute('data-raw')||''):'';}
  copyText(t,b);
 });
 el('banggus-ai-panel').addEventListener('mousedown',function(e){if(e.target===this&&window.innerWidth>=760)BanggusAI.close();});
 document.addEventListener('keydown',function(e){if(e.key==='Escape'&&el('banggus-ai-panel').classList.contains('open'))BanggusAI.close();});
})();
</script>`;

const htmlTemplate = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>AM PREMIUM • BANGGUS</title>
<script src="https://cdn.tailwindcss.com"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root {
    --bg-0: #0a0a0f; --bg-1: #12121a; --bg-2: #1a1a24;
    --line: #26262f; --line-2: #33333f;
    --text-0: #f0f0f5; --text-1: #a8a8b8; --text-2: #6c6c7c;
    --accent: #3b7de6; --accent-2: #2f6cc7; --accent-soft: rgba(59,125,230,0.12);
    --ok: #4ade80; --ok-soft: rgba(74,222,128,0.12);
    --warn: #fbbf24; --warn-soft: rgba(251,191,36,0.12);
    --err: #f87171; --err-soft: rgba(248,113,113,0.12);
    --info: #60a5fa; --info-soft: rgba(96,165,250,0.12);
  }
  * { -webkit-tap-highlight-color: transparent; box-sizing: border-box; }
  html, body { width:100%; max-width:100%; overflow-x:hidden; margin:0; padding:0; background:var(--bg-0); color:var(--text-0); font-family:'Inter',system-ui,sans-serif; font-size:14px; line-height:1.5; -webkit-font-smoothing:antialiased; }
  body { background-image: linear-gradient(rgba(59,125,230,0.015) 1px, transparent 1px), linear-gradient(90deg, rgba(59,125,230,0.015) 1px, transparent 1px); background-size: 32px 32px; min-height:100vh; }
  .mono { font-family:'IBM Plex Mono','Courier New',monospace; }
  .display-font { font-family:'Inter',system-ui,sans-serif; letter-spacing:-0.02em; }
  .app-shell { width:100%; max-width:520px; margin:0 auto; min-height:100vh; display:flex; flex-direction:column; padding:12px; position:relative; }
  .card { background:var(--bg-1); border:1px solid var(--line); border-radius:14px; padding:16px; position:relative; }
  .card-elevated { background:linear-gradient(180deg,var(--bg-2) 0%,var(--bg-1) 100%); border:1px solid var(--line-2); border-radius:14px; padding:16px; }
  .topbar { display:flex; align-items:center; justify-content:space-between; padding:4px 0 16px 0; }
  .brand-mark { width:36px; height:36px; border-radius:10px; background:linear-gradient(135deg,var(--accent),var(--accent-2)); display:flex; align-items:center; justify-content:center; font-weight:900; font-size:18px; color:white; box-shadow:0 4px 14px rgba(109,92,230,0.35); overflow:hidden; }
  .brand-text { font-family:'Inter',system-ui,sans-serif; font-weight:700; font-size:15px; letter-spacing:-0.01em; }
  .brand-sub { font-size:10px; color:var(--text-2); letter-spacing:0.08em; text-transform:uppercase; font-weight:600; margin-top:1px; }
  .inp { width:100%; padding:11px 14px; background:var(--bg-0); border:1px solid var(--line-2); border-radius:10px; color:var(--text-0); font-size:13px; font-family:inherit; outline:none; transition:border-color 0.15s, box-shadow 0.15s; }
  .inp:focus { border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft); }
  .inp::placeholder { color:var(--text-2); }
  .inp.mono { font-family:'IBM Plex Mono',monospace; font-size:12.5px; }
  .pw-wrap { position:relative; }
  .pw-wrap .inp { padding-right:44px; }
  .pw-toggle { position:absolute; top:50%; right:6px; transform:translateY(-50%); width:34px; height:34px; display:flex; align-items:center; justify-content:center; background:transparent; border:none; border-radius:8px; color:var(--text-2); cursor:pointer; padding:0; }
  .pw-toggle:hover { color:var(--text-0); }
  .pw-toggle:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .pw-toggle[aria-pressed="true"] { color:var(--accent); }
  label.field-label { display:block; font-size:11px; font-weight:600; color:var(--text-1); text-transform:uppercase; letter-spacing:0.06em; margin-bottom:6px; }
  .btn { display:inline-flex; align-items:center; justify-content:center; gap:7px; padding:11px 16px; border-radius:10px; font-size:13px; font-weight:600; font-family:inherit; border:none; cursor:pointer; transition:transform 0.1s, box-shadow 0.15s, background 0.15s, border-color 0.15s; width:100%; color:white; background:var(--accent); }
  .btn:hover:not(:disabled) { background:var(--accent-2); }
  .btn:active:not(:disabled) { transform:translateY(1px); }
  .btn:disabled { opacity:0.5; cursor:not-allowed; }
  .btn-ghost { background:var(--bg-2); color:var(--text-0); border:1px solid var(--line-2); }
  .btn-ghost:hover:not(:disabled) { background:var(--line); border-color:var(--line-2); }
  .btn-sm { padding:7px 12px; font-size:12px; width:auto; border-radius:8px; }
  .btn-xs { padding:5px 10px; font-size:11px; width:auto; border-radius:6px; font-weight:600; }
  .btn-ok { background:var(--ok); color:#032a17; }
  .btn-ok:hover:not(:disabled) { background:#3ecf70; }
  .btn-err { background:var(--err); color:white; }
  .btn-err:hover:not(:disabled) { background:#e85c5c; }
  .btn-warn { background:var(--warn); color:#3a2800; }
  .btn-warn:hover:not(:disabled) { background:#e6ac1e; }
  .btn-info { background:var(--info); }
  .btn-info:hover:not(:disabled) { background:#4a90e2; }
  .badge { display:inline-flex; align-items:center; gap:5px; padding:3px 8px; border-radius:6px; font-size:10.5px; font-weight:600; letter-spacing:0.02em; }
  .badge-ok { background:var(--ok-soft); color:var(--ok); border:1px solid rgba(74,222,128,0.25); }
  .badge-err { background:var(--err-soft); color:var(--err); border:1px solid rgba(248,113,113,0.25); }
  .badge-warn { background:var(--warn-soft); color:var(--warn); border:1px solid rgba(251,191,36,0.25); }
  .badge-info { background:var(--info-soft); color:var(--info); border:1px solid rgba(96,165,250,0.25); }
  .badge-accent { background:var(--accent-soft); color:var(--accent); border:1px solid rgba(59,125,230,0.25); }
  .badge-muted { background:var(--bg-2); color:var(--text-1); border:1px solid var(--line-2); }
  #nav-drawer { position:fixed; top:0; bottom:0; right:0; width:86%; max-width:340px; background:var(--bg-1); border-left:1px solid var(--line-2); z-index:50; transform:translateX(105%); transition:transform 0.25s cubic-bezier(0.32,0.72,0,1); display:flex; flex-direction:column; padding:16px; overflow-y:auto; }
  #nav-drawer.open { transform:translateX(0); }
  .nav-link { display:flex; align-items:center; gap:10px; width:100%; padding:10px 12px; border-radius:9px; background:transparent; color:var(--text-1); font-size:13px; font-weight:500; border:1px solid transparent; cursor:pointer; text-align:left; font-family:inherit; transition:background 0.12s, color 0.12s, border-color 0.12s; }
  .nav-link:hover { background:var(--bg-2); color:var(--text-0); }
  .nav-link.active { background:var(--accent-soft); color:var(--accent); border-color:rgba(59,125,230,0.3); font-weight:600; }
  .nav-link.orders-nav.active { background:rgba(96,165,250,0.12); color:#7dd3fc; border-color:rgba(96,165,250,0.3); }
  .nav-section-label { font-size:10px; font-weight:700; color:var(--text-2); text-transform:uppercase; letter-spacing:0.1em; padding:14px 12px 6px 12px; }
  .stat { background:var(--bg-2); border:1px solid var(--line-2); border-radius:10px; padding:11px 13px; display:flex; align-items:center; justify-content:space-between; }
  .stat-label { font-size:10px; color:var(--text-2); text-transform:uppercase; letter-spacing:0.06em; font-weight:700; }
  .stat-value { font-family:'IBM Plex Mono',monospace; font-weight:700; font-size:15px; margin-top:2px; color:var(--text-0); }
  .divider { height:1px; background:var(--line); margin:14px 0; }
  .section-head { display:flex; align-items:center; gap:7px; font-size:11px; font-weight:700; color:var(--text-1); text-transform:uppercase; letter-spacing:0.08em; margin-bottom:9px; }
  .toast { position:fixed; top:14px; left:50%; transform:translateX(-50%) translateY(-140%); padding:11px 16px; border-radius:10px; font-size:12.5px; font-weight:600; z-index:9999; transition:transform 0.28s cubic-bezier(0.32,0.72,0,1); display:flex; align-items:center; gap:8px; max-width:calc(100vw - 28px); box-shadow:0 10px 40px rgba(0,0,0,0.6); }
  .toast.show { transform:translateX(-50%) translateY(0); }
  .toast-success { background:#1a3a26; color:#a7f3c8; border:1px solid #2d5f3f; }
  .toast-error { background:#3a1a1f; color:#fecaca; border:1px solid #5f2d33; }
  .toast-info { background:#1f1a3a; color:#ddd6fe; border:1px solid #3d2f5f; }
  .toast-order { background:#0a2a3a; color:#bae6fd; border:1px solid #0a4a5f; }
  .prog { height:6px; background:var(--bg-0); border-radius:999px; overflow:hidden; }
  .prog-fill { height:100%; background:var(--accent); border-radius:999px; transition:width 0.25s; width:0%; }
  .dropzone { border:1.5px dashed var(--line-2); border-radius:10px; padding:20px 12px; text-align:center; cursor:pointer; transition:border-color 0.15s, background 0.15s; }
  .dropzone:hover, .dropzone.dragover { border-color:var(--accent); background:var(--accent-soft); }
  .chat-wrap { height:82vh; height:82dvh; min-height:520px; max-height:1000px; background:var(--bg-0); border:1px solid var(--line-2); border-radius:12px; display:flex; flex-direction:column; overflow:hidden; }
  body.chat-wide .app-shell { max-width:1100px; }
  .chat-stream { flex:1; overflow-y:auto; padding:16px; display:flex; flex-direction:column; gap:12px; }
  .chat-msg { max-width:88%; padding:8px 12px; border-radius:12px; font-size:12.5px; line-height:1.45; word-wrap:break-word; overflow-wrap:anywhere; animation:fadeUp 0.25s; }
  @keyframes fadeUp { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
  .chat-msg-them { align-self:flex-start; background:var(--bg-2); border:1px solid var(--line-2); border-bottom-left-radius:3px; }
  .chat-msg-me { align-self:flex-end; background:var(--accent); color:white; border-bottom-right-radius:3px; }
  .chat-msg-header { font-size:10.5px; font-weight:700; opacity:0.9; margin-bottom:3px; display:flex; align-items:center; gap:5px; flex-wrap:wrap; }
  .chat-user-avatar { width:25px; height:25px; border-radius:50%; object-fit:cover; flex:0 0 25px; background:var(--bg-0); border:1px solid var(--line-2); display:inline-flex; align-items:center; justify-content:center; font-size:10px; font-weight:800; overflow:hidden; }
  .chat-user-avatar img { width:100%; height:100%; object-fit:cover; display:block; }
  .chat-role-badge { display:inline-flex; align-items:center; padding:2px 5px; border-radius:999px; font-size:8.5px; font-weight:800; letter-spacing:.03em; border:1px solid var(--line-2); }
  .chat-role-vip { color:var(--warn); background:var(--warn-soft); border-color:rgba(251,191,36,.3); }
  .chat-role-user { color:var(--text-2); background:var(--bg-0); }
  .chat-edit-mark { font-size:9px; opacity:.6; margin-left:3px; }
  .chat-action-menu { position:fixed; z-index:10000; min-width:150px; background:var(--bg-1); border:1px solid var(--line-2); border-radius:12px; padding:6px; box-shadow:0 15px 45px rgba(0,0,0,.45); }
  .chat-action-menu button { width:100%; border:0; background:transparent; color:var(--text-0); text-align:left; padding:9px 10px; border-radius:8px; font-family:inherit; font-size:12px; cursor:pointer; }
  .chat-action-menu button:hover { background:var(--bg-2); }
  .profile-avatar-wrap { display:flex; align-items:center; gap:12px; padding:12px; background:var(--bg-2); border:1px solid var(--line-2); border-radius:12px; }
  .profile-avatar { width:64px; height:64px; border-radius:50%; object-fit:cover; background:var(--bg-0); border:2px solid var(--accent); display:flex; align-items:center; justify-content:center; font-size:23px; font-weight:900; overflow:hidden; flex:0 0 64px; }
  .profile-avatar img { width:100%; height:100%; object-fit:cover; display:block; }
  .theme-color-row { display:flex; align-items:center; gap:10px; }
  .theme-color-row input[type=color] { width:48px; height:38px; padding:3px; border:1px solid var(--line-2); border-radius:9px; background:var(--bg-0); cursor:pointer; }
  .referral-card { background:var(--bg-2); border:1px solid var(--line-2); border-radius:12px; padding:12px; }
  .chat-time { font-size:9.5px; opacity:0.6; margin-top:4px; }
  .chat-input-bar { display:flex; gap:10px; padding:12px; border-top:1px solid var(--line-2); background:var(--bg-1); }
  .chat-input-bar input { flex:1; font-size:13px; padding:11px 13px; }
  .chat-input-bar button { width:42px; height:42px; border-radius:11px; background:var(--accent); border:none; color:white; cursor:pointer; display:flex; align-items:center; justify-content:center; transition:background 0.15s; flex-shrink:0; }
  .chat-input-bar button:hover { background:var(--accent-2); }
  .chat-reacts { display:flex; flex-wrap:wrap; gap:5px; margin-top:7px; }
  .react-chip { display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:999px; border:1px solid rgba(127,127,127,0.35); background:rgba(127,127,127,0.16); color:inherit; font-size:11px; font-family:inherit; cursor:pointer; line-height:1.4; }
  .react-chip:hover { background:rgba(127,127,127,0.3); }
  .react-chip.mine { border-color:currentColor; background:rgba(127,127,127,0.34); font-weight:700; }
  .react-chip.react-add { opacity:0.7; }
  .react-picker { display:flex; flex-wrap:wrap; gap:4px; margin-top:6px; padding:6px; border-radius:12px; background:var(--bg-0); border:1px solid var(--line-2); width:fit-content; }
  .react-pick { font-size:20px; padding:4px 7px; border-radius:9px; border:none; background:transparent; cursor:pointer; line-height:1.2; }
  .react-pick:hover { background:var(--bg-2); transform:scale(1.15); }
  .react-more { font-size:11px; padding:4px 9px; border-radius:9px; border:1px solid var(--line-2); background:transparent; color:var(--text-1); cursor:pointer; align-self:center; }
  .react-ext { margin-top:4px; padding:6px; border-radius:12px; background:var(--bg-0); border:1px solid var(--line-2); max-width:292px; }
  .react-tabs { display:flex; gap:4px; margin-bottom:6px; flex-wrap:wrap; }
  .react-tab { font-size:11px; padding:3px 9px; border-radius:999px; border:1px solid var(--line-2); background:transparent; color:var(--text-1); cursor:pointer; }
  .react-tab.active { background:var(--bg-2); font-weight:700; }
  .react-grid { display:flex; flex-wrap:wrap; gap:2px; max-height:168px; overflow-y:auto; }
  .chat-msg-poll { align-self:stretch; max-width:100%; background:var(--bg-2); border:1px solid var(--accent); color:var(--text-0); border-bottom-left-radius:14px; }
  .poll-title { font-size:13.5px; font-weight:800; margin:2px 0 4px; }
  .poll-meta { font-size:10.5px; color:var(--text-2); margin-top:6px; }
  .poll-opt { position:relative; display:flex; align-items:center; justify-content:space-between; gap:10px; width:100%; margin-top:7px; padding:8px 11px; border-radius:10px; border:1px solid var(--line-2); background:var(--bg-0); color:var(--text-0); font-family:inherit; font-size:12.5px; text-align:left; cursor:pointer; overflow:hidden; }
  .poll-opt:hover:not(:disabled) { border-color:var(--accent); }
  .poll-opt.chosen { border-color:var(--accent); font-weight:700; }
  .poll-opt:disabled { cursor:default; opacity:0.85; }
  .poll-fill { position:absolute; left:0; top:0; bottom:0; background:var(--accent-soft); transition:width 0.3s; z-index:0; }
  .poll-opt-text, .poll-opt-count { position:relative; z-index:1; }
  .poll-opt-count { font-size:10.5px; color:var(--text-1); white-space:nowrap; flex-shrink:0; }
  .poll-admin-btn { margin-top:9px; padding:6px 12px; border-radius:8px; border:1px solid var(--line-2); background:var(--bg-0); color:var(--text-1); font-size:11.5px; font-family:inherit; cursor:pointer; }
  .poll-form { display:flex; flex-direction:column; gap:8px; padding:12px; background:var(--bg-2); border:1px solid var(--line-2); border-radius:12px; }
  .opt-row { display:flex; align-items:center; justify-content:space-between; padding:11px 13px; background:var(--bg-2); border:1px solid var(--line-2); border-radius:10px; cursor:pointer; margin-bottom:7px; transition:border-color 0.15s, background 0.15s; }
  .opt-row:hover { border-color:var(--line); background:var(--line); }
  .opt-row.selected { border-color:var(--accent); background:var(--accent-soft); }
  .countdown-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
  .countdown-cell { background:var(--bg-0); border:1px solid var(--line-2); border-radius:8px; padding:8px 4px; text-align:center; }
  .countdown-num { font-family:'IBM Plex Mono',monospace; font-size:18px; font-weight:800; color:var(--err); line-height:1; }
  .countdown-lbl { font-size:9px; color:var(--text-2); text-transform:uppercase; font-weight:700; margin-top:3px; letter-spacing:0.06em; }
  .shop-item { background:var(--bg-2); border:1px solid var(--line-2); border-radius:12px; padding:14px; transition:border-color 0.15s, transform 0.15s; }
  .shop-item:hover { border-color:var(--warn); transform:translateY(-1px); }
  .online-pill { display:inline-flex; align-items:center; gap:6px; padding:4px 10px; background:var(--ok-soft); border:1px solid rgba(74,222,128,0.3); border-radius:999px; font-size:11px; font-weight:600; color:var(--ok); }
  .online-dot { width:6px; height:6px; border-radius:50%; background:var(--ok); box-shadow:0 0 6px var(--ok); animation:pulse 1.8s ease-in-out infinite; }
  @keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:0.4; } }
  .hist-item { background:var(--bg-2); border:1px solid var(--line-2); border-radius:10px; padding:12px; }
  .hist-item-order-id { font-family:'IBM Plex Mono',monospace; font-size:11px; font-weight:700; color:var(--info); background:var(--info-soft); padding:2px 7px; border-radius:5px; display:inline-block; }
  .link-line { font-family:'IBM Plex Mono',monospace; font-size:11px; word-break:break-all; color:var(--text-1); background:var(--bg-0); border:1px solid var(--line-2); border-radius:7px; padding:8px 10px; cursor:pointer; transition:border-color 0.15s, background 0.15s; }
  .link-line:hover { border-color:var(--accent); background:var(--accent-soft); }
  @media (max-width:480px) { .app-shell { padding:10px; } .card, .card-elevated { padding:13px; } .chat-wrap { height:80vh; height:80dvh; min-height:460px; } .chat-msg { max-width:94%; } }
  ::-webkit-scrollbar { width:5px; height:5px; }
  ::-webkit-scrollbar-track { background:transparent; }
  ::-webkit-scrollbar-thumb { background:var(--line-2); border-radius:999px; }
  ::-webkit-scrollbar-thumb:hover { background:var(--text-2); }
  .hide { display:none !important; }

  @keyframes shake {
    0%, 100% { transform: translateX(0); }
    25% { transform: translateX(-5px); }
    50% { transform: translateX(5px); }
    75% { transform: translateX(-5px); }
  }
  .shake-error { animation: shake 0.4s cubic-bezier(0.36, 0.07, 0.19, 0.97) both; border-color: var(--err) !important; }
  .auth-tab-content { animation: fadeInScale 0.3s ease-out forwards; }
  @keyframes fadeInScale {
    from { opacity: 0; transform: scale(0.95) translateY(5px); }
    to { opacity: 1; transform: scale(1) translateY(0); }
  }
  .btn-loading { position: relative; color: transparent !important; pointer-events: none; }
  .btn-loading::after {
    content: '';
    position: absolute;
    width: 18px;
    height: 18px;
    top: 50%;
    left: 50%;
    margin-top: -9px;
    margin-left: -9px;
    border: 2px solid rgba(255,255,255,0.3);
    border-radius: 50%;
    border-top-color: white;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .nav-link.hd-nav.active { background:rgba(34,211,238,0.12); color:#67e8f9; border-color:rgba(34,211,238,0.3); }
  .btn-hd { background:linear-gradient(135deg,#06b6d4,#3b82f6); color:white; }
  .btn-hd:hover:not(:disabled) { filter:brightness(1.1); }
  .hd-compare { position:relative; width:100%; overflow:hidden; border-radius:10px; background:var(--bg-0); border:1px solid var(--line-2); user-select:none; -webkit-user-select:none; touch-action:pan-y; }
  .hd-compare img { display:block; width:100%; height:auto; }
  .hd-before-layer { position:absolute; top:0; left:0; width:100%; height:100%; clip-path:inset(0 50% 0 0); }
  .hd-before-layer img { width:100%; height:100%; object-fit:fill; }
  .hd-slider-line { position:absolute; top:0; bottom:0; left:50%; width:2px; background:white; box-shadow:0 0 6px rgba(0,0,0,0.6); pointer-events:none; }
  .hd-slider-knob { position:absolute; top:50%; left:50%; width:30px; height:30px; margin:-15px 0 0 -15px; border-radius:50%; background:white; color:#0f172a; display:flex; align-items:center; justify-content:center; font-size:12px; font-weight:800; box-shadow:0 2px 8px rgba(0,0,0,0.5); }
  .hd-range { position:absolute; top:0; left:0; width:100%; height:100%; margin:0; opacity:0; cursor:ew-resize; }
  .hd-tag { position:absolute; top:8px; padding:3px 8px; border-radius:6px; background:rgba(0,0,0,0.6); color:white; font-size:10px; font-weight:700; pointer-events:none; }
  
  .notif-toggle { display:inline-flex; align-items:center; gap:8px; padding:6px 12px; background:var(--bg-2); border:1px solid var(--line-2); border-radius:8px; font-size:11px; font-weight:600; color:var(--text-1); cursor:pointer; transition:all 0.15s; }
  .notif-toggle:hover { border-color:var(--accent); background:var(--accent-soft); }
  .notif-toggle.active { background:var(--ok-soft); border-color:rgba(74,222,128,0.3); color:var(--ok); }
  .notif-toggle.blocked { background:var(--err-soft); border-color:rgba(248,113,113,0.3); color:var(--err); }
  .notif-toggle svg { width:14px; height:14px; }

  /* ============================================================
     Tema: gelap netral, satu warna aksen, tanpa dekorasi berlebih
     ============================================================ */
  :root {
    --bg-0: #0e1013; --bg-1: #15181d; --bg-2: #1b1f26;
    --line: #232832; --line-2: #2d333f;
    --text-0: #e8ebf0; --text-1: #a4acba; --text-2: #727b8a;
    --accent: #3b7de6; --accent-2: #2f6cc7; --accent-soft: rgba(59,125,230,0.14);
    --ok: #4cbf8b; --ok-soft: rgba(76,191,139,0.12);
    --warn: #e0a63c; --warn-soft: rgba(224,166,60,0.12);
    --err: #e8686a; --err-soft: rgba(232,104,106,0.12);
    --info: #5aa6e0; --info-soft: rgba(90,166,224,0.12);
  }
  html, body { font-family:'Inter',system-ui,-apple-system,'Segoe UI',sans-serif; font-size:14px; font-weight:400; line-height:1.55; }
  body { background:var(--bg-0); background-image:none; }
  b, strong { font-weight:600; }
  .display-font, .brand-text, .section-head, .stat-label, .nav-section-label, .btn, .badge, .field-label, .poll-title, .toast, .brand-sub { font-family:'Inter',system-ui,sans-serif; }

  .app-shell { padding:16px 14px 28px; }
  .topbar { padding:2px 0 18px; }
  .brand-mark { width:34px; height:34px; border-radius:8px; background:var(--accent); box-shadow:none; }
  .brand-mark svg { stroke:#fff; }
  .brand-text { font-size:15px; font-weight:600; letter-spacing:0; color:var(--text-0); text-shadow:none; }
  .brand-sub { font-size:11px; font-weight:400; letter-spacing:0; text-transform:none; color:var(--text-2); }
  .display-font { font-size:22px !important; font-weight:600; letter-spacing:-0.01em; color:var(--text-0) !important; text-shadow:none; }

  .card, .card-elevated { background:var(--bg-1); border:1px solid var(--line); border-radius:12px; box-shadow:none; animation:none; padding:18px; }
  .card-elevated { background:var(--bg-1); border-color:var(--line-2); }

  .inp { background:var(--bg-0); border:1px solid var(--line-2); border-radius:8px; font-weight:400; padding:10px 12px; }
  .inp:focus { border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft); }
  .inp.mono { font-weight:400; }
  label.field-label { color:var(--text-1); font-size:12px; font-weight:500; text-transform:none; letter-spacing:0; margin-bottom:6px; }

  .btn { background:var(--accent); color:#fff; border:1px solid transparent; border-radius:8px; box-shadow:none; text-transform:none; font-size:13px; font-weight:500; letter-spacing:0; padding:10px 16px; transition:background 0.15s, border-color 0.15s; }
  .btn:hover:not(:disabled) { background:var(--accent-2); transform:none; box-shadow:none; }
  .btn:active:not(:disabled) { transform:none; box-shadow:none; background:var(--accent-2); }
  .btn:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  .btn-ghost { background:transparent; color:var(--text-0); border:1px solid var(--line-2); }
  .btn-ghost:hover:not(:disabled) { background:var(--bg-2); border-color:var(--line-2); }
  .btn-ok { background:var(--ok); color:#07241a; }
  .btn-ok:hover:not(:disabled) { background:#43ae7d; }
  .btn-err { background:var(--err); color:#fff; text-shadow:none; }
  .btn-err:hover:not(:disabled) { background:#d65b5d; }
  .btn-info { background:var(--info); color:#07202f; }
  .btn-info:hover:not(:disabled) { background:#4c96cd; }
  .btn-warn { background:var(--warn); color:#2b1d00; }
  .btn-warn:hover:not(:disabled) { background:#cc9534; }
  .btn-hd { background:#1c8da8; color:#fff; text-shadow:none; }
  .btn-hd:hover:not(:disabled) { background:#177b93; filter:none; }
  .btn-sm { font-size:12.5px; padding:7px 12px; }
  .btn-xs { font-size:11.5px; box-shadow:none; border-width:1px; padding:5px 10px; }
  .btn-loading::after { border-color:rgba(255,255,255,0.3); border-top-color:#fff; }
  .user-filter-btn[style*="var(--accent)"] { color:#fff !important; }

  .badge { border-radius:6px; box-shadow:none; font-size:11px; font-weight:500; letter-spacing:0; }
  .badge-ok { background:var(--ok-soft); color:var(--ok); border:1px solid rgba(76,191,139,0.25); }
  .badge-err { background:var(--err-soft); color:var(--err); border:1px solid rgba(232,104,106,0.25); }
  .badge-warn { background:var(--warn-soft); color:var(--warn); border:1px solid rgba(224,166,60,0.25); }
  .badge-info { background:var(--info-soft); color:var(--info); border:1px solid rgba(90,166,224,0.25); }
  .badge-accent { background:var(--accent-soft); color:var(--accent); border:1px solid rgba(59,125,230,0.3); }
  .badge-muted { background:var(--bg-2); color:var(--text-1); border:1px solid var(--line-2); }
  .online-pill { background:var(--ok-soft); color:var(--ok); border:1px solid rgba(76,191,139,0.3); box-shadow:none; font-family:inherit; font-size:11.5px; font-weight:500; letter-spacing:0; }
  .online-pill .online-dot, .online-dot { background:var(--ok); box-shadow:none; animation:none; }

  #nav-drawer { background:var(--bg-1); border-left:1px solid var(--line-2); box-shadow:none; }
  .nav-link { color:var(--text-1); border:1px solid transparent; border-radius:8px; font-family:inherit; font-size:13px; font-weight:500; letter-spacing:0; }
  .nav-link:hover { background:var(--bg-2); color:var(--text-0); border-color:transparent; transform:none; }
  .nav-link.active { background:var(--accent-soft); color:var(--accent); border-color:transparent; box-shadow:none; font-weight:600; }
  .nav-link.orders-nav.active { background:var(--info-soft); color:var(--info); }
  .nav-link.hd-nav.active { background:rgba(28,141,168,0.14); color:#4fb8d0; }
  .nav-section-label { color:var(--text-2); font-size:10.5px; font-weight:600; letter-spacing:0.08em; }

  .stat { background:var(--bg-2); border:1px solid var(--line-2); border-radius:10px; box-shadow:none; }
  .stat-label { color:var(--text-2); font-size:11px; font-weight:500; text-transform:none; letter-spacing:0; }
  .stat-value { font-family:'IBM Plex Mono',ui-monospace,monospace; font-weight:600; letter-spacing:0; font-size:15px; }
  .divider { height:1px; background:var(--line); border-top:none; }
  .section-head { color:var(--text-1); font-size:12px; font-weight:600; text-transform:none; letter-spacing:0; text-shadow:none; }

  .toast { border-radius:10px; box-shadow:0 8px 24px rgba(0,0,0,0.35); font-size:13px; font-weight:500; }
  .toast-success { background:#15261f; color:#b6e8d0; border:1px solid #28523f !important; }
  .toast-error { background:#2a1719; color:#f4c3c4; border:1px solid #5a2c2f !important; text-shadow:none; }
  .toast-info { background:#151d2b; color:#c3d6f4; border:1px solid #2a3f63 !important; }
  .toast-order { background:#11222c; color:#bfe0f2; border:1px solid #26495c !important; }

  .prog { height:6px; background:var(--bg-0); border:none; border-radius:999px; }
  .prog-fill { background:var(--accent); }
  .dropzone, #hd-dropzone { border:1.5px dashed var(--line-2) !important; border-radius:10px; }
  .dropzone:hover, .dropzone.dragover { background:var(--accent-soft); border-color:var(--accent) !important; }

  .chat-wrap { background:var(--bg-0); border:1px solid var(--line-2); border-radius:12px; box-shadow:none; }
  .chat-msg { border:1px solid transparent; box-shadow:none; font-size:13px; }
  .chat-msg-them { background:var(--bg-2); color:var(--text-0); border-color:var(--line-2); border-radius:12px 12px 12px 4px; }
  .chat-msg-them .chat-msg-header, .chat-msg-them .chat-time { color:var(--text-1); }
  .chat-msg-me { background:var(--accent); color:#fff; border-radius:12px 12px 4px 12px; }
  .chat-msg-poll { background:var(--bg-2); color:var(--text-0); border:1px solid var(--line-2); border-radius:12px; }
  .chat-msg-header { font-family:inherit; letter-spacing:0; font-weight:600; font-size:11.5px; }
  .chat-input-bar { background:var(--bg-1); border-top:1px solid var(--line-2); }
  .chat-input-bar button { background:var(--accent); border:none; box-shadow:none; color:#fff; border-radius:8px; }
  .chat-input-bar button:hover { background:var(--accent-2); }
  .react-chip { border:1px solid rgba(127,127,127,0.35); background:rgba(127,127,127,0.14); color:inherit; box-shadow:none; }
  .chat-msg-them .react-chip { background:rgba(127,127,127,0.14); color:var(--text-0); }
  .react-chip.mine { background:rgba(127,127,127,0.3); color:inherit; }
  .react-picker { background:var(--bg-0); border:1px solid var(--line-2); box-shadow:none; }
  .poll-opt { border:1px solid var(--line-2); background:var(--bg-0); box-shadow:none; }
  .poll-opt.chosen { border-color:var(--accent); }
  .poll-fill { background:var(--accent-soft); }
  .poll-form { border:1px solid var(--line-2); box-shadow:none; }
  .poll-admin-btn { border:1px solid var(--line-2); background:var(--bg-0); color:var(--text-1); box-shadow:none; }

  .opt-row, .hist-item, .shop-item { border:1px solid var(--line-2); border-radius:10px; box-shadow:none; }
  .opt-row:hover { background:var(--bg-2); border-color:var(--line-2); transform:none; }
  .opt-row.selected { border-color:var(--accent); background:var(--accent-soft); box-shadow:none; }
  .shop-item:hover { border-color:var(--accent); transform:none; box-shadow:none; }
  .hist-item-order-id { background:var(--info-soft); color:var(--info); border:none; }
  .link-line { border:1px solid var(--line-2); background:var(--bg-0); }
  .countdown-cell { border:1px solid var(--line-2); box-shadow:none; }
  .countdown-num { font-family:'IBM Plex Mono',ui-monospace,monospace; font-weight:600; font-size:18px; }
  .hd-compare { border:1px solid var(--line-2); box-shadow:none; }
  .hd-tag { border:none; font-family:inherit; font-weight:500; letter-spacing:0; }
  .notif-toggle { border:1px solid var(--line-2); box-shadow:none; font-family:inherit; font-weight:500; letter-spacing:0; font-size:12px; color:var(--text-1); }
  .notif-toggle.active { background:var(--ok-soft); color:var(--ok); }
  .notif-toggle.blocked { background:var(--err-soft); color:var(--err); }
  #tab-indicator { background:var(--accent) !important; border:none; box-shadow:none; }
  #tab-login-btn, #tab-reg-btn { font-family:inherit !important; letter-spacing:0; font-weight:500 !important; font-size:13px !important; }
  #auth-view [style*="border:1px solid var(--line-2); border-radius:10px; padding:3px"] { background:var(--bg-0) !important; }
  #offline-banner { border:1px solid var(--err) !important; box-shadow:none; font-family:inherit; letter-spacing:0; font-size:13px; }
  #main-display-video { border-radius:10px; }

  ::-webkit-scrollbar { width:6px; height:6px; }
  ::-webkit-scrollbar-track { background:transparent; }
  ::-webkit-scrollbar-thumb { background:var(--line-2); border:none; border-radius:999px; }
  ::-webkit-scrollbar-thumb:hover { background:var(--text-2); }
  ::selection { background:var(--accent-soft); color:var(--text-0); }
  @media (prefers-reduced-motion: reduce) { .btn, .nav-link, .shop-item, .opt-row { transition:none; } }
  .an-card { background:var(--bg-2); border:1px solid var(--line-2); border-radius:10px; box-shadow:none; padding:11px 13px; }
  .an-value { font-size:22px; font-family:'IBM Plex Mono',ui-monospace,monospace; font-weight:600; letter-spacing:0; margin-right:8px; }
  .an-card svg { display:block; width:100%; height:64px; margin-top:6px; }
</style>
</head>
<body>
<div id="toast-container"></div>
<div class="app-shell">
  <div class="topbar">
    <div style="display:flex; align-items:center; gap:10px;">
      <div class="brand-mark">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
        </svg>
      </div>
      <div>
        <div class="brand-text">AM PREMIUM</div>
        <div class="brand-sub">by Banggus</div>
      </div>
    </div>
    <div style="display:flex; align-items:center; gap:8px;">
      <button id="notif-btn" onclick="toggleNotifications()" class="notif-toggle" title="Aktifkan notifikasi browser">
        <svg id="notif-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
        <span id="notif-text">Notif</span>
      </button>
      <div id="online-pill-top" class="online-pill hide" title="User online">
        <span class="online-dot"></span>
        <span id="online-count-top">0</span> online
      </div>
      <button id="menu-btn" onclick="toggleMenu()" class="btn-ghost btn btn-sm hide" style="width:auto; padding:7px 9px;">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
      </button>
    </div>
  </div>

  <div id="drawer-overlay" onclick="toggleMenu()" class="hide" style="position:fixed; inset:0; background:rgba(0,0,0,0.65); z-index:40;"></div>

  <aside id="nav-drawer">
    <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:14px; border-bottom:1px solid var(--line-2); margin-bottom:10px;">
      <div>
        <div style="font-size:10px; color:var(--text-2); text-transform:uppercase; letter-spacing:0.1em; font-weight:700;">Navigation</div>
        <div style="font-family:'Inter',system-ui,sans-serif; font-weight:700; font-size:16px; margin-top:2px;">Menu</div>
      </div>
      <button onclick="toggleMenu()" class="btn-ghost btn btn-xs" style="width:32px; height:32px; padding:0;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
    <div class="nav-section-label">Fitur</div>
    <button onclick="switchView('generator')" data-nav="generator" class="nav-link active"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>Alight Motion</button>
    <button onclick="switchView('hdfoto')" data-nav="hdfoto" class="nav-link hd-nav"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>HD Foto<span class="badge badge-ok" style="margin-left:auto; font-size:9px; padding:1px 6px;">NEW</span></button>
    <button onclick="switchView('hdvideo')" data-nav="hdvideo" class="nav-link hd-nav"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="15" height="14" rx="2"/><polygon points="22 8 17 12 22 16 22 8"/></svg>HD Video<span class="badge badge-ok" style="margin-left:auto; font-size:9px; padding:1px 6px;">NEW</span></button>
    <button onclick="switchView('capcutpro')" data-nav="capcutpro" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5l4 14M12 5l4 14"/></svg>CapCut Pro<span id="capcut-nav-badge" class="badge badge-ok" style="margin-left:auto; font-size:9px; padding:1px 6px;">PRO</span></button>
    <button onclick="switchView('instagramLikes')" data-nav="instagramLikes" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1"/></svg>Instagram Likes<span class="badge badge-info" style="margin-left:auto;font-size:9px;padding:1px 6px;">NEW</span></button>
    <button onclick="switchView('channelVote')" data-nav="channelVote" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="6" y1="20" x2="6" y2="12"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="18" y1="20" x2="18" y2="16"/><line x1="2" y1="20" x2="22" y2="20"/></svg>Vote Saluran<span class="badge badge-info" style="margin-left:auto;font-size:9px;padding:1px 6px;">NEW</span></button>
    <button onclick="BanggusAI.open()" data-nav="banggusai" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v3m0 12v3M3 12h3m12 0h3"/><path d="M7.5 7.5l2 2m5 5 2 2m0-9-2 2m-5 5-2 2"/><circle cx="12" cy="12" r="4"/></svg>AI Banggus<span class="badge badge-info" style="margin-left:auto;font-size:9px;padding:1px 6px;">AI</span></button>
    <button onclick="switchView('orders')" data-nav="orders" class="nav-link orders-nav"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>Orderan Saya</button>
    <div class="nav-section-label">Akun</div>
    <button onclick="switchView('vipshop')" data-nav="vipshop" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/></svg>Beli VIP<span class="badge badge-warn" style="margin-left:auto; font-size:9px; padding:1px 6px;">HOT</span></button>
    <button onclick="switchView('chat')" data-nav="chat" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>Chat Global<span id="chat-unread-badge" class="badge badge-err hide" style="margin-left:auto; font-size:9px; padding:1px 6px;">0</span></button>
    <button onclick="switchView('profile')" data-nav="profile" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>Profil Akun</button>
    <div class="nav-section-label">Lainnya</div>
    <button onclick="switchView('announcement')" data-nav="announcement" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 11l19-9-9 19-2-8-8-2z"/></svg>Pengumuman</button>
    <button onclick="switchView('request')" data-nav="request" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>Request Fitur</button>
    <button onclick="switchView('contact')" data-nav="contact" class="nav-link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>Hubungi Kami</button>
    <button id="nav-banggus-ai-admin" onclick="BanggusAI.openAdmin()" class="nav-link hide"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/><path d="M19 5l2-2"/></svg>Kontrol AI</button>
    <button id="nav-admin-btn" onclick="switchView('admin')" data-nav="admin" class="nav-link hide"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>Panel Admin</button>
    <button id="nav-analytics-btn" onclick="switchView('analytics')" data-nav="analytics" class="nav-link hide"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/></svg> Analitik Server</button>
    <div style="margin-top:auto; padding-top:14px; border-top:1px solid var(--line-2);">
      <div style="display:flex; align-items:center; gap:10px; padding:9px; background:var(--bg-2); border-radius:10px; border:1px solid var(--line-2); margin-bottom:9px;">
        <div class="brand-mark" style="width:34px; height:34px; font-size:14px; background:var(--bg-1); border:1px solid var(--line-2); box-shadow:none;"><span id="drawer-avatar" style="color:var(--accent);">?</span></div>
        <div style="flex:1; min-width:0;">
          <div id="drawer-username" style="font-weight:700; font-size:12.5px; overflow:hidden; text-overflow:ellipsis;">Guest</div>
          <div id="drawer-role" style="font-size:10px; color:var(--text-2);">Belum login</div>
        </div>
      </div>
      <button onclick="handleLogout()" id="drawer-logout-btn" class="btn btn-err btn-sm hide" style="width:100%;">Logout</button>
    </div>
  </aside>

  <div style="flex:1; display:flex; flex-direction:column; justify-content:center; padding:8px 0; gap:12px;">
    <div id="offline-banner" class="card hide" style="background:var(--err-soft); border-color:rgba(248,113,113,0.3); padding:10px 13px; font-size:12px; color:var(--err); text-align:center;">Server offline — fitur generator dinonaktifkan</div>

    <div id="auth-view" class="card-elevated" style="display:flex; flex-direction:column; gap:16px;">
      <div style="text-align:center; padding:8px 0 4px;">
        <h1 class="display-font" style="font-size:22px; font-weight:800; margin:0 0 4px; color:var(--text-0);">Selamat datang</h1>
        <p style="font-size:12.5px; color:var(--text-2); margin:0;">Login atau daftar untuk mulai menggunakan layanan</p>
      </div>
      
      <div style="display:flex; background:var(--bg-0); border:1px solid var(--line-2); border-radius:10px; padding:3px; position:relative;">
        <div id="tab-indicator" style="position:absolute; top:3px; bottom:3px; left:3px; width:calc(50% - 3px); background:var(--accent); border-radius:7px; transition:transform 0.25s cubic-bezier(0.32,0.72,0,1);"></div>
        <button onclick="switchAuthTab('login')" id="tab-login-btn" style="position:relative; z-index:1; flex:1; padding:8px; background:transparent; border:none; font-weight:600; font-size:12.5px; cursor:pointer; color:white; font-family:inherit; border-radius:7px;">Login</button>
        <button onclick="switchAuthTab('register')" id="tab-reg-btn" style="position:relative; z-index:1; flex:1; padding:8px; background:transparent; border:none; font-weight:600; font-size:12.5px; cursor:pointer; color:var(--text-1); font-family:inherit; border-radius:7px;">Daftar</button>
      </div>
      
      <div id="auth-form-container" class="auth-tab-content" style="display:flex; flex-direction:column; gap:12px;">
        <div><label class="field-label">Username</label><input type="text" id="auth-username" placeholder="username_kamu" class="inp mono"></div>
        <div><label class="field-label" for="auth-password">Password</label><div class="pw-wrap"><input type="password" id="auth-password" placeholder="••••••••" class="inp" autocomplete="current-password"><button type="button" id="auth-pw-toggle" class="pw-toggle" onclick="togglePasswordVisibility('auth-password', this)" aria-label="Tampilkan password" aria-pressed="false" title="Tampilkan password"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button></div></div>
        <div id="auth-pin-container" class="hide"><label class="field-label">PIN Admin</label><input type="password" id="auth-pin" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="••••••" class="inp mono"></div>
        <div id="email-field-container" class="hide">
          <p style="font-size:10.5px; color:var(--warn); margin:0;">1 perangkat hanya bisa mendaftar 1 akun</p>
        </div>
      </div>
      <button onclick="handleAuthAction()" id="auth-submit-btn" class="btn"><span id="auth-btn-text">Masuk</span></button>
    </div>

    <div id="terminal-view" class="hide" style="display:flex; flex-direction:column; gap:10px;">
      <div style="width:100%; height:150px; border-radius:12px; overflow:hidden; border:1px solid var(--line-2); background:black;">
        <video id="main-display-video" src="" autoplay loop muted playsinline preload="none" style="width:100%; height:100%; object-fit:cover;"></video>
      </div>
      <div class="card" style="padding:11px 13px; display:flex; align-items:center; justify-content:space-between;">
        <div style="display:flex; align-items:center; gap:10px; min-width:0;">
          <div style="min-width:0;">
            <div id="logged-username" style="font-weight:700; font-size:13px; overflow:hidden; text-overflow:ellipsis;">-</div>
            <div style="margin-top:3px;"><span id="role-badge" class="badge badge-muted">User</span></div>
          </div>
        </div>
        <span id="server-status-indicator" class="badge badge-ok"><span id="server-dot" class="online-dot"></span><span id="server-status-text">...</span></span>
      </div>
      <div id="vip-status-banner" class="hide" style="background:linear-gradient(135deg,var(--warn-soft),var(--accent-soft)); border:1px solid rgba(251,191,36,0.3); border-radius:12px; padding:12px 14px;">
        <div style="display:flex; align-items:center; justify-content:space-between;">
          <div style="display:flex; align-items:center; gap:10px;">
            <div>
              <div style="font-size:12px; font-weight:800; color:var(--warn);">VIP PREMIUM</div>
              <div id="vip-expiry-text" style="font-size:10.5px; color:var(--text-1); margin-top:2px;">Aktif hingga: -</div>
            </div>
          </div>
          <span class="badge badge-warn">Active</span>
        </div>
      </div>
      <div id="reset-banner-main" class="hide" style="background:var(--err-soft); border:1px solid rgba(248,113,113,0.3); border-radius:12px; padding:13px;">
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:10px;">
          <div style="flex:1;">
            <div style="font-size:12px; font-weight:800; color:var(--err);">Limit Request habis</div>
            <div style="font-size:10.5px; color:var(--text-1);">Reset otomatis dalam:</div>
          </div>
        </div>
        <div class="countdown-grid">
          <div class="countdown-cell"><div id="cd-hours-main" class="countdown-num">00</div><div class="countdown-lbl">Jam</div></div>
          <div class="countdown-cell"><div id="cd-minutes-main" class="countdown-num">00</div><div class="countdown-lbl">Menit</div></div>
          <div class="countdown-cell"><div id="cd-seconds-main" class="countdown-num">00</div><div class="countdown-lbl">Detik</div></div>
        </div>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
        <div class="stat"><div><div class="stat-label">Limit Request</div><div id="quota-display" class="stat-value">0/20 request</div></div>
        </div>
        <div class="stat"><div><div class="stat-label">Sisa Request</div><div id="reset-timer-display" class="stat-value">20 request</div></div>
        </div>
      </div>
      <div class="card" style="display:flex; flex-direction:column; gap:14px;">
        <div>
          <div class="section-head">Kirim Magic Link</div>
          <input type="email" id="target-email" placeholder="target@gmail.com" class="inp">
        </div>
        <button id="btn-send" onclick="handleSendEmail()" class="btn"><span id="send-text">Kirim Magic Link</span></button>
        <div class="divider"></div>
        <div>
          <div class="section-head" style="color:var(--ok);">Verifikasi Magic URL</div>
          <input type="text" id="magic-url" placeholder="https://alight-creative..." class="inp mono" style="font-size:11.5px;" autocomplete="off">
        </div>
        <button onclick="handleActivate()" class="btn btn-ok">Verifikasi Sekarang</button>
      </div>
      <div class="card" style="display:flex; flex-direction:column; gap:12px;">
        <div class="section-head" style="color:var(--info);">Klaim Kode Redeem</div>
        <div style="display:flex; gap:8px;">
          <input type="text" id="redeem-code-input-main" placeholder="KODE-REDEEM" class="inp mono" style="flex:1; text-transform:uppercase; font-weight:700;">
          <button onclick="handleRedeemCodeMain()" class="btn btn-sm">Klaim</button>
        </div>
        <div style="border-top:1px solid var(--line); padding-top:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div style="font-size:10px; font-weight:700; text-transform:uppercase; color:var(--info); letter-spacing:0.06em;">Kode Aktif</div>
            <button onclick="loadActiveRedeems()" class="btn btn-ghost btn-xs">Refresh</button>
          </div>
          <div id="active-redeem-list" style="display:flex; flex-direction:column; gap:7px; max-height:180px; overflow-y:auto;">
            <p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Memuat...</p>
          </div>
        </div>
      </div>
      <div id="result-box" class="hide">
        <div class="card" style="padding:12px;">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:8px;">
            <div style="font-size:10px; font-weight:700; text-transform:uppercase; color:var(--text-1); letter-spacing:0.06em;">Response</div>
            <button onclick="copyResult()" class="btn btn-ghost btn-xs">Copy</button>
          </div>
          <pre id="result-text" class="mono" style="font-size:10.5px; color:var(--accent); white-space:pre-wrap; word-break:break-all; max-height:180px; overflow-y:auto; margin:0;"></pre>
        </div>
      </div>
    </div>

    <div id="section-orders" class="hide card" style="display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0; color:var(--info);">Orderan Saya</div>
        <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
        <div style="padding:8px 4px; background:var(--info-soft); border:1px solid rgba(96,165,250,0.2); border-radius:8px; text-align:center;"><div style="font-size:9px; color:var(--info); font-weight:700; text-transform:uppercase;">Total</div><div id="my-orders-total" class="mono" style="font-size:14px; font-weight:800;">0</div></div>
        <div style="padding:8px 4px; background:var(--accent-soft); border:1px solid rgba(59,125,230,0.2); border-radius:8px; text-align:center;"><div style="font-size:9px; color:var(--accent); font-weight:700; text-transform:uppercase;">AM</div><div id="my-orders-am" class="mono" style="font-size:14px; font-weight:800;">0</div></div>
      </div>
      <div style="display:flex; gap:7px;">
        <input type="text" id="order-search-input" oninput="renderMyOrders()" placeholder="Cari Order ID..." class="inp mono" style="flex:1;">
        <button onclick="loadMyOrders(true)" class="btn btn-ghost btn-sm" style="width:auto;">↻</button>
      </div>
      <div id="my-orders-list" style="display:flex; flex-direction:column; gap:9px; max-height:460px; overflow-y:auto;">
        <p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">Memuat...</p>
      </div>
    </div>

    <div id="section-hdfoto" class="hide" style="display:flex; flex-direction:column; gap:10px;">
      <div class="card" style="padding:11px 13px; display:flex; align-items:center; justify-content:space-between; border-color:rgba(34,211,238,0.3);">
        <div style="display:flex; align-items:center; gap:10px;">
          <div><div style="font-weight:700; font-size:13px;">HD Foto Generator</div><div style="font-size:10.5px; color:#67e8f9;">Upscale &amp; perjelas foto</div></div>
        </div>
        <span class="badge badge-ok"><span class="online-dot"></span>Ready</span>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
        <div class="stat" style="border-color:rgba(34,211,238,0.3);"><div><div class="stat-label">Limit Request</div><div id="hd-quota-display" class="stat-value">0</div></div></div>
        <div class="stat" style="border-color:rgba(34,211,238,0.3);"><div><div class="stat-label">Reset</div><div id="hd-reset-display" class="stat-value">24 Jam</div></div></div>
      </div>
      <div style="padding:10px 12px; background:var(--info-soft); border:1px solid rgba(96,165,250,0.25); border-radius:10px; font-size:11px; color:var(--info); display:flex; gap:6px; align-items:flex-start;">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-top:1px; flex-shrink:0;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
        <span><strong>Limit Request</strong> sama dengan semua fitur — setiap generate HD = -10 limit request. Jika gagal, limit request otomatis dikembalikan.</span>
      </div>
      <div class="card" style="border-color:rgba(34,211,238,0.3); display:flex; flex-direction:column; gap:12px;">
        <div class="section-head" style="color:#67e8f9;"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>Upload Foto</div>
        <label id="hd-dropzone" for="hd-file-input" ondragover="event.preventDefault()" ondrop="handleHdDrop(event)" style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; padding:16px 12px; border:2px dashed rgba(34,211,238,0.4); border-radius:12px; background:var(--bg-0); cursor:pointer; text-align:center;">
          <div id="hd-dropzone-empty" style="display:flex; flex-direction:column; align-items:center; gap:6px;">
            <div style="font-weight:700; font-size:12.5px;">Tap untuk upload foto</div>
            <div style="font-size:10.5px; color:var(--text-2);">JPG, PNG, WEBP • Maks 8MB</div>
          </div>
          <div id="hd-preview-wrap" class="hide" style="width:100%;">
            <img id="hd-preview-img" alt="Preview" style="max-width:100%; max-height:260px; border-radius:8px; display:block; margin:0 auto;">
            <div id="hd-file-info" class="mono" style="font-size:10.5px; color:var(--text-1); margin-top:8px; word-break:break-all;"></div>
            <div style="font-size:10px; color:var(--text-2); margin-top:2px;">Tap untuk ganti foto</div>
          </div>
        </label>
        <input type="file" id="hd-file-input" accept="image/png,image/jpeg,image/webp" onchange="handleHdFileSelect(event)" style="display:none;">
        <div style="display:flex; gap:8px;">
          <button id="btn-generate-hd" onclick="handleGenerateHd()" class="btn btn-hd" style="flex:1;" disabled><span id="hd-btn-text">Generate HD</span></button>
          <button onclick="clearHdPhoto()" class="btn btn-ghost">Reset</button>
        </div>
      </div>
      <div id="hd-loading" class="hide card" style="border-color:rgba(34,211,238,0.3);">
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:10px;">
          <div style="width:34px; height:34px; border-radius:9px; background:rgba(34,211,238,0.12); display:flex; align-items:center; justify-content:center;">
            <svg class="animate-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#67e8f9" stroke-width="2.5"><circle cx="12" cy="12" r="10" stroke-opacity="0.3"/><path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"/></svg>
          </div>
          <div><div style="font-weight:700; font-size:12px;">Memproses...</div><div id="hd-status-text" style="font-size:10.5px; color:var(--text-2);">Menyiapkan</div></div>
        </div>
        <div class="prog"><div id="hd-progress-fill" class="prog-fill" style="background:#06b6d4;"></div></div>
        <p id="hd-log-text" class="mono" style="font-size:10px; color:var(--text-2); margin-top:8px; text-align:center;">Initializing...</p>
      </div>
      <div id="hd-result-container" class="hide card" style="border-color:rgba(34,211,238,0.3); display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div class="section-head" style="margin:0; color:#67e8f9;">Sebelum &amp; Sesudah</div>
          <span id="hd-dims-info" class="mono" style="font-size:9.5px; color:var(--text-2);"></span>
        </div>
        <div class="hd-compare" id="hd-compare">
          <img id="hd-after-img" alt="Sesudah HD">
          <div class="hd-before-layer" id="hd-before-layer"><img id="hd-before-img" alt="Sebelum HD"></div>
          <span class="hd-tag" style="left:8px;">Sebelum</span>
          <span class="hd-tag" style="right:8px;">Sesudah HD</span>
          <div class="hd-slider-line" id="hd-slider-line"><div class="hd-slider-knob">&#8596;</div></div>
          <input type="range" min="0" max="100" value="50" id="hd-range" class="hd-range" oninput="updateHdSlider(this.value)">
        </div>
        <div style="font-size:10px; color:var(--text-2); text-align:center;">Geser untuk membandingkan sebelum dan sesudah</div>
        <div style="display:flex; gap:8px;">
          <button onclick="downloadHdResult()" class="btn btn-hd" style="flex:1;">Download HD</button>
          <button onclick="clearHdPhoto()" class="btn btn-ghost">Foto Baru</button>
        </div>
      </div>
    </div>

    <div id="section-hdvideo" class="hide" style="display:flex; flex-direction:column; gap:10px;">
      <div class="card" style="padding:11px 13px; display:flex; align-items:center; justify-content:space-between; border-color:rgba(34,211,238,0.3);">
        <div style="display:flex; align-items:center; gap:10px;">
          <div><div style="font-weight:700; font-size:13px;">HD Video Enhancer</div><div style="font-size:10.5px; color:#67e8f9;">Perbesar 2x &amp; perjelas video</div></div>
        </div>
        <span id="hv-access-badge" class="badge badge-ok"><span class="online-dot"></span>Ready</span>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
        <div class="stat" style="border-color:rgba(34,211,238,0.3);"><div><div class="stat-label">Limit Request</div><div id="hv-quota-display" class="stat-value">0</div></div></div>
        <div class="stat" style="border-color:rgba(34,211,238,0.3);"><div><div class="stat-label">Biaya</div><div class="stat-value">10 request</div></div></div>
      </div>
      <div style="padding:10px 12px; background:var(--info-soft); border:1px solid rgba(96,165,250,0.25); border-radius:10px; font-size:11px; color:var(--info);">
        <strong>Limit Request</strong> sama dengan semua fitur. Setiap HD Video sukses = -10 request, otomatis dikembalikan jika gagal. Video lebih dari 4MB diunggah otomatis secara bertahap (maks 200MB), tanpa error batas request. Bisa juga memakai URL video. Durasi 60 detik, resolusi 1080p. Video berat diproses otomatis dengan mode lebih ringan (hasil maks 2560x1440, 60fps menjadi 30fps) agar tidak gagal.
      </div>
      <div class="card" style="border-color:rgba(34,211,238,0.3); display:flex; flex-direction:column; gap:12px;">
        <div class="section-head" style="color:#67e8f9;">Upload Video</div>
        <label id="hv-dropzone" for="hv-file-input" style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; padding:16px 12px; border:2px dashed rgba(34,211,238,0.4); border-radius:12px; background:var(--bg-0); cursor:pointer; text-align:center;">
          <div id="hv-empty" style="display:flex; flex-direction:column; align-items:center; gap:6px;">
            <div style="font-weight:700; font-size:12.5px;">Tap untuk pilih video</div>
            <div style="font-size:10.5px; color:var(--text-2);">MP4, MOV, WEBM • Maks 200MB • 60 detik</div>
          </div>
          <div id="hv-preview-wrap" class="hide" style="width:100%;">
            <video id="hv-preview" controls playsinline muted preload="metadata" style="max-width:100%; max-height:240px; border-radius:8px; display:block; margin:0 auto;" onclick="event.preventDefault()"></video>
            <div id="hv-file-info" class="mono" style="font-size:10.5px; color:var(--text-1); margin-top:8px; word-break:break-all;"></div>
          </div>
        </label>
        <input type="file" id="hv-file-input" accept="video/*" onchange="handleHvFileSelect(event)" style="display:none;">
        <div style="display:flex; gap:8px; align-items:center;"><div style="height:1px; background:var(--line); flex:1;"></div><span style="font-size:10px; color:var(--text-2);">ATAU URL VIDEO</span><div style="height:1px; background:var(--line); flex:1;"></div></div>
        <input type="url" id="hv-url-input" class="inp" placeholder="https://contoh.com/video.mp4" oninput="handleHvUrlInput()">
        <div style="font-size:10px; color:var(--text-2);">Atau gunakan URL publik yang bisa diakses server.</div>
        <div style="display:flex; gap:8px;">
          <button id="btn-generate-hv" onclick="handleGenerateHv()" class="btn btn-hd" style="flex:1;" disabled><span id="hv-btn-text">Generate HD Video</span></button>
          <button onclick="clearHvVideo()" class="btn btn-ghost">Reset</button>
        </div>
      </div>
      <div id="hv-loading" class="hide card" style="border-color:rgba(34,211,238,0.3);">
        <div style="font-weight:700; font-size:12px;" id="hv-status-text">Memproses...</div>
        <div class="prog" style="margin-top:8px;"><div id="hv-progress-fill" class="prog-fill" style="background:#06b6d4;"></div></div>
        <p class="mono" style="font-size:10px; color:var(--text-2); margin-top:8px; text-align:center;">Proses video bisa memakan beberapa menit. Jangan tutup halaman.</p>
      </div>
      <div id="hv-result-container" class="hide card" style="border-color:rgba(34,211,238,0.3); display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div class="section-head" style="margin:0; color:#67e8f9;">Hasil HD Video</div>
          <span id="hv-dims-info" class="mono" style="font-size:9.5px; color:var(--text-2);"></span>
        </div>
        <video id="hv-result-video" controls playsinline preload="metadata" style="width:100%; border-radius:10px; background:black;"></video>
        <div style="font-size:10px; color:var(--text-2); text-align:center;" id="hv-result-note"></div>
        <div style="display:flex; gap:8px;">
          <button onclick="downloadHvResult()" class="btn btn-hd" style="flex:1;">Download HD</button>
          <button onclick="clearHvVideo()" class="btn btn-ghost">Video Baru</button>
        </div>
      </div>
    </div>

    <div id="section-vipshop" class="hide card" style="display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0; color:var(--warn);"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/></svg>Beli VIP</div>
        <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
      </div>
      <div style="padding:13px; background:linear-gradient(135deg,var(--warn-soft),var(--accent-soft)); border:1px solid rgba(251,191,36,0.3); border-radius:11px;">
        <div style="font-size:12px; font-weight:800; color:var(--warn); margin-bottom:9px;">Keuntungan VIP</div>
        <div style="display:flex; flex-direction:column; gap:5px; font-size:11.5px; color:var(--text-1);">
          <div>Generate AM premium terus menerus</div>
          <div>Limit Request sesuai paket yang dibeli</div>
          <div>Badge VIP eksklusif</div>
        </div>
      </div>
      <div>
        <div class="section-head" style="color:var(--warn);">Pilih Layanan</div>
        <div id="vip-shop-list" style="display:flex; flex-direction:column; gap:9px;"></div>
      </div>
      <div id="vip-purchase-form" class="hide" style="display:flex; flex-direction:column; gap:12px; padding-top:12px; border-top:1px solid var(--line);">
        <input type="hidden" id="selected-vip-id" value="">
        <input type="hidden" id="selected-vip-price" value="">
        <input type="hidden" id="selected-vip-days" value="">
        <input type="hidden" id="selected-vip-name" value="">
        <div style="padding:11px; background:var(--warn-soft); border:1px solid rgba(251,191,36,0.25); border-radius:9px;">
          <div style="font-size:9.5px; font-weight:700; text-transform:uppercase; color:var(--warn); letter-spacing:0.06em; margin-bottom:3px;">Layanan</div>
          <div id="selected-vip-display" style="font-weight:700; font-size:12.5px;">-</div>
        </div>
        <div style="padding:11px; background:var(--info-soft); border:1px solid rgba(96,165,250,0.25); border-radius:9px;">
          <div style="font-size:9.5px; font-weight:700; text-transform:uppercase; color:var(--info); letter-spacing:0.06em; margin-bottom:3px;">Total</div>
          <div id="selected-vip-price-display" class="mono" style="font-weight:800; font-size:16px; color:var(--info);">Rp 0</div>
        </div>
        <div id="qris-section" style="display:flex; flex-direction:column; gap:11px; padding:13px; background:var(--bg-2); border:1px solid var(--line-2); border-radius:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <div style="font-size:10px; font-weight:700; text-transform:uppercase; color:var(--ok); letter-spacing:0.06em;">Bayar dengan QR</div>
            <span id="qris-status-badge" class="badge badge-warn">Menunggu</span>
          </div>
          <div id="qris-start-box" style="display:flex; flex-direction:column; gap:8px; text-align:center;">
            <div style="font-size:11px; color:var(--text-1); line-height:1.5;">Tekan tombol di bawah untuk menampilkan kode pembayaran (QR) layanan yang kamu pilih.</div>
            <button onclick="showQrisPayment()" id="btn-qris-show" class="btn btn-warn">Tampilkan Kode Pembayaran</button>
          </div>
          <div id="qris-detail" class="hide" style="display:flex; flex-direction:column; gap:11px;">
            <div style="text-align:center;">
              <div id="qris-qr-box" style="position:relative; display:inline-flex; align-items:center; justify-content:center; width:236px; height:236px; max-width:100%; background:#ffffff; border-radius:14px; padding:10px; overflow:hidden;">
                <img id="qris-qr-img" class="hide" alt="QR Pembayaran" style="width:100%; height:100%; object-fit:contain; display:block;">
                <div id="qris-qr-canvas" class="hide" style="display:flex; align-items:center; justify-content:center;"></div>
                <div id="qris-qr-loading" style="font-size:11px; color:#444; text-align:center; font-weight:700;">Membuat QR...</div>
                <div id="qris-qr-overlay" class="hide" style="position:absolute; inset:0; background:rgba(255,255,255,0.88); display:flex; align-items:center; justify-content:center; font-size:15px; font-weight:800; color:#111; text-align:center; padding:12px;"></div>
              </div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
              <div style="padding:9px; background:var(--info-soft); border:1px solid rgba(96,165,250,0.25); border-radius:9px; text-align:center;">
                <div style="font-size:9px; color:var(--text-2); text-transform:uppercase; font-weight:700;">Jumlah Bayar</div>
                <div id="qris-amount-display" class="mono" style="font-size:16px; font-weight:800; color:var(--info);">Rp 0</div>
              </div>
              <div style="padding:9px; background:var(--warn-soft); border:1px solid rgba(251,191,36,0.25); border-radius:9px; text-align:center;">
                <div style="font-size:9px; color:var(--text-2); text-transform:uppercase; font-weight:700;">Masa Aktif</div>
                <div id="qris-expiry-text" class="mono" style="font-size:16px; font-weight:800; color:var(--warn);">--:--</div>
              </div>
            </div>
            <div style="padding:9px 11px; background:var(--bg-0); border:1px solid var(--line-2); border-radius:9px;">
              <div style="font-size:9px; color:var(--text-2); text-transform:uppercase; font-weight:700; margin-bottom:3px;">Kode Pembayaran</div>
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
                <span id="qris-invoice-id" class="mono" style="font-size:12px; font-weight:700; word-break:break-all;">-</span>
                <button onclick="copyQrisCode()" class="btn btn-ghost btn-xs" style="flex-shrink:0;">Salin</button>
              </div>
              <div style="font-size:9px; color:var(--text-2); margin-top:5px;">Kode Pesanan: <span id="qris-trx-id" class="mono">-</span></div>
            </div>
            <div id="qris-result-text" style="text-align:center; font-size:11px; color:var(--text-1); line-height:1.5;">-</div>
            <button onclick="confirmQrisPaid()" id="btn-qris-paid" class="btn btn-ok hide">Saya Sudah Bayar</button>
            <button onclick="reloadQrisPayment()" id="btn-qris-reload" class="btn btn-ghost btn-xs hide">↻ Buat QR Baru</button>
          </div>
        </div>
      </div>
      <div style="padding-top:12px; border-top:1px solid var(--line);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <div style="font-size:10px; font-weight:700; text-transform:uppercase; color:var(--warn); letter-spacing:0.06em;">Riwayat</div>
          <button onclick="loadUserTransactions()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="user-transactions-list" style="display:flex; flex-direction:column; gap:7px; max-height:220px; overflow-y:auto;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Memuat...</p>
        </div>
      </div>
    </div>

    <div id="section-chat" class="hide card" style="display:flex; flex-direction:column; gap:12px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>Chat Global</div>
        <div style="display:flex; gap:6px; align-items:center;">
          <button id="chat-poll-btn" onclick="toggleChatPollForm()" class="btn btn-ghost btn-xs hide">Buat Polling</button>
          <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
        </div>
      </div>
      <div id="chat-poll-form" class="poll-form hide">
        <div style="font-size:12px; font-weight:700; color:var(--text-1);">Polling Baru (Admin)</div>
        <input type="text" id="chat-poll-question" class="inp" maxlength="200" placeholder="Pertanyaan polling...">
        <input type="text" class="inp chat-poll-opt" maxlength="100" placeholder="Pilihan 1 (wajib)">
        <input type="text" class="inp chat-poll-opt" maxlength="100" placeholder="Pilihan 2 (wajib)">
        <input type="text" class="inp chat-poll-opt" maxlength="100" placeholder="Pilihan 3 (opsional)">
        <input type="text" class="inp chat-poll-opt" maxlength="100" placeholder="Pilihan 4 (opsional)">
        <input type="text" class="inp chat-poll-opt" maxlength="100" placeholder="Pilihan 5 (opsional)">
        <input type="text" class="inp chat-poll-opt" maxlength="100" placeholder="Pilihan 6 (opsional)">
        <div style="display:flex; gap:8px;">
          <button onclick="submitChatPoll()" class="btn btn-xs">Kirim Polling</button>
          <button onclick="toggleChatPollForm()" class="btn btn-ghost btn-xs">Batal</button>
        </div>
      </div>
      <div class="chat-wrap">
        <div id="chat-messages" class="chat-stream"><p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">Memuat...</p></div>
        <div class="chat-input-bar">
          <input type="text" id="chat-input" placeholder="Tulis pesan..." maxlength="500" class="inp" autocomplete="off" onkeydown="if(event.key==='Enter')sendChatMessage()">
          <button onclick="sendChatMessage()"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg></button>
        </div>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; font-size:10.5px; color:var(--text-2);">
        <span id="chat-online-count">0 user online</span>
        <button onclick="loadGlobalChat()" class="btn btn-ghost btn-xs">Refresh</button>
      </div>
    </div>

    <div id="section-profile" class="hide card" style="display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0;">Profil Akun</div>
        <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
      </div>
      <div class="profile-avatar-wrap">
        <div id="profile-avatar" class="profile-avatar">?</div>
        <div style="flex:1; min-width:0;">
          <div style="font-size:12px; font-weight:800;">Foto Profil</div>
          <div style="font-size:10.5px; color:var(--text-2); margin-top:2px;">Pilih foto langsung dari galeri perangkat.</div>
          <div style="display:flex; gap:7px; margin-top:8px;">
            <button onclick="document.getElementById('profile-avatar-input').click()" class="btn btn-xs">Pilih Foto</button>
            <button onclick="removeProfileAvatar()" class="btn btn-ghost btn-xs">Hapus</button>
          </div>
          <input id="profile-avatar-input" type="file" accept="image/png,image/jpeg,image/webp" class="hide" onchange="handleProfileAvatarChange(event)">
        </div>
      </div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        <div class="stat"><div><div class="stat-label">Username</div><div id="profile-uname" class="mono" style="font-size:13px; font-weight:700; margin-top:2px;">-</div></div></div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <div class="stat"><div><div class="stat-label">Tipe</div><div id="profile-role" style="font-size:12px; font-weight:700; color:var(--accent); margin-top:2px;">Standard</div></div></div>
          <div class="stat"><div><div class="stat-label">Limit Request</div><div id="profile-quota" class="mono" style="font-size:12px; font-weight:700; color:var(--info); margin-top:2px;">0</div></div></div>
        </div>
      </div>
      <div id="profile-referral-card" class="referral-card">
        <div class="section-head" style="margin-bottom:6px;">Referral</div>
        <div id="referral-code-view" style="display:flex; gap:7px; align-items:center;">
          <div id="my-referral-code" class="link-line" style="flex:1; font-weight:800;">-</div>
          <button onclick="copyMyReferralCode()" class="btn btn-ghost btn-xs">Salin</button>
        </div>
        <div id="referral-input-wrap" style="display:none; margin-top:9px;">
          <div style="font-size:10.5px; color:var(--text-2); margin-bottom:6px;">Kamu belum pernah memakai referral. Masukkan kode teman untuk mendapatkan 10 request.</div>
          <div style="display:flex; gap:7px;">
            <input id="referral-code-input" class="inp mono" maxlength="13" placeholder="bngusxxxxxxxx" style="flex:1;">
            <button onclick="applyReferralCode()" class="btn btn-sm">Gunakan</button>
          </div>
        </div>
      </div>
      <div>
        <div class="section-head">Warna Web Kamu</div>
        <div class="theme-color-row">
          <input id="theme-color-input" type="color" value="#3b7de6" onchange="applyUserTheme(this.value, true)">
          <div style="flex:1; font-size:10.5px; color:var(--text-2);">Warna ini hanya berlaku di perangkat dan akun kamu.</div>
          <button onclick="resetUserTheme()" class="btn btn-ghost btn-xs">Reset</button>
        </div>
      </div>
      <div class="divider"></div>
      <div>
        <div class="section-head">Ganti Username</div>
        <div style="display:flex; gap:7px;">
          <input type="text" id="new-username-input" placeholder="username_baru" class="inp" style="flex:1;">
          <button onclick="triggerUpdateUsername()" class="btn btn-sm">Simpan</button>
        </div>
      </div>
      <div>
        <div class="section-head" style="color:var(--err);">Ganti Password</div>
        <div style="display:flex; flex-direction:column; gap:7px;">
          <input type="password" id="old-password-input" placeholder="Password lama" class="inp">
          <input type="password" id="new-password-input" placeholder="Password baru" class="inp">
          <input type="password" id="confirm-password-input" placeholder="Konfirmasi" class="inp">
          <button onclick="handleChangePassword()" class="btn">Ubah Password</button>
        </div>
      </div>
    </div>

    <div id="section-analytics" class="hide card" style="display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0; color:var(--info);">Analitik Server</div>
        <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
      </div>
      <div>
        <div style="display:flex; gap:7px; margin-bottom:9px;">
          <select id="an-range" class="inp" style="flex:1;" onchange="loadAdminAnalytics()">
            <option value="24h">24 jam terakhir (WIB)</option>
            <option value="7d">7 hari terakhir</option>
          </select>
          <button onclick="loadAdminAnalytics()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="an-list" style="display:flex; flex-direction:column; gap:9px;"></div>
        <div id="an-note" style="font-size:10.5px; color:var(--text-2); margin-top:7px;"></div>
      </div>
    </div>

    <div id="section-capcutpro" class="hide" style="display:flex; flex-direction:column; gap:10px;">
      <div class="card" style="padding:14px; border-color:rgba(59,125,230,0.35);">
        <div style="display:flex; align-items:center; gap:10px;">
          <div><div class="section-head" style="margin:0;">CapCut Pro</div><div id="capcut-access-text" style="font-size:10.5px;color:var(--text-2);">Memuat akses...</div></div>
        </div>
        <div style="margin-top:12px;padding:10px;border:1px solid var(--line);border-radius:8px;background:var(--bg-0);">
          <div style="font-size:11px;color:var(--text-1);">Fitur ini menggunakan <b>limit request akun yang sama</b>. Satu proses sukses memakai 10 request dari limit request akun.</div>
        </div>
        <div style="margin-top:10px;"><label class="field-label">Referral <span style="color:var(--text-2);font-weight:400;text-transform:none;">(opsional)</span></label><input type="text" id="capcut-referral" placeholder="referral" value="referral" class="inp"></div>
        <button id="btn-capcut-pro" onclick="handleCapcutPro()" class="btn" style="width:100%;margin-top:10px;background:linear-gradient(135deg,#7c3aed,#4f46e5);color:white;">Aktifkan CapCut Pro</button>
        <div id="capcut-loading" class="hide" style="font-size:11px;color:var(--text-2);text-align:center;padding:10px;">Memproses...</div>
        <div id="capcut-result" class="hide" style="margin-top:10px;"></div>
      </div>
    </div>

    <div id="section-instagramLikes" class="hide" style="display:flex;flex-direction:column;gap:10px;">
      <div class="card" style="padding:14px;border-color:rgba(236,72,153,.35);">
        <div class="section-head" style="margin:0;">Instagram Likes</div>
        <div id="ig-access-text" style="font-size:10.5px;color:var(--text-2);margin-top:3px;">Memuat akses...</div>
        <div style="margin-top:12px;padding:10px;border:1px solid var(--line);border-radius:8px;background:var(--bg-0);font-size:11px;color:var(--text-1);">
          Masukkan URL postingan Instagram publik. Satu proses sukses memakai <b>10 request</b> dari limit request akun.
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px;">
          <div><label class="field-label">URL Postingan Instagram *</label><input type="url" id="ig-post-url" class="inp" placeholder="https://www.instagram.com/p/..." autocomplete="url"></div>
          <div><label class="field-label">Jumlah Likes</label><input type="number" id="ig-quantity" class="inp" value="20" min="1" max="1000"><div style="font-size:9.5px;color:var(--text-2);margin-top:3px;">Jumlah sesuai batas layanan Leofame.</div></div>
          <div><label class="field-label">Speed</label><select id="ig-speed" class="inp"><option value="-1">Default</option><option value="0">Normal</option><option value="1">Cepat</option></select></div>
          <button id="btn-instagram-likes" onclick="handleInstagramLikes()" class="btn" style="background:linear-gradient(135deg,#ec4899,#9333ea);color:white;">Kirim Instagram Likes</button>
        </div>
        <div id="ig-loading" class="hide" style="font-size:11px;color:var(--text-2);text-align:center;padding:10px;">Memproses Instagram Likes...</div>
        <div id="ig-result" class="hide" style="margin-top:10px;"></div>
      </div>
    </div>

    <div id="section-channelVote" class="hide" style="display:flex;flex-direction:column;gap:10px;">
      <div class="card" style="padding:14px;border-color:rgba(59,130,246,.35);">
        <div class="section-head" style="margin:0;">Vote Saluran</div>
        <div id="cv-access-text" style="font-size:10.5px;color:var(--text-2);margin-top:3px;">Memuat akses...</div>
        <div style="margin-top:12px;padding:10px;border:1px solid var(--line);border-radius:8px;background:var(--bg-0);font-size:11px;color:var(--text-1);">
          Kirim suara ke polling saluran WhatsApp. Satu proses memakai <b>10 request</b> dari limit request akun (sistem limit yang sama), dengan maksimal <b>10 vote</b> per proses.<br><b style="color:var(--warn);">Khusus fitur ini: limit request tetap berkurang baik vote berhasil maupun gagal/tidak terkonfirmasi (tidak dikembalikan).</b>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px;">
          <div><label class="field-label">URL Postingan Polling Saluran *</label><input type="url" id="cv-url" class="inp" placeholder="https://whatsapp.com/channel/..." autocomplete="url"></div>
          <div><label class="field-label">Nomor Opsi Vote *</label><input type="number" id="cv-number" class="inp" value="1" min="1" max="9" inputmode="numeric"><div style="font-size:9.5px;color:var(--text-2);margin-top:3px;">Nomor urut opsi pada polling (1 = opsi pertama).</div></div>
          <div><label class="field-label">Jumlah Vote (maks 10)</label><input type="number" id="cv-count" class="inp" value="10" min="1" max="10" inputmode="numeric"><div style="font-size:9.5px;color:var(--text-2);margin-top:3px;">Maksimal 10 vote per proses. 1 vote = 1 request. Limit tetap terpakai meski sebagian vote gagal.</div></div>
          <button id="btn-channel-vote" onclick="handleChannelVote()" class="btn" style="background:linear-gradient(135deg,#3b82f6,#0ea5e9);color:white;">Kirim Vote Saluran</button>
        </div>
        <div id="cv-loading" class="hide" style="font-size:11px;color:var(--text-2);text-align:center;padding:10px;">Mengirim vote saluran...</div>
        <div id="cv-result" class="hide" style="margin-top:10px;"></div>
      </div>
    </div>

    <div id="section-admin" class="hide card" style="display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0; color:var(--warn);">Admin Panel</div>
        <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
      </div>
      <div style="padding:11px; background:linear-gradient(135deg,var(--warn-soft),var(--accent-soft)); border:1px solid rgba(251,191,36,0.3); border-radius:9px;">
        <div style="font-size:11.5px; font-weight:800; color:var(--warn);">Master Control Panel</div>
      </div>
      <div style="padding:11px;background:linear-gradient(135deg,var(--accent-soft),var(--info-soft));border:1px solid rgba(59,125,230,0.3);border-radius:9px;">
        <div class="section-head" style="color:var(--accent);margin-top:0;">Kontrol Akses Fitur</div>
        <div id="admin-feature-access-list" style="display:flex;flex-direction:column;gap:7px;">Memuat...</div>
      </div>
      <div>
        <div class="section-head" style="color:var(--warn);">Status Server</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px;">
          <button onclick="changeServerState('online')" class="btn btn-ok btn-sm" style="width:100%;">● Online</button>
          <button onclick="changeServerState('offline')" class="btn btn-err btn-sm" style="width:100%;">● Offline</button>
        </div>
      </div>
      <div>
        <div class="section-head" style="color:var(--warn);">Upload Video</div>
        <div id="file-drop-zone" class="dropzone">
          <input type="file" id="admin-video-file" accept="video/*" class="hide">
          <div style="font-size:12px; font-weight:600;">Klik atau drop video</div>
          <div style="font-size:10.5px; color:var(--text-2); margin-top:3px;">MP4, WebM, MOV • max 200MB</div>
          <div id="file-info" class="mono hide" style="font-size:10px; color:var(--accent); margin-top:6px;"></div>
        </div>
        <div id="upload-progress-container" class="hide" style="margin-top:10px;">
          <div style="display:flex; justify-content:space-between; font-size:10px; color:var(--text-1); margin-bottom:6px;">
            <span id="upload-status-text">Uploading...</span>
            <span id="upload-percent" class="mono" style="color:var(--accent); font-weight:700;">0%</span>
          </div>
          <div class="prog"><div id="upload-progress-fill" class="prog-fill"></div></div>
          <p id="upload-speed" class="mono" style="font-size:10px; color:var(--text-2); margin-top:6px; text-align:center;"></p>
        </div>
        <button onclick="handleUploadVideo()" id="btn-upload-video" class="btn" style="margin-top:10px;" disabled><span id="btn-upload-text">Upload Video</span></button>
      </div>
      <div>
        <div class="section-head" style="color:var(--warn);">Kelola VIP</div>
        <input type="text" id="vip-target-user" placeholder="Username target" class="inp" style="margin-bottom:7px;">
        <div style="display:flex; gap:7px;">
          <input type="number" id="vip-duration-days" placeholder="Limit request" class="inp" style="flex:1;">
          <button onclick="handleSetVip()" class="btn btn-sm">Set VIP</button>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin:9px 0 6px;">
          <div style="font-size:10px; color:var(--warn); font-weight:700; text-transform:uppercase;">VIP Aktif</div>
          <button onclick="loadAdminVipList()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="admin-vip-list" style="display:flex; flex-direction:column; gap:6px; max-height:130px; overflow-y:auto; font-size:11px;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Memuat...</p>
        </div>
      </div>
      <div style="padding:11px; background:linear-gradient(135deg,var(--accent-soft),var(--info-soft)); border:1px solid rgba(59,125,230,0.3); border-radius:9px;">
        <div class="section-head" style="color:var(--accent); margin-top:0;">Buat Akun VIP</div>
        <div style="display:flex; flex-direction:column; gap:7px;">
          <input type="text" id="vip-create-username" placeholder="Username VIP" class="inp">
          <input type="text" id="vip-create-password" placeholder="Password VIP" class="inp mono">
          <input type="number" id="vip-create-days" placeholder="Limit request" class="inp">
          <button onclick="handleCreateVipAccount()" class="btn btn-sm" style="background:var(--accent);">Buat Akun VIP</button>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin:9px 0 6px;">
          <div style="font-size:10px; color:var(--accent); font-weight:700; text-transform:uppercase;">Akun VIP Dibuat</div>
          <button onclick="loadVipAccounts()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="vip-accounts-list" style="display:flex; flex-direction:column; gap:6px; max-height:180px; overflow-y:auto; font-size:11px;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Memuat...</p>
        </div>
      </div>
      <div style="padding:11px; background:linear-gradient(135deg,var(--info-soft),var(--accent-soft)); border:1px solid rgba(96,165,250,0.3); border-radius:9px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:9px;">
          <div class="section-head" style="color:var(--info); margin:0;">Semua Orderan</div>
          <button onclick="loadAdminOrders()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:5px; margin-bottom:7px;">
          <button onclick="setAdminOrderFilter('all')" data-afilter="all" class="admin-order-filter btn btn-xs" style="background:var(--info); color:white;">Semua</button>
          <button onclick="setAdminOrderFilter('am')" data-afilter="am" class="admin-order-filter btn btn-ghost btn-xs">AM</button>
          <button onclick="setAdminOrderFilter('hd')" data-afilter="hd" class="admin-order-filter btn btn-ghost btn-xs">HD</button>
        </div>
        <input type="text" id="admin-order-search" oninput="renderAdminOrders()" placeholder="Cari..." class="inp mono" style="margin-bottom:7px;">
        <div id="admin-orders-list" style="display:flex; flex-direction:column; gap:6px; max-height:250px; overflow-y:auto; font-size:11px;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Klik Refresh...</p>
        </div>
      </div>
      <div style="padding:11px; background:linear-gradient(135deg,var(--warn-soft),var(--accent-soft)); border:1px solid rgba(251,191,36,0.3); border-radius:9px;">
        <div class="section-head" style="color:var(--warn); margin-top:0;">Kelola Layanan VIP</div>
        <input type="hidden" id="vip-shop-edit-id" value="">
        <div style="display:flex; flex-direction:column; gap:7px;">
          <input type="text" id="vip-shop-name" placeholder="Nama layanan" class="inp">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px;">
            <input type="number" id="vip-shop-price" placeholder="Harga (Rp)" class="inp">
            <input type="number" id="vip-shop-days" placeholder="Limit request" class="inp">
          </div>
          <div style="display:flex; gap:7px;">
            <button onclick="handleSaveVipShop()" id="vip-shop-submit-btn" class="btn btn-sm" style="flex:1; background:var(--warn); color:#3a2800;">Tambah Layanan</button>
            <button onclick="resetVipShopForm()" id="vip-shop-cancel-btn" class="btn btn-ghost btn-sm hide">Batal</button>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin:9px 0 6px;">
          <div style="font-size:10px; color:var(--warn); font-weight:700; text-transform:uppercase;">Layanan VIP</div>
          <button onclick="loadAdminVipShop()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="admin-vip-shop-list" style="display:flex; flex-direction:column; gap:6px; max-height:180px; overflow-y:auto; font-size:11px;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Memuat...</p>
        </div>
      </div>
      <div style="padding:11px; background:linear-gradient(135deg,var(--info-soft),var(--accent-soft)); border:1px solid rgba(96,165,250,0.3); border-radius:9px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:9px;">
          <div class="section-head" style="color:var(--info); margin:0;">Konfirmasi Pembayaran</div>
          <button onclick="loadAdminTransactions()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="admin-transactions-list" style="display:flex; flex-direction:column; gap:6px; max-height:250px; overflow-y:auto; font-size:11px;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Memuat...</p>
        </div>
      </div>
      <div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:9px;">
          <div class="section-head" style="color:var(--warn); margin:0;">Daftar User</div>
          <button onclick="loadAllUsers()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <input type="text" id="user-search-input" oninput="filterUserList()" placeholder="Cari username/email..." class="inp" style="margin-bottom:7px;">
        <div style="display:flex; flex-wrap:wrap; gap:5px; margin-bottom:7px;">
          <button onclick="setUserFilter('all')" data-filter="all" class="user-filter-btn btn btn-xs" style="background:var(--accent); color:white;">Semua</button>
          <button onclick="setUserFilter('admin')" data-filter="admin" class="user-filter-btn btn btn-ghost btn-xs">Admin</button>
          <button onclick="setUserFilter('vip')" data-filter="vip" class="user-filter-btn btn btn-ghost btn-xs">VIP</button>
          <button onclick="setUserFilter('regular')" data-filter="regular" class="user-filter-btn btn btn-ghost btn-xs">Reguler</button>
          <button onclick="setUserFilter('empty')" data-filter="empty" class="user-filter-btn btn btn-ghost btn-xs">Limit Habis</button>
        </div>
        <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:5px; margin-bottom:7px; text-align:center;">
          <div style="padding:5px; background:var(--accent-soft); border:1px solid rgba(59,125,230,0.2); border-radius:6px;"><div style="font-size:8px; color:var(--accent); font-weight:700; text-transform:uppercase;">Total</div><div id="stat-total" class="mono" style="font-size:11px; font-weight:800;">-</div></div>
          <div style="padding:5px; background:var(--warn-soft); border:1px solid rgba(251,191,36,0.2); border-radius:6px;"><div style="font-size:8px; color:var(--warn); font-weight:700; text-transform:uppercase;">Admin</div><div id="stat-admins" class="mono" style="font-size:11px; font-weight:800; color:var(--warn);">-</div></div>
          <div style="padding:5px; background:var(--accent-soft); border:1px solid rgba(59,125,230,0.2); border-radius:6px;"><div style="font-size:8px; color:var(--accent); font-weight:700; text-transform:uppercase;">VIP</div><div id="stat-vips" class="mono" style="font-size:11px; font-weight:800; color:var(--accent);">-</div></div>
          <div style="padding:5px; background:var(--info-soft); border:1px solid rgba(96,165,250,0.2); border-radius:6px;"><div style="font-size:8px; color:var(--info); font-weight:700; text-transform:uppercase;">Habis</div><div id="stat-reset" class="mono" style="font-size:11px; font-weight:800; color:var(--info);">-</div></div>
        </div>
        <div id="all-users-list" style="display:flex; flex-direction:column; gap:6px; max-height:250px; overflow-y:auto; font-size:11px;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Klik Refresh...</p>
        </div>
      </div>
      <div>
        <div class="section-head" style="color:var(--warn);">Generate Redeem</div>
        <input type="text" id="gen-code" placeholder="NAMA-KODE" class="inp mono" style="margin-bottom:7px; text-transform:uppercase; font-weight:700;">
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px; margin-bottom:7px;">
          <input type="number" id="gen-quota-per-user" placeholder="Limit Request/user" class="inp" min="1">
          <input type="number" id="gen-max-claims" placeholder="Max klaim" class="inp" min="1">
        </div>
        <button onclick="handleCreateRedeem()" class="btn btn-sm" style="width:100%;">Generate Kode</button>
        <div style="display:flex; justify-content:space-between; align-items:center; margin:9px 0 6px;">
          <div style="font-size:10px; color:var(--warn); font-weight:700; text-transform:uppercase;">Kode Aktif</div>
          <button onclick="loadAdminRedeems()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="admin-redeem-list" style="display:flex; flex-direction:column; gap:6px; max-height:130px; overflow-y:auto; font-size:11px;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Memuat...</p>
        </div>
      </div>
      <div style="padding-top:12px; border-top:1px solid var(--line);">
        <div class="section-head" style="color:var(--warn);">Pengumuman</div>
        <input type="hidden" id="info-edit-id" value="">
        <input type="text" id="info-title" placeholder="Judul" class="inp" style="margin-bottom:7px;">
        <textarea id="info-content" placeholder="Isi pesan..." class="inp" style="height:80px; resize:none; margin-bottom:7px;"></textarea>
        <div style="display:flex; gap:7px;">
          <button id="info-submit-btn" onclick="handleSaveAnnouncement()" class="btn btn-sm" style="flex:1;">Publikasikan</button>
          <button id="info-cancel-btn" onclick="resetInfoForm()" class="btn btn-ghost btn-sm hide">Batal</button>
        </div>
        <div id="admin-info-list" style="display:flex; flex-direction:column; gap:6px; max-height:130px; overflow-y:auto; font-size:11px; margin-top:9px;"></div>
      </div>
      <div style="padding-top:12px; border-top:1px solid var(--line);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:9px;">
          <div class="section-head" style="color:var(--ok); margin:0;">Request Fitur</div>
          <button onclick="loadAdminFeatureRequests()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="admin-feature-requests-list" style="display:flex; flex-direction:column; gap:7px; max-height:250px; overflow-y:auto; font-size:11px;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Memuat...</p>
        </div>
      </div>
    </div>

    <div id="section-contact" class="hide card" style="display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0; color:var(--ok);">Hubungi Kami</div>
        <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
      </div>
      <p style="font-size:12px; color:var(--text-1); margin:0;">Butuh bantuan atau ingin order? Hubungi admin lewat tombol di bawah ini.</p>
      <div style="display:flex; flex-direction:column; gap:10px;">
        <a href="https://wa.me/+6283117916161" target="_blank" rel="noopener noreferrer" class="btn btn-ok" style="text-decoration:none;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
          WHATSAPP ADMIN
        </a>
        <a href="https://www.tiktok.com/@banggus.am.free?_r=1&amp;_t=ZS-9BaeozlKwnU" target="_blank" rel="noopener noreferrer" class="btn btn-ghost" style="text-decoration:none;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5"/></svg>
          TIKTOK ADMIN
        </a>
      </div>
    </div>

    <div id="section-announcement" class="hide card" style="display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0; color:var(--info);">Pengumuman</div>
        <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
      </div>
      <div id="user-announcement-container" style="display:flex; flex-direction:column; gap:9px; max-height:400px; overflow-y:auto;">
        <p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">Memuat...</p>
      </div>
    </div>

    <div id="section-request" class="hide card" style="display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--line);">
        <div class="section-head" style="margin:0; color:var(--ok);">Request Fitur</div>
        <button onclick="switchView('generator')" class="btn btn-ghost btn-xs">← Kembali</button>
      </div>
      <p style="font-size:12px; color:var(--text-1); margin:0;">Punya ide fitur baru? Kirim ke admin!</p>
      <div style="display:flex; flex-direction:column; gap:9px;">
        <input type="text" id="feature-request-title" placeholder="Nama fitur" class="inp">
        <textarea id="feature-request-desc" placeholder="Jelaskan fitur..." class="inp" style="height:100px; resize:none;"></textarea>
        <button onclick="handleSubmitFeatureRequest()" class="btn btn-ok">Kirim Request</button>
      </div>
      <div style="padding-top:12px; border-top:1px solid var(--line);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <div style="font-size:10px; color:var(--ok); font-weight:700; text-transform:uppercase;">Request Kamu</div>
          <button onclick="loadUserFeatureRequests()" class="btn btn-ghost btn-xs">Refresh</button>
        </div>
        <div id="user-feature-requests-list" style="display:flex; flex-direction:column; gap:7px; max-height:250px; overflow-y:auto;">
          <p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Memuat...</p>
        </div>
      </div>
    </div>
  </div>

  <div style="text-align:center; font-size:10px; color:var(--text-2); padding:10px 0; letter-spacing:0.08em; text-transform:uppercase; font-weight:600;">AM PREMIUM  • BANGGUS</div>
</div>

<script>
const BASE_QUOTA = 2;

let currentAuthMode = 'login';
let loggedInUsername = '';
let isAdminUser = false;
let isVipUser = false;
let selectedVideoFile = null;
let currentResultText = '';
let cachedUserList = [];
let currentUserFilter = 'all';
let quotaCountdownInterval = null;
let globalCountdownInterval = null;
let chatRefreshInterval = null;
let unreadChatCount = 0;
let lastChatMessageId = null;
let openReactPickerId = null;
let chatLongPressTimer = null;
let profileAvatarData = '';
const CHAT_REACT_MAP = { like:'👍', love:'❤️', haha:'😂', wow:'😮', sad:'😢', fire:'🔥' };
const CHAT_EMOJI_GROUPS = ${JSON.stringify(CHAT_EMOJI_GROUPS)};
const CHAT_EMOJI_BY_ID = {};
function chatEmojiId(emoji) { return 'e' + Array.from(String(emoji)).map(function(c) { return c.codePointAt(0).toString(16); }).join('-'); }
CHAT_EMOJI_GROUPS.forEach(function(g) { g.list.forEach(function(e) { CHAT_EMOJI_BY_ID[chatEmojiId(e)] = e; }); });
function chatReactionEmoji(key) { return CHAT_REACT_MAP[key] || CHAT_EMOJI_BY_ID[key] || ''; }
let reactPickerExpanded = false;
let reactPickerGroup = 0;
let currentView = 'generator';
let userQuotaData = { usedQuota: 0, bonusQuota: 0, totalQuota: BASE_QUOTA, nextResetTime: 0, lastResetTime: 0 };
let claimedRedeemCodes = {};
let currentTransactionId = null;
let cachedVipShopItems = [];
let myOrders = [];
let myOrdersCounts = null;
let allOrders = [];
let currentAdminOrderFilter = 'all';
let serverOnline = true;
let onlineUsersCount = 0;
let onlineHeartbeatInterval = null;
let onlinePollInterval = null;
let isPageVisible = true;
let statusPollInterval = null;
let videoPollInterval = null;
let lastStatusFetch = 0;
let lastVideoFetch = 0;
let lastChatFetch = 0;
let lastEmailsFetch = 0;
let lastRedeemsFetch = 0;
let lastAnnouncementsFetch = 0;
let lastMyOrdersFetch = 0;
let lastAdminOrdersFetch = 0;

// ====== NOTIFICATION STATE (BARU) ======
let notificationsEnabled = false;
let swRegistration = null;
let lastNotifAnnouncementId = null;
let lastNotifChatId = null;
let notifPollInterval = null;
let lastNotifStatus = 'online';
let currentNotifTitle = '';

const CACHE_DURATION = { status:30000, video:60000, chat:15000, emails:30000, redeems:60000, announcements:60000, myOrders:15000, adminOrders:15000, onlineUsers:15000 };
const memoryCache = {};

function getCached(key) {
  const entry = memoryCache[key];
  if (!entry) return null;
  if (Date.now() - entry.time > entry.duration) { delete memoryCache[key]; return null; }
  return entry.data;
}
function setCache(key, data, duration) { memoryCache[key] = { data, time: Date.now(), duration }; }

// ====== NOTIFICATION FUNCTIONS (BARU) ======
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

function updateNotifButton() {
  const btn = document.getElementById('notif-btn');
  const txt = document.getElementById('notif-text');
  if (!btn || !txt) return;
  if (!('Notification' in window)) { btn.classList.add('blocked'); txt.textContent = 'N/A'; btn.disabled = true; return; }
  if (Notification.permission === 'granted') {
    btn.classList.add('active'); btn.classList.remove('blocked'); txt.textContent = 'Notif ON';
  } else if (Notification.permission === 'denied') {
    btn.classList.add('blocked'); btn.classList.remove('active'); txt.textContent = 'Blocked';
  } else {
    btn.classList.remove('active'); btn.classList.remove('blocked'); txt.textContent = 'Notif';
  }
}

async function toggleNotifications() {
  if (!('Notification' in window)) return showToast('Browser tidak mendukung notifikasi.', 'error');
  if (Notification.permission === 'denied') return showToast('Notifikasi diblokir. Izinkan lewat setelan browser.', 'error', 5000);
  if (Notification.permission === 'granted') {
    // Toggle off (hanya state lokal, permission tetap granted)
    notificationsEnabled = !notificationsEnabled;
    localStorage.setItem('notifEnabled', notificationsEnabled ? '1' : '0');
    if (notificationsEnabled) { showToast('Notifikasi diaktifkan kembali.', 'success'); startNotifPolling(); registerNotificationToServer(); }
    else { showToast('Notifikasi dinonaktifkan sementara.', 'info'); stopNotifPolling(); unsubscribeFromPush(); }
    updateNotifButton();
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      notificationsEnabled = true;
      localStorage.setItem('notifEnabled', '1');
      await registerServiceWorker();
      await registerNotificationToServer();
      startNotifPolling();
      showToast('Notifikasi browser aktif!', 'success');
      // Notifikasi perkenalan
      showBrowserNotification('Notifikasi Aktif', 'Kamu akan menerima pemberitahuan pengumuman, chat, dan update server.');
    } else {
      showToast('Izin notifikasi ditolak.', 'error');
    }
  } catch (e) { showToast('Gagal mengaktifkan notifikasi.', 'error'); }
  updateNotifButton();
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  if (swRegistration) return swRegistration;
  try {
    // Service Worker asli dari server (/sw.js) agar notifikasi push tetap masuk walau tab ditutup
    swRegistration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    try { await navigator.serviceWorker.ready; } catch (e) {}
    return swRegistration;
  } catch (e) { console.warn('SW register failed:', e); return null; }
}

// ====== WEB PUSH (VAPID) - CLIENT ======
async function subscribeToPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
  if (!loggedInUsername || !('Notification' in window) || Notification.permission !== 'granted') return false;
  try {
    const reg = await registerServiceWorker();
    if (!reg || !reg.pushManager) return false;
    const keyRes = await fetch('/api/push/public-key');
    const keyData = await keyRes.json();
    if (!keyData.success || !keyData.publicKey) return false;
    const wantKey = urlBase64ToUint8Array(keyData.publicKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      const cur = (sub.options && sub.options.applicationServerKey) ? new Uint8Array(sub.options.applicationServerKey) : null;
      let same = !!cur && cur.length === wantKey.length;
      if (same) { for (let i = 0; i < cur.length; i++) { if (cur[i] !== wantKey[i]) { same = false; break; } } }
      if (!same) { try { await sub.unsubscribe(); } catch (e) {} sub = null; }
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wantKey });
    const res = await fetch('/api/push/subscribe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: loggedInUsername, token: localStorage.getItem('authToken') || '', subscription: sub.toJSON(), enableAnnouncements: true, enableChat: true, enableStatus: true })
    });
    const data = await res.json();
    return !!data.success;
  } catch (e) { console.warn('Push subscribe gagal:', e); return false; }
}

async function unsubscribeFromPush() {
  try {
    if (!('serviceWorker' in navigator)) return;
    const reg = swRegistration || await navigator.serviceWorker.getRegistration('/');
    const sub = (reg && reg.pushManager) ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;
    const endpoint = sub.endpoint;
    if (loggedInUsername) {
      try {
        await fetch('/api/push/unsubscribe', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: loggedInUsername, token: localStorage.getItem('authToken') || '', endpoint })
        });
      } catch (e) {}
    }
    try { await sub.unsubscribe(); } catch (e) {}
  } catch (e) {}
}

// Pesan dari Service Worker saat push masuk: segarkan data di halaman secara real-time
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', function(ev) {
    const d = ev.data || {};
    if (d.type !== 'push') return;
    try {
      if (d.kind === 'chat') { if (currentView === 'chat') loadGlobalChat(true); else checkNewChatMessages(); }
      else if (d.kind === 'announcement') { loadUserAnnouncements(true); }
      else if (d.kind === 'status') { fetchServerStatus(true); }
    } catch (e) {}
  });
}

async function registerNotificationToServer() {
  if (!loggedInUsername || !notificationsEnabled) return;
  try {
    await fetch('/api/notifications/register', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ username: loggedInUsername, enableAnnouncements: true, enableChat: true, enableStatus: true })
    });
  } catch(e) {}
  try { await subscribeToPush(); } catch(e) {}
}

async function showBrowserNotification(title, body, options = {}) {
  if (!notificationsEnabled || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && !options.force) return; // jangan ganggu saat tab aktif
  try {
    const reg = swRegistration || await registerServiceWorker();
    const notifOptions = {
      body: body, icon: '', badge: '', tag: options.tag || 'am-premium',
      data: { url: options.url || '/' }, vibrate: [100, 50, 100],
      requireInteraction: !!options.requireInteraction
    };
    if (reg) await reg.showNotification(title, notifOptions);
    else new Notification(title, notifOptions);
    currentNotifTitle = title;
  } catch(e) { try { new Notification(title, { body: body }); } catch(_) {} }
}

async function startNotifPolling() {
  if (notifPollInterval) clearInterval(notifPollInterval);
  if (!notificationsEnabled) return;
  await checkNotifUpdates();
  notifPollInterval = setInterval(() => { if (isPageVisible !== undefined) checkNotifUpdates(); }, 25000);
}
function stopNotifPolling() { if (notifPollInterval) { clearInterval(notifPollInterval); notifPollInterval = null; } }

async function checkNotifUpdates() {
  if (!notificationsEnabled || Notification.permission !== 'granted') return;
  try {
    // 1) Cek pengumuman baru
    const annRes = await fetch('/api/announcements');
    const annData = await annRes.json();
    if (annData.success && annData.announcements) {
      const entries = Object.entries(annData.announcements).sort((a,b) => b[1].timestamp - a[1].timestamp);
      if (entries.length > 0) {
        const latest = entries[0];
        const latestId = latest[0];
        if (lastNotifAnnouncementId && latestId !== lastNotifAnnouncementId) {
          showBrowserNotification('Pengumuman Baru: ' + latest[1].title, latest[1].content.substring(0, 180), { tag: 'ann-' + latestId, requireInteraction: true });
        }
        lastNotifAnnouncementId = latestId;
      }
    }
    // 2) Cek chat global baru (dari user lain)
    if (loggedInUsername) {
      const chatRes = await fetch('/api/chat/messages');
      const chatData = await chatRes.json();
      if (chatData.success && chatData.messages) {
        const entries = Object.entries(chatData.messages).sort((a,b) => a[1].timestamp - b[1].timestamp);
        if (entries.length > 0) {
          const latest = entries[entries.length - 1];
          const latestId = latest[0];
          if (lastNotifChatId && latestId !== lastNotifChatId && latest[1].username !== loggedInUsername) {
            showBrowserNotification('' + latest[1].username, latest[1].message.substring(0, 160), { tag: 'chat-' + latestId });
            unreadChatCount++; updateChatBadge();
          }
          lastNotifChatId = latestId;
        }
      }
    }
    // 3) Cek perubahan status server
    const stRes = await fetch('/api/status');
    const stData = await stRes.json();
    if (stData.status !== lastNotifStatus) {
      if (lastNotifStatus === 'online' && stData.status === 'offline') showBrowserNotification('Server Offline', 'Server sedang offline. Generator dinonaktifkan.', { tag: 'status', force: true });
      else if (lastNotifStatus === 'offline' && stData.status === 'online') showBrowserNotification('Server Online', 'Server sudah online kembali!', { tag: 'status', force: true });
      lastNotifStatus = stData.status;
    }
  } catch(e) {}
}

// ====== END NOTIFICATION FUNCTIONS ======

document.addEventListener('visibilitychange', () => {
  isPageVisible = !document.hidden;
  if (isPageVisible) {
    if (loggedInUsername) sendOnlineHeartbeat();
    if (currentView === 'generator') fetchServerStatus(true);
    if (currentView === 'chat') loadGlobalChat(true);
    if (currentView === 'vipshop') loadUserTransactions();
    if (currentView === 'orders') loadMyOrders(true);
  }
});

function showToast(message, type = 'info', duration = 3000) {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = 'toast toast-' + type;
  toast.innerHTML = '<span>' + message + '</span>';
  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 350); }, duration);
}

async function sendOnlineHeartbeat() {
  if (!loggedInUsername) return;
  try {
    const res = await fetch('/api/online/heartbeat', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername }) });
    const data = await res.json();
    if (data.success) updateOnlineCount(data.count);
  } catch(e) {}
}

async function fetchOnlineCount() {
  try {
    const res = await fetch('/api/online/count');
    const data = await res.json();
    if (data.success) updateOnlineCount(data.count);
  } catch(e) {}
}

function updateOnlineCount(count) {
  onlineUsersCount = count;
  const topPill = document.getElementById('online-pill-top');
  const topCount = document.getElementById('online-count-top');
  if (topPill && topCount) {
    topCount.textContent = count;
    if (count > 0) topPill.classList.remove('hide');
    else topPill.classList.add('hide');
  }
  const chatCount = document.getElementById('chat-online-count');
  if (chatCount) chatCount.textContent = '' + count + ' user online';
}

function startOnlineTracking() {
  if (onlineHeartbeatInterval) clearInterval(onlineHeartbeatInterval);
  if (onlinePollInterval) clearInterval(onlinePollInterval);
  sendOnlineHeartbeat();
  onlineHeartbeatInterval = setInterval(() => { if (isPageVisible && loggedInUsername) sendOnlineHeartbeat(); }, 20000);
  onlinePollInterval = setInterval(() => { if (isPageVisible) fetchOnlineCount(); }, CACHE_DURATION.onlineUsers);
}

function stopOnlineTracking() {
  if (onlineHeartbeatInterval) { clearInterval(onlineHeartbeatInterval); onlineHeartbeatInterval = null; }
  if (onlinePollInterval) { clearInterval(onlinePollInterval); onlinePollInterval = null; }
}

async function markOffline() {
  if (!loggedInUsername) return;
  try { await fetch('/api/online/offline', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername }) }); } catch(e) {}
}

window.addEventListener('beforeunload', () => {
  if (loggedInUsername) navigator.sendBeacon('/api/online/offline', JSON.stringify({ username: loggedInUsername }));
});

function toggleMenu() {
  const drawer = document.getElementById('nav-drawer');
  const overlay = document.getElementById('drawer-overlay');
  drawer.classList.toggle('open');
  overlay.classList.toggle('hide');
}

function switchView(viewName) {
  if (isFeatureHidden(VIEW_FEATURE_ID[viewName])) viewName = getFallbackView();
  currentView = viewName;
  featureUrlSync(viewName);
  document.body.classList.toggle('chat-wide', viewName === 'chat');
  document.querySelectorAll('[data-nav]').forEach(el => { el.classList.toggle('active', el.dataset.nav === viewName); });
  { const dr = document.getElementById('nav-drawer'); if (dr && dr.classList.contains('open')) toggleMenu(); }
  ['terminal-view','section-profile','section-announcement','section-chat','section-admin','section-request','section-vipshop','section-hdfoto','section-hdvideo','section-orders','section-contact','section-analytics','section-capcutpro','section-instagramLikes','section-channelVote'].forEach(id => { const el = document.getElementById(id); if (el) el.classList.add('hide'); });
  if (viewName === 'generator') document.getElementById('terminal-view').classList.remove('hide');
  else if (viewName === 'orders') { document.getElementById('section-orders').classList.remove('hide'); loadMyOrders(); }
  else if (viewName === 'hdfoto') { document.getElementById('section-hdfoto').classList.remove('hide'); updateHdQuotaDisplay(); }
  else if (viewName === 'hdvideo') { document.getElementById('section-hdvideo').classList.remove('hide'); updateHvQuotaDisplay(); loadHvAccess(); }
  else if (viewName === 'capcutpro') { document.getElementById('section-capcutpro').classList.remove('hide'); loadCapcutAccess(); }
  else if (viewName === 'instagramLikes') { document.getElementById('section-instagramLikes').classList.remove('hide'); loadInstagramLikesAccess(); }
  else if (viewName === 'channelVote') { document.getElementById('section-channelVote').classList.remove('hide'); loadChannelVoteAccess(); }
  else if (viewName === 'vipshop') {
    document.getElementById('section-vipshop').classList.remove('hide');
    loadVipShopItems(); loadUserTransactions();
  }
  else if (viewName === 'profile') { document.getElementById('section-profile').classList.remove('hide'); loadVerifiedEmails(); }
  else if (viewName === 'announcement') { document.getElementById('section-announcement').classList.remove('hide'); loadUserAnnouncements(); }
  else if (viewName === 'contact') { document.getElementById('section-contact').classList.remove('hide'); }
  else if (viewName === 'request') { document.getElementById('section-request').classList.remove('hide'); loadUserFeatureRequests(); }
  else if (viewName === 'chat') { document.getElementById('section-chat').classList.remove('hide'); loadGlobalChat(true); unreadChatCount = 0; updateChatBadge(); }
  else if (viewName === 'admin') {
    if (!isAdminUser) return showToast('Akses ditolak!', 'error');
    document.getElementById('section-admin').classList.remove('hide');
    loadAdminRedeems(); loadAdminAnnouncements(); loadAdminVipList(); loadAllUsers(); loadVipAccounts(); loadAdminFeatureRequests(); loadAdminVipShop(); loadAdminTransactions(); loadAdminOrders(); loadAdminFeatureAccess();
  }
  else if (viewName === 'analytics') {
    if (!isAdminUser) return showToast('Akses ditolak!', 'error');
    document.getElementById('section-analytics').classList.remove('hide');
    startAdminAnalytics();
  }
}

// ====== CAPCUT PRO ======
async function loadCapcutAccess() {
  const textEl = document.getElementById('capcut-access-text');
  const btn = document.getElementById('btn-capcut-pro');
  if (!textEl || !btn) return;
  try {
    const res = await fetch('/api/feature-access?feature=capcutPro&username=' + encodeURIComponent(loggedInUsername || ''));
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Gagal memuat akses');
    textEl.innerText = data.vipOnly ? 'Khusus VIP' : 'Tersedia untuk user';
    if (!data.enabled && !isAdminUser) { refreshFeatureVisibility(); return; }
    else if (data.vipOnly && !isVipUser && !isAdminUser) { btn.disabled = true; btn.innerText = 'Khusus VIP'; }
    else { btn.disabled = false; btn.innerText = 'Aktifkan CapCut Pro'; }
  } catch (e) { textEl.innerText = 'Gagal memuat akses'; }
}

async function handleCapcutPro() {
  if (!loggedInUsername) return showToast('Harus login!', 'error');
  const btn = document.getElementById('btn-capcut-pro');
  const loading = document.getElementById('capcut-loading');
  const result = document.getElementById('capcut-result');
  btn.disabled = true; loading.classList.remove('hide'); result.classList.add('hide');
  try {
    const token = localStorage.getItem('authToken') || '';
    const referral = String(document.getElementById('capcut-referral')?.value || 'referral').trim() || 'referral';
    const url = '/api/capcut-pro?username=' + encodeURIComponent(loggedInUsername) + '&token=' + encodeURIComponent(token) + '&referral=' + encodeURIComponent(referral);
    const res = await fetch(url);
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'CapCut Pro gagal diproses');
    result.innerHTML = '<div style="padding:10px;border:1px solid rgba(34,197,94,.3);border-radius:8px;background:var(--ok-soft);font-size:12px;word-break:break-word;">' + escapeHtml(data.message || 'Berhasil diproses.') + '</div>';
    result.classList.remove('hide');
    if (data.quotaInfo) updateQuotaDisplay(data.quotaInfo);
    showToast('CapCut Pro berhasil diproses!', 'success');
  } catch (e) { showToast(e.message || 'Gagal', 'error'); }
  finally { loading.classList.add('hide'); btn.disabled = false; loadCapcutAccess(); }
}

async function loadInstagramLikesAccess() {
  const textEl = document.getElementById('ig-access-text');
  const btn = document.getElementById('btn-instagram-likes');
  if (!textEl || !btn || !loggedInUsername) return;
  try {
    const res = await fetch('/api/feature-access?feature=instagramLikes&username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Gagal memuat akses');
    textEl.innerText = data.vipOnly ? 'Khusus VIP' : 'Tersedia untuk user';
    if (!data.enabled && !isAdminUser) { refreshFeatureVisibility(); return; }
    if (data.vipOnly && !data.isVip && !isAdminUser) {
      btn.disabled = true; btn.innerText = 'Khusus VIP';
    } else {
      btn.disabled = false; btn.innerText = 'Kirim Instagram Likes';
    }
  } catch (e) { textEl.innerText = 'Gagal memuat akses fitur'; }
}

async function handleInstagramLikes() {
  if (!loggedInUsername) return showToast('Harus login!', 'error');
  const postUrl = String(document.getElementById('ig-post-url').value || '').trim();
  const quantity = Number(document.getElementById('ig-quantity').value || 20);
  const speed = Number(document.getElementById('ig-speed').value || -1);
  if (!/^https?:\\/\\/(www\\.)?instagram\\.com\\/(p|reel|reels|tv)\\/[A-Za-z0-9_-]+\\/?/i.test(postUrl))
    return showToast('Masukkan URL postingan Instagram yang valid dan publik.', 'error');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000)
    return showToast('Jumlah likes harus antara 1 sampai 1000.', 'error');
  if (![-1, 0, 1].includes(speed)) return showToast('Speed tidak valid.', 'error');
  const btn = document.getElementById('btn-instagram-likes');
  const loading = document.getElementById('ig-loading');
  const result = document.getElementById('ig-result');
  btn.disabled = true; loading.classList.remove('hide'); result.classList.add('hide');
  try {
    const res = await fetch('/api/instagram-likes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: loggedInUsername, token: localStorage.getItem('authToken') || '', postUrl, quantity, speed })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Instagram Likes gagal diproses');
    result.innerHTML = '<div style="padding:10px;border:1px solid rgba(34,197,94,.3);border-radius:8px;background:var(--ok-soft);font-size:12px;word-break:break-word;">' + escapeHtml(data.message || 'Instagram Likes berhasil diproses.') + '</div>';
    result.classList.remove('hide');
    if (data.quotaInfo) updateQuotaDisplay(data.quotaInfo);
    showToast('Instagram Likes berhasil diproses!', 'success');
  } catch (e) { showToast(e.message || 'Instagram Likes gagal', 'error'); }
  finally { loading.classList.add('hide'); btn.disabled = false; loadInstagramLikesAccess(); }
}

// ====== VOTE SALURAN ======
async function loadChannelVoteAccess() {
  const textEl = document.getElementById('cv-access-text');
  const btn = document.getElementById('btn-channel-vote');
  if (!textEl || !btn || !loggedInUsername) return;
  try {
    const res = await fetch('/api/feature-access?feature=channelVote&username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Gagal memuat akses');
    textEl.innerText = data.vipOnly ? 'Khusus VIP' : 'Tersedia untuk user';
    if (!data.enabled && !isAdminUser) { refreshFeatureVisibility(); return; }
    if (data.vipOnly && !data.isVip && !isAdminUser) {
      btn.disabled = true; btn.innerText = 'Khusus VIP';
    } else {
      btn.disabled = false; btn.innerText = 'Kirim Vote Saluran';
    }
  } catch (e) { textEl.innerText = 'Gagal memuat akses fitur'; }
}

async function handleChannelVote() {
  if (!loggedInUsername) return showToast('Harus login!', 'error');
  const url = String(document.getElementById('cv-url').value || '').trim();
  const number = String(document.getElementById('cv-number').value || '').trim();
  const count = Number(document.getElementById('cv-count').value || 10);
  if (!/^https?:\\/\\/\\S+$/i.test(url))
    return showToast('Masukkan URL postingan polling saluran yang valid (http/https).', 'error');
  if (!/^\\d+$/.test(number) || Number(number) < 1)
    return showToast('Nomor opsi vote harus angka mulai dari 1.', 'error');
  if (!Number.isInteger(count) || count < 1 || count > 10)
    return showToast('Jumlah vote harus antara 1 sampai 10.', 'error');
  const btn = document.getElementById('btn-channel-vote');
  const loading = document.getElementById('cv-loading');
  const result = document.getElementById('cv-result');
  btn.disabled = true; loading.classList.remove('hide'); result.classList.add('hide');
  let data = null;
  try {
    try {
      const res = await fetch('/api/channel-vote', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: loggedInUsername, token: localStorage.getItem('authToken') || '', url: url, number: number, count: count })
      });
      data = await res.json();
    } catch (e) {
      data = { success:false, message:'Tidak dapat terhubung ke server Vote Saluran. Coba lagi beberapa saat.' };
    }
    if (data.success) {
      let extra = '';
      if (data.data) extra = '<div style="font-size:10.5px;color:var(--text-2);margin-top:6px;">' + data.data.successCount + '/' + data.data.requested + ' vote terkirim · opsi #' + escapeHtml(String(data.data.option)) + '</div>';
      result.innerHTML = '<div style="padding:10px;border:1px solid rgba(34,197,94,.3);border-radius:8px;background:var(--ok-soft);font-size:12px;word-break:break-word;">' + escapeHtml(data.message || 'Vote Saluran berhasil diproses.') + extra + '</div>';
      result.classList.remove('hide');
      if (data.quotaInfo) updateQuotaDisplay(data.quotaInfo);
      showToast('Vote Saluran berhasil diproses!', 'success');
    } else {
      if (data.quotaInfo) updateQuotaDisplay(data.quotaInfo);
      let extra = '';
      if (data.data) extra = '<div style="font-size:10.5px;color:var(--text-2);margin-top:6px;">' + data.data.successCount + '/' + data.data.requested + ' vote terkirim · opsi #' + escapeHtml(String(data.data.option)) + '</div>';
      result.innerHTML = '<div style="padding:10px;border:1px solid rgba(248,113,113,.3);border-radius:8px;background:var(--err-soft);font-size:12px;word-break:break-word;">' + escapeHtml(data.message || 'Vote Saluran gagal diproses.') + extra + '</div>';
      result.classList.remove('hide');
      showToast(data.message || 'Vote Saluran gagal', 'error', 4500);
    }
  } finally { loading.classList.add('hide'); btn.disabled = false; loadChannelVoteAccess(); }
}

// ====== VISIBILITAS FITUR OTOMATIS ======
// Fitur yang dinonaktifkan admin langsung hilang (menu + halaman) tanpa pesan "fitur dinonaktifkan".
const VIEW_FEATURE_ID = { generator:'generator', hdfoto:'hdfoto', hdvideo:'hdvideo', capcutpro:'capcutPro', instagramLikes:'instagramLikes', channelVote:'channelVote' };
const FEATURE_VIEW_ORDER = ['generator', 'hdfoto', 'hdvideo', 'capcutpro', 'instagramLikes', 'channelVote'];
const FEATURE_SECTION_IDS = { generator:'terminal-view', hdfoto:'section-hdfoto', hdvideo:'section-hdvideo', capcutpro:'section-capcutpro', instagramLikes:'section-instagramLikes', channelVote:'section-channelVote' };
let featureAccessMap = null;
let featureVisibilityTimer = null;

function isFeatureHidden(featureId) {
  if (!featureId || isAdminUser || !featureAccessMap) return false;
  // Menu Alight Motion selalu tampil untuk user (tidak ikut disembunyikan admin)
  if (featureId === 'generator') return false;
  var f = featureAccessMap[featureId];
  return !!(f && f.enabled === false);
}

function getFallbackView() {
  for (var i = 0; i < FEATURE_VIEW_ORDER.length; i++) {
    var v = FEATURE_VIEW_ORDER[i];
    if (!isFeatureHidden(VIEW_FEATURE_ID[v])) return v;
  }
  return 'profile';
}

function applyFeatureVisibility() {
  FEATURE_VIEW_ORDER.forEach(function(v) {
    var hidden = isFeatureHidden(VIEW_FEATURE_ID[v]);
    document.querySelectorAll('[data-nav="' + v + '"]').forEach(function(el) { el.style.display = hidden ? 'none' : ''; });
    if (hidden) {
      var sec = document.getElementById(FEATURE_SECTION_IDS[v]);
      if (sec) sec.classList.add('hide');
      if (currentView === v) openFeatureView(getFallbackView());
    }
  });
}

async function refreshFeatureVisibility() {
  if (!loggedInUsername) return;
  try {
    const res = await fetch('/api/feature-access?all=1&username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (data && data.success && data.features) { featureAccessMap = data.features; applyFeatureVisibility(); }
  } catch (e) {}
}

function startFeatureVisibilityPolling() {
  if (featureVisibilityTimer) clearInterval(featureVisibilityTimer);
  featureVisibilityTimer = setInterval(function() {
    if (typeof isPageVisible === 'undefined' || isPageVisible) refreshFeatureVisibility();
  }, 8000);
}

async function loadAdminFeatureAccess() {
  const box = document.getElementById('admin-feature-access-list');
  if (!box || !isAdminUser) return;
  try {
    const res = await fetch('/api/admin/feature-access?username=' + encodeURIComponent(loggedInUsername) + '&token=' + encodeURIComponent(localStorage.getItem('authToken') || ''));
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Gagal');
    const featureOrder = ['generator','hdfoto','hdvideo','capcutPro','instagramLikes','channelVote'];
    const names = { generator:'Alight Motion Premium', hdfoto:'HD Foto', hdvideo:'HD Video', capcutPro:'CapCut Pro', instagramLikes:'Instagram Likes', channelVote:'Vote Saluran' };
    box.innerHTML = featureOrder.map(id => {
      const f = data.features[id] || {enabled:true,vipOnly:false};
      return '<div style="padding:9px;border:1px solid var(--line);border-radius:8px;background:var(--bg-0);"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center;"><div><b>' + escapeHtml(names[id] || id) + '</b><div style="font-size:9.5px;color:var(--text-2);">Atur akses fitur user</div></div><span class="badge ' + (f.enabled ? 'badge-ok' : 'badge-err') + '">' + (f.enabled ? 'AKTIF' : 'MATI') + (f.vipOnly ? ' • VIP' : '') + '</span></div><div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-top:8px;"><button class="btn btn-xs" onclick="saveFeatureAccess(\\'' + id + '\\',true,false)">Semua User</button><button class="btn btn-xs" onclick="saveFeatureAccess(\\'' + id + '\\',true,true)">VIP Saja</button><button class="btn btn-ghost btn-xs" onclick="saveFeatureAccess(\\'' + id + '\\',false,' + (!!f.vipOnly) + ')">Nonaktifkan</button></div></div>';
    }).join('');
  } catch (e) { box.innerHTML = '<div style="font-size:11px;color:var(--err);">Gagal memuat pengaturan.</div>'; }
}

async function saveFeatureAccess(featureId, enabled, vipOnly) {
  try {
    const res = await fetch('/api/admin/feature-access', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, token: localStorage.getItem('authToken') || '', featureId, enabled, vipOnly }) });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Gagal menyimpan');
    showToast('Pengaturan fitur disimpan', 'success');
    loadAdminFeatureAccess();
    refreshFeatureVisibility();
  } catch (e) { showToast(e.message || 'Gagal', 'error'); }
}

// ====== ENDPOINT / URL TIAP FITUR (sisi klien) ======
const FEATURE_PATHS = ${JSON.stringify(FEATURE_PATHS)};
const FEATURE_ROUTE_MAP = ${JSON.stringify(FEATURE_ROUTE_MAP)};
let featureUrlSilent = false;

function normalizeClientFeaturePath(p) {
  var s = String(p || '/').toLowerCase();
  while (s.length > 1 && s.charAt(s.length - 1) === '/') s = s.slice(0, -1);
  return s;
}

function featureUrlSync(viewName) {
  if (featureUrlSilent) return;
  if ((viewName === 'admin' || viewName === 'analytics') && !isAdminUser) return;
  var target = FEATURE_PATHS[viewName];
  if (!target || location.pathname === target) return;
  try { history.pushState({ view: viewName }, '', target); } catch (e) {}
}

function openFeatureView(viewName) {
  var drawer = document.getElementById('nav-drawer');
  var wasOpen = !!(drawer && drawer.classList.contains('open'));
  featureUrlSilent = true;
  try { switchView(viewName); } catch (e) {}
  featureUrlSilent = false;
  if (!wasOpen && drawer && drawer.classList.contains('open')) toggleMenu();
}

function applyFeatureRoute() {
  var view = FEATURE_ROUTE_MAP[normalizeClientFeaturePath(location.pathname)];
  if (!view) return;
  if (isFeatureHidden(VIEW_FEATURE_ID[view])) view = getFallbackView();
  if ((view === 'admin' || view === 'analytics') && !isAdminUser) {
    showToast('Akses ditolak!', 'error');
    try { history.replaceState({ view: 'generator' }, '', FEATURE_PATHS.generator); } catch (e) {}
    return;
  }
  if (view !== 'generator') openFeatureView(view);
  if (location.pathname !== FEATURE_PATHS[view]) {
    try { history.replaceState({ view: view }, '', FEATURE_PATHS[view]); } catch (e) {}
  }
}

window.addEventListener('popstate', function() {
  if (!loggedInUsername) return;
  var view = FEATURE_ROUTE_MAP[normalizeClientFeaturePath(location.pathname)] || 'generator';
  if ((view === 'admin' || view === 'analytics') && !isAdminUser) view = 'generator';
  openFeatureView(view);
});

function guardServerOnline(featureName) {
  if (serverOnline || isAdminUser) return true;
  showToast('Server offline — ' + featureName + ' tidak tersedia.', 'error', 4000);
  return false;
}

async function loadMyOrders(force = false) {
  if (!loggedInUsername) return;
  const now = Date.now();
  if (!force && now - lastMyOrdersFetch < CACHE_DURATION.myOrders) {
    const cached = getCached('myOrders');
    if (cached) { myOrders = cached; renderMyOrders(); return; }
  }
  const container = document.getElementById('my-orders-list');
  if (container) container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px;">Memuat...</p>';
  try {
    const res = await fetch('/api/orders/my?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (data.success && data.orders) { myOrders = data.orders; myOrdersCounts = data.counts || null; lastMyOrdersFetch = now; setCache('myOrders', myOrders, CACHE_DURATION.myOrders); renderMyOrders(); }
    else if (container) container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">Belum ada orderan</p>';
  } catch(e) {
    if (container) container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:12px;">Gagal</p>';
  }
}

function renderMyOrders() {
  const container = document.getElementById('my-orders-list');
  if (!container) return;
  const search = (document.getElementById('order-search-input')?.value || '').toLowerCase().trim();
  let filtered = myOrders;
  if (search) filtered = myOrders.filter(o => (o.orderId||'').toLowerCase().includes(search) || (o.type||'').toLowerCase().includes(search) || (o.detail||'').toLowerCase().includes(search));
  const totalCount = myOrdersCounts ? myOrdersCounts.total : myOrders.length;
  const amCount = myOrdersCounts ? myOrdersCounts.am : myOrders.filter(o => o.type === 'am').length;
  document.getElementById('my-orders-total').innerText = Number(totalCount).toLocaleString('id-ID');
  document.getElementById('my-orders-am').innerText = Number(amCount).toLocaleString('id-ID');
  if (filtered.length === 0) { container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">' + (search ? 'Tidak cocok' : 'Belum ada') + '</p>'; return; }
  container.innerHTML = filtered.map(o => {
        const typeLabel = o.type === 'am' ? 'Alight Motion' : o.type === 'hd' ? 'HD Foto' : o.type === 'hdvideo' ? 'HD Video' : o.type === 'capcut' ? 'CapCut Pro' : o.type === 'ngl' ? 'NGL Spam' : o.type === 'instagram-likes' ? 'Instagram Likes' : o.type === 'channel-vote' ? 'Vote Saluran' : o.type === 'apk' ? 'APK Build' : 'Unknown';
    const typeBadge = o.type === 'am' ? 'badge-accent' : (o.type === 'hd' || o.type === 'hdvideo') ? 'badge-ok' : (o.type === 'instagram-likes' || o.type === 'channel-vote') ? 'badge-info' : o.type === 'apk' ? 'badge-warn' : 'badge-muted';
    const timeStr = new Date(o.timestamp).toLocaleString('id-ID', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
    return '<div class="hist-item">' +
      '<div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">' +
        '<div class="hist-item-order-id">' + escapeHtml(o.orderId) + '</div>' +
        '<span class="badge ' + typeBadge + '">' + typeLabel + '</span>' +
      '</div>' +
      '<div style="padding:8px 10px; background:var(--bg-0); border-radius:7px; margin-bottom:7px;"><div style="font-size:9px; color:var(--text-2); text-transform:uppercase; font-weight:700; margin-bottom:2px;">Detail</div><div class="mono" style="font-size:11px; word-break:break-all;">' + escapeHtml(o.detail || '-') + '</div></div>' +
      (o.result ? '<div style="padding:8px 10px; background:var(--info-soft); border-radius:7px; margin-bottom:7px;"><div style="font-size:9px; color:var(--info); text-transform:uppercase; font-weight:700; margin-bottom:2px;">Hasil</div><div class="mono" style="font-size:10px; word-break:break-all;">' + escapeHtml(o.result.substring(0, 200)) + (o.result.length > 200 ? '...' : '') + '</div></div>' : '') +
      '<div style="display:flex; justify-content:space-between; align-items:center; font-size:9px; color:var(--text-2); padding-top:6px; border-top:1px solid var(--line);"><span>' + timeStr + '</span><span class="badge badge-ok" style="font-size:9px;">Sukses</span></div>' +
    '</div>';
  }).join('');
}

async function loadAdminOrders(force = false) {
  if (!isAdminUser) return;
  const now = Date.now();
  if (!force && now - lastAdminOrdersFetch < CACHE_DURATION.adminOrders) {
    const cached = getCached('adminOrders');
    if (cached) { allOrders = cached; renderAdminOrders(); return; }
  }
  const container = document.getElementById('admin-orders-list');
  if (container) container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Memuat...</p>';
  try {
    const res = await fetch('/api/admin/orders?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (data.success && data.orders) { allOrders = data.orders; lastAdminOrdersFetch = now; setCache('adminOrders', allOrders, CACHE_DURATION.adminOrders); renderAdminOrders(); }
    else if (container) container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Belum ada</p>';
  } catch(e) {
    if (container) container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:8px;">Gagal</p>';
  }
}

function setAdminOrderFilter(filter) {
  currentAdminOrderFilter = filter;
  document.querySelectorAll('.admin-order-filter').forEach(btn => {
    const isActive = btn.dataset.afilter === filter;
    btn.style.background = isActive ? 'var(--info)' : '';
    btn.style.color = isActive ? 'white' : '';
  });
  renderAdminOrders();
}

function renderAdminOrders() {
  const container = document.getElementById('admin-orders-list');
  if (!container) return;
  const search = (document.getElementById('admin-order-search')?.value || '').toLowerCase().trim();
  let filtered = allOrders;
  if (currentAdminOrderFilter !== 'all') filtered = filtered.filter(o => o.type === currentAdminOrderFilter);
  if (search) filtered = filtered.filter(o => (o.orderId||'').toLowerCase().includes(search) || (o.username||'').toLowerCase().includes(search) || (o.detail||'').toLowerCase().includes(search));
  if (filtered.length === 0) { container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Tidak ada</p>'; return; }
  container.innerHTML = filtered.slice(0, 100).map(o => {
        const timeStr = new Date(o.timestamp).toLocaleString('id-ID', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
    return '<div style="padding:8px 10px; background:var(--bg-0); border:1px solid var(--line-2); border-radius:7px;">' +
      '<div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:4px;">' +
        '<div style="flex:1; min-width:0;"><div class="mono" style="font-size:10px; font-weight:700; color:var(--info);">' + escapeHtml(o.orderId) + '</div><div style="font-size:9px; color:var(--text-2);">oleh <strong style="color:var(--text-0);">' + escapeHtml(o.username) + '</strong></div></div>' +
      '</div>' +
      '<div class="mono" style="font-size:10px; color:var(--text-1); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + escapeHtml(o.detail || '-') + '</div>' +
      '<div style="font-size:8.5px; color:var(--text-2); margin-top:3px;">' + timeStr + '</div>' +
    '</div>';
  }).join('');
}

// ====== HD FOTO ======
let hdSelectedDataUrl = '';
let hdSelectedFileName = '';
let hdResultDataUrl = '';
let hdResultMime = 'image/png';
let hdProgressTimer = null;
const HD_MAX_FILE_BYTES = 8 * 1024 * 1024;
const HD_ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function updateHdQuotaDisplay() {
  const el = document.getElementById('hd-quota-display');
  if (el) {
    { const remain = Math.max(0, userQuotaData.totalQuota - userQuotaData.usedQuota); el.innerText = remain; el.style.color = remain > 0 ? 'var(--text-0)' : 'var(--err)'; }
  }
  const resetEl = document.getElementById('hd-reset-display');
  if (resetEl) resetEl.innerText = isAdminUser ? '∞' : 'Reset 3 hari setelah habis';
}

function updateHdSlider(val) {
  const v = Math.max(0, Math.min(100, parseFloat(val) || 0));
  const layer = document.getElementById('hd-before-layer');
  const line = document.getElementById('hd-slider-line');
  if (layer) layer.style.clipPath = 'inset(0 ' + (100 - v) + '% 0 0)';
  if (line) line.style.left = v + '%';
}

function updateHdDims() {
  const b = document.getElementById('hd-before-img');
  const a = document.getElementById('hd-after-img');
  const info = document.getElementById('hd-dims-info');
  if (!b || !a || !info) return;
  if (b.naturalWidth && a.naturalWidth) info.innerText = b.naturalWidth + 'x' + b.naturalHeight + ' → ' + a.naturalWidth + 'x' + a.naturalHeight;
}

function processHdFile(file) {
  if (!file) return;
  if (HD_ALLOWED_TYPES.indexOf(file.type) === -1) { showToast('Format harus JPG, PNG, atau WEBP', 'error'); return; }
  if (file.size > HD_MAX_FILE_BYTES) { showToast('Ukuran foto maksimal 8MB', 'error'); return; }
  const reader = new FileReader();
  reader.onload = function() {
    hdSelectedDataUrl = String(reader.result || '');
    hdSelectedFileName = file.name || 'foto';
    hdResultDataUrl = '';
    document.getElementById('hd-preview-img').src = hdSelectedDataUrl;
    document.getElementById('hd-preview-wrap').classList.remove('hide');
    document.getElementById('hd-dropzone-empty').classList.add('hide');
    document.getElementById('hd-file-info').innerText = hdSelectedFileName + ' • ' + Math.round(file.size / 1024) + ' KB';
    document.getElementById('hd-result-container').classList.add('hide');
    document.getElementById('btn-generate-hd').disabled = false;
  };
  reader.onerror = function() { showToast('Gagal membaca foto', 'error'); };
  reader.readAsDataURL(file);
}

function handleHdFileSelect(e) {
  const file = e.target.files && e.target.files[0];
  processHdFile(file);
  e.target.value = '';
}

function handleHdDrop(e) {
  e.preventDefault();
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  processHdFile(file);
}

function clearHdPhoto() {
  hdSelectedDataUrl = ''; hdSelectedFileName = ''; hdResultDataUrl = '';
  const prev = document.getElementById('hd-preview-img'); if (prev) prev.removeAttribute('src');
  document.getElementById('hd-preview-wrap').classList.add('hide');
  document.getElementById('hd-dropzone-empty').classList.remove('hide');
  document.getElementById('hd-file-info').innerText = '';
  document.getElementById('hd-result-container').classList.add('hide');
  document.getElementById('hd-loading').classList.add('hide');
  document.getElementById('btn-generate-hd').disabled = true;
}

function downloadHdResult() {
  if (!hdResultDataUrl) { showToast('Belum ada hasil', 'error'); return; }
  const ext = hdResultMime.indexOf('jpeg') !== -1 ? 'jpg' : (hdResultMime.indexOf('webp') !== -1 ? 'webp' : 'png');
  const a = document.createElement('a');
  a.href = hdResultDataUrl;
  a.download = 'hd-foto-' + Date.now() + '.' + ext;
  document.body.appendChild(a); a.click(); a.remove();
}

async function handleGenerateHd() {
  if (!loggedInUsername) return showToast('Harus login!', 'error');
  if (!guardServerOnline('HD Foto')) return;
  if (!hdSelectedDataUrl) return showToast('Upload foto dulu!', 'error');
  const btn = document.getElementById('btn-generate-hd');
  const btnText = document.getElementById('hd-btn-text');
  const loadingEl = document.getElementById('hd-loading');
  const statusText = document.getElementById('hd-status-text');
  const logText = document.getElementById('hd-log-text');
  const progressFill = document.getElementById('hd-progress-fill');
  btn.disabled = true; btnText.innerText = 'Memproses...';
  loadingEl.classList.remove('hide'); progressFill.style.width = '5%';
  statusText.innerText = 'Menyiapkan'; logText.innerText = 'Initializing...';
  document.getElementById('hd-result-container').classList.add('hide');
  let pct = 10;
  if (hdProgressTimer) clearInterval(hdProgressTimer);
  hdProgressTimer = setInterval(function() { pct = Math.min(90, pct + 3); progressFill.style.width = pct + '%'; }, 1200);
  try {
    const quotaRes = await fetch('/api/hd/check-quota?username=' + encodeURIComponent(loggedInUsername));
    const quotaData = await quotaRes.json();
    if (!quotaData.success) throw new Error(quotaData.message || 'Gagal cek');
    if (!quotaData.allowed) throw new Error(quotaData.message || 'Limit request habis!');
    statusText.innerText = 'Meng-HD-kan foto...'; logText.innerText = 'Uploading & upscaling...';
    const genRes = await fetch('/api/hd/upscale', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, image: hdSelectedDataUrl, fileName: hdSelectedFileName }) });
    const genData = await genRes.json();
    if (genData.success && genData.after) {
      progressFill.style.width = '100%'; statusText.innerText = 'Berhasil!'; logText.innerText = 'Success';
      hdResultDataUrl = genData.after;
      hdResultMime = genData.contentType || 'image/png';
      const beforeImg = document.getElementById('hd-before-img');
      const afterImg = document.getElementById('hd-after-img');
      beforeImg.onload = updateHdDims; afterImg.onload = updateHdDims;
      beforeImg.src = hdSelectedDataUrl; afterImg.src = hdResultDataUrl;
      document.getElementById('hd-range').value = 50; updateHdSlider(50);
      document.getElementById('hd-result-container').classList.remove('hide');
      if (genData.quotaInfo) { userQuotaData.usedQuota = (genData.quotaInfo.usedQuota || 0) * 10; updateQuotaDisplay(genData.quotaInfo); updateHdQuotaDisplay(); }
      if (genData.orderId) showToast('Order ID: ' + genData.orderId, 'order', 5000);
      else showToast('Foto HD berhasil!', 'success');
      setTimeout(() => loadingEl.classList.add('hide'), 1500);
    } else {
      if (genData.refilled) showToast(genData.message || 'Gagal! Limit Request dikembalikan.', 'error', 4000);
      else showToast(genData.message || 'Gagal', 'error');
      if (genData.quotaInfo) { updateQuotaDisplay(genData.quotaInfo); updateHdQuotaDisplay(); }
      else loadVerifiedEmails(true);
      throw new Error(genData.message || 'Gagal');
    }
  } catch (err) {
    statusText.innerText = 'Gagal'; logText.innerText = err.message;
    if (!err.message.includes('dikembalikan')) showToast(err.message, 'error');
    setTimeout(() => loadingEl.classList.add('hide'), 3000);
  } finally {
    if (hdProgressTimer) { clearInterval(hdProgressTimer); hdProgressTimer = null; }
    btn.disabled = !hdSelectedDataUrl; btnText.innerText = 'Generate HD';
  }
}

// ====== HD VIDEO ======
let hvFile = null;
let hvResultUrl = '';
let hvProgressTimer = null;
const HV_MAX_FILE_BYTES = 200 * 1024 * 1024;
const HV_DIRECT_BYTES = 3 * 1024 * 1024; // di bawah ini dikirim langsung, di atas ini diunggah bertahap
const HV_CHUNK_SIZE = 3 * 1024 * 1024;
const HV_DIRECT_LIMIT_LABEL = '200MB';

function updateHvQuotaDisplay() {
  const el = document.getElementById('hv-quota-display');
  if (!el) return;
  const remain = isAdminUser ? 0 : Math.max(0, userQuotaData.totalQuota - userQuotaData.usedQuota);
  el.innerText = isAdminUser ? '∞' : remain.toLocaleString('id-ID');
  el.style.color = (isAdminUser || remain > 0) ? 'white' : 'var(--err)';
}

async function loadHvAccess() {
  const btn = document.getElementById('btn-generate-hv');
  if (!btn || !loggedInUsername) return;
  try {
    const res = await fetch('/api/feature-access?feature=hdvideo&username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (!data.success) return;
    if (!data.enabled && !isAdminUser) { refreshFeatureVisibility(); return; }
    if (data.vipOnly && !data.isVip && !isAdminUser) { btn.disabled = true; document.getElementById('hv-btn-text').innerText = 'Khusus VIP'; }
    else { document.getElementById('hv-btn-text').innerText = 'Generate HD Video'; btn.disabled = !hvFile && !String(document.getElementById('hv-url-input') && document.getElementById('hv-url-input').value || '').trim(); }
  } catch (e) {}
}

function processHvFile(file) {
  if (!file) return;
  if (String(file.type).indexOf('video/') !== 0) return showToast('File harus berupa video', 'error');
  if (file.size > HV_MAX_FILE_BYTES) return showToast('Ukuran video maksimal 200MB. Untuk video lebih besar gunakan URL.', 'error');
  const urlInput = document.getElementById('hv-url-input');
  if (urlInput) urlInput.value = '';
  hvFile = file;
  const prev = document.getElementById('hv-preview');
  if (prev.src) { try { URL.revokeObjectURL(prev.src); } catch (e) {} }
  prev.src = URL.createObjectURL(file);
  document.getElementById('hv-preview-wrap').classList.remove('hide');
  document.getElementById('hv-empty').classList.add('hide');
  document.getElementById('hv-file-info').innerText = file.name + ' • ' + (file.size / 1048576).toFixed(2) + ' MB';
  document.getElementById('hv-result-container').classList.add('hide');
  document.getElementById('btn-generate-hv').disabled = false;
}

function handleHvUrlInput() {
  const input = document.getElementById('hv-url-input');
  const url = String(input && input.value || '').trim();
  if (url) {
    hvFile = null;
    document.getElementById('hv-preview-wrap').classList.add('hide');
    document.getElementById('hv-empty').classList.remove('hide');
    document.getElementById('hv-file-info').innerText = 'URL video: ' + url;
    document.getElementById('btn-generate-hv').disabled = false;
  } else {
    document.getElementById('btn-generate-hv').disabled = !hvFile;
  }
}

function handleHvFileSelect(e) {
  processHvFile(e.target.files && e.target.files[0]);
  e.target.value = '';
}

function clearHvVideo() {
  hvFile = null; hvResultUrl = '';
  const urlInput = document.getElementById('hv-url-input');
  if (urlInput) urlInput.value = '';
  const prev = document.getElementById('hv-preview');
  if (prev) { try { if (prev.src) URL.revokeObjectURL(prev.src); } catch (e) {} prev.removeAttribute('src'); prev.load(); }
  const rv = document.getElementById('hv-result-video');
  if (rv) { rv.removeAttribute('src'); rv.load(); }
  document.getElementById('hv-preview-wrap').classList.add('hide');
  document.getElementById('hv-empty').classList.remove('hide');
  document.getElementById('hv-file-info').innerText = '';
  document.getElementById('hv-result-container').classList.add('hide');
  document.getElementById('hv-loading').classList.add('hide');
  document.getElementById('btn-generate-hv').disabled = true;
}

function downloadHvResult() {
  if (!hvResultUrl) return showToast('Belum ada hasil', 'error');
  const a = document.createElement('a');
  a.href = hvResultUrl + '?download=1';
  a.download = 'hd-video-' + Date.now() + '.mp4';
  document.body.appendChild(a); a.click(); a.remove();
}

async function handleGenerateHv() {
  if (!loggedInUsername) return showToast('Harus login!', 'error');
  if (!guardServerOnline('HD Video')) return;
  const hvUrl = String(document.getElementById('hv-url-input') && document.getElementById('hv-url-input').value || '').trim();
  if (!hvFile && !hvUrl) return showToast('Pilih video atau masukkan URL video!', 'error');
  const btn = document.getElementById('btn-generate-hv');
  const btnText = document.getElementById('hv-btn-text');
  const loadingEl = document.getElementById('hv-loading');
  const statusText = document.getElementById('hv-status-text');
  const fill = document.getElementById('hv-progress-fill');
  btn.disabled = true; btnText.innerText = 'Memproses...';
  loadingEl.classList.remove('hide'); fill.style.width = '5%'; statusText.innerText = 'Mengunggah & memproses video...';
  document.getElementById('hv-result-container').classList.add('hide');
  let pct = 5;
  if (hvProgressTimer) clearInterval(hvProgressTimer);
  hvProgressTimer = setInterval(function() { pct = Math.min(92, pct + 1.5); fill.style.width = pct + '%'; }, 1500);
  try {
    let res;
    if (hvUrl) {
      statusText.innerText = 'Mengambil video dari URL...';
      res = await fetch('/api/hd-video', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Username': loggedInUsername, 'X-Token': localStorage.getItem('authToken') || '' }, body: JSON.stringify({ url: hvUrl }) });
    } else if (hvFile.size <= HV_DIRECT_BYTES) {
      res = await fetch('/api/hd-video', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Username': loggedInUsername, 'X-Token': localStorage.getItem('authToken') || '' }, body: hvFile });
    } else {
      // Video besar: unggah per potongan 3MB (tidak kena batas body 4MB), lalu server menggabung & memproses
      if (hvProgressTimer) { clearInterval(hvProgressTimer); hvProgressTimer = null; }
      const total = Math.ceil(hvFile.size / HV_CHUNK_SIZE);
      const rnd = new Uint8Array(16); crypto.getRandomValues(rnd);
      const uploadId = Array.from(rnd).map(function(b) { return b.toString(16).padStart(2, '0'); }).join('');
      const authHeaders = { 'X-Username': loggedInUsername, 'X-Token': localStorage.getItem('authToken') || '' };
      let sent = 0;
      const sendChunk = async function(i) {
        const blob = hvFile.slice(i * HV_CHUNK_SIZE, Math.min(hvFile.size, (i + 1) * HV_CHUNK_SIZE));
        let lastErr = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const r = await fetch('/api/hd-video/chunk', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/octet-stream', 'X-Upload-Id': uploadId, 'X-Chunk-Index': String(i), 'X-Total-Chunks': String(total) }, authHeaders), body: blob });
            const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch (e) {}
            if (r.ok && d && d.success) return;
            if (d && d.message && (r.status === 401 || r.status === 403 || r.status === 400 || r.status === 413)) throw Object.assign(new Error(d.message), { fatal: true });
            lastErr = new Error((d && d.message) || 'Gagal mengunggah potongan video.');
          } catch (e) { if (e.fatal) throw e; lastErr = e; }
          await new Promise(function(ok) { setTimeout(ok, 800 * attempt); });
        }
        throw lastErr || new Error('Gagal mengunggah potongan video.');
      };
      const uploadList = async function(list) {
        for (const i of list) {
          statusText.innerText = 'Mengunggah video ' + (sent + 1) + '/' + total + '...';
          await sendChunk(i);
          sent++;
          fill.style.width = (5 + Math.round(sent / total * 55)) + '%';
        }
      };
      await uploadList(Array.from({ length: total }, function(_, i) { return i; }));
      statusText.innerText = 'Menggabungkan & memproses video...';
      pct = 62; fill.style.width = pct + '%';
      hvProgressTimer = setInterval(function() { pct = Math.min(92, pct + 1.5); fill.style.width = pct + '%'; }, 1500);
      const finalize = function() { return fetch('/api/hd-video', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders), body: JSON.stringify({ uploadId: uploadId, totalChunks: total }) }); };
      res = await finalize();
      if (res.status === 409) {
        // Ada potongan yang hilang (mis. server berpindah instance): unggah ulang yang hilang saja, coba sekali lagi
        let miss = null; try { miss = JSON.parse(await res.clone().text()); } catch (e) {}
        if (miss && Array.isArray(miss.missing) && miss.missing.length) {
          sent = total - miss.missing.length;
          if (hvProgressTimer) { clearInterval(hvProgressTimer); hvProgressTimer = null; }
          await uploadList(miss.missing);
          statusText.innerText = 'Menggabungkan & memproses video...';
          hvProgressTimer = setInterval(function() { pct = Math.min(92, pct + 1.5); fill.style.width = pct + '%'; }, 1500);
          res = await finalize();
        }
      }
    }
    const raw = await res.text();
    let data;
    try { data = JSON.parse(raw); } catch (e) { throw new Error((res.status === 502 || res.status === 503 || res.status === 504) ? 'Server timeout saat memproses video. Coba video yang lebih pendek atau resolusi lebih kecil.' : (raw.slice(0, 120) || 'Server mengembalikan respons yang tidak valid.')); }
    if (data.quotaInfo) updateQuotaDisplay(data.quotaInfo);
    if (!data.success) {
      if (data.quotaInfo) { userQuotaData.usedQuota = (data.quotaInfo.usedQuota || 0) * 10; userQuotaData.totalQuota = (data.quotaInfo.totalQuota || 0) * 10; updateHvQuotaDisplay(); }
      throw new Error(data.message || 'Gagal');
    }
    fill.style.width = '100%'; statusText.innerText = 'Berhasil!';
    hvResultUrl = data.url;
    const rv = document.getElementById('hv-result-video');
    rv.src = data.url;
    document.getElementById('hv-dims-info').innerText = data.before.width + 'x' + data.before.height + ' → ' + (data.after.width || '?') + 'x' + (data.after.height || '?');
    document.getElementById('hv-result-note').innerText = 'Ukuran ' + (data.before.size / 1048576).toFixed(2) + ' MB → ' + (data.after.size / 1048576).toFixed(2) + ' MB • ' + data.seconds + ' detik • tersedia ' + data.expiresInMinutes + ' menit, segera download';
    document.getElementById('hv-result-container').classList.remove('hide');
    if (data.quotaInfo) { userQuotaData.usedQuota = (data.quotaInfo.usedQuota || 0) * 10; userQuotaData.totalQuota = (data.quotaInfo.totalQuota || 0) * 10; updateHvQuotaDisplay(); }
    showToast('Order ID: ' + data.orderId, 'order', 5000);
    setTimeout(function() { loadingEl.classList.add('hide'); }, 1200);
  } catch (err) {
    statusText.innerText = 'Gagal';
    showToast(err.message || 'Gagal', 'error', 4500);
    setTimeout(function() { loadingEl.classList.add('hide'); }, 2500);
    loadVerifiedEmails(true);
  } finally {
    if (hvProgressTimer) { clearInterval(hvProgressTimer); hvProgressTimer = null; }
    btn.disabled = !hvFile && !String(document.getElementById('hv-url-input') && document.getElementById('hv-url-input').value || '').trim(); btnText.innerText = 'Generate HD Video';
  }
}

// ====== ANALITIK ADMIN (data dari database) ======
var analyticsTimer = null;
var analyticsSeq = 0;
var AN_TYPE_NAMES = { am:'Alight Motion', hd:'HD Foto', hdvideo:'HD Video', capcut:'CapCut Pro', ngl:'NGL Spam', lainnya:'Lainnya' };

function startAdminAnalytics() {
  loadAdminAnalytics();
  if (analyticsTimer) clearInterval(analyticsTimer);
  analyticsTimer = setInterval(function() {
    if (currentView !== 'analytics') { clearInterval(analyticsTimer); analyticsTimer = null; return; }
    if (!document.hidden) loadAdminAnalytics();
  }, 60000);
}
function analyticsNumber(n) { return Number(n || 0).toLocaleString('id-ID'); }
function analyticsRupiah(n) { return 'Rp ' + Number(n || 0).toLocaleString('id-ID'); }
function analyticsChart(values) {
  var max = Math.max.apply(null, values.concat([0])) || 1;
  var line = values.map(function(v, i) {
    return (i / Math.max(1, values.length - 1) * 300).toFixed(1) + ',' + (62 - v / max * 58).toFixed(1);
  }).join(' ');
  return '<svg viewBox="0 0 300 64" preserveAspectRatio="none">' +
    '<polygon points="0,62 ' + line + ' 300,62" fill="rgba(76,201,240,0.18)"/>' +
    '<polyline points="' + line + '" fill="none" stroke="#4cc9f0" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>';
}
function analyticsTrend(now, before) {
  if (!(before > 0)) return '<span style="font-size:11px; color:var(--text-2);">belum ada pembanding</span>';
  var change = (now - before) / before * 100;
  return '<span style="font-size:12px; color:' + (change >= 0 ? 'var(--ok)' : 'var(--err)') + ';">' + (change >= 0 ? '↗ ' : '↘ ') + Math.abs(change).toFixed(1).replace('.', ',') + '%</span>';
}
async function loadAdminAnalytics() {
  if (!isAdminUser) return;
  var list = document.getElementById('an-list');
  var note = document.getElementById('an-note');
  var seq = ++analyticsSeq;
  try {
    var res = await fetch('/api/admin/analytics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: loggedInUsername, token: localStorage.getItem('authToken'), range: document.getElementById('an-range').value }) });
    var data = await res.json();
    if (seq !== analyticsSeq) return;
    if (!data.success) throw new Error(data.message || 'Gagal memuat');
    var metrics = [
      { name: 'Request terpakai (dari order)', key: 'req', fmt: analyticsNumber },
      { name: 'Order sukses', key: 'o', fmt: analyticsNumber },
      { name: 'Pendapatan VIP', key: 'rev', fmt: analyticsRupiah }
    ];
    var html = metrics.map(function(m) {
      return '<div class="an-card"><div style="font-size:11px; color:var(--text-1);">' + m.name + '</div><span class="an-value">' + m.fmt(data.total[m.key]) + '</span>' + analyticsTrend(data.total[m.key], data.previous[m.key]) + analyticsChart(data.points.map(function(p) { return p[m.key]; })) + '</div>';
    }).join('');
    var srv = data.server || {};
    html += '<div class="an-card"><div style="font-size:11px; color:var(--text-1); margin-bottom:6px;">CPU Server / Proses</div>' +
      '<span class="an-value">' + analyticsNumber(srv.cpuPercent || 0) + '%</span>' +
      '<div style="font-size:10.5px; color:var(--text-2); margin-top:3px;">RAM RSS: ' + analyticsNumber(srv.rssMb || 0) + ' MB • Heap: ' + analyticsNumber(srv.heapUsedMb || 0) + '/' + analyticsNumber(srv.heapTotalMb || 0) + ' MB</div>' +
      '<div style="font-size:10.5px; color:var(--text-2); margin-top:3px;">CPU core: ' + analyticsNumber(srv.cpus || 0) + ' • Uptime: ' + analyticsNumber(Math.floor((srv.uptimeSeconds || 0) / 60)) + ' menit • Node ' + escapeHtml(srv.node || '-') + '</div></div>';
    html += '<div class="an-card"><div style="font-size:11px; color:var(--text-1);">User aktif</div><span class="an-value">' + analyticsNumber(data.activeUsers) + '</span>' + analyticsTrend(data.activeUsers, data.previousActiveUsers) + '</div>';
    var types = Object.entries(data.byType || {}).sort(function(a, b) { return b[1] - a[1]; });
    var typeMax = types.length ? types[0][1] : 1;
    html += '<div class="an-card"><div style="font-size:11px; color:var(--text-1); margin-bottom:6px;">Request per fitur</div>' + (types.length ? types.map(function(t) {
      return '<div style="margin-bottom:6px;"><div style="display:flex; justify-content:space-between; font-size:11px;"><span>' + escapeHtml(AN_TYPE_NAMES[t[0]] || t[0]) + '</span><span class="mono">' + analyticsNumber(t[1]) + '</span></div><div class="prog" style="height:8px;"><div class="prog-fill" style="width:' + Math.round(t[1] / typeMax * 100) + '%;"></div></div></div>';
    }).join('') : '<span style="font-size:11px; color:var(--text-2);">Belum ada order pada periode ini</span>') + '</div>';
    html += '<div class="an-card"><div style="font-size:11px; color:var(--text-1); margin-bottom:6px;">Pengguna terbanyak</div>' + ((data.topUsers || []).length ? data.topUsers.map(function(u, i) {
      return '<div style="display:flex; justify-content:space-between; font-size:11.5px; padding:2px 0;"><span>' + (i + 1) + '. ' + escapeHtml(u.username) + '</span><span class="mono">' + analyticsNumber(u.requests) + '</span></div>';
    }).join('') : '<span style="font-size:11px; color:var(--text-2);">Belum ada data</span>') + '</div>';
    var sn = data.snapshot || {};
    html += '<div class="an-card"><div style="font-size:11px; color:var(--text-1); margin-bottom:6px;">Kondisi limit user saat ini</div>' +
      '<div style="display:flex; justify-content:space-between; font-size:11.5px;"><span>Total user</span><span class="mono">' + analyticsNumber(sn.users) + '</span></div>' +
      '<div style="display:flex; justify-content:space-between; font-size:11.5px;"><span>User VIP aktif</span><span class="mono">' + analyticsNumber(sn.vip) + '</span></div>' +
      '<div style="display:flex; justify-content:space-between; font-size:11.5px;"><span>Limit habis</span><span class="mono">' + analyticsNumber(sn.exhausted) + '</span></div>' +
      '<div style="display:flex; justify-content:space-between; font-size:11.5px;"><span>Request terpakai / total</span><span class="mono">' + analyticsNumber(sn.used) + ' / ' + analyticsNumber(sn.limit) + '</span></div>' +
      '<div style="display:flex; justify-content:space-between; font-size:11.5px;"><span>Sisa request</span><span class="mono">' + analyticsNumber(sn.remaining) + '</span></div></div>';
    list.innerHTML = html;
    note.textContent = 'Diperbarui ' + new Date().toLocaleTimeString('id-ID') + ' • dibaca dari database (1 order sukses = 10 request) • otomatis tiap 60 detik';
  } catch (e) {
    if (seq !== analyticsSeq) return;
    list.innerHTML = '';
    note.textContent = e.message;
  }
}

async function fetchServerStatus(force = false) {
  if (!isPageVisible && !force) return;
  const now = Date.now();
  if (!force && now - lastStatusFetch < CACHE_DURATION.status) { const cached = getCached('serverStatus'); if (cached) { updateStatusUI(cached); serverOnline = (cached === 'online'); return; } }
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    updateStatusUI(data.status); serverOnline = (data.status === 'online'); lastStatusFetch = now;
    setCache('serverStatus', data.status, CACHE_DURATION.status);
  } catch(e) {}
}

async function fetchFeaturedVideo(force = false) {
  if (!isPageVisible && !force) return;
  const now = Date.now();
  if (!force && now - lastVideoFetch < CACHE_DURATION.video) { const cached = getCached('featuredVideo'); if (cached) { const v = document.getElementById('main-display-video'); if (v && v.src !== cached) v.src = cached; return; } }
  try {
    const res = await fetch('/api/video');
    const data = await res.json();
    if (data.success && data.videoUrl) { const v = document.getElementById('main-display-video'); if (v && v.src !== data.videoUrl) v.src = data.videoUrl; lastVideoFetch = now; setCache('featuredVideo', data.videoUrl, CACHE_DURATION.video); }
  } catch(e) {}
}

function updateStatusUI(status) {
  const ind = document.getElementById('server-status-indicator');
  const dot = document.getElementById('server-dot');
  const txt = document.getElementById('server-status-text');
  const banner = document.getElementById('offline-banner');
  if (!ind) return;
  if (status === 'online') { ind.className = 'badge badge-ok'; dot.className = 'online-dot'; txt.innerText = 'Online'; banner.classList.add('hide'); }
  else { ind.className = 'badge badge-err'; dot.style.background = 'var(--err)'; dot.style.boxShadow = 'none'; dot.style.animation = 'none'; txt.innerText = 'Offline'; if (!isAdminUser) banner.classList.remove('hide'); }
}

function startPolling() {
  if (statusPollInterval) clearInterval(statusPollInterval);
  statusPollInterval = setInterval(() => { if (isPageVisible) fetchServerStatus(); }, CACHE_DURATION.status);
  if (videoPollInterval) clearInterval(videoPollInterval);
  videoPollInterval = setInterval(() => { if (isPageVisible) fetchFeaturedVideo(); }, CACHE_DURATION.video);
}

fetchServerStatus();
fetchFeaturedVideo();
startPolling();
fetchOnlineCount();
updateNotifButton();
// Cek apakah notif sudah pernah diaktifkan sebelumnya
if (localStorage.getItem('notifEnabled') === '1' && 'Notification' in window && Notification.permission === 'granted') {
  notificationsEnabled = true;
  registerServiceWorker().then(() => { if (loggedInUsername) registerNotificationToServer(); startNotifPolling(); });
}

function switchAuthTab(mode) {
  currentAuthMode = mode;
  const loginBtn = document.getElementById('tab-login-btn');
  const regBtn = document.getElementById('tab-reg-btn');
  const ind = document.getElementById('tab-indicator');
  const emailField = document.getElementById('email-field-container');
  const btnText = document.getElementById('auth-btn-text');
  const formContainer = document.getElementById('auth-form-container');
  formContainer.style.animation = 'none';
  formContainer.offsetHeight;
  formContainer.style.animation = 'fadeInScale 0.3s ease-out forwards';
  if (mode === 'login') {
    ind.style.transform = 'translateX(0%)'; loginBtn.style.color = 'white'; regBtn.style.color = 'var(--text-1)';
    emailField.classList.add('hide'); btnText.innerText = 'Masuk';
  } else {
    ind.style.transform = 'translateX(100%)'; regBtn.style.color = 'white'; loginBtn.style.color = 'var(--text-1)';
    emailField.classList.remove('hide'); btnText.innerText = 'Daftar';
    const pinBox = document.getElementById('auth-pin-container'); if (pinBox) pinBox.classList.add('hide');
  }
}

var PW_ICON_SHOW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
var PW_ICON_HIDE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

// Tampilkan / sembunyikan password agar user bisa memeriksa ketikannya
function togglePasswordVisibility(inputId, btn) {
  var input = document.getElementById(inputId);
  if (!input) return;
  var show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  if (btn) {
    btn.innerHTML = show ? PW_ICON_HIDE : PW_ICON_SHOW;
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    var label = show ? 'Sembunyikan password' : 'Tampilkan password';
    btn.setAttribute('aria-label', label); btn.title = label;
  }
  input.focus();
}

async function handleAuthAction() {
  const username = document.getElementById('auth-username').value.trim();
  const password = document.getElementById('auth-password').value.trim();
  const pinContainer = document.getElementById('auth-pin-container');
  const pinInput = document.getElementById('auth-pin');
  const pinVisible = pinContainer && !pinContainer.classList.contains('hide');
  const pin = pinInput ? pinInput.value.trim() : '';
  const formContainer = document.getElementById('auth-form-container');
  if (!username || !password) {
    formContainer.classList.add('shake-error');
    setTimeout(() => formContainer.classList.remove('shake-error'), 500);
    return showToast('Username dan password wajib!', 'error');
  }
  if (currentAuthMode === 'login' && pinVisible && !pin) {
    formContainer.classList.add('shake-error');
    setTimeout(() => formContainer.classList.remove('shake-error'), 500);
    if (pinInput) pinInput.focus();
    return showToast('Masukkan PIN admin!', 'error');
  }
  let deviceToken = localStorage.getItem('am_device_token');
  if (currentAuthMode === 'register' && deviceToken) {
    formContainer.classList.add('shake-error');
    setTimeout(() => formContainer.classList.remove('shake-error'), 500);
    return showToast('Perangkat sudah terdaftar!', 'error');
  }
  const btn = document.getElementById('auth-submit-btn');
  const originalText = document.getElementById('auth-btn-text').innerText;
  btn.classList.add('btn-loading');
  btn.disabled = true;
  document.getElementById('auth-btn-text').innerText = '';
  try {
    const res = await fetch('/api/auth', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ mode: currentAuthMode, username, password, deviceToken, pin: (currentAuthMode === 'login' && pinVisible) ? pin : undefined }) });
    const data = await res.json();
    if (data.success) {
      if (currentAuthMode === 'register' && data.deviceToken) localStorage.setItem('am_device_token', data.deviceToken);
      if (data.token) { localStorage.setItem('authToken', data.token); localStorage.setItem('savedUsername', data.username); }
      if (pinInput) pinInput.value = '';
      if (pinContainer) pinContainer.classList.add('hide');
      showToast(data.message, 'success');
      document.getElementById('auth-view').style.transition = 'opacity 0.3s';
      document.getElementById('auth-view').style.opacity = '0';
      setTimeout(() => {
        applySession(data);
        document.getElementById('auth-view').style.opacity = '1';
      }, 300);
    } else {
      if (data.needPin && pinContainer) {
        pinContainer.classList.remove('hide');
        if (pinInput) { pinInput.value = ''; setTimeout(() => pinInput.focus(), 50); }
      }
      formContainer.classList.add('shake-error');
      setTimeout(() => formContainer.classList.remove('shake-error'), 500);
      showToast(data.message, 'error');
    }
  } catch (err) { 
    formContainer.classList.add('shake-error');
    setTimeout(() => formContainer.classList.remove('shake-error'), 500);
    showToast('Kesalahan koneksi', 'error'); 
  }
  finally { 
    btn.classList.remove('btn-loading');
    document.getElementById('auth-btn-text').innerText = originalText; 
    btn.disabled = false; 
  }
}

function applySession(data) {
  loggedInUsername = data.username;
  isAdminUser = data.isAdmin;
  const aiAdminNav = document.getElementById('nav-banggus-ai-admin');
  if (aiAdminNav) aiAdminNav.classList.toggle('hide', !isAdminUser);
  isVipUser = data.isVip || false;
  document.getElementById('auth-view').classList.add('hide');
  document.getElementById('terminal-view').classList.remove('hide');
  document.getElementById('menu-btn').classList.remove('hide');
  document.getElementById('logged-username').innerText = data.username;
  { const ua = document.getElementById('user-avatar'); if (ua) ua.innerText = data.username.charAt(0).toUpperCase(); }
  document.getElementById('drawer-avatar').innerText = data.username.charAt(0).toUpperCase();
  document.getElementById('drawer-username').innerText = data.username;
  document.getElementById('drawer-role').innerText = data.isAdmin ? 'Admin' : (data.isVip ? 'VIP Member' : 'User');
  document.getElementById('drawer-logout-btn').classList.remove('hide');
  document.getElementById('profile-uname').innerText = data.username;
  document.getElementById('profile-role').innerText = data.isAdmin ? 'Admin' : (data.isVip ? 'VIP Member' : 'Standard');
  document.getElementById('profile-quota').innerText = (Math.max(0, (data.totalQuota || BASE_QUOTA) - (data.usedQuota || 0)) * 10).toLocaleString('id-ID') + ' request';
  profileAvatarData = data.avatar || '';
  renderProfileAvatar(profileAvatarData);
  renderReferralProfile(data.referralCode || '', !!data.referralUsed);
  loadUserTheme();
  updateQuotaDisplay(data);
  checkVipStatus(data);
  loadUserAnnouncements();
  loadVerifiedEmails();
  loadActiveRedeems();
  updateStatusUI(data.serverStatus);
  fetchFeaturedVideo(true);
  startOnlineTracking();
  // Register notifikasi ke server jika sudah aktif
  if (notificationsEnabled) registerNotificationToServer();
  if (chatRefreshInterval) clearInterval(chatRefreshInterval);
  loadGlobalChat();
  chatRefreshInterval = setInterval(() => { if (!isPageVisible) return; if (currentView !== 'chat') checkNewChatMessages(); else loadGlobalChat(); }, CACHE_DURATION.chat);
  const roleBadge = document.getElementById('role-badge');
  if (data.isAdmin) { roleBadge.className = 'badge badge-warn'; roleBadge.innerText = 'Admin'; document.getElementById('nav-admin-btn').classList.remove('hide'); document.getElementById('nav-analytics-btn').classList.remove('hide'); }
  else if (data.isVip) { roleBadge.className = 'badge badge-accent'; roleBadge.innerText = 'VIP'; }
  else { roleBadge.className = 'badge badge-muted'; roleBadge.innerText = 'User'; }
  refreshFeatureVisibility().then(function() { try { applyFeatureRoute(); } catch (e) {} }, function() { try { applyFeatureRoute(); } catch (e) {} });
  startFeatureVisibilityPolling();
}

async function checkSavedSession() {
  const token = localStorage.getItem('authToken');
  const savedUname = localStorage.getItem('savedUsername');
  if (!token || !savedUname) return;
  try {
    const res = await fetch('/api/auth/session', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: savedUname, token }) });
    const data = await res.json();
    if (data.success) applySession(data);
    else if (res.status === 401 || res.status === 404) { localStorage.removeItem('authToken'); localStorage.removeItem('savedUsername'); }
  } catch (e) {}
}
checkSavedSession();

async function handleRedeemCodeMain() {
  const code = document.getElementById('redeem-code-input-main').value.trim().toUpperCase();
  if (!code) return showToast('Masukkan kode!', 'error');
  try {
    const res = await fetch('/api/redeem', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, code }) });
    const data = await res.json();
    if (data.success) {
      showToast(data.message, 'success');
      document.getElementById('redeem-code-input-main').value = '';
      updateQuotaDisplay(data);
      loadVerifiedEmails(true); loadActiveRedeems(true);
    } else showToast(data.message, 'error');
  } catch(e) { showToast('Gagal', 'error'); }
}

async function loadActiveRedeems(force = false) {
  const now = Date.now();
  if (!force && now - lastRedeemsFetch < CACHE_DURATION.redeems) { const cached = getCached('activeRedeems'); if (cached) { renderActiveRedeems(cached); return; } }
  try {
    const [resActive, resClaimed] = await Promise.all([
      fetch('/api/redeems/active'),
      loggedInUsername ? fetch('/api/redeems/claimed?username=' + encodeURIComponent(loggedInUsername)) : Promise.resolve({ json: () => ({ claimedCodes: [] }) })
    ]);
    const dataActive = await resActive.json();
    const dataClaimed = await resClaimed.json();
    claimedRedeemCodes = dataClaimed.claimedCodes || {};
    lastRedeemsFetch = now; setCache('activeRedeems', { dataActive, claimedRedeemCodes }, CACHE_DURATION.redeems);
    renderActiveRedeems({ dataActive, claimedRedeemCodes });
  } catch(e) {}
}

function renderActiveRedeems(payload) {
  const { dataActive, claimedRedeemCodes } = payload;
  const container = document.getElementById('active-redeem-list');
  if (!container) return;
  if (dataActive.success && Object.keys(dataActive.redeems).length > 0) {
    container.innerHTML = Object.entries(dataActive.redeems).map(([code, val]) => {
      const remainingClaims = val.maxClaims - val.claimedCount;
      const quotaPerUser = val.quotaPerUser || 1;
      const hasClaimed = claimedRedeemCodes[code] === true;
      if (remainingClaims <= 0) return '';
      const buttonHtml = hasClaimed ? '<span class="badge badge-ok">Sudah</span>' : '<button onclick="quickClaimRedeem(\\'' + escapeHtml(code) + '\\')" class="btn btn-info btn-xs">Klaim</button>';
      return '<div style="padding:9px 11px; background:var(--info-soft); border:1px solid rgba(96,165,250,0.25); border-radius:8px;"><div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px;"><div style="flex:1; min-width:0;"><div class="mono" style="font-size:11.5px; font-weight:700; color:var(--info);">' + escapeHtml(code) + '</div><div style="font-size:9.5px; color:var(--text-2);">' + quotaPerUser + ' limit request • ' + remainingClaims + '/' + val.maxClaims + ' sisa</div></div>' + buttonHtml + '</div><div class="prog" style="height:4px;"><div class="prog-fill" style="width:' + Math.round((val.claimedCount / val.maxClaims) * 100) + '%; background:var(--info);"></div></div></div>';
    }).filter(Boolean).join('') || '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Tidak ada</p>';
  } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Tidak ada kode aktif</p>';
}

function quickClaimRedeem(code) {
  document.getElementById('redeem-code-input-main').value = code;
  showToast('Kode siap diklaim', 'info');
  document.getElementById('redeem-code-input-main').focus();
}

async function loadVipShopItems() {
  const container = document.getElementById('vip-shop-list');
  if (!container) return;
  container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px;">Memuat...</p>';
  try {
    const res = await fetch('/api/vip-shop');
    const data = await res.json();
    if (data.success && data.items && Object.keys(data.items).length > 0) {
      const items = Object.entries(data.items).filter(([_,v]) => v.active !== false && Number(v.requestLimit || 0) >= 10).sort((a,b) => (a[1].order||0) - (b[1].order||0));
      cachedVipShopItems = items;
      container.innerHTML = items.map(([id, item]) => {
        const priceFormatted = 'Rp ' + Number(item.price).toLocaleString('id-ID');
        return '<div class="shop-item" onclick="selectVipItem(\\'' + escapeHtml(id) + '\\')"><div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:7px;"><div style="display:flex; align-items:center; gap:10px;"><div style="width:34px; height:34px; border-radius:9px; background:var(--warn-soft); display:flex; align-items:center; justify-content:center;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--warn)" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></div><div><div style="font-weight:700; font-size:13px;">' + escapeHtml(item.name) + '</div><div style="font-size:10.5px; color:var(--warn);">' + (item.requestLimit || item.days) + ' request</div></div></div><div class="mono" style="font-size:14px; font-weight:800; color:var(--warn);">' + priceFormatted + '</div></div><button class="btn btn-warn btn-sm" style="width:100%;">Pilih & Bayar</button></div>';
      }).join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">Belum ada</p>';
  } catch(e) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:12px;">Gagal</p>'; }
}

function selectVipItem(itemId) {
  const item = cachedVipShopItems.find(([id]) => id === itemId);
  if (!item) return showToast('Tidak ditemukan', 'error');
  const [id, data] = item;
  document.getElementById('selected-vip-id').value = id;
  document.getElementById('selected-vip-price').value = data.price;
  document.getElementById('selected-vip-days').value = data.requestLimit || data.days;
  document.getElementById('selected-vip-name').value = data.name;
  document.getElementById('selected-vip-display').innerText = data.name + ' (' + (data.requestLimit || data.days) + ' request)';
  document.getElementById('selected-vip-price-display').innerText = 'Rp ' + Number(data.price).toLocaleString('id-ID');
  document.getElementById('vip-purchase-form').classList.remove('hide');
  document.getElementById('vip-purchase-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast('Dipilih: ' + data.name, 'info');
  resetQrisPanel(id);
}

async function loadUserTransactions() {
  if (!loggedInUsername) return;
  const container = document.getElementById('user-transactions-list');
  if (!container) return;
  container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Memuat...</p>';
  try {
    const res = await fetch('/api/transaction/my?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (data.success && data.transactions && data.transactions.length > 0) {
      container.innerHTML = data.transactions.map(t => {
        const statusBadge = t.status === 'success' ? 'badge-ok' : t.status === 'failed' ? 'badge-err' : t.status === 'process' ? 'badge-info' : 'badge-warn';
        const statusText = t.status === 'success' ? 'Sukses' : t.status === 'failed' ? 'Gagal' : t.status === 'process' ? 'Diproses' : 'Menunggu';
        const priceFormatted = 'Rp ' + Number(t.vipPrice).toLocaleString('id-ID');
        return '<div class="hist-item"><div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px;"><div style="flex:1; min-width:0;"><div style="font-size:11.5px; font-weight:700;">' + escapeHtml(t.vipName) + '</div><div class="mono" style="font-size:9px; color:var(--text-2);">' + escapeHtml(t.transactionId) + '</div></div><span class="badge ' + statusBadge + '">' + statusText + '</span></div><div style="display:flex; justify-content:space-between; align-items:center; font-size:10px; margin-top:5px;"><span style="color:var(--warn); font-weight:700;">' + priceFormatted + '</span><span style="color:var(--text-2);">' + new Date(t.createdAt).toLocaleDateString('id-ID') + '</span></div>' + (t.adminNote ? '<div style="font-size:10px; color:var(--warn); margin-top:5px; padding:5px 7px; background:var(--warn-soft); border-radius:5px;">' + escapeHtml(t.adminNote) + '</div>' : '') + (t.qrActive ? '<button onclick="openQrisFromHistory(\\'' + escapeHtml(t.transactionId) + '\\')" class="btn btn-warn btn-xs" style="width:100%; margin-top:7px;">Lihat QR & Bayar (masih aktif)</button>' : '') + '</div>';
      }).join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Belum ada</p>';
  } catch(e) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:8px;">Gagal</p>'; }
}

// ====== PEMBAYARAN QR OTOMATIS (CLIENT) ======
let qrisTrxId = null;
let qrisVipId = null;
let qrisPollTimer = null;
let qrisExpiryTimer = null;
let qrisCheckBusy = false;
let qrisReqSeq = 0;
let qrisCreating = false;
let qrisManualBusy = false;
let qrisOpening = false;

function setQrisBadge(type) {
  var el = document.getElementById('qris-status-badge');
  if (!el) return;
  if (type === 'paid') { el.className = 'badge badge-ok'; el.innerText = 'Lunas'; }
  else if (type === 'failed') { el.className = 'badge badge-err'; el.innerText = 'Kedaluwarsa'; }
  else { el.className = 'badge badge-warn'; el.innerText = 'Menunggu'; }
}

function setQrisMessage(text, color) {
  var el = document.getElementById('qris-result-text');
  if (!el) return;
  el.style.color = color || 'var(--text-1)';
  el.innerText = text;
}

function stopQrisTimers() {
  if (qrisPollTimer) { clearInterval(qrisPollTimer); qrisPollTimer = null; }
  if (qrisExpiryTimer) { clearInterval(qrisExpiryTimer); qrisExpiryTimer = null; }
}

function startQrisCountdown(expiresAt) {
  if (qrisExpiryTimer) { clearInterval(qrisExpiryTimer); qrisExpiryTimer = null; }
  var el = document.getElementById('qris-expiry-text');
  if (!el) return;
  if (!expiresAt) { el.innerText = '--:--'; return; }
  var tick = function() {
    var left = expiresAt - Date.now();
    if (left <= 0) {
      el.innerText = '00:00';
      setQrisBadge('failed');
      setQrisButtons('expired');
      showQrisOverlay('QR kedaluwarsa. Tekan Buat QR Baru.');
      setQrisMessage('QR sudah kedaluwarsa. Tekan Buat QR Baru.', 'var(--err)');
      if (qrisExpiryTimer) { clearInterval(qrisExpiryTimer); qrisExpiryTimer = null; }
      return;
    }
    el.innerText = formatQrisTime(left);
  };
  tick();
  qrisExpiryTimer = setInterval(tick, 1000);
}


function formatQrisTime(ms) {
  var m = Math.floor(ms / 60000);
  var sec = Math.floor((ms % 60000) / 1000);
  return (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
}

function resetQrisDisplay() {
  var img = document.getElementById('qris-qr-img');
  var cv = document.getElementById('qris-qr-canvas');
  var ld = document.getElementById('qris-qr-loading');
  var ov = document.getElementById('qris-qr-overlay');
  if (img) { img.removeAttribute('src'); img.classList.add('hide'); }
  if (cv) { cv.innerHTML = ''; cv.classList.add('hide'); }
  if (ld) { ld.innerText = 'Membuat QR...'; ld.classList.remove('hide'); }
  if (ov) { ov.innerText = ''; ov.classList.add('hide'); }
}

function renderQrisQr(data) {
  var img = document.getElementById('qris-qr-img');
  var cv = document.getElementById('qris-qr-canvas');
  var ld = document.getElementById('qris-qr-loading');
  var qrText = data.qrString || '';
  if (data.qrImage) {
    img.onerror = function() {
      img.classList.add('hide');
      drawQrisCanvas(qrText, cv, ld);
    };
    img.src = data.qrImage;
    img.classList.remove('hide');
    cv.classList.add('hide');
    ld.classList.add('hide');
    return;
  }
  drawQrisCanvas(qrText, cv, ld);
}

function drawQrisCanvas(text, cv, ld) {
  if (text && typeof QRCode !== 'undefined') {
    try {
      cv.innerHTML = '';
      new QRCode(cv, { text: text, width: 216, height: 216, colorDark: '#000000', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
      cv.classList.remove('hide');
      ld.classList.add('hide');
      return;
    } catch (e) {}
  }
  ld.innerText = 'QR gagal dimuat. Tekan Buat QR Baru.';
  ld.classList.remove('hide');
}

function showQrisOverlay(text) {
  var ov = document.getElementById('qris-qr-overlay');
  if (!ov) return;
  ov.innerText = text;
  ov.classList.remove('hide');
}

function copyQrisCode() {
  var code = document.getElementById('qris-invoice-id').innerText;
  if (!code || code === '-') return showToast('Kode belum tersedia', 'error');
  navigator.clipboard.writeText(code).then(function() { showToast('Kode pembayaran tersalin!', 'success'); }).catch(function() { showToast('Gagal menyalin', 'error'); });
}

function setQrisButtons(state) {
  var pb = document.getElementById('btn-qris-paid');
  var rb = document.getElementById('btn-qris-reload');
  if (pb) pb.classList.toggle('hide', state !== 'active');
  if (rb) rb.classList.toggle('hide', state !== 'expired');
}

function showQrisStartBox(show) {
  var sb = document.getElementById('qris-start-box');
  var dt = document.getElementById('qris-detail');
  if (sb) sb.classList.toggle('hide', !show);
  if (dt) dt.classList.toggle('hide', show);
}

// Dipanggil saat user memilih produk: hanya reset tampilan, TIDAK membuat invoice
function resetQrisPanel(vipId) {
  qrisVipId = vipId;
  qrisReqSeq++;
  stopQrisTimers();
  qrisTrxId = null;
  qrisCreating = false;
  setQrisBadge('pending');
  resetQrisDisplay();
  setQrisButtons('none');
  showQrisStartBox(true);
  var btn = document.getElementById('btn-qris-show');
  if (btn) { btn.disabled = false; btn.innerText = 'Tampilkan Kode Pembayaran'; }
}

// Dipanggil saat user menekan tombol "Tampilkan Kode Pembayaran"
function showQrisPayment() {
  if (!qrisVipId) return showToast('Pilih produk VIP dulu!', 'error');
  if (qrisCreating) return;
  startQrisPayment(qrisVipId);
}

async function startQrisPayment(vipId) {
  if (!loggedInUsername || !vipId || qrisCreating) return;
  qrisCreating = true;
  qrisVipId = vipId;
  var mySeq = ++qrisReqSeq;
  stopQrisTimers();
  qrisTrxId = null;
  var showBtn = document.getElementById('btn-qris-show');
  if (showBtn) { showBtn.disabled = true; showBtn.innerText = 'Membuat kode pembayaran...'; }
  setQrisBadge('pending');
  resetQrisDisplay();
  setQrisButtons('none');
  showQrisStartBox(false);
  setQrisMessage('Membuat QR pembayaran...', 'var(--text-1)');
  document.getElementById('qris-expiry-text').innerText = '--:--';
  document.getElementById('qris-invoice-id').innerText = '-';
  document.getElementById('qris-trx-id').innerText = '-';
  document.getElementById('qris-amount-display').innerText = 'Rp ' + Number(document.getElementById('selected-vip-price').value || 0).toLocaleString('id-ID');
  try {
    var res = await fetch('/api/qris/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: loggedInUsername, vipId: vipId }) });
    var data = await res.json();
    if (mySeq !== qrisReqSeq) return;
    if (!data.success) {
      showQrisStartBox(true);
      showToast(data.message || 'Gagal membuat QR pembayaran', 'error');
      return;
    }
    qrisTrxId = data.transactionId;
    document.getElementById('qris-amount-display').innerText = 'Rp ' + Number(data.amount).toLocaleString('id-ID');
    document.getElementById('qris-invoice-id').innerText = data.invoiceId || '-';
    document.getElementById('qris-trx-id').innerText = data.transactionId || '-';
    renderQrisQr(data);
    setQrisButtons('active');
    setQrisMessage('Scan QR di atas dengan aplikasi e-wallet / mobile banking dan bayar sesuai jumlah. Setelah membayar, tekan tombol Saya Sudah Bayar.', 'var(--text-1)');
    startQrisCountdown(data.expiresAt);
    qrisPollTimer = setInterval(checkQrisStatus, 5000);
    showToast(data.reused ? 'Kode pembayaran kamu yang masih aktif ditampilkan.' : 'Kode pembayaran siap.', 'success');
    loadUserTransactions();
  } catch (e) {
    if (mySeq !== qrisReqSeq) return;
    showQrisStartBox(true);
    showToast('Kesalahan koneksi', 'error');
  } finally {
    if (mySeq === qrisReqSeq) {
      qrisCreating = false;
      if (showBtn) { showBtn.disabled = false; showBtn.innerText = 'Tampilkan Kode Pembayaran'; }
    }
  }
}

// Tombol "Saya Sudah Bayar": langsung cek ke server / penyedia pembayaran
async function confirmQrisPaid() {
  if (!qrisTrxId) return showToast('Kode pembayaran belum dibuat.', 'error');
  if (qrisManualBusy) return;
  qrisManualBusy = true;
  var btn = document.getElementById('btn-qris-paid');
  if (btn) { btn.disabled = true; btn.innerText = 'Mengecek pembayaran...'; }
  setQrisMessage('Mengecek pembayaran...', 'var(--text-1)');
  var trxAtStart = qrisTrxId;
  try {
    var res = await fetch('/api/qris/status?username=' + encodeURIComponent(loggedInUsername) + '&transactionId=' + encodeURIComponent(trxAtStart) + '&manual=1');
    var data = await res.json();
    if (trxAtStart !== qrisTrxId) return;
    if (!data.success) {
      setQrisMessage(data.message || 'Gagal mengecek pembayaran.', 'var(--err)');
      showToast(data.message || 'Gagal mengecek pembayaran', 'error');
    } else if (data.status === 'paid') {
      onQrisPaid(data);
    } else if (data.status === 'failed') {
      onQrisFailed(data);
    } else if (data.throttled) {
      setQrisMessage('Tunggu beberapa detik, lalu coba lagi.', 'var(--warn)');
    } else if (data.busy) {
      setQrisMessage('Pembayaran sedang diproses. Coba lagi sebentar lagi.', 'var(--warn)');
    } else if (data.warning) {
      setQrisMessage('Belum bisa mengecek ke penyedia pembayaran. Coba lagi sebentar lagi.', 'var(--warn)');
    } else {
      setQrisMessage('Silakan bayar terlebih dahulu.', 'var(--err)');
      showToast('Silakan bayar terlebih dahulu', 'error');
    }
  } catch (e) {
    setQrisMessage('Kesalahan koneksi. Coba lagi.', 'var(--err)');
    showToast('Kesalahan koneksi', 'error');
  } finally {
    qrisManualBusy = false;
    if (btn) { btn.disabled = false; btn.innerText = 'Saya Sudah Bayar'; }
  }
}

async function openQrisFromHistory(trxId) {
  if (!loggedInUsername || !trxId || qrisOpening || qrisCreating) return;
  qrisOpening = true;
  var mySeq = ++qrisReqSeq;
  try {
    var res = await fetch('/api/qris/open?username=' + encodeURIComponent(loggedInUsername) + '&transactionId=' + encodeURIComponent(trxId));
    var data = await res.json();
    if (mySeq !== qrisReqSeq) return;
    if (!data.success) { showToast(data.message || 'Gagal membuka kode pembayaran', 'error'); loadUserTransactions(); return; }
    if (data.status === 'paid') { showToast('Pembayaran ini sudah lunas.', 'success'); loadUserTransactions(); return; }
    stopQrisTimers();
    qrisVipId = data.vipId;
    document.getElementById('selected-vip-id').value = data.vipId || '';
    document.getElementById('selected-vip-price').value = data.vipPrice || '';
    document.getElementById('selected-vip-days').value = data.vipDays || '';
    document.getElementById('selected-vip-name').value = data.vipName || '';
    document.getElementById('selected-vip-display').innerText = (data.vipName || '-') + ' (' + (data.vipDays || 0) + ' request)';
    document.getElementById('selected-vip-price-display').innerText = 'Rp ' + Number(data.vipPrice || data.amount || 0).toLocaleString('id-ID');
    document.getElementById('vip-purchase-form').classList.remove('hide');
    setQrisBadge('pending');
    resetQrisDisplay();
    showQrisStartBox(false);
    qrisTrxId = data.transactionId;
    document.getElementById('qris-amount-display').innerText = 'Rp ' + Number(data.amount).toLocaleString('id-ID');
    document.getElementById('qris-invoice-id').innerText = data.invoiceId || '-';
    document.getElementById('qris-trx-id').innerText = data.transactionId || '-';
    renderQrisQr(data);
    setQrisButtons('active');
    setQrisMessage('Ini kode pembayaran dari riwayat kamu (tanpa QR baru). Scan dan bayar sesuai jumlah, lalu tekan Saya Sudah Bayar.', 'var(--text-1)');
    startQrisCountdown(data.expiresAt);
    qrisPollTimer = setInterval(checkQrisStatus, 5000);
    document.getElementById('qris-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    showToast('Kode pembayaran sebelumnya ditampilkan.', 'success');
  } catch (e) {
    showToast('Kesalahan koneksi', 'error');
  } finally {
    qrisOpening = false;
  }
}

function reloadQrisPayment() {
  if (!qrisVipId) return showToast('Pilih produk VIP dulu!', 'error');
  startQrisPayment(qrisVipId);
}

function applyVipSessionUpdate(s) {
  if (!s) return;
  isVipUser = !!s.isVip;
  var dr = document.getElementById('drawer-role'); if (dr) dr.innerText = 'VIP Member';
  var pr = document.getElementById('profile-role'); if (pr) pr.innerText = 'VIP Member';
  var pq = document.getElementById('profile-quota'); if (pq) pq.innerText = (Math.max(0, (s.totalQuota || BASE_QUOTA) - (s.usedQuota || 0)) * 10).toLocaleString('id-ID') + ' request';
  try { checkVipStatus(s); } catch (e) {}
  try { updateQuotaDisplay(s); } catch (e) {}
}

function onQrisPaid(data) {
  stopQrisTimers();
  qrisTrxId = null;
  setQrisBadge('paid');
  setQrisButtons('none');
  document.getElementById('qris-expiry-text').innerText = '--:--';
  showQrisOverlay('Pembayaran berhasil!');
  setQrisMessage('Pembayaran terdeteksi! Akun kamu sekarang VIP.', 'var(--ok)');
  applyVipSessionUpdate(data.session);
  showToast(data.message || 'Pembayaran berhasil! Akun VIP aktif.', 'success', 5000);
  loadUserTransactions();
}

function onQrisFailed(data) {
  stopQrisTimers();
  qrisTrxId = null;
  setQrisBadge('failed');
  setQrisButtons('expired');
  document.getElementById('qris-expiry-text').innerText = '00:00';
  showQrisOverlay('QR kedaluwarsa / dibatalkan. Tekan Buat QR Baru.');
  setQrisMessage(data.message || 'QR kedaluwarsa / dibatalkan. Tekan Buat QR Baru.', 'var(--err)');
  showToast(data.message || 'QR pembayaran kedaluwarsa', 'error');
  loadUserTransactions();
}


async function checkQrisStatus() {
  if (!qrisTrxId || qrisCheckBusy) return;
  var sec = document.getElementById('section-vipshop');
  if (sec && sec.classList.contains('hide')) return;
  qrisCheckBusy = true;
  var trxAtStart = qrisTrxId;
  try {
    var res = await fetch('/api/qris/status?username=' + encodeURIComponent(loggedInUsername) + '&transactionId=' + encodeURIComponent(trxAtStart));
    var data = await res.json();
    if (trxAtStart !== qrisTrxId) return;
    if (data.status === 'paid') onQrisPaid(data);
    else if (data.status === 'failed') onQrisFailed(data);
  } catch (e) {}
  finally { qrisCheckBusy = false; }
}

document.addEventListener('visibilitychange', function() { if (!document.hidden) checkQrisStatus(); });

async function handleSubmitFeatureRequest() {
  const title = document.getElementById('feature-request-title').value.trim();
  const description = document.getElementById('feature-request-desc').value.trim();
  if (!title || !description) return showToast('Lengkapi!', 'error');
  if (title.length < 3) return showToast('Judul min 3!', 'error');
  if (description.length < 10) return showToast('Deskripsi min 10!', 'error');
  try {
    const res = await fetch('/api/feature-request/submit', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, title, description }) });
    const data = await res.json();
    if (data.success) {
      showToast('Request terkirim!', 'success');
      document.getElementById('feature-request-title').value = '';
      document.getElementById('feature-request-desc').value = '';
      loadUserFeatureRequests();
    } else showToast(data.message || 'Gagal', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

async function loadUserFeatureRequests() {
  if (!loggedInUsername) return;
  const container = document.getElementById('user-feature-requests-list');
  if (!container) return;
  container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Memuat...</p>';
  try {
    const res = await fetch('/api/feature-request/my?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (data.success && data.requests && data.requests.length > 0) {
      container.innerHTML = data.requests.map(req => {
        const statusBadge = req.status === 'approved' ? 'badge-ok' : req.status === 'rejected' ? 'badge-err' : 'badge-warn';
        const statusText = req.status === 'approved' ? 'Disetujui' : req.status === 'rejected' ? 'Ditolak' : 'Menunggu';
        return '<div class="hist-item" style="border-color:rgba(74,222,128,0.25);"><div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px;"><div style="font-size:11.5px; font-weight:700; color:var(--ok); flex:1; min-width:0;">' + escapeHtml(req.title) + '</div><span class="badge ' + statusBadge + '">' + statusText + '</span></div><div style="font-size:11px; color:var(--text-1); line-height:1.4;">' + escapeHtml(req.description) + '</div><div style="font-size:9px; color:var(--text-2); margin-top:5px;">' + new Date(req.timestamp).toLocaleDateString('id-ID', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }) + '</div>' + (req.adminNote ? '<div style="font-size:10px; color:var(--warn); margin-top:5px; padding:5px 7px; background:var(--warn-soft); border-radius:5px;">' + escapeHtml(req.adminNote) + '</div>' : '') + '</div>';
      }).join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Belum ada</p>';
  } catch(e) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:8px;">Gagal</p>'; }
}

async function loadAdminFeatureRequests() {
  if (!isAdminUser) return;
  const container = document.getElementById('admin-feature-requests-list');
  if (!container) return;
  container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Memuat...</p>';
  try {
    const res = await fetch('/api/admin/feature-requests?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (data.success && data.requests && data.requests.length > 0) {
      const pending = data.requests.filter(r => r.status === 'pending');
      const others = data.requests.filter(r => r.status !== 'pending');
      const sorted = [...pending, ...others];
      container.innerHTML = sorted.map(req => {
        const statusBadge = req.status === 'approved' ? 'badge-ok' : req.status === 'rejected' ? 'badge-err' : 'badge-warn';
        const statusText = req.status === 'approved' ? 'Disetujui' : req.status === 'rejected' ? 'Ditolak' : 'Menunggu';
        return '<div class="hist-item" style="border-color:rgba(74,222,128,0.2);"><div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px;"><div style="flex:1; min-width:0;"><div style="font-size:11.5px; font-weight:700; color:var(--ok);">' + escapeHtml(req.title) + '</div><div style="font-size:9px; color:var(--text-2);">Dari: ' + escapeHtml(req.username) + '</div></div><span class="badge ' + statusBadge + '">' + statusText + '</span></div><div style="font-size:10.5px; color:var(--text-1); margin-bottom:5px;">' + escapeHtml(req.description) + '</div>' + (req.adminNote ? '<div style="font-size:9px; color:var(--warn); margin-bottom:5px;">Catatan: ' + escapeHtml(req.adminNote) + '</div>' : '') + '<div style="display:flex; gap:4px; margin-top:5px; padding-top:5px; border-top:1px solid var(--line);"><input type="text" id="admin-note-' + req.id + '" placeholder="Catatan..." class="inp" style="flex:1; padding:5px 8px; font-size:10.5px;"><button onclick="updateFeatureRequestStatus(\\'' + req.id + '\\', \\'approved\\')" class="btn btn-ok btn-xs">✓</button><button onclick="updateFeatureRequestStatus(\\'' + req.id + '\\', \\'rejected\\')" class="btn btn-err btn-xs">✗</button><button onclick="deleteFeatureRequest(\\'' + req.id + '\\')" class="btn btn-ghost btn-xs"></button></div></div>';
      }).join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Belum ada</p>';
  } catch(e) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:8px;">Gagal</p>'; }
}

async function updateFeatureRequestStatus(reqId, status) {
  const noteInput = document.getElementById('admin-note-' + reqId);
  const adminNote = noteInput ? noteInput.value.trim() : '';
  try {
    const res = await fetch('/api/admin/feature-request/update', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, requestId: reqId, status, adminNote }) });
    const data = await res.json();
    if (data.success) { showToast('Diupdate', 'success'); loadAdminFeatureRequests(); }
    else showToast(data.message, 'error');
  } catch(e) { showToast('Gagal', 'error'); }
}

async function deleteFeatureRequest(reqId) {
  if (!confirm('Hapus request ini?')) return;
  try {
    const res = await fetch('/api/admin/feature-request/delete', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, requestId: reqId }) });
    const data = await res.json();
    if (data.success) { showToast('Dihapus', 'success'); loadAdminFeatureRequests(); }
  } catch(e) {}
}

async function loadAdminVipShop() {
  if (!isAdminUser) return;
  const container = document.getElementById('admin-vip-shop-list');
  if (!container) return;
  container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px;">Memuat...</p>';
  try {
    const res = await fetch('/api/vip-shop');
    const data = await res.json();
    if (data.success && data.items && Object.keys(data.items).length > 0) {
      const items = Object.entries(data.items).sort((a,b) => (a[1].order||0) - (b[1].order||0));
      container.innerHTML = items.map(([id, item]) => '<div style="display:flex; justify-content:space-between; align-items:center; padding:7px 9px; background:var(--bg-0); border:1px solid var(--line-2); border-radius:6px;"><div style="flex:1; min-width:0;"><div style="font-size:11px; font-weight:700; color:var(--warn);">' + escapeHtml(item.name) + '</div><div style="font-size:9px; color:var(--text-2);">' + (item.requestLimit || item.days) + ' request • Rp ' + Number(item.price).toLocaleString('id-ID') + ' • ' + (item.active !== false ? '' : '') + '</div></div><div style="display:flex; gap:3px; flex-shrink:0;"><button onclick="editVipShopItem(\\'' + id + '\\', \\'' + encodeURIComponent(item.name) + '\\', ' + item.price + ', ' + (item.requestLimit || item.days) + ')" class="btn btn-ghost btn-xs">E</button><button onclick="toggleVipShopItem(\\'' + id + '\\', ' + (item.active !== false) + ')" class="btn btn-ghost btn-xs">' + (item.active !== false ? 'O' : 'X') + '</button><button onclick="deleteVipShopItem(\\'' + id + '\\')" class="btn btn-ghost btn-xs" style="color:var(--err);">×</button></div></div>').join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px;">Belum ada</p>';
  } catch(e) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:6px;">Gagal</p>'; }
}

async function handleSaveVipShop() {
  if (!isAdminUser) return showToast('Akses ditolak!', 'error');
  const editId = document.getElementById('vip-shop-edit-id').value;
  const name = document.getElementById('vip-shop-name').value.trim();
  const price = parseInt(document.getElementById('vip-shop-price').value);
  const requestLimit = parseInt(document.getElementById('vip-shop-days').value);
  if (!name || isNaN(price) || isNaN(requestLimit)) return showToast('Lengkapi!', 'error');
  if (price < 1000) return showToast('Min Rp 1.000', 'error');
  if (requestLimit < 10 || requestLimit % 10 !== 0) return showToast('Minimal 10 request dan kelipatan 10', 'error');
  try {
    const res = await fetch('/api/admin/vip-shop/save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, id: editId, name, price, requestLimit }) });
    const data = await res.json();
    if (data.success) { showToast(data.message, 'success'); resetVipShopForm(); loadAdminVipShop(); }
    else showToast(data.message, 'error');
  } catch(e) { showToast('Gagal', 'error'); }
}

function editVipShopItem(id, encName, price, days) {
  document.getElementById('vip-shop-edit-id').value = id;
  document.getElementById('vip-shop-name').value = decodeURIComponent(encName);
  document.getElementById('vip-shop-price').value = price;
  document.getElementById('vip-shop-days').value = days;
  document.getElementById('vip-shop-submit-btn').innerText = 'Perbarui';
  document.getElementById('vip-shop-cancel-btn').classList.remove('hide');
}

function resetVipShopForm() {
  document.getElementById('vip-shop-edit-id').value = '';
  document.getElementById('vip-shop-name').value = '';
  document.getElementById('vip-shop-price').value = '';
  document.getElementById('vip-shop-days').value = '';
  document.getElementById('vip-shop-submit-btn').innerText = 'Tambah Layanan';
  document.getElementById('vip-shop-cancel-btn').classList.add('hide');
}

async function toggleVipShopItem(id, currentActive) {
  try {
    const res = await fetch('/api/admin/vip-shop/toggle', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, id, active: !currentActive }) });
    const data = await res.json();
    if (data.success) { showToast(data.message, 'success'); loadAdminVipShop(); }
  } catch(e) {}
}

async function deleteVipShopItem(id) {
  if (!confirm('Hapus layanan?')) return;
  try {
    const res = await fetch('/api/admin/vip-shop/delete', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, id }) });
    const data = await res.json();
    if (data.success) { showToast('Dihapus', 'success'); loadAdminVipShop(); }
  } catch(e) {}
}

async function loadAdminTransactions() {
  if (!isAdminUser) return;
  const container = document.getElementById('admin-transactions-list');
  if (!container) return;
  container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Memuat...</p>';
  try {
    const res = await fetch('/api/admin/transactions?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (data.success && data.transactions && data.transactions.length > 0) {
      const pending = data.transactions.filter(t => t.status === 'pending' || t.status === 'process');
      const others = data.transactions.filter(t => t.status !== 'pending' && t.status !== 'process');
      const sorted = [...pending, ...others];
      container.innerHTML = sorted.map(t => {
        const statusBadge = t.status === 'success' ? 'badge-ok' : t.status === 'failed' ? 'badge-err' : t.status === 'process' ? 'badge-info' : 'badge-warn';
        const statusText = t.status === 'success' ? 'Sukses' : t.status === 'failed' ? 'Gagal' : t.status === 'process' ? 'Diproses' : 'Menunggu';
        const priceFormatted = 'Rp ' + Number(t.vipPrice).toLocaleString('id-ID');
        return '<div class="hist-item"><div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px;"><div style="flex:1; min-width:0;"><div style="font-size:11px; font-weight:700;">' + escapeHtml(t.vipName) + ' <span style="font-size:9px; color:var(--text-2);">oleh ' + escapeHtml(t.username) + '</span></div><div class="mono" style="font-size:9px; color:var(--text-2);">' + escapeHtml(t.transactionId) + '</div></div><span class="badge ' + statusBadge + '">' + statusText + '</span></div><div style="display:flex; justify-content:space-between; align-items:center; font-size:10px; margin-top:4px;"><span style="color:var(--warn); font-weight:700;">' + priceFormatted + '</span><span style="color:var(--text-2);">' + new Date(t.createdAt).toLocaleDateString('id-ID') + '</span></div>' + (t.proofImage ? '<img src="' + t.proofImage + '" alt="Bukti" style="max-width:100%; max-height:100px; border-radius:6px; margin-top:6px; cursor:pointer;" onclick="window.open(this.src)">' : '<div style="font-size:9px; color:var(--err); margin-top:4px;">Belum upload bukti</div>') + '<div style="display:flex; gap:4px; margin-top:6px; padding-top:6px; border-top:1px solid var(--line);">' + ((t.status === 'pending' || t.status === 'process') ? '<button onclick="confirmTransaction(\\'' + t.transactionId + '\\', \\'success\\')" class="btn btn-ok btn-xs" style="flex:1;">Konfirmasi</button><button onclick="confirmTransaction(\\'' + t.transactionId + '\\', \\'failed\\')" class="btn btn-err btn-xs" style="flex:1;">Tolak</button>' : '') + '<button onclick="deleteTransaction(\\'' + t.transactionId + '\\')" class="btn btn-ghost btn-xs"></button></div></div>';
      }).join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Belum ada</p>';
  } catch(e) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:8px;">Gagal</p>'; }
}

async function confirmTransaction(transactionId, status) {
  const note = prompt('Catatan admin (opsional):') || '';
  try {
    const res = await fetch('/api/admin/transaction/confirm', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, transactionId, status, adminNote: note }) });
    const data = await res.json();
    if (data.success) { showToast(data.message, 'success'); loadAdminTransactions(); loadAllUsers(); }
    else showToast(data.message, 'error');
  } catch(e) { showToast('Gagal', 'error'); }
}

async function deleteTransaction(transactionId) {
  if (!confirm('Hapus transaksi?')) return;
  try {
    const res = await fetch('/api/admin/transaction/delete', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, transactionId }) });
    const data = await res.json();
    if (data.success) { showToast('Dihapus', 'success'); loadAdminTransactions(); }
  } catch(e) {}
}

async function handleChangePassword() {
  const oldPassword = document.getElementById('old-password-input').value;
  const newPassword = document.getElementById('new-password-input').value;
  const confirmPassword = document.getElementById('confirm-password-input').value;
  if (!oldPassword || !newPassword || !confirmPassword) return showToast('Semua field wajib!', 'error');
  if (newPassword.length < 4) return showToast('Min 4 karakter!', 'error');
  if (newPassword !== confirmPassword) return showToast('Konfirmasi tidak cocok!', 'error');
  try {
    const res = await fetch('/api/user/change-password', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, oldPassword, newPassword }) });
    const data = await res.json();
    if (data.success) {
      showToast('Password diubah!', 'success');
      document.getElementById('old-password-input').value = '';
      document.getElementById('new-password-input').value = '';
      document.getElementById('confirm-password-input').value = '';
    } else showToast(data.message || 'Gagal', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

function renderProfileAvatar(src) {
  const el = document.getElementById('profile-avatar');
  const top = document.getElementById('user-avatar');
  const drawer = document.getElementById('drawer-avatar');
  if (!el) return;
  const initial = String(loggedInUsername || '?').charAt(0).toUpperCase();
  if (src) {
    el.innerHTML = '<img src="' + escapeHtml(src) + '" alt="Foto profil">';
    if (top) top.innerHTML = '<img src="' + escapeHtml(src) + '" alt="avatar" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">';
    if (drawer) drawer.innerHTML = '<img src="' + escapeHtml(src) + '" alt="avatar" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">';
  } else {
    el.textContent = initial;
    if (top) top.textContent = initial;
    if (drawer) drawer.textContent = initial;
  }
}
function compressProfileImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\\/(png|jpeg|webp)$/i.test(file.type)) return reject(new Error('Format foto harus PNG, JPG/JPEG, atau WEBP.'));
    if (file.size > 8 * 1024 * 1024) return reject(new Error('Ukuran foto terlalu besar. Maksimal 8 MB sebelum diproses.'));
    const img = new Image();
    const reader = new FileReader();
    reader.onload = () => { img.onload = () => {
      const max = 512;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, w, h);
      let q = 0.88, data = c.toDataURL('image/jpeg', q);
      while (data.length > 430 * 1024 && q > 0.45) { q -= 0.07; data = c.toDataURL('image/jpeg', q); }
      if (data.length > 450 * 1024) return reject(new Error('Foto terlalu besar setelah dikompres. Pilih foto lain.'));
      resolve(data);
    }; img.onerror = () => reject(new Error('Foto tidak dapat dibaca.')); img.src = reader.result; };
    reader.onerror = () => reject(new Error('Gagal membaca foto.')); reader.readAsDataURL(file);
  });
}
async function handleProfileAvatarChange(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  try {
    const data = await compressProfileImage(file);
    const token = localStorage.getItem('authToken') || '';
    const res = await fetch('/api/user/profile', { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, token, avatar:data }) });
    const result = await res.json();
    if (!result.success) throw new Error(result.message || 'Gagal menyimpan foto profil');
    profileAvatarData = result.avatar || '';
    renderProfileAvatar(profileAvatarData);
    showToast('Foto profil berhasil diperbarui!', 'success');
  } catch(e) { showToast(e.message || 'Gagal mengubah foto profil', 'error'); }
  ev.target.value = '';
}
async function removeProfileAvatar() {
  if (!profileAvatarData) return;
  if (!confirm('Hapus foto profil?')) return;
  try {
    const token = localStorage.getItem('authToken') || '';
    const res = await fetch('/api/user/profile', { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, token, avatar:'' }) });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Gagal menghapus foto');
    profileAvatarData = ''; renderProfileAvatar(''); showToast('Foto profil dihapus.', 'success');
  } catch(e) { showToast(e.message || 'Gagal', 'error'); }
}
function hexToRgba(hex, alpha) {
  const h = String(hex || '').replace('#','');
  const n = parseInt(h.length === 3 ? h.split('').map(x => x+x).join('') : h, 16);
  if (!Number.isFinite(n)) return 'rgba(59,125,230,' + alpha + ')';
  return 'rgba(' + ((n>>16)&255) + ',' + ((n>>8)&255) + ',' + (n&255) + ',' + alpha + ')';
}
function applyUserTheme(color, persist) {
  if (!/^#[0-9a-f]{6}$/i.test(String(color || ''))) return;
  const root = document.documentElement;
  const c = String(color).toLowerCase();
  root.style.setProperty('--accent', c);
  root.style.setProperty('--accent-2', c);
  root.style.setProperty('--accent-soft', hexToRgba(c, 0.14));
  if (persist !== false && loggedInUsername) localStorage.setItem('am_user_theme_color_' + String(loggedInUsername).toLowerCase(), c);
  const input = document.getElementById('theme-color-input'); if (input) input.value = c;
}
function loadUserTheme() { applyUserTheme(localStorage.getItem('am_user_theme_color_' + String(loggedInUsername || '').toLowerCase()) || '#3b7de6', false); }
function resetUserTheme() { localStorage.removeItem('am_user_theme_color_' + String(loggedInUsername || '').toLowerCase()); applyUserTheme('#3b7de6', false); showToast('Warna dikembalikan ke default.', 'success'); }
function renderReferralProfile(code, used) {
  const codeView = document.getElementById('referral-code-view');
  const inputWrap = document.getElementById('referral-input-wrap');
  const card = document.getElementById('profile-referral-card');
  if (!card) return;
  if (used) {
    if (codeView) codeView.classList.remove('hide');
    if (inputWrap) inputWrap.classList.add('hide');
  } else {
    if (codeView) codeView.classList.remove('hide');
    if (inputWrap) inputWrap.style.display = 'block';
  }
  const codeEl = document.getElementById('my-referral-code'); if (codeEl) codeEl.textContent = code || 'Memuat...';
}
function copyMyReferralCode() {
  const code = document.getElementById('my-referral-code')?.textContent || '';
  if (!code || code === 'Memuat...') return;
  navigator.clipboard.writeText(code).then(() => showToast('Kode referral disalin!', 'success')).catch(() => showToast('Gagal menyalin', 'error'));
}
async function applyReferralCode() {
  const code = String(document.getElementById('referral-code-input')?.value || '').trim().toLowerCase();
  if (!/^bngus[a-z0-9]{8}$/.test(code)) return showToast('Format kode referral tidak valid.', 'error');
  try {
    const token = localStorage.getItem('authToken') || '';
    const res = await fetch('/api/referral/apply', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, token, code }) });
    const data = await res.json();
    if (!data.success) return showToast(data.message || 'Gagal menggunakan referral.', 'error');
    document.getElementById('referral-input-wrap').classList.add('hide');
    showToast(data.message || 'Referral berhasil!', 'success');
    if (data.totalQuota !== undefined) { updateQuotaDisplay(data); document.getElementById('profile-quota').innerText = Math.max(0, (data.totalQuota || 0) - (data.usedQuota || 0)) * 10 + ' request'; }
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

async function triggerUpdateUsername() {
  const newUsername = document.getElementById('new-username-input').value.trim();
  if (!newUsername) return showToast('Masukkan username baru!', 'error');
  try {
    const response = await fetch('/api/user/username', { method:'PUT', headers:{'Content-Type':'application/json', 'Authorization': 'Bearer ' + (localStorage.getItem('authToken') || '')}, body: JSON.stringify({ currentUsername: loggedInUsername, newUsername }) });
    const result = await response.json();
    if (response.ok && result.success) {
      showToast('Username diubah!', 'success');
      loggedInUsername = result.newUsername;
      localStorage.setItem('savedUsername', loggedInUsername);
      document.getElementById('logged-username').innerText = loggedInUsername;
      document.getElementById('profile-uname').innerText = loggedInUsername;
      document.getElementById('drawer-username').innerText = loggedInUsername;
      document.getElementById('new-username-input').value = '';
    } else showToast(result.message || 'Gagal', 'error');
  } catch (e) { showToast('Kesalahan jaringan', 'error'); }
}

async function loadVerifiedEmails(force = false) {
  if (!loggedInUsername) return;
  const now = Date.now();
  if (!force && now - lastEmailsFetch < CACHE_DURATION.emails) { const cached = getCached('verifiedEmails'); if (cached) { renderVerifiedEmails(cached); return; } }
  try {
    const res = await fetch('/api/user/my-emails?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (!data.success) return;
    lastEmailsFetch = now; setCache('verifiedEmails', data, CACHE_DURATION.emails); renderVerifiedEmails(data);
  } catch (e) {}
}

function renderVerifiedEmails(data) {
  updateQuotaStatusCard(data);
  handleCountdown(data);
}

function updateQuotaStatusCard(data) {
  const total = data.totalQuota || BASE_QUOTA;
  const used = data.usedQuota || 0;
  userQuotaData = { usedQuota: used * 10, bonusQuota: (data.bonusQuota || 0) * 10, totalQuota: total * 10, nextResetTime: 0, lastResetTime: 0 };
}

function handleCountdown(data) {
  if (quotaCountdownInterval) { clearInterval(quotaCountdownInterval); quotaCountdownInterval = null; }
  if (globalCountdownInterval) { clearInterval(globalCountdownInterval); globalCountdownInterval = null; }
  const countdownCard = document.getElementById('reset-countdown-card');
  const resetBannerMain = document.getElementById('reset-banner-main');
  if (countdownCard) countdownCard.classList.add('hide');
  if (resetBannerMain) resetBannerMain.classList.add('hide');
  updateResetTimerDisplay(data);
}

function updateResetTimerDisplay(data) {
  const total = data.totalQuota || BASE_QUOTA;
  const used = data.usedQuota || 0;
  const remain = Math.max(0, total - used) * 10;
  const el = document.getElementById('reset-timer-display');
  if (!el) return;
  el.innerText = remain.toLocaleString('id-ID') + ' request';
  el.style.color = remain > 0 ? 'var(--text-0)' : 'var(--err)';
}

function initFileDrop() {
  const dropZone = document.getElementById('file-drop-zone');
  const fileInput = document.getElementById('admin-video-file');
  if (!dropZone || !fileInput) return;
  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', (e) => { e.preventDefault(); dropZone.classList.remove('dragover'); if (e.dataTransfer.files.length) { fileInput.files = e.dataTransfer.files; handleFileSelect(e.dataTransfer.files[0]); } });
  fileInput.addEventListener('change', (e) => { if (e.target.files.length) handleFileSelect(e.target.files[0]); });
}

function handleFileSelect(file) {
  const info = document.getElementById('file-info');
  const btn = document.getElementById('btn-upload-video');
  if (!file.type.startsWith('video/')) return showToast('Harus video!', 'error');
  if (file.size > 200 * 1024 * 1024) return showToast('Max 200MB', 'error');
  selectedVideoFile = file;
  const sizeMB = (file.size / 1024 / 1024).toFixed(2);
  info.innerText = '' + file.name + ' (' + sizeMB + ' MB)';
  info.classList.remove('hide'); btn.disabled = false;
  showToast('Video siap: ' + sizeMB + 'MB', 'info');
}

async function handleUploadVideo() {
  if (!isAdminUser) return showToast('Akses ditolak!', 'error');
  if (!selectedVideoFile) return showToast('Pilih video!', 'error');
  const file = selectedVideoFile;
  const CHUNK_SIZE = 512 * 1024;
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
  const uploadId = 'up_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
  const progressContainer = document.getElementById('upload-progress-container');
  const progressFill = document.getElementById('upload-progress-fill');
  const percentText = document.getElementById('upload-percent');
  const statusText = document.getElementById('upload-status-text');
  const speedText = document.getElementById('upload-speed');
  const btn = document.getElementById('btn-upload-video');
  const btnText = document.getElementById('btn-upload-text');
  progressContainer.classList.remove('hide'); btn.disabled = true; btnText.innerText = 'Mengunggah...';
  const startTime = Date.now();
  let uploadedBytes = 0;
  try {
    statusText.innerText = 'Memulai...';
    const initRes = await fetch('/api/admin/upload-init', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, uploadId, filename: file.name, totalChunks, fileSize: file.size, fileType: file.type }) });
    const initData = await initRes.json();
    if (!initData.success) throw new Error(initData.message || 'Gagal init');
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, file.size);
      const chunk = file.slice(start, end);
      const chunkBase64 = await blobToBase64(chunk);
      statusText.innerText = 'Chunk ' + (i+1) + '/' + totalChunks;
      const chunkRes = await fetch('/api/admin/upload-chunk', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, uploadId, chunkIndex: i, chunkData: chunkBase64 }) });
      const chunkData = await chunkRes.json();
      if (!chunkData.success) throw new Error(chunkData.message || 'Gagal chunk ' + i);
      uploadedBytes += chunk.size;
      const percent = Math.round((uploadedBytes / file.size) * 100);
      progressFill.style.width = percent + '%';
      percentText.innerText = percent + '%';
      const elapsed = (Date.now() - startTime) / 1000;
      const speed = (uploadedBytes / 1024 / 1024) / elapsed;
      speedText.innerText = '' + speed.toFixed(2) + ' MB/s • ' + (uploadedBytes/1024/1024).toFixed(2) + '/' + (file.size/1024/1024).toFixed(2) + ' MB';
    }
    statusText.innerText = 'Finalizing...';
    const finalRes = await fetch('/api/admin/upload-finalize', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, uploadId }) });
    const finalData = await finalRes.json();
    if (!finalData.success) throw new Error(finalData.message || 'Gagal finalize');
    progressFill.style.width = '100%'; percentText.innerText = '100%';
    statusText.innerText = 'Berhasil!'; speedText.innerText = 'Waktu: ' + ((Date.now() - startTime) / 1000).toFixed(1) + 's';
    showToast('Video diperbarui!', 'success');
    selectedVideoFile = null;
    document.getElementById('admin-video-file').value = '';
    document.getElementById('file-info').classList.add('hide');
    fetchFeaturedVideo(true);
    setTimeout(() => { progressContainer.classList.add('hide'); progressFill.style.width = '0%'; }, 2500);
  } catch (err) {
    showToast('Upload gagal: ' + err.message, 'error');
    statusText.innerText = 'Gagal'; progressFill.style.background = 'var(--err)';
  } finally { btn.disabled = false; btnText.innerText = 'Upload Video'; }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function updateQuotaDisplay(data) {
  const total = data.totalQuota || BASE_QUOTA + (data.bonusQuota || 0);
  document.getElementById('quota-display').innerText = ((data.usedQuota || 0) * 10).toLocaleString('id-ID') + '/' + (total * 10).toLocaleString('id-ID') + ' request';
}
function checkVipStatus(data) {
  const banner = document.getElementById('vip-status-banner');
  if (data.isVip && !data.isAdmin) { banner.classList.remove('hide'); document.getElementById('vip-expiry-text').innerText = 'Paket request aktif'; }
  else banner.classList.add('hide');
}

async function changeServerState(newState) {
  if (!isAdminUser) return;
  try {
    const res = await fetch('/api/admin/set-status', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ status: newState, username: loggedInUsername }) });
    const data = await res.json();
    if (data.success) { updateStatusUI(newState); serverOnline = (newState === 'online'); setCache('serverStatus', newState, CACHE_DURATION.status); showToast('Server: ' + newState.toUpperCase(), 'success'); }
  } catch(e) { showToast('Gagal', 'error'); }
}

async function handleSetVip() {
  if (!isAdminUser) return;
  const targetUser = document.getElementById('vip-target-user').value.trim();
  const requestLimit = parseInt(document.getElementById('vip-duration-days').value);
  if (!targetUser || isNaN(requestLimit)) return showToast('Lengkapi!', 'error');
  try {
    const res = await fetch('/api/admin/set-vip', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, targetUser, requestLimit }) });
    const data = await res.json();
    if (data.success) { showToast(data.message, 'success'); document.getElementById('vip-target-user').value = ''; document.getElementById('vip-duration-days').value = ''; loadAdminVipList(); loadAllUsers(); }
    else showToast(data.message, 'error');
  } catch(e) { showToast('Gagal', 'error'); }
}

async function loadAdminVipList() {
  if (!isAdminUser) return;
  try {
    const res = await fetch('/api/admin/get-vip-list?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    const container = document.getElementById('admin-vip-list');
    if (data.success && Object.keys(data.vipUsers).length > 0) {
      container.innerHTML = Object.entries(data.vipUsers).map(([uname, val]) => '<div style="display:flex; justify-content:space-between; align-items:center; padding:7px 9px; background:var(--bg-0); border:1px solid rgba(251,191,36,0.2); border-radius:6px;"><div><span style="color:var(--warn); font-weight:700;">' + uname + '</span><span style="color:var(--text-2); display:block; font-size:9px;">Limit: ' + Number(val.requestUsed || 0).toLocaleString('id-ID') + '/' + Number(val.requestLimit || 0).toLocaleString('id-ID') + ' request • sisa ' + Number(val.requestRemaining || 0).toLocaleString('id-ID') + '</span></div><button onclick="handleRemoveVip(\\'' + uname + '\\')" class="btn btn-ghost btn-xs" style="color:var(--err);">Hapus</button></div>').join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Tidak ada</p>';
  } catch(e) {}
}

async function handleRemoveVip(targetUser) {
  if (!confirm('Cabut VIP untuk ' + targetUser + '?')) return;
  try {
    const res = await fetch('/api/admin/remove-vip', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, targetUser }) });
    const data = await res.json();
    if (data.success) { showToast('Dicabut', 'success'); loadAdminVipList(); loadAllUsers(); }
  } catch(e) {}
}

async function handleCreateVipAccount() {
  if (!isAdminUser) return showToast('Akses ditolak!', 'error');
  const vipUsername = document.getElementById('vip-create-username').value.trim().toLowerCase();
  const vipPassword = document.getElementById('vip-create-password').value.trim();
  const requestLimit = parseInt(document.getElementById('vip-create-days').value);
  if (!vipUsername || !vipPassword || isNaN(requestLimit)) return showToast('Lengkapi!', 'error');
  if (vipPassword.length < 4) return showToast('Pass min 4!', 'error');
  if (requestLimit < 10 || requestLimit % 10 !== 0) return showToast('Minimal 10 request dan kelipatan 10!', 'error');
  try {
    const res = await fetch('/api/admin/create-vip-account', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, vipUsername, vipPassword, requestLimit }) });
    const data = await res.json();
    if (data.success) {
      showToast(data.message, 'success');
      document.getElementById('vip-create-username').value = '';
      document.getElementById('vip-create-password').value = '';
      document.getElementById('vip-create-days').value = '';
      loadVipAccounts(); loadAllUsers();
    } else showToast(data.message, 'error');
  } catch(e) { showToast('Gagal', 'error'); }
}

async function loadVipAccounts() {
  if (!isAdminUser) return;
  try {
    const res = await fetch('/api/admin/get-vip-accounts?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    const container = document.getElementById('vip-accounts-list');
    if (data.success && Object.keys(data.vipAccounts).length > 0) {
      const now = Date.now();
      container.innerHTML = Object.entries(data.vipAccounts).map(([uname, val]) => {
        const isActive = !!val.isActive;
        return '<div style="padding:9px 11px; background:linear-gradient(135deg,var(--warn-soft),var(--accent-soft)); border:1px solid rgba(251,191,36,0.3); border-radius:8px;"><div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px;"><div style="flex:1; min-width:0;"><div class="mono" style="font-size:11px; font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + escapeHtml(uname) + '</div><div class="mono" style="font-size:10px; color:var(--text-2);">Pwd: ' + escapeHtml(val.password) + '</div><div class="mono" style="font-size:10px;color:var(--warn);">' + Number(val.requestLimit || 0).toLocaleString('id-ID') + ' request</div></div><span class="badge ' + (isActive ? 'badge-ok' : 'badge-err') + '">' + (isActive ? Number(val.requestRemaining || 0).toLocaleString('id-ID') + ' SISA' : 'HABIS') + '</span></div><div style="display:flex; justify-content:space-between; align-items:center; font-size:10px;"><span style="color:var(--warn);">Terpakai ' + Number(val.requestUsed || 0).toLocaleString('id-ID') + '/' + Number(val.requestLimit || 0).toLocaleString('id-ID') + ' request</span><div style="display:flex; gap:3px;"><button onclick="copyVipCredentials(\\'' + escapeHtml(uname) + '\\', \\'' + escapeHtml(val.password) + '\\')" class="btn btn-ghost btn-xs"></button><button onclick="deleteVipAccount(\\'' + escapeHtml(uname) + '\\')" class="btn btn-ghost btn-xs" style="color:var(--err);"></button></div></div></div>';
      }).join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Belum ada</p>';
  } catch(e) {}
}

function copyVipCredentials(username, password) {
  const text = 'Username: ' + username + '\\nPassword: ' + password;
  navigator.clipboard.writeText(text).then(() => showToast('Tersalin!', 'success'));
}

async function deleteVipAccount(vipUsername) {
  if (!confirm('Hapus akun VIP ' + vipUsername + '?')) return;
  try {
    const res = await fetch('/api/admin/delete-vip-account', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, vipUsername }) });
    const data = await res.json();
    if (data.success) { showToast('Dihapus', 'success'); loadVipAccounts(); loadAllUsers(); }
    else showToast(data.message, 'error');
  } catch(e) { showToast('Gagal', 'error'); }
}

async function loadAllUsers() {
  if (!isAdminUser) return showToast('Akses ditolak!', 'error');
  const container = document.getElementById('all-users-list');
  container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px;">Memuat...</p>';
  try {
    const res = await fetch('/api/admin/get-all-users?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    if (!data.success) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:8px;">Gagal: ' + (data.message || 'Error') + '</p>'; return; }
    cachedUserList = data.users || [];
    document.getElementById('stat-total').innerText = data.stats.total;
    document.getElementById('stat-admins').innerText = data.stats.admins;
    document.getElementById('stat-vips').innerText = data.stats.vips;
    document.getElementById('stat-reset').innerText = data.stats.exhausted || 0;
    renderUserList();
    showToast('Loaded ' + data.stats.total + ' user', 'success');
  } catch (e) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:8px;">Kesalahan koneksi</p>'; }
}

function setUserFilter(filter) {
  currentUserFilter = filter;
  document.querySelectorAll('.user-filter-btn').forEach(btn => {
    const isActive = btn.dataset.filter === filter;
    btn.style.background = isActive ? 'var(--accent)' : '';
    btn.style.color = isActive ? 'white' : '';
  });
  renderUserList();
}

function filterUserList() { renderUserList(); }

function renderUserList() {
  const container = document.getElementById('all-users-list');
  const search = (document.getElementById('user-search-input').value || '').toLowerCase().trim();
  let filtered = cachedUserList.filter(u => {
    if (currentUserFilter === 'admin' && !u.isAdmin) return false;
    if (currentUserFilter === 'vip' && !u.isVip) return false;
    if (currentUserFilter === 'regular' && (u.isAdmin || u.isVip)) return false;
    if (currentUserFilter === 'empty' && !u.isExhausted) return false;
    if (search) return u.username.toLowerCase().includes(search) || (u.email && u.email.toLowerCase().includes(search));
    return true;
  });
  if (filtered.length === 0) { container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:8px; font-style:italic;">Tidak ada</p>'; return; }
  const now = Date.now();
  container.innerHTML = filtered.map(u => {
    let badgeClass = 'badge-muted', badgeText = 'User', borderColor = 'var(--line-2)';
    if (u.isAdmin) { badgeClass = 'badge-warn'; badgeText = 'Admin'; borderColor = 'rgba(251,191,36,0.4)'; }
    else if (u.isVip) { badgeClass = 'badge-accent'; badgeText = 'VIP'; borderColor = 'rgba(59,125,230,0.45)'; }
    var fmt = function(n) { return Number(n || 0).toLocaleString('id-ID'); };
    let quotaText = fmt(u.usedRequests) + '/' + fmt(u.totalRequests) + ' request' + (u.bonusRequests > 0 ? ' (+' + fmt(u.bonusRequests) + ' bonus)' : '');
    let quotaColor = u.isAdmin ? 'var(--warn)' : (u.isVip ? 'var(--accent)' : 'var(--info)');
    if (u.isExhausted) quotaColor = 'var(--err)';
    let resetText = u.isExhausted ? 'Habis' : fmt(u.remainingRequests) + ' request';
    let vipText = '';
    const safeUser = u.username.replace(/'/g, "\\\\'");
    return '<div style="padding:8px 10px; background:var(--bg-0); border:1px solid ' + borderColor + '; border-radius:7px;"><div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px; margin-bottom:5px;"><div style="flex:1; min-width:0;"><div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;"><span class="mono" style="font-weight:700; color:var(--text-0); font-size:11.5px;">' + escapeHtml(u.username) + '</span><span class="badge ' + badgeClass + '" style="font-size:9px;">' + badgeText + '</span></div><div style="font-size:9.5px; color:var(--text-2); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-top:1px;">' + escapeHtml(u.email) + '</div></div></div><div style="display:grid; grid-template-columns:1fr 1fr; gap:5px; font-size:9.5px;"><div style="padding:5px; background:var(--info-soft); border-radius:5px;"><div style="color:var(--text-2); font-size:8px; text-transform:uppercase; font-weight:700;">Limit Request</div><div class="mono" style="color:' + quotaColor + '; font-weight:700;">' + quotaText + '</div></div><div style="padding:5px; background:var(--accent-soft); border-radius:5px;"><div style="color:var(--text-2); font-size:8px; text-transform:uppercase; font-weight:700;">Sisa Request</div><div class="mono" style="color:var(--accent); font-weight:700;">' + resetText + '</div></div></div>' + (vipText ? '<div style="font-size:9.5px; color:var(--warn); margin-top:5px; font-weight:600;">' + vipText + '</div>' : '') + (u.activatedEmails && u.activatedEmails.length > 0 ? '<details style="margin-top:5px;"><summary style="font-size:9.5px; color:var(--info); cursor:pointer;">' + u.activatedEmails.length + ' email</summary><div style="margin-top:3px; padding-left:6px;">' + u.activatedEmails.slice(0, 10).map(e => '<div class="mono" style="font-size:9px; color:var(--text-2); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">• ' + escapeHtml(e) + '</div>').join('') + (u.activatedEmails.length > 10 ? '<div style="font-size:9px; color:var(--text-2); font-style:italic;">... +' + (u.activatedEmails.length - 10) + '</div>' : '') + '</div></details>' : '') + '<div style="display:flex; gap:4px; margin-top:6px; padding-top:6px; border-top:1px solid var(--line);"><button onclick="quickSetVip(\\'' + safeUser + '\\')" class="btn btn-ghost btn-xs" style="flex:1;">VIP</button><button onclick="copyUsername(\\'' + safeUser + '\\')" class="btn btn-ghost btn-xs" style="flex:1;">Copy</button>' + (u.isAdmin && u.username === loggedInUsername ? '' : '<button onclick="deleteUserAccount(\\'' + safeUser + '\\', ' + (u.isAdmin ? 'true' : 'false') + ')" class="btn btn-ghost btn-xs" style="flex:1; color:var(--err);">Hapus</button>') + '</div></div>';
  }).join('');
}

async function deleteUserAccount(targetUsername, isTargetAdmin) {
  const confirmText = isTargetAdmin ? 'HAPUS ADMIN "' + targetUsername + '"?\\n\\nPermanen!' : 'Hapus akun "' + targetUsername + '"?';
  if (!confirm(confirmText)) return;
  if (isTargetAdmin) { const second = prompt('Ketik "HAPUS" untuk konfirmasi:'); if (second !== 'HAPUS') { showToast('Dibatalkan', 'info'); return; } }
  try {
    const res = await fetch('/api/admin/delete-user', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, targetUsername }) });
    const data = await res.json();
    if (data.success) { showToast('Akun dihapus!', 'success'); loadAllUsers(); }
    else showToast(data.message || 'Gagal', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

function quickSetVip(username) {
  document.getElementById('vip-target-user').value = username;
  document.getElementById('vip-duration-days').focus();
  showToast('Username siap: ' + username, 'info');
  document.getElementById('vip-target-user').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function copyUsername(username) { navigator.clipboard.writeText(username).then(() => showToast('Tersalin!', 'success')); }

function updateChatBadge() {
  const badge = document.getElementById('chat-unread-badge');
  if (unreadChatCount > 0) { badge.textContent = unreadChatCount > 99 ? '99+' : unreadChatCount; badge.classList.remove('hide'); }
  else badge.classList.add('hide');
}

async function checkNewChatMessages() {
  if (!loggedInUsername || !isPageVisible) return;
  const now = Date.now();
  if (now - lastChatFetch < CACHE_DURATION.chat) return;
  try {
    const res = await fetch('/api/chat/messages');
    const data = await res.json();
    if (data.success && data.messages) {
      const entries = Object.entries(data.messages).sort((a,b) => a[1].timestamp - b[1].timestamp);
      if (entries.length > 0) {
        const latestId = entries[entries.length - 1][0];
        if (lastChatMessageId && latestId !== lastChatMessageId && entries[entries.length-1][1].username !== loggedInUsername) { unreadChatCount++; updateChatBadge(); }
        lastChatMessageId = latestId; lastChatFetch = now;
      }
    }
  } catch(e) {}
}

async function loadGlobalChat(force = false) {
  if (!loggedInUsername || !isPageVisible) return;
  const now = Date.now();
  if (!force && now - lastChatFetch < CACHE_DURATION.chat) { const cached = getCached('globalChat'); if (cached) { renderGlobalChat(cached); return; } }
  const container = document.getElementById('chat-messages');
  try {
    const res = await fetch('/api/chat/messages');
    const data = await res.json();
    lastChatFetch = now; setCache('globalChat', data, CACHE_DURATION.chat); renderGlobalChat(data);
  } catch(e) { container.innerHTML = '<p style="font-size:11px; color:var(--err); text-align:center; padding:12px;">Gagal</p>'; }
}

function renderChatReactions(id, msg) {
  const me = String(loggedInUsername || '').toLowerCase();
  const reactions = msg.reactions || {};
  let chips = '';
  const keys = Object.keys(CHAT_REACT_MAP).filter(function(k) { return reactions[k]; })
    .concat(Object.keys(reactions).filter(function(k) { return !CHAT_REACT_MAP[k] && CHAT_EMOJI_BY_ID[k]; }));
  keys.forEach(function(k) {
    const users = reactions[k] ? Object.keys(reactions[k]) : [];
    if (users.length > 0) {
      const mine = users.indexOf(me) !== -1;
      chips += '<button class="react-chip' + (mine ? ' mine' : '') + '" data-id="' + id + '" data-k="' + k + '" onclick="reactChatMessage(this.dataset.id,this.dataset.k)">' + chatReactionEmoji(k) + ' ' + users.length + '</button>';
    }
  });
  const addBtn = '<button class="react-chip react-add" data-id="' + id + '" onclick="toggleReactPicker(this.dataset.id)">+</button>';
  let picker = '';
  if (openReactPickerId === id) {
    const pickBtn = function(k, e) { return '<button class="react-pick" data-id="' + id + '" data-k="' + k + '" onclick="reactChatMessage(this.dataset.id,this.dataset.k)">' + e + '</button>'; };
    picker = '<div class="react-picker">' + Object.keys(CHAT_REACT_MAP).map(function(k) { return pickBtn(k, CHAT_REACT_MAP[k]); }).join('') +
      '<button class="react-more" onclick="toggleReactExpanded()">' + (reactPickerExpanded ? 'Tutup' : 'Lainnya') + '</button></div>';
    if (reactPickerExpanded) {
      const g = CHAT_EMOJI_GROUPS[reactPickerGroup] || CHAT_EMOJI_GROUPS[0];
      picker += '<div class="react-ext"><div class="react-tabs">' + CHAT_EMOJI_GROUPS.map(function(grp, i) {
        return '<button class="react-tab' + (grp === g ? ' active' : '') + '" onclick="setReactGroup(' + i + ')">' + grp.name + '</button>';
      }).join('') + '</div><div class="react-grid">' + g.list.map(function(e) { return pickBtn(chatEmojiId(e), e); }).join('') + '</div></div>';
    }
  }
  return '<div class="chat-reacts">' + chips + addBtn + '</div>' + picker;
}

function renderChatPoll(id, msg) {
  const me = String(loggedInUsername || '').toLowerCase();
  const poll = msg.poll || {};
  const opts = Array.isArray(poll.options) ? poll.options : Object.values(poll.options || {});
  const votes = msg.votes || {};
  const voters = Object.keys(votes);
  const total = voters.length;
  const counts = opts.map(() => 0);
  voters.forEach(u => { const v = votes[u]; if (typeof v === 'number' && counts[v] !== undefined) counts[v]++; });
  const myVote = votes[me];
  const closed = !!poll.closed;
  let html = '<div class="poll-title">' + escapeHtml(poll.question || '') + '</div>';
  html += '<div class="poll-meta">' + (closed ? 'Polling sudah ditutup' : 'Polling aktif - pilih satu jawaban (bisa diganti)') + '</div>';
  opts.forEach((opt, i) => {
    const pct = total > 0 ? Math.round((counts[i] / total) * 100) : 0;
    const chosen = myVote === i;
    html += '<button class="poll-opt' + (chosen ? ' chosen' : '') + '"' + (closed ? ' disabled' : '') + ' data-id="' + id + '" data-i="' + i + '" onclick="voteChatPoll(this.dataset.id,Number(this.dataset.i))"><span class="poll-fill" style="width:' + pct + '%"></span><span class="poll-opt-text">' + (chosen ? '' : '') + escapeHtml(String(opt)) + '</span><span class="poll-opt-count">' + counts[i] + ' suara · ' + pct + '%</span></button>';
  });
  html += '<div class="poll-meta">' + total + ' suara' + (myVote === undefined ? '' : ' · kamu sudah memilih') + '</div>';
  if (isAdminUser) html += '<button class="poll-admin-btn" data-id="' + id + '" onclick="toggleChatPoll(this.dataset.id)">' + (closed ? 'Buka polling lagi' : 'Tutup polling') + '</button>';
  return html;
}

function renderGlobalChat(data) {
  const container = document.getElementById('chat-messages');
  if (!container) return;
  const pollBtn = document.getElementById('chat-poll-btn');
  if (pollBtn) pollBtn.classList.toggle('hide', !isAdminUser);
  if (!data.success || !data.messages) { container.innerHTML = '<p style="font-size:12px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">Belum ada</p>'; return; }
  const entries = Object.entries(data.messages).sort((a,b) => a[1].timestamp - b[1].timestamp);
  if (entries.length === 0) { container.innerHTML = '<p style="font-size:12px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">Belum ada. Jadilah yang pertama!</p>'; return; }
  lastChatMessageId = entries[entries.length - 1][0];
  const wasAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 60;
  const prevTop = container.scrollTop;
  container.innerHTML = entries.map(([id, msg]) => {
    const isPoll = msg.type === 'poll' && !!msg.poll;
    const isMe = String(msg.username || '').toLowerCase() === String(loggedInUsername || '').toLowerCase();
    const isAdmin = !!msg.isAdmin;
    const isVip = !!msg.isVip;
    const bubbleClass = isPoll ? 'chat-msg-poll' : (isMe ? 'chat-msg-me' : 'chat-msg-them');
    const time = new Date(msg.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const date = new Date(msg.timestamp).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
    const isToday = new Date(msg.timestamp).toDateString() === new Date().toDateString();
    const timeStr = isToday ? time : date + ' ' + time;
    const avatar = msg.avatar ? '<img src="' + escapeHtml(msg.avatar) + '" alt="avatar">' : escapeHtml(String(msg.username || '?').charAt(0).toUpperCase());
    const roleBadge = isAdmin ? '<span class="chat-role-badge chat-role-vip">ADMIN</span>' : (isVip ? '<span class="chat-role-badge chat-role-vip">VIP</span>' : '<span class="chat-role-badge chat-role-user">USER</span>');
    const ownAttrs = isMe && !isPoll ? ' onclick="if(event.target.closest(\\'button\\')) return; openChatMessageActions(\\'' + id + '\\')" oncontextmenu="event.preventDefault();openChatMessageActions(\\'' + id + '\\')"' : '';
    const bodyHtml = isPoll ? renderChatPoll(id, msg) : '<div>' + escapeHtml(msg.message) + (msg.editedAt ? '<span class="chat-edit-mark">(diedit)</span>' : '') + '</div>';
    return '<div class="chat-msg ' + bubbleClass + '" data-message-id="' + escapeHtml(id) + '"' + ownAttrs + '><div class="chat-msg-header"><span class="chat-user-avatar">' + avatar + '</span><span>' + escapeHtml(msg.username) + '</span>' + roleBadge + '</div>' + bodyHtml + renderChatReactions(id, msg) + '<div class="chat-time">' + timeStr + '</div></div>';
  }).join('');
  if (wasAtBottom || prevTop === 0) container.scrollTop = container.scrollHeight;
  else container.scrollTop = prevTop;
  updateOnlineCount(onlineUsersCount);
}

function openChatMessageActions(messageId) {
  const cached = getCached('globalChat');
  const msg = cached && cached.messages ? cached.messages[messageId] : null;
  if (!msg || String(msg.username || '').toLowerCase() !== String(loggedInUsername || '').toLowerCase() || msg.type === 'poll') return;
  closeChatActionMenu();
  const menu = document.createElement('div');
  menu.id = 'chat-action-menu';
  menu.className = 'chat-action-menu';
  menu.innerHTML = '<button onclick="editChatMessage(\\'' + escapeHtml(messageId) + '\\')">Edit</button><button onclick="deleteOwnChatMessage(\\'' + escapeHtml(messageId) + '\\')">Hapus</button>';
  document.body.appendChild(menu);
  const source = document.querySelector('[data-message-id="' + CSS.escape(messageId) + '"]');
  const rect = source ? source.getBoundingClientRect() : { left: 20, bottom: 100, width: 0, height: 0 };
  menu.style.left = Math.min(Math.max(8, rect.left), window.innerWidth - 165) + 'px';
  menu.style.top = Math.min(window.innerHeight - 100, rect.bottom + 6) + 'px';
  setTimeout(() => document.addEventListener('click', closeChatActionMenu, { once:true }), 0);
}
function closeChatActionMenu() { const m = document.getElementById('chat-action-menu'); if (m) m.remove(); }
async function deleteOwnChatMessage(messageId) {
  closeChatActionMenu();
  if (!confirm('Hapus pesan ini?')) return;
  try {
    const res = await fetch('/api/chat/delete', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, messageId }) });
    const data = await res.json();
    if (data.success) { showToast('Pesan dihapus', 'success'); lastChatFetch = 0; await loadGlobalChat(true); }
    else showToast(data.message || 'Gagal menghapus pesan', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}
async function editChatMessage(messageId) {
  closeChatActionMenu();
  const cached = getCached('globalChat');
  const msg = cached && cached.messages ? cached.messages[messageId] : null;
  if (!msg) return;
  const next = prompt('Edit pesan:', msg.message || '');
  if (next === null) return;
  if (!next.trim()) return showToast('Pesan tidak boleh kosong', 'error');
  try {
    const res = await fetch('/api/chat/edit', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, messageId, message: next }) });
    const data = await res.json();
    if (data.success) { showToast('Pesan diperbarui', 'success'); lastChatFetch = 0; await loadGlobalChat(true); }
    else showToast(data.message || 'Gagal mengedit pesan', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

async function sendChatMessage() {
  if (!loggedInUsername) return showToast('Harus login!', 'error');
  const input = document.getElementById('chat-input');
  const message = input.value.trim();
  if (!message) return;
  input.value = '';
  try {
    const res = await fetch('/api/chat/send', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, message }) });
    const data = await res.json();
    if (data.success) { lastChatFetch = 0; await loadGlobalChat(true); }
    else { showToast(data.message || 'Gagal', 'error'); input.value = message; }
  } catch(e) { showToast('Kesalahan koneksi', 'error'); input.value = message; }
}

async function deleteChatMessage(messageId) {
  if (!isAdminUser) return;
  if (!confirm('Hapus pesan?')) return;
  try {
    const res = await fetch('/api/chat/delete', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, messageId }) });
    const data = await res.json();
    if (data.success) { showToast('Dihapus', 'success'); lastChatFetch = 0; loadGlobalChat(true); }
  } catch(e) {}
}

function rerenderChatFromCache() {
  const cached = getCached('globalChat');
  if (cached) renderGlobalChat(cached); else loadGlobalChat(true);
}
function toggleReactExpanded() { reactPickerExpanded = !reactPickerExpanded; rerenderChatFromCache(); }
function setReactGroup(i) { reactPickerGroup = i; rerenderChatFromCache(); }

function toggleReactPicker(id) {
  openReactPickerId = (openReactPickerId === id) ? null : id;
  reactPickerExpanded = false;
  reactPickerGroup = 0;
  const cached = getCached('globalChat');
  if (cached) renderGlobalChat(cached); else loadGlobalChat(true);
}

async function reactChatMessage(messageId, reaction) {
  if (!loggedInUsername) return showToast('Harus login!', 'error');
  openReactPickerId = null;
  reactPickerExpanded = false;
  try {
    const res = await fetch('/api/chat/react', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, messageId, reaction }) });
    const data = await res.json();
    if (data.success) { lastChatFetch = 0; await loadGlobalChat(true); }
    else showToast(data.message || 'Gagal memberi reaksi', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

function toggleChatPollForm() {
  if (!isAdminUser) return;
  const f = document.getElementById('chat-poll-form');
  if (f) f.classList.toggle('hide');
}

async function submitChatPoll() {
  if (!isAdminUser) return showToast('Hanya admin yang bisa membuat polling!', 'error');
  const question = document.getElementById('chat-poll-question').value.trim();
  const options = Array.prototype.map.call(document.querySelectorAll('.chat-poll-opt'), el => el.value.trim()).filter(Boolean);
  if (!question) return showToast('Pertanyaan polling wajib diisi!', 'error');
  if (options.length < 2) return showToast('Minimal 2 pilihan jawaban!', 'error');
  try {
    const res = await fetch('/api/chat/poll', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, question, options }) });
    const data = await res.json();
    if (data.success) {
      showToast('Polling terkirim!', 'success');
      document.getElementById('chat-poll-question').value = '';
      document.querySelectorAll('.chat-poll-opt').forEach(el => { el.value = ''; });
      document.getElementById('chat-poll-form').classList.add('hide');
      lastChatFetch = 0; await loadGlobalChat(true);
      const c = document.getElementById('chat-messages'); if (c) c.scrollTop = c.scrollHeight;
    } else showToast(data.message || 'Gagal mengirim polling', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

async function voteChatPoll(messageId, optionIndex) {
  if (!loggedInUsername) return showToast('Harus login!', 'error');
  try {
    const res = await fetch('/api/chat/vote', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, messageId, optionIndex }) });
    const data = await res.json();
    if (data.success) { showToast('Jawabanmu tersimpan!', 'success'); lastChatFetch = 0; await loadGlobalChat(true); }
    else showToast(data.message || 'Gagal menyimpan jawaban', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

async function toggleChatPoll(messageId) {
  if (!isAdminUser) return;
  try {
    const res = await fetch('/api/chat/poll-close', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ adminUsername: loggedInUsername, messageId }) });
    const data = await res.json();
    if (data.success) { showToast(data.message || 'Berhasil', 'success'); lastChatFetch = 0; await loadGlobalChat(true); }
    else showToast(data.message || 'Gagal', 'error');
  } catch(e) { showToast('Kesalahan koneksi', 'error'); }
}

async function loadUserAnnouncements(force = false) {
  const now = Date.now();
  if (!force && now - lastAnnouncementsFetch < CACHE_DURATION.announcements) { const cached = getCached('userAnnouncements'); if (cached) { renderUserAnnouncements(cached); return; } }
  try {
    const res = await fetch('/api/announcements');
    const data = await res.json();
    lastAnnouncementsFetch = now; setCache('userAnnouncements', data, CACHE_DURATION.announcements); renderUserAnnouncements(data);
  } catch(e) {}
}

function renderUserAnnouncements(data) {
  const container = document.getElementById('user-announcement-container');
  if (!container) return;
  if (data.success && Object.keys(data.announcements).length > 0) {
    const entries = Object.entries(data.announcements).sort((a,b) => b[1].timestamp - a[1].timestamp);
    container.innerHTML = entries.map(([id, val]) => '<div style="padding:11px 13px; background:var(--accent-soft); border:1px solid rgba(59,125,230,0.2); border-radius:9px;"><div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px;"><div style="font-size:11.5px; font-weight:700; color:var(--accent);">' + escapeHtml(val.title) + '</div><div class="mono" style="font-size:9px; color:var(--text-2);">' + new Date(val.timestamp).toLocaleDateString('id-ID') + '</div></div><div style="font-size:11px; color:var(--text-1); line-height:1.5; white-space:pre-line;">' + escapeHtml(val.content) + '</div></div>').join('');
  } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:12px; font-style:italic;">Belum ada</p>';
}

async function loadAdminAnnouncements() {
  if (!isAdminUser) return;
  try {
    const res = await fetch('/api/announcements');
    const data = await res.json();
    const container = document.getElementById('admin-info-list');
    if (data.success && Object.keys(data.announcements).length > 0) {
      const entries = Object.entries(data.announcements).sort((a,b) => b[1].timestamp - a[1].timestamp);
      container.innerHTML = entries.map(([id, val]) => '<div style="display:flex; justify-content:space-between; align-items:center; padding:6px 8px; background:var(--bg-0); border:1px solid rgba(251,191,36,0.2); border-radius:6px;"><div style="flex:1; min-width:0;"><span style="color:var(--warn); font-weight:700; font-size:10.5px; display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + escapeHtml(val.title) + '</span></div><div style="display:flex; gap:2px; flex-shrink:0;"><button onclick="editAnnouncement(\\'' + id + '\\', \\'' + encodeURIComponent(val.title) + '\\', \\'' + encodeURIComponent(val.content) + '\\')" class="btn btn-ghost btn-xs">E</button><button onclick="deleteAnnouncement(\\'' + id + '\\')" class="btn btn-ghost btn-xs" style="color:var(--err);">×</button></div></div>').join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Belum ada</p>';
  } catch(e) {}
}

async function handleSaveAnnouncement() {
  if (!isAdminUser) return;
  const id = document.getElementById('info-edit-id').value;
  const title = document.getElementById('info-title').value.trim();
  const content = document.getElementById('info-content').value.trim();
  if (!title || !content) return showToast('Lengkapi!', 'error');
  const endpoint = id ? '/api/admin/update-announcement' : '/api/admin/create-announcement';
  try {
    const res = await fetch(endpoint, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, id, title, content }) });
    const data = await res.json();
    if (data.success) {
      showToast(data.message, 'success');
      resetInfoForm(); loadAdminAnnouncements();
      lastAnnouncementsFetch = 0; loadUserAnnouncements(true);
    } else showToast(data.message, 'error');
  } catch(e) { showToast('Gagal', 'error'); }
}

function editAnnouncement(id, encTitle, encContent) {
  document.getElementById('info-edit-id').value = id;
  document.getElementById('info-title').value = decodeURIComponent(encTitle);
  document.getElementById('info-content').value = decodeURIComponent(encContent);
  document.getElementById('info-submit-btn').innerText = 'Perbarui';
  document.getElementById('info-cancel-btn').classList.remove('hide');
}

function resetInfoForm() {
  document.getElementById('info-edit-id').value = '';
  document.getElementById('info-title').value = '';
  document.getElementById('info-content').value = '';
  document.getElementById('info-submit-btn').innerText = 'Publikasikan';
  document.getElementById('info-cancel-btn').classList.add('hide');
}

async function deleteAnnouncement(id) {
  if (!confirm('Hapus informasi ini?')) return;
  try {
    const res = await fetch('/api/admin/delete-announcement', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, id }) });
    const data = await res.json();
    if (data.success) { showToast('Dihapus', 'success'); loadAdminAnnouncements(); lastAnnouncementsFetch = 0; loadUserAnnouncements(true); }
  } catch(e) {}
}

async function handleCreateRedeem() {
  if (!isAdminUser) return;
  const code = document.getElementById('gen-code').value.trim().toUpperCase();
  const quotaPerUser = parseInt(document.getElementById('gen-quota-per-user').value);
  const maxClaims = parseInt(document.getElementById('gen-max-claims').value);
  if (!code || isNaN(quotaPerUser) || isNaN(maxClaims)) return showToast('Lengkapi!', 'error');
  if (quotaPerUser < 10 || quotaPerUser % 10 !== 0) return showToast('Minimal 10 request dan kelipatan 10!', 'error');
  if (maxClaims < 1) return showToast('Min 1!', 'error');
  try {
    const res = await fetch('/api/admin/create-redeem', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, code, quotaPerUser, maxClaims }) });
    const data = await res.json();
    if (data.success) {
      showToast(data.message, 'success');
      document.getElementById('gen-code').value = '';
      document.getElementById('gen-quota-per-user').value = '';
      document.getElementById('gen-max-claims').value = '';
      loadAdminRedeems(); lastRedeemsFetch = 0; loadActiveRedeems(true);
    } else showToast(data.message, 'error');
  } catch(e) {}
}

async function loadAdminRedeems() {
  if (!isAdminUser) return;
  try {
    const res = await fetch('/api/admin/get-redeems?username=' + encodeURIComponent(loggedInUsername));
    const data = await res.json();
    const container = document.getElementById('admin-redeem-list');
    if (data.success && Object.keys(data.redeems).length > 0) {
      container.innerHTML = Object.entries(data.redeems).map(([code, val]) => '<div style="display:flex; justify-content:space-between; align-items:center; padding:6px 8px; background:var(--bg-0); border:1px solid rgba(251,191,36,0.2); border-radius:6px;"><div><span class="mono" style="color:var(--warn); font-weight:700; font-size:10.5px;">' + code + '</span><span style="color:var(--text-2); display:block; font-size:9px;">' + (val.quotaPerUser || 1) + '/user • ' + val.claimedCount + '/' + val.maxClaims + '</span></div><button onclick="handleDeleteRedeem(\\'' + code + '\\')" class="btn btn-ghost btn-xs" style="color:var(--err);">×</button></div>').join('');
    } else container.innerHTML = '<p style="font-size:11px; color:var(--text-2); text-align:center; padding:6px; font-style:italic;">Belum ada</p>';
  } catch(e) {}
}

async function handleDeleteRedeem(code) {
  if (!confirm('Hapus kode ' + code + '?')) return;
  try {
    const res = await fetch('/api/admin/delete-redeem', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, code }) });
    const data = await res.json();
    if (data.success) { showToast('Dihapus', 'success'); loadAdminRedeems(); lastRedeemsFetch = 0; loadActiveRedeems(true); }
  } catch(e) {}
}

async function handleSendEmail() {
  const email = document.getElementById('target-email').value.trim();
  if (!email) return showToast('Masukkan email!', 'error');
  if (!guardServerOnline('Alight Motion')) return;
  const btn = document.getElementById('btn-send');
  const sendText = document.getElementById('send-text');
  btn.disabled = true; sendText.innerText = 'Mengirim...';
  const resultBox = document.getElementById('result-box');
  const resultText = document.getElementById('result-text');
  resultBox.classList.remove('hide'); resultText.innerText = 'Memproses...';
  try {
    const res = await fetch('/api/magiclink', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: loggedInUsername, email }) });
    const data = await res.json();
    if (data.success) {
      sendText.innerText = 'Kirim Magic Link';
      currentResultText = '' + (data.message || 'Magic link berhasil dikirim.');
      resultText.innerText = currentResultText;
      if (data.orderId) showToast('Order ID: ' + data.orderId, 'order', 5000);
      else showToast('Magic link terkirim!', 'success');
      if (!isAdminUser && data.quotaInfo) updateQuotaDisplay(data.quotaInfo);
      loadVerifiedEmails(true);
    } else {
      sendText.innerText = 'Kirim Magic Link';
      currentResultText = 'Error: ' + data.message;
      resultText.innerText = currentResultText;
      if (data.refilled) showToast(data.message || 'Gagal! Limit Request dikembalikan.', 'error', 4000);
      else showToast(data.message, 'error');
      if (data.quotaInfo) updateQuotaDisplay(data.quotaInfo);
      loadVerifiedEmails(true);
    }
  } catch (err) {
    sendText.innerText = 'Kirim Magic Link';
    currentResultText = 'Error: ' + err.message;
    resultText.innerText = currentResultText;
    showToast('Gagal kirim', 'error');
  } finally { btn.disabled = false; }
}

async function handleActivate() {
  const magicUrl = document.getElementById('magic-url').value.trim();
  const verifEmail = document.getElementById('target-email').value.trim();
  if (!magicUrl) return showToast('Link wajib diisi!', 'error');
  if (!verifEmail) return showToast('Email wajib diisi!', 'error');
  if (!guardServerOnline('Alight Motion Verifikasi')) return;
  const resultBox = document.getElementById('result-box');
  const resultText = document.getElementById('result-text');
  resultBox.classList.remove('hide'); resultText.innerText = 'Memverifikasi...';
  try {
    const res = await fetch('/api/verif', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ url: magicUrl, email: verifEmail, username: loggedInUsername }) });
    const data = await res.json();
    if (data.success) {
      currentResultText = '' + (data.message || 'Verifikasi berhasil!');
      resultText.innerText = currentResultText;
      showToast('Verifikasi berhasil!', 'success');
    } else {
      currentResultText = '' + (data.error || data.message || 'Verifikasi gagal.');
      resultText.innerText = currentResultText;
      showToast(data.error || data.message || 'Verifikasi gagal', 'error');
    }
  } catch (err) {
    currentResultText = 'Error: ' + err.message;
    resultText.innerText = currentResultText;
    showToast('Gagal verifikasi', 'error');
  }
}

function copyResult() {
  if (!currentResultText) return;
  navigator.clipboard.writeText(currentResultText).then(() => showToast('Tersalin!', 'success'));
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text || '';
  return div.innerHTML;
}

async function handleLogout() {
  await markOffline();
  stopOnlineTracking();
  stopNotifPolling();
  try { await unsubscribeFromPush(); } catch (e) {}
  if (quotaCountdownInterval) clearInterval(quotaCountdownInterval);
  if (globalCountdownInterval) clearInterval(globalCountdownInterval);
  if (chatRefreshInterval) clearInterval(chatRefreshInterval);
  if (statusPollInterval) clearInterval(statusPollInterval);
  if (videoPollInterval) clearInterval(videoPollInterval);
  try { await fetch('/api/auth/logout', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ token: localStorage.getItem('authToken') || '' }) }); } catch (e) {}
  localStorage.removeItem('authToken');
  localStorage.removeItem('savedUsername');
  sessionStorage.clear();
  location.reload();
}

initFileDrop();

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const drawer = document.getElementById('nav-drawer');
    if (drawer.classList.contains('open')) toggleMenu();
  }
});
</script>

${BANGGUS_AI_UI}
</body>
</html>`;

// ==========================================
// SERVER
// ==========================================
const PORT = process.env.PORT || 3001;

function jsonResponse(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 50 * 1024 * 1024) { reject(new Error('Payload too large')); req.destroy(); }
      body += chunk;
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}


// ================= BANGGUS AI =================
// Provider DeepAI mengikuti fungsi deepaiChat yang diberikan pengguna (tanpa AI_API_KEY environment).
const BANGGUS_AI_DEFAULTS = {
  enabled: true,
  freeDailyLimit: 20,
  extensionHours: 24,
  extensionCost: 20,
  freeLevel: 'medium',
  vipLevel: 'high',
  models: [
    { id: 'banggus-2.8', name: 'Banggus 2.8', providerModel: 'standard', level: 'high', speed: 'cepat', vipOnly: false, active: true },
    { id: 'banggus-2.5', name: 'Banggus 2.5', providerModel: 'standard', level: 'medium', speed: 'normal', vipOnly: false, active: true }
  ]
};
const BANGGUS_FILES_DIR = path.join(os.tmpdir(), 'banggus-ai-files');
if (!fs.existsSync(BANGGUS_FILES_DIR)) fs.mkdirSync(BANGGUS_FILES_DIR, { recursive: true });
setInterval(() => {
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(BANGGUS_FILES_DIR)) {
      const fp = path.join(BANGGUS_FILES_DIR, f);
      try { if (now - fs.statSync(fp).mtimeMs > 60 * 60 * 1000) fs.unlinkSync(fp); } catch (e) {}
    }
  } catch (e) {}
}, 30 * 60 * 1000).unref();

async function getBanggusAiSettings() {
  const snap = await get(child(ref(db), 'settings/banggusAI'));
  const saved = snap.exists() ? snap.val() : {};
  return {
    ...BANGGUS_AI_DEFAULTS, ...saved,
    models: Array.isArray(saved.models) && saved.models.length ? saved.models : BANGGUS_AI_DEFAULTS.models
  };
}
async function saveBanggusAiSettings(settings) {
  const safe = {
    enabled: settings.enabled !== false,
    freeDailyLimit: Math.max(1, Math.min(500, Number(settings.freeDailyLimit) || 20)),
    extensionHours: Math.max(1, Math.min(720, Number(settings.extensionHours) || 24)),
    extensionCost: Math.max(1, Math.min(100000, Number(settings.extensionCost) || 20)),
    freeLevel: ['low','medium','high'].includes(settings.freeLevel) ? settings.freeLevel : 'medium',
    vipLevel: ['low','medium','high'].includes(settings.vipLevel) ? settings.vipLevel : 'high',
    models: (Array.isArray(settings.models) ? settings.models : []).slice(0, 30).map(m => ({
      id: String(m.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0,40),
      name: String(m.name || 'Banggus AI').slice(0,60),
      providerModel: String(m.providerModel || 'standard').slice(0,100),
      level: ['low','medium','high'].includes(m.level) ? m.level : 'medium',
      speed: String(m.speed || 'normal').slice(0,30),
      vipOnly: !!m.vipOnly, active: m.active !== false
    })).filter(m => m.id)
  };
  await set(ref(db, 'settings/banggusAI'), safe);
  return safe;
}
function banggusLevelGuide(level) {
  if (level === 'low') return 'Jawab sederhana dan singkat. Fokus pada pertanyaan dasar.';
  if (level === 'high') return 'Berikan analisis mendalam, solusi lengkap, contoh, dan langkah praktis bila relevan.';
  return 'Berikan jawaban cukup rinci, jelas, akurat, dan contoh seperlunya.';
}
function banggusJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Content-Length':Buffer.byteLength(body)});
  res.end(body);
}
async function banggusAuth(body) {
  const username = String(body.username || '').toLowerCase();
  if (!username || /[.#$\[\]\/\s]/.test(username) || !(await validateSessionToken(username, body.token))) return null;
  const user = await getUserFromDb(username);
  return user ? { username, user } : null;
}
function banggusDataUrl(file) {
  if (!file || typeof file.data !== 'string') return null;
  const raw = file.data.replace(/^data:[^,]+,/, '');
  if (raw.length > 3 * 1024 * 1024) throw safeErr('File terlalu besar (maksimal 2 MB).');
  const buf = Buffer.from(raw, 'base64');
  const type = String(file.type || 'application/octet-stream').toLowerCase();
  if (!/^(image\/(png|jpeg|webp|gif)|text\/plain|application\/pdf)$/.test(type)) throw safeErr('Format lampiran belum didukung.');
  return { data: raw, type, name: String(file.name || 'lampiran').replace(/[^\w.\-]/g,'_').slice(0,100), buffer: buf };
}
const BANGGUS_DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function deepaiHash(input) {
  const a = [];
  for (let b = 0; b < 64;) a[b] = 0 | (4294967296 * Math.sin(++b % Math.PI));
  let d, e, f, g = [(d = 1732584193), (e = 4023233417), ~d, ~e], h = [], l = unescape(encodeURIComponent(input)) + '\u0080', k = l.length;
  let c = ((--k / 4 + 2) | 15);
  for (h[--c] = 8 * k; ~k;) h[k >> 2] |= l.charCodeAt(k) << (8 * k--);
  for (let b = 0, m = 0; b < c; b += 16) {
    for (k = g; 64 > m;) {
      const round = m >> 4;
      const idx = [m, 5 * m + 1, 3 * m + 5, 7 * m][round] & 15;
      const shift = [7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21][4 * round + (m++ % 4)];
      f = k[0] + [d & e | (~d & f), (f & d) | (~f & e), d ^ e ^ f, e ^ (d | ~f)][round] + a[m - 1] + ~~h[b | idx];
      k = [(f = k[3]), d + ((f << shift) | (f >>> -shift)), d, e];
      d = k[1] | 0; e = k[2];
    }
    for (m = 4; m;) g[--m] += k[m];
  }
  let result = '';
  for (let l2 = 0; l2 < 32;) result += ((g[l2 >> 3] >> (4 * (1 ^ l2++))) & 15).toString(16);
  return result.split('').reverse().join('');
}
function generateApiKey(userAgent = BANGGUS_DEFAULT_UA) {
  const rand = Math.round(Math.random() * 100000000000) + '';
  const h1 = deepaiHash(userAgent + rand + 'hackers_become_a_little_stinkier_every_time_they_hack');
  const h2 = deepaiHash(userAgent + h1);
  const h3 = deepaiHash(userAgent + h2);
  return `tryit-${rand}-${h3}`;
}
async function deepaiChat(prompt, options = {}) {
  const model = options.model || 'standard';
  const chatStyle = options.chatStyle || 'chat';
  const userAgent = options.userAgent || BANGGUS_DEFAULT_UA;
  const history = Array.isArray(options.history) ? options.history : [{ role: 'user', content: prompt }];
  const sessionUuid = options.sessionUuid || crypto.randomUUID();
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const form = new FormData();
      form.append('chat_style', chatStyle);
      form.append('language', options.language || 'id');
      form.append('chatHistory', JSON.stringify(history));
      form.append('model', model);
      form.append('session_uuid', sessionUuid);
      form.append('hacker_is_stinky', 'very_stinky');
      if (options.image && options.image.buffer) form.append('image', new Blob([options.image.buffer], { type: options.image.type }), options.image.name || 'foto.jpg');
      const response = await fetch('https://api.deepai.org/hacking_is_a_serious_crime', {
        method: 'POST',
        headers: { 'api-key': generateApiKey(userAgent), 'User-Agent': userAgent, Origin: 'https://deepai.org', Referer: 'https://deepai.org/chat' },
        body: form,
        signal: AbortSignal.timeout(60000)
      });
      const responseText = await response.text();
      if (!response.ok) {
        lastErr = new Error('DeepAI HTTP ' + response.status + ': ' + responseText.slice(0, 300));
        if (response.status >= 500 || response.status === 429) { await new Promise(r => setTimeout(r, 900)); continue; }
        break;
      }
      const text = responseText.trim();
      if (!text) { lastErr = new Error('DeepAI mengembalikan respons kosong'); continue; }
      return { status: true, creator: 'Banggus', model, prompt, response: text };
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise(r => setTimeout(r, 700));
    }
  }
  console.error('[BANGGUS AI] Provider gagal:', lastErr && lastErr.message);
  throw safeErr('Layanan AI sedang sibuk atau tidak merespons. Coba lagi sebentar lagi.');
}
async function banggusCallProvider(messages, modelName) {
  const result = await deepaiChat('', { model: modelName || 'standard', chatStyle: 'chat', language: 'id', history: messages });
  if (!result.response) throw safeErr('AI tidak memberikan jawaban.');
  return result.response;
}

// Validasi foto dari user: hanya PNG/JPG, tipe ditentukan dari isi file (magic bytes), bukan dari klaim client.
function banggusImage(img) {
  if (!img || typeof img.data !== 'string') return null;
  const raw = img.data.replace(/^data:[^,]+,/, '');
  if (raw.length > 5 * 1024 * 1024) throw safeErr('Foto terlalu besar (maksimal sekitar 3 MB).');
  const buf = Buffer.from(raw, 'base64');
  let type = null;
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) type = 'image/png';
  else if (buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) type = 'image/jpeg';
  if (!type) throw safeErr('Format foto harus PNG atau JPG.');
  return { data: buf.toString('base64'), type, buffer: buf, name: 'foto.' + (type === 'image/png' ? 'png' : 'jpg') };
}
// Provider pembaca gambar. Jika BANGGUS_VISION_URL + BANGGUS_VISION_API_KEY diisi (endpoint OpenAI-compatible
// yang mendukung gambar), itu yang dipakai. Jika tidak, gambar dikirim lewat DeepAI (field "image").
async function banggusCallVision(messages, modelName, image) {
  const vUrl = String(process.env.BANGGUS_VISION_URL || '').trim();
  const vKey = String(process.env.BANGGUS_VISION_API_KEY || '').trim();
  if (vUrl && vKey) {
    const dataUrl = 'data:' + image.type + ';base64,' + image.data;
    const msgs = messages.map((m, i) => i === messages.length - 1
      ? { role: 'user', content: [{ type: 'text', text: m.content }, { type: 'image_url', image_url: { url: dataUrl } }] }
      : m);
    let j = null, ok = false;
    try {
      const r = await fetch(vUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + vKey },
        body: JSON.stringify({ model: process.env.BANGGUS_VISION_MODEL || modelName, messages: msgs }),
        signal: AbortSignal.timeout(90000)
      });
      ok = r.ok;
      const txt = await r.text();
      try { j = JSON.parse(txt); } catch (e) { j = null; }
      if (!ok) console.error('[BANGGUS AI] Vision HTTP ' + r.status + ': ' + txt.slice(0, 300));
    } catch (e) { console.error('[BANGGUS AI] Vision gagal:', e && e.message); }
    const out = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!ok || !out) throw safeErr('Layanan AI pembaca foto sedang bermasalah. Coba lagi nanti.');
    return String(out);
  }
  const result = await deepaiChat('', { model: modelName || 'standard', chatStyle: 'chat', language: 'id', history: messages, image });
  if (!result.response) throw safeErr('AI tidak memberikan jawaban.');
  return result.response;
}

const server = http.createServer(async (req, res) => {
  let parsedUrl;
  let currentServerStatus = 'online';
  try {
    parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end('Bad request.');
  }

  try {
    currentServerStatus = await getServerStatusFromDb();

    // Endpoint AI dan pengelolaan model Banggus
    if (parsedUrl.pathname === '/api/banggus-ai/settings' && req.method === 'GET') {
      const username = String(parsedUrl.searchParams.get('username') || '').toLowerCase();
      const token = String(req.headers['x-token'] || parsedUrl.searchParams.get('token') || '');
      if (!(await validateSessionToken(username, token))) return banggusJson(res, 401, {success:false,message:'Sesi login tidak valid.'});
      const user = await getUserFromDb(username);
      if (!user) return banggusJson(res, 401, {success:false,message:'Akun tidak ditemukan.'});
      const cfg = await getBanggusAiSettings();
      const now = Date.now(), day = new Date().toISOString().slice(0,10);
      const usage = user.aiUsageDay === day ? Number(user.aiUsageCount || 0) : 0;
      const vip = !!user.isAdmin || (!!user.isVipAccount && Number(userRequestStats(user).remainingRequests) > 0);
      return banggusJson(res, 200, {success:true, enabled:cfg.enabled, unlimited:true, vip, models:cfg.models.filter(m => m.active).map(({providerModel,...m})=>({...m, vipOnly:!!m.vipOnly, locked:!!m.vipOnly && !vip})), used:0, limit:null});
    }
    if (parsedUrl.pathname === '/api/banggus-ai/admin-settings' && req.method === 'GET') {
      const username = String(parsedUrl.searchParams.get('username') || '').toLowerCase();
      const token = String(req.headers['x-token'] || '');
      const admin = await getUserFromDb(username);
      if (!admin || !admin.isAdmin || !(await validateSessionToken(username, token))) return banggusJson(res,403,{success:false,message:'Khusus admin.'});
      return banggusJson(res,200,{success:true,settings:await getBanggusAiSettings()});
    }
    if (parsedUrl.pathname === '/api/banggus-ai/admin-settings' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const auth = await banggusAuth(body);
      if (!auth || !auth.user.isAdmin) return banggusJson(res, 403, {success:false,message:'Khusus admin.'});
      const saved = await saveBanggusAiSettings(body.settings || {});
      return banggusJson(res, 200, {success:true,settings:saved});
    }
    if (parsedUrl.pathname === '/api/banggus-ai/extend' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const auth = await banggusAuth(body);
      if (!auth) return banggusJson(res, 401, {success:false,message:'Silakan login kembali.'});
      const cfg = await getBanggusAiSettings(), user = auth.user;
      const vip = !!user.isAdmin || (!!user.isVipAccount && Number(userRequestStats(user).remainingRequests) > 0);
      if (vip) return banggusJson(res, 200, {success:true,message:'Akun VIP tidak memerlukan perpanjangan.'});
      // Biaya 20 request diambil dari kuota request aplikasi (2 unit kuota, masing-masing 10 request).
      await checkAndExpireBonusQuota(auth.username);
      const fresh = (await getUserFromDb(auth.username)) || user;
      const stats = userRequestStats(fresh);
      if (Number(stats.remainingRequests) < cfg.extensionCost) return banggusJson(res, 400, {success:false,message:'Request tersisa tidak cukup. Perlu '+cfg.extensionCost+' request.'});
      fresh.activatedEmails = Array.isArray(fresh.activatedEmails) ? fresh.activatedEmails : [];
      const units = Math.ceil(cfg.extensionCost / 10);
      for (let i=0;i<units;i++) fresh.activatedEmails.push('banggus_ai_extend_'+Date.now()+'_'+i+'_'+crypto.randomBytes(3).toString('hex'));
      fresh.aiExtensionUntil = Math.max(Date.now(), Number(fresh.aiExtensionUntil || 0)) + cfg.extensionHours * 3600000;
      if (fresh.activatedEmails.length >= (Number(fresh.baseQuota || BASE_QUOTA) + Number(fresh.bonusQuota || 0))) fresh.requestExhaustedAt = Date.now();
      await saveUserToDb(auth.username, fresh);
      return banggusJson(res, 200, {success:true,message:'Akses AI diperpanjang '+cfg.extensionHours+' jam.',extensionUntil:fresh.aiExtensionUntil,quotaInfo:buildSessionPayload(auth.username, fresh)});
    }
    if (parsedUrl.pathname === '/api/banggus-ai/chat' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const auth = await banggusAuth(body);
      if (!auth) return banggusJson(res, 401, {success:false,message:'Silakan login kembali.'});
      const cfg = await getBanggusAiSettings();
      if (!cfg.enabled) return banggusJson(res, 403, {success:false,message:'Banggus AI sedang dinonaktifkan admin.'});
      const user = auth.user, now = Date.now(), day = new Date().toISOString().slice(0,10);
      const vip = !!user.isAdmin || (!!user.isVipAccount && Number(userRequestStats(user).remainingRequests) > 0);
      const extensionActive = Number(user.aiExtensionUntil || 0) > now;
      const used = user.aiUsageDay === day ? Number(user.aiUsageCount || 0) : 0;
      // Banggus AI tanpa batas pesan untuk semua user (limit harian dihapus).
      const modelId = String(body.model || 'banggus-2.5');
      const model = cfg.models.find(m => m.id === modelId && m.active);
      if (!model) return banggusJson(res, 403, {success:false,message:'Model tidak tersedia.'});
      if (model.vipOnly && !vip) return banggusJson(res, 403, {success:false,vipRequired:true,message:'Model VIP ini khusus user VIP. Beli VIP untuk memakainya, atau pilih model lain.'});
      const prompt = String(body.message || '').trim();
      if (!prompt && !body.file && !body.image) return banggusJson(res, 400, {success:false,message:'Tulis pesan, lampirkan file, atau kirim foto terlebih dahulu.'});
      if (prompt.length > 12000) return banggusJson(res, 400, {success:false,message:'Pesan terlalu panjang.'});
      let attachment = null, image = null;
      try { attachment = body.file ? banggusDataUrl(body.file) : null; image = body.image ? banggusImage(body.image) : null; } catch (fe) { return banggusJson(res, 400, {success:false,message:publicErr(fe,'Lampiran tidak valid.')}); }
      if (attachment && attachment.type !== 'text/plain') return banggusJson(res, 400, {success:false,message:'Lampiran dokumen hanya mendukung file teks (.txt, .md, .json, dll). Untuk gambar gunakan tombol foto (PNG/JPG).'});
      const tierLevel = vip ? cfg.vipLevel : cfg.freeLevel; const levels = ['low','medium','high']; const effectiveLevel = levels[Math.min(levels.indexOf(tierLevel), levels.indexOf(model.level || 'medium'))] || 'medium'; const systemPrompt = 'Nama kamu Banggus, asisten AI Banggus. Jika ditanya siapa kamu, jawab: "Halo juga, saya asisten AI Banggus, ada yang bisa dibantu?" Selalu gunakan bahasa Indonesia kecuali diminta lain. '+banggusLevelGuide(effectiveLevel)+' Jangan mengaku telah membuat atau melampirkan file jika belum benar-benar tersedia.';
      const history = Array.isArray(body.history) ? body.history.slice(-12).filter(m=>['user','assistant'].includes(m.role)).map(m=>({role:m.role,content:String(m.content||'').slice(0,5000)})) : [];
      let userContent = prompt || (image ? 'Tolong jelaskan isi foto ini.' : 'Tolong periksa lampiran ini.');
      if (attachment) userContent += '\n\nLampiran ' + attachment.name + ' (maksimal 12.000 karakter pertama dibaca):\n' + attachment.buffer.toString('utf8').slice(0, 12000);
      let answer;
      try { const aiMessages = [{role:'system',content:systemPrompt},...history,{role:'user',content:userContent}]; answer = image ? await banggusCallVision(aiMessages,model.providerModel,image) : await banggusCallProvider(aiMessages,model.providerModel); }
      catch (pe) { return banggusJson(res, 502, {success:false,message:publicErr(pe,'Layanan AI sedang bermasalah. Coba lagi nanti.')}); }
      // Jika user meminta file teks/dokumen, buat artefak nyata yang bisa diunduh.
      let generatedFile = null;
      if (/\b(buatkan|buat|jadikan|kirimkan|berikan)\b/i.test(prompt) && /\b(file|dokumen|\.txt|\.md)\b/i.test(prompt)) {
        const token = crypto.randomBytes(18).toString('hex');
        const filename = 'banggus-'+token+'.txt';
        const filePath = path.join(BANGGUS_FILES_DIR,filename);
        fs.writeFileSync(filePath,answer,{mode:0o600});
        generatedFile = {name:filename,url:'/api/banggus-ai/download/'+token};
      }
      return banggusJson(res,200,{success:true,creator:'Banggus',model:model.name,response:answer,file:generatedFile,used:null,limit:null,unlimited:true});
    }
    const aiDownloadMatch = /^\/api\/banggus-ai\/download\/([a-f0-9]{36})$/.exec(parsedUrl.pathname);
    if (aiDownloadMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      const filename='banggus-'+aiDownloadMatch[1]+'.txt';
      const filePath=path.join(BANGGUS_FILES_DIR,filename);
      if (!fs.existsSync(filePath)) return banggusJson(res,404,{success:false,message:'File tidak ditemukan atau sudah kedaluwarsa.'});
      res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment; filename="'+filename+'"','Content-Length':fs.statSync(filePath).size,'Cache-Control':'private, no-store'});
      return req.method==='HEAD'?res.end():fs.createReadStream(filePath).pipe(res);
    }

    if (parsedUrl.pathname === '/' && req.method === 'GET') {
      sendHtmlPage(req, res);

    } else if (parsedUrl.pathname.indexOf('/hd-tmp/') === 0 && req.method === 'GET') {
      const tok = parsedUrl.pathname.slice('/hd-tmp/'.length);
      const item = /^[a-f0-9]{32}$/.test(tok) ? hdTempImages.get(tok) : null;
      if (!item || item.exp < Date.now()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': item.contentType, 'Content-Length': item.buffer.length, 'Cache-Control': 'no-store' });
      res.end(item.buffer);

    } else if (parsedUrl.pathname.indexOf('/api/hd-video/result/') === 0 && (req.method === 'GET' || req.method === 'HEAD')) {
      const hvTok = parsedUrl.pathname.slice('/api/hd-video/result/'.length);
      const hvItem = /^[a-f0-9]{32}$/.test(hvTok) ? hdVideoResults.get(hvTok) : null;
      if (!hvItem || hvItem.exp < Date.now() || !fs.existsSync(hvItem.path)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      const hvTotal = hvItem.size;
      const hvHeaders = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
      if (parsedUrl.searchParams.get('download') === '1') hvHeaders['Content-Disposition'] = 'attachment; filename="hd-video-' + hvTok.slice(0, 8) + '.mp4"';
      let hvStart = 0, hvEnd = hvTotal - 1, hvCode = 200;
      const hvRange = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (hvRange && (hvRange[1] || hvRange[2])) {
        if (hvRange[1] === '') hvStart = Math.max(0, hvTotal - Number(hvRange[2]));
        else { hvStart = Number(hvRange[1]); if (hvRange[2] !== '') hvEnd = Math.min(hvEnd, Number(hvRange[2])); }
        if (hvStart > hvEnd || hvStart >= hvTotal) { res.writeHead(416, { 'Content-Range': 'bytes */' + hvTotal }); return res.end(); }
        hvCode = 206;
        hvHeaders['Content-Range'] = 'bytes ' + hvStart + '-' + hvEnd + '/' + hvTotal;
      }
      hvHeaders['Content-Length'] = hvEnd - hvStart + 1;
      res.writeHead(hvCode, hvHeaders);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(hvItem.path, { start: hvStart, end: hvEnd }).pipe(res);

    } else if (parsedUrl.pathname === '/api/hd-video/chunk' && req.method === 'POST') {
      // Terima 1 potongan video (application/octet-stream). Header: X-Username, X-Token, X-Upload-Id, X-Chunk-Index, X-Total-Chunks
      const ckUser = String(req.headers['x-username'] || '').toLowerCase();
      const ckToken = String(req.headers['x-token'] || '');
      if (!ckUser || /[.#$\[\]\/\s]/.test(ckUser) || !(await validateSessionToken(ckUser, ckToken))) return jsonResponse(res, 401, { success: false, message: 'Sesi tidak valid. Silakan login ulang.' });
      const ckUploadId = String(req.headers['x-upload-id'] || '');
      const ckIndex = Number(req.headers['x-chunk-index']);
      const ckTotal = Number(req.headers['x-total-chunks']);
      if (!/^[a-f0-9]{16,64}$/.test(ckUploadId)) return jsonResponse(res, 400, { success: false, message: 'ID upload tidak valid.' });
      if (!Number.isInteger(ckIndex) || !Number.isInteger(ckTotal) || ckTotal < 1 || ckTotal > HV_MAX_CHUNKS || ckIndex < 0 || ckIndex >= ckTotal) return jsonResponse(res, 400, { success: false, message: 'Data potongan video tidak valid.' });
      if (Number(req.headers['content-length'] || 0) > HV_MAX_CHUNK_BYTES) return jsonResponse(res, 413, { success: false, message: 'Potongan video terlalu besar.' });
      const ckUserObj = await getUserFromDb(ckUser);
      if (!ckUserObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      try { await checkFeatureAccessForUser(ckUser, 'hdvideo'); } catch (e) { return jsonResponse(res, e.statusCode || 500, { success: false, message: e.message }); }
      const ckDir = hvChunkSessionDir(ckUser, ckUploadId);
      if (!fs.existsSync(ckDir)) fs.mkdirSync(ckDir, { recursive: true });
      const ckFinal = path.join(ckDir, hvChunkName(ckIndex));
      const ckTmp = ckFinal + '.tmp';
      try { await saveRequestToFile(req, ckTmp, HV_MAX_CHUNK_BYTES); fs.renameSync(ckTmp, ckFinal); }
      catch (e) { try { fs.unlinkSync(ckTmp); } catch (x) {} return jsonResponse(res, 400, { success: false, message: publicErr(e, 'Gagal menerima potongan video') }); }
      jsonResponse(res, 200, { success: true, chunkIndex: ckIndex });

    } else if (parsedUrl.pathname === '/api/hd-video' && req.method === 'POST') {
      // Body = file video mentah (application/octet-stream). Identitas lewat header X-Username & X-Token.
      const hvUser = String(req.headers['x-username'] || '').toLowerCase();
      const hvToken = String(req.headers['x-token'] || '');
      if (!hvUser || /[.#$\[\]\/\s]/.test(hvUser) || !(await validateSessionToken(hvUser, hvToken))) return jsonResponse(res, 401, { success: false, message: 'Sesi tidak valid. Silakan login ulang.' });
      await checkAndExpireBonusQuota(hvUser);
      const hvUserObj = await getUserFromDb(hvUser);
      if (!hvUserObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      if (currentServerStatus !== 'online' && !hvUserObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Server offline!' });
      try { await checkFeatureAccessForUser(hvUser, 'hdvideo'); } catch (e) { return jsonResponse(res, e.statusCode || 500, { success: false, message: e.message }); }
      const hvUsed0 = hvUserObj.activatedEmails ? hvUserObj.activatedEmails.length : 0;
      const hvTotal0 = Number(hvUserObj.baseQuota || BASE_QUOTA) + Number(hvUserObj.bonusQuota || 0);
      if (!hvUserObj.isAdmin && hvUsed0 >= hvTotal0) return jsonResponse(res, 403, { success: false, message: 'Limit request habis!' });
      const isJsonMode = String(req.headers['content-type'] || '').toLowerCase().includes('application/json');
      let hvUrl = '', hvUploadId = '', hvTotalChunks = 0, hvChunkDir = '';
      if (isJsonMode) {
        let hvBody = {};
        try { hvBody = JSON.parse((await readBody(req)) || '{}') || {}; } catch (e) { return jsonResponse(res, 400, { success: false, message: 'Body video tidak valid.' }); }
        hvUrl = String(hvBody.url || '').trim();
        hvUploadId = String(hvBody.uploadId || '').trim();
        hvTotalChunks = Number(hvBody.totalChunks || 0);
        if (!hvUrl && !hvUploadId) return jsonResponse(res, 400, { success: false, message: 'URL video atau data upload diperlukan.' });
        if (!hvUrl) {
          if (!/^[a-f0-9]{16,64}$/.test(hvUploadId) || !Number.isInteger(hvTotalChunks) || hvTotalChunks < 1 || hvTotalChunks > HV_MAX_CHUNKS) return jsonResponse(res, 400, { success: false, message: 'Data upload video tidak valid.' });
          hvChunkDir = hvChunkSessionDir(hvUser, hvUploadId);
          const hvMissing = fs.existsSync(hvChunkDir) ? hvChunkMissing(hvChunkDir, hvTotalChunks) : Array.from({ length: hvTotalChunks }, (_, i) => i);
          if (hvMissing.length) return jsonResponse(res, 409, { success: false, missing: hvMissing, message: 'Potongan video belum lengkap (' + (hvTotalChunks - hvMissing.length) + '/' + hvTotalChunks + '). Coba unggah ulang.' });
        }
      } else if (Number(req.headers['content-length'] || 0) > HV_MAX_DIRECT_BYTES) {
        return jsonResponse(res, 413, { success: false, message: 'Video lebih dari 4MB harus diunggah bertahap. Muat ulang halaman lalu coba lagi.' });
      }
      const isUrlMode = !!hvUrl;
      const isChunkMode = !hvUrl && !!hvUploadId;
      if (hdVideoBusy >= HV_MAX_CONCURRENT) return jsonResponse(res, 429, { success: false, message: 'Server sedang memproses video lain. Coba lagi sebentar.' });
      hdVideoBusy++;
      const hvJob = 'hv_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
      const hvIn = path.join(HV_DIR, hvJob + '_in.bin');
      const hvOut = path.join(HV_DIR, hvJob + '_out.mp4');
      try {
        try {
          if (isUrlMode) await downloadRemoteVideoToFile(hvUrl, hvIn, HV_MAX_URL_BYTES);
          else if (isChunkMode) hvAssembleChunks(hvChunkDir, hvTotalChunks, hvIn, HV_MAX_CHUNKED_BYTES);
          else await saveRequestToFile(req, hvIn, HV_MAX_DIRECT_BYTES);
        }
        catch (e) { return jsonResponse(res, 400, { success: false, message: publicErr(e, isUrlMode ? 'Gagal mengambil video dari URL' : 'Gagal menerima video') }); }
        let hvMeta;
        try { hvMeta = await hdVideoProbe(hvIn); }
        catch (e) { return jsonResponse(res, 500, { success: false, message: publicErr(e, 'Gagal membaca video') }); }
        if (!hvMeta.width || !hvMeta.height) return jsonResponse(res, 400, { success: false, message: hvMeta.hint || 'File bukan video yang valid.' });
        let hvInSize = 0; try { hvInSize = fs.statSync(hvIn).size; } catch (e) {}
        if (hvChunkDir) { hvChunkCleanup(hvChunkDir); hvChunkDir = ''; }
        if (hvMeta.duration > HV_MAX_SECONDS + 0.5) return jsonResponse(res, 400, { success: false, message: 'Durasi video maksimal ' + HV_MAX_SECONDS + ' detik.' });
        if (hvMeta.width * hvMeta.height > HV_MAX_PIXELS) return jsonResponse(res, 400, { success: false, message: 'Resolusi video maksimal 1920x1080.' });

        // Validasi lolos -> baru potong limit request (sama dengan fitur lain)
        let hvQuota;
        try { hvQuota = await consumeFeatureQuota(hvUser, 'hdvideo'); }
        catch (e) { return jsonResponse(res, e.statusCode || 500, { success: false, message: e.message }); }

        const hvStarted = Date.now();
        try { await hdVideoEnhance(hvIn, hvOut, hvMeta); }
        catch (encErr) {
          console.error('[HD VIDEO] Gagal:', encErr && (encErr.stderr || encErr.message));
          hdVideoUnlink(hvOut);
          let refilled = false;
          if (!hvUserObj.isAdmin) { try { refilled = await refillQuotaIfNeeded(hvUser, hvQuota.quotaEntry); } catch (e) {} }
          const ru = await getUserFromDb(hvUser);
          const rUsed = ru && ru.activatedEmails ? ru.activatedEmails.length : 0;
          const rTotal = ru ? Number(ru.baseQuota || BASE_QUOTA) + Number(ru.bonusQuota || 0) : hvTotal0;
          const hvFailMsg = encErr && encErr.hvTimeout ? 'Video terlalu berat sehingga waktu proses habis. Coba video yang lebih pendek atau resolusi lebih kecil.' : 'HD Video gagal diproses.';
          return jsonResponse(res, 500, { success: false, refilled, message: refilled ? hvFailMsg + ' Limit Request dikembalikan.' : hvFailMsg, quotaInfo: { usedQuota: rUsed, totalQuota: rTotal } });
        }

        hdVideoUnlink(hvIn);
        const hvOutStat = fs.statSync(hvOut);
        let hvOutMeta = {};
        try { hvOutMeta = await hdVideoProbe(hvOut); } catch (e) {}
        const hvResTok = crypto.randomBytes(16).toString('hex');
        hdVideoResults.set(hvResTok, { path: hvOut, size: hvOutStat.size, exp: Date.now() + HV_RESULT_TTL_MS });
        const hvOrderId = generateOrderId('HV');
        await saveOrderToDb(hvOrderId, { orderId: hvOrderId, username: hvUser, type: 'hdvideo', detail: 'HD Video • ' + hvMeta.width + 'x' + hvMeta.height + ' → ' + (hvOutMeta.width || '?') + 'x' + (hvOutMeta.height || '?') + ' • ' + Math.round(hvMeta.duration) + 's', result: 'Upscale video berhasil', timestamp: Date.now(), quotaEntry: hvQuota.quotaEntry });
        const fu = await getUserFromDb(hvUser);
        const fUsed = fu && fu.activatedEmails ? fu.activatedEmails.length : 0;
        const fTotal = fu ? Number(fu.baseQuota || BASE_QUOTA) + Number(fu.bonusQuota || 0) : hvTotal0;
        jsonResponse(res, 200, {
          success: true, orderId: hvOrderId,
          url: '/api/hd-video/result/' + hvResTok,
          before: { width: hvMeta.width, height: hvMeta.height, duration: hvMeta.duration, size: hvInSize },
          after: { width: hvOutMeta.width || null, height: hvOutMeta.height || null, size: hvOutStat.size },
          seconds: Math.round((Date.now() - hvStarted) / 100) / 10,
          expiresInMinutes: Math.round(HV_RESULT_TTL_MS / 60000),
          quotaInfo: { usedQuota: fUsed, totalQuota: fTotal }
        });
      } finally {
        hdVideoBusy--;
        hdVideoUnlink(hvIn);
        if (hvChunkDir) hvChunkCleanup(hvChunkDir);
      }

    } else if (parsedUrl.pathname === '/sw.js' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Service-Worker-Allowed': '/',
        'Content-Length': Buffer.byteLength(SERVICE_WORKER_JS)
      });
      res.end(SERVICE_WORKER_JS);

    } else if (parsedUrl.pathname === '/api/push/public-key' && req.method === 'GET') {
      jsonResponse(res, pushEnabled ? 200 : 503, { success: pushEnabled, publicKey: pushEnabled ? VAPID_PUBLIC_KEY : null });

    } else if (parsedUrl.pathname === '/api/push/subscribe' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, token, subscription, enableAnnouncements, enableChat, enableStatus } = JSON.parse(body || '{}');
      if (!pushEnabled) return jsonResponse(res, 503, { success: false, message: 'Web Push belum aktif di server' });
      if (!username || !subscription || !subscription.endpoint || !subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) return jsonResponse(res, 400, { success: false, message: 'Data langganan tidak lengkap' });
      if (!isAllowedPushEndpoint(subscription.endpoint)) return jsonResponse(res, 400, { success: false, message: 'Endpoint push tidak didukung' });
      const cleanUser = String(username).toLowerCase();
      if (/[.#$\[\]\/\s]/.test(cleanUser)) return jsonResponse(res, 400, { success: false, message: 'Username tidak valid' });
      const pushUser = await getUserFromDb(cleanUser);
      if (!pushUser) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan' });
      if (!(await validateSessionToken(cleanUser, token))) return jsonResponse(res, 401, { success: false, message: 'Sesi tidak valid, silakan login ulang' });
      const subKey = pushSubKey(subscription.endpoint);
      // Satu perangkat hanya milik satu akun: hapus langganan lama bila perangkat ini sebelumnya dipakai akun lain
      try {
        const allSubs = await getAllPushSubscriptionsFromDb();
        for (const [otherUser, subs] of Object.entries(allSubs || {})) {
          if (otherUser !== cleanUser && subs && subs[subKey]) await removePushSubscriptionFromDb(otherUser, subKey);
        }
      } catch (e) {}
      await savePushSubscriptionToDb(cleanUser, subKey, {
        endpoint: String(subscription.endpoint),
        keys: { p256dh: String(subscription.keys.p256dh), auth: String(subscription.keys.auth) },
        enableAnnouncements: enableAnnouncements !== false,
        enableChat: enableChat !== false,
        enableStatus: enableStatus !== false,
        userAgent: String(req.headers['user-agent'] || '').substring(0, 200),
        createdAt: Date.now()
      });
      jsonResponse(res, 200, { success: true, message: 'Push notifikasi aktif' });

    } else if (parsedUrl.pathname === '/api/push/unsubscribe' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, token, endpoint } = JSON.parse(body || '{}');
      if (!username || !endpoint) return jsonResponse(res, 400, { success: false });
      const cleanUser = String(username).toLowerCase();
      if (/[.#$\[\]\/\s]/.test(cleanUser)) return jsonResponse(res, 400, { success: false });
      if (!(await validateSessionToken(cleanUser, token))) return jsonResponse(res, 401, { success: false, message: 'Sesi tidak valid' });
      await removePushSubscriptionFromDb(cleanUser, pushSubKey(endpoint));
      jsonResponse(res, 200, { success: true, message: 'Push notifikasi dinonaktifkan' });

    } else if (req.method === 'GET' && findFeatureByPath(parsedUrl.pathname)) {
      // Halaman tiap fitur (membuka aplikasi langsung di fitur terkait)
      sendHtmlPage(req, res);

    } else if (parsedUrl.pathname === '/api/features' && req.method === 'GET') {
      jsonResponse(res, 200, { success: true, features: FEATURE_ROUTES.map(featureToJson) });

    } else if (parsedUrl.pathname.startsWith('/api/features/') && req.method === 'GET') {
      const featureKey = normalizeFeaturePath(parsedUrl.pathname.slice('/api/features/'.length)).replace('/', '');
      const feature = FEATURE_ROUTES.find(f => f.id === featureKey || f.path === '/' + featureKey || (f.aliases || []).indexOf('/' + featureKey) !== -1);
      if (!feature) return jsonResponse(res, 404, { success: false, message: 'Fitur tidak ditemukan' });
      jsonResponse(res, 200, { success: true, feature: featureToJson(feature) });

    } else if (parsedUrl.pathname === '/api/admin/analytics' && req.method === 'POST') {
      // Wajib sesi login yang sah DAN akun admin (username saja tidak cukup)
      let p = {};
      try { p = JSON.parse((await readBody(req)) || '{}') || {}; } catch (e) {}
      const cleanUser = String(p.username || '').toLowerCase();
      const valid = !!cleanUser && !/[.#$\[\]\/\s]/.test(cleanUser) && !!p.token && (await validateSessionToken(cleanUser, p.token));
      const adminObj = valid ? await getUserFromDb(cleanUser) : null;
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak. Login ulang sebagai admin.' });
      jsonResponse(res, 200, Object.assign({ success: true }, await analyticsReport(p.range)));

    } else if (parsedUrl.pathname === '/api/status') {
      jsonResponse(res, 200, { status: currentServerStatus });

    } else if (parsedUrl.pathname === '/api/video') {
      const videoUrl = await getVideoFromDb();
      jsonResponse(res, 200, { success: true, videoUrl });

    } else if (parsedUrl.pathname === '/api/announcements') {
      const announcements = await getAllAnnouncementsFromDb();
      jsonResponse(res, 200, { success: true, announcements });

    } else if (parsedUrl.pathname === '/api/vip-shop' && req.method === 'GET') {
      const items = await getVipShopFromDb();
      jsonResponse(res, 200, { success: true, items });

    } else if (parsedUrl.pathname === '/api/notifications/register' && req.method === 'POST') {
      try {
        const body = await readBody(req);
        const { username, enableAnnouncements, enableChat, enableStatus } = JSON.parse(body);
        if (!username) return jsonResponse(res, 400, { success: false, message: 'Username diperlukan' });
        const cleanUser = username.toLowerCase();
        const userObj = await getUserFromDb(cleanUser);
        if (!userObj) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan' });
        await saveNotificationSubscriberToDb(cleanUser, {
          username: cleanUser,
          enableAnnouncements: !!enableAnnouncements,
          enableChat: !!enableChat,
          enableStatus: !!enableStatus,
          registeredAt: Date.now(),
          lastActive: Date.now()
        });
        jsonResponse(res, 200, { success: true, message: 'Notifikasi terdaftar' });
      } catch (e) {
        jsonResponse(res, 500, { success: false, message: e.message });
      }

    } else if (parsedUrl.pathname === '/api/notifications/unregister' && req.method === 'POST') {
      try {
        const body = await readBody(req);
        const { username } = JSON.parse(body);
        if (!username) return jsonResponse(res, 400, { success: false });
        await removeNotificationSubscriberFromDb(username.toLowerCase());
        jsonResponse(res, 200, { success: true, message: 'Notifikasi dibatalkan' });
      } catch (e) {
        jsonResponse(res, 500, { success: false, message: e.message });
      }

    } else if (parsedUrl.pathname === '/api/online/heartbeat' && req.method === 'POST') {
      const body = await readBody(req);
      const { username } = JSON.parse(body);
      if (!username) return jsonResponse(res, 400, { success: false });
      const cleanUser = username.toLowerCase();
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 404, { success: false });
      await checkAndExpireBonusQuota(cleanUser);
      await saveOnlineUserToDb(cleanUser, {
        username: cleanUser,
        lastSeen: Date.now(),
        isAdmin: !!userObj.isAdmin,
        isVip: !!(userObj.isVipAccount && (userObj.activatedEmails ? userObj.activatedEmails.length : 0) < ((userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0)))
      });
      const onlineUsers = await getOnlineUsersFromDb();
      const now = Date.now();
      let count = 0;
      for (const [u, d] of Object.entries(onlineUsers)) {
        if (now - (d.lastSeen || 0) <= ONLINE_TIMEOUT) count++;
      }
      jsonResponse(res, 200, { success: true, count });

    } else if (parsedUrl.pathname === '/api/online/offline' && req.method === 'POST') {
      try {
        const body = await readBody(req);
        const { username } = JSON.parse(body);
        if (username) await removeOnlineUserFromDb(username.toLowerCase());
      } catch(e) {}
      jsonResponse(res, 200, { success: true });

    } else if (parsedUrl.pathname === '/api/online/count' && req.method === 'GET') {
      const onlineUsers = await getOnlineUsersFromDb();
      const now = Date.now();
      const active = [];
      for (const [u, d] of Object.entries(onlineUsers)) {
        if (now - (d.lastSeen || 0) <= ONLINE_TIMEOUT) active.push({ username: u, isAdmin: d.isAdmin, isVip: d.isVip, lastSeen: d.lastSeen });
        else await removeOnlineUserFromDb(u);
      }
      jsonResponse(res, 200, { success: true, count: active.length, users: active });

    } else if (parsedUrl.pathname === '/api/orders/my' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      if (!username) return jsonResponse(res, 400, { success: false, message: 'Username diperlukan' });
      const cleanUser = username.toLowerCase();
      const allOrdersData = await getOrdersFromDb();
      const myAllOrders = Object.values(allOrdersData).filter(o => o.username === cleanUser).sort((a, b) => b.timestamp - a.timestamp);
      const myOrdersList = myAllOrders.slice(0, 100);
      // Jumlah dihitung dari seluruh order (bukan dari 100 yang ditampilkan), jadi tetap akurat walau sudah ribuan
      const counts = { total: myAllOrders.length, am: 0, hd: 0 };
      for (const o of myAllOrders) { if (o.type === 'am') counts.am++; else if (o.type === 'hd') counts.hd++; }
      jsonResponse(res, 200, { success: true, orders: myOrdersList, counts });

    } else if (parsedUrl.pathname === '/api/admin/orders' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      const adminObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const allOrdersData = await getOrdersFromDb();
      const orders = Object.values(allOrdersData).sort((a, b) => b.timestamp - a.timestamp).slice(0, 500);
      jsonResponse(res, 200, { success: true, orders });

    } else if (parsedUrl.pathname === '/api/feature-access' && req.method === 'GET' && parsedUrl.searchParams.get('all')) {
      // Daftar status semua fitur yang bisa diatur admin (dipakai klien untuk menyembunyikan fitur yang dimatikan secara otomatis)
      const allAccess = await getFeatureAccessFromDb();
      const visible = {};
      ADMIN_CONTROLLABLE_FEATURES.forEach(id => { visible[id] = { enabled: !!allAccess[id].enabled, vipOnly: !!allAccess[id].vipOnly }; });
      jsonResponse(res, 200, { success:true, features: visible });

    } else if (parsedUrl.pathname === '/api/feature-access' && req.method === 'GET') {
      const rawFeatureId = parsedUrl.searchParams.get('feature') || 'capcutPro';
      const featureId = resolveFeatureId(rawFeatureId) || rawFeatureId;
      const username = String(parsedUrl.searchParams.get('username') || '').toLowerCase();
      const access = await getFeatureAccessFromDb();
      const feature = access[featureId] || { enabled: false, vipOnly: false };
      let userObj = username ? await getUserFromDb(username) : null;
      const usedQuota = userObj && userObj.activatedEmails ? userObj.activatedEmails.length : 0;
      const totalQuota = userObj ? Number(userObj.baseQuota || BASE_QUOTA) + Number(userObj.bonusQuota || 0) : BASE_QUOTA;
      const isVipActive = !!(userObj && userObj.isVipAccount && usedQuota < totalQuota);
      jsonResponse(res, 200, { success:true, featureId, enabled:feature.enabled, vipOnly:feature.vipOnly, isVip:isVipActive, isAdmin:!!(userObj && userObj.isAdmin) });

    } else if (parsedUrl.pathname === '/api/admin/feature-access' && req.method === 'GET') {
      const username = String(parsedUrl.searchParams.get('username') || '').toLowerCase();
      const token = parsedUrl.searchParams.get('token') || '';
      if (!(await validateSessionToken(username, token))) return jsonResponse(res, 401, { success:false, message:'Sesi tidak valid.' });
      const adminObj = await getUserFromDb(username);
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success:false, message:'Akses ditolak!' });
      jsonResponse(res, 200, { success:true, features: await getFeatureAccessFromDb() });

    } else if (parsedUrl.pathname === '/api/admin/feature-access' && req.method === 'POST') {
      const body = await readBody(req);
      const p = JSON.parse(body || '{}');
      const username = String(p.username || '').toLowerCase();
      if (!(await validateSessionToken(username, p.token || ''))) return jsonResponse(res, 401, { success:false, message:'Sesi tidak valid.' });
      const adminObj = await getUserFromDb(username);
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success:false, message:'Akses ditolak!' });
      const featureKey = resolveFeatureId(p.featureId);
      if (!featureKey) return jsonResponse(res, 400, { success:false, message:'Fitur ini tidak bisa diatur admin.' });
      const settings = await getFeatureAccessFromDb();
      settings[featureKey] = { enabled: !!p.enabled, vipOnly: !!p.vipOnly };
      await saveFeatureAccessToDb(settings);
      jsonResponse(res, 200, { success:true, message:'Pengaturan fitur diperbarui.', features:settings });

    } else if (parsedUrl.pathname === '/api/capcut-pro' && req.method === 'GET') {
      const username = String(parsedUrl.searchParams.get('username') || '').toLowerCase();
      const token = parsedUrl.searchParams.get('token') || '';
      if (!username || !(await validateSessionToken(username, token))) return jsonResponse(res, 401, { success:false, message:'Sesi tidak valid. Silakan login ulang.' });
      if (currentServerStatus !== 'online') return jsonResponse(res, 503, { success:false, message:'Server offline!' });
      let quota;
      try { quota = await consumeFeatureQuota(username, 'capcutPro'); }
      catch (e) { return jsonResponse(res, e.statusCode || 500, { success:false, message:e.message }); }
      try {
        const referral = String(parsedUrl.searchParams.get('referral') || 'referral').trim() || 'referral';
        const apiUrl = CAPCUT_API_URL + '?referral=' + encodeURIComponent(referral) + '&apikey=' + encodeURIComponent(CAPCUT_API_KEY);
        await externalJsonGet(apiUrl, 120000, 'Server sedang bermasalah, coba lagi nanti');
        try { const oid = generateOrderId('CC'); await saveOrderToDb(oid, { orderId: oid, username, type: 'capcut', detail: 'CapCut Pro • referral ' + referral, result: 'CapCut Pro berhasil diproses', timestamp: Date.now(), quotaEntry: quota.quotaEntry }); } catch (e) {}
        const u = await getUserFromDb(username);
        const used = u && u.activatedEmails ? u.activatedEmails.length : 0;
        const total = u ? Number(u.baseQuota || BASE_QUOTA) + Number(u.bonusQuota || 0) : quota.totalQuota;
        jsonResponse(res, 200, { success:true, message:'CapCut Pro berhasil diproses.', quotaInfo:{ usedQuota:used, totalQuota:total, remainingRequests:Math.max(0,(total-used)*10) } });
      } catch (apiErr) {
        let refilled = false;
        try { refilled = await refillQuotaIfNeeded(username, quota.quotaEntry); } catch (e) {}
        jsonResponse(res, 502, { success:false, refilled, message: refilled ? 'CapCut Pro gagal: ' + publicErr(apiErr) + '. Limit Request dikembalikan.' : 'CapCut Pro gagal: ' + publicErr(apiErr) });
      }

    } else if (parsedUrl.pathname === '/api/instagram-likes' && req.method === 'POST') {
      let payload;
      try { payload = JSON.parse(await readBody(req) || '{}'); }
      catch (e) { return jsonResponse(res, 400, { success:false, message:'Format request tidak valid.' }); }
      const requester = String(payload.username || '').toLowerCase();
      const token = String(payload.token || '');
      if (!requester || !(await validateSessionToken(requester, token)))
        return jsonResponse(res, 401, { success:false, message:'Sesi tidak valid. Silakan login ulang.' });
      if (currentServerStatus !== 'online') return jsonResponse(res, 503, { success:false, message:'Server offline!' });
      const postUrl = String(payload.postUrl || '').trim();
      const quantity = Number(payload.quantity || 20);
      const speed = Number(payload.speed === undefined ? -1 : payload.speed);
      if (!/^https?:\/\/(www\.)?instagram\.com\/(p|reel|reels|tv)\/[A-Za-z0-9_-]+\/?/i.test(postUrl))
        return jsonResponse(res, 400, { success:false, message:'URL postingan Instagram tidak valid.' });
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000 || ![-1, 0, 1].includes(speed))
        return jsonResponse(res, 400, { success:false, message:'Jumlah likes atau speed tidak valid.' });
      let quota;
      try { quota = await consumeFeatureQuota(requester, 'instagramLikes'); }
      catch (e) { return jsonResponse(res, e.statusCode || 500, { success:false, message:e.message }); }
      try {
        await requestLeofameInstagramLikes(postUrl, quantity, speed);
        try {
          const oid = generateOrderId('IG');
          await saveOrderToDb(oid, {
            orderId: oid, username: requester, type: 'instagram-likes',
            detail: 'Instagram Likes • ' + quantity + ' likes • ' + postUrl,
            result: 'Instagram Likes berhasil diproses', timestamp: Date.now(),
            quotaEntry: quota.quotaEntry
          });
        } catch (e) { console.error('[INSTAGRAM LIKES] Gagal menyimpan riwayat:', e.message); }
        const u = await getUserFromDb(requester);
        const used = u && u.activatedEmails ? u.activatedEmails.length : 0;
        const total = u ? Number(u.baseQuota || BASE_QUOTA) + Number(u.bonusQuota || 0) : quota.totalQuota;
        return jsonResponse(res, 200, {
          success:true, message:'Instagram Likes berhasil diproses.',
          quotaInfo:{ usedQuota:used, totalQuota:total, remainingRequests:Math.max(0,(total-used)*10) }
        });
      } catch (apiErr) {
        let refilled = false;
        try { refilled = await refillQuotaIfNeeded(requester, quota.quotaEntry); } catch (e) {}
        return jsonResponse(res, 502, {
          success:false, refilled,
          message: refilled
            ? 'Instagram Likes gagal: ' + publicErr(apiErr) + '. Limit Request dikembalikan.'
            : 'Instagram Likes gagal: ' + publicErr(apiErr)
        });
      }

    } else if (parsedUrl.pathname === '/api/channel-vote' && req.method === 'POST') {
      let payload;
      try { payload = JSON.parse(await readBody(req) || '{}'); }
      catch (e) { return jsonResponse(res, 400, { success:false, message:'Format request tidak valid.' }); }
      const requester = String(payload.username || '').toLowerCase();
      const token = String(payload.token || '');
      if (!requester || !(await validateSessionToken(requester, token)))
        return jsonResponse(res, 401, { success:false, message:'Sesi tidak valid. Silakan login ulang.' });
      if (currentServerStatus !== 'online') return jsonResponse(res, 503, { success:false, message:'Server offline!' });
      const channelUrl = String(payload.url || '').trim();
      const optionNumber = String(payload.number || '').trim();
      const count = Number(payload.count === undefined ? 1 : payload.count);
      if (!/^https?:\/\/\S+$/i.test(channelUrl))
        return jsonResponse(res, 400, { success:false, message:'URL postingan polling saluran wajib diisi (link http/https).' });
      if (!/^\d+$/.test(optionNumber) || Number(optionNumber) < 1)
        return jsonResponse(res, 400, { success:false, message:'Nomor opsi vote wajib berupa angka (1, 2, ...).' });
      if (!Number.isInteger(count) || count < 1 || count > CHANNEL_VOTE_MAX)
        return jsonResponse(res, 400, { success:false, message:'Jumlah vote harus antara 1 sampai ' + CHANNEL_VOTE_MAX + ' per proses.' });
      let quota;
      try { quota = await consumeFeatureQuota(requester, 'channelVote'); }
      catch (e) { return jsonResponse(res, e.statusCode || 500, { success:false, message:e.message }); }
      // Khusus Vote Saluran: limit request TETAP dipakai (tidak pernah dikembalikan/refund),
      // baik seluruh vote berhasil, sebagian gagal, maupun seluruhnya gagal.
      const buildQuotaInfo = async () => {
        const u = await getUserFromDb(requester);
        const used = u && u.activatedEmails ? u.activatedEmails.length : 0;
        const total = u ? Number(u.baseQuota || BASE_QUOTA) + Number(u.bonusQuota || 0) : quota.totalQuota;
        return { usedQuota:used, totalQuota:total, remainingRequests:Math.max(0,(total-used)*10) };
      };
      let result;
      try {
        result = await sendChannelVotes(channelUrl, optionNumber, count);
      } catch (apiErr) {
        // Cadangan jika terjadi error tak terduga (mis. DB). Sesuai CHANNEL_VOTE_REFUND_ON_FAIL,
        // fitur ini tidak pernah mengembalikan limit; ubah flag di atas bila perilaku ini perlu diganti.
        if (CHANNEL_VOTE_REFUND_ON_FAIL) {
          try { await refillQuotaIfNeeded(requester, quota.quotaEntry); } catch (e) {}
        }
        const quotaInfo = await buildQuotaInfo().catch(() => null);
        return jsonResponse(res, 502, {
          success:false, refilled:false, quotaInfo,
          message:'Vote Saluran gagal: ' + publicErr(apiErr) + '. Limit Request tetap terpakai (tidak dikembalikan untuk fitur Vote Saluran).'
        });
      }
      try {
        const oid = generateOrderId('CV');
        await saveOrderToDb(oid, {
          orderId: oid, username: requester, type: 'channel-vote',
          detail: 'Vote Saluran • ' + result.successCount + '/' + result.requested + ' vote • opsi #' + optionNumber + ' • ' + channelUrl,
          result: result.allFailed
            ? 'Gagal terkirim: ' + result.failedCount + ' vote gagal/tidak terkonfirmasi. Limit tetap terpakai.'
            : result.failedCount === 0
              ? result.successCount + ' vote berhasil terkirim ke opsi #' + optionNumber
              : 'Sebagian terkirim: ' + result.successCount + ' sukses, ' + result.failedCount + ' gagal',
          timestamp: Date.now(), quotaEntry: quota.quotaEntry
        });
      } catch (e) { console.error('[CHANNEL VOTE] Gagal menyimpan riwayat:', e.message); }
      const quotaInfo = await buildQuotaInfo();
      const payloadData = { requested: result.requested, successCount: result.successCount, failedCount: result.failedCount, unconfirmedCount: result.unconfirmedCount, allFailed: result.allFailed, option: optionNumber };
      if (result.allFailed) {
        const detail = result.errors.length ? ' ' + result.errors[0] : '';
        return jsonResponse(res, 200, {
          success:false, refilled:false, quotaInfo,
          data: payloadData,
          message:'Vote Saluran gagal: 0/' + result.requested + ' suara terkirim untuk opsi #' + optionNumber + '.' + detail + ' Limit Request tetap terpakai (tidak dikembalikan untuk fitur Vote Saluran).'
        });
      }
      return jsonResponse(res, 200, {
        success:true,
        message: result.failedCount === 0
          ? 'Vote Saluran berhasil: ' + result.successCount + 'x suara terkirim untuk opsi #' + optionNumber + '. Limit Request tetap terpakai.'
          : 'Vote Saluran terkirim sebagian: ' + result.successCount + ' sukses, ' + result.failedCount + ' gagal/tidak terkonfirmasi. Limit Request tetap terpakai.',
        data: payloadData,
        quotaInfo
      });

    } else if (parsedUrl.pathname === '/api/hd/check-quota' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      if (!username) return jsonResponse(res, 400, { success: false, message: 'Username diperlukan' });
      const cleanUser = username.toLowerCase();
      await checkAndExpireBonusQuota(cleanUser);
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan' });
      try { await checkFeatureAccessForUser(cleanUser, 'hdfoto'); } catch (e) { return jsonResponse(res, 200, { success: true, allowed: false, message: e.message }); }
      const now = Date.now();
      const twentyFourHours = 24 * 60 * 60 * 1000;
      /* Tidak ada reset harian: limit dihitung dari request tersisa. */
      const isVipActive = false;
      const usedQuota = userObj.activatedEmails ? userObj.activatedEmails.length : 0;
      const totalQuota = (userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0);
      if (userObj.isAdmin || isVipActive) return jsonResponse(res, 200, { success: true, allowed: true, message: 'Limit request tersedia', quotaInfo: { usedQuota, bonusQuota: userObj.bonusQuota || 0, totalQuota } });
      if (usedQuota >= totalQuota) return jsonResponse(res, 200, { success: true, allowed: false, message: 'Limit request habis!', quotaInfo: { usedQuota, bonusQuota: userObj.bonusQuota || 0, totalQuota } });
      jsonResponse(res, 200, { success: true, allowed: true, message: 'Limit request tersedia', quotaInfo: { usedQuota, bonusQuota: userObj.bonusQuota || 0, totalQuota } });

    } else if (parsedUrl.pathname === '/api/hd/upscale' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, image } = JSON.parse(body);
      const cleanUser = username ? String(username).toLowerCase() : '';
      await checkAndExpireBonusQuota(cleanUser);
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      try { await checkFeatureAccessForUser(cleanUser, 'hdfoto'); } catch (e) { return jsonResponse(res, e.statusCode || 500, { success: false, message: e.message }); }
      if (currentServerStatus !== 'online' && !userObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Server offline!' });

      const imgMatch = typeof image === 'string' ? image.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+\/=]+)$/i) : null;
      if (!imgMatch) return jsonResponse(res, 400, { success: false, message: 'Foto tidak valid! Gunakan JPG, PNG, atau WEBP.' });
      const imgMime = imgMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : imgMatch[1].toLowerCase();
      const imgBuffer = Buffer.from(imgMatch[2], 'base64');
      if (!imgBuffer.length) return jsonResponse(res, 400, { success: false, message: 'Foto kosong!' });
      if (imgBuffer.length > HD_MAX_BYTES) return jsonResponse(res, 400, { success: false, message: 'Ukuran foto terlalu besar (maks 10MB)!' });

      const now = Date.now();
      const twentyFourHours = 24 * 60 * 60 * 1000;
      /* Tidak ada reset harian: limit dihitung dari request tersisa. */
      const isVipActive = false;
      const usedQuota = userObj.activatedEmails ? userObj.activatedEmails.length : 0;
      const totalQuota = (userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0);
      if (!userObj.isAdmin && !isVipActive && usedQuota >= totalQuota) return jsonResponse(res, 403, { success: false, message: 'Limit request habis!' });

      const quotaEntry = 'hd_' + now + '_' + Math.random().toString(36).substring(2, 6);
      if (!userObj.isAdmin && !isVipActive) {
        if (!userObj.activatedEmails) userObj.activatedEmails = [];
        userObj.activatedEmails.push(quotaEntry);
        if (userObj.activatedEmails.length >= ((userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0))) userObj.requestExhaustedAt = now;
        if (userObj.bonusQuota > 0) { userObj.lastBonusActivity = now; userObj.bonusGrantedAt = userObj.bonusGrantedAt || now; }
        await saveUserToDb(cleanUser, userObj);
      }

      let upResult;
      try {
        const ext = imgMime === 'image/png' ? 'png' : imgMime === 'image/webp' ? 'webp' : 'jpg';
        const hdProto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
        const hdBase = process.env.PUBLIC_URL || (hdProto + '://' + req.headers.host);
        upResult = await upscaleImage(imgBuffer, { contentType: imgMime, filename: 'image.' + ext, publicBase: hdBase, resolusi: UPSCALE_RESOLUSI });
      } catch (upErr) {
        let refilled = false;
        if (!userObj.isAdmin && !isVipActive) refilled = await refillQuotaIfNeeded(cleanUser, quotaEntry);
        const refreshedUser = await getUserFromDb(cleanUser);
        const refreshedUsed = refreshedUser && refreshedUser.activatedEmails ? refreshedUser.activatedEmails.length : 0;
        console.error('[HD] Gagal:', upErr && upErr.message);
        const errMsg = publicErr(upErr, 'Proses HD gagal, coba lagi nanti');
        return jsonResponse(res, 500, { success: false, refilled, message: refilled ? 'HD gagal: ' + errMsg + '. Limit Request dikembalikan.' : 'HD gagal: ' + errMsg, quotaInfo: { usedQuota: refreshedUsed, bonusQuota: userObj.bonusQuota || 0, totalQuota, isAdmin: userObj.isAdmin, isVip: isVipActive } });
      }

      const orderId = generateOrderId('HD');
      await saveOrderToDb(orderId, { orderId, username: cleanUser, type: 'hd', detail: 'HD Foto • ' + Math.round(imgBuffer.length / 1024) + 'KB → ' + Math.round(upResult.buffer.length / 1024) + 'KB', result: 'Upscale berhasil', timestamp: now, quotaEntry });
      const afterDataUrl = 'data:' + upResult.contentType + ';base64,' + upResult.buffer.toString('base64');
      jsonResponse(res, 200, { success: true, orderId, before: image, after: afterDataUrl, contentType: upResult.contentType, quotaInfo: { usedQuota: userObj.isAdmin || isVipActive ? usedQuota : usedQuota + 1, bonusQuota: userObj.bonusQuota || 0, totalQuota, isAdmin: userObj.isAdmin, isVip: isVipActive } });


    } else if ((parsedUrl.pathname === '/api/transaction/create' || parsedUrl.pathname === '/api/transaction/upload-proof') && req.method === 'POST') {
      jsonResponse(res, 410, { success: false, message: 'Pembayaran manual sudah dihapus. Gunakan pembayaran QR.' });

    } else if (parsedUrl.pathname === '/api/qris/create' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, vipId } = JSON.parse(body);
      const cleanUser = username ? String(username).toLowerCase() : '';
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      const shop = await getVipShopFromDb();
      const item = vipId ? shop[vipId] : null;
      if (!item || item.active === false) return jsonResponse(res, 400, { success: false, message: 'Produk VIP tidak ditemukan atau tidak aktif!' });
      const price = parseInt(item.price);
      const requestLimit = parseInt(item.requestLimit || item.days);
      if (!price || price < 1 || !requestLimit || requestLimit < 10) return jsonResponse(res, 400, { success: false, message: 'Data produk VIP tidak valid!' });
      const nowTs = Date.now();
      const allTrxQr = await getTransactionsFromDb();
      const reusable = Object.values(allTrxQr).find(t => t.username === cleanUser && t.method === 'qris' && t.vipId === vipId && t.status === 'pending' && (t.qrString || t.qrImage) && t.vipPrice === price && (t.qrExpiresAt ? t.qrExpiresAt > nowTs + 60000 : (nowTs - t.createdAt) < QR_DEFAULT_VALID_MS - 60000));
      if (reusable) return jsonResponse(res, 200, Object.assign({ success: true, reused: true }, qrTrxClientView(reusable)));
      // Anti-spam: satu pembuatan invoice per user pada satu waktu + jeda minimal antar pembuatan
      if (qrCreateLocks.has(cleanUser)) return jsonResponse(res, 429, { success: false, message: 'Permintaan sebelumnya masih diproses. Tunggu sebentar.' });
      const lastCreateTs = qrCreateCooldown.get(cleanUser) || 0;
      if (nowTs - lastCreateTs < QR_CREATE_COOLDOWN_MS) {
        const waitSec = Math.ceil((QR_CREATE_COOLDOWN_MS - (nowTs - lastCreateTs)) / 1000);
        return jsonResponse(res, 429, { success: false, message: 'Terlalu cepat. Coba lagi dalam ' + waitSec + ' detik.' });
      }
      qrCreateCooldown.set(cleanUser, nowTs);
      qrCreateLocks.add(cleanUser);
      try {
      const transactionId = 'TRX-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6).toUpperCase();
      let invoice;
      try {
        const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
        const safeEmailName = cleanUser.replace(/[^a-z0-9._-]/g, '') || 'user';
        const raw = await qrPayRequest('POST', '/v1/invoices', {
          customer_name: cleanUser,
          customer_email: safeEmailName + '@example.com',
          amount: price,
          description: 'VIP ' + item.name + ' - ' + cleanUser,
          payment_method: 'qris',
          redirect_url: proto + '://' + (req.headers.host || 'localhost') + '/'
        });
        invoice = normalizeQrInvoice(raw);
      } catch (apiErr) {
        return jsonResponse(res, 502, { success: false, message: 'Gagal membuat QR: ' + publicErr(apiErr, 'Layanan pembayaran sedang bermasalah, coba lagi nanti') });
      }
      if (!invoice.id) { console.error('[QR PAY] Respon invoice tidak berisi ID'); return jsonResponse(res, 502, { success: false, message: 'Gagal membuat QR. Coba lagi nanti.' }); }
      invoice = await qrEnrichInvoice(invoice);
      if (!invoice.qrImage && !invoice.qrString) return jsonResponse(res, 502, { success: false, message: 'QR belum tersedia dari penyedia pembayaran. Silakan coba lagi.' });
      const newTrx = {
        transactionId, username: cleanUser, vipId, vipName: item.name, vipPrice: price, vipDays: requestLimit, vipRequestLimit: requestLimit,
        status: 'pending', method: 'qris', invoiceId: invoice.id,
        qrAmount: invoice.amount || price, qrString: invoice.qrString, qrImage: invoice.qrImage,
        qrExpiresAt: invoice.expiresAt,
        proofImage: null, proofFileName: null, createdAt: Date.now(), updatedAt: Date.now(), adminNote: ''
      };
      await saveTransactionToDb(transactionId, newTrx);
      qrPendingIds.add(transactionId);
      jsonResponse(res, 200, Object.assign({ success: true, reused: false }, qrTrxClientView(newTrx)));
      } finally {
        qrCreateLocks.delete(cleanUser);
      }

    } else if (parsedUrl.pathname === '/api/qris/status' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      const transactionId = parsedUrl.searchParams.get('transactionId');
      const cleanUser = username ? username.toLowerCase() : '';
      const isManualCheck = parsedUrl.searchParams.get('manual') === '1';
      const trx = transactionId ? await getTransactionFromDb(transactionId) : null;
      if (!trx || trx.method !== 'qris') return jsonResponse(res, 404, { success: false, message: 'Transaksi QR tidak ditemukan!' });
      if (trx.username !== cleanUser) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      if (trx.status === 'success') {
        const u = await getUserFromDb(cleanUser);
        return jsonResponse(res, 200, { success: true, status: 'paid', message: 'Pembayaran berhasil. Akun VIP aktif!', session: u ? buildSessionPayload(cleanUser, u) : null });
      }
      if (trx.status === 'failed') return jsonResponse(res, 200, { success: true, status: 'failed', message: trx.adminNote || 'Pembayaran gagal / kedaluwarsa.' });
      if (isManualCheck) {
        const nowCk = Date.now();
        const lastCk = qrConfirmCooldown.get(transactionId) || 0;
        if (nowCk - lastCk < QR_CONFIRM_COOLDOWN_MS) return jsonResponse(res, 200, { success: true, status: 'pending', throttled: true });
        qrConfirmCooldown.set(transactionId, nowCk);
        if (qrConfirmCooldown.size > 500) { for (const [k, v] of qrConfirmCooldown) { if (nowCk - v > 60000) qrConfirmCooldown.delete(k); } }
      }
      try {
        const inv = normalizeQrInvoice(await qrPayRequest('GET', '/v1/invoices/' + encodeURIComponent(trx.invoiceId)));
        const state = qrClassify(inv);
        if (state === 'paid') {
          const act = await activateVipFromTransaction(transactionId);
          if (act.busy) return jsonResponse(res, 200, { success: true, status: 'pending', busy: true });
          const u = await getUserFromDb(cleanUser);
          return jsonResponse(res, 200, { success: true, status: 'paid', activated: !!act.activated, message: 'Pembayaran berhasil. Akun VIP aktif!', session: u ? buildSessionPayload(cleanUser, u) : null });
        }
        if (state === 'failed') {
          trx.status = 'failed'; trx.adminNote = 'Invoice ' + (inv.status || 'gagal') + ' (QR)'; trx.updatedAt = Date.now();
          await saveTransactionToDb(transactionId, trx);
          return jsonResponse(res, 200, { success: true, status: 'failed', message: 'QR kedaluwarsa / dibatalkan. Pilih produk lagi untuk membuat QR baru.' });
        }
        jsonResponse(res, 200, { success: true, status: 'pending' });
      } catch (apiErr) {
        jsonResponse(res, 200, { success: true, status: 'pending', warning: true });
      }

    } else if (parsedUrl.pathname === '/api/qris/open' && req.method === 'GET') {
      // Buka kembali QR dari riwayat (tanpa membuat invoice baru)
      const username = parsedUrl.searchParams.get('username');
      const transactionId = parsedUrl.searchParams.get('transactionId');
      const cleanUser = username ? username.toLowerCase() : '';
      const trx = transactionId ? await getTransactionFromDb(transactionId) : null;
      if (!trx || trx.method !== 'qris') return jsonResponse(res, 404, { success: false, message: 'Transaksi QR tidak ditemukan!' });
      if (trx.username !== cleanUser) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      if (trx.status === 'success') return jsonResponse(res, 200, { success: true, status: 'paid' });
      if (trx.status !== 'pending') return jsonResponse(res, 200, { success: false, message: 'Transaksi ini sudah tidak aktif. Pilih produk lagi untuk membuat QR baru.' });
      const expAtOpen = trx.qrExpiresAt || (trx.createdAt + QR_DEFAULT_VALID_MS);
      if (expAtOpen <= Date.now()) return jsonResponse(res, 200, { success: false, message: 'QR sudah kedaluwarsa. Pilih produk lagi untuk membuat QR baru.' });
      if (!trx.qrString && !trx.qrImage) return jsonResponse(res, 200, { success: false, message: 'Data QR tidak tersedia. Pilih produk lagi untuk membuat QR baru.' });
      qrPendingIds.add(trx.transactionId);
      jsonResponse(res, 200, Object.assign({ success: true, status: 'pending', reused: true, vipId: trx.vipId, vipPrice: trx.vipPrice }, qrTrxClientView(trx)));

    } else if (parsedUrl.pathname === '/api/transaction/my' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      if (!username) return jsonResponse(res, 400, { success: false, message: 'Username diperlukan' });
      const cleanUser = username.toLowerCase();
      const allTrx = await getTransactionsFromDb();
      const nowMy = Date.now();
      const myTrx = Object.values(allTrx).filter(t => t.username === cleanUser).sort((a, b) => b.createdAt - a.createdAt).map(t => {
        const c = Object.assign({}, t);
        const expAt = t.qrExpiresAt || (t.createdAt + QR_DEFAULT_VALID_MS);
        c.qrActive = !!(t.method === 'qris' && t.status === 'pending' && (t.qrString || t.qrImage) && expAt > nowMy);
        c.qrExpiresAt = expAt;
        delete c.checkoutUrl; delete c.qrString; delete c.qrImage;
        return c;
      });
      jsonResponse(res, 200, { success: true, transactions: myTrx });

    } else if (parsedUrl.pathname === '/api/admin/transactions' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      const adminObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const allTrx = await getTransactionsFromDb();
      const transactions = Object.values(allTrx).sort((a, b) => b.createdAt - a.createdAt);
      jsonResponse(res, 200, { success: true, transactions });

    } else if (parsedUrl.pathname === '/api/admin/transaction/confirm' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, transactionId, status, adminNote } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const trx = await getTransactionFromDb(transactionId);
      if (!trx) return jsonResponse(res, 404, { success: false, message: 'Transaksi tidak ditemukan!' });
      trx.status = status; trx.adminNote = adminNote || ''; trx.updatedAt = Date.now();
      await saveTransactionToDb(transactionId, trx);
      if (status === 'success') {
        const targetUser = await getUserFromDb(trx.username);
        if (targetUser) { const limit = Number(trx.vipRequestLimit || trx.vipDays || 0); targetUser.baseQuota = Number(targetUser.baseQuota || BASE_QUOTA) + Math.ceil(limit / 10); targetUser.requestLimit = Number(targetUser.requestLimit || 0) + limit; targetUser.vipUntil = 0; targetUser.isVipAccount = true; await saveUserToDb(trx.username, targetUser); }
      }
      jsonResponse(res, 200, { success: true, message: status === 'success' ? 'Pembayaran dikonfirmasi! User VIP.' : 'Pembayaran ditolak.' });

    } else if (parsedUrl.pathname === '/api/admin/transaction/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, transactionId } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      await removeTransactionFromDb(transactionId);
      jsonResponse(res, 200, { success: true, message: 'Transaksi dihapus' });

    } else if (parsedUrl.pathname === '/api/admin/vip-shop/save' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, id, name, price, requestLimit } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const limit = parseInt(requestLimit);
      if (!name || !price || !Number.isFinite(limit) || limit < 10 || limit % 10 !== 0) return jsonResponse(res, 400, { success: false, message: 'Nama dan limit request (kelipatan 10) wajib!' });
      if (price < 1000) return jsonResponse(res, 400, { success: false, message: 'Min Rp 1.000!' });
      const itemId = id || ('req_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6));
      const shop = await getVipShopFromDb();
      const order = id ? (shop[id]?.order || Object.keys(shop).length + 1) : Object.keys(shop).length + 1;
      await saveVipShopToDb(itemId, { id: itemId, name, price: parseInt(price), requestLimit: limit, active: true, order });
      jsonResponse(res, 200, { success: true, message: id ? 'Paket diperbarui!' : 'Paket ditambahkan!' });

    } else if (parsedUrl.pathname === '/api/admin/vip-shop/toggle' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, id, active } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const item = await getVipShopFromDb();
      if (!item[id]) return jsonResponse(res, 404, { success: false, message: 'Layanan tidak ditemukan!' });
      item[id].active = active;
      await saveVipShopToDb(id, item[id]);
      jsonResponse(res, 200, { success: true, message: active ? 'Diaktifkan' : 'Dinonaktifkan' });

    } else if (parsedUrl.pathname === '/api/admin/vip-shop/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, id } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      await removeVipShopFromDb(id);
      jsonResponse(res, 200, { success: true, message: 'Layanan dihapus' });

    } else if (parsedUrl.pathname === '/api/redeems/active' && req.method === 'GET') {
      const allRedeems = await getAllRedeemsFromDb();
      const activeRedeems = {};
      for (const [code, val] of Object.entries(allRedeems)) {
        const remainingClaims = val.maxClaims - val.claimedCount;
        if (remainingClaims > 0) activeRedeems[code] = { quotaPerUser: val.quotaPerUser || 1, maxClaims: val.maxClaims, claimedCount: val.claimedCount };
      }
      jsonResponse(res, 200, { success: true, redeems: activeRedeems });

    } else if (parsedUrl.pathname === '/api/redeems/claimed' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      if (!username) return jsonResponse(res, 200, { success: true, claimedCodes: {} });
      const cleanUser = username.toLowerCase();
      const allRedeems = await getAllRedeemsFromDb();
      const claimedCodes = {};
      for (const [code, val] of Object.entries(allRedeems)) {
        if (val.claimedUsers && val.claimedUsers.includes(cleanUser)) claimedCodes[code] = true;
      }
      jsonResponse(res, 200, { success: true, claimedCodes });

    } else if (parsedUrl.pathname === '/api/feature-request/submit' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, title, description } = JSON.parse(body);
      const cleanUser = username ? username.toLowerCase() : '';
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      if (!title || !description) return jsonResponse(res, 400, { success: false, message: 'Lengkapi!' });
      if (title.length < 3 || title.length > 100) return jsonResponse(res, 400, { success: false, message: 'Judul 3-100!' });
      if (description.length < 10 || description.length > 1000) return jsonResponse(res, 400, { success: false, message: 'Deskripsi 10-1000!' });
      const reqId = 'req_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
      await saveFeatureRequestToDb(reqId, { id: reqId, username: cleanUser, title: title.trim(), description: description.trim(), status: 'pending', timestamp: Date.now(), adminNote: '' });
      jsonResponse(res, 200, { success: true, message: 'Request terkirim!' });

    } else if (parsedUrl.pathname === '/api/feature-request/my' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      if (!username) return jsonResponse(res, 400, { success: false, message: 'Username diperlukan' });
      const allRequests = await getFeatureRequestsFromDb();
      const cleanUser = username.toLowerCase();
      const myRequests = Object.values(allRequests).filter(r => r.username === cleanUser).sort((a, b) => b.timestamp - a.timestamp);
      jsonResponse(res, 200, { success: true, requests: myRequests });

    } else if (parsedUrl.pathname === '/api/admin/feature-requests' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      const adminObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const allRequests = await getFeatureRequestsFromDb();
      const requests = Object.values(allRequests).sort((a, b) => b.timestamp - a.timestamp);
      jsonResponse(res, 200, { success: true, requests });

    } else if (parsedUrl.pathname === '/api/admin/feature-request/update' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, requestId, status, adminNote } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      if (!['pending', 'approved', 'rejected'].includes(status)) return jsonResponse(res, 400, { success: false, message: 'Status tidak valid!' });
      const allRequests = await getFeatureRequestsFromDb();
      const reqObj = allRequests[requestId];
      if (!reqObj) return jsonResponse(res, 404, { success: false, message: 'Request tidak ditemukan!' });
      reqObj.status = status; reqObj.adminNote = adminNote || ''; reqObj.updatedAt = Date.now();
      await saveFeatureRequestToDb(requestId, reqObj);
      jsonResponse(res, 200, { success: true, message: 'Request diupdate!' });

    } else if (parsedUrl.pathname === '/api/admin/feature-request/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, requestId } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      await removeFeatureRequestFromDb(requestId);
      jsonResponse(res, 200, { success: true, message: 'Request dihapus!' });

    } else if (parsedUrl.pathname === '/api/user/my-emails') {
      const username = parsedUrl.searchParams.get('username');
      if (!username) return jsonResponse(res, 400, { success: false, message: 'Username diperlukan' });
      const cleanUser = username.toLowerCase();
      await checkAndExpireBonusQuota(cleanUser);
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan' });
      const usedQuota = userObj.activatedEmails ? userObj.activatedEmails.length : 0;
      const totalQuota = (userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0);
      const isVipActive = !!(userObj.isVipAccount && usedQuota < totalQuota);
      jsonResponse(res, 200, { success: true, activatedEmails: userObj.activatedEmails || [], usedQuota, bonusQuota: userObj.bonusQuota || 0, totalQuota, lastResetTime: 0, nextResetTime: 0, isVip: isVipActive, isAdmin: !!userObj.isAdmin, resetJustNow: false });

    } else if (parsedUrl.pathname === '/api/user/change-password' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, oldPassword, newPassword } = JSON.parse(body);
      if (!username || !oldPassword || !newPassword) return jsonResponse(res, 400, { success: false, message: 'Semua field wajib!' });
      if (newPassword.length < 4) return jsonResponse(res, 400, { success: false, message: 'Min 4 karakter!' });
      const cleanUser = username.toLowerCase();
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan' });
      if (userObj.password !== oldPassword) return jsonResponse(res, 401, { success: false, message: 'Password lama salah!' });
      userObj.password = newPassword;
      await saveUserToDb(cleanUser, userObj);
      jsonResponse(res, 200, { success: true, message: 'Password diubah!' });

    } else if (parsedUrl.pathname === '/api/chat/messages' && req.method === 'GET') {
      // Pesan chat TIDAK dihapus otomatis (permanen sampai admin menghapus manual).
      const allMessages = await getGlobalChatFromDb();
      const sortedEntries = Object.entries(allMessages).filter(([, m]) => m && typeof m === 'object').sort((a, b) => (a[1].timestamp || 0) - (b[1].timestamp || 0)).slice(-CHAT_MAX_RETURN);
      const messages = {};
      sortedEntries.forEach(([id, m]) => { messages[id] = m; });
      jsonResponse(res, 200, { success: true, messages });

    } else if (parsedUrl.pathname === '/api/chat/send' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, message } = JSON.parse(body);
      if (!username || !message) return jsonResponse(res, 400, { success: false, message: 'Username dan pesan wajib!' });
      const cleanUser = username.toLowerCase();
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      const trimmedMsg = message.trim().substring(0, 500);
      if (!trimmedMsg) return jsonResponse(res, 400, { success: false, message: 'Pesan kosong!' });
      const now = Date.now();
      const usedCount = userObj.activatedEmails ? userObj.activatedEmails.length : 0;
      const totalCount = Number(userObj.baseQuota || BASE_QUOTA) + Number(userObj.bonusQuota || 0);
      const isVipActive = !!(userObj.isVipAccount && usedCount < totalCount);
      const msgId = 'msg_' + now + '_' + Math.random().toString(36).substring(2, 8);
      await saveGlobalChatMessageToDb(msgId, { username: cleanUser, message: trimmedMsg, timestamp: now, isAdmin: !!userObj.isAdmin, isVip: !!isVipActive, avatar: userObj.avatar || '' });
      pushInBackground({ title: '' + cleanUser, body: trimmedMsg.substring(0, 160), tag: 'chat-' + msgId, type: 'chat', url: '/' }, { category: 'chat', excludeUsers: [cleanUser] });
      jsonResponse(res, 200, { success: true, message: 'Pesan terkirim!' });

    } else if (parsedUrl.pathname === '/api/chat/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, adminUsername, messageId } = JSON.parse(body);
      const actorUsername = String(username || adminUsername || '').toLowerCase();
      const actorObj = await getUserFromDb(actorUsername);
      if (!actorObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      const targetMsg = await getGlobalChatMessageFromDb(messageId);
      if (!targetMsg) return jsonResponse(res, 404, { success: false, message: 'Pesan tidak ditemukan!' });
      if (!actorObj.isAdmin && String(targetMsg.username || '').toLowerCase() !== actorUsername) return jsonResponse(res, 403, { success: false, message: 'Kamu hanya bisa menghapus pesan milikmu sendiri!' });
      await deleteGlobalChatMessageFromDb(messageId);
      jsonResponse(res, 200, { success: true, message: 'Pesan dihapus' });

    } else if (parsedUrl.pathname === '/api/chat/edit' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, messageId, message } = JSON.parse(body);
      const cleanUser = String(username || '').toLowerCase();
      if (!cleanUser || !messageId || !message) return jsonResponse(res, 400, { success: false, message: 'Data tidak lengkap!' });
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      const targetMsg = await getGlobalChatMessageFromDb(messageId);
      if (!targetMsg) return jsonResponse(res, 404, { success: false, message: 'Pesan tidak ditemukan!' });
      if (String(targetMsg.username || '').toLowerCase() !== cleanUser) return jsonResponse(res, 403, { success: false, message: 'Kamu hanya bisa mengedit pesan milikmu sendiri!' });
      if (targetMsg.type === 'poll') return jsonResponse(res, 400, { success: false, message: 'Polling tidak dapat diedit!' });
      const trimmedMsg = String(message).trim().substring(0, 500);
      if (!trimmedMsg) return jsonResponse(res, 400, { success: false, message: 'Pesan kosong!' });
      await update(ref(db, 'globalChat/' + messageId), { message: trimmedMsg, editedAt: Date.now() });
      jsonResponse(res, 200, { success: true, message: 'Pesan diperbarui' });

    } else if (parsedUrl.pathname === '/api/chat/react' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, messageId, reaction } = JSON.parse(body);
      if (!username || !messageId || !reaction) return jsonResponse(res, 400, { success: false, message: 'Data tidak lengkap!' });
      if (!CHAT_REACTIONS.includes(reaction)) return jsonResponse(res, 400, { success: false, message: 'Reaksi tidak valid!' });
      if (!isValidChatMessageId(messageId)) return jsonResponse(res, 400, { success: false, message: 'ID pesan tidak valid!' });
      const cleanUser = String(username).toLowerCase();
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      const targetMsg = await getGlobalChatMessageFromDb(messageId);
      if (!targetMsg) return jsonResponse(res, 404, { success: false, message: 'Pesan tidak ditemukan!' });
      const alreadyReacted = !!(targetMsg.reactions && targetMsg.reactions[reaction] && targetMsg.reactions[reaction][cleanUser]);
      await set(ref(db, 'globalChat/' + messageId + '/reactions/' + reaction + '/' + cleanUser), alreadyReacted ? null : true);
      jsonResponse(res, 200, { success: true, reacted: !alreadyReacted });

    } else if (parsedUrl.pathname === '/api/chat/poll' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, question, options } = JSON.parse(body);
      const pollAdmin = adminUsername ? await getUserFromDb(String(adminUsername).toLowerCase()) : null;
      if (!pollAdmin || !pollAdmin.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const pollQuestion = String(question || '').trim().substring(0, 200);
      if (!pollQuestion) return jsonResponse(res, 400, { success: false, message: 'Pertanyaan polling wajib diisi!' });
      let pollOptions = Array.isArray(options) ? options.map(o => String(o || '').trim().substring(0, 100)).filter(Boolean) : [];
      pollOptions = pollOptions.filter((o, i) => pollOptions.indexOf(o) === i).slice(0, CHAT_POLL_MAX_OPTIONS);
      if (pollOptions.length < 2) return jsonResponse(res, 400, { success: false, message: 'Minimal 2 pilihan jawaban (tidak boleh sama)!' });
      const pollNow = Date.now();
      const pollMsgId = 'msg_' + pollNow + '_' + Math.random().toString(36).substring(2, 8);
      await saveGlobalChatMessageToDb(pollMsgId, {
        username: String(adminUsername).toLowerCase(),
        message: 'Polling: ' + pollQuestion,
        timestamp: pollNow,
        isAdmin: true,
        isVip: !!(pollAdmin.vipUntil && pollAdmin.vipUntil > pollNow),
        type: 'poll',
        poll: { question: pollQuestion, options: pollOptions, closed: false }
      });
      pushInBackground({ title: 'Polling Baru', body: pollQuestion.substring(0, 160), tag: 'chat-' + pollMsgId, type: 'chat', url: '/' }, { category: 'chat', excludeUsers: [String(adminUsername).toLowerCase()] });
      jsonResponse(res, 200, { success: true, message: 'Polling terkirim!', messageId: pollMsgId });

    } else if (parsedUrl.pathname === '/api/chat/vote' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, messageId, optionIndex } = JSON.parse(body);
      if (!username || !messageId) return jsonResponse(res, 400, { success: false, message: 'Data tidak lengkap!' });
      if (!isValidChatMessageId(messageId)) return jsonResponse(res, 400, { success: false, message: 'ID pesan tidak valid!' });
      const cleanUser = String(username).toLowerCase();
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 403, { success: false, message: 'User tidak valid!' });
      const pollMsg = await getGlobalChatMessageFromDb(messageId);
      if (!pollMsg || pollMsg.type !== 'poll' || !pollMsg.poll) return jsonResponse(res, 404, { success: false, message: 'Polling tidak ditemukan!' });
      if (pollMsg.poll.closed) return jsonResponse(res, 400, { success: false, message: 'Polling sudah ditutup!' });
      const pollOpts = Array.isArray(pollMsg.poll.options) ? pollMsg.poll.options : Object.values(pollMsg.poll.options || {});
      const idx = Number(optionIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= pollOpts.length) return jsonResponse(res, 400, { success: false, message: 'Pilihan tidak valid!' });
      await set(ref(db, 'globalChat/' + messageId + '/votes/' + cleanUser), idx);
      jsonResponse(res, 200, { success: true, message: 'Jawaban tersimpan!' });

    } else if (parsedUrl.pathname === '/api/chat/poll-close' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, messageId } = JSON.parse(body);
      const closeAdmin = adminUsername ? await getUserFromDb(String(adminUsername).toLowerCase()) : null;
      if (!closeAdmin || !closeAdmin.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      if (!isValidChatMessageId(messageId)) return jsonResponse(res, 400, { success: false, message: 'ID pesan tidak valid!' });
      const closeMsg = await getGlobalChatMessageFromDb(messageId);
      if (!closeMsg || closeMsg.type !== 'poll' || !closeMsg.poll) return jsonResponse(res, 404, { success: false, message: 'Polling tidak ditemukan!' });
      const nowClosed = !closeMsg.poll.closed;
      await set(ref(db, 'globalChat/' + messageId + '/poll/closed'), nowClosed);
      jsonResponse(res, 200, { success: true, closed: nowClosed, message: nowClosed ? 'Polling ditutup' : 'Polling dibuka kembali' });

    } else if (parsedUrl.pathname === '/api/admin/create-vip-account' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, vipUsername, vipPassword, requestLimit } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const cleanVipUser = String(vipUsername || '').toLowerCase().trim();
      const limit = parseInt(requestLimit);
      if (!cleanVipUser || !vipPassword || !Number.isFinite(limit)) return jsonResponse(res, 400, { success: false, message: 'Username, password, dan limit request wajib!' });
      if (limit < 10 || limit % 10 !== 0) return jsonResponse(res, 400, { success: false, message: 'Limit minimal 10 dan kelipatan 10!' });
      const existingUser = await getUserFromDb(cleanVipUser);
      if (existingUser) return jsonResponse(res, 400, { success: false, message: 'Username sudah terdaftar!' });
      const now = Date.now();
      await saveUserToDb(cleanVipUser, { password: vipPassword, email: 'vip@am-premium.local', isAdmin: false, activatedEmails: [], bonusQuota: 0, baseQuota: limit / 10, lastResetTime: now, vipUntil: 0, isVipAccount: true, requestLimit: limit, requestExhaustedAt: 0, createdBy: adminUsername.toLowerCase(), createdAt: now });
      const vipAccId = 'vip_' + now + '_' + Math.random().toString(36).substring(2, 8);
      await saveVipAccountToDb(vipAccId, { username: cleanVipUser, password: vipPassword, requestLimit: limit, createdBy: adminUsername.toLowerCase(), createdAt: now });
      jsonResponse(res, 200, { success: true, message: 'Akun ' + cleanVipUser + ' dibuat dengan ' + limit.toLocaleString('id-ID') + ' request!', username: cleanVipUser, requestLimit });

    } else if (parsedUrl.pathname === '/api/admin/get-vip-accounts' && req.method === 'GET') {
      const username = parsedUrl.searchParams.get('username');
      const adminObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const vipAccounts = await getVipAccountsFromDb();
      const enriched = {};
      const now = Date.now();
      for (const [id, acc] of Object.entries(vipAccounts)) {
        const userData = await getUserFromDb(acc.username);
        const s = userData ? userRequestStats(userData) : null;
        enriched[id] = { ...acc, requestLimit: s ? s.totalRequests : 0, requestUsed: s ? s.usedRequests : 0, requestRemaining: s ? s.remainingRequests : 0, isActive: !!s && s.remainingRequests > 0, exists: !!userData };
      }
      jsonResponse(res, 200, { success: true, vipAccounts: enriched });

    } else if (parsedUrl.pathname === '/api/admin/delete-vip-account' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, vipUsername } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const cleanVipUser = vipUsername.toLowerCase();
      await deleteUserFromDb(cleanVipUser);
      const vipAccounts = await getVipAccountsFromDb();
      for (const [id, acc] of Object.entries(vipAccounts)) {
        if (acc.username === cleanVipUser) await removeVipAccountFromDb(id);
      }
      jsonResponse(res, 200, { success: true, message: 'Akun VIP dihapus!' });

    } else if (parsedUrl.pathname === '/api/admin/delete-user' && req.method === 'POST') {
      const body = await readBody(req);
      const { adminUsername, targetUsername } = JSON.parse(body);
      const adminObj = await getUserFromDb(adminUsername.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const cleanTarget = targetUsername.toLowerCase();
      if (cleanTarget === adminUsername.toLowerCase()) return jsonResponse(res, 400, { success: false, message: 'Tidak dapat hapus akun sendiri!' });
      if (cleanTarget === 'adminbaguss') return jsonResponse(res, 400, { success: false, message: 'Admin utama tidak dapat dihapus!' });
      const targetUser = await getUserFromDb(cleanTarget);
      if (!targetUser) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan!' });
      await deleteUserFromDb(cleanTarget);
      const vipAccounts = await getVipAccountsFromDb();
      for (const [id, acc] of Object.entries(vipAccounts)) {
        if (acc.username === cleanTarget) await removeVipAccountFromDb(id);
      }
      jsonResponse(res, 200, { success: true, message: 'Akun "' + cleanTarget + '" dihapus!', deletedUser: cleanTarget });

    } else if (parsedUrl.pathname === '/api/admin/upload-init' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, uploadId, filename, totalChunks, fileSize, fileType } = JSON.parse(body);
      const userObj = await getUserFromDb(username.toLowerCase());
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak' });
      const uploadSessionDir = path.join(UPLOAD_DIR, uploadId);
      if (!fs.existsSync(uploadSessionDir)) fs.mkdirSync(uploadSessionDir, { recursive: true });
      fs.writeFileSync(path.join(uploadSessionDir, 'meta.json'), JSON.stringify({ filename, totalChunks, fileSize, fileType, createdAt: Date.now() }));
      jsonResponse(res, 200, { success: true, uploadId });

    } else if (parsedUrl.pathname === '/api/admin/upload-chunk' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, uploadId, chunkIndex, chunkData } = JSON.parse(body);
      const userObj = await getUserFromDb(username.toLowerCase());
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak' });
      const uploadSessionDir = path.join(UPLOAD_DIR, uploadId);
      if (!fs.existsSync(uploadSessionDir)) return jsonResponse(res, 404, { success: false, message: 'Sesi tidak ditemukan' });
      const base64 = chunkData.split(',')[1];
      const buffer = Buffer.from(base64, 'base64');
      fs.writeFileSync(path.join(uploadSessionDir, 'chunk_' + String(chunkIndex).padStart(6, '0')), buffer);
      jsonResponse(res, 200, { success: true, chunkIndex });

    } else if (parsedUrl.pathname === '/api/admin/upload-finalize' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, uploadId } = JSON.parse(body);
      const userObj = await getUserFromDb(username.toLowerCase());
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak' });
      const uploadSessionDir = path.join(UPLOAD_DIR, uploadId);
      if (!fs.existsSync(uploadSessionDir)) return jsonResponse(res, 404, { success: false, message: 'Sesi tidak ditemukan' });
      const meta = JSON.parse(fs.readFileSync(path.join(uploadSessionDir, 'meta.json'), 'utf8'));
      const chunks = fs.readdirSync(uploadSessionDir).filter(f => f.startsWith('chunk_')).sort();
      if (chunks.length !== meta.totalChunks) return jsonResponse(res, 400, { success: false, message: 'Chunk tidak lengkap: ' + chunks.length + '/' + meta.totalChunks });
      const buffers = chunks.map(c => fs.readFileSync(path.join(uploadSessionDir, c)));
      const fullBuffer = Buffer.concat(buffers);
      const base64 = fullBuffer.toString('base64');
      const dataUrl = 'data:' + (meta.fileType || 'video/mp4') + ';base64,' + base64;
      await saveVideoToDb(dataUrl);
      chunks.forEach(c => { try { fs.unlinkSync(path.join(uploadSessionDir, c)); } catch(e){} });
      try { fs.unlinkSync(path.join(uploadSessionDir, 'meta.json')); } catch(e){}
      try { fs.rmdirSync(uploadSessionDir); } catch(e){}
      jsonResponse(res, 200, { success: true, message: 'Video tersimpan', size: fullBuffer.length });

    } else if (parsedUrl.pathname === '/api/admin/get-all-users') {
      const username = parsedUrl.searchParams.get('username');
      const adminObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak!' });
      const allUsers = await getAllUsersFromDb();
      const now = Date.now();
      const twentyFourHours = 24 * 60 * 60 * 1000;
      const userList = Object.entries(allUsers).map(([uname, udata]) => {
        const isVip = !!(udata.isVipAccount && (udata.activatedEmails ? udata.activatedEmails.length : 0) < ((udata.baseQuota || BASE_QUOTA) + (udata.bonusQuota || 0)));
        const usedQuota = udata.activatedEmails ? udata.activatedEmails.length : 0;
        const bonusQuota = udata.bonusQuota || 0;
        const s = userRequestStats(udata);
        const isExhausted = !udata.isAdmin && s.remainingRequests <= 0;
        return { username: uname, email: udata.email || '-', isAdmin: !!udata.isAdmin, isVip: !!isVip, vipUntil: udata.vipUntil || 0, usedQuota, bonusQuota, totalQuota: (udata.baseQuota || BASE_QUOTA) + bonusQuota, usedRequests: s.usedRequests, totalRequests: s.totalRequests, remainingRequests: s.remainingRequests, bonusRequests: s.bonusRequests, isExhausted, isResetDue: false, activatedEmails: udata.activatedEmails || [], isVipAccount: !!udata.isVipAccount };
      });
      userList.sort((a, b) => { if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1; if (a.isVip !== b.isVip) return a.isVip ? -1 : 1; return a.username.localeCompare(b.username); });
      const stats = { total: userList.length, admins: userList.filter(u => u.isAdmin).length, vips: userList.filter(u => u.isVip).length, regulars: userList.filter(u => !u.isAdmin && !u.isVip).length, resetDue: 0, exhausted: userList.filter(u => u.isExhausted).length };
      jsonResponse(res, 200, { success: true, users: userList, stats });

    } else if (parsedUrl.pathname === '/api/user/profile' && req.method === 'PUT') {
      const body = await readBody(req);
      const { username, token, avatar } = JSON.parse(body);
      const cleanUser = String(username || '').toLowerCase();
      if (!cleanUser || !(await validateSessionToken(cleanUser, token))) return jsonResponse(res, 401, { success: false, message: 'Sesi tidak valid.' });
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan.' });
      if (avatar !== '' && (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(String(avatar)) || Buffer.byteLength(String(avatar), 'utf8') > 450 * 1024)) {
        return jsonResponse(res, 400, { success: false, message: 'Foto profil tidak valid atau terlalu besar. Maksimal 450 KB.' });
      }
      userObj.avatar = String(avatar || '');
      await saveUserToDb(cleanUser, userObj);
      jsonResponse(res, 200, { success: true, avatar: userObj.avatar });

    } else if (parsedUrl.pathname === '/api/referral/apply' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, token, code } = JSON.parse(body);
      const cleanUser = String(username || '').toLowerCase();
      const cleanCode = String(code || '').trim().toLowerCase();
      if (!cleanUser || !(await validateSessionToken(cleanUser, token))) return jsonResponse(res, 401, { success: false, message: 'Sesi tidak valid.' });
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan.' });
      if (userObj.referralUsed || userObj.referredBy) return jsonResponse(res, 400, { success: false, message: 'Kamu sudah pernah menggunakan kode referral.' });
      const owner = await getReferralOwner(cleanCode);
      if (!owner) return jsonResponse(res, 400, { success: false, message: 'Kode referral tidak ditemukan.' });
      if (owner === cleanUser) return jsonResponse(res, 400, { success: false, message: 'Kamu tidak bisa menggunakan kode referral sendiri.' });
      const ownerObj = await getUserFromDb(owner);
      if (!ownerObj) return jsonResponse(res, 400, { success: false, message: 'Pemilik kode referral tidak ditemukan.' });
      userObj.baseQuota = 1;
      userObj.bonusQuota = Number(userObj.bonusQuota || 0);
      userObj.referralUsed = true;
      userObj.referredBy = owner;
      userObj.referralUsedAt = Date.now();
      userObj.requestExhaustedAt = 0;
      await saveUserToDb(cleanUser, userObj);
      ownerObj.bonusQuota = Number(ownerObj.bonusQuota || 0) + 3;
      ownerObj.lastBonusActivity = Date.now();
      ownerObj.bonusGrantedAt = ownerObj.bonusGrantedAt || Date.now();
      await saveUserToDb(owner, ownerObj);
      jsonResponse(res, 200, { success: true, message: 'Referral berhasil! Kamu mendapatkan 10 request dan temanmu mendapatkan 30 request.', usedQuota: userObj.activatedEmails ? userObj.activatedEmails.length : 0, bonusQuota: userObj.bonusQuota || 0, totalQuota: (userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0), referralUsed: true });

    } else if (parsedUrl.pathname === '/api/user/username' && req.method === 'PUT') {
      const body = await readBody(req);
      const { currentUsername, newUsername } = JSON.parse(body);
      if (!currentUsername || !newUsername) return jsonResponse(res, 400, { success: false, message: 'Username lama dan baru diperlukan.' });
      const cleanOld = currentUsername.toLowerCase();
      const cleanNew = newUsername.trim().toLowerCase();
      const existingUser = await getUserFromDb(cleanNew);
      if (existingUser) return jsonResponse(res, 400, { success: false, message: 'Username sudah digunakan.' });
      const userData = await getUserFromDb(cleanOld);
      if (!userData) return jsonResponse(res, 404, { success: false, message: 'User tidak ditemukan.' });
      await saveUserToDb(cleanNew, userData);
      await set(ref(db, `users/${cleanOld}`), null);
      await renameSessionUser(String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, ''), cleanOld, cleanNew);
      jsonResponse(res, 200, { success: true, newUsername: cleanNew });

    } else if (parsedUrl.pathname === '/api/admin/set-status' && req.method === 'POST') {
      const body = await readBody(req);
      const { status, username } = JSON.parse(body);
      const userObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false });
      await saveServerStatusToDb(status);
      if (status !== currentServerStatus) {
        if (status === 'offline') pushInBackground({ title: 'Server Offline', body: 'Server sedang offline. Generator dinonaktifkan.', tag: 'status', type: 'status', force: true, url: '/' }, { category: 'status' });
        else if (status === 'online') pushInBackground({ title: 'Server Online', body: 'Server sudah online kembali!', tag: 'status', type: 'status', force: true, url: '/' }, { category: 'status' });
      }
      jsonResponse(res, 200, { success: true, status });

    } else if (parsedUrl.pathname === '/api/admin/set-vip' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, targetUser, requestLimit } = JSON.parse(body);
      const adminObj = await getUserFromDb(username.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Akses ditolak.' });
      const cleanTarget = String(targetUser || '').toLowerCase();
      const limit = parseInt(requestLimit);
      const targetObj = await getUserFromDb(cleanTarget);
      if (!targetObj) return jsonResponse(res, 400, { success: false, message: 'User target tidak ditemukan!' });
      if (!Number.isFinite(limit) || limit < 10 || limit % 10 !== 0) return jsonResponse(res, 400, { success: false, message: 'Limit minimal 10 dan kelipatan 10!' });
      targetObj.baseQuota = limit / 10;
      targetObj.bonusQuota = 0;
      targetObj.activatedEmails = [];
      targetObj.requestLimit = limit;
      targetObj.requestExhaustedAt = 0;
      targetObj.vipUntil = 0;
      targetObj.isVipAccount = true;
      await saveUserToDb(cleanTarget, targetObj);
      pushInBackground({ title: 'Limit Request Diperbarui', body: 'Akun kamu mendapat ' + limit.toLocaleString('id-ID') + ' request.', tag: 'request-admin-' + Date.now(), type: 'vip', url: '/' }, { onlyUsers: [cleanTarget] });
      jsonResponse(res, 200, { success: true, message: 'Limit ' + cleanTarget + ' diatur menjadi ' + limit.toLocaleString('id-ID') + ' request!' });

    } else if (parsedUrl.pathname === '/api/admin/get-vip-list') {
      const username = parsedUrl.searchParams.get('username');
      const userObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false });
      const allUsers = await getAllUsersFromDb();
      const vipUsers = {};
      const now = Date.now();
      for (let [uname, udata] of Object.entries(allUsers)) {
        if (udata.isVipAccount) { const s = userRequestStats(udata); vipUsers[uname] = { requestLimit: s.totalRequests, requestUsed: s.usedRequests, requestRemaining: s.remainingRequests }; }
      }
      jsonResponse(res, 200, { success: true, vipUsers });

    } else if (parsedUrl.pathname === '/api/admin/remove-vip' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, targetUser } = JSON.parse(body);
      const adminObj = await getUserFromDb(username.toLowerCase());
      if (!adminObj || !adminObj.isAdmin) return jsonResponse(res, 403, { success: false });
      const cleanTarget = targetUser.toLowerCase();
      const targetObj = await getUserFromDb(cleanTarget);
      if (targetObj) { targetObj.vipUntil = 0; targetObj.isVipAccount = false; targetObj.baseQuota = BASE_QUOTA; targetObj.bonusQuota = 0; targetObj.requestLimit = 20; targetObj.activatedEmails = []; targetObj.requestExhaustedAt = 0; await saveUserToDb(cleanTarget, targetObj); }
      jsonResponse(res, 200, { success: true });

    } else if (parsedUrl.pathname === '/api/admin/create-announcement' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, title, content } = JSON.parse(body);
      const userObj = await getUserFromDb(username.toLowerCase());
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false });
      const id = 'info_' + Date.now();
      await saveAnnouncementToDb(id, { title, content, timestamp: Date.now() });
      pushInBackground({ title: 'Pengumuman Baru: ' + String(title || ''), body: String(content || '').substring(0, 180), tag: 'ann-' + id, type: 'announcement', requireInteraction: true, url: '/' }, { category: 'announcements' });
      jsonResponse(res, 200, { success: true, message: 'Informasi dipublikasikan!' });

    } else if (parsedUrl.pathname === '/api/admin/update-announcement' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, id, title, content } = JSON.parse(body);
      const userObj = await getUserFromDb(username.toLowerCase());
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false });
      await saveAnnouncementToDb(id, { title, content, timestamp: Date.now() });
      jsonResponse(res, 200, { success: true, message: 'Informasi diperbarui!' });

    } else if (parsedUrl.pathname === '/api/admin/delete-announcement' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, id } = JSON.parse(body);
      const userObj = await getUserFromDb(username.toLowerCase());
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false });
      await removeAnnouncementFromDb(id);
      jsonResponse(res, 200, { success: true });

    } else if (parsedUrl.pathname === '/api/admin/create-redeem' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, code, quotaPerUser, maxClaims } = JSON.parse(body);
      const userObj = await getUserFromDb(username.toLowerCase());
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false });
      if (!code || !quotaPerUser || !maxClaims) return jsonResponse(res, 400, { success: false, message: 'Lengkapi!' });
      if (quotaPerUser < 10 || quotaPerUser % 10 !== 0 || maxClaims < 1) return jsonResponse(res, 400, { success: false, message: 'Limit minimal 10 request dan kelipatan 10!' });
      const existingCode = await getRedeemFromDb(code);
      if (existingCode) return jsonResponse(res, 400, { success: false, message: 'Kode sudah ada!' });
      await saveRedeemToDb(code, { quotaPerUser: parseInt(quotaPerUser), requestLimit: parseInt(quotaPerUser), maxClaims: parseInt(maxClaims), claimedCount: 0, claimedUsers: [] });
      jsonResponse(res, 200, { success: true, message: 'Kode ' + code + ' dibuat! (' + quotaPerUser + ' request/user, maks ' + maxClaims + ' orang)' });

    } else if (parsedUrl.pathname === '/api/admin/get-redeems') {
      const username = parsedUrl.searchParams.get('username');
      const userObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false });
      const redeems = await getAllRedeemsFromDb();
      jsonResponse(res, 200, { success: true, redeems });

    } else if (parsedUrl.pathname === '/api/admin/delete-redeem' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, code } = JSON.parse(body);
      const userObj = await getUserFromDb(username.toLowerCase());
      if (!userObj || !userObj.isAdmin) return jsonResponse(res, 403, { success: false });
      await removeRedeemFromDb(code);
      jsonResponse(res, 200, { success: true });

    } else if (parsedUrl.pathname === '/api/redeem' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, code } = JSON.parse(body);
      const userObj = username ? await getUserFromDb(username.toLowerCase()) : null;
      if (currentServerStatus !== 'online' && (!userObj || !userObj.isAdmin)) return jsonResponse(res, 403, { success: false, message: 'Server offline.' });
      const cleanUser = username.toLowerCase();
      const redeemObj = await getRedeemFromDb(code);
      if (!userObj || !redeemObj) return jsonResponse(res, 400, { success: false, message: 'User atau kode tidak valid!' });
      if (redeemObj.claimedUsers && redeemObj.claimedUsers.includes(cleanUser)) return jsonResponse(res, 400, { success: false, message: 'Anda sudah klaim kode ini!' });
      if (redeemObj.claimedCount >= redeemObj.maxClaims) return jsonResponse(res, 400, { success: false, message: 'Limit Request klaim habis!' });
      const rewardQuota = Math.ceil(Number(redeemObj.requestLimit || redeemObj.quotaPerUser || 10) / 10);
      if (!userObj.bonusQuota) userObj.bonusQuota = 0;
      userObj.bonusQuota += rewardQuota;
      userObj.bonusGrantedAt = Date.now();
      userObj.lastBonusActivity = Date.now();
      redeemObj.claimedCount += 1;
      if (!redeemObj.claimedUsers) redeemObj.claimedUsers = [];
      redeemObj.claimedUsers.push(cleanUser);
      await saveUserToDb(cleanUser, userObj);
      await saveRedeemToDb(code, redeemObj);
      jsonResponse(res, 200, { success: true, message: 'Berhasil! +' + (rewardQuota * 10) + ' request bonus.', usedQuota: userObj.activatedEmails ? userObj.activatedEmails.length : 0, bonusQuota: userObj.bonusQuota, totalQuota: (userObj.baseQuota || BASE_QUOTA) + userObj.bonusQuota, isVip: !!(userObj.isVipAccount && (userObj.activatedEmails ? userObj.activatedEmails.length : 0) < ((userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0))), isAdmin: userObj.isAdmin });

    } else if (parsedUrl.pathname === '/api/auth/session' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, token } = JSON.parse(body);
      if (!username || !token) return jsonResponse(res, 400, { success: false });
      const cleanUser = username.toLowerCase();
      await checkAndExpireBonusQuota(cleanUser);
      let existingUser = await getUserFromDb(cleanUser);
      if (!existingUser) return jsonResponse(res, 404, { success: false });
      if (!existingUser.referralCode) {
        try { await ensureUserReferralCode(cleanUser, existingUser); existingUser = await getUserFromDb(cleanUser); } catch (e) {}
      }
      // Sesi hanya valid jika token berasal dari login yang sah (admin: sudah lolos PIN) dan belum kedaluwarsa
      const sessionOk = await validateSessionToken(cleanUser, token);
      if (!sessionOk) return jsonResponse(res, 401, { success: false, invalid: true, message: 'Sesi berakhir, silakan login ulang.' });
      const now = Date.now();
      const usedCount = existingUser.activatedEmails ? existingUser.activatedEmails.length : 0;
      const totalCount = (existingUser.baseQuota || BASE_QUOTA) + (existingUser.bonusQuota || 0);
      const isVipActive = !!(existingUser.isVipAccount && usedCount < totalCount);
      jsonResponse(res, 200, { success: true, username: cleanUser, isAdmin: existingUser.isAdmin, usedQuota: usedCount, bonusQuota: existingUser.bonusQuota || 0, totalQuota: (existingUser.baseQuota || BASE_QUOTA) + (existingUser.bonusQuota || 0), isVip: isVipActive, vipUntil: existingUser.vipUntil || 0, avatar: existingUser.avatar || '', referralCode: existingUser.referralCode || '', referralUsed: !!existingUser.referralUsed, serverStatus: currentServerStatus });

    } else if (parsedUrl.pathname === '/api/auth/logout' && req.method === 'POST') {
      const body = await readBody(req);
      let tk = '';
      try { tk = JSON.parse(body || '{}').token || ''; } catch (e) {}
      await deleteSessionToken(tk);
      jsonResponse(res, 200, { success: true });

    } else if (parsedUrl.pathname === '/api/auth' && req.method === 'POST') {
      const body = await readBody(req);
      const { mode, username, password, deviceToken, pin } = JSON.parse(body);
      if (!username || !password) return jsonResponse(res, 400, { success: false, message: 'Username dan password wajib!' });
      const cleanUser = String(username).trim().toLowerCase();
      if (!cleanUser || /[.#$\[\]\/\s]/.test(cleanUser)) return jsonResponse(res, 400, { success: false, message: 'Username tidak boleh mengandung spasi atau karakter . # $ [ ] /' });
      let existingUser = await getUserFromDb(cleanUser);
      if (mode === 'register') {
        if (cleanUser === 'adminbaguss' || existingUser) return jsonResponse(res, 400, { success: false, message: 'Username tidak tersedia!' });
        if (cleanUser.length < 3) return jsonResponse(res, 400, { success: false, message: 'Username minimal 3 karakter!' });
        if (String(password).length < 4) return jsonResponse(res, 400, { success: false, message: 'Password minimal 4 karakter!' });
        const newDeviceToken = deviceToken || ('dev_' + Math.random().toString(36).substring(2) + Date.now());
        const newReferralCode = makeReferralCode();
        let referralExists = await get(child(ref(db), 'referralCodes/' + newReferralCode));
        let referralCode = newReferralCode;
        while (referralExists.exists()) {
          referralCode = makeReferralCode();
          referralExists = await get(child(ref(db), 'referralCodes/' + referralCode));
        }
        await saveUserToDb(cleanUser, { password, isAdmin: false, activatedEmails: [], bonusQuota: 0, baseQuota: BASE_QUOTA, lastResetTime: Date.now(), vipUntil: 0, deviceToken: newDeviceToken, avatar: '', referralCode, referralUsed: false, referralCreatedAt: Date.now() });
        await set(ref(db, 'referralCodes/' + referralCode), cleanUser);
        const fakeAuthToken = await createSessionToken(cleanUser);
        return jsonResponse(res, 200, { success: true, message: 'Registrasi berhasil!', username: cleanUser, isAdmin: false, usedQuota: 0, bonusQuota: 0, totalQuota: BASE_QUOTA, isVip: false, serverStatus: currentServerStatus, deviceToken: newDeviceToken, token: fakeAuthToken, avatar: '', referralCode, referralUsed: false });
      } else {
        if (existingUser && existingUser.password === password) {
          // ===== PIN ADMIN: akun admin wajib memasukkan PIN setelah username & password benar =====
          let adminToken = null;
          if (existingUser.isAdmin) {
            const nowPin = Date.now();
            const att = adminPinAttempts.get(cleanUser) || { count: 0, lockUntil: 0 };
            if (att.lockUntil > nowPin) {
              const sisa = Math.ceil((att.lockUntil - nowPin) / 60000);
              return jsonResponse(res, 429, { success: false, needPin: true, message: 'Terlalu banyak percobaan PIN. Coba lagi ' + sisa + ' menit lagi.' });
            }
            if (pin === undefined || pin === null || String(pin).trim() === '') {
              return jsonResponse(res, 401, { success: false, needPin: true, message: 'Akun admin terdeteksi. Masukkan PIN admin!' });
            }
            if (!isAdminPinValid(String(pin).trim())) {
              att.count += 1;
              if (att.count >= ADMIN_PIN_MAX_ATTEMPTS) { att.count = 0; att.lockUntil = nowPin + ADMIN_PIN_LOCK_MS; }
              adminPinAttempts.set(cleanUser, att);
              return jsonResponse(res, 401, { success: false, needPin: true, message: 'PIN admin salah!' });
            }
            adminPinAttempts.delete(cleanUser);
            adminToken = await createSessionToken(cleanUser);
            adminSessionTokens.set(adminToken, cleanUser);
          }
          await checkAndExpireBonusQuota(cleanUser);
          existingUser = await getUserFromDb(cleanUser);
          if (!existingUser.referralCode) { try { await ensureUserReferralCode(cleanUser, existingUser); existingUser = await getUserFromDb(cleanUser); } catch (e) {} }
          const now = Date.now();
          const usedCount = existingUser.activatedEmails ? existingUser.activatedEmails.length : 0;
          const totalCount = (existingUser.baseQuota || BASE_QUOTA) + (existingUser.bonusQuota || 0);
          const isVipActive = !!(existingUser.isVipAccount && usedCount < totalCount);
          const fakeAuthToken = adminToken || await createSessionToken(cleanUser);
          return jsonResponse(res, 200, { success: true, message: 'Login berhasil!', username: cleanUser, isAdmin: existingUser.isAdmin, usedQuota: usedCount, bonusQuota: existingUser.bonusQuota || 0, totalQuota: (existingUser.baseQuota || BASE_QUOTA) + (existingUser.bonusQuota || 0), isVip: isVipActive, vipUntil: existingUser.vipUntil || 0, avatar: existingUser.avatar || '', referralCode: existingUser.referralCode || await ensureUserReferralCode(cleanUser, existingUser), referralUsed: !!existingUser.referralUsed, serverStatus: currentServerStatus, token: fakeAuthToken });
        }
        return jsonResponse(res, 401, { success: false, message: 'Username atau password salah!' });
      }

    } else if (parsedUrl.pathname === '/api/magiclink' && req.method === 'POST') {
      const body = await readBody(req);
      const { username, email } = JSON.parse(body);
      const cleanUser = username ? username.toLowerCase() : '';
      await checkAndExpireBonusQuota(cleanUser);
      const userObj = await getUserFromDb(cleanUser);
      if (!userObj) return jsonResponse(res, 400, { success: false, message: 'User tidak ditemukan.' });
      try { await checkFeatureAccessForUser(cleanUser, 'generator'); } catch (e) { return jsonResponse(res, e.statusCode || 500, { success: false, message: e.message }); }
      if (currentServerStatus !== 'online' && !userObj.isAdmin) return jsonResponse(res, 403, { success: false, message: 'Server offline!' });
      const now = Date.now();
      const twentyFourHours = 24 * 60 * 60 * 1000;
      /* Tidak ada reset harian: limit dihitung dari request tersisa. */
      if (!userObj.activatedEmails) userObj.activatedEmails = [];
      if (!userObj.bonusQuota) userObj.bonusQuota = 0;
      const isVipActive = false;
      const maxAllowed = (userObj.baseQuota || BASE_QUOTA) + userObj.bonusQuota;
      if (!userObj.isAdmin && !isVipActive && userObj.activatedEmails.length >= maxAllowed) return jsonResponse(res, 403, { success: false, message: 'Limit request habis!' });
      const quotaEntry = email + '_' + Date.now();
      if (!userObj.isAdmin && !isVipActive) {
        userObj.activatedEmails.push(quotaEntry);
        if (userObj.activatedEmails.length >= ((userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0))) userObj.requestExhaustedAt = now;
        if (userObj.bonusQuota > 0) { userObj.lastBonusActivity = now; userObj.bonusGrantedAt = userObj.bonusGrantedAt || now; }
        await saveUserToDb(cleanUser, userObj);
      }
      try {
        await am.magiclink(email);
        const result = { success: true, message: 'Magic link berhasil dikirim.' };
        const orderId = generateOrderId('AM');
        await saveOrderToDb(orderId, { orderId, username: cleanUser, type: 'am', detail: email, result: 'Magic link berhasil dikirim', timestamp: Date.now(), quotaEntry });
        jsonResponse(res, 200, { success: true, orderId, message: 'Magic link berhasil dikirim.', quotaInfo: { usedQuota: userObj.activatedEmails.length, bonusQuota: userObj.bonusQuota, totalQuota: (userObj.baseQuota || BASE_QUOTA) + userObj.bonusQuota } });
      } catch (apiErr) {
        const refilled = await refillQuotaIfNeeded(cleanUser, quotaEntry);
        const refreshedUser = await getUserFromDb(cleanUser);
        const refreshedUsed = refreshedUser.activatedEmails ? refreshedUser.activatedEmails.length : 0;
        jsonResponse(res, 500, { success: false, refilled, message: refilled ? 'Generate gagal: ' + publicErr(apiErr, 'Magic link gagal dikirim') + '. Limit Request dikembalikan.' : 'Generate gagal: ' + publicErr(apiErr, 'Magic link gagal dikirim'), quotaInfo: { usedQuota: refreshedUsed, bonusQuota: userObj.bonusQuota || 0, totalQuota: (userObj.baseQuota || BASE_QUOTA) + (userObj.bonusQuota || 0) } });
      }

    } else if (parsedUrl.pathname === '/api/verif' && req.method === 'POST') {
      const body = await readBody(req);
      const { url: verifyUrl, email: verifyEmail, username } = JSON.parse(body);
      const cleanUser = username ? String(username).toLowerCase() : '';
      await checkAndExpireBonusQuota(cleanUser);
      let userObj = cleanUser ? await getUserFromDb(cleanUser) : null;
      if (!userObj) return jsonResponse(res, 403, { error: 'User tidak valid.' });
      try { await checkFeatureAccessForUser(cleanUser, 'generator'); } catch (e) { return jsonResponse(res, e.statusCode || 500, { success: false, error: e.message, message: e.message }); }
      if (currentServerStatus !== 'online' && !userObj.isAdmin) return jsonResponse(res, 403, { error: 'Server offline.' });
      if (!verifyUrl) return jsonResponse(res, 400, { error: 'Parameter url diperlukan.' });
      if (!verifyEmail) return jsonResponse(res, 400, { error: 'Parameter email diperlukan.' });
      // Verifikasi magic link GRATIS: tidak memakai / memotong limit request.
      // Limit request hanya terpakai saat mengirim magic link (/api/magiclink).
      try {
        await am.verif(verifyUrl, verifyEmail);
        jsonResponse(res, 200, { success: true, message: 'Verifikasi berhasil!' });
      } catch (apiErr) {
        jsonResponse(res, 200, { success: false, error: publicErr(apiErr, 'Verifikasi gagal') });
      }

    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Endpoint tidak ditemukan.');
    }
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) jsonResponse(res, 500, { success: false, message: err.message || 'Internal server error' });
  }
});

server.listen(PORT, () => {
  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║  AM Premium Banggus v7.3                                     ║');
  console.log('║  http://localhost:' + PORT + '                                       ║');
  console.log('║  Pembayaran: QR Gateway (otomatis)                           ║');
  console.log('║  ──────────────────────────────────────────────────────────  ║');
  console.log('║  FITUR AKTIF:                                                ║');
  console.log('║  Alight Motion Premium                                       ║');
  console.log('║  HD Foto Generator (Sebelum/Sesudah)                         ║');
  console.log('║  CapCut Pro + kontrol akses VIP                              ║');
  console.log('║  Vote Saluran (maks 10 vote/proses; limit tetap terpakai)    ║');
  console.log('║  VIP Shop & Transaksi                                        ║');
  console.log('║  Bayar QR Otomatis + Aktivasi VIP Otomatis                   ║');
  console.log('║  Chat Global & Orderan                                       ║');
  console.log('║  Browser Notification                                        ║');
  console.log('║  Web Push VAPID Real-time: ' + (pushEnabled ? 'AKTIF   ' : 'NONAKTIF') + '                          ║');
  console.log('║  Panel Admin Lengkap                                         ║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');
  console.log('Endpoint halaman tiap fitur:');
  FEATURE_ROUTES.forEach(f => console.log('   ' + f.path.padEnd(18) + ' → ' + f.name));
  console.log('   /api/features      → daftar semua fitur & endpoint API\n');
});
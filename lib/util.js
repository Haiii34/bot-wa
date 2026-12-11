// Fungsi bantu: kirim WA lewat Fonnte, panggil API khfy, dan merapikan balasan
const KHFY = 'https://panel.khfy-store.com';

function digits(s) {
  return String(s || '').replace(/\D/g, '').replace(/^0/, '62');
}

async function kirimWA(pesan) {
  const r = await fetch('https://api.fonnte.com/send', {
    method: 'POST',
    headers: {
      Authorization: process.env.FONNTE_TOKEN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ target: digits(process.env.OWNER_NUMBER), message: pesan }),
  });
  return r.text();
}

async function khfy(path, params = {}, pakaiKey = true) {
  const q = new URLSearchParams(params);
  if (pakaiKey) q.set('api_key', process.env.KHFY_API_KEY);
  const r = await fetch(`${KHFY}${path}?${q.toString()}`);
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
}

// Ambil daftar (array) dari balasan API, apa pun bentuknya
function ambilList(d) {
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object') {
    for (const k of ['data', 'result', 'results', 'produk', 'products', 'list']) {
      if (Array.isArray(d[k])) return d[k];
    }
  }
  return null;
}

// Ambil nilai pertama yang namanya cocok dengan pola
function ambil(obj, pola) {
  const k = Object.keys(obj).find((x) => pola.test(x));
  return k ? obj[k] : undefined;
}

function rupiah(n) {
  const x = Number(String(n).replace(/[^\d.]/g, ''));
  return isNaN(x) ? String(n) : 'Rp ' + x.toLocaleString('id-ID');
}

// Ubah objek apa pun jadi baris "nama: nilai" yang enak dibaca di WA
function rapikan(d, max = 1500) {
  if (d == null) return '-';
  if (typeof d !== 'object') return String(d).slice(0, max);
  const baris = [];
  const jalan = (o, awal = '') => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object') jalan(v, awal + k + ' ');
      else baris.push(`• ${awal}${k}: ${v}`);
    }
  };
  jalan(d);
  const s = baris.join('\n');
  return s.length > max ? s.slice(0, max) + '\n…' : s;
}

// Daftar stok bernomor: [{no, kode, nama, sisa}]
function daftarStok(d) {
  const list = ambilList(d) || [];
  return list.map((p, i) => ({
    no: i + 1,
    kode: String(p.type || ambil(p, /kode|code|type/i) || '').trim(),
    nama: String(p.nama || ambil(p, /nama|name/i) || '').trim(),
    sisa: Number(p.sisa_slot ?? ambil(p, /sisa|stok|stock/i) ?? 0),
  }));
}

// Peta kode → harga dari list_product
function petaHarga(d) {
  const peta = {};
  for (const p of ambilList(d) || []) {
    const kode = ambil(p, /^(kode|code|kode_produk|product_code|type|sku)$/i) ?? ambil(p, /kode|code/i);
    const harga = ambil(p, /harga|price/i);
    if (kode != null && harga != null) peta[String(kode).trim().toUpperCase()] = harga;
  }
  return peta;
}

function formatStok(d, harga = {}) {
  const list = daftarStok(d);
  if (!list.length) return rapikan(d);
  const hrg = (k) => {
    const v = harga[String(k).toUpperCase()];
    return v != null ? rupiah(v) : '-';
  };
  const ada = list.filter((p) => p.sisa > 0);
  const habis = list.filter((p) => p.sisa <= 0);
  const jam = new Date().toLocaleString('id-ID', {
    timeZone: 'Asia/Makassar', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
  const out = ['📦 *STOK AKRAB XL*', `🕐 ${jam}`, '━━━━━━━━━━━━━━━'];
  if (ada.length) {
    out.push('', '✅ *TERSEDIA*', '');
    ada.forEach((p) => {
      out.push(`*${p.no}. ${p.nama}*`);
      out.push(`     💰 ${hrg(p.kode)}   📦 ${p.sisa} slot`);
      out.push('');
    });
  }
  if (habis.length) {
    out.push('❌ *HABIS*', '');
    habis.forEach((p) => out.push(`${p.no}. ${p.nama}`));
    out.push('');
  }
  out.push('━━━━━━━━━━━━━━━', '🛒 *order/NOMOR/NO*', '_contoh: order/0878xxxx/1_');
  return out.join('\n');
}

function formatProduk(d, cari) {
  let list = ambilList(d);
  if (!list) return rapikan(d);
  if (cari) list = list.filter((p) => JSON.stringify(p).toUpperCase().includes(cari.toUpperCase()));
  if (!list.length) return 'Produk tidak ditemukan.';
  const baris = list.slice(0, 60).map((p) => {
    const kode = ambil(p, /^(kode|code|kode_produk|product_code|type|sku)$/i) ?? ambil(p, /kode|code/i) ?? '';
    const nama = ambil(p, /nama|name/i) ?? '';
    const harga = ambil(p, /harga|price/i);
    return `• *${kode}* ${String(nama).trim()}${harga != null ? ' — ' + rupiah(harga) : ''}`;
  });
  if (list.length > 60) baris.push(`…dan ${list.length - 60} lagi. Ketik: harga KATA untuk menyaring.`);
  return baris.join('\n');
}

// Database kecil (Upstash Redis via Vercel Storage) untuk mencatat order per nomor
const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function db(...cmd) {
  if (!DB_URL || !DB_TOKEN) return null;
  const r = await fetch(DB_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${DB_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  return (await r.json()).result;
}

async function simpanOrder(tujuan, data) {
  const key = `order:${tujuan}`;
  await db('LPUSH', key, JSON.stringify(data));
  await db('LTRIM', key, 0, 4);
  await db('EXPIRE', key, 60 * 60 * 24 * 30);
}

async function orderTerakhir(tujuan) {
  const r = await db('LINDEX', `order:${tujuan}`, 0);
  return r ? JSON.parse(r) : null;
}

module.exports = { digits, kirimWA, khfy, rapikan, daftarStok, formatStok, formatProduk, petaHarga, db, simpanOrder, orderTerakhir };

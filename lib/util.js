// Fungsi bantu: kirim WA lewat Fonnte & panggil API khfy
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

function ringkas(data, max = 3000) {
  const s = typeof data === 'string' ? data : JSON.stringify(data, null, 1);
  return s.length > max ? s.slice(0, max) + '\n…(dipotong)' : s;
}

module.exports = { digits, kirimWA, khfy, ringkas };

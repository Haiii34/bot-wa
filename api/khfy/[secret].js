// Menerima update status transaksi dari khfy (webhook) lalu meneruskan ke WA
const { kirimWA, khfy, daftarStok, db } = require('../../lib/util');

const hariIni = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Makassar' });

const RX =
  /RC=(?<reffid>[a-f0-9-]+)\s+TrxID=(?<trxid>\d+)\s+(?<produk>[A-Z0-9]+)\.(?<tujuan>\d+)\s+(?<status>[A-Za-z]+)\s*(?<ket>.+?)(?:\s+(?<saldo>Saldo[\s\S]*?))?(?:\bresult=\d+)?\s*>?$/i;

const angka = (s) => Number(String(s).replace(/[^\d]/g, ''));
const rp = (n) => (n || n === 0 ? 'Rp ' + Number(n).toLocaleString('id-ID') : '-');

// Cari nama & harga paket dari daftar produk / stok khfy
async function infoPaket(kode) {
  let nama = '', harga = null;
  try {
    const d = await khfy('/api_v2/list_product');
    const list = Array.isArray(d) ? d : d?.data || [];
    const p = list.find((x) => JSON.stringify(Object.values(x)).toUpperCase().includes(`"${kode}"`));
    if (p) {
      const k = (re) => p[Object.keys(p).find((x) => re.test(x))];
      nama = String(k(/nama|name/i) || '').trim();
      harga = k(/harga|price/i) != null ? angka(k(/harga|price/i)) : null;
    }
  } catch {}
  if (!nama) {
    try {
      const s = daftarStok(await khfy('/api_v3/cek_stock_akrab', {}, false)).find((x) => x.kode === kode);
      if (s) nama = s.nama;
    } catch {}
  }
  return { nama, harga };
}

module.exports = async (req, res) => {
  if (req.query.secret !== process.env.WEBHOOK_SECRET) return res.status(403).end();

  const message = req.query.message || req.body?.message;
  if (!message) return res.status(400).json({ ok: false });

  const m = String(message).match(RX);
  if (!m) {
    await kirimWA('ℹ️ Update khfy:\n' + message);
    return res.status(200).json({ ok: true });
  }

  const g = m.groups;
  const sukses = /sukses/i.test(g.status);
  const { nama, harga: hargaProduk } = await infoPaket(g.produk.toUpperCase());

  // Bagian "Saldo ..." dari khfy, contoh: "Saldo 988.210 - 70.000 = 918.210"
  console.log('[KHFY RAW]', message);
  // Ambil angka rupiah saja (abaikan jam seperti 14:05:30)
  const bagianSaldo = (g.saldo || '')
    .replace(/\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/g, ' ')
    .replace(/\d{1,2}:\d{2}(:\d{2})?/g, ' ');
  const nums = (bagianSaldo.match(/\d[\d.,]*/g) || []).map(angka).filter((n) => n >= 100);
  const setelahSama = bagianSaldo.split('=').pop().match(/\d[\d.,]*/);
  const saldoAkhir = bagianSaldo.includes('=') && setelahSama ? angka(setelahSama[0]) : nums.length ? nums[nums.length - 1] : null;
  const harga = hargaProduk ?? (nums.length >= 3 ? nums[1] : null);

  const teks = [
    sukses ? '✅ *TRANSAKSI SUKSES*' : '❌ *TRANSAKSI GAGAL*',
    '',
    `Paket  : ${nama ? `${nama} (${g.produk})` : g.produk}`,
    `Nomor  : ${g.tujuan}`,
    `Harga  : ${rp(harga)}`,
    `TrxID  : ${g.trxid}`,
    `${sukses ? 'Ket   ' : 'Alasan'} : ${g.ket.trim()}`,
    `Saldo  : ${rp(saldoAkhir)}`,
  ].join('\n');

  // Catat saldo terakhir & rekap harian (untuk perintah "saldo")
  try {
    if (saldoAkhir != null) await db('SET', 'saldo:terakhir', JSON.stringify({ saldo: saldoAkhir, waktu: Date.now() }));
    const key = `harian:${hariIni()}`;
    await db('HINCRBY', key, sukses ? 'sukses' : 'gagal', 1);
    if (sukses && harga) await db('HINCRBY', key, 'keluar', harga);
    await db('EXPIRE', key, 60 * 60 * 24 * 40);
    // Simpan hasil per RefID untuk perintah "status NOMOR"
    await db('SET', `hasil:${g.reffid}`, JSON.stringify({ status: g.status.toUpperCase(), ket: g.ket.trim() }), 'EX', 60 * 60 * 24 * 30);
  } catch {}

  await kirimWA(teks);
  res.status(200).json({ ok: true });
};

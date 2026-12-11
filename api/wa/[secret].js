// Menerima pesan WA dari Fonnte (webhook) lalu menjalankan perintah
const crypto = require('crypto');
const { digits, kirimWA, khfy, ringkas } = require('../../lib/util');

const BANTUAN = [
  '*Perintah bot khfy*',
  'beli KODE NOMOR  → contoh: beli XLA14 087812345678',
  'stok  → cek stok akrab',
  'harga [kata]  → daftar produk, contoh: harga XLA',
  'status REFID  → cek status transaksi',
].join('\n');

module.exports = async (req, res) => {
  // Kunci rahasia di URL supaya orang lain tidak bisa memanggil bot
  if (req.query.secret !== process.env.WEBHOOK_SECRET) return res.status(403).end();

  const body = req.body || {};
  const sender = digits(body.sender);
  const pesan = String(body.message || '').trim();

  // Hanya nomor pemilik yang boleh memberi perintah
  if (!pesan || sender !== digits(process.env.OWNER_NUMBER)) return res.status(200).end();

  const [cmd, a, b] = pesan.split(/\s+/);
  let balas;

  try {
    switch ((cmd || '').toLowerCase()) {
      case 'beli': {
        if (!a || !b) { balas = 'Format: beli KODE NOMOR'; break; }
        const reff = crypto.randomUUID();
        const r = await khfy('/api_v2/trx', { produk: a.toUpperCase(), tujuan: digits(b).replace(/^62/, '0'), reff_id: reff });
        balas = `🛒 Order ${a.toUpperCase()} ke ${b}\nRefID: ${reff}\n${ringkas(r, 800)}\n\nHasil akhir dikirim otomatis.`;
        break;
      }
      case 'stok':
        balas = '📦 Stok akrab:\n' + ringkas(await khfy('/api_v3/cek_stock_akrab', {}, false));
        break;
      case 'harga': {
        let d = await khfy('/api_v2/list_product');
        const list = Array.isArray(d) ? d : Array.isArray(d?.data) ? d.data : null;
        if (list && a) d = list.filter((p) => JSON.stringify(p).toUpperCase().includes(a.toUpperCase()));
        balas = '💰 Produk:\n' + ringkas(d);
        break;
      }
      case 'status':
        balas = a ? '🔎 ' + ringkas(await khfy('/api_v2/history', { refid: a }), 1500) : 'Format: status REFID';
        break;
      default:
        balas = BANTUAN;
    }
  } catch (e) {
    balas = '⚠️ Error: ' + e.message;
  }

  await kirimWA(balas);
  res.status(200).json({ ok: true });
};

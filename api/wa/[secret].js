// Menerima pesan WA dari Fonnte (webhook) lalu menjalankan perintah
const crypto = require('crypto');
const {
  digits, kirimWA, khfy, rapikan, daftarStok, formatStok, formatProduk, db, simpanOrder, orderTerakhir,
} = require('../../lib/util');

const BANTUAN = [
  '🤖 *PERINTAH BOT KHFY*',
  '',
  '📦 *stok*',
  '   Lihat stok bernomor',
  '',
  '🛒 *order/NOMOR/NO_STOK*',
  '   order/087812345678/1',
  '',
  '💰 *harga KATA*',
  '   harga XLA',
  '',
  '🔎 *status NOMOR*',
  '   status 087812345678',
  '',
  '💳 *saldo*',
  '   Saldo & rekap hari ini',
].join('\n');

const keNol = (n) => digits(n).replace(/^62/, '0');

module.exports = async (req, res) => {
  // Kunci rahasia di URL supaya orang lain tidak bisa memanggil bot
  if (req.query.secret !== process.env.WEBHOOK_SECRET) return res.status(403).end();

  const body = req.body || {};
  const sender = digits(body.sender);
  const pesan = String(body.message || '').trim();

  // Hanya nomor pemilik yang boleh memberi perintah
  if (!pesan || sender !== digits(process.env.OWNER_NUMBER)) return res.status(200).end();

  // Pisah perintah dengan garis miring atau spasi: order/0878.../1 atau order 0878... 1
  const [cmd, a, b] = pesan.split(/[\s/]+/).filter(Boolean);
  let balas;

  try {
    switch ((cmd || '').toLowerCase()) {
      case 'order': {
        if (!a || !b || !/^\d+$/.test(b)) {
          balas = 'Format: *order/NOMOR/NO_STOK*\ncontoh: order/087812345678/1\nKetik *stok* untuk lihat nomor paket.';
          break;
        }
        const list = daftarStok(await khfy('/api_v3/cek_stock_akrab', {}, false));
        const p = list.find((x) => x.no === Number(b));
        if (!p) { balas = `Nomor stok ${b} tidak ada. Ketik *stok* untuk lihat daftar.`; break; }
        if (p.sisa <= 0) { balas = `🔴 *${p.nama}* (${p.kode}) sedang habis.`; break; }

        const reff = crypto.randomUUID();
        const tujuan = keNol(a);
        const r = await khfy('/api_v2/trx', { produk: p.kode, tujuan, reff_id: reff });
        await simpanOrder(tujuan, { reff, kode: p.kode, nama: p.nama, waktu: Date.now() });
        console.log('[TRX]', tujuan, p.kode, JSON.stringify(r));
        // Kalau khfy langsung menolak, kirim alasannya; kalau tidak, cukup "diproses"
        const teksR = JSON.stringify(r || '').toLowerCase();
        const ditolak = (r && (r.ok === false || r.status === false)) || /gagal|error|invalid|tidak valid|saldo tidak cukup/.test(teksR);
        balas = ditolak
          ? `❌ *${tujuan}* gagal diproses\n${(r && (r.message || r.msg)) || rapikan(r, 300)}`
          : `⏳ *${tujuan}* diproses`;
        break;
      }
      case 'stok':
        balas = formatStok(await khfy('/api_v3/cek_stock_akrab', {}, false));
        break;
      case 'harga':
        balas = '💰 *Daftar Produk*\n\n' + formatProduk(await khfy('/api_v2/list_product'), a);
        break;
      case 'status': {
        if (!a) { balas = 'Format: *status NOMOR*\ncontoh: status 087812345678'; break; }
        // Nomor HP → cari order terakhir; selain itu dianggap RefID
        if (/^\+?\d+$/.test(a) && /^(62|0)8\d{6,}$/.test(a.replace(/\D/g, ''))) {
          if (!(await db('PING'))) { balas = '⚠️ Database belum dipasang, cek status per nomor belum bisa.'; break; }
          const o = await orderTerakhir(keNol(a));
          if (!o) { balas = `Belum ada order untuk ${keNol(a)} (30 hari terakhir).`; break; }
          const r = await khfy('/api_v2/history', { refid: o.reff });
          balas = [
            '🔎 *Status*',
            `Paket  : ${o.nama} (${o.kode})`,
            `Nomor  : ${keNol(a)}`,
            `Waktu  : ${new Date(o.waktu).toLocaleString('id-ID', { timeZone: 'Asia/Makassar' })}`,
            '',
            rapikan(r),
          ].join('\n');
        } else {
          balas = '🔎 *Status*\n\n' + rapikan(await khfy('/api_v2/history', { refid: a }));
        }
        break;
      }
      case 'saldo': {
        if (!(await db('PING'))) { balas = '⚠️ Database belum dipasang, data saldo belum bisa ditampilkan.'; break; }
        const rp = (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
        const tz = { timeZone: 'Asia/Makassar' };
        const tgl = (d) => d.toLocaleDateString('en-CA', tz);
        let s = JSON.parse((await db('GET', 'saldo:terakhir')) || 'null');
        // Coba ambil saldo langsung dari khfy (endpoint dashboard panel)
        try {
          for (const params of [{}, { token: process.env.KHFY_API_KEY }]) {
            const d = await khfy('/api_v2/dashboard', params);
            console.log('[SALDO RAW]', JSON.stringify(d).slice(0, 500));
            const cari = (o) => {
              if (!o || typeof o !== 'object') return null;
              for (const [k, v] of Object.entries(o)) {
                if (/^saldo$|balance/i.test(k) && v !== '' && !isNaN(Number(String(v).replace(/[^\d.-]/g, '')))) return v;
                const x = cari(v);
                if (x != null) return x;
              }
              return null;
            };
            const v = cari(d);
            if (v != null) { s = { saldo: Number(String(v).replace(/[^\d]/g, '')), waktu: Date.now(), live: true }; break; }
          }
        } catch {}
        const baris = (label, arr) => {
          const h = {};
          for (let i = 0; i < (arr || []).length; i += 2) h[arr[i]] = arr[i + 1];
          return `${label}\n   ✅ ${h.sukses || 0} sukses  ❌ ${h.gagal || 0} gagal\n   💸 ${rp(h.keluar)}`;
        };
        balas = [
          '💳 *SALDO KHFY*',
          '',
          `Saldo  : *${s ? rp(s.saldo) : '-'}*`,
          `Update : ${s ? new Date(s.waktu).toLocaleString('id-ID', tz) : '-'}`,
          '',
          baris('📅 *Hari ini*', await db('HGETALL', `harian:${tgl(new Date())}`)),
          '',
          s && s.live ? '_Saldo langsung dari khfy._' : '_Saldo dari transaksi terakhir (saldo langsung belum terbaca)._',
        ].join('\n');
        break;
      }
      default:
        balas = BANTUAN;
    }
  } catch (e) {
    balas = '⚠️ Error: ' + e.message;
  }

  await kirimWA(balas);
  res.status(200).json({ ok: true });
};

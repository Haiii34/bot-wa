// Menerima pesan WA dari Fonnte (webhook) lalu menjalankan perintah
const crypto = require('crypto');
const {
  digits, kirimWA, khfy, rapikan, daftarStok, formatStok, formatProduk, petaHarga, db, simpanOrder, orderTerakhir,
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
        {
          const [stok, produk] = await Promise.all([
            khfy('/api_v3/cek_stock_akrab', {}, false),
            khfy('/api_v2/list_product').catch(() => null),
          ]);
          balas = formatStok(stok, petaHarga(produk));
        }
        break;
      case 'status': {
        if (!a) { balas = 'Format: *status NOMOR*\ncontoh: status 087812345678'; break; }
        // Nomor HP → cari order terakhir; selain itu dianggap RefID
        if (/^\+?\d+$/.test(a) && /^(62|0)8\d{6,}$/.test(a.replace(/\D/g, ''))) {
          if (!(await db('PING'))) { balas = '⚠️ Database belum dipasang, cek status per nomor belum bisa.'; break; }
          const o = await orderTerakhir(keNol(a));
          if (!o) { balas = `Belum ada order untuk ${keNol(a)} (30 hari terakhir).`; break; }
          // Hasil dari webhook khfy (paling akurat); kalau belum ada, tanya API history
          let h = JSON.parse((await db('GET', `hasil:${o.reff}`)) || 'null');
          if (!h) {
            const r = await khfy('/api_v2/history', { refid: o.reff });
            console.log('[HISTORY RAW]', JSON.stringify(r).slice(0, 500));
            const cari = (x, re) => {
              if (!x || typeof x !== 'object') return null;
              for (const [k, v] of Object.entries(x)) {
                if (re.test(k) && v != null && typeof v !== 'object' && String(v).trim()) return String(v).trim();
                const y = cari(v, re);
                if (y) return y;
              }
              return null;
            };
            h = {
              status: (cari(r, /^status(_text)?$/i) || 'DIPROSES').toUpperCase(),
              ket: cari(r, /keterangan|ket|note|sn|message|msg/i) || '',
            };
            if (/^(TRUE|FALSE|1|0)$/.test(h.status)) h.status = 'DIPROSES';
          }
          const ikon = /SUKSES|SUCCESS/.test(h.status) ? '✅' : /GAGAL|FAIL|BATAL/.test(h.status) ? '❌' : '⏳';
          balas = [
            '🔎 *Status*',
            `Paket  : ${o.nama} (${o.kode})`,
            `Nomor  : ${keNol(a)}`,
            `Waktu  : ${new Date(o.waktu).toLocaleString('id-ID', { timeZone: 'Asia/Makassar' })}`,
            `Hasil  : ${ikon} ${h.status}`,
            h.ket ? `Ket    : ${h.ket}` : null,
          ].filter(Boolean).join('\n');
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
        let live = null; // data hari ini langsung dari khfy
        // Ambil saldo & statistik langsung dari khfy (endpoint dashboard panel)
        try {
          for (const params of [{}, { token: process.env.KHFY_API_KEY }]) {
            const d = await khfy('/api_v2/dashboard', params);
            console.log('[SALDO RAW]', JSON.stringify(d).slice(0, 800));
            const cari = (o, re) => {
              if (!o || typeof o !== 'object') return null;
              for (const [k, v] of Object.entries(o)) {
                if (re.test(k) && (typeof v === 'number' || /^[\d.,\s]+$/.test(String(v)))) return Number(String(v).replace(/[^\d]/g, ''));
                const x = cari(v, re);
                if (x != null) return x;
              }
              return null;
            };
            const v = cari(d, /^saldo$|balance/i);
            if (v != null) {
              s = { saldo: v, waktu: Date.now(), live: true };
              live = {
                sukses: cari(d, /sukses|success/i),
                pending: cari(d, /pending|proses/i),
                gagal: cari(d, /gagal|fail/i),
              };
              break;
            }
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
          live && live.sukses != null
            ? `📅 *Hari ini*\n   ✅ ${live.sukses} sukses  ⏳ ${live.pending ?? 0} pending  ❌ ${live.gagal ?? 0} gagal`
            : baris('📅 *Hari ini* _(catatan bot)_', await db('HGETALL', `harian:${tgl(new Date())}`)),
          '',
          s && s.live ? '_Data langsung dari khfy._' : '_Saldo dari transaksi terakhir (saldo langsung belum terbaca)._',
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

// Menerima update status transaksi dari khfy (webhook) lalu meneruskan ke WA
const { kirimWA } = require('../../lib/util');

const RX =
  /RC=(?<reffid>[a-f0-9-]+)\s+TrxID=(?<trxid>\d+)\s+(?<produk>[A-Z0-9]+)\.(?<tujuan>\d+)\s+(?<status>[A-Za-z]+)\s*(?<ket>.+?)(?:\s+Saldo[\s\S]*?)?(?:\bresult=\d+)?\s*>?$/i;

module.exports = async (req, res) => {
  if (req.query.secret !== process.env.WEBHOOK_SECRET) return res.status(403).end();

  const message = req.query.message || req.body?.message;
  if (!message) return res.status(400).json({ ok: false });

  const m = String(message).match(RX);
  let teks;
  if (m) {
    const g = m.groups;
    const ikon = /sukses/i.test(g.status) ? '✅' : '❌';
    teks = `${ikon} ${g.produk} ke ${g.tujuan}: ${g.status.toUpperCase()}\n${g.ket.trim()}\nTrxID ${g.trxid}`;
  } else {
    teks = 'ℹ️ Update khfy:\n' + message;
  }

  await kirimWA(teks);
  res.status(200).json({ ok: true });
};

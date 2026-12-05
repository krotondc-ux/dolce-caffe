// Ponte Dolce Caffè: collega la cassa nel browser al registratore Axon Micrelec Dado RT30 sulla rete del negozio.
// Gira sul PC del banco e ascolta solo su 127.0.0.1 (non è raggiungibile da fuori).
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { exec } = require('node:child_process');

const VERSIONE = '0.2.0';
const PORTA_PONTE = 7777;
const ORIGINI = ['https://krotondc-ux.github.io', 'http://localhost:8766', 'http://127.0.0.1:8766'];
const DIR = path.join(process.env.APPDATA || os.homedir(), 'DolceCaffePonte');
const FILE_CFG = path.join(DIR, 'ponte.json');
const FILE_LOG = path.join(DIR, 'ponte.log');
fs.mkdirSync(DIR, { recursive: true });

let cfg = { ip: '', porta: 9101, protocollo: 'fpid', coda: 'C:\\axonFPiD_Pro_v7\\Coda', pagContanti: 1, pagCarta: 4 };
try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(FILE_CFG, 'utf8')) }; } catch (e) {}
if (cfg.protocollo === 'da-definire') cfg.protocollo = 'fpid';
const pulisciIp = t => String(t || '').trim().replace(/^https?:\/\//i, '').replace(/[\/\s].*$/, '');
cfg.ip = pulisciIp(cfg.ip);
// Scontrino nel formato SF20 letto dal driver ufficiale axonFPiD_Pro_v7 (Server di stampa su cartella).
// 3/S/descrizione//quantità/prezzo unitario IVA compresa/reparto/   5/codice pagamento/importo////tipo//
const sf = t => String(t || '').replace(/[\/\r\n]/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 30);
const imp = n => (Math.round(Number(n) * 100) / 100).toFixed(2);
function righeSF20(b) {
  const out = [];
  for (const r of b.righe || []) {
    const q = Number(r.q) || 1, p = Number(r.p), rep = parseInt(r.rep, 10) || 1;
    if (!(p >= 0)) throw new Error('Prezzo non valido: ' + r.d);
    out.push(`3/S/${sf(r.d) || 'Articolo'}//${String(q).replace(',', '.')}/${imp(p)}/${rep}/`);
  }
  if (!out.length) throw new Error('Scontrino vuoto');
  const carta = b.pagamento === 'carta';
  out.push(`5/${carta ? cfg.pagCarta : cfg.pagContanti}/0////${carta ? 'PE' : 'PC'}//`);
  return out.join('\r\n') + '\r\n';
}
function aspettaRisposta(nome, ms) {
  return new Promise(res => {
    const fine = Date.now() + ms, cerca = () => {
      for (const d of [cfg.coda, cfg.log || cfg.coda]) {
        const f = path.join(d, 'Response_' + nome.replace(/\.txt$/i, '') + '.xml');
        if (fs.existsSync(f)) { const x = fs.readFileSync(f, 'utf8'); return res({ trovata: true, ok: !/<(ERRORE|ERROR)[^>]*>\s*[^<\s0]/i.test(x), xml: x.slice(0, 4000) }); }
      }
      if (!fs.existsSync(path.join(cfg.coda, nome))) return res({ trovata: false, ok: true, consumato: true });
      if (Date.now() > fine) return res({ trovata: false, ok: false, errore: 'Il driver FPiD non ha preso lo scontrino: è aperto e con il Server di stampa attivo?' });
      setTimeout(cerca, 500);
    };
    cerca();
  });
}
let ultimaProva = null;
const eventi = [];

function log(t) {
  const r = new Date().toLocaleString('it-IT') + '  ' + t;
  eventi.unshift(r); eventi.length = Math.min(eventi.length, 40);
  try { fs.appendFileSync(FILE_LOG, r + os.EOL); } catch (e) {}
}
function salvaCfg() { fs.writeFileSync(FILE_CFG, JSON.stringify(cfg, null, 2)); }

function provaRegistratore() {
  return new Promise(res => {
    if (!cfg.ip) return res({ ok: false, errore: 'Indirizzo IP non impostato' });
    const t0 = Date.now();
    const s = net.connect({ host: cfg.ip, port: +cfg.porta });
    const fine = r => { s.destroy(); ultimaProva = { ...r, quando: new Date().toISOString() }; res(ultimaProva); };
    s.setTimeout(3000, () => fine({ ok: false, errore: 'Nessuna risposta entro 3 secondi' }));
    s.on('connect', () => fine({ ok: true, ms: Date.now() - t0 }));
    s.on('error', e => fine({ ok: false, errore: e.code === 'ECONNREFUSED' ? 'Il registratore rifiuta la connessione su questa porta' : e.code === 'EHOSTUNREACH' || e.code === 'ENETUNREACH' ? 'Registratore non raggiungibile da questo PC' : e.message }));
  });
}

function cors(req, res) {
  const o = req.headers.origin;
  if (o && ORIGINI.includes(o)) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
function corpo(req) { return new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 1e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch (e) { r({}); } }); }); }

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function pagina() {
  const p = ultimaProva;
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Ponte Dolce Caffè</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,Segoe UI,sans-serif;background:#f5f4f2;color:#1c1714;margin:0;padding:24px}main{max-width:620px;margin:0 auto;background:#fff;border-radius:18px;padding:24px;box-shadow:0 8px 30px rgba(0,0,0,.06)}
h1{margin:0 0 4px;font-size:22px}p{color:#6b625b}label{display:block;font-weight:700;font-size:13px;margin:14px 0 6px}input{font:inherit;width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #e3ded9;border-radius:10px}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}button{font:inherit;font-weight:700;padding:12px 16px;border-radius:12px;border:1px solid #e3ded9;background:#fff;cursor:pointer}.go{background:#0e7c66;color:#fff;border-color:#0e7c66}
.st{padding:12px 14px;border-radius:12px;margin-top:16px;font-weight:700}.ok{background:#e3f3ee;color:#0e7c66}.ko{background:#fdeceb;color:#c0352b}.nd{background:#f5f4f2;color:#6b625b}
pre{background:#f5f4f2;border-radius:10px;padding:10px;font-size:12px;max-height:200px;overflow:auto;white-space:pre-wrap}a{color:#0e7c66}</style></head><body><main>
<h1>Ponte Dolce Caffè</h1><p>Collega la cassa al registratore Axon Micrelec Dado RT30. Versione ${VERSIONE}.</p>
<form id="f"><label>Indirizzo IP del registratore (lo stesso impostato nel GM 2000)</label><input name="ip" value="${esc(cfg.ip)}" placeholder="es. 192.168.1.90" required>
<label>Porta</label><input name="porta" value="${esc(cfg.porta)}" inputmode="numeric">
<label>Cartella di ascolto del driver axonFPiD (Server di stampa)</label><input name="coda" value="${esc(cfg.coda)}">
<div class="row"><button class="go" type="submit">Salva e prova collegamento</button>${cfg.ip ? `<a href="http://${esc(cfg.ip)}" target="_blank"><button type="button">Apri la pagina del registratore</button></a>` : ''}</div></form>
<div class="st ${p ? (p.ok ? 'ok' : 'ko') : 'nd'}" id="st">${p ? (p.ok ? `Registratore raggiungibile (${p.ms} ms)` : 'Non collegato: ' + esc(p.errore)) : 'Collegamento non ancora provato'}</div>
<p style="margin-top:16px"><b>Stampa degli scontrini:</b> tramite il driver ufficiale axonFPiD_Pro_v7. ${fs.existsSync(cfg.coda) ? 'Cartella del driver trovata.' : 'Cartella del driver non trovata: installa axonFPiD e attiva il Server di stampa su questa cartella.'}</p>
<div class="row"><button type="button" id="auto">Avvia il ponte insieme a Windows</button><a href="https://krotondc-ux.github.io/dolce-caffe/?app=cassa" target="_blank"><button type="button">Apri la cassa</button></a></div>
<label>Ultimi eventi</label><pre>${esc(eventi.join('\n') || 'Nessun evento')}</pre></main>
<script>
document.getElementById('f').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));document.getElementById('st').textContent='Prova in corso...';
await fetch('/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});await fetch('/prova',{method:'POST'});location.reload()};
document.getElementById('auto').onclick=async()=>{const r=await (await fetch('/avvio-automatico',{method:'POST'})).json();alert(r.ok?'Fatto: il ponte partirà da solo all\\'accensione del PC.':'Non riuscito: '+r.errore)};
</script></body></html>`;
}

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const u = new URL(req.url, 'http://127.0.0.1');
  try {
    if (req.method === 'GET' && u.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(pagina()); }
    if (req.method === 'GET' && u.pathname === '/stato') {
      if (!ultimaProva || Date.now() - new Date(ultimaProva.quando).getTime() > 300000) await provaRegistratore();
      return json(res, 200, { ok: true, versione: VERSIONE, ip: cfg.ip, porta: cfg.porta, registratore: ultimaProva, fiscale: cfg.protocollo !== 'da-definire' });
    }
    if (req.method === 'POST' && u.pathname === '/config') {
      const b = await corpo(req);
      if (b.ip !== undefined) cfg.ip = pulisciIp(b.ip);
      if (b.coda) cfg.coda = String(b.coda).trim();
      if (b.porta) cfg.porta = parseInt(b.porta, 10) || 9101;
      salvaCfg(); log('Impostazioni salvate: ' + cfg.ip + ':' + cfg.porta);
      return json(res, 200, { ok: true, cfg });
    }
    if (req.method === 'POST' && u.pathname === '/prova') {
      const r = await provaRegistratore();
      log(r.ok ? 'Prova collegamento riuscita (' + r.ms + ' ms)' : 'Prova collegamento fallita: ' + r.errore);
      return json(res, 200, r);
    }
    if (req.method === 'POST' && u.pathname === '/scontrino') {
      const b = await corpo(req);
      let testo; try { testo = righeSF20(b); } catch (e) { return json(res, 400, { ok: false, errore: e.message }); }
      if (!fs.existsSync(cfg.coda)) return json(res, 200, { ok: false, errore: 'Cartella del driver FPiD non trovata: ' + cfg.coda });
      const nome = 'DC_' + Date.now() + '.txt';
      fs.writeFileSync(path.join(cfg.coda, nome + '.tmp'), testo, 'latin1');
      fs.renameSync(path.join(cfg.coda, nome + '.tmp'), path.join(cfg.coda, nome));
      log('Scontrino inviato a FPiD (' + nome + ', ' + (b.totale ?? '?') + ' €)');
      const r = await aspettaRisposta(nome, 20000);
      log(r.ok ? 'Scontrino stampato' : 'Scontrino non stampato: ' + (r.errore || 'vedi risposta del driver'));
      return json(res, 200, { ok: r.ok, file: nome, ...r });
    }
    if (req.method === 'POST' && u.pathname === '/avvio-automatico') {
      if (process.platform !== 'win32') return json(res, 200, { ok: false, errore: 'Solo su Windows' });
      const dir = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
      fs.writeFileSync(path.join(dir, 'PonteDolceCaffe.cmd'), `@echo off\r\nstart "" "${process.execPath}" --avvio\r\n`);
      log('Avvio automatico con Windows attivato');
      return json(res, 200, { ok: true });
    }
    json(res, 404, { ok: false });
  } catch (e) { log('Errore: ' + e.message); json(res, 500, { ok: false, errore: e.message }); }
});

function apriPagina() {
  const url = 'http://127.0.0.1:' + PORTA_PONTE;
  if (process.platform === 'win32') exec('start "" "' + url + '"');
}

server.on('error', e => {
  if (e.code === 'EADDRINUSE') { apriPagina(); setTimeout(() => process.exit(0), 500); }
  else { log('Errore avvio: ' + e.message); process.exit(1); }
});
server.listen(PORTA_PONTE, '127.0.0.1', () => {
  log('Ponte avviato (versione ' + VERSIONE + ')');
  if (!process.argv.includes('--avvio')) apriPagina();
  provaRegistratore().then(r => log(r.ok ? 'Registratore raggiungibile' : 'Registratore non raggiungibile: ' + r.errore));
});

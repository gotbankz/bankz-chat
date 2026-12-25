// BankzClient chat server. Speaks the protocol in KC_001 (chat) and KC_002 (client badge).
const http = require('http');
const { WebSocketServer } = require('ws');

const SECRET = process.env.CHAT_SECRET || '';
const history = [];
const nameOk = n => typeof n === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(n);
const server = http.createServer((req, res) => res.end('ok'));
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const all = () => [...wss.clients];
const chatters = () => all().filter(c => c.chatName);
const online = () => chatters().map(c => c.chatName);
const badges = () => new Set(all().filter(c => c.badge).map(c => c.badge.toLowerCase()));

wss.on('connection', ws => {
  if (wss.clients.size > 200) return ws.close();
  let windowStart = 0, count = 0;
  ws.on('error', () => {});
  ws.on('close', () => {
    if (ws.chatName) chatters().forEach(c => send(c, { type: 'presence', users: online() }));
  });
  ws.on('message', data => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const now = Date.now();
    if (now - windowStart > 10000) { windowStart = now; count = 0; }
    if (++count > 20) return send(ws, { type: 'error', reason: 'rate', id: m.id });

    if (m.type === 'hello' || m.type === 'presence') {
      if (SECRET && m.secret !== SECRET) { send(ws, { type: 'error', reason: 'secret' }); return ws.close(); }
      ws.allowed = true;
    }
    if (!ws.allowed) return send(ws, { type: 'error', reason: 'handshake' });

    if (m.type === 'hello' && !ws.chatName) {
      // Only the first letter is ever shown to others; the full name is not kept.
      const base = nameOk(m.name) ? m.name[0].toUpperCase() : 'P';
      let name = base;
      for (let i = 2; online().includes(name); i++) name = base + i;
      ws.chatName = name;
      send(ws, { type: 'welcome', you: name, users: online(), history });
      chatters().forEach(c => send(c, { type: 'presence', users: online() }));
    } else if (m.type === 'presence' || m.type === 'register') {
      ws.badge = m.register === true && nameOk(m.name) ? m.name : null;
      send(ws, { type: 'ready', registered: !!ws.badge });
    } else if (m.type === 'query' && Array.isArray(m.names)) {
      const known = badges();
      send(ws, { type: 'users', id: m.id, users: m.names.slice(0, 300).filter(n => nameOk(n) && known.has(n.toLowerCase())) });
    } else if ((m.type === 'msg' || m.type === 'dm') && ws.chatName && typeof m.text === 'string' && m.text.trim()) {
      const text = m.text.trim().slice(0, 280);
      if (m.type === 'msg') {
        const out = { type: 'msg', name: ws.chatName, text, ts: now };
        history.push(out);
        if (history.length > 50) history.shift();
        chatters().forEach(c => send(c, out));
      } else {
        const out = { type: 'dm', from: ws.chatName, to: m.to, text, ts: now };
        const target = chatters().find(c => c.chatName === m.to);
        if (target && target !== ws) { send(target, out); send(ws, out); }
      }
    }
  });
});

server.listen(process.env.PORT || 10000);

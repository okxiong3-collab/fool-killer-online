// 部署连通性验收：主持人建房 + 玩家入座 + 公屏接入 + 身份裁剪检查
const WebSocket = require('ws');
const BASE = process.argv[2] || 'https://fool-killer-online-production.up.railway.app';
const WSURL = BASE.replace(/^http/, 'ws') + '/ws';

const results = [];
const ok = (n, d) => results.push(['PASS', n, d]);
const warn = (n, d) => results.push(['WARN', n, d]);
const fail = (n, d) => results.push(['FAIL', n, d]);

function open(label) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WSURL);
    const t = setTimeout(() => reject(new Error(label + ' 连接超时')), 20000);
    ws.on('open', () => { clearTimeout(t); resolve(ws); });
    ws.on('error', (e) => { clearTimeout(t); reject(new Error(label + ' 错误: ' + e.message)); });
  });
}
const send = (ws, obj) => ws.send(JSON.stringify(obj));

// 缓冲该连接上的所有消息，避免竞态丢失
function collector(ws) {
  const states = [];
  ws.all = [];
  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(raw.toString());
      ws.all.push(m);
      if (m.type === 'state') states.push(m.state);
    } catch {}
  });
  return states;
}
const waitMsg = (ws, type, ms = 12000) => waitFor([ws], () => null, 0).then(() => new Promise((resolve) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    const hit = ws.all.find(m => m.type === type);
    if (hit) { clearInterval(iv); resolve(hit); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); resolve(null); }
  }, 100);
}));
const waitFor = (arr, pred, ms = 8000) => new Promise((resolve) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    const hit = arr.find(pred);
    if (hit) { clearInterval(iv); resolve(hit); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); resolve(null); }
  }, 100);
});

(async () => {
  console.log('目标: ' + WSURL + '\n');
  let host, player, screen, code;
  try {
    host = await open('主持人');
    ok('WebSocket 握手（主持人）');
    const hostStates = collector(host);
    send(host, { type: 'create_room' });
    const joinedMsg = await waitMsg(host, 'joined');
    if (!joinedMsg) throw new Error('建房回执超时');
    code = joinedMsg.roomCode;
    ok('主持人建房', '房号=' + code + ' hostToken=' + (joinedMsg.hostToken ? '已下发' : '缺失'));

    player = await open('玩家');
    ok('WebSocket 握手（玩家）');
    const pStates = collector(player);
    send(player, { type: 'join_player', roomCode: code, name: '玩家甲' });
    const pJoined = await waitMsg(player, 'joined');
    if (!pJoined) throw new Error('玩家入座回执超时，实际收到: ' + JSON.stringify(player.all.map(m=>m.type)));
    ok('玩家入座', 'playerId=' + pJoined.playerId);

    screen = await open('公屏');
    const sStates = collector(screen);
    send(screen, { type: 'join_screen', roomCode: code });
    const sJoined = await waitMsg(screen, 'joined');
    if (!sJoined) throw new Error('公屏接入超时');
    ok('公屏接入');

    const ps = await waitFor(pStates, (s) => s && s.players && s.players.length >= 1);
    const ss = await waitFor(sStates, (s) => s && s.players && s.players.length >= 1);
    const hs = await waitFor(hostStates, (s) => s && s.players && s.players.length >= 1);
    if (!ps || !ss || !hs) fail('三端状态广播', '玩家/公屏/主持人 至少一端未收到 state');
    else ok('三端状态广播', `players=${hs.players.length}`);

    // 身份裁剪：setup 阶段玩家不该看到别人身份，公屏永远看不到
    if (ps) {
      const myId = ps.you && ps.you.id;
      const otherRoles = ps.players.filter(p => p.id !== myId && p.role !== null && p.role !== undefined);
      if (otherRoles.length === 0) ok('玩家端无他人身份泄漏', '所有他人 role 均为 null');
      else fail('玩家端无他人身份泄漏', '泄漏: ' + JSON.stringify(otherRoles.map(p => ({ seat: p.seat, role: p.role }))));
      if (ps.you && ps.you.role === null) ok('setup 阶段本人身份未泄露', 'you.role=null');
      else warn('setup 阶段本人身份未泄露', 'you.role=' + (ps.you && ps.you.role));
      if (!ps.cipher) ok('玩家端未收到暗号', 'cipher 缺失（符合预期）');
      else fail('玩家端未收到暗号', 'setup 阶段泄露了 cipher');
    }
    if (ss) {
      const leaked = ss.players.filter(p => p.role !== null && p.role !== undefined);
      if (leaked.length === 0) ok('公屏端无身份泄漏', '所有 role 均为 null');
      else fail('公屏端无身份泄漏', '泄漏: ' + JSON.stringify(leaked.map(p => ({ seat: p.seat, role: p.role }))));
      if (ss.killChain && ss.killChain.length) fail('公屏端无击杀链', '收到 killChain');
      else ok('公屏端无击杀链', 'killChain 为空');
    }
    if (hs) {
      if (hs.you && hs.you.type === 'host') ok('主持人身份正确', 'you.type=host');
      else fail('主持人身份正确', JSON.stringify(hs.you));
      if (hs.cipher) ok('主持人收到暗号', 'cipher 已下发');
      else fail('主持人收到暗号', 'cipher 缺失');
    }

    // 断线重连（玩家需带 playerId + playerToken 凭证）
    const pid = pJoined.playerId;
    const ptok = pJoined.playerToken;
    player.close();
    await new Promise(r => setTimeout(r, 500));
    const re = await open('玩家重连');
    const rStates = collector(re);
    send(re, { type: 'join_player', roomCode: code, name: '玩家甲', playerId: pid, playerToken: ptok });
    const rJoined = await waitMsg(re, 'joined');
    if (!rJoined) throw new Error('重连回执超时，实际收到: ' + JSON.stringify(re.all.map(m=>m.type)));
    if (rJoined.playerId === pid) ok('玩家断线重连回座', 'playerId 一致');
    else fail('玩家断线重连回座', `playerId 不一致 ${rJoined.playerId} != ${pid}`);
    re.close();

    host.close(); screen.close();
  } catch (e) {
    fail('流程中断', e.message);
    try { host && host.close(); player && player.close(); screen && screen.close(); } catch {}
  }

  console.log('--- 验收结果 ---');
  for (const [s, n, d] of results) console.log(`[${s}] ${n}${d ? ' — ' + d : ''}`);
  const f = results.filter(r => r[0] === 'FAIL').length;
  const w = results.filter(r => r[0] === 'WARN').length;
  console.log(`\n通过 ${results.filter(r => r[0] === 'PASS').length} / 失败 ${f} / 警告 ${w}`);
  process.exit(f ? 1 : 0);
})();

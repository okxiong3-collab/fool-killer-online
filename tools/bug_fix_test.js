// 缺陷修复回归验证：每个用例对应一个已修复的真实缺陷
const WebSocket = require('ws');
const PORT = process.env.TEST_PORT || 3302;
const WSURL = `ws://127.0.0.1:${PORT}/ws`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const pass = (n, d) => results.push(['PASS', n, d]);
const fail = (n, d) => results.push(['FAIL', n, d]);

function conn() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WSURL);
    const st = { msgs: [], errors: [] };
    ws.on('open', () => resolve({
      ws, st,
      send: (t, p = {}) => ws.send(JSON.stringify({ type: t, ...p })),
      last: () => { const s = st.msgs.filter((m) => m.type === 'state'); return s.length ? s[s.length - 1].state : null; },
      joined: () => st.msgs.find((m) => m.type === 'joined')
    }));
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      st.msgs.push(m);
      if (m.type === 'error') st.errors.push(m.message);
    });
  });
}

async function setup(n = 6) {
  const h = await conn();
  h.send('create_room');
  await sleep(150);
  const code = h.joined().roomCode;
  const ps = [];
  for (let i = 0; i < n; i++) {
    const p = await conn();
    p.send('join_player', { roomCode: code, name: 'P' + (i + 1) });
    await sleep(60);
    ps.push(p);
  }
  await sleep(200);
  return { h, ps, code };
}
const closeAll = (h, ps) => { try { h.ws.close(); } catch {} ps.forEach((p) => { try { p.ws.close(); } catch {} }); };

(async () => {
  // ===== 缺陷 1：setup 阶段泄露本人角色 =====
  {
    const { h, ps } = await setup(6);
    const s = ps[0].last();
    const pid = ps[0].joined().playerId;
    const me = s.players.find((p) => p.id === pid);
    if (me && me.role) fail('缺陷1 setup 阶段不泄露本人角色', 'role=' + me.role);
    else pass('缺陷1 setup 阶段不泄露本人角色', 'role=null');
    closeAll(h, ps);
  }

  // ===== 缺陷 2：仅凭 playerId 冒名顶替 =====
  {
    const { h, ps, code } = await setup(6);
    h.send('deal'); await sleep(250);
    const s0 = h.last();
    const boss = s0.players.find((p) => p.role === 'boss');
    const intruder = await conn();
    intruder.send('join_player', { roomCode: code, playerId: boss.id, name: '冒充' });
    await sleep(350);
    const is = intruder.last();
    const gotBoss = is && is.you && is.you.role === 'boss';
    const renamed = is && (is.players.find((p) => p.id === boss.id) || {}).name === '冒充';
    if (gotBoss || renamed) fail('缺陷2 无法凭 playerId 冒名顶替', `你=${JSON.stringify(is && is.you)}`);
    else pass('缺陷2 无法凭 playerId 冒名顶替', intruder.st.errors[0] || '已拒绝');
    closeAll(h, ps); try { intruder.ws.close(); } catch {}
  }

  // ===== 缺陷 2b：带正确凭证仍可正常重连 =====
  {
    const { h, ps } = await setup(6);
    const p0 = ps[0];
    const tok = p0.joined().playerToken;
    const pid = p0.joined().playerId;
    p0.ws.close();
    await sleep(200);
    const again = await conn();
    again.send('join_player', { roomCode: h.joined().roomCode, playerId: pid, playerToken: tok, name: 'P1' });
    await sleep(350);
    const s = again.last();
    if (s && s.you && s.you.id === pid) pass('缺陷2b 带凭证重连正常', 'playerId 一致');
    else fail('缺陷2b 带凭证重连正常', JSON.stringify(s && s.you));
    closeAll(h, ps); try { again.ws.close(); } catch {}
  }

  // ===== 缺陷 3：被踢玩家仍留在房间 =====
  {
    const { h, ps } = await setup(6);
    const victim = ps[5];
    const vid = victim.joined().playerId;
    const statesBefore = victim.st.msgs.filter((m) => m.type === 'state').length;
    h.send('kick_player', { playerId: vid }); await sleep(400);
    const kickedMsg = victim.st.msgs.find((m) => m.type === 'kicked');
    const connClosed = victim.ws.readyState === 3;
    const statesAfter = victim.st.msgs.filter((m) => m.type === 'state').length;
    // 判定标准：连接已断开 + 收到 kicked 通知 + 踢出后不再收到新状态
    await sleep(600);
    const statesLater = victim.st.msgs.filter((m) => m.type === 'state').length;
    const noMorePush = statesLater === statesAfter;
    if (kickedMsg && connClosed && noMorePush) pass('缺陷3 被踢玩家不再留在房间', `kicked 已送达，连接断开，踢出后无新推送`);
    else fail('缺陷3 被踢玩家不再留在房间', `kicked=${!!kickedMsg} closed=${connClosed} 停止推送=${noMorePush} 新增state=${statesLater - statesAfter}`);
    closeAll(h, ps);
  }

  // ===== 缺陷 4：关闭你画我猜后仍可驱动 =====
  {
    const { h, ps } = await setup(6);
    h.send('update_config', { modes: { charades: false } }); await sleep(100);
    h.send('deal'); await sleep(250);
    h.send('set_phase', { phase: 'discuss' }); await sleep(150);
    h.send('charades_pick'); await sleep(300);
    const s = h.last();
    if (s.charadesActor) fail('缺陷4 关闭你画我猜后无法抽人', JSON.stringify(s.charadesActor));
    else pass('缺陷4 关闭你画我猜后无法抽人', h.st.errors[0] || '已拒绝');
    closeAll(h, ps);
  }

  // ===== 缺陷 5：单回合多次开枪耗尽子弹 =====
  {
    const { h, ps } = await setup(6);
    h.send('deal'); await sleep(250);
    const s0 = h.last();
    const goods = s0.players.filter((p) => p.role === 'good');
    h.send('set_phase', { phase: 'kill' }); await sleep(150);
    for (let i = 0; i < 5; i++) { h.send('host_kill', { targetId: goods[i % goods.length].id }); await sleep(150); }
    const a = h.last();
    if (a.bullets < s0.bullets - 1) fail('缺陷5 单回合只能开枪一次', `子弹 ${s0.bullets}→${a.bullets}`);
    else pass('缺陷5 单回合只能开枪一次', `子弹 ${s0.bullets}→${a.bullets}，后续请求被拒`);
    closeAll(h, ps);
  }

  // ===== 缺陷 5b：非 kill 阶段 host_kill 无效 =====
  {
    const { h, ps } = await setup(6);
    h.send('deal'); await sleep(250);
    const s0 = h.last();
    const good = s0.players.find((p) => p.role === 'good');
    h.send('set_phase', { phase: 'discuss' }); await sleep(200);
    const b = h.last();
    h.send('host_kill', { targetId: good.id }); await sleep(300);
    const a = h.last();
    if (a.bullets !== b.bullets || a.phase !== b.phase) fail('缺陷5b 非击杀阶段无法强制击杀', `子弹 ${b.bullets}→${a.bullets} 阶段 ${b.phase}→${a.phase}`);
    else pass('缺陷5b 非击杀阶段无法强制击杀', '子弹与阶段均未变化');
    closeAll(h, ps);
  }

  // ===== 缺陷 5c：正常 kill 阶段仍可正常开枪 =====
  {
    const { h, ps } = await setup(6);
    h.send('deal'); await sleep(250);
    const s0 = h.last();
    const good = s0.players.find((p) => p.role === 'good');
    h.send('set_phase', { phase: 'kill' }); await sleep(150);
    h.send('host_kill', { targetId: good.id }); await sleep(300);
    const a = h.last();
    const dead = !a.players.find((p) => p.id === good.id).alive;
    if (a.bullets === s0.bullets - 1) pass('缺陷5c 击杀窗口内正常开枪', `子弹 ${s0.bullets}→${a.bullets} 目标出局=${dead}`);
    else fail('缺陷5c 击杀窗口内正常开枪', `子弹 ${s0.bullets}→${a.bullets}`);
    closeAll(h, ps);
  }

  // ===== 回归：原有功能未被破坏 =====
  {
    const { h, ps } = await setup(6);
    h.send('deal'); await sleep(300);
    const s0 = h.last();
    const roles = s0.players.map((p) => p.role);
    if (s0.phase === 'intro' && roles.filter((r) => r === 'boss').length === 1 && roles.filter((r) => r === 'good').length === 4) pass('回归 发牌与角色分配', '1老板/1杀手/4好人');
    else fail('回归 发牌与角色分配', JSON.stringify(roles));

    const boss = ps.find((p) => s0.players.find((x) => x.id === p.joined().playerId).role === 'boss');
    h.send('set_phase', { phase: 'vote' }); await sleep(200);
    for (const p of ps) { if (p !== boss) { p.send('vote_action', { targetId: boss.joined().playerId }); await sleep(30); } }
    await sleep(250);
    h.send('tally_votes'); await sleep(300);
    const fin = h.last();
    if (fin.phase === 'settlement' && fin.winner === 'good') pass('回归 公投投出老板判好人胜');
    else fail('回归 公投投出老板判好人胜', `phase=${fin.phase} winner=${fin.winner}`);

    const ps2 = ps[0].last();
    const vis = ps2.players.filter((p) => p.role).length;
    if (vis === 6) pass('回归 结算后玩家可见全部身份', vis + '/6');
    else fail('回归 结算后玩家可见全部身份', vis + '/6');
    closeAll(h, ps);
  }

  // ===== 回归：对局中玩家可见自己身份 =====
  {
    const { h, ps } = await setup(6);
    h.send('deal'); await sleep(300);
    const s = ps[0].last();
    const pid = ps[0].joined().playerId;
    const me = s.players.find((p) => p.id === pid);
    if (me && me.role) pass('回归 对局中玩家可见自己身份', 'role=' + me.role);
    else fail('回归 对局中玩家可见自己身份', 'role=' + (me && me.role));
    closeAll(h, ps);
  }

  console.log('\n============ 修复回归结果 ============\n');
  let f = 0;
  for (const [s, n, d] of results) {
    if (s === 'FAIL') f++;
    console.log(`[${s}] ${n}${d ? ' — ' + d : ''}`);
  }
  console.log(`\n共 ${results.length} 项，失败 ${f} 项`);
  process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

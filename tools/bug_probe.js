// 《笨蛋杀手》服务端缺陷探针 —— 通过真实 WebSocket 协议驱动，尝试触发异常与规则漏洞
const WebSocket = require('ws');
const http = require('http');

const PORT = process.env.TEST_PORT || 3300;
const BASE = `http://127.0.0.1:${PORT}`;
const WSURL = `ws://127.0.0.1:${PORT}/ws`;

const results = [];
const ok = (n, d) => results.push(['PASS', n, d]);
const bug = (n, d) => results.push(['BUG', n, d]);
const note = (n, d) => results.push(['INFO', n, d]);

// ---------- 连接辅助 ----------
class Client {
  constructor(label) {
    this.label = label;
    this.msgs = [];
    this.errors = [];
    this.last = null;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(WSURL);
      this.ws = ws;
      ws.on('open', () => resolve(this));
      ws.on('error', (e) => reject(new Error(this.label + ': ' + e.message)));
      ws.on('message', (raw) => {
        let m; try { m = JSON.parse(raw.toString()); } catch { return; }
        this.msgs.push(m);
        this.last = m;
        if (m.type === 'error') this.errors.push(m.message);
      });
    });
  }
  send(type, payload = {}) { this.ws.send(JSON.stringify({ type, ...payload })); }
  async waitFor(type, ms = 5000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = this.msgs.find((m) => m.type === type);
      if (hit) return hit;
      await sleep(40);
    }
    return null;
  }
  async waitState(pred, ms = 5000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const s = this.msgs.filter((m) => m.type === 'state').map((m) => m.state).reverse().find(pred);
      if (s) return s;
      await sleep(40);
    }
    return null;
  }
  get state() {
    const ss = this.msgs.filter((m) => m.type === 'state').map((m) => m.state);
    return ss.length ? ss[ss.length - 1] : null;
  }
  clear() { this.msgs = []; this.errors = []; }
  close() { try { this.ws.close(); } catch {} }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeRoom(nPlayers = 6, opts = {}) {
  const host = new Client('host'); await host.connect();
  host.send('create_room');
  const joined = await host.waitFor('joined');
  const code = joined.roomCode;
  const players = [];
  for (let i = 0; i < nPlayers; i++) {
    const p = new Client('p' + i); await p.connect();
    p.send('join_player', { roomCode: code, name: '玩家' + (i + 1) });
    const j = await p.waitFor('joined');
    p.pid = j.playerId;
    p.seat = i + 1;
    players.push(p);
  }
  await sleep(150);
  return { host, players, code };
}

// 从主持人视角读取身份
async function hostView(host) {
  const s = host.state;
  return s ? s.players : [];
}
function roleOf(hostState, pid) {
  const p = hostState.players.find((x) => x.id === pid);
  return p ? p.role : null;
}

// ============================================================
(async () => {
  console.log('探针目标: ' + BASE + '\n');

  // ---------- 测试 1：完整对局 —— 6 人，公投投出老板 ----------
  {
    const { host, players, code } = await makeRoom(6);
    host.send('deal');
    await sleep(300);
    const s0 = host.state;
    if (!s0 || s0.phase !== 'intro') { bug('发牌后进入 intro 阶段', '实际 phase=' + (s0 && s0.phase)); }
    else ok('发牌后进入 intro 阶段');

    const roles = {};
    for (const p of players) roles[p.pid] = roleOf(s0, p.pid);
    const boss = players.find((p) => roles[p.pid] === 'boss');
    const killer = players.find((p) => roles[p.pid] === 'killer');
    if (!boss || !killer) bug('角色分配', JSON.stringify(roles));
    else ok('角色分配', `1老板 / ${Object.values(roles).filter(r=>r==='killer').length}杀手 / ${Object.values(roles).filter(r=>r==='good').length}好人`);

    // 走完 intro
    for (let i = 0; i < 4; i++) { host.send('next_intro'); await sleep(60); }
    host.send('set_phase', { phase: 'discuss' });
    await sleep(150);

    // 存活好人投票给老板
    host.send('set_phase', { phase: 'vote' });
    await sleep(200);
    for (const p of players) {
      if (p.seat === boss.seat) continue;
      p.send('vote_action', { targetId: boss.pid });
      await sleep(30);
    }
    await sleep(250);
    host.send('tally_votes');
    await sleep(300);
    const fin = host.state;
    if (fin.phase === 'settlement' && fin.winner === 'good') ok('公投投出老板 → 好人胜');
    else bug('公投投出老板 → 好人胜', `phase=${fin.phase} winner=${fin.winner} reason=${fin.winReason}`);

    // 结算后全员应可见身份
    const pState = players[0].state;
    const visible = pState.players.filter((x) => x.role).length;
    if (visible === 6) ok('结算后玩家可见全部身份', visible + '/6');
    else bug('结算后玩家可见全部身份', visible + '/6');

    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 2：杀手能否击杀老板 / 老板被击杀后是否判胜 ----------
  {
    const { host, players, code } = await makeRoom(6);
    host.send('deal'); await sleep(300);
    const s0 = host.state;
    const roles = {}; for (const p of players) roles[p.pid] = roleOf(s0, p.pid);
    const boss = players.find((p) => roles[p.pid] === 'boss');
    const killer = players.find((p) => roles[p.pid] === 'killer');
    host.send('set_phase', { phase: 'kill' }); await sleep(200);
    killer.send('kill_action', { targetId: boss.pid }); await sleep(300);
    const after = host.state;
    const bossAlive = after.players.find((x) => x.id === boss.pid).alive;
    if (!bossAlive) {
      const stillPlaying = after.phase !== 'settlement' && !after.winner;
      if (stillPlaying) bug('杀手击杀老板后游戏未判胜', `phase=${after.phase} winner=${after.winner} —— 老板已死但对局继续，场上无老板`);
      else ok('杀手击杀老板后游戏判胜', 'phase=' + after.phase + ' winner=' + after.winner);
    } else {
      ok('杀手无法击杀老板（服务端拦截）', '老板存活');
    }
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 3：主持人能否在非击杀阶段执行 host_kill ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(300);
    const s0 = host.state;
    const good = players.find((p) => roleOf(s0, p.pid) === 'good');
    host.send('set_phase', { phase: 'discuss' }); await sleep(200);
    const before = host.state;
    host.send('host_kill', { targetId: good.pid }); await sleep(300);
    const after = host.state;
    const killed = !after.players.find((x) => x.id === good.pid).alive;
    if (killed) {
      bug('主持人在 discuss 阶段可强制击杀', `phase 从 ${before.phase} 变为 ${after.phase}，好人被击杀，子弹 ${before.bullets}→${after.bullets}`);
    } else {
      ok('主持人在非击杀阶段无法强制击杀', 'phase=' + after.phase);
    }
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 4：setup 阶段（未发牌）主持人能否强制击杀 ----------
  {
    const { host, players } = await makeRoom(6);
    const good = players[0];
    host.send('host_kill', { targetId: good.pid }); await sleep(300);
    const after = host.state;
    const killed = !after.players.find((x) => x.id === good.pid).alive;
    if (killed) bug('未发牌即可强制击杀玩家', 'setup 阶段玩家被击杀');
    else ok('未发牌无法强制击杀玩家');
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 5：主持人连点 host_kill 能否在一回合内耗尽子弹 ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(300);
    const s0 = host.state;
    const goods = players.filter((p) => roleOf(s0, p.pid) === 'good');
    host.send('set_phase', { phase: 'kill' }); await sleep(150);
    for (let i = 0; i < 6; i++) {
      host.send('host_kill', { targetId: goods[i % goods.length].pid });
      await sleep(120);
    }
    const after = host.state;
    if (after.bullets === 0) bug('单回合内子弹可被多次耗尽', `子弹 ${s0.bullets}→${after.bullets}，阶段=${after.phase}，胜方=${after.winner}`);
    else note('单回合子弹消耗', `子弹 ${s0.bullets}→${after.bullets}`);
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 6：平票 → 二次投票 → 再平票 ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(300);
    const s0 = host.state;
    const alive = players.filter((p) => roleOf(s0, p.pid) !== 'boss'); // 5 名非 boss
    host.send('set_phase', { phase: 'vote' }); await sleep(200);
    // 构造真正的 2:2 平票：A=alive[0], B=alive[1]
    // 投票者不能投自己，因此：A 得 alive[2]+alive[3] 两票，B 得 alive[4]+alive[0] 两票
    const byPid = {}; players.forEach((p) => { byPid[p.pid] = p; });
    const A = alive[0].pid, B = alive[1].pid;
    byPid[alive[2].pid].send('vote_action', { targetId: A }); await sleep(80);
    byPid[alive[3].pid].send('vote_action', { targetId: A }); await sleep(80);
    byPid[alive[4].pid].send('vote_action', { targetId: B }); await sleep(80);
    byPid[alive[0].pid].send('vote_action', { targetId: B }); await sleep(160);
    host.send('tally_votes'); await sleep(300);
    const rev = host.state;
    if (rev.revoteCandidates && rev.revoteCandidates.length === 2) ok('平票进入二次投票', '候选=' + rev.revoteCandidates.length + ' 票数=' + rev.votedCount);
    else bug('平票进入二次投票', 'revoteCandidates=' + JSON.stringify(rev.revoteCandidates) + ' 票数=' + rev.votedCount);
    // 二次投票仍平票
    byPid[alive[2].pid].send('vote_action', { targetId: A }); await sleep(80);
    byPid[alive[3].pid].send('vote_action', { targetId: A }); await sleep(80);
    byPid[alive[4].pid].send('vote_action', { targetId: B }); await sleep(80);
    byPid[alive[0].pid].send('vote_action', { targetId: B }); await sleep(160);
    host.send('tally_votes'); await sleep(300);
    const again = host.state;
    if (again.phase !== 'vote' || again.revoteCandidates) ok('二次平票后正常进入下一轮', 'phase=' + again.phase);
    else bug('二次平票后状态异常', JSON.stringify({ phase: again.phase, revote: again.revoteCandidates }));
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 7：出票数统计是否包含已死玩家 ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(300);
    const s0 = host.state;
    const goods = players.filter((p) => roleOf(s0, p.pid) === 'good');
    host.send('set_phase', { phase: 'kill' }); await sleep(150);
    host.send('host_kill', { targetId: goods[0].pid }); await sleep(250);
    host.send('set_phase', { phase: 'vote' }); await sleep(200);
    for (const p of players.slice(1)) { p.send('vote_action', { targetId: goods[1].pid }); await sleep(30); }
    await sleep(250);
    const st = host.state;
    const expected = players.length - 2; // 存活者减去死者
    if (st.votedCount > st.aliveCount) bug('votedCount 超过存活人数', `votedCount=${st.votedCount} aliveCount=${st.aliveCount}`);
    else ok('votedCount 未超过存活人数', `votedCount=${st.votedCount} aliveCount=${st.aliveCount}`);
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 8：玩家中途重连（带他人 playerId）能否夺取身份 ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(300);
    const s0 = host.state;
    const boss = players.find((p) => roleOf(s0, p.pid) === 'boss');
    const intruder = new Client('intruder'); await intruder.connect();
    intruder.send('join_player', { roomCode: (await host.waitFor('joined')).roomCode, playerId: boss.pid, name: '冒充者' });
    await sleep(300);
    const got = intruder.state;
    if (got && got.you && got.you.type === 'player' && got.you.id === boss.pid) {
      const renamed = got.players.find((x) => x.id === boss.pid);
      bug('可用他人 playerId 冒名顶替并改名', `冒充者获得老板座位 ${boss.seat}，昵称被改为「${renamed && renamed.name}」`);
    } else {
      ok('无法用他人 playerId 冒名顶替');
    }
    intruder.close(); host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 9：房间码碰撞是否会覆盖现有房间 ----------
  {
    const { host, players, code } = await makeRoom(6);
    // 连续建房，检查是否有房间被静默覆盖
    const codes = new Set();
    let dup = null;
    for (let i = 0; i < 40; i++) {
      const h = new Client('h' + i); await h.connect();
      h.send('create_room');
      const j = await h.waitFor('joined');
      if (codes.has(j.roomCode)) { dup = j.roomCode; break; }
      codes.add(j.roomCode);
      h.close();
    }
    if (dup) bug('房间码碰撞', '重复房号 ' + dup);
    else ok('40 次建房无房间码碰撞');
    // 原有房间是否仍可用
    const alive = await host.waitState((s) => s && s.roomCode === code, 2000);
    if (alive) ok('大量建房后原房间仍存活');
    else bug('大量建房后原房间消失', '房号 ' + code);
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 10：未发牌时玩家能否看到自己的身份 ----------
  {
    const { host, players } = await makeRoom(6);
    await sleep(200);
    const ps = players[0].state;
    const meInList = ps.players.find((x) => x.id === players[0].pid);
    if (meInList && meInList.role) bug('setup 阶段玩家列表泄露本人角色', 'role=' + meInList.role);
    else ok('setup 阶段玩家列表不泄露本人角色');
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 11：被踢玩家的连接是否仍留在房间 ----------
  {
    const { host, players } = await makeRoom(6);
    const victim = players[5];
    host.send('kick_player', { playerId: victim.pid }); await sleep(400);
    const vs = victim.state;
    const kickedMsg = victim.msgs.find((m) => m.type === 'kicked');
    const connClosed = victim.ws.readyState === 3;
    const statesAfter = victim.msgs.filter((m) => m.type === 'state').length;
    await sleep(500);
    const noMorePush = victim.msgs.filter((m) => m.type === 'state').length === statesAfter;
    if (!kickedMsg || !connClosed || !noMorePush) bug('被踢玩家仍留在房间并继续接收状态', `kicked=${!!kickedMsg} closed=${connClosed} 停止推送=${noMorePush}`);
    else ok('被踢玩家已断开且不再接收状态');
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 12：charades 关闭时是否仍可推进你画我猜 ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('update_config', { modes: { charades: false } });
    host.send('deal'); await sleep(300);
    host.send('set_phase', { phase: 'discuss' }); await sleep(150);
    host.send('charades_pick'); await sleep(250);
    const s = host.state;
    if (s.charadesActor) bug('关闭你画我猜模式后仍可抽人上台', 'actor=' + JSON.stringify(s.charadesActor));
    else ok('关闭你画我猜模式后无法抽人上台');
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 13：charades 结算是否与其它胜利条件冲突 ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(300);
    host.send('set_phase', { phase: 'discuss' }); await sleep(150);
    for (let i = 0; i < 5; i++) {
      host.send('charades_pick'); await sleep(150);
      host.send('charades_resolve', { success: true }); await sleep(200);
    }
    const s = host.state;
    if (s.phase === 'settlement' && s.winner === 'good') ok('你画我猜满 5 词判好人胜');
    else bug('你画我猜满 5 词判好人胜', `phase=${s.phase} winner=${s.winner} score=${s.charadesScore}`);
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 14：出界玩家能否继续投票 ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(300);
    const s0 = host.state;
    const boss = players.find((p) => roleOf(s0, p.pid) === 'boss');
    const good = players.find((p) => roleOf(s0, p.pid) === 'good');
    host.send('set_phase', { phase: 'vote' }); await sleep(200);
    // 所有好人都投 good，使 good 出局
    players.filter((p) => p.pid !== good.pid).forEach((p) => { p.send('vote_action', { targetId: good.pid }); });
    await sleep(300);
    host.send('tally_votes'); await sleep(300);
    const after = host.state;
    const goodDead = !after.players.find((x) => x.id === good.pid).alive;
    if (!goodDead) { note('出界玩家投票测试', '未能构造出局场景'); }
    else {
      good.clear();
      good.send('vote_action', { targetId: boss.pid }); await sleep(250);
      const err = good.errors.find((e) => e.includes('出局'));
      if (err) ok('出界玩家投票被拒绝', err);
      else bug('出界玩家投票未被拒绝', 'errors=' + JSON.stringify(good.errors));
    }
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 15：公屏是否泄露击杀链 / 投票历史 ----------
  {
    const { host, players, code } = await makeRoom(6);
    const screen = new Client('screen'); await screen.connect();
    screen.send('join_screen', { roomCode: code }); await sleep(200);
    host.send('deal'); await sleep(250);
    const s0 = host.state;
    const good = players.find((p) => roleOf(s0, p.pid) === 'good');
    host.send('set_phase', { phase: 'kill' }); await sleep(150);
    host.send('host_kill', { targetId: good.pid }); await sleep(250);
    const ss = screen.state;
    if (ss && ss.killChain && ss.killChain.length) bug('公屏泄露击杀链', JSON.stringify(ss.killChain));
    else ok('公屏未泄露击杀链');
    if (ss && ss.logs.some((l) => l.text && l.text.includes('相认动作'))) bug('公屏泄露相认动作', 'log 含相认动作');
    else ok('公屏未泄露相认动作');
    screen.close(); host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 16：房间里没有好人时能否开局 ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(250);
    const s0 = host.state;
    const goodCount = s0.players.filter((p) => p.role === 'good').length;
    if (goodCount >= 1) ok('发牌后存在好人', goodCount + ' 人');
    else bug('发牌后无好人');
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 17：玩家能否在游戏开始后加入 ----------
  {
    const { host, players, code } = await makeRoom(6);
    host.send('deal'); await sleep(250);
    const late = new Client('late'); await late.connect();
    late.send('join_player', { roomCode: code, name: '迟到者' });
    await sleep(250);
    const err = late.errors.find((e) => e.includes('无法中途加入'));
    if (err) ok('游戏中禁止新玩家加入', err);
    else bug('游戏中允许新玩家加入', 'errors=' + JSON.stringify(late.errors));
    late.close(); host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 18：重复投票是否覆盖（应可改票） ----------
  {
    const { host, players } = await makeRoom(6);
    host.send('deal'); await sleep(250);
    const s0 = host.state;
    const boss = players.find((p) => roleOf(s0, p.pid) === 'boss');
    const other = players.find((p) => roleOf(s0, p.pid) === 'good');
    host.send('set_phase', { phase: 'vote' }); await sleep(200);
    other.clear();
    other.send('vote_action', { targetId: boss.pid }); await sleep(150);
    other.send('vote_action', { targetId: other.pid === boss.pid ? good2(s0, players, other) : other.pid }); await sleep(200);
    const st = host.state;
    const mine = st.players.find((x) => x.id === other.pid);
    note('重复投票', '玩家当前投票对象由服务端管理，前端显示 myVote');
    host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 19：10 人满员 / 11 人 ----------
  {
    const { host, players, code } = await makeRoom(10);
    const extra = new Client('extra'); await extra.connect();
    extra.send('join_player', { roomCode: code, name: '第11人' });
    await sleep(250);
    const err = extra.errors.find((e) => e.includes('已满'));
    if (err) ok('房间上限 10 人生效', err);
    else bug('房间人数上限未生效', 'errors=' + JSON.stringify(extra.errors));
    extra.close(); host.close(); players.forEach((p) => p.close());
  }

  // ---------- 测试 20：主持人掉线后房间状态 ----------
  {
    const { host, players, code } = await makeRoom(6);
    host.send('deal'); await sleep(250);
    host.close(); await sleep(300);
    const s = players[0].state;
    if (s && s.roomCode === code) ok('主持人掉线后玩家端仍在房间', 'roomCode=' + code);
    else note('主持人掉线后玩家端状态', 'roomCode=' + (s && s.roomCode));
    players.forEach((p) => p.close());
  }

  // ---------- 输出 ----------
  console.log('\n================ 探针结果 ================\n');
  let bugs = 0;
  for (const [sev, name, detail] of results) {
    if (sev === 'BUG') bugs++;
    console.log(`[${sev}] ${name}${detail ? '\n        → ' + detail : ''}`);
  }
  console.log(`\n共 ${results.length} 项检查，发现缺陷 ${bugs} 项`);
  process.exit(0);
})().catch((e) => { console.error('探针崩溃:', e); process.exit(2); });

function good2(s0, players, other) {
  const g = players.find((p) => roleOf(s0, p.pid) === 'good' && p.pid !== other.pid);
  return g ? g.pid : null;
}

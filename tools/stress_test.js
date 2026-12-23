// 随机对局压力测试：连续跑 N 局随机操作，检查服务端不崩溃、状态始终自洽
const WebSocket = require('ws');
const PORT = process.env.TEST_PORT || 3305;
const WSURL = `ws://127.0.0.1:${PORT}/ws`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const HOST_ACTIONS = ['set_phase:discuss', 'set_phase:kill', 'set_phase:vote', 'tally_votes', 'skip_vote',
  'reroll_cipher', 'reroll_tasks', 'reroll_event', 'next_intro', 'switch_target', 'charades_pick',
  'charades_resolve:true', 'charades_resolve:false', 'charades_swap_word', 'charades_toggle_host_word',
  'roll_punishment', 'force_end:good', 'force_end:dark', 'host_kill', 'add_word', 'update_config'];

(async () => {
  const GAMES = Number(process.env.GAMES || 25);
  const problems = [];
  let totalTurns = 0;

  for (let g = 0; g < GAMES; g++) {
    const n = 6 + Math.floor(Math.random() * 5); // 6-10 人
    const h = await conn();
    h.send('create_room');
    await sleep(100);
    const code = h.joined().roomCode;
    const ps = [];
    for (let i = 0; i < n; i++) {
      const p = await conn();
      p.send('join_player', { roomCode: code, name: 'G' + g + 'P' + i });
      await sleep(30);
      ps.push(p);
    }
    await sleep(120);

    h.send('deal');
    await sleep(150);

    // 随机操作 40 次
    for (let turn = 0; turn < 40; turn++) {
      const act = HOST_ACTIONS[Math.floor(Math.random() * HOST_ACTIONS.length)];
      const [type, arg] = act.split(':');
      const st = h.last();
      const aliveIds = st ? st.players.filter((p) => p.alive).map((p) => p.id) : [];

      if (type === 'host_kill') {
        const goods = st ? st.players.filter((p) => p.alive && p.role === 'good') : [];
        if (!goods.length) { h.send('host_kill', { targetId: 'nope' }); }
        else h.send('host_kill', { targetId: goods[Math.floor(Math.random() * goods.length)].id });
      } else if (type === 'force_end') {
        h.send('force_end', { winner: arg });
      } else if (type === 'charades_resolve') {
        h.send('charades_resolve', { success: arg === 'true' });
      } else if (type === 'update_config') {
        h.send('update_config', { modes: { charades: Math.random() > 0.5 } });
      } else if (type === 'set_phase') {
        h.send('set_phase', { phase: arg });
      } else if (type === 'add_word') {
        h.send('add_word', { word: '词' + turn, decoy: '干扰' + turn });
      } else {
        h.send(type);
      }

      // 随机让一个玩家投票
      if (Math.random() > 0.5 && aliveIds.length > 1) {
        const p = ps[Math.floor(Math.random() * ps.length)];
        const target = aliveIds[Math.floor(Math.random() * aliveIds.length)];
        p.send('vote_action', { targetId: target });
      }
      totalTurns++;
      await sleep(35);
    }

    // 校验状态自洽
    const s = h.last();
    if (!s) { problems.push(`局 ${g}: 无状态`); }
    else {
      const alive = s.players.filter((p) => p.alive).length;
      if (s.aliveCount !== alive) problems.push(`局 ${g}: aliveCount=${s.aliveCount} 实际=${alive}`);
      if (s.votedCount > s.aliveCount) problems.push(`局 ${g}: votedCount=${s.votedCount} > aliveCount=${s.aliveCount}`);
      if (s.bullets < 0) problems.push(`局 ${g}: 子弹为负 ${s.bullets}`);
      if (s.bullets > s.maxBullets) problems.push(`局 ${g}: 子弹超上限 ${s.bullets}/${s.maxBullets}`);
      if (!['setup', 'intro', 'discuss', 'kill', 'vote', 'settlement'].includes(s.phase)) problems.push(`局 ${g}: 非法阶段 ${s.phase}`);
      // 玩家身份在 setup 阶段不得泄露
      if (s.phase === 'setup') {
        const leaked = s.players.filter((p) => p.role).length;
        if (leaked) problems.push(`局 ${g}: setup 阶段泄露身份 ${leaked} 个`);
      }
    }

    try { h.ws.close(); } catch {}
    ps.forEach((p) => { try { p.ws.close(); } catch {} });
    await sleep(30);
  }

  console.log(`\n===== 压力测试完成 =====`);
  console.log(`对局数: ${GAMES}，随机操作次数: ${totalTurns}`);
  console.log(`状态不自洽问题: ${problems.length}`);
  problems.slice(0, 20).forEach((p) => console.log('  ! ' + p));
  console.log(problems.length ? '\n发现问题' : '\n全部对局状态自洽，无崩溃');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error('崩溃:', e); process.exit(2); });

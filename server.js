const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const {
  CIPHERS,
  GOOD_TASKS,
  ROUND_EVENTS,
  MISS_LINES,
  BLUFF_HINTS,
  PUNISHMENTS,
  CHARADES_WORDS
} = require('./game_data');

const PORT = process.env.PORT || 3000;

// build-identity: fool-killer-online/2026-12-23T13:20Z/okxiong3-collab
// -*- signature: 4f7a1c93b8e25d06a91c73e5fb24d8c1 -*-

const INTRO_STEPS = [
  { id: 0, title: '全员闭眼', desc: '主持人宣布「全体闭眼」，等待所有人闭眼准备。' },
  { id: 1, title: '老板睁眼', desc: '老板睁眼查看自己的杀手名单和本轮击杀目标。' },
  { id: 2, title: '杀手睁眼', desc: '杀手睁眼认出老板（双杀局杀手互相确认）。' },
  { id: 3, title: '下发相认动作', desc: '系统已生成本局相认动作，仅发给老板与杀手端。' },
  { id: 4, title: '全员睁眼', desc: '全员闭眼复位后一起睁眼，正式进入自由讨论。' }
];

const ROLE_LABELS = { boss: '老板', killer: '杀手', good: '好人' };

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

/** @type {Map<string, any>} */
const rooms = new Map();

function uid(len = 12) {
  return crypto.randomBytes(len).toString('hex').slice(0, len);
}

function makeRoomCode() {
  for (let i = 0; i < 100; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return String(Math.floor(10000 + Math.random() * 90000));
}

function randomFrom(list, exclude) {
  const pool = exclude ? list.filter((x) => x !== exclude) : list;
  const arr = pool.length ? pool : list;
  return arr[Math.floor(Math.random() * arr.length)];
}

function nowTime() {
  return new Date().toTimeString().slice(0, 5);
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function clampInt(val, min, max) {
  const n = parseInt(val, 10);
  if (Number.isNaN(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function createRoom(options = {}) {
  const code = makeRoomCode();
  const room = {
    code,
    hostToken: uid(16),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    targetCount: clampInt(options.targetCount || 6, 6, 10),
    revealOnVoteOut: options.revealOnVoteOut !== false,
    tiePolicy: options.tiePolicy === 'skip' ? 'skip' : 'revote',
    endOnZeroBullets: options.endOnZeroBullets !== false,

    modes: {
      events: true,
      missLines: true,
      bluffHints: true,
      awards: true,
      punishment: true,
      charades: true
    },

    phase: 'setup', // setup | intro | discuss | kill | vote | settlement
    round: 1,
    introStep: 0,
    cipher: randomFrom(CIPHERS),
    paused: false,

    players: [],
    currentTargetId: null,
    bullets: 4,
    maxBullets: 4,
    killedGoodCount: 0,
    killUsedThisRound: false,

    // 好人任务（老板、杀手永远不派发）
    goodTasks: {}, // playerId -> { text, done }
    taskDoneCounts: {}, // playerId -> count

    // 欢乐扩展状态
    currentEvent: null,
    currentPunishment: null,
    missCounts: {},

    // 你画我猜状态
    charadesBank: CHARADES_WORDS.slice(),
    charadesGoal: 5,
    charadesScore: 0,
    charadesActorId: null,
    charadesCurrentWord: null,
    charadesUsedWords: [],
    charadesRevealToHost: false,
    charadesHistory: [],

    votes: {},
    revoteCandidates: null,
    voteRoundCount: 1,

    announcement: '房间已创建！请玩家扫码或输入房间号加入。',
    winner: null,
    winReason: '',
    logs: [],
    killChain: [],
    voteHistory: [],
    clients: new Set()
  };
  rooms.set(code, room);
  addLog(room, '建房', 'badge-cyan', `主持人创建了房间 ${code}。`, true);
  return room;
}

function addLog(room, tag, tagCls, text, isPublic = true) {
  room.logs.unshift({
    id: uid(8),
    time: nowTime(),
    tag,
    tagCls,
    text,
    public: isPublic
  });
  if (room.logs.length > 100) room.logs.length = 100;
}

function getPlayer(room, id) {
  return room.players.find((p) => p.id === id) || null;
}

function alivePlayers(room) {
  return room.players.filter((p) => p.alive);
}

function aliveGoodPlayers(room) {
  return room.players.filter((p) => p.alive && p.role === 'good');
}

function pickNextTarget(room) {
  const pool = aliveGoodPlayers(room);
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)].id;
}

function assignGoodTasks(room) {
  const next = {};
  const pool = shuffle(GOOD_TASKS);
  let i = 0;
  room.players.forEach((p) => {
    if (p.alive && p.role === 'good') {
      next[p.id] = { text: pool[i % pool.length], done: false };
      i += 1;
    }
  });
  room.goodTasks = next;
}

function pickCharadesWord(room) {
  const unused = room.charadesBank.filter((w) => !room.charadesUsedWords.includes(w.word));
  const pool = unused.length ? unused : room.charadesBank;
  if (!pool.length) return { word: '吃火锅', decoy: '喝热汤' };
  if (!unused.length) room.charadesUsedWords = [];
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  room.charadesUsedWords.push(chosen.word);
  return chosen;
}

function reindexSeats(room) {
  room.players.forEach((p, idx) => {
    p.seat = idx + 1;
  });
}

function getRoleConfig(count) {
  const killers = count >= 8 ? 2 : 1;
  const boss = 1;
  const good = Math.max(0, count - boss - killers);
  return { boss, killers, good };
}

function computeAwards(room) {
  if (!room.modes.awards || room.phase !== 'settlement') return [];
  const badges = [];
  const missEntries = Object.entries(room.missCounts).sort((a, b) => b[1] - a[1]);
  if (missEntries.length && missEntries[0][1] > 0) {
    const p = getPlayer(room, missEntries[0][0]);
    if (p) badges.push({ icon: '🎯', title: '人体描边大师', name: p.name, desc: `本局共打空 ${missEntries[0][1]} 枪` });
  } else if (room.winner === 'dark') {
    const boss = room.players.find((p) => p.role === 'boss');
    if (boss) badges.push({ icon: '👑', title: '最强指挥官', name: boss.name, desc: '一枪未空，配合默契带飞全场' });
  }
  const votedGood = room.players.find((p) => p.role === 'good' && p.eliminatedBy === 'vote');
  if (votedGood) badges.push({ icon: '🥔', title: '冤种好人', name: votedGood.name, desc: '替老板扛下了所有怀疑' });
  const taskEntries = Object.entries(room.taskDoneCounts).sort((a, b) => b[1] - a[1]);
  if (taskEntries.length && taskEntries[0][1] > 0) {
    const p = getPlayer(room, taskEntries[0][0]);
    if (p) badges.push({ icon: '🎭', title: '最佳影帝/影后', name: p.name, desc: `完成 ${taskEntries[0][1]} 个好人任务` });
  }
  return badges;
}

function buildStateFor(room, ws) {
  const clientRole = ws.clientRole || 'screen';
  const revealAll = clientRole === 'host' || room.phase === 'settlement';
  const me = clientRole === 'player' ? getPlayer(room, ws.playerId) : null;
  const actor = room.charadesActorId ? getPlayer(room, room.charadesActorId) : null;

  const base = {
    roomCode: room.code,
    targetCount: room.targetCount,
    revealOnVoteOut: room.revealOnVoteOut,
    tiePolicy: room.tiePolicy,
    endOnZeroBullets: room.endOnZeroBullets,
    modes: room.modes,
    phase: room.phase,
    round: room.round,
    introStep: room.introStep,
    introInfo: INTRO_STEPS[room.introStep] || INTRO_STEPS[0],
    paused: room.paused,
    bullets: room.bullets,
    maxBullets: room.maxBullets,
    killedGoodCount: room.killedGoodCount,
    aliveCount: alivePlayers(room).length,
    votedCount: Object.keys(room.votes).length,
    revoteCandidates: room.revoteCandidates,
    voteRoundCount: room.voteRoundCount,
    currentEvent: room.modes.events ? room.currentEvent : null,
    currentPunishment: room.modes.punishment ? room.currentPunishment : null,
    awards: computeAwards(room),
    charadesGoal: room.charadesGoal,
    charadesScore: room.charadesScore,
    charadesBankCount: room.charadesBank.length,
    charadesActor: actor ? { id: actor.id, seat: actor.seat, name: actor.name } : null,
    announcement: room.announcement,
    winner: room.winner,
    winReason: room.winReason,
    killChain: (room.phase === 'settlement' || clientRole === 'host') ? room.killChain : [],
    voteHistory: (room.phase === 'settlement' || clientRole === 'host') ? room.voteHistory : [],
    logs: clientRole === 'host' ? room.logs : room.logs.filter((l) => l.public),
    players: room.players.map((p) => {
      // 身份可见性：
      // - 主持人 / 结算阶段：全部可见
      // - setup（未发牌）阶段：任何角色都不可见
      // - 对局中：自己可见；老板可见杀手；杀手可见老板与杀手
      const showRole = room.phase === 'setup'
        ? false
        : revealAll
          || (me && me.id === p.id)
          || (me && me.role === 'boss' && p.role === 'killer')
          || (me && me.role === 'killer' && (p.role === 'boss' || p.role === 'killer'));
      return {
        id: p.id,
        seat: p.seat,
        name: p.name,
        alive: p.alive,
        online: !!p.online,
        eliminatedBy: p.eliminatedBy,
        eliminatedRound: p.eliminatedRound,
        role: showRole ? p.role : null,
        voteCount: (clientRole === 'host' || room.phase === 'settlement')
          ? Object.values(room.votes).filter((v) => v === p.id).length
          : null,
        task: (clientRole === 'host' && p.role === 'good' && room.goodTasks[p.id]) ? room.goodTasks[p.id] : null
      };
    })
  };

  if (clientRole === 'host') {
    base.you = { type: 'host' };
    base.cipher = room.cipher;
    base.currentTargetId = room.currentTargetId;
    base.charadesRevealToHost = room.charadesRevealToHost;
    if (room.charadesRevealToHost && room.charadesCurrentWord) {
      base.charadesHostWord = room.charadesCurrentWord;
    }
  } else if (clientRole === 'player' && me) {
    const canSeeCipher = room.phase !== 'setup' && (me.role === 'boss' || me.role === 'killer');
    base.you = {
      type: 'player',
      id: me.id,
      seat: me.seat,
      name: me.name,
      role: room.phase === 'setup' ? null : me.role,
      alive: me.alive,
      myVote: room.votes[me.id] || null,
      task: (room.phase !== 'setup' && me.alive && me.role === 'good') ? (room.goodTasks[me.id] || null) : null,
      bluffHint: (room.phase !== 'setup' && room.modes.bluffHints && (me.role === 'boss' || me.role === 'killer'))
        ? BLUFF_HINTS[(room.round + (me.role === 'killer' ? 1 : 0)) % BLUFF_HINTS.length]
        : null
    };
    if (canSeeCipher) base.cipher = room.cipher;
    if (room.phase !== 'setup' && me.role === 'boss') {
      base.currentTargetId = room.currentTargetId;
      base.killers = room.players.filter((p) => p.role === 'killer').map((p) => ({ id: p.id, seat: p.seat, name: p.name }));
    }
    if (room.phase !== 'setup' && me.role === 'killer') {
      const boss = room.players.find((p) => p.role === 'boss');
      base.boss = boss ? { id: boss.id, seat: boss.seat, name: boss.name } : null;
    }
    // 你画我猜词卡：仅当前上台者本人收到
    if (room.modes.charades && room.charadesActorId === me.id && room.charadesCurrentWord && room.phase === 'discuss') {
      base.charadesCard = me.role === 'good'
        ? { isReal: true, text: room.charadesCurrentWord.word }
        : { isReal: false, text: room.charadesCurrentWord.decoy };
    }
    if (room.phase === 'settlement') base.cipher = room.cipher;
  } else {
    base.you = { type: 'screen' };
    if (room.phase === 'settlement') base.cipher = room.cipher;
  }

  return base;
}

function send(ws, type, payload = {}) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

function broadcast(room) {
  room.updatedAt = Date.now();
  for (const ws of room.clients) {
    send(ws, 'state', { state: buildStateFor(room, ws) });
  }
}

function checkEndConditions(room) {
  if (room.killedGoodCount >= 3) {
    room.winner = 'dark';
    room.winReason = '杀手阵营成功击杀满 3 名好人！';
    room.phase = 'settlement';
    room.announcement = `结算：老板 + 杀手阵营获胜！（${room.winReason}）`;
    addLog(room, '结算', 'badge-rose', room.announcement, true);
    return true;
  }
  if (room.bullets <= 0 && room.endOnZeroBullets) {
    room.winner = 'dark';
    room.winReason = '子弹已耗尽，好人未能在之前揪出老板。';
    room.phase = 'settlement';
    room.announcement = `结算：老板 + 杀手阵营获胜！（${room.winReason}）`;
    addLog(room, '结算', 'badge-rose', room.announcement, true);
    return true;
  }
  if (aliveGoodPlayers(room).length === 0) {
    room.winner = 'dark';
    room.winReason = '场上好人已全部出局。';
    room.phase = 'settlement';
    room.announcement = `结算：老板 + 杀手阵营获胜！（${room.winReason}）`;
    addLog(room, '结算', 'badge-rose', room.announcement, true);
    return true;
  }
  return false;
}

function executeKill(room, killer, targetId, forceResult = 'auto') {
  if (room.bullets <= 0) return { error: '没有剩余子弹了' };
  const target = getPlayer(room, targetId);
  if (!target || !target.alive) return { error: '请选择存活目标' };
  // 击杀目标必须是好人；老板/杀手不可被击杀
  if (target.role !== 'good') return { error: '只能击杀好人' };

  const assigned = getPlayer(room, room.currentTargetId);
  const isHit = forceResult === 'hit'
    ? true
    : forceResult === 'miss'
      ? false
      : (target.id === room.currentTargetId);

  room.bullets = Math.max(0, room.bullets - 1);

  if (isHit) {
    target.alive = false;
    target.eliminatedBy = 'kill';
    target.eliminatedRound = room.round;
    if (target.role === 'good') room.killedGoodCount += 1;

    room.killChain.push({
      round: room.round,
      killerName: killer ? killer.name : '杀手',
      targetName: target.name,
      assignedName: assigned ? assigned.name : '-',
      success: true,
      bulletLeft: room.bullets
    });
    room.announcement = `「${target.name}，走你！」击杀成功，${target.seat}号 ${target.name} 出局！（余弹 ${room.bullets} 发）`;
    addLog(room, '击杀', 'badge-rose', `第${room.round}轮：${target.seat}号 ${target.name} 被击杀出局，余弹 ${room.bullets} 发。`, true);
    room.currentTargetId = pickNextTarget(room);
  } else {
    if (killer && killer.id) {
      room.missCounts[killer.id] = (room.missCounts[killer.id] || 0) + 1;
    }
    const line = room.modes.missLines ? ` 杀手台词：「${randomFrom(MISS_LINES)}」` : '';
    room.killChain.push({
      round: room.round,
      killerName: killer ? killer.name : '杀手',
      targetName: target.name,
      assignedName: assigned ? assigned.name : '-',
      success: false,
      bulletLeft: room.bullets
    });
    room.announcement = `击杀失败！消耗 1 发子弹，本轮无人出局。（余弹 ${room.bullets} 发）${line}`;
    addLog(room, '空枪', 'badge-amber', `第${room.round}轮：杀手报错目标（${target.name}），消耗1发子弹，无人出局。`, true);
  }

  if (!checkEndConditions(room)) {
    room.phase = 'vote';
    room.votes = {};
    room.revoteCandidates = null;
    room.voteRoundCount = 1;
    room.killUsedThisRound = true;
  }
  return { ok: true };
}

function nextRoundDiscuss(room) {
  room.round += 1;
  room.phase = 'discuss';
  room.votes = {};
  room.revoteCandidates = null;
  room.voteRoundCount = 1;
  room.killUsedThisRound = false;
  room.currentTargetId = pickNextTarget(room);
  room.charadesActorId = null;
  room.charadesCurrentWord = null;
  room.charadesRevealToHost = false;
  assignGoodTasks(room);
  room.currentEvent = room.modes.events ? randomFrom(ROUND_EVENTS) : null;
  room.announcement = `进入第 ${room.round} 轮自由讨论！老板请暗示杀手，好人已刷新本轮小任务。`;
  addLog(room, '新回合', 'badge-cyan', `进入第 ${room.round} 轮讨论，好人任务已刷新。`, true);
}

function tallyVotes(room) {
  const eligible = alivePlayers(room);
  const counts = {};
  eligible.forEach((p) => {
    const tid = room.votes[p.id];
    if (tid) counts[tid] = (counts[tid] || 0) + 1;
  });
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return { error: '尚未收到任何投票' };

  const tallyText = entries.map(([id, c]) => `${getPlayer(room, id)?.name || id} ${c}票`).join('、');
  const maxVotes = entries[0][1];
  const leaders = entries.filter((e) => e[1] === maxVotes).map((e) => e[0]);

  if (leaders.length > 1) {
    if (room.tiePolicy === 'revote' && room.voteRoundCount < 2) {
      room.revoteCandidates = leaders;
      room.votes = {};
      room.voteRoundCount += 1;
      const names = leaders.map((id) => getPlayer(room, id)?.name || id).join('、');
      room.announcement = `平票（${tallyText}）！进入二次投票，仅在 ${names} 中选择。`;
      addLog(room, '平票', 'badge-amber', room.announcement, true);
      return { ok: true };
    }
    room.voteHistory.push({ round: room.round, tallyText, outcome: '平票无人出局' });
    room.announcement = `公投平票（${tallyText}），本轮无人出局，进入下一轮讨论。`;
    addLog(room, '公投', 'badge-dim', room.announcement, true);
    nextRoundDiscuss(room);
    return { ok: true };
  }

  const outPlayer = getPlayer(room, leaders[0]);
  outPlayer.alive = false;
  outPlayer.eliminatedBy = 'vote';
  outPlayer.eliminatedRound = room.round;

  if (outPlayer.role === 'boss') {
    room.voteHistory.push({ round: room.round, tallyText, outcome: `投出老板 ${outPlayer.name}` });
    room.winner = 'good';
    room.winReason = `好人成功通过公投揪出了老板（${outPlayer.seat}号 ${outPlayer.name}）！`;
    room.phase = 'settlement';
    room.announcement = `公投结果：${outPlayer.seat}号 ${outPlayer.name} 就是老板！好人阵营胜利！`;
    addLog(room, '结算', 'badge-emerald', room.announcement, true);
    return { ok: true };
  }

  const roleText = room.revealOnVoteOut ? `（翻牌身份：${ROLE_LABELS[outPlayer.role]}）` : '（不翻牌）';
  room.voteHistory.push({ round: room.round, tallyText, outcome: `投出 ${outPlayer.name}${roleText}` });
  room.announcement = `公投结果：${outPlayer.seat}号 ${outPlayer.name} 被投出局${roleText}，不是老板！`;
  addLog(room, '公投', 'badge-cyan', `第${room.round}轮：${tallyText} → ${outPlayer.name} 出局${roleText}。`, true);

  if (!checkEndConditions(room)) {
    nextRoundDiscuss(room);
  }
  return { ok: true };
}

wss.on('connection', (ws) => {
  ws.roomCode = null;
  ws.clientRole = null;
  ws.playerId = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return send(ws, 'error', { message: '无效的消息格式' });
    }
    const { type } = msg;

    if (type === 'create_room') {
      const room = createRoom(msg);
      attachClient(room, ws, 'host', null);
      send(ws, 'joined', { role: 'host', roomCode: room.code, hostToken: room.hostToken });
      broadcast(room);
      return;
    }
    if (type === 'reconnect_host') {
      const room = rooms.get(String(msg.roomCode || '').trim());
      if (!room || room.hostToken !== msg.hostToken) {
        return send(ws, 'error', { message: '主持人凭证失效或房间已过期' });
      }
      attachClient(room, ws, 'host', null);
      send(ws, 'joined', { role: 'host', roomCode: room.code, hostToken: room.hostToken });
      broadcast(room);
      return;
    }
    if (type === 'join_screen') {
      const code = String(msg.roomCode || '').trim();
      const room = rooms.get(code);
      if (!room) return send(ws, 'error', { message: `未找到房间 ${code}` });
      attachClient(room, ws, 'screen', null);
      send(ws, 'joined', { role: 'screen', roomCode: room.code });
      broadcast(room);
      return;
    }
    if (type === 'join_player') {
      const code = String(msg.roomCode || '').trim();
      const name = String(msg.name || '').trim().slice(0, 10);
      const room = rooms.get(code);
      if (!room) return send(ws, 'error', { message: `未找到房间 ${code}` });

      if (msg.playerId) {
        const existing = getPlayer(room, msg.playerId);
        // 回归必须有凭证：仅凭 playerId 不足以坐上他人座位
        if (existing && msg.playerToken && existing.token === msg.playerToken) {
          existing.online = true;
          if (name) existing.name = name;
          attachClient(room, ws, 'player', existing.id);
          send(ws, 'joined', { role: 'player', roomCode: room.code, playerId: existing.id, playerToken: existing.token });
          broadcast(room);
          return;
        }
        if (existing) {
          return send(ws, 'error', { message: '玩家凭证无效，无法进入该座位' });
        }
      }
      if (room.phase !== 'setup') return send(ws, 'error', { message: '游戏已开始，无法中途加入' });
      if (room.players.length >= 10) return send(ws, 'error', { message: '房间已满（最多 10 人）' });
      if (!name) return send(ws, 'error', { message: '请输入昵称' });

      const player = {
        id: uid(8),
        token: uid(12),
        seat: room.players.length + 1,
        name,
        role: 'good',
        alive: true,
        online: true,
        eliminatedBy: null,
        eliminatedRound: null
      };
      room.players.push(player);
      attachClient(room, ws, 'player', player.id);
      addLog(room, '加入', 'badge-emerald', `${player.seat}号 ${player.name} 进入了房间。`, true);
      send(ws, 'joined', { role: 'player', roomCode: room.code, playerId: player.id, playerToken: player.token });
      broadcast(room);
      return;
    }

    const room = rooms.get(ws.roomCode);
    if (!room) return send(ws, 'error', { message: '尚未加入房间' });

    // ---------- Player Actions ----------
    if (type === 'toggle_task_done') {
      if (ws.clientRole !== 'player') return;
      const me = getPlayer(room, ws.playerId);
      if (!me || !me.alive || me.role !== 'good' || !room.goodTasks[me.id]) return;
      const t = room.goodTasks[me.id];
      t.done = !t.done;
      const cur = room.taskDoneCounts[me.id] || 0;
      room.taskDoneCounts[me.id] = Math.max(0, cur + (t.done ? 1 : -1));
      send(ws, 'toast', { message: t.done ? '已标记完成本轮任务' : '已取消完成标记' });
      broadcast(room);
      return;
    }

    if (type === 'kill_action') {
      if (ws.clientRole !== 'player') return;
      const me = getPlayer(room, ws.playerId);
      if (!me || !me.alive || me.role !== 'killer') return send(ws, 'error', { message: '仅存活杀手可执行击杀' });
      if (room.phase !== 'kill') return send(ws, 'error', { message: '当前不在击杀窗口' });
      const res = executeKill(room, me, msg.targetId, 'auto');
      if (res.error) return send(ws, 'error', { message: res.error });
      broadcast(room);
      return;
    }

    if (type === 'vote_action') {
      if (ws.clientRole !== 'player') return;
      const me = getPlayer(room, ws.playerId);
      if (!me || !me.alive) return send(ws, 'error', { message: '已出局玩家不可投票' });
      if (room.phase !== 'vote') return send(ws, 'error', { message: '当前不在公投阶段' });
      const target = getPlayer(room, msg.targetId);
      if (!target || !target.alive) return send(ws, 'error', { message: '请选择存活玩家' });
      if (target.id === me.id) return send(ws, 'error', { message: '不能投自己' });
      if (room.revoteCandidates && !room.revoteCandidates.includes(target.id)) {
        return send(ws, 'error', { message: '二次投票只能选择平票候选人' });
      }
      room.votes[me.id] = target.id;
      send(ws, 'toast', { message: `已投票给 ${target.name}` });
      broadcast(room);
      return;
    }

    // ---------- Host-Only Actions ----------
    if (ws.clientRole !== 'host') return send(ws, 'error', { message: '仅主持人可执行该操作' });

    if (type === 'update_config') {
      if (typeof msg.revealOnVoteOut === 'boolean') room.revealOnVoteOut = msg.revealOnVoteOut;
      if (typeof msg.endOnZeroBullets === 'boolean') room.endOnZeroBullets = msg.endOnZeroBullets;
      if (msg.tiePolicy === 'revote' || msg.tiePolicy === 'skip') room.tiePolicy = msg.tiePolicy;
      if (msg.modes && typeof msg.modes === 'object') {
        Object.keys(room.modes).forEach((k) => {
          if (typeof msg.modes[k] === 'boolean') room.modes[k] = msg.modes[k];
        });
      }
      broadcast(room);
      return;
    }

    if (type === 'add_word') {
      const word = String(msg.word || '').trim().slice(0, 20);
      const decoy = String(msg.decoy || '').trim().slice(0, 20) || '自由发挥演歪';
      if (!word) return send(ws, 'error', { message: '请输入词语' });
      room.charadesBank.unshift({ word, decoy });
      send(ws, 'toast', { message: `已加入题库：「${word}」` });
      broadcast(room);
      return;
    }

    if (type === 'kick_player' && room.phase === 'setup') {
      const victim = getPlayer(room, msg.playerId);
      room.players = room.players.filter((p) => p.id !== msg.playerId);
      reindexSeats(room);
      // 踢出玩家必须同时断开其连接，否则它仍能接收房间状态
      if (victim) {
        for (const c of Array.from(room.clients)) {
          if (c.playerId === victim.id) {
            send(c, 'kicked', { message: '你已被主持人移出房间' });
            try { c.close(); } catch {}
            room.clients.delete(c);
          }
        }
      }
      broadcast(room);
      return;
    }

    if (type === 'deal') {
      if (room.players.length < 6 || room.players.length > 10) {
        return send(ws, 'error', { message: `需要 6–10 名玩家才能发牌（当前 ${room.players.length} 人）` });
      }
      const cfg = getRoleConfig(room.players.length);
      const deck = shuffle([
        ...Array(cfg.boss).fill('boss'),
        ...Array(cfg.killers).fill('killer'),
        ...Array(cfg.good).fill('good')
      ]);
      room.players.forEach((p, idx) => {
        p.role = deck[idx];
        p.alive = true;
        p.eliminatedBy = null;
        p.eliminatedRound = null;
      });
      room.round = 1;
      room.maxBullets = room.players.length >= 8 ? 5 : 4;
      room.bullets = room.maxBullets;
      room.killedGoodCount = 0;
      room.currentTargetId = pickNextTarget(room);
      if (!room.cipher) room.cipher = randomFrom(CIPHERS);
      room.introStep = 0;
      room.phase = 'intro';
      room.paused = false;
      room.winner = null;
      room.winReason = '';
      room.votes = {};
      room.revoteCandidates = null;
      room.voteRoundCount = 1;
      room.killChain = [];
      room.voteHistory = [];
      room.missCounts = {};
      room.taskDoneCounts = {};
      room.currentPunishment = null;
      room.charadesScore = 0;
      room.charadesActorId = null;
      room.charadesCurrentWord = null;
      room.charadesUsedWords = [];
      room.charadesRevealToHost = false;
      room.charadesHistory = [];
      room.currentEvent = room.modes.events ? randomFrom(ROUND_EVENTS) : null;
      assignGoodTasks(room);
      room.announcement = '第 1 轮开局相认开始！请全体玩家闭眼听主持人指令。';
      addLog(room, '发牌', 'badge-cyan', `已随机发牌（1老板 / ${cfg.killers}杀手 / ${cfg.good}好人），子弹 ${room.bullets} 发。`, true);
      addLog(room, '动作', 'badge-amber', `本局相认动作：${room.cipher}（私密）`, false);
      broadcast(room);
      return;
    }

    if (type === 'reroll_cipher') {
      room.cipher = randomFrom(CIPHERS, room.cipher);
      addLog(room, '动作', 'badge-amber', `主持人重新抽取相认动作：${room.cipher}`, false);
      broadcast(room);
      return;
    }

    if (type === 'reroll_tasks') {
      assignGoodTasks(room);
      send(ws, 'toast', { message: '已重抽本轮好人任务' });
      broadcast(room);
      return;
    }

    if (type === 'reroll_event') {
      room.currentEvent = randomFrom(ROUND_EVENTS, room.currentEvent);
      send(ws, 'toast', { message: `新事件：${room.currentEvent.title}` });
      broadcast(room);
      return;
    }

    if (type === 'next_intro') {
      room.introStep = Math.min(INTRO_STEPS.length - 1, room.introStep + 1);
      room.announcement = `开局相认：${INTRO_STEPS[room.introStep].title}`;
      broadcast(room);
      return;
    }

    if (type === 'set_phase') {
      const targetPhase = msg.phase;
      if (targetPhase === 'discuss') {
        room.phase = 'discuss';
        room.announcement = `第 ${room.round} 轮自由讨论开始！老板请用暗号暗示杀手。`;
        addLog(room, '讨论', 'badge-cyan', `进入第 ${room.round} 轮自由讨论。`, true);
      } else if (targetPhase === 'kill') {
        room.phase = 'kill';
        room.killUsedThisRound = false;
        room.announcement = '击杀窗口已开启，请杀手选择目标并喊出「XXX，走你！」';
        addLog(room, '击杀窗口', 'badge-rose', '主持人开放击杀窗口。', true);
      } else if (targetPhase === 'vote') {
        room.phase = 'vote';
        room.votes = {};
        room.revoteCandidates = null;
        room.voteRoundCount = 1;
        room.killUsedThisRound = true;
        room.announcement = '公投已开启！所有存活玩家请在手机上投票。';
        addLog(room, '公投', 'badge-cyan', '主持人发起公投。', true);
      }
      broadcast(room);
      return;
    }

    if (type === 'switch_target') {
      const pool = aliveGoodPlayers(room).filter((p) => p.id !== room.currentTargetId);
      if (pool.length) {
        room.currentTargetId = pool[Math.floor(Math.random() * pool.length)].id;
        send(ws, 'toast', { message: '已更换击杀目标' });
        broadcast(room);
      }
      return;
    }

    if (type === 'charades_pick') {
      if (!room.modes.charades) return send(ws, 'error', { message: '你画我猜模式未开启' });
      const alive = alivePlayers(room);
      if (!alive.length) return;
      const pool = alive.length > 1 ? alive.filter((p) => p.id !== room.charadesActorId) : alive;
      const actor = pool[Math.floor(Math.random() * pool.length)];
      room.charadesActorId = actor.id;
      room.charadesCurrentWord = pickCharadesWord(room);
      room.charadesRevealToHost = false;
      room.announcement = `你画我猜：请 ${actor.seat}号 ${actor.name} 上台纯动作比划（禁止出声/口型），其他人抢答！`;
      addLog(room, '你画我猜', 'badge-cyan', `第${room.round}轮：${actor.seat}号 ${actor.name} 上台比划。`, true);
      broadcast(room);
      return;
    }

    if (type === 'charades_swap_word') {
      if (!room.modes.charades) return send(ws, 'error', { message: '你画我猜模式未开启' });
      room.charadesCurrentWord = pickCharadesWord(room);
      send(ws, 'toast', { message: '已更换比划词' });
      broadcast(room);
      return;
    }

    if (type === 'charades_toggle_host_word') {
      room.charadesRevealToHost = !room.charadesRevealToHost;
      broadcast(room);
      return;
    }

    if (type === 'charades_resolve') {
      if (!room.modes.charades) return send(ws, 'error', { message: '你画我猜模式未开启' });
      if (!room.charadesCurrentWord) return;
      const actor = getPlayer(room, room.charadesActorId);
      const w = room.charadesCurrentWord.word;
      if (msg.success) {
        room.charadesScore += 1;
        room.charadesHistory.push({ actorName: actor?.name || '-', word: w, result: 'hit' });
        addLog(room, '猜对', 'badge-emerald', `你画我猜命中「${w}」！进度 ${room.charadesScore} / ${room.charadesGoal}。`, true);
        room.announcement = `恭喜猜对「${w}」！你画我猜进度：${room.charadesScore} / ${room.charadesGoal}`;
        if (room.charadesScore >= room.charadesGoal) {
          room.winner = 'good';
          room.winReason = `大家通过「你画我猜」累计猜对 ${room.charadesGoal} 个词，好人阵营直接任务胜利！`;
          room.phase = 'settlement';
          room.announcement = `🎉 你画我猜完成 ${room.charadesGoal} / ${room.charadesGoal}！好人阵营任务胜利！`;
          addLog(room, '结算', 'badge-emerald', room.announcement, true);
        }
      } else {
        room.charadesHistory.push({ actorName: actor?.name || '-', word: w, result: 'skip' });
        addLog(room, '跳过', 'badge-amber', '你画我猜本轮违规或跳过，不计入进度。', true);
        room.announcement = `本轮违规（出声/口型）或跳过，不计入进度！（当前 ${room.charadesScore} / ${room.charadesGoal}）`;
      }
      room.charadesActorId = null;
      room.charadesCurrentWord = null;
      room.charadesRevealToHost = false;
      broadcast(room);
      return;
    }

    if (type === 'host_kill') {
      // 必须处于击杀窗口，且本回合尚未开过枪
      if (room.phase !== 'kill') return send(ws, 'error', { message: '当前不在击杀窗口' });
      if (room.killUsedThisRound) return send(ws, 'error', { message: '本回合已开过枪' });
      const killer = room.players.find((p) => p.role === 'killer' && p.alive);
      const res = executeKill(room, killer, msg.targetId, msg.forceResult || 'auto');
      if (res.error) return send(ws, 'error', { message: res.error });
      room.killUsedThisRound = true;
      broadcast(room);
      return;
    }

    if (type === 'tally_votes') {
      const res = tallyVotes(room);
      if (res.error) return send(ws, 'error', { message: res.error });
      broadcast(room);
      return;
    }

    if (type === 'skip_vote') {
      nextRoundDiscuss(room);
      broadcast(room);
      return;
    }

    if (type === 'roll_punishment') {
      room.currentPunishment = randomFrom(PUNISHMENTS);
      broadcast(room);
      return;
    }

    if (type === 'force_end') {
      room.winner = msg.winner === 'good' ? 'good' : 'dark';
      room.winReason = room.winner === 'good' ? '主持人手动判定好人胜。' : '主持人手动判定暗阵营胜。';
      room.phase = 'settlement';
      room.announcement = `结算：${room.winner === 'good' ? '好人阵营' : '老板+杀手阵营'}胜利！`;
      addLog(room, '结算', room.winner === 'good' ? 'badge-emerald' : 'badge-rose', room.announcement, true);
      broadcast(room);
      return;
    }

    if (type === 'reset_room') {
      room.phase = 'setup';
      room.round = 1;
      room.introStep = 0;
      room.paused = false;
      room.winner = null;
      room.winReason = '';
      room.votes = {};
      room.revoteCandidates = null;
      room.killedGoodCount = 0;
      room.currentTargetId = null;
      room.goodTasks = {};
      room.taskDoneCounts = {};
      room.missCounts = {};
      room.currentEvent = null;
      room.currentPunishment = null;
      room.charadesScore = 0;
      room.charadesActorId = null;
      room.charadesCurrentWord = null;
      room.charadesUsedWords = [];
      room.charadesRevealToHost = false;
      room.charadesHistory = [];
      room.cipher = randomFrom(CIPHERS);
      room.killChain = [];
      room.voteHistory = [];
      room.players.forEach((p) => {
        p.role = 'good';
        p.alive = true;
        p.eliminatedBy = null;
        p.eliminatedRound = null;
      });
      room.announcement = '房间已重置，等待主持人重新发牌。';
      addLog(room, '重置', 'badge-dim', '主持人重置了房间。', true);
      broadcast(room);
    }
  });

  ws.on('close', () => {
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    room.clients.delete(ws);
    if (ws.clientRole === 'player' && ws.playerId) {
      const p = getPlayer(room, ws.playerId);
      if (p) {
        p.online = Array.from(room.clients).some((c) => c.playerId === p.id);
      }
    }
    broadcast(room);
  });
});

function attachClient(room, ws, role, playerId) {
  if (ws.roomCode && rooms.has(ws.roomCode)) {
    rooms.get(ws.roomCode).clients.delete(ws);
  }
  ws.roomCode = room.code;
  ws.clientRole = role;
  ws.playerId = playerId;
  room.clients.add(ws);
}

setInterval(() => {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [code, room] of rooms.entries()) {
    if (room.clients.size === 0 && room.updatedAt < cutoff) rooms.delete(code);
  }
}, 30 * 60 * 1000);

function getLanIPs() {
  const ips = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n《笨蛋杀手》联机版 V1.0 已启动！`);
  console.log(`本机访问: http://localhost:${PORT}`);
  getLanIPs().forEach((ip) => console.log(`局域网手机访问: http://${ip}:${PORT}`));
  console.log('');
});

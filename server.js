const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

const VALID_SKINS = new Set(['red', 'arctic', 'shadow', 'fennec', 'sakura']);
const VALID_MODES = new Set(['endless', 'royale']);
const VALID_DIFFICULTIES = new Set(['chill', 'classic', 'turbo']);

const rooms = new Map();

function sanitizeText(str, maxLen = 24, fallback = 'Fox') {
  if (typeof str !== 'string') return fallback;
  const cleaned = str.trim().replace(/\s+/g, ' ').slice(0, maxLen);
  return cleaned || fallback;
}

function generateRoomId() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function getPublicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    list.push({
      id: room.id,
      name: room.name,
      hostName: room.hostName,
      mode: room.mode,
      difficulty: room.difficulty,
      playerCount: room.players.size,
      maxPlayers: room.maxPlayers,
      hasPassword: Boolean(room.password),
      state: room.state
    });
  }
  return list.sort((a, b) => b.playerCount - a.playerCount);
}

function broadcastRoomList() {
  io.to('lobby').emit('lobby:rooms', getPublicRoomList());
}

function serializeRoomState(room) {
  const players = [];
  for (const p of room.players.values()) {
    players.push({
      id: p.id,
      name: p.name,
      skin: p.skin,
      y: p.y,
      vy: p.vy,
      alive: p.alive,
      participating: p.participating,
      invuln: p.invuln,
      score: p.score,
      bestScore: p.bestScore,
      wins: p.wins
    });
  }

  return {
    id: room.id,
    name: room.name,
    hostId: room.hostId,
    hostName: room.hostName,
    mode: room.mode,
    difficulty: room.difficulty,
    maxPlayers: room.maxPlayers,
    hasPassword: Boolean(room.password),
    state: room.state,
    seed: room.seed,
    elapsedMs: room.startTime ? Date.now() - room.startTime : 0,
    players
  };
}

function emitSystemChat(roomId, text) {
  io.to(`room:${roomId}`).emit('chat:message', {
    id: crypto.randomUUID(),
    system: true,
    text,
    ts: Date.now()
  });
}

function checkRoyaleRoundOver(room) {
  if (room.mode !== 'royale' || room.state !== 'playing') return;

  const participants = [...room.players.values()].filter((p) => p.participating);
  const alive = participants.filter((p) => p.alive);

  const shouldEnd =
    (participants.length <= 1 && alive.length === 0) ||
    (participants.length >= 2 && alive.length <= 1);

  if (!shouldEnd) return;

  room.state = 'round_over';

  let winner = null;
  if (alive.length === 1) {
    winner = alive[0];
  } else if (participants.length > 0) {
    winner = [...participants].sort((a, b) => b.score - a.score)[0];
  }

  if (winner) {
    winner.wins += 1;
  }

  const scoreboard = [...room.players.values()]
    .map((p) => ({
      id: p.id,
      name: p.name,
      skin: p.skin,
      score: p.score,
      bestScore: p.bestScore,
      wins: p.wins,
      alive: p.alive
    }))
    .sort((a, b) => b.score - a.score || b.wins - a.wins);

  io.to(`room:${room.id}`).emit('room:round_over', {
    winnerId: winner ? winner.id : null,
    winnerName: winner ? winner.name : 'No one',
    scoreboard
  });

  if (winner) {
    emitSystemChat(room.id, `${winner.name} won the round!`);
  }

  io.to(`room:${room.id}`).emit('room:state', serializeRoomState(room));
  broadcastRoomList();
}

function leaveCurrentRoom(socket) {
  const roomId = socket.data.roomId;
  if (!roomId) return;

  const room = rooms.get(roomId);
  socket.leave(`room:${roomId}`);
  socket.data.roomId = null;
  socket.join('lobby');

  if (!room) return;

  const leaving = room.players.get(socket.id);
  room.players.delete(socket.id);

  if (room.players.size === 0) {
    rooms.delete(roomId);
    broadcastRoomList();
    return;
  }

  if (leaving) {
    emitSystemChat(roomId, `${leaving.name} left the server.`);
  }

  if (room.hostId === socket.id) {
    const nextHost = room.players.values().next().value;
    room.hostId = nextHost.id;
    room.hostName = nextHost.name;
    emitSystemChat(roomId, `${nextHost.name} is now the server host.`);
  }

  io.to(`room:${roomId}`).emit('room:state', serializeRoomState(room));
  checkRoyaleRoundOver(room);
  broadcastRoomList();
}

io.on('connection', (socket) => {
  socket.join('lobby');
  socket.emit('lobby:rooms', getPublicRoomList());

  socket.on('lobby:list', () => {
    socket.emit('lobby:rooms', getPublicRoomList());
  });

  socket.on('room:create', (payload, cb) => {
    if (typeof cb !== 'function') return;
    if (rooms.size >= 100) {
      return cb({ ok: false, error: 'Server capacity reached. Try joining an existing room.' });
    }

    leaveCurrentRoom(socket);

    const serverName = sanitizeText(payload?.serverName, 28, 'Cozy Fox Den');
    const hostName = sanitizeText(payload?.hostName, 16, 'RedFox');
    const skin = VALID_SKINS.has(payload?.skin) ? payload.skin : 'red';
    const mode = VALID_MODES.has(payload?.mode) ? payload.mode : 'endless';
    const difficulty = VALID_DIFFICULTIES.has(payload?.difficulty) ? payload.difficulty : 'classic';
    const maxPlayers = Math.min(20, Math.max(2, Number(payload?.maxPlayers) || 10));
    const password = typeof payload?.password === 'string' ? payload.password.slice(0, 24) : '';

    let roomId = generateRoomId();
    while (rooms.has(roomId)) {
      roomId = generateRoomId();
    }

    const isEndless = mode === 'endless';
    const room = {
      id: roomId,
      name: serverName,
      hostId: socket.id,
      hostName,
      mode,
      difficulty,
      maxPlayers,
      password,
      state: isEndless ? 'playing' : 'lobby',
      seed: Math.floor(Math.random() * 0x7fffffff),
      startTime: isEndless ? Date.now() : 0,
      players: new Map()
    };

    room.players.set(socket.id, {
      id: socket.id,
      name: hostName,
      skin,
      y: 220,
      vy: 0,
      alive: false,
      participating: false,
      invuln: false,
      score: 0,
      bestScore: 0,
      wins: 0
    });

    rooms.set(roomId, room);
    socket.leave('lobby');
    socket.join(`room:${roomId}`);
    socket.data.roomId = roomId;

    cb({ ok: true, room: serializeRoomState(room) });
    emitSystemChat(roomId, `${hostName} created "${serverName}".`);
    broadcastRoomList();
  });

  socket.on('room:join', (payload, cb) => {
    if (typeof cb !== 'function') return;
    const roomId = String(payload?.roomId || '').trim().toUpperCase();
    const room = rooms.get(roomId);

    if (!room) {
      return cb({ ok: false, error: 'Server not found or closed.' });
    }
    if (room.players.size >= room.maxPlayers) {
      return cb({ ok: false, error: 'This server is full.' });
    }
    if (room.password && payload?.password !== room.password) {
      return cb({ ok: false, error: 'Incorrect server password.' });
    }

    leaveCurrentRoom(socket);

    const playerName = sanitizeText(payload?.playerName, 16, 'Fox');
    const skin = VALID_SKINS.has(payload?.skin) ? payload.skin : 'red';

    room.players.set(socket.id, {
      id: socket.id,
      name: playerName,
      skin,
      y: 220,
      vy: 0,
      alive: false,
      participating: false,
      invuln: false,
      score: 0,
      bestScore: 0,
      wins: 0
    });

    socket.leave('lobby');
    socket.join(`room:${roomId}`);
    socket.data.roomId = roomId;

    const state = serializeRoomState(room);
    cb({ ok: true, room: state });

    emitSystemChat(roomId, `${playerName} joined the server.`);
    io.to(`room:${roomId}`).emit('room:state', state);
    broadcastRoomList();
  });

  socket.on('room:leave', () => {
    leaveCurrentRoom(socket);
  });

  socket.on('room:start', () => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    if (!room || room.hostId !== socket.id || room.mode !== 'royale') return;

    room.state = 'playing';
    room.seed = Math.floor(Math.random() * 0x7fffffff);
    room.startTime = Date.now() + 3000;

    for (const p of room.players.values()) {
      p.y = 220;
      p.vy = 0;
      p.alive = true;
      p.participating = true;
      p.invuln = false;
      p.score = 0;
    }

    emitSystemChat(roomId, 'New Survival Royale round starting!');
    io.to(`room:${roomId}`).emit('room:state', serializeRoomState(room));
    broadcastRoomList();
  });

  socket.on('player:update', (payload) => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    if (!room) return;

    const p = room.players.get(socket.id);
    if (!p) return;

    if (typeof payload?.y === 'number' && Number.isFinite(payload.y)) {
      p.y = Math.max(-60, Math.min(520, payload.y));
    }
    if (typeof payload?.vy === 'number' && Number.isFinite(payload.vy)) {
      p.vy = Math.max(-1200, Math.min(1500, payload.vy));
    }
    if (typeof payload?.alive === 'boolean') {
      p.alive = payload.alive;
    }
    if (typeof payload?.invuln === 'boolean') {
      p.invuln = payload.invuln;
    }
    if (typeof payload?.score === 'number' && payload.score >= 0) {
      p.score = Math.floor(payload.score);
      if (p.score > p.bestScore) {
        p.bestScore = p.score;
      }
    }

    socket.to(`room:${roomId}`).emit('player:remote_update', {
      id: p.id,
      y: p.y,
      vy: p.vy,
      alive: p.alive,
      invuln: p.invuln,
      score: p.score,
      bestScore: p.bestScore
    });
  });

  socket.on('player:died', (payload) => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    if (!room) return;

    const p = room.players.get(socket.id);
    if (!p) return;

    p.alive = false;
    p.invuln = false;
    if (typeof payload?.score === 'number' && payload.score >= 0) {
      p.score = Math.floor(payload.score);
      if (p.score > p.bestScore) {
        p.bestScore = p.score;
      }
    }

    socket.to(`room:${roomId}`).emit('player:remote_update', {
      id: p.id,
      y: p.y,
      vy: p.vy,
      alive: false,
      invuln: false,
      score: p.score,
      bestScore: p.bestScore
    });

    checkRoyaleRoundOver(room);
  });

  socket.on('chat:send', (payload) => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    if (!room) return;

    const p = room.players.get(socket.id);
    if (!p) return;

    const text = sanitizeText(payload?.text, 140, '');
    if (!text) return;

    io.to(`room:${roomId}`).emit('chat:message', {
      id: crypto.randomUUID(),
      system: false,
      senderId: p.id,
      name: p.name,
      skin: p.skin,
      text,
      ts: Date.now()
    });
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(socket);
  });
});

server.listen(PORT, () => {
  console.log(`Flappy Fox Online running at http://localhost:${PORT}`);
});
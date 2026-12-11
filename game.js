(() => {
  const socket = io();

  const W = 800;
  const H = 500;
  const GROUND_H = 60;
  const PLAY_H = H - GROUND_H;
  const FOX_X = 180;
  const FOX_R = 16;
  const PIPE_W = 66;
  const FIRST_PIPE_OFFSET = 560;

  const DIFFICULTIES = {
    chill:   { gravity: 1150, jump: -380, speed: 185, gap: 168, spacing: 300, label: 'Chill' },
    classic: { gravity: 1450, jump: -430, speed: 225, gap: 142, spacing: 270, label: 'Classic' },
    turbo:   { gravity: 1750, jump: -475, speed: 275, gap: 128, spacing: 245, label: 'Turbo' }
  };

  const SKINS = {
    red:    { coat: '#ea580c', shade: '#c2410c', belly: '#fff7ed', ear: '#431407', scarf: '#38bdf8' },
    arctic: { coat: '#e2e8f0', shade: '#cbd5e1', belly: '#ffffff', ear: '#64748b', scarf: '#f43f5e' },
    shadow: { coat: '#334155', shade: '#1e293b', belly: '#94a3b8', ear: '#0f172a', scarf: '#a855f7' },
    fennec: { coat: '#f59e0b', shade: '#d97706', belly: '#fef3c7', ear: '#78350f', scarf: '#10b981' },
    sakura: { coat: '#f472b6', shade: '#db2777', belly: '#fdf2f8', ear: '#831843', scarf: '#fde047' }
  };

  const lobbyView = document.getElementById('lobbyView');
  const gameView = document.getElementById('gameView');
  const previewCanvas = document.getElementById('previewCanvas');
  const previewCtx = previewCanvas.getContext('2d');
  const gameCanvas = document.getElementById('gameCanvas');
  const ctx = gameCanvas.getContext('2d');

  const playerNameInput = document.getElementById('playerNameInput');
  const skinPicker = document.getElementById('skinPicker');
  const serverListEl = document.getElementById('serverList');
  const serverSearchInput = document.getElementById('serverSearchInput');
  const refreshServersBtn = document.getElementById('refreshServersBtn');
  const soloPlayBtn = document.getElementById('soloPlayBtn');
  const directCodeInput = document.getElementById('directCodeInput');
  const directJoinBtn = document.getElementById('directJoinBtn');

  const createModal = document.getElementById('createModal');
  const openCreateBtn = document.getElementById('openCreateBtn');
  const closeCreateBtn = document.getElementById('closeCreateBtn');
  const createServerForm = document.getElementById('createServerForm');

  const passwordModal = document.getElementById('passwordModal');
  const closePassBtn = document.getElementById('closePassBtn');
  const passwordForm = document.getElementById('passwordForm');
  const passServerLabel = document.getElementById('passServerLabel');
  const joinPasswordInput = document.getElementById('joinPasswordInput');

  const roomCodeBadge = document.getElementById('roomCodeBadge');
  const roomTitle = document.getElementById('roomTitle');
  const roomMetaBadge = document.getElementById('roomMetaBadge');
  const hostStartBtn = document.getElementById('hostStartBtn');
  const copyInviteBtn = document.getElementById('copyInviteBtn');
  const leaveRoomBtn = document.getElementById('leaveRoomBtn');

  const canvasOverlay = document.getElementById('canvasOverlay');
  const overlayTitle = document.getElementById('overlayTitle');
  const overlaySubtitle = document.getElementById('overlaySubtitle');
  const overlayExtra = document.getElementById('overlayExtra');

  const leaderboardList = document.getElementById('leaderboardList');
  const chatPanel = document.getElementById('chatPanel');
  const chatMessages = document.getElementById('chatMessages');
  const chatForm = document.getElementById('chatForm');
  const chatInput = document.getElementById('chatInput');
  const soundToggleBtn = document.getElementById('soundToggleBtn');
  const toastEl = document.getElementById('toast');

  let selectedSkin = localStorage.getItem('ff_skin') || 'red';
  if (!SKINS[selectedSkin]) selectedSkin = 'red';
  playerNameInput.value = localStorage.getItem('ff_name') || `Fox${Math.floor(100 + Math.random() * 899)}`;

  let soundEnabled = true;
  let audioCtx = null;
  let cachedRooms = [];
  let pendingPasswordRoom = null;

  const state = {
    inGame: false,
    solo: false,
    roomId: null,
    hostId: null,
    mode: 'endless',
    difficulty: 'classic',
    roomPhase: 'playing',
    seed: 12345,
    anchorTime: performance.now(),
    myId: null,
    players: new Map(),
    foxPhase: 'ready',
    foxY: 220,
    foxVy: 0,
    flapTimer: 0,
    score: 0,
    bestScore: 0,
    invulnUntil: 0,
    deadCooldownUntil: 0,
    nextPipeToScore: 0,
    lastNetSync: 0,
    lastFrame: performance.now()
  };

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
  }

  function getPlayerName() {
    const val = playerNameInput.value.trim().slice(0, 16) || 'Fox';
    localStorage.setItem('ff_name', val);
    return val;
  }

  function deterministicRand(seed, index) {
    let x = (seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    return x / 4294967296;
  }

  function getPipeGapY(seed, index, gapSize) {
    const margin = 52;
    const minY = margin + gapSize / 2;
    const maxY = PLAY_H - margin - gapSize / 2;
    return minY + deterministicRand(seed, index) * (maxY - minY);
  }

  function playTone(type) {
    if (!soundEnabled) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === 'flap') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(280, now);
        osc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.start(now);
        osc.stop(now + 0.1);
      } else if (type === 'score') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(880, now + 0.06);
        gain.gain.setValueAtTime(0.11, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.18);
      } else if (type === 'crash') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(170, now);
        osc.frequency.exponentialRampToValueAtTime(55, now + 0.22);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.start(now);
        osc.stop(now + 0.24);
      }
    } catch (_) {}
  }

  function drawFox(c, x, y, vy, skinKey, opts = {}) {
    const s = SKINS[skinKey] || SKINS.red;
    const {
      ghost = false,
      dead = false,
      invuln = false,
      flapTimer = 0,
      label = '',
      crown = false,
      timeSec = 0
    } = opts;

    c.save();
    c.translate(x, y);

    if (invuln && Math.floor(timeSec * 14) % 2 === 0) {
      c.globalAlpha = 0.45;
    } else if (ghost) {
      c.globalAlpha = dead ? 0.28 : 0.58;
    }

    const tilt = dead ? 1.1 : Math.max(-0.45, Math.min(0.65, vy / 520));
    c.save();
    c.rotate(tilt);

    const tailWag = Math.sin(timeSec * 12 + (flapTimer > 0 ? 2 : 0)) * 0.22;
    c.save();
    c.translate(-14, 3);
    c.rotate(-0.2 + tailWag);
    c.fillStyle = s.coat;
    c.beginPath();
    c.ellipse(-10, 0, 14, 7.5, -0.2, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = s.belly;
    c.beginPath();
    c.ellipse(-20, -2, 6, 4.5, -0.2, 0, Math.PI * 2);
    c.fill();
    c.restore();

    c.fillStyle = s.shade;
    c.beginPath();
    c.moveTo(0, -10);
    c.lineTo(-4, -24);
    c.lineTo(7, -14);
    c.closePath();
    c.fill();

    c.fillStyle = s.coat;
    c.beginPath();
    c.ellipse(-2, 4, 15, 11, 0, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = s.belly;
    c.beginPath();
    c.ellipse(2, 8, 9, 5.5, 0, 0, Math.PI * 2);
    c.fill();

    const pawOffset = flapTimer > 0 ? -3 : 2;
    c.fillStyle = s.ear;
    c.beginPath();
    c.ellipse(-4, 13 + pawOffset * 0.4, 4, 2.5, 0.2, 0, Math.PI * 2);
    c.ellipse(7, 12 + pawOffset * 0.4, 4, 2.5, -0.2, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = s.scarf;
    c.fillRect(-7, -2, 16, 4.5);
    c.beginPath();
    c.moveTo(-6, 1);
    c.lineTo(-14 - (flapTimer > 0 ? 3 : 0), 6);
    c.lineTo(-10, 9);
    c.closePath();
    c.fill();

    c.fillStyle = s.coat;
    c.beginPath();
    c.arc(8, -5, 11.5, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = s.coat;
    c.beginPath();
    c.moveTo(14, -9);
    c.lineTo(25, -3);
    c.lineTo(14, 2);
    c.closePath();
    c.fill();

    c.fillStyle = s.belly;
    c.beginPath();
    c.moveTo(11, -3);
    c.lineTo(24, -3);
    c.lineTo(14, 3);
    c.lineTo(6, 1);
    c.closePath();
    c.fill();

    c.fillStyle = '#111827';
    c.beginPath();
    c.arc(24.5, -3.2, 2.3, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = s.coat;
    c.beginPath();
    c.moveTo(4, -12);
    c.lineTo(2, -26);
    c.lineTo(12, -14);
    c.closePath();
    c.fill();
    c.fillStyle = s.ear;
    c.beginPath();
    c.moveTo(5.2, -13);
    c.lineTo(3.8, -22);
    c.lineTo(10, -14.5);
    c.closePath();
    c.fill();

    if (dead) {
      c.strokeStyle = '#111827';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(10, -9);
      c.lineTo(14, -5);
      c.moveTo(14, -9);
      c.lineTo(10, -5);
      c.stroke();
    } else {
      c.fillStyle = '#ffffff';
      c.beginPath();
      c.arc(12, -7.2, 3.2, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#111827';
      c.beginPath();
      c.arc(13, -7.2, 1.8, 0, Math.PI * 2);
      c.fill();
    }

    if (crown) {
      c.fillStyle = '#facc15';
      c.beginPath();
      c.moveTo(3, -17);
      c.lineTo(3, -24);
      c.lineTo(7, -20);
      c.lineTo(10, -25);
      c.lineTo(13, -20);
      c.lineTo(17, -24);
      c.lineTo(17, -17);
      c.closePath();
      c.fill();
    }

    c.restore();

    if (label) {
      c.font = 'bold 12px Segoe UI, sans-serif';
      c.textAlign = 'center';
      c.fillStyle = 'rgba(0,0,0,0.6)';
      const w = c.measureText(label).width + 10;
      c.fillRect(-w / 2, -40, w, 17);
      c.fillStyle = '#f8fafc';
      c.fillText(label, 0, -27);
    }

    c.restore();
  }

  function renderPreview(ts) {
    const t = ts / 1000;
    previewCtx.clearRect(0, 0, 140, 100);
    drawFox(previewCtx, 68, 56 + Math.sin(t * 3.5) * 6, Math.cos(t * 3.5) * 40, selectedSkin, {
      timeSec: t
    });
    if (!state.inGame) {
      requestAnimationFrame(renderPreview);
    }
  }
  requestAnimationFrame(renderPreview);

  skinPicker.querySelectorAll('.skin-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.skin === selectedSkin);
    btn.addEventListener('click', () => {
      selectedSkin = btn.dataset.skin;
      localStorage.setItem('ff_skin', selectedSkin);
      skinPicker.querySelectorAll('.skin-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  soundToggleBtn.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    soundToggleBtn.textContent = soundEnabled ? 'Sound: ON' : 'Sound: OFF';
  });

  function renderServerList() {
    const q = serverSearchInput.value.trim().toLowerCase();
    const filtered = cachedRooms.filter(
      (r) => r.name.toLowerCase().includes(q) || r.hostName.toLowerCase().includes(q) || r.id.toLowerCase().includes(q)
    );

    serverListEl.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = cachedRooms.length === 0
        ? 'No active servers yet. Click "+ Host New Server" to start one!'
        : 'No servers match your search.';
      serverListEl.appendChild(empty);
      return;
    }

    filtered.forEach((room) => {
      const card = document.createElement('div');
      card.className = 'server-card';

      const left = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'server-card-title';
      title.textContent = room.name;

      if (room.hasPassword) {
        const lock = document.createElement('span');
        lock.className = 'pill';
        lock.textContent = 'LOCKED';
        title.appendChild(lock);
      }

      const meta = document.createElement('div');
      meta.className = 'server-card-meta';

      const badges = [
        `Host: ${room.hostName}`,
        room.mode === 'royale' ? 'Survival Royale' : 'Endless Lounge',
        DIFFICULTIES[room.difficulty]?.label || 'Classic',
        `${room.playerCount}/${room.maxPlayers} Foxes`,
        `Code: ${room.id}`
      ];
      badges.forEach((txt) => {
        const span = document.createElement('span');
        span.className = 'pill';
        span.textContent = txt;
        meta.appendChild(span);
      });

      left.appendChild(title);
      left.appendChild(meta);

      const joinBtn = document.createElement('button');
      joinBtn.className = 'btn btn-primary';
      joinBtn.textContent = room.playerCount >= room.maxPlayers ? 'Full' : 'Join';
      joinBtn.disabled = room.playerCount >= room.maxPlayers;
      joinBtn.addEventListener('click', () => attemptJoinRoom(room));

      card.appendChild(left);
      card.appendChild(joinBtn);
      serverListEl.appendChild(card);
    });
  }

  serverSearchInput.addEventListener('input', renderServerList);
  refreshServersBtn.addEventListener('click', () => socket.emit('lobby:list'));

  openCreateBtn.addEventListener('click', () => createModal.classList.remove('hidden'));
  closeCreateBtn.addEventListener('click', () => createModal.classList.add('hidden'));
  closePassBtn.addEventListener('click', () => passwordModal.classList.add('hidden'));

  createServerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    socket.emit(
      'room:create',
      {
        serverName: document.getElementById('createNameInput').value,
        hostName: getPlayerName(),
        skin: selectedSkin,
        mode: document.getElementById('createModeSelect').value,
        difficulty: document.getElementById('createDiffSelect').value,
        maxPlayers: Number(document.getElementById('createMaxInput').value),
        password: document.getElementById('createPassInput').value
      },
      (res) => {
        if (!res?.ok) return showToast(res?.error || 'Could not create server.');
        createModal.classList.add('hidden');
        enterMultiplayerRoom(res.room);
      }
    );
  });

  function attemptJoinRoom(roomSummary, explicitPassword = '') {
    if (roomSummary.hasPassword && !explicitPassword) {
      pendingPasswordRoom = roomSummary;
      passServerLabel.textContent = `Enter password for "${roomSummary.name}"`;
      joinPasswordInput.value = '';
      passwordModal.classList.remove('hidden');
      joinPasswordInput.focus();
      return;
    }

    socket.emit(
      'room:join',
      {
        roomId: roomSummary.id,
        playerName: getPlayerName(),
        skin: selectedSkin,
        password: explicitPassword
      },
      (res) => {
        if (!res?.ok) return showToast(res?.error || 'Failed to join server.');
        passwordModal.classList.add('hidden');
        enterMultiplayerRoom(res.room);
      }
    );
  }

  passwordForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!pendingPasswordRoom) return;
    attemptJoinRoom(pendingPasswordRoom, joinPasswordInput.value);
  });

  directJoinBtn.addEventListener('click', () => {
    const code = directCodeInput.value.trim().toUpperCase();
    if (!code) return showToast('Enter a room code.');
    const found = cachedRooms.find((r) => r.id === code) || { id: code, name: `Room ${code}`, hasPassword: false };
    attemptJoinRoom(found);
  });

  soloPlayBtn.addEventListener('click', () => {
    state.inGame = true;
    state.solo = true;
    state.roomId = null;
    state.mode = 'endless';
    state.difficulty = 'classic';
    state.roomPhase = 'playing';
    state.seed = Math.floor(Math.random() * 0x7fffffff);
    state.anchorTime = performance.now();
    state.players.clear();
    state.foxPhase = 'ready';
    state.foxY = 220;
    state.foxVy = 0;
    state.score = 0;
    state.bestScore = 0;

    lobbyView.classList.add('hidden');
    gameView.classList.remove('hidden');
    roomCodeBadge.textContent = 'SOLO';
    roomTitle.textContent = 'Solo Practice';
    roomMetaBadge.textContent = 'Classic';
    hostStartBtn.classList.add('hidden');
    copyInviteBtn.classList.add('hidden');
    chatPanel.classList.add('hidden');

    updateLeaderboard();
    updateOverlay();
    state.lastFrame = performance.now();
    requestAnimationFrame(gameLoop);
  });

  function enterMultiplayerRoom(room) {
    state.inGame = true;
    state.solo = false;
    state.myId = socket.id;
    state.players.clear();
    chatMessages.innerHTML = '';

    lobbyView.classList.add('hidden');
    gameView.classList.remove('hidden');
    chatPanel.classList.remove('hidden');
    copyInviteBtn.classList.remove('hidden');

    applyRoomState(room, true);
    state.lastFrame = performance.now();
    requestAnimationFrame(gameLoop);
  }

  function applyRoomState(room, initialJoin = false) {
    const prevPhase = state.roomPhase;
    const prevSeed = state.seed;

    state.roomId = room.id;
    state.hostId = room.hostId;
    state.mode = room.mode;
    state.difficulty = room.difficulty;
    state.roomPhase = room.state;
    state.seed = room.seed;
    state.anchorTime = performance.now() - (room.elapsedMs || 0);

    roomCodeBadge.textContent = room.id;
    roomTitle.textContent = room.name;
    roomMetaBadge.textContent = `${room.mode === 'royale' ? 'Survival Royale' : 'Endless'} • ${DIFFICULTIES[room.difficulty]?.label}`;

    const isHost = state.hostId === socket.id;
    if (room.mode === 'royale' && isHost && room.state !== 'playing') {
      hostStartBtn.classList.remove('hidden');
      hostStartBtn.textContent = room.state === 'round_over' ? 'Play Again' : 'Start Round';
    } else {
      hostStartBtn.classList.add('hidden');
    }

    const activeIds = new Set();
    room.players.forEach((p) => {
      activeIds.add(p.id);
      if (p.id === socket.id) {
        state.bestScore = Math.max(state.bestScore, p.bestScore || 0);
        return;
      }
      const existing = state.players.get(p.id);
      if (existing) {
        Object.assign(existing, p, {
          targetY: p.y,
          displayY: existing.displayY ?? p.y
        });
      } else {
        state.players.set(p.id, {
          ...p,
          targetY: p.y,
          displayY: p.y
        });
      }
    });
    for (const id of state.players.keys()) {
      if (!activeIds.has(id)) state.players.delete(id);
    }

    if (room.mode === 'endless') {
      if (initialJoin) {
        state.foxPhase = 'ready';
        state.foxY = 220;
        state.foxVy = 0;
        state.score = 0;
      }
    } else {
      if (room.state === 'lobby') {
        state.foxPhase = 'spectating';
        state.foxY = 220;
        state.score = 0;
      } else if (room.state === 'playing') {
        const me = room.players.find((p) => p.id === socket.id);
        const newRoundStarted = prevSeed !== room.seed || prevPhase !== 'playing';
        if (me?.participating && newRoundStarted) {
          state.foxPhase = 'flying';
          state.foxY = 220;
          state.foxVy = 0;
          state.score = 0;
          state.invulnUntil = 0;
          state.nextPipeToScore = 0;
        } else if (!me?.participating) {
          state.foxPhase = 'spectating';
        }
      }
    }

    updateLeaderboard();
    updateOverlay();
  }

  hostStartBtn.addEventListener('click', () => {
    socket.emit('room:start');
  });

  copyInviteBtn.addEventListener('click', async () => {
    if (!state.roomId) return;
    const url = `${window.location.origin}/?room=${state.roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast(`Invite link copied (${state.roomId})!`);
    } catch {
      showToast(`Share code: ${state.roomId}`);
    }
  });

  leaveRoomBtn.addEventListener('click', () => {
    if (!state.solo) {
      socket.emit('room:leave');
    }
    state.inGame = false;
    state.players.clear();
    gameView.classList.add('hidden');
    lobbyView.classList.remove('hidden');
    requestAnimationFrame(renderPreview);
  });

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    socket.emit('chat:send', { text });
    chatInput.value = '';
  });

  function appendChatMessage(msg) {
    const div = document.createElement('div');
    div.className = `chat-msg ${msg.system ? 'system' : ''}`;
    if (msg.system) {
      div.textContent = msg.text;
    } else {
      const author = document.createElement('span');
      author.className = 'chat-author';
      author.textContent = `${msg.name}: `;
      const body = document.createElement('span');
      body.textContent = msg.text;
      div.appendChild(author);
      div.appendChild(body);
    }
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function updateLeaderboard() {
    const list = [];
    if (state.solo) {
      list.push({
        id: 'me',
        name: getPlayerName(),
        skin: selectedSkin,
        score: state.score,
        bestScore: state.bestScore,
        alive: state.foxPhase === 'flying',
        wins: 0
      });
    } else {
      list.push({
        id: socket.id,
        name: getPlayerName(),
        skin: selectedSkin,
        score: state.score,
        bestScore: state.bestScore,
        alive: state.foxPhase === 'flying',
        wins: 0
      });
      for (const p of state.players.values()) {
        list.push(p);
      }
    }

    list.sort((a, b) => b.score - a.score || b.bestScore - a.bestScore);

    leaderboardList.innerHTML = '';
    list.forEach((p, idx) => {
      const li = document.createElement('li');
      const isMe = p.id === 'me' || p.id === socket.id;
      li.className = `lb-item ${isMe ? 'is-me' : ''}`;

      const left = document.createElement('div');
      left.className = 'lb-left';
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = (SKINS[p.skin] || SKINS.red).coat;

      const name = document.createElement('span');
      name.textContent = `${idx + 1}. ${p.name}${p.id === state.hostId ? ' (Host)' : ''}`;
      left.appendChild(dot);
      left.appendChild(name);

      const right = document.createElement('span');
      right.textContent = state.mode === 'royale'
        ? `${p.score} (${p.wins}W)`
        : `${p.score} | Best ${p.bestScore}`;

      li.appendChild(left);
      li.appendChild(right);
      leaderboardList.appendChild(li);
    });
  }

  function updateOverlay(customData = null) {
    if (customData) {
      canvasOverlay.classList.remove('hidden');
      overlayTitle.textContent = customData.title;
      overlaySubtitle.textContent = customData.subtitle;
      overlayExtra.textContent = customData.extra || '';
      return;
    }

    if (state.mode === 'endless') {
      if (state.foxPhase === 'ready') {
        canvasOverlay.classList.remove('hidden');
        overlayTitle.textContent = 'Ready to Fly!';
        overlaySubtitle.textContent = 'Press SPACE or Click / Tap to jump in';
        overlayExtra.textContent = 'You get 1.8s of shield protection when spawning.';
      } else if (state.foxPhase === 'dead') {
        canvasOverlay.classList.remove('hidden');
        overlayTitle.textContent = `Crashed! Score: ${state.score}`;
        overlaySubtitle.textContent = 'Press SPACE or Click / Tap to fly again';
        overlayExtra.textContent = `Personal Best: ${state.bestScore}`;
      } else {
        canvasOverlay.classList.add('hidden');
      }
      return;
    }

    if (state.roomPhase === 'lobby') {
      canvasOverlay.classList.remove('hidden');
      overlayTitle.textContent = 'Waiting in Lobby';
      overlaySubtitle.textContent = state.hostId === socket.id
        ? 'Click "Start Round" when everyone is ready!'
        : 'Waiting for the host to start the round...';
      overlayExtra.textContent = '';
    } else if (state.roomPhase === 'playing') {
      const elapsed = (performance.now() - state.anchorTime) / 1000;
      if (elapsed < 0) {
        canvasOverlay.classList.remove('hidden');
        overlayTitle.textContent = `Starting in ${Math.ceil(-elapsed)}...`;
        overlaySubtitle.textContent = 'Get ready to flap!';
        overlayExtra.textContent = '';
      } else if (state.foxPhase === 'dead') {
        canvasOverlay.classList.remove('hidden');
        overlayTitle.textContent = `Eliminated! Score: ${state.score}`;
        overlaySubtitle.textContent = 'Watching remaining foxes...';
        overlayExtra.textContent = '';
      } else if (state.foxPhase === 'spectating') {
        canvasOverlay.classList.remove('hidden');
        overlayTitle.textContent = 'Round in Progress';
        overlaySubtitle.textContent = 'Spectating live — you will fly next round!';
        overlayExtra.textContent = '';
      } else {
        canvasOverlay.classList.add('hidden');
      }
    }
  }

  function flapAction() {
    if (!state.inGame) return;
    const now = performance.now();
    const diff = DIFFICULTIES[state.difficulty] || DIFFICULTIES.classic;

    if (state.mode === 'endless') {
      if (state.foxPhase === 'ready' || (state.foxPhase === 'dead' && now > state.deadCooldownUntil)) {
        const elapsed = Math.max(0, (now - state.anchorTime) / 1000);
        const worldX = elapsed * diff.speed;
        state.nextPipeToScore = Math.max(0, Math.ceil((worldX - FIRST_PIPE_OFFSET) / diff.spacing));
        state.foxPhase = 'flying';
        state.foxY = 220;
        state.foxVy = diff.jump;
        state.score = 0;
        state.invulnUntil = now + 1800;
        state.flapTimer = 0.14;
        playTone('flap');
        updateOverlay();
        updateLeaderboard();
        return;
      }
    }

    if (state.foxPhase === 'flying') {
      const elapsed = (now - state.anchorTime) / 1000;
      if (elapsed < 0) return;
      state.foxVy = diff.jump;
      state.flapTimer = 0.14;
      playTone('flap');
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
        return;
      }
      if (state.inGame) {
        e.preventDefault();
        flapAction();
      }
    }
  });

  gameCanvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    flapAction();
  });

  function triggerCrash() {
    if (state.foxPhase !== 'flying') return;
    state.foxPhase = 'dead';
    state.deadCooldownUntil = performance.now() + 650;
    if (state.score > state.bestScore) state.bestScore = state.score;
    playTone('crash');

    if (!state.solo) {
      socket.emit('player:died', { score: state.score });
    }
    updateLeaderboard();
    updateOverlay();
  }

  function drawScene(elapsed, diff, timeSec) {
    const sky = ctx.createLinearGradient(0, 0, 0, PLAY_H);
    sky.addColorStop(0, '#38bdf8');
    sky.addColorStop(0.65, '#bae6fd');
    sky.addColorStop(1, '#fef3c7');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, PLAY_H);

    ctx.fillStyle = 'rgba(254, 240, 138, 0.75)';
    ctx.beginPath();
    ctx.arc(670, 82, 36, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    for (let i = 0; i < 5; i++) {
      const cx = ((i * 210 - Math.max(0, elapsed) * 20) % (W + 140) + (W + 140)) % (W + 140) - 70;
      const cy = 55 + (i % 3) * 42;
      ctx.beginPath();
      ctx.arc(cx, cy, 22, 0, Math.PI * 2);
      ctx.arc(cx + 18, cy - 6, 26, 0, Math.PI * 2);
      ctx.arc(cx + 38, cy, 20, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#15803d';
    for (let i = -1; i < 9; i++) {
      const hx = ((i * 120 - Math.max(0, elapsed) * 45) % 1080 + 1080) % 1080 - 120;
      ctx.beginPath();
      ctx.moveTo(hx, PLAY_H);
      ctx.lineTo(hx + 65, PLAY_H - 95 - (i % 2) * 28);
      ctx.lineTo(hx + 130, PLAY_H);
      ctx.closePath();
      ctx.fill();
    }

    const worldX = Math.max(0, elapsed) * diff.speed;
    const minIdx = Math.max(0, Math.floor((worldX - FOX_X - PIPE_W - FIRST_PIPE_OFFSET) / diff.spacing));
    const maxIdx = Math.max(0, Math.ceil((worldX + (W - FOX_X) - FIRST_PIPE_OFFSET) / diff.spacing));

    for (let idx = minIdx; idx <= maxIdx; idx++) {
      const pipeWorldX = FIRST_PIPE_OFFSET + idx * diff.spacing;
      const screenX = FOX_X + (pipeWorldX - worldX);
      if (screenX + PIPE_W < -20 || screenX > W + 20) continue;

      const gapY = getPipeGapY(state.seed, idx, diff.gap);
      const topH = gapY - diff.gap / 2;
      const botY = gapY + diff.gap / 2;
      const botH = PLAY_H - botY;

      drawLogPipe(screenX, 0, PIPE_W, topH, true);
      drawLogPipe(screenX, botY, PIPE_W, botH, false);
    }

    ctx.fillStyle = '#16a34a';
    ctx.fillRect(0, PLAY_H, W, 14);
    ctx.fillStyle = '#78350f';
    ctx.fillRect(0, PLAY_H + 14, W, GROUND_H - 14);

    ctx.fillStyle = '#22c55e';
    const stripeOffset = (worldX % 36);
    for (let gx = -stripeOffset; gx < W; gx += 36) {
      ctx.fillRect(gx, PLAY_H, 18, 10);
    }
  }

  function drawLogPipe(x, y, w, h, isTop) {
    if (h <= 0) return;
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, '#5c3317');
    grad.addColorStop(0.35, '#8b4513');
    grad.addColorStop(0.75, '#6b3410');
    grad.addColorStop(1, '#3e200b');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);

    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(x + 12, y, 4, h);
    ctx.fillRect(x + w - 16, y, 3, h);

    const capH = 22;
    const capY = isTop ? y + h - capH : y;
    ctx.fillStyle = '#15803d';
    ctx.fillRect(x - 5, capY, w + 10, capH);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(x - 5, capY + 3, w + 10, 6);
    ctx.strokeStyle = '#052e16';
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 5, capY, w + 10, capH);
  }

  function gameLoop(now) {
    if (!state.inGame) return;
    const dt = Math.min(0.05, (now - state.lastFrame) / 1000);
    state.lastFrame = now;

    const diff = DIFFICULTIES[state.difficulty] || DIFFICULTIES.classic;
    const elapsed = (now - state.anchorTime) / 1000;
    const timeSec = now / 1000;

    if (state.mode === 'royale' && state.roomPhase === 'playing' && elapsed < 0.08) {
      updateOverlay();
    }

    if (state.foxPhase === 'flying' && elapsed >= 0) {
      state.foxVy += diff.gravity * dt;
      state.foxY += state.foxVy * dt;
      if (state.flapTimer > 0) state.flapTimer -= dt;

      if (state.foxY + FOX_R >= PLAY_H) {
        state.foxY = PLAY_H - FOX_R;
        triggerCrash();
      } else if (state.foxY - FOX_R < 0) {
        state.foxY = FOX_R;
        state.foxVy = 0;
      }

      if (state.foxPhase === 'flying') {
        const worldX = elapsed * diff.speed;
        const invuln = now < state.invulnUntil;

        const minIdx = Math.max(0, Math.floor((worldX - PIPE_W - FIRST_PIPE_OFFSET - 40) / diff.spacing));
        const maxIdx = minIdx + 3;

        for (let idx = minIdx; idx <= maxIdx; idx++) {
          const pipeWorldX = FIRST_PIPE_OFFSET + idx * diff.spacing;
          const screenX = FOX_X + (pipeWorldX - worldX);

          if (idx >= state.nextPipeToScore && screenX + PIPE_W / 2 < FOX_X) {
            state.nextPipeToScore = idx + 1;
            state.score += 1;
            if (state.score > state.bestScore) state.bestScore = state.score;
            playTone('score');
            updateLeaderboard();
          }

          if (!invuln && FOX_X + FOX_R - 4 > screenX && FOX_X - FOX_R + 4 < screenX + PIPE_W) {
            const gapY = getPipeGapY(state.seed, idx, diff.gap);
            if (state.foxY - FOX_R + 3 < gapY - diff.gap / 2 || state.foxY + FOX_R - 3 > gapY + diff.gap / 2) {
              triggerCrash();
              break;
            }
          }
        }
      }
    } else if (state.foxPhase === 'ready' || (state.mode === 'royale' && elapsed < 0)) {
      state.foxY = 220 + Math.sin(timeSec * 4) * 8;
      state.foxVy = 0;
    }

    for (const p of state.players.values()) {
      p.displayY += (p.targetY - p.displayY) * Math.min(1, dt * 16);
    }

    if (!state.solo && now - state.lastNetSync > 40) {
      state.lastNetSync = now;
      socket.emit('player:update', {
        y: state.foxY,
        vy: state.foxVy,
        alive: state.foxPhase === 'flying',
        invuln: now < state.invulnUntil,
        score: state.score
      });
    }

    drawScene(elapsed, diff, timeSec);

    let leaderId = state.solo ? 'me' : socket.id;
    let topScore = state.score;
    for (const p of state.players.values()) {
      if (p.score > topScore) {
        topScore = p.score;
        leaderId = p.id;
      }
    }

    for (const p of state.players.values()) {
      if (!p.alive && state.mode === 'endless') continue;
      drawFox(ctx, FOX_X, p.displayY, p.vy, p.skin, {
        ghost: true,
        dead: !p.alive,
        invuln: p.invuln,
        label: p.name,
        crown: topScore > 0 && p.id === leaderId,
        timeSec
      });
    }

    if (state.foxPhase !== 'spectating') {
      drawFox(ctx, FOX_X, state.foxY, state.foxVy, selectedSkin, {
        dead: state.foxPhase === 'dead',
        invuln: now < state.invulnUntil,
        flapTimer: state.flapTimer,
        label: getPlayerName(),
        crown: topScore > 0 && leaderId === (state.solo ? 'me' : socket.id),
        timeSec
      });
    }

    ctx.font = 'bold 42px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.strokeText(String(state.score), W / 2, 60);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(state.score), W / 2, 60);

    requestAnimationFrame(gameLoop);
  }

  socket.on('lobby:rooms', (rooms) => {
    cachedRooms = rooms || [];
    renderServerList();
  });

  socket.on('room:state', (room) => {
    if (!state.inGame || state.solo) return;
    applyRoomState(room, false);
  });

  socket.on('player:remote_update', (u) => {
    const p = state.players.get(u.id);
    if (!p) return;
    p.targetY = u.y;
    p.vy = u.vy;
    p.alive = u.alive;
    p.invuln = u.invuln;
    p.score = u.score;
    p.bestScore = u.bestScore;
    updateLeaderboard();
  });

  socket.on('room:round_over', (data) => {
    state.roomPhase = 'round_over';
    const isHost = state.hostId === socket.id;
    updateOverlay({
      title: `${data.winnerName} Wins!`,
      subtitle: isHost ? 'Click "Play Again" above to start the next round.' : 'Waiting for host to start the next round...',
      extra: `Your score: ${state.score}`
    });
    if (isHost) {
      hostStartBtn.classList.remove('hidden');
      hostStartBtn.textContent = 'Play Again';
    }
    updateLeaderboard();
  });

  socket.on('chat:message', appendChatMessage);

  const urlRoom = new URLSearchParams(window.location.search).get('room');
  if (urlRoom) {
    directCodeInput.value = urlRoom.toUpperCase();
    socket.once('lobby:rooms', (rooms) => {
      const target = rooms.find((r) => r.id === urlRoom.toUpperCase());
      if (target) {
        attemptJoinRoom(target);
      } else {
        showToast(`Room ${urlRoom.toUpperCase()} was not found.`);
      }
    });
  }
})();
'use strict';
/* ============================================================
 * Buscaminas
 * - Primer clic nunca es mina y siempre abre área (zona 3x3 libre)
 * - Revelado en cascada ITERATIVO (pila explícita, sin recursión)
 * - Modo "sin adivinanzas": genera y valida con solucionador lógico
 *   (reglas básicas + subconjuntos), reintentando hasta hallar un
 *   tablero resoluble desde la apertura inicial.
 * ============================================================ */

const DIFFS = {
  facil:   { rows: 9,  cols: 9,  mines: 10, label: 'Principiante' },
  medio:   { rows: 16, cols: 16, mines: 40, label: 'Intermedio' },
  dificil: { rows: 16, cols: 30, mines: 99, label: 'Experto' },
};
const BEST_KEY = 'buscaminas_best_v1';
const APP_VERSION = 'v1.4';

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const flagsLeftEl = $('flagsLeft');
const timerEl = $('timer');
const statusMsg = $('statusMsg');
const faceBtn = $('faceBtn');
const overlay = $('overlay');

const state = {
  diffKey: 'facil',
  rows: 9, cols: 9, mines: 10,
  mine: null,      // Uint8Array(1 = mina)
  adj: null,       // Uint8Array(0-8)
  revealed: null,  // Uint8Array
  flagged: null,   // Uint8Array
  revealedCount: 0,
  flagCount: 0,
  started: false,  // ya se hizo el primer clic (tablero generado)
  over: false,
  won: false,
  startTs: 0,
  elapsed: 0,
  timerId: null,
  generating: false,
  noGuess: true,
  flagMode: false, // para táctil
  blastIdx: -1,    // mina que explotó (se pinta 💥, el resto 💣)
  modalTimer: null, // retardo del modal de derrota para ver la explosión
  storageOK: true, // false si localStorage está bloqueado (récords desactivados)
};

/* ---------- utilidades de índice / vecinos ---------- */
const idx = (r, c) => r * state.cols + c;
const inBounds = (r, c) => r >= 0 && r < state.rows && c >= 0 && c < state.cols;

function forEachNeighbor(i, rows, cols, cb) {
  const r = Math.floor(i / cols), c = i % cols;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) cb(nr * cols + nc);
    }
  }
}

function neighborsOf(i) {
  const out = [];
  forEachNeighbor(i, state.rows, state.cols, (n) => out.push(n));
  return out;
}

/** Zona segura 3x3 alrededor del primer clic (recortada en bordes). */
function safeZone(firstIdx) {
  const zone = new Set([firstIdx]);
  forEachNeighbor(firstIdx, state.rows, state.cols, (n) => zone.add(n));
  return zone;
}

/* ---------- generación de minas ---------- */
function placeMinesRandom(mine, total, mines, excludedSet) {
  mine.fill(0);
  const candidates = [];
  for (let i = 0; i < total; i++) if (!excludedSet.has(i)) candidates.push(i);
  // Fisher-Yates parcial
  for (let i = 0; i < mines; i++) {
    const j = i + Math.floor(Math.random() * (candidates.length - i));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    mine[candidates[i]] = 1;
  }
}

function computeAdj(mine, adj, rows, cols) {
  adj.fill(0);
  for (let i = 0; i < mine.length; i++) {
    if (!mine[i]) continue;
    forEachNeighbor(i, rows, cols, (n) => { adj[n]++; });
  }
}

/**
 * Apertura inicial en cascada — ITERATIVA con pila explícita.
 * Devuelve la lista de casillas reveladas. Nunca usa recursión.
 */
function floodRevealIterative(startIdx, mine, adj, revealed, rows, cols) {
  const opened = [];
  if (revealed[startIdx] || mine[startIdx]) return opened;
  const stack = [startIdx];
  while (stack.length) {
    const cur = stack.pop();
    if (revealed[cur] || mine[cur]) continue;
    revealed[cur] = 1;
    opened.push(cur);
    if (adj[cur] === 0) {
      const r = Math.floor(cur / cols), c = cur % cols;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr, nc = c + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const n = nr * cols + nc;
          if (!revealed[n] && !mine[n]) stack.push(n);
        }
      }
    }
  }
  return opened;
}

/* ---------- solucionador lógico (para garantizar "sin adivinanzas") ---------- */
/**
 * Simula un jugador perfecto que solo usa lógica (sin adivinar):
 *  1) Regla básica: si nº − banderas == 0 → vecinos tapados seguros.
 *     Si nº − banderas == tapados restantes → todos son minas.
 *  2) Regla de subconjuntos: si tapados(A) ⊆ tapados(B),
 *     la diferencia revela minas o casillas seguras.
 * Devuelve true si desde la apertura inicial se resuelve todo el tablero.
 * NO mira `mine` salvo para revelar lo deducido como seguro (como haría
 * el juego real). Las deducciones son sanas, así que nunca marcará mal.
 */
function isSolvableFrom(mine, adj, rows, cols, startIdx, totalMines) {
  const total = rows * cols;
  const revealed = new Uint8Array(total);
  const flagged = new Uint8Array(total);

  floodRevealIterative(startIdx, mine, adj, revealed, rows, cols);

  const countRevealed = () => {
    let n = 0;
    for (let i = 0; i < total; i++) n += revealed[i];
    return n;
  };

  const coveredOf = (i) => {
    const out = [];
    forEachNeighbor(i, rows, cols, (n) => { if (!revealed[n] && !flagged[n]) out.push(n); });
    return out;
  };
  const flaggedAround = (i) => {
    let n = 0;
    forEachNeighbor(i, rows, cols, (m) => { n += flagged[m]; });
    return n;
  };
  const isFrontier = (i) =>
    revealed[i] && adj[i] > 0 && coveredOf(i).length > 0;

  for (let iter = 0; iter < 1000; iter++) {
    if (countRevealed() === total - totalMines) {
      // Verificar que las banderas sean correctas (sanidad del solver)
      for (let i = 0; i < total; i++) if (flagged[i] && !mine[i]) return false;
      return true;
    }
    let progressed = false;

    // --- Fase 1: reglas básicas ---
    const toReveal = [];
    const toFlag = [];
    for (let i = 0; i < total; i++) {
      if (!isFrontier(i)) continue;
      const cov = coveredOf(i);
      const rem = adj[i] - flaggedAround(i);
      if (rem < 0) return false; // tablero inconsistente (no debería pasar)
      if (rem === 0) for (const c of cov) toReveal.push(c);
      else if (rem === cov.length) for (const c of cov) toFlag.push(c);
    }
    const applyFlags = [...new Set(toFlag)].filter((c) => !flagged[c]);
    if (applyFlags.length) {
      for (const c of applyFlags) flagged[c] = 1;
      progressed = true;
    }
    const applyReveal = [...new Set(toReveal)].filter((c) => !revealed[c] && !flagged[c]);
    if (applyReveal.length) {
      for (const c of applyReveal) {
        if (mine[c]) return false; // la lógica dijo "seguro" pero era mina → bug
        floodRevealIterative(c, mine, adj, revealed, rows, cols);
      }
      progressed = true;
    }
    if (progressed) continue;

    // --- Fase 2: subconjuntos (solo si lo básico se estancó) ---
    const frontier = [];
    for (let i = 0; i < total; i++) if (isFrontier(i)) frontier.push(i);
    const covCache = new Map();
    for (const f of frontier) covCache.set(f, coveredOf(f));

    let foundSafe = null;
    let foundMines = null;
    outer:
    for (let a = 0; a < frontier.length; a++) {
      for (let b = 0; b < frontier.length; b++) {
        if (a === b) continue;
        const A = covCache.get(frontier[a]);
        const B = covCache.get(frontier[b]);
        if (A.length === 0 || B.length <= A.length) continue;
        const setB = new Set(B);
        let isSubset = true;
        for (const x of A) if (!setB.has(x)) { isSubset = false; break; }
        if (!isSubset) continue;
        const diff = B.filter((x) => !A.includes(x));
        if (!diff.length) continue;
        const ra = adj[frontier[a]] - flaggedAround(frontier[a]);
        const rb = adj[frontier[b]] - flaggedAround(frontier[b]);
        const rdiff = rb - ra;
        if (rdiff === 0) { foundSafe = diff; break outer; }
        if (rdiff === diff.length) { foundMines = diff; break outer; }
      }
    }
    if (foundMines) {
      for (const c of foundMines) flagged[c] = 1;
      continue;
    }
    if (foundSafe) {
      for (const c of foundSafe) {
        if (!revealed[c] && !flagged[c]) {
          if (mine[c]) return false;
          floodRevealIterative(c, mine, adj, revealed, rows, cols);
        }
      }
      continue;
    }
    return false; // estancado: haría falta adivinar
  }
  return false;
}

/** Genera el tablero; si noGuess, reintenta hasta que el solver lo resuelva. */
async function generateBoard(firstIdx) {
  const { rows, cols, mines } = state;
  const total = rows * cols;
  const zone = safeZone(firstIdx);
  const mine = new Uint8Array(total);
  const adj = new Uint8Array(total);

  placeMinesRandom(mine, total, mines, zone);
  computeAdj(mine, adj, rows, cols);
  if (!state.noGuess) return { mine, adj, guaranteed: false };

  const maxAttempts = total > 250 ? 60 : 150;
  if (isSolvableFrom(mine, adj, rows, cols, firstIdx, mines)) {
    return { mine, adj, guaranteed: true };
  }
  statusMsg.textContent = '🔍 Buscando tablero resoluble sin adivinar…';
  for (let attempt = 1; attempt < maxAttempts; attempt++) {
    placeMinesRandom(mine, total, mines, zone);
    computeAdj(mine, adj, rows, cols);
    if (isSolvableFrom(mine, adj, rows, cols, firstIdx, mines)) {
      return { mine, adj, guaranteed: true };
    }
    if (attempt % 12 === 0) {
      statusMsg.textContent = `🔍 Buscando tablero resoluble… (intento ${attempt})`;
      await new Promise((r) => setTimeout(r, 0)); // ceder para pintar UI
    }
  }
  return { mine, adj, guaranteed: false }; // fallback: el mejor esfuerzo
}

/* ---------- render / juego ---------- */
function buildGrid() {
  boardEl.style.setProperty('--cols', state.cols);
  boardEl.style.gridTemplateColumns = `repeat(${state.cols}, var(--cell-size))`;
  boardEl.innerHTML = '';
  const frag = document.createDocumentFragment();
  const total = state.rows * state.cols;
  for (let i = 0; i < total; i++) {
    const b = document.createElement('button');
    b.className = 'cell';
    b.dataset.i = i;
    b.setAttribute('role', 'gridcell');
    b.setAttribute('aria-label', `Casilla ${i + 1}`);
    frag.appendChild(b);
  }
  boardEl.appendChild(frag);
  paintAll();
}

function cellEls() { return boardEl.children; }

function paintCell(i) {
  const el = cellEls()[i];
  if (!el) return;
  el.classList.remove('open', 'flagged', 'blast', 'wrong-flag', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8');
  el.textContent = '';
  if (state.revealed[i]) {
    el.classList.add('open');
    if (state.mine[i]) {
      const isBlast = i === state.blastIdx;
      el.textContent = isBlast ? '💥' : '💣';
      if (isBlast) el.classList.add('blast');
    }
    else if (state.adj[i] > 0) {
      el.textContent = state.adj[i];
      el.classList.add('n' + state.adj[i]);
    }
  } else if (state.flagged[i]) {
    el.classList.add('flagged');
    el.textContent = '🚩';
  }
}

function paintAll() {
  const total = state.rows * state.cols;
  for (let i = 0; i < total; i++) paintCell(i);
  flagsLeftEl.textContent = state.mines - state.flagCount;
}

function resetTimer() {
  clearInterval(state.timerId);
  state.timerId = null;
  state.elapsed = 0;
  timerEl.textContent = '0';
}
function startTimer() {
  resetTimer();
  state.startTs = Date.now();
  state.timerId = setInterval(() => {
    state.elapsed = Math.floor((Date.now() - state.startTs) / 1000);
    if (state.elapsed > 9999) state.elapsed = 9999;
    timerEl.textContent = state.elapsed;
  }, 200);
}
function stopTimer(finalize = false) {
  if (finalize && state.startTs) {
    state.elapsed = Math.min(9999, Math.floor((Date.now() - state.startTs) / 1000));
    timerEl.textContent = state.elapsed;
  }
  clearInterval(state.timerId);
  state.timerId = null;
}

function newGame() {
  const total = state.rows * state.cols;
  state.mine = new Uint8Array(total);
  state.adj = new Uint8Array(total);
  state.revealed = new Uint8Array(total);
  state.flagged = new Uint8Array(total);
  state.revealedCount = 0;
  state.flagCount = 0;
  state.started = false;
  state.over = false;
  state.won = false;
  state.generating = false;
  state.blastIdx = -1;
  clearTimeout(state.modalTimer);
  state.modalTimer = null;
  resetTimer();
  faceBtn.textContent = '🙂';
  faceBtn.className = 'face';
  overlay.classList.add('hidden');
  buildGrid();
  statusMsg.textContent = 'Haz clic en cualquier casilla para empezar. El primer clic nunca es mina y abre un área.';
}

async function ensureBoard(firstIdx) {
  if (state.started || state.generating) return;
  state.generating = true;
  const { mine, adj, guaranteed } = await generateBoard(firstIdx);
  state.mine = mine;
  state.adj = adj;
  state.started = true;
  state.generating = false;
  startTimer();
  if (state.noGuess) {
    statusMsg.textContent = guaranteed
      ? '✅ Tablero verificable sin adivinar (solucionador lógico). ¡A jugar!'
      : '⚠️ No se halló tablero 100% lógico en el límite de intentos; este podría exigir alguna deducción profunda.';
  }
}

/** Revelado de gameplay: usa la cascada iterativa compartida. */
function revealCell(i) {
  if (state.over || state.flagged[i] || state.revealed[i]) return;
  if (state.mine[i]) { loseGame(i); return; }
  const opened = floodRevealIterative(i, state.mine, state.adj, state.revealed, state.rows, state.cols);
  state.revealedCount += opened.length;
  for (const c of opened) paintCell(c);
  checkWin();
}

function toggleFlag(i) {
  if (state.over || state.revealed[i]) return;
  state.flagged[i] = state.flagged[i] ? 0 : 1;
  state.flagCount += state.flagged[i] ? 1 : -1;
  paintCell(i);
  flagsLeftEl.textContent = state.mines - state.flagCount;
}

/** Chord: clic en número ya abierto para revelar vecinos si hay banderas suficientes. */
function chord(i) {
  if (state.over || !state.revealed[i] || state.adj[i] === 0) return;
  let flags = 0;
  const nbs = neighborsOf(i);
  for (const n of nbs) flags += state.flagged[n];
  if (flags !== state.adj[i]) {
    statusMsg.textContent = `Chord: ese ${state.adj[i]} necesita ${state.adj[i]} banderas (hay ${flags}).`;
    return;
  }
  for (const n of nbs) {
    if (state.revealed[n] || state.flagged[n]) continue;
    if (state.mine[n]) { loseGame(n); return; }
  }
  for (const n of nbs) {
    if (!state.revealed[n] && !state.flagged[n]) {
      const opened = floodRevealIterative(n, state.mine, state.adj, state.revealed, state.rows, state.cols);
      state.revealedCount += opened.length;
      for (const c of opened) paintCell(c);
    }
  }
  checkWin();
}

function checkWin() {
  if (state.over) return;
  if (state.revealedCount === state.rows * state.cols - state.mines) winGame();
}

function revealAllMines(blastIdx) {
  state.blastIdx = blastIdx;
  const total = state.rows * state.cols;
  for (let i = 0; i < total; i++) {
    if (i === blastIdx) continue; // la mina que explotó se pinta al final
    if (state.mine[i] && !state.flagged[i]) {
      state.revealed[i] = 1;
      paintCell(i);
    } else if (!state.mine[i] && state.flagged[i]) {
      const el = cellEls()[i];
      el.classList.add('wrong-flag');
      el.textContent = '❌';
    }
  }
  // La mina pisada: se revela como 💥 con fondo rojo y se lleva a la vista
  if (blastIdx >= 0 && cellEls()[blastIdx]) {
    state.revealed[blastIdx] = 1;
    state.flagged[blastIdx] = 0;
    paintCell(blastIdx);
    cellEls()[blastIdx].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function endModal(win) {
  const t = state.elapsed;
  $('modalEmoji').textContent = win ? '🎉' : '💥';
  $('modalTitle').textContent = win ? '¡Ganaste!' : '¡Boom! Mina';
  $('modalText').textContent = win
    ? `Tablero ${state.cols}×${state.rows} con ${state.mines} minas en ${t}s con ${state.flagCount} banderas.`
    : `Tablero ${state.cols}×${state.rows} · sobreviviste ${t}s. Prueba de nuevo.`;
  overlay.classList.remove('hidden');
}

function loseGame(blastIdx) {
  state.over = true;
  state.won = false;
  stopTimer(true);
  revealAllMines(blastIdx);
  faceBtn.textContent = '😵';
  faceBtn.className = 'face lose';
  statusMsg.textContent = '💥 Pisaste una mina. Pulsa 🙂 o “Jugar de nuevo”.';
  // Retrasar el modal para que se vea la explosión antes de que tape el tablero
  clearTimeout(state.modalTimer);
  state.modalTimer = setTimeout(() => endModal(false), 1400);
}

function winGame() {
  state.over = true;
  state.won = true;
  stopTimer(true);
  // Auto-banderas en minas restantes
  const total = state.rows * state.cols;
  for (let i = 0; i < total; i++) {
    if (state.mine[i] && !state.flagged[i]) {
      state.flagged[i] = 1;
      state.flagCount++;
      paintCell(i);
    }
  }
  flagsLeftEl.textContent = state.mines - state.flagCount;
  faceBtn.textContent = '😎';
  faceBtn.className = 'face win';
  const isRecord = saveBest();
  statusMsg.textContent = isRecord
    ? `🎉 ¡Nuevo récord en ${bestLabel(bestKey())}: ${state.elapsed}s!`
    : `🎉 ¡Resuelto en ${state.elapsed}s! Récords abajo.`;
  endModal(true);
}

/* ---------- récords ---------- */
function storageAvailable() {
  try {
    const probe = '__buscaminas_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return true;
  } catch { return false; }
}
// Copia en memoria: si el navegador bloquea localStorage, los récords
// igual se muestran durante la sesión.
let memoryBest = null;
function loadBest() {
  if (memoryBest) return { ...memoryBest };
  try { memoryBest = JSON.parse(localStorage.getItem(BEST_KEY)) || {}; }
  catch { memoryBest = {}; }
  return { ...memoryBest };
}
/** Clave del récord actual: clásicas + personalizados (por dimensiones y minas). */
function bestKey() {
  if (state.diffKey === 'custom') return `custom_${state.cols}x${state.rows}_${state.mines}`;
  return state.diffKey;
}
function bestLabel(key) {
  if (key === 'facil') return 'Principiante';
  if (key === 'medio') return 'Intermedio';
  if (key === 'dificil') return 'Experto';
  const m = /^custom_(\d+)x(\d+)_(\d+)$/.exec(key || '');
  if (m) return `Custom ${m[1]}×${m[2]} (${m[3]} minas)`;
  return key;
}
function saveBest() {
  const key = bestKey();
  const best = loadBest();
  let isRecord = false;
  try {
    // Un 0 (o valor inválido) nunca puede batirse: se trata como "sin récord"
    // para que el próximo triunfo real lo reemplace.
    if (typeof best[key] !== 'number' || !(best[key] > 0) || state.elapsed < best[key]) {
      best[key] = state.elapsed;
      memoryBest = best;
      try { localStorage.setItem(BEST_KEY, JSON.stringify(best)); } catch { /* sin almacenamiento */ }
      isRecord = true;
    } else {
      memoryBest = best;
    }
  } catch { /* sin almacenamiento */ }
  renderBest();
  return isRecord;
}
function renderBest() {
  const best = loadBest();
  const order = ['facil', 'medio', 'dificil'];
  const customs = Object.keys(best).filter((k) => !order.includes(k)).sort();
  const el = $('bestList');
  if (!el) return;
  const li = (k) =>
    `<li>${bestLabel(k)}: <strong>${best[k] > 0 ? best[k] + 's' : '—'}</strong></li>`;
  el.innerHTML = order.map(li).join('') + customs.map(li).join('');
  const note = $('storeNote');
  if (note) {
    note.textContent = state.storageOK
      ? ''
      : '⚠️ Tu navegador bloquea el almacenamiento: los récords solo se verán en esta sesión.';
  }
  const ver = $('appVer');
  if (ver) ver.textContent = `${APP_VERSION} · récords: ${state.storageOK ? 'activados' : 'desactivados'}`;
}

/* ---------- eventos ---------- */
function setDifficulty(key) {
  document.querySelectorAll('.diff').forEach((b) =>
    b.classList.toggle('active', b.dataset.diff === key));
  $('customRow').classList.toggle('hidden', key !== 'custom');
  state.diffKey = key;
  if (key !== 'custom') {
    state.rows = DIFFS[key].rows;
    state.cols = DIFFS[key].cols;
    state.mines = DIFFS[key].mines;
    newGame();
  }
  renderBest();
}

function applyCustom() {
  let rows = Math.max(8, Math.min(30, parseInt($('inRows').value, 10) || 12));
  let cols = Math.max(8, Math.min(30, parseInt($('inCols').value, 10) || 12));
  const maxMines = rows * cols - 9; // deja libre la zona 3x3 del primer clic
  let mines = parseInt($('inMines').value, 10) || 20;
  mines = Math.max(5, Math.min(maxMines, mines));
  $('inRows').value = rows; $('inCols').value = cols; $('inMines').value = mines;
  state.rows = rows; state.cols = cols; state.mines = mines;
  state.diffKey = 'custom';
  newGame();
  statusMsg.textContent = `Tablero personalizado ${cols}×${rows} con ${mines} minas. Primer clic seguro.`;
}

let pressTimer = null;
let pressFired = false;

boardEl.addEventListener('contextmenu', (e) => e.preventDefault());

boardEl.addEventListener('pointerdown', (e) => {
  const t = e.target.closest('.cell');
  if (!t) return;
  pressFired = false;
  if (e.pointerType === 'touch') {
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      pressFired = true;
      const i = +t.dataset.i;
      flagViaAction(i);
      if (navigator.vibrate) navigator.vibrate(30);
    }, 450);
  }
});
boardEl.addEventListener('pointerup', (e) => { clearTimeout(pressTimer); });
boardEl.addEventListener('pointercancel', () => { clearTimeout(pressTimer); });

boardEl.addEventListener('click', async (e) => {
  const t = e.target.closest('.cell');
  if (!t || state.over || state.generating) return;
  if (pressFired) { pressFired = false; return; } // era pulsación larga → ya puso bandera
  const i = +t.dataset.i;
  if (!state.started) {
    await ensureBoard(i); // el tablero nace aquí: primer clic define zona segura
    if (!state.started) return;
  }
  if (state.flagMode) { toggleFlag(i); return; }
  if (state.revealed[i]) chord(i);
  else if (!state.flagged[i]) revealCell(i);
  else if (state.flagMode === false && state.flagged[i]) { /* clic en bandera: nada */ }
});

boardEl.addEventListener('contextmenu', () => {});
boardEl.addEventListener('auxclick', async (e) => {
  if (e.button !== 1) return; // botón central → chord; el derecho se gestiona en mousedown
  const t = e.target.closest('.cell');
  if (!t || state.over) return;
  e.preventDefault();
  const i = +t.dataset.i;
  if (!state.started) {
    await ensureBoard(i);
    if (!state.started) return;
    revealCell(i); // el clic central inaugural también genera + revela
    return;
  }
  if (state.revealed[i]) chord(i);
  else toggleFlag(i);
});
// Click derecho clásico (algunos navegadores no disparan auxclick con botón 2 en Windows)
boardEl.addEventListener('mousedown', async (e) => {
  if (e.button !== 2) return;
  const t = e.target.closest('.cell');
  if (!t || state.over || state.generating) return;
  e.preventDefault();
  const i = +t.dataset.i;
  if (!state.started) {
    await ensureBoard(i);
    if (!state.started) return;
    // No revelar con derecho: solo bandera
    flagViaAction(i);
    return;
  }
  if (state.revealed[i]) chord(i);
  else toggleFlag(i);
});

async function flagViaAction(i) {
  if (state.over) return;
  if (!state.started) {
    await ensureBoard(i);
    if (!state.started) return;
  }
  toggleFlag(i);
}

document.querySelectorAll('.diff').forEach((b) =>
  b.addEventListener('click', () => setDifficulty(b.dataset.diff)));
$('applyCustom').addEventListener('click', applyCustom);
$('newGame').addEventListener('click', newGame);
faceBtn.addEventListener('click', newGame);
$('modalBtn').addEventListener('click', newGame);
$('noGuess').addEventListener('change', (e) => {
  state.noGuess = e.target.checked;
  statusMsg.textContent = state.noGuess
    ? 'Modo sin adivinanzas activado: el próximo tablero se validará con el solucionador.'
    : 'Modo clásico: los tableros pueden exigir adivinar.';
});
$('flagModeBtn').addEventListener('click', (e) => {
  state.flagMode = !state.flagMode;
  e.target.textContent = state.flagMode ? '🚩 modo: ON' : '🚩 modo: OFF';
  e.target.classList.toggle('on', state.flagMode);
});
$('clearBest').addEventListener('click', () => {
  memoryBest = {};
  try { localStorage.removeItem(BEST_KEY); } catch { /* sin almacenamiento */ }
  renderBest();
});

/* ---------- init ---------- */
state.noGuess = $('noGuess').checked;
state.storageOK = storageAvailable();
newGame();
renderBest();

// Exponer núcleo para pruebas / depuración en consola
window.Mines = {
  floodRevealIterative, isSolvableFrom, placeMinesRandom, computeAdj, forEachNeighbor,
};

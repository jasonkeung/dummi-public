import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  Coins,
  Heart,
  Layers,
  Trophy,
  Pause,
  Play,
  Target,
  Swords,
  Timer,
  Flame,
  Crosshair,
  X,
  Check,
  RotateCcw,
} from 'lucide-react';
import {
  TILE,
  COLS,
  ROWS,
  CANVAS_W,
  CANVAS_H,
  STARTING_GOLD,
  STARTING_LIVES,
  TOWER_TYPES,
  ENEMY_TYPES,
  isPathTile,
  createEnemy,
  buildWaveQueue,
  stepEnemies,
  findTarget,
  distance,
  nextId,
  towerDps,
  isBossWave,
} from './engine';
import { useGamesSettings } from '../GamesSettingsContext';
import '../games-theme.css';
import './towerdefense.css';

const BEST_WAVE_KEY = 'jk-games:towerdefense:best-wave';

function getBestWave() {
  try {
    const raw = window.localStorage.getItem(BEST_WAVE_KEY);
    const n = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function persistBestWave(n) {
  try {
    window.localStorage.setItem(BEST_WAVE_KEY, String(n));
  } catch {
    // localStorage unavailable (private mode, etc.) — best-wave just won't persist.
  }
}

function createInitialSim() {
  return {
    towers: [],
    enemies: [],
    projectiles: [],
    popups: [],
    spawnQueue: [],
    waveTimer: 0,
    gold: STARTING_GOLD,
    lives: STARTING_LIVES,
    wave: 1,
    waveActive: false,
    gameOver: false,
    pendingToast: null,
  };
}

function tileCenter(col, row) {
  return { x: col * TILE + TILE / 2, y: row * TILE + TILE / 2 };
}

function drawScarecrow(ctx, x, y, def) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#7a5230';
  ctx.fillRect(-3, -14, 6, 26);
  ctx.strokeStyle = '#7a5230';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-14, -4);
  ctx.lineTo(14, -4);
  ctx.stroke();
  ctx.fillStyle = def.color;
  ctx.beginPath();
  ctx.arc(0, -20, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8a3d2a';
  ctx.beginPath();
  ctx.moveTo(-11, -24);
  ctx.lineTo(11, -24);
  ctx.lineTo(0, -34);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#3a2a1a';
  ctx.beginPath();
  ctx.arc(-3, -20, 1.4, 0, Math.PI * 2);
  ctx.arc(3, -20, 1.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBeehive(ctx, x, y, def) {
  ctx.save();
  ctx.translate(x, y);
  const r = 13;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 6;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = def.color;
  ctx.fill();
  ctx.strokeStyle = def.accent;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = def.accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-8, -3);
  ctx.lineTo(8, -3);
  ctx.moveTo(-9, 3);
  ctx.lineTo(9, 3);
  ctx.stroke();
  ctx.restore();
}

function drawCannon(ctx, x, y, def) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#4f7a3a';
  ctx.beginPath();
  ctx.arc(0, 0, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = def.color;
  ctx.beginPath();
  ctx.arc(0, 0, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = def.accent;
  ctx.beginPath();
  ctx.arc(0, 0, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const TOWER_DRAW = { scarecrow: drawScarecrow, beehive: drawBeehive, cannon: drawCannon };

function drawEnemy(ctx, e, now) {
  const def = ENEMY_TYPES[e.type];
  ctx.save();
  ctx.translate(e.x, e.y);
  if (e.boss) {
    const pulse = 0.6 + 0.4 * Math.sin(now / 180);
    ctx.beginPath();
    ctx.arc(0, 0, e.radius + 5, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 90, 90, ${0.35 + pulse * 0.35})`;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
  ctx.fillStyle = def.color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath();
  ctx.arc(-e.radius * 0.32, -e.radius * 0.15, 1.6, 0, Math.PI * 2);
  ctx.arc(e.radius * 0.32, -e.radius * 0.15, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const barW = e.radius * 2;
  const barX = e.x - e.radius;
  const barY = e.y - e.radius - 9;
  ctx.fillStyle = 'rgba(40,30,20,0.55)';
  ctx.fillRect(barX, barY, barW, 4);
  const pct = Math.max(0, e.hp / e.maxHp);
  ctx.fillStyle = pct > 0.5 ? '#6fae4f' : pct > 0.25 ? '#d9a53c' : '#c9503c';
  ctx.fillRect(barX, barY, barW * pct, 4);
}

function TowerDefenseApp() {
  const { theme } = useGamesSettings();

  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const simRef = useRef(createInitialSim());
  const pendingRef = useRef(null);
  const selectedTowerRef = useRef(null);
  const speedRef = useRef(1);
  const pausedRef = useRef(false);
  const rafRef = useRef(null);
  const lastTsRef = useRef(null);
  const livesRef = useRef(STARTING_LIVES);
  const bestWaveRef = useRef(getBestWave());
  const viewRef = useRef({ scale: 1, dpr: 1, cw: CANVAS_W, ch: CANVAS_H });

  const [gold, setGold] = useState(STARTING_GOLD);
  const [lives, setLives] = useState(STARTING_LIVES);
  const [wave, setWave] = useState(1);
  const [bestWave, setBestWave] = useState(bestWaveRef.current);
  const [waveActive, setWaveActive] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [paused, setPaused] = useState(false);
  const [selectedTower, setSelectedTower] = useState(null);
  const [selectedPlacedTowerId, setSelectedPlacedTowerId] = useState(null);
  const [pendingTile, setPendingTile] = useState(null);
  const [speed, setSpeed] = useState(1);
  const [message, setMessage] = useState('');
  const [banner, setBanner] = useState('');
  const [hitFlash, setHitFlash] = useState(false);
  const messageTimerRef = useRef(null);
  const bannerTimerRef = useRef(null);
  const hitFlashTimerRef = useRef(null);

  useEffect(() => { selectedTowerRef.current = selectedTower; }, [selectedTower]);
  useEffect(() => { speedRef.current = speed; }, [speed]);
  useEffect(() => { pausedRef.current = paused; }, [paused]);

  useEffect(() => () => {
    clearTimeout(messageTimerRef.current);
    clearTimeout(bannerTimerRef.current);
    clearTimeout(hitFlashTimerRef.current);
  }, []);

  const flash = useCallback((text) => {
    setMessage(text);
    clearTimeout(messageTimerRef.current);
    messageTimerRef.current = setTimeout(() => setMessage(''), 1700);
  }, []);

  const bannerFlash = useCallback((text) => {
    setBanner(text);
    clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => setBanner(''), 2200);
  }, []);

  const triggerHitFlash = useCallback(() => {
    setHitFlash(true);
    clearTimeout(hitFlashTimerRef.current);
    hitFlashTimerRef.current = setTimeout(() => setHitFlash(false), 380);
  }, []);

  // Always upright — fit the fixed-aspect board into whatever space the
  // stage has, without rotating it. The grid itself is portrait-shaped
  // (see engine.js) and the HUD/dock are kept compact (see CSS) so the
  // board fills as much of the screen as possible.
  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const availW = stage.clientWidth;
    const availH = stage.clientHeight;
    if (availW <= 0 || availH <= 0) return;
    const scale = Math.min(availW / CANVAS_W, availH / CANVAS_H);
    const cw = CANVAS_W * scale;
    const ch = CANVAS_H * scale;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    viewRef.current = { scale, dpr, cw, ch };
  }, []);

  useLayoutEffect(() => {
    resizeCanvas();
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', resizeCanvas);
      return () => window.removeEventListener('resize', resizeCanvas);
    }
    const observer = new ResizeObserver(resizeCanvas);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [resizeCanvas]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const sim = simRef.current;
    const { scale, dpr } = viewRef.current;
    const now = performance.now();

    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const onPath = isPathTile(col, row);
        if (onPath) {
          ctx.fillStyle = (col + row) % 2 === 0 ? '#c9a26e' : '#c39c66';
        } else {
          ctx.fillStyle = (col + row) % 2 === 0 ? '#8fae5c' : '#86a656';
        }
        ctx.fillRect(col * TILE, row * TILE, TILE, TILE);
        if (onPath) {
          ctx.strokeStyle = 'rgba(120, 90, 50, 0.25)';
          ctx.lineWidth = 1;
          ctx.strokeRect(col * TILE + 0.5, row * TILE + 0.5, TILE - 1, TILE - 1);
        }
      }
    }

    // little grass tufts for flavor
    ctx.fillStyle = 'rgba(60, 90, 40, 0.25)';
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        if (isPathTile(col, row)) continue;
        const seed = (col * 31 + row * 17) % 7;
        if (seed !== 0) continue;
        const cx = col * TILE + TILE * 0.3;
        const cy = row * TILE + TILE * 0.7;
        ctx.fillRect(cx, cy, 3, 8);
        ctx.fillRect(cx + 6, cy + 2, 3, 6);
      }
    }

    const pending = pendingRef.current;
    const armedType = selectedTowerRef.current;
    if (armedType && pending) {
      const def = TOWER_TYPES[armedType];
      const occupied = sim.towers.some((t) => t.col === pending.col && t.row === pending.row);
      const onPath = isPathTile(pending.col, pending.row);
      const affordable = sim.gold >= def.cost;
      const valid = !onPath && !occupied && affordable;
      const { x, y } = tileCenter(pending.col, pending.row);
      const pulse = 0.55 + 0.25 * Math.sin(now / 220);
      ctx.beginPath();
      ctx.arc(x, y, def.range, 0, Math.PI * 2);
      ctx.fillStyle = valid ? 'rgba(120, 200, 120, 0.14)' : 'rgba(210, 90, 90, 0.12)';
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = valid ? `rgba(90, 170, 90, ${pulse})` : `rgba(190, 80, 80, ${pulse})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = valid ? 'rgba(120, 200, 120, 0.35)' : 'rgba(210, 90, 90, 0.3)';
      ctx.fillRect(pending.col * TILE, pending.row * TILE, TILE, TILE);
    }

    for (const t of sim.towers) {
      const drawFn = TOWER_DRAW[t.type];
      const def = TOWER_TYPES[t.type];
      if (drawFn) drawFn(ctx, t.x, t.y, def);
      if (t.id === selectedPlacedTowerId) {
        ctx.beginPath();
        ctx.arc(t.x, t.y, TOWER_TYPES[t.type].range, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 215, 100, 0.65)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    for (const e of sim.enemies) drawEnemy(ctx, e, now);

    for (const p of sim.projectiles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 13px Nunito, sans-serif';
    for (const p of sim.popups) {
      const alpha = Math.max(0, Math.min(1, p.ttl / 0.9));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      ctx.globalAlpha = 1;
    }
  }, [selectedPlacedTowerId]);

  const update = useCallback((dt) => {
    const sim = simRef.current;
    if (sim.gameOver) return;

    for (let i = sim.popups.length - 1; i >= 0; i--) {
      const p = sim.popups[i];
      p.ttl -= dt;
      p.y += p.vy * dt;
      if (p.ttl <= 0) sim.popups.splice(i, 1);
    }

    if (sim.waveActive) {
      sim.waveTimer += dt;
      while (sim.spawnQueue.length && sim.spawnQueue[0].at <= sim.waveTimer) {
        const entry = sim.spawnQueue.shift();
        sim.enemies.push(createEnemy(entry.type, sim.wave));
      }

      const leaked = stepEnemies(sim.enemies, dt);
      for (const e of leaked) {
        sim.lives -= ENEMY_TYPES[e.type].lifeCost;
      }

      for (const t of sim.towers) {
        const def = TOWER_TYPES[t.type];
        t.cooldown -= dt;
        if (t.cooldown <= 0) {
          const target = findTarget({ x: t.x, y: t.y, range: def.range }, sim.enemies);
          if (target) {
            sim.projectiles.push({
              id: nextId(),
              x: t.x,
              y: t.y,
              targetId: target.id,
              ownerId: t.id,
              damage: def.damage,
              speed: def.projectileSpeed,
              splash: def.splash,
              color: def.color,
            });
            t.cooldown = 1 / def.fireRate;
          }
        }
      }

      for (let i = sim.projectiles.length - 1; i >= 0; i--) {
        const p = sim.projectiles[i];
        const target = sim.enemies.find((e) => e.id === p.targetId);
        if (!target) {
          sim.projectiles.splice(i, 1);
          continue;
        }
        const d = distance(p.x, p.y, target.x, target.y);
        const step = p.speed * dt;
        if (step >= d) {
          const owner = sim.towers.find((t) => t.id === p.ownerId);
          if (p.splash > 0) {
            for (const e of sim.enemies) {
              if (distance(target.x, target.y, e.x, e.y) <= p.splash) {
                e.hp -= p.damage;
                e.lastHitOwnerId = p.ownerId;
                if (owner) owner.dealt = (owner.dealt || 0) + p.damage;
              }
            }
          } else {
            target.hp -= p.damage;
            target.lastHitOwnerId = p.ownerId;
            if (owner) owner.dealt = (owner.dealt || 0) + p.damage;
          }
          sim.projectiles.splice(i, 1);
        } else {
          p.x += ((target.x - p.x) / d) * step;
          p.y += ((target.y - p.y) / d) * step;
        }
      }

      for (let i = sim.enemies.length - 1; i >= 0; i--) {
        if (sim.enemies[i].hp <= 0) {
          const dead = sim.enemies[i];
          sim.gold += dead.bounty;
          const owner = sim.towers.find((t) => t.id === dead.lastHitOwnerId);
          if (owner) owner.kills = (owner.kills || 0) + 1;
          sim.popups.push({ id: nextId(), x: dead.x, y: dead.y, text: `+${dead.bounty}`, color: '#ffd76a', ttl: 0.9, vy: -34 });
          sim.enemies.splice(i, 1);
        }
      }

      if (sim.lives <= 0) {
        sim.lives = 0;
        sim.gameOver = true;
        sim.waveActive = false;
      } else if (sim.waveActive && sim.spawnQueue.length === 0 && sim.enemies.length === 0) {
        sim.waveActive = false;
        const bonus = 20 + sim.wave * 5;
        sim.gold += bonus;
        sim.pendingToast = `Wave ${sim.wave} cleared! +${bonus}g`;
        sim.wave += 1;
      }
    }
  }, []);

  const syncUi = useCallback(() => {
    const sim = simRef.current;
    setGold(sim.gold);
    if (sim.lives < livesRef.current) triggerHitFlash();
    livesRef.current = sim.lives;
    setLives(sim.lives);
    setWave(sim.wave);
    setWaveActive(sim.waveActive);
    setGameOver(sim.gameOver);
    if (sim.wave > bestWaveRef.current) {
      bestWaveRef.current = sim.wave;
      setBestWave(sim.wave);
      persistBestWave(sim.wave);
    }
    if (sim.pendingToast) {
      flash(sim.pendingToast);
      sim.pendingToast = null;
    }
  }, [flash, triggerHitFlash]);

  useEffect(() => {
    const loop = (ts) => {
      if (lastTsRef.current == null) lastTsRef.current = ts;
      const rawDt = Math.min((ts - lastTsRef.current) / 1000, 0.05);
      lastTsRef.current = ts;
      const dt = rawDt * speedRef.current;
      if (!pausedRef.current) update(dt);
      draw();
      syncUi();
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [update, draw, syncUi]);

  const eventToTile = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_W / rect.width;
    const scaleY = CANVAS_H / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;
    return { col: Math.floor(x / TILE), row: Math.floor(y / TILE) };
  };

  const attemptPlace = useCallback((col, row) => {
    const sim = simRef.current;
    const armedType = selectedTowerRef.current;
    if (!armedType || sim.gameOver) return;
    const def = TOWER_TYPES[armedType];
    if (isPathTile(col, row)) {
      flash("Can't build on the path");
      return;
    }
    if (sim.towers.some((t) => t.col === col && t.row === row)) {
      flash('Tile already has a tower');
      return;
    }
    if (sim.gold < def.cost) {
      flash('Not enough gold');
      return;
    }
    const { x, y } = tileCenter(col, row);
    sim.towers.push({ id: nextId(), type: armedType, col, row, x, y, cooldown: 0, kills: 0, dealt: 0 });
    sim.gold -= def.cost;
    flash(`${def.emoji} ${def.name} planted`);
    pendingRef.current = null;
    setPendingTile(null);
  }, [flash]);

  const handlePointerMove = (e) => {
    if (e.pointerType !== 'mouse') return;
    if (!selectedTowerRef.current) return;
    if (simRef.current.gameOver) return;
    const { col, row } = eventToTile(e);
    if (col < 0 || row < 0 || col >= COLS || row >= ROWS) return;
    const prev = pendingRef.current;
    if (prev && prev.col === col && prev.row === row) return;
    pendingRef.current = { col, row };
    setPendingTile({ col, row });
  };

  const handlePointerLeave = (e) => {
    if (e.pointerType !== 'mouse') return;
    if (!selectedTowerRef.current) return;
    pendingRef.current = null;
    setPendingTile(null);
  };

  const handlePointerUp = (e) => {
    const sim = simRef.current;
    if (sim.gameOver) return;
    const { col, row } = eventToTile(e);
    if (col < 0 || row < 0 || col >= COLS || row >= ROWS) return;

    const armedType = selectedTowerRef.current;
    if (!armedType) {
      const existing = sim.towers.find((t) => t.col === col && t.row === row);
      setSelectedPlacedTowerId((prevId) => {
        if (existing) return prevId === existing.id ? null : existing.id;
        return null;
      });
      return;
    }

    const pending = pendingRef.current;
    const isSameTile = pending && pending.col === col && pending.row === row;
    if (!isSameTile) {
      pendingRef.current = { col, row };
      setPendingTile({ col, row });
      return;
    }
    attemptPlace(col, row);
  };

  const confirmPlacement = () => {
    if (!pendingRef.current) return;
    attemptPlace(pendingRef.current.col, pendingRef.current.row);
  };

  const cancelPlacement = () => {
    setSelectedTower(null);
    pendingRef.current = null;
    setPendingTile(null);
  };

  const sellTower = useCallback((tower) => {
    const sim = simRef.current;
    const def = TOWER_TYPES[tower.type];
    const refund = Math.floor(def.cost * 0.5);
    sim.gold += refund;
    sim.towers = sim.towers.filter((t) => t.id !== tower.id);
    flash(`Sold ${def.name} for ${refund}g`);
    setSelectedPlacedTowerId(null);
  }, [flash]);

  const startWave = () => {
    const sim = simRef.current;
    if (sim.waveActive || sim.gameOver) return;
    sim.spawnQueue = buildWaveQueue(sim.wave);
    sim.waveTimer = 0;
    sim.waveActive = true;
    if (isBossWave(sim.wave)) {
      bannerFlash('⚠️ Boss Wave — a Titan Beetle is inbound!');
    } else {
      flash(`Wave ${sim.wave} started`);
    }
  };

  const restart = () => {
    simRef.current = createInitialSim();
    livesRef.current = STARTING_LIVES;
    pendingRef.current = null;
    setSelectedTower(null);
    setSelectedPlacedTowerId(null);
    setPendingTile(null);
    setPaused(false);
    lastTsRef.current = null;
    setMessage('');
    setBanner('');
  };

  const toggleTower = (typeId) => {
    setSelectedPlacedTowerId(null);
    pendingRef.current = null;
    setPendingTile(null);
    setSelectedTower((prev) => (prev === typeId ? null : typeId));
  };

  const togglePause = () => setPaused((p) => !p);

  const sim = simRef.current;
  const armedDef = selectedTower ? TOWER_TYPES[selectedTower] : null;
  const activePlacedTower = selectedPlacedTowerId
    ? sim.towers.find((t) => t.id === selectedPlacedTowerId)
    : null;

  let pendingValid = null;
  if (pendingTile && armedDef) {
    const onPath = isPathTile(pendingTile.col, pendingTile.row);
    const occupied = sim.towers.some((t) => t.col === pendingTile.col && t.row === pendingTile.row);
    const afford = gold >= armedDef.cost;
    pendingValid = { onPath, occupied, afford, ok: !onPath && !occupied && afford };
  }

  const lowLives = lives > 0 && lives <= 5;
  const isNewBest = gameOver && wave >= bestWave;

  return (
    <div className="jk-games td-shell jk-game-shell" data-theme={theme}>
      <header className="td-topbar">
        <Link to="/games" className="td-icon-btn td-back" aria-label="Back to games">
          <ChevronLeft size={18} />
        </Link>
        <div className="td-title-wrap">
          <span className="td-title">🌾 Harvest Defense</span>
          <span className="td-subtitle">Endless farm defense</span>
        </div>
        <div className="td-hud-stats">
          <div className="td-chip td-chip-gold"><Coins size={14} /><span>{gold}</span></div>
          <div className={`td-chip td-chip-lives${lowLives ? ' warn' : ''}`}><Heart size={14} /><span>{lives}</span></div>
          <div className="td-chip td-chip-wave"><Layers size={14} /><span>Wave {wave}</span></div>
          {bestWave > 0 && (
            <div className="td-chip td-chip-best"><Trophy size={14} /><span>{bestWave}</span></div>
          )}
        </div>
        <div className="td-controls">
          <button className="td-icon-btn" onClick={togglePause} aria-label={paused ? 'Resume' : 'Pause'}>
            {paused ? <Play size={16} /> : <Pause size={16} />}
          </button>
          <div className="td-speed-toggle">
            {[1, 2, 3].map((s) => (
              <button key={s} className={speed === s ? 'active' : ''} onClick={() => setSpeed(s)}>{s}×</button>
            ))}
          </div>
        </div>
      </header>

      <div className="td-stage" ref={stageRef}>
        <div className="td-board-wrap">
          <canvas
            ref={canvasRef}
            className="td-canvas"
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerLeave}
          />
          {hitFlash && <div className="td-hit-flash" />}
          {message && <div className="td-toast">{message}</div>}
          {banner && <div className="td-banner">{banner}</div>}
          {paused && !gameOver && (
            <div className="td-pause-overlay">
              <Pause size={28} />
              <span>Paused</span>
            </div>
          )}
          {gameOver && (
            <div className="td-overlay">
              <div className="td-overlay-card">
                <p className="td-overlay-icon">🐛</p>
                <p className="td-overlay-title">Farm Overrun</p>
                <p className="td-overlay-sub">You held the line to wave {wave}.</p>
                <div className="td-overlay-stats">
                  <div className="td-overlay-stat">
                    <span>Best Wave</span>
                    <strong>{bestWave}</strong>
                  </div>
                  {isNewBest && <div className="td-overlay-badge">🏆 New Best!</div>}
                </div>
                <button className="td-btn td-btn-primary" onClick={restart}>
                  <RotateCcw size={16} /> Plant Again
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="td-dock">
        {/* Always rendered at a fixed height, whichever state is active —
            arming a tower, previewing/confirming a placement, or inspecting
            a placed tower — so the dock (and therefore the canvas below it)
            never resizes as a result of tapping a tower. */}
        <div className="td-status-bar">
          {activePlacedTower ? (
            <>
              <span className="td-info-emoji">{TOWER_TYPES[activePlacedTower.type].emoji}</span>
              <span className="td-info-name">{TOWER_TYPES[activePlacedTower.type].name}</span>
              <div className="td-info-stats">
                <span><Target size={11} />{TOWER_TYPES[activePlacedTower.type].range}</span>
                <span><Swords size={11} />{TOWER_TYPES[activePlacedTower.type].damage}</span>
                <span><Flame size={11} />{towerDps(TOWER_TYPES[activePlacedTower.type]).toFixed(0)}</span>
                <span><Crosshair size={11} />{activePlacedTower.kills || 0}</span>
              </div>
              <button className="td-info-sell" onClick={() => sellTower(activePlacedTower)}>
                <Coins size={12} /> Sell {Math.floor(TOWER_TYPES[activePlacedTower.type].cost * 0.5)}g
              </button>
              <button className="td-info-close" onClick={() => setSelectedPlacedTowerId(null)} aria-label="Close tower info">
                <X size={14} />
              </button>
            </>
          ) : armedDef && pendingTile ? (
            <>
              <span className={`td-confirm-status${pendingValid?.ok ? ' ok' : ' bad'}`}>
                {pendingValid?.ok
                  ? 'Ready to plant'
                  : pendingValid?.onPath
                  ? "Can't build on the path"
                  : pendingValid?.occupied
                  ? 'Tile already occupied'
                  : 'Not enough gold'}
              </span>
              <div className="td-confirm-actions">
                <button className="td-btn td-btn-ghost" onClick={cancelPlacement}><X size={15} /> Cancel</button>
                <button className="td-btn td-btn-primary" onClick={confirmPlacement} disabled={!pendingValid?.ok}>
                  <Check size={15} /> Place
                </button>
              </div>
            </>
          ) : armedDef ? (
            <span className="td-confirm-status hint">Tap a grass tile to preview, tap it again to plant</span>
          ) : (
            <span className="td-confirm-status hint">Select a tower below to build</span>
          )}
        </div>

        <div className="td-shop-row">
          {Object.values(TOWER_TYPES).map((def) => (
            <button
              key={def.id}
              className={`td-tower-card${selectedTower === def.id ? ' active' : ''}`}
              onClick={() => toggleTower(def.id)}
              disabled={gold < def.cost || gameOver}
            >
              <span className="td-tower-emoji">{def.emoji}</span>
              <span className="td-tower-name">{def.name}</span>
              <span className="td-tower-cost"><Coins size={11} />{def.cost}</span>
              <div className="td-tower-card-stats">
                <span><Target size={10} />{def.range}</span>
                <span><Swords size={10} />{def.damage}</span>
                <span><Timer size={10} />{def.fireRate.toFixed(1)}/s</span>
                <span><Flame size={10} />{towerDps(def).toFixed(0)}</span>
              </div>
            </button>
          ))}
        </div>

        <button
          className="td-fab"
          onClick={startWave}
          disabled={waveActive || gameOver}
        >
          {waveActive ? `⏳ Wave ${wave} in progress…` : `▶ Start Wave ${wave}`}
        </button>
      </div>
    </div>
  );
}

export default TowerDefenseApp;

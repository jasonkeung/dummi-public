// Pure game logic + constants for Harvest Defense.
// Kept framework-free so it can be unit-tested / reasoned about without React.

export const TILE = 48;
// A taller-than-wide grid (roughly a 9:16 phone aspect) so the board fills a
// portrait screen edge-to-edge instead of letterboxing to a thin landscape
// strip. It still fits fine on wide desktop viewports — just narrower, with
// margin on the sides rather than top/bottom.
export const COLS = 9;
export const ROWS = 16;
export const CANVAS_W = COLS * TILE;
export const CANVAS_H = ROWS * TILE;
export const STARTING_GOLD = 150;
export const STARTING_LIVES = 20;
// Endless mode: no wave cap. A tougher boss wave rolls around every N waves
// so the run keeps escalating instead of flattening into a grind.
export const BOSS_WAVE_INTERVAL = 5;

// Grid waypoints the path snakes through, top to bottom. Segments alternate
// horizontal/vertical so they can be rasterized into a tile set with simple
// axis-aligned scans.
const PATH_WAYPOINTS_GRID = [
  { col: 1, row: -1 },
  { col: 1, row: 3 },
  { col: 7, row: 3 },
  { col: 7, row: 6 },
  { col: 2, row: 6 },
  { col: 2, row: 9 },
  { col: 7, row: 9 },
  { col: 7, row: 12 },
  { col: 1, row: 12 },
  { col: 1, row: 16 },
];

export const PATH_WAYPOINTS_PX = PATH_WAYPOINTS_GRID.map(({ col, row }) => ({
  x: col * TILE + TILE / 2,
  y: row * TILE + TILE / 2,
}));

export function buildPathTileSet() {
  const tiles = new Set();
  for (let i = 0; i < PATH_WAYPOINTS_GRID.length - 1; i++) {
    const a = PATH_WAYPOINTS_GRID[i];
    const b = PATH_WAYPOINTS_GRID[i + 1];
    if (a.row === b.row) {
      const [lo, hi] = [a.col, b.col].sort((x, y) => x - y);
      for (let c = Math.max(0, lo); c <= Math.min(COLS - 1, hi); c++) {
        tiles.add(`${c},${a.row}`);
      }
    } else {
      const [lo, hi] = [a.row, b.row].sort((x, y) => x - y);
      for (let r = Math.max(0, lo); r <= Math.min(ROWS - 1, hi); r++) {
        tiles.add(`${a.col},${r}`);
      }
    }
  }
  return tiles;
}

export const PATH_TILES = buildPathTileSet();

export function isPathTile(col, row) {
  return PATH_TILES.has(`${col},${row}`);
}

export function tileKey(col, row) {
  return `${col},${row}`;
}

export const TOWER_TYPES = {
  scarecrow: {
    id: 'scarecrow',
    name: 'Scarecrow',
    emoji: '🎃',
    cost: 50,
    range: 112,
    damage: 18,
    fireRate: 1.1,
    projectileSpeed: 460,
    splash: 0,
    color: '#c99a5b',
    accent: '#7a5230',
    desc: 'Reliable single-target pecker. Cheap and steady.',
    tagline: 'Balanced starter',
  },
  beehive: {
    id: 'beehive',
    name: 'Beehive',
    emoji: '🐝',
    cost: 80,
    range: 88,
    damage: 8,
    fireRate: 3.4,
    projectileSpeed: 560,
    splash: 0,
    color: '#e3ae3f',
    accent: '#5a3b12',
    desc: 'Rapid stings, short reach.',
    tagline: 'High rate of fire',
  },
  cannon: {
    id: 'cannon',
    name: 'Watering Cannon',
    emoji: '💧',
    cost: 130,
    range: 132,
    damage: 24,
    fireRate: 0.6,
    projectileSpeed: 360,
    splash: 58,
    color: '#5c82b0',
    accent: '#2c3e52',
    desc: 'Soaks a whole cluster of pests at once.',
    tagline: 'Splash damage',
  },
};

// Damage-per-second, derived rather than stored, so the shop/stat cards never
// drift out of sync with the base damage/fireRate numbers above.
export function towerDps(def) {
  return def.damage * def.fireRate;
}

export const ENEMY_TYPES = {
  slime: { id: 'slime', name: 'Slime', hp: 34, speed: 62, bounty: 6, radius: 12, color: '#7fae63', emoji: '🟢', lifeCost: 1 },
  crow: { id: 'crow', name: 'Crow', hp: 20, speed: 108, bounty: 8, radius: 10, color: '#4a4550', emoji: '⚫', lifeCost: 1 },
  grub: { id: 'grub', name: 'Grub', hp: 95, speed: 40, bounty: 15, radius: 15, color: '#b0512e', emoji: '🟤', lifeCost: 2 },
  titan: { id: 'titan', name: 'Titan Beetle', hp: 520, speed: 34, bounty: 60, radius: 21, color: '#5b3a86', emoji: '🪲', lifeCost: 5, boss: true },
};

let idCounter = 1;
export function nextId() {
  idCounter += 1;
  return idCounter;
}

export function isBossWave(wave) {
  return wave % BOSS_WAVE_INTERVAL === 0;
}

export function createEnemy(typeId, wave) {
  const base = ENEMY_TYPES[typeId];
  // Growth tapers off (sqrt) so waves stay winnable deep into an endless run
  // instead of exploding into unbeatable HP walls.
  const hpMult = 1 + Math.sqrt(Math.max(0, wave - 1)) * 0.55;
  const speedMult = 1 + Math.min(wave - 1, 20) * 0.015;
  const start = PATH_WAYPOINTS_PX[0];
  return {
    id: nextId(),
    type: typeId,
    x: start.x,
    y: start.y,
    waypointIndex: 0,
    hp: Math.round(base.hp * hpMult),
    maxHp: Math.round(base.hp * hpMult),
    speed: base.speed * speedMult,
    radius: base.radius,
    color: base.color,
    bounty: base.bounty + Math.floor(wave * 0.4),
    boss: !!base.boss,
    progress: 0,
    reachedEnd: false,
  };
}

// Builds a queue of { type, at } spawn entries (at = seconds from wave start).
// Wave numbers are unbounded — this keeps producing sensible queues forever.
export function buildWaveQueue(wave) {
  const entries = [];
  let t = 0;

  const slimeCount = 4 + Math.floor(wave * 1.3);
  for (let i = 0; i < slimeCount; i++) {
    entries.push({ type: 'slime', at: t });
    t += 0.55;
  }

  if (wave >= 2) {
    const crowCount = Math.floor(wave / 2) + 1;
    for (let i = 0; i < crowCount; i++) {
      entries.push({ type: 'crow', at: t });
      t += 0.4;
    }
  }

  if (wave >= 3) {
    const grubCount = Math.floor(wave / 3) + Math.floor(wave / 10);
    for (let i = 0; i < grubCount; i++) {
      entries.push({ type: 'grub', at: t });
      t += 0.9;
    }
  }

  entries.sort((a, b) => a.at - b.at);

  if (isBossWave(wave)) {
    const bossCount = Math.floor(wave / BOSS_WAVE_INTERVAL);
    const tail = entries.length ? entries[entries.length - 1].at + 1.4 : 0;
    for (let i = 0; i < bossCount; i++) {
      entries.push({ type: 'titan', at: tail + i * 2.2 });
    }
  }

  return entries;
}

export function distance(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy);
}

// Advances all enemies by dt seconds. Mutates in place, returns the enemies that
// reached the end this step (already removed from the array) so the caller can
// dock lives based on enemy type.
export function stepEnemies(enemies, dt) {
  const leaked = [];
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    const target = PATH_WAYPOINTS_PX[e.waypointIndex + 1];
    if (!target) {
      leaked.push(e);
      enemies.splice(i, 1);
      continue;
    }
    const d = distance(e.x, e.y, target.x, target.y);
    const step = e.speed * dt;
    if (step >= d) {
      e.x = target.x;
      e.y = target.y;
      e.waypointIndex += 1;
      e.progress = e.waypointIndex;
      if (!PATH_WAYPOINTS_PX[e.waypointIndex + 1]) {
        leaked.push(e);
        enemies.splice(i, 1);
      }
    } else {
      e.x += ((target.x - e.x) / d) * step;
      e.y += ((target.y - e.y) / d) * step;
      const segStart = PATH_WAYPOINTS_PX[e.waypointIndex];
      const segLen = distance(segStart.x, segStart.y, target.x, target.y) || 1;
      const traveled = distance(segStart.x, segStart.y, e.x, e.y);
      e.progress = e.waypointIndex + traveled / segLen;
    }
  }
  return leaked;
}

export function findTarget(tower, enemies) {
  let best = null;
  let bestProgress = -Infinity;
  for (const e of enemies) {
    if (distance(tower.x, tower.y, e.x, e.y) <= tower.range) {
      if (e.progress > bestProgress) {
        bestProgress = e.progress;
        best = e;
      }
    }
  }
  return best;
}

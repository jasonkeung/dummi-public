export const DAYS = 7
export const START_CASH = 10000
export const CUP_COST = 2
export const DAILY_RENT = 230
export const shops = [
  { id: 'moss', name: 'Moss & Mug', color: '#416d53' },
  { id: 'peach', name: 'Peach Press', color: '#bc5342' },
  { id: 'blue', name: 'Blue Hour', color: '#4d60a3' },
]

export function newWorld(seed, agents = ['Volume', 'Adaptive', 'Premium']) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Invalid seed')
  return {
    version: 1, seed, agents, events: [],
    cash: shops.map(() => START_CASH),
  }
}

function customers(seed, day) {
  let state = (seed ^ Math.imul(day, 0x9e3779b9)) >>> 0
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  return Array.from({ length: 90 + Math.floor(random() * 51) }, () => ({
    budget: 3 + random() * 7,
    bonuses: shops.map(() => random() * 4),
  }))
}

export function validateDecision({ price, cups }) {
  if (!Number.isInteger(price) || price < 3 || price > 10 ||
      !Number.isInteger(cups) || cups < 0 || cups > 150) {
    throw new Error('Use an integer price from 3–10 and prepare 0–150 cups')
  }
}

export function runDay(world, decisions) {
  const day = world.events.filter(event => event.type === 'close').length + 1
  if (day > DAYS || decisions.length !== shops.length) throw new Error('Invalid day or decision count')
  decisions.forEach(validateDecision)
  const { events, cash } = world
  const inventory = decisions.map(decision => decision.cups)
  const sales = shops.map(() => 0)
  const crowd = customers(world.seed, day)
  events.push({ type: 'open', day, decisions, visitors: crowd.length })
  for (const [customer, { budget, bonuses }] of crowd.entries()) {
    const ranked = decisions.map(({ price }, shop) => ({ shop, price, utility: bonuses[shop] - price }))
      .filter(({ price }) => price <= budget)
      .sort((a, b) => b.utility - a.utility)
    const choice = ranked.find(({ shop }) => inventory[shop] > 0)
    if (!choice) {
      events.push({ type: 'walk', day, customer })
      continue
    }
    const { shop, price } = choice
    inventory[shop]--
    sales[shop]++
    events.push({ type: 'sale', day, customer, shop, price, diverted: shop !== ranked[0].shop })
  }
  const results = decisions.map(({ price, cups }, shop) => {
    const revenue = sales[shop] * price
    const cost = cups * CUP_COST + DAILY_RENT
    cash[shop] += revenue - cost
    return { sold: sales[shop], leftover: inventory[shop], revenue, cost, cash: cash[shop] }
  })
  events.push({ type: 'close', day, results })
}

export function demo(seed) {
  const world = newWorld(seed)
  for (let day = 1; day <= DAYS; day++) {
    const previous = world.events.at(-1)?.results[1]
    runDay(world, [
      { price: 4, cups: 90 },
      { price: 6, cups: previous ? Math.max(12, previous.sold + 6) : 33 },
      { price: 8, cups: 18 },
    ])
  }
  return world
}

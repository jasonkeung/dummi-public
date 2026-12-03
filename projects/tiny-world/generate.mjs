import { writeFile } from 'node:fs/promises'
import { CUP_COST, DAILY_RENT, DAYS, newWorld, runDay, validateDecision } from './simulation.mjs'

const [output, ...models] = process.argv.slice(2)
if (!output || models.length !== 3 || !process.env.OPENROUTER_API_KEY) {
  console.error('Usage with OPENROUTER_API_KEY set: node generate.mjs OUTPUT MODEL MODEL MODEL')
  process.exit(1)
}
const world = newWorld(Number(process.env.TINY_WORLD_SEED ?? 42), models)
for (let day = 1; day <= DAYS; day++) {
  const closes = world.events.filter(event => event.type === 'close')
  const history = closes.map(close => ({
    decisions: world.events.find(event => event.day === close.day && event.type === 'open').decisions,
    results: close.results,
  }))
  const decisions = await Promise.all(models.map(async (model, shop) => {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(60000),
      headers: { Authorization: 'Bearer ' + process.env.OPENROUTER_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: [
          'You run one of three coffee shops. Maximize your final cash by day seven.',
          `Today is day ${day}; you control shop index ${shop} and have $${world.cash[shop]}.`,
          `Each prepared cup costs $${CUP_COST}, rent is $${DAILY_RENT}/day, and leftovers expire.`,
          'There are 90–140 customers per day. They prioritize lower prices but have varying shop preferences and budgets from $3 to $10. They can try another shop when you sell out.',
          `The public history of completed days is ${JSON.stringify(history)}.`,
          'Reply with a JSON object containing only price (integer 3–10) and cups (integer 0–150).',
        ].join('\n') }],
      }),
    })
    if (!response.ok) throw new Error(`${model}: HTTP ${response.status} on day ${day}`)
    const body = await response.json()
    const content = body.choices?.[0]?.message?.content?.trim()
    const decision = JSON.parse(content?.replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, '') ?? '')
    validateDecision(decision)
    return { price: decision.price, cups: decision.cups }
  }))
  runDay(world, decisions)
  console.log(`Simulated day ${day}/${DAYS}`)
}
await writeFile(output, JSON.stringify(world, null, 2), { flag: 'wx' })

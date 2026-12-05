import type { Finding, Item, Parameters, Result } from '../core/types'

const amount = (cents: number) => '¥' + (cents / 100).toFixed(2)
const centsOf = (value: string | number | undefined, fallback: number) => {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) : fallback
}
const windowOf = (value: string | number | undefined) => {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 60
}

function parseTime(day: string, time: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return
  const value = Date.parse(day + 'T' + time + ':00Z')
  if (Number.isFinite(value) && new Date(value).toISOString().startsWith(day)) return value / 60000
}

export function evaluate(items: Item[], parameters: Parameters): Result {
  const credit = centsOf(parameters.credit, 100)
  const cap = centsOf(parameters.cap, 600)
  const window = windowOf(parameters.window)
  const rejected: Finding[] = []
  const legs = items.flatMap((item, index) => {
    const day = String(item.values.day)
    const time = String(item.values.time)
    const route = String(item.values.route ?? '').trim().toUpperCase()
    const at = parseTime(day, time)
    const fare = centsOf(item.values.fare, -1)
    if (at !== undefined && route && fare > 0) return [{item, index, day, time, route, at, fare}]
    rejected.push({id: item.id, title: item.name, detail: '请检查日期、时间、线路和票面额。', value: '待复核', tone: 'warn'})
    return []
  }).sort((a, b) => a.at - b.at || a.index - b.index)

  const daily = new Map<string, number>()
  let routes = new Set<string>()
  let start: number | undefined
  let groups = 0
  let total = 0
  let transfers = 0
  let capSavings = 0
  const findings: Finding[] = []
  for (const leg of legs) {
    const elapsed = start === undefined ? undefined : leg.at - start
    const withinWindow = elapsed !== undefined && elapsed <= window
    const repeats = routes.has(leg.route)
    const discounted = withinWindow && !repeats
    const cut = discounted ? Math.min(leg.fare, credit) : 0
    if (!discounted) {
      routes = new Set()
      start = leg.at
      groups += 1
    }
    routes.add(leg.route)
    const alreadyPaid = daily.get(leg.day) ?? 0
    const due = leg.fare - cut
    const paid = Math.min(due, Math.max(0, cap - alreadyPaid))
    const capped = due - paid
    capSavings += capped
    transfers += cut
    total += paid
    daily.set(leg.day, alreadyPaid + paid)
    const reason = discounted ? `组内第 ${elapsed} 分钟抵扣 ${amount(cut)}`
      : elapsed === undefined ? '首腿开组'
      : withinWindow && repeats ? '同线已乘，重新开组'
      : `超出 ${window} 分钟，重新开组`
    findings.push({
      id: leg.item.id, title: leg.item.name, value: amount(paid), tone: cut || capped ? 'good' : 'neutral',
      detail: `${leg.day} ${leg.time} · ${leg.route} 路 · 组 ${groups}。票面 ${amount(leg.fare)}，${reason}${capped ? `，封顶再减 ${amount(capped)}` : ''}，本日累计 ${amount(alreadyPaid + paid)}。`,
    })
  }
  return {
    headline: legs.length ? `实付 ${amount(total)}，联程减 ${amount(transfers)}` : items.length ? '没有可参与复算的有效刷卡记录' : '请先录入刷卡乘段',
    summary: `核算 ${legs.length} 腿，形成 ${groups} 个联乘组。${rejected.length ? `${rejected.length} 条录入错误需补查。` : '封顶按自然日，联乘组仍可依据窗口跨午夜。'}`,
    metrics: [
      {label: '日封顶减免', value: amount(capSavings), detail: '每腿先计联程减免再计封顶'},
      {label: '优惠窗口', value: `${window} 分钟`, detail: '从联乘组第一腿起算'},
      {label: '到顶天数', value: String([...daily.values()].filter(paid => paid >= cap).length), detail: `每自然日 ${amount(cap)}`},
    ],
    findings: [...findings, ...rejected],
    plot: {title: '每天实付与封顶金额', unit: '元', variant: 'range', marks: [...daily].map(([day, paid]) => ({label: day, value: paid / 100, limit: cap / 100}))},
  }
}

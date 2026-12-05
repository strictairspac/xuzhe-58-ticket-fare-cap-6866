import type { Field, Scenario } from '../core/types'

export const controls: Field[] = [
  {key: 'window', label: '联乘窗口', type: 'number', unit: '分钟', min: 0, max: 180, step: 1},
  {key: 'credit', label: '联程每腿最高抵扣', type: 'number', unit: '元', min: 0, max: 30, step: 0.01},
  {key: 'cap', label: '每自然日票款上限', type: 'number', unit: '元', min: 0, max: 100, step: 0.01},
]

export const scenarios: Scenario[] = [
  {name: '60 分钟联乘', description: '按一小时联程、每腿最多减 1 元与每日 6 元计算。', values: {window: 60, credit: 1, cap: 6}},
  {name: '25 分钟短窗', description: '只改联程条件，观察夜间跨日腿和日上限的相互影响。', values: {window: 25, credit: 1, cap: 6}},
  {name: '夜场低上限', description: '按 75 分钟长窗和 4.5 元上限进行夜班加场演算。', values: {window: 75, credit: 1.2, cap: 4.5}},
]

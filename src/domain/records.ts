import type { Field, Item } from '../core/types'

export const fields: Field[] = [
  {key: 'day', label: '模拟出行日期（YYYY-MM-DD）', type: 'text'},
  {key: 'time', label: '刷卡时间（HH:mm）', type: 'text'},
  {key: 'route', label: '线路号', type: 'text'},
  {key: 'fare', label: '本乘段票面金额', type: 'number', unit: '元', min: 0.01, max: 30, step: 0.01},
]

export const seedRecords: Item[] = [
  {id: 'F01', name: '桥东社区 → 柏渡广场', group: '周一白班', values: {day: '2026-12-07', time: '08:10', route: '7', fare: 2}, note: '上一课准备的首程小票。'},
  {id: 'F02', name: '柏渡广场 → 琥珀巷', group: '周一白班', values: {day: '2026-12-07', time: '08:42', route: '16', fare: 2.5}, note: '换乘间隔 32 分钟。'},
  {id: 'F03', name: '琥珀巷 → 长石门', group: '周一白班', values: {day: '2026-12-07', time: '09:00', route: '16', fare: 2}, note: '同线路返程，模拟规则重新起算。'},
  {id: 'F04', name: '长石门 → 学苑北场', group: '周一白班', values: {day: '2026-12-07', time: '09:18', route: '11', fare: 2}, note: '接续 16 路乘段后更换线路。'},
  {id: 'F05', name: '学苑北场 → 南河桥', group: '周一白班', values: {day: '2026-12-07', time: '17:30', route: '24', fare: 2.8}, note: '当天累计临近封顶。'},
  {id: 'F06', name: '柏渡宿舍 → 西站夜点', group: '夜间跨日', values: {day: '2026-12-07', time: '23:45', route: 'N1', fare: 3}, note: '午夜前开启一个新的联乘组。'},
  {id: 'F07', name: '西站夜点 → 厂西路', group: '夜间跨日', values: {day: '2026-12-08', time: '00:15', route: 'N3', fare: 3}, note: '跨午夜后间隔 30 分钟。'},
  {id: 'F08', name: '厂西路 → 松水公寓', group: '夜间跨日', values: {day: '2026-12-08', time: '00:41', route: 'N8', fare: 2}, note: '距夜班首腿 56 分钟，距上一腿 26 分钟。'},
]

// 跟车补位业务规则验证：用 Vite 的 SSR 模块加载直接执行 TS 领域逻辑。
// 运行：node --test scripts/boarding.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  root: new URL('..', import.meta.url).pathname,
  server: { middlewareMode: true },
  logLevel: 'silent',
  appType: 'custom',
})

const domain = await vite.ssrLoadModule('/src/domain/boarding.ts')
const {
  initialBoardingState,
  queueOfflineCancel,
  handPaperSlip,
  recordBoarding,
  decideBoarding,
  redeemTicket,
  mergeOfflineQueue,
  reconcilePendingAfterMerge,
  setOnline,
  confirmedHeadcount,
  availableSeats,
} = domain

test.after(async () => {
  await vite.close()
})

test('初始状态：两张 17 路票甲乙各一张，两班断网', () => {
  const state = initialBoardingState()
  assert.equal(state.online, false)
  assert.equal(state.tickets.length, 2)
  assert.deepEqual(state.tickets.map(t => t.holderClass), ['甲班', '乙班'])
  assert.equal(availableSeats(state), 2)
})

test('甲班离线放弃：只入待合并队列，票池当下不变（收车后才合并）', () => {
  let state = initialBoardingState()
  state = queueOfflineCancel(state, 'T17-甲', '甲班放弃')
  assert.equal(state.offlineQueue.length, 1)
  assert.equal(state.offlineQueue[0].merged, false)
  // 断网期间本地票仍按已确认处理
  const ticket = state.tickets.find(t => t.id === 'T17-甲')
  assert.equal(ticket.status, 'confirmed')
  assert.equal(availableSeats(state), 2)
  // 重复登记同一票的离线退票不会产生两条队列
  const again = queueOfflineCancel(state, 'T17-甲', '重复放弃')
  assert.equal(again.offlineQueue.length, 1)
})

test('纸质转票联可当乘车凭据：交接后乙班二号学员离线点名放行', () => {
  let state = initialBoardingState()
  state = queueOfflineCancel(state, 'T17-甲', '甲班放弃')
  const transfer = handPaperSlip(state, 'SL-甲', '乙班', '当面交纸联')
  assert.equal(transfer.error, '')
  state = transfer.state
  assert.equal(state.slips.find(s => s.id === 'SL-甲').ownerClass, '乙班')

  const rider2 = state.riders.find(r => r.id === 'R-乙-2')
  const decision = decideBoarding(state, rider2)
  assert.equal(decision.verdict, 'admitted')
  assert.equal(decision.ticketId, 'T17-甲')

  const result = recordBoarding(state, 'R-乙-2')
  state = result.state
  assert.equal(result.error, '')
  // 乙班一号凭自己的票和纸联同样放行
  const r1 = recordBoarding(state, 'R-乙-1')
  state = r1.state
  assert.equal(confirmedHeadcount(state), 2)
})

test('只按已确认人数点名：候补当场遣返，不计入可带人数', () => {
  let state = initialBoardingState()
  const standby = state.riders.find(r => r.id === 'R-候补-1')
  assert.equal(standby.standby, true)
  assert.equal(decideBoarding(state, standby).verdict, 'rejected')
  const result = recordBoarding(state, 'R-候补-1')
  state = result.state
  assert.equal(confirmedHeadcount(state), 0)
  assert.equal(state.boardingLedger[0].verdict, 'rejected')
})

test('只有口头转告：挂起等待核对，不能直接上车', () => {
  let state = initialBoardingState()
  // 把候补改成持口头转告的非候补场景：直接构造一个口头转告学员
  state = {
    ...state,
    riders: [...state.riders, {
      id: 'R-verbal', name: '口头转告学员', riderClass: '乙班',
      ticketId: 'T17-乙', credential: 'verbal', standby: false,
    }],
  }
  const decision = decideBoarding(state, state.riders.at(-1))
  assert.equal(decision.verdict, 'pending')
})

test('点名幂等：同一学员重复点名不会重复占座', () => {
  let state = initialBoardingState()
  state = recordBoarding(state, 'R-乙-1').state
  const retry = recordBoarding(state, 'R-乙-1')
  assert.match(retry.error, /不会重复占座/)
  assert.equal(retry.state.boardingLedger.length, 1)
  assert.equal(confirmedHeadcount(retry.state), 1)
})

test('收车重连合并：甲班让出的票锁座，不发给第三人', () => {
  let state = initialBoardingState()
  state = queueOfflineCancel(state, 'T17-甲', '甲班放弃')
  const transfer = handPaperSlip(state, 'SL-甲', '乙班', '交纸联')
  state = transfer.state
  // 合并前先点名，乙班两人已凭确认票上车（离线退票尚未生效）
  state = recordBoarding(state, 'R-乙-1').state
  state = recordBoarding(state, 'R-乙-2').state
  assert.equal(confirmedHeadcount(state), 2)

  state = setOnline(state, true)
  state = mergeOfflineQueue(state)
  const ticket = state.tickets.find(t => t.id === 'T17-甲')
  assert.equal(ticket.status, 'cancelled')
  assert.equal(ticket.surrendered, true)
  assert.equal(state.offlineQueue[0].merged, true)
  // 锁座：有效座位只剩 1 个，且候补/第三人无法再用这张票
  assert.equal(availableSeats(state), 1)
  const standby = state.riders.find(r => r.id === 'R-候补-1')
  assert.equal(decideBoarding(state, standby).verdict, 'rejected')

  // 合并幂等：再合并一次不会产生重复处理
  const again = mergeOfflineQueue(state)
  assert.equal(again.mergedOpIds.length, 1)
  assert.equal(again.tickets.find(t => t.id === 'T17-甲').surrendered, true)
})

test('重连后重试兑票：同一申请键不重复占座，沿用首次结论', () => {
  let state = initialBoardingState()
  state = queueOfflineCancel(state, 'T17-甲', '甲班放弃')
  state = handPaperSlip(state, 'SL-甲', '乙班', '交纸联').state
  const key = 'redeem:fixed-key'
  const first = redeemTicket(state, 'R-乙-2', key)
  assert.equal(first.ok, true)
  state = first.state
  const second = redeemTicket(state, 'R-乙-2', key)
  assert.equal(second.ok, true)
  assert.match(second.reason, /未重复占座/)
  // 台账里只有一条兑票记录，只占一个座位
  assert.equal(state.redemptionLog.length, 1)
})

test('重连后复核口头转告：票已锁座则遣返，不会把让出的票再发出去', () => {
  let state = initialBoardingState()
  // 口头转告学员声称甲班那张票
  state = {
    ...state,
    riders: [...state.riders, {
      id: 'R-verbal-2', name: '口头索赔学员', riderClass: '乙班',
      ticketId: 'T17-甲', credential: 'verbal', standby: false,
    }],
  }
  state = queueOfflineCancel(state, 'T17-甲', '甲班放弃')
  // 断网点名：口头转告先挂起
  state = recordBoarding(state, 'R-verbal-2').state
  assert.equal(state.boardingLedger[0].verdict, 'pending')
  // 重连合并后复核
  state = setOnline(state, true)
  state = mergeOfflineQueue(state)
  state = reconcilePendingAfterMerge(state)
  const record = state.boardingLedger.find(r => r.riderId === 'R-verbal-2')
  assert.equal(record.verdict, 'rejected')
})

test('完整演练：老师最终看到这趟能带 2 人，候补遣返，锁座不重发', () => {
  let state = initialBoardingState()
  // 1. 甲班离线放弃并交纸联
  state = queueOfflineCancel(state, 'T17-甲', '甲班放弃，纸联交乙班')
  state = handPaperSlip(state, 'SL-甲', '乙班', '当面交接').state
  // 2. 老师点名乙班两人（凭已确认票 + 纸联）
  state = recordBoarding(state, 'R-乙-1').state
  state = recordBoarding(state, 'R-乙-2').state
  // 3. 候补当场遣返
  state = recordBoarding(state, 'R-候补-1').state
  assert.equal(confirmedHeadcount(state), 2)
  // 4. 断网期间兑票成功一次，重连后用同一申请键重试：沿用首次结论、不重复占座
  const firstRedeem = redeemTicket(state, 'R-乙-2', 'redeem:demo')
  assert.equal(firstRedeem.ok, true)
  state = firstRedeem.state
  // 5. 收车重连合并
  state = setOnline(state, true)
  state = mergeOfflineQueue(state)
  state = reconcilePendingAfterMerge(state)
  const retry = redeemTicket(state, 'R-乙-2', 'redeem:demo')
  assert.equal(retry.ok, true)
  assert.match(retry.reason, /未重复占座/)
  assert.equal(state.redemptionLog.length, 1)
  // 最终结论不变：2 人；甲班票锁死，候补依旧遣返，新申请拿不到这张票
  assert.equal(confirmedHeadcount(state), 2)
  assert.equal(availableSeats(state), 1)
  assert.equal(state.tickets.find(t => t.id === 'T17-甲').surrendered, true)
  const freshRedeem = redeemTicket(state, 'R-候补-1', 'redeem:standby-grab')
  assert.equal(freshRedeem.ok, false)
})

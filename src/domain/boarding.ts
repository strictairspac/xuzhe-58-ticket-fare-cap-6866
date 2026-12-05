// 课堂跟车补位：离线优先的票池、转票凭据与点名模型。
// 所有规则集中在纯函数里，组件只负责触发动作和展示，方便逐条核对业务约束。

export type HolderClass = '甲班' | '乙班'

/** 票的生命周期状态。票号全程稳定，离线退票在合并前不会改变票本身。 */
export type TicketStatus = 'confirmed' | 'cancelled'

/** 乘车凭据：纸联可离线核验；口头转告必须等两班重连核对。 */
export type CredentialKind = 'paper' | 'digital' | 'verbal'

/** 点名结论。候补一律遣返，口头转告先挂起等核对。 */
export type BoardingVerdict = 'admitted' | 'rejected' | 'pending'

export type Ticket = {
  id: string
  route: string
  holderClass: HolderClass
  status: TicketStatus
  /** 合并退票后置 true：该座位已随原票让出，禁止再发给第三人。 */
  surrendered: boolean
}

export type PaperSlip = {
  id: string
  ticketId: string
  ownerClass: HolderClass
  /** 交接链：起点是出票班级，每一次纸质转交都留痕，纸联是可离线核验的凭据。 */
  transfers: { from: HolderClass; to: HolderClass; at: string; note: string }[]
}

export type Rider = {
  id: string
  name: string
  riderClass: HolderClass
  /** 持有的票号；候补没有票。 */
  ticketId?: string
  credential: CredentialKind
  /** 候补名单里的人没有已确认座位，点名时当场遣返。 */
  standby: boolean
}

/** 离线操作日志。甲班放弃发生在断网期间，先入队，收车重连后才合并。 */
export type OfflineOp = {
  id: string
  type: 'cancel'
  ticketId: string
  originClass: HolderClass
  at: string
  reason: string
  merged: boolean
  mergedAt?: string
}

/** 点名台账，按幂等键去重，重试同一次点名不会重复占座。 */
export type BoardingRecord = {
  idempotencyKey: string
  riderId: string
  ticketId?: string
  verdict: BoardingVerdict
  reason: string
  at: string
}

/** 兑票申请日志，同样按幂等键去重。 */
export type RedemptionRecord = {
  idempotencyKey: string
  riderId: string
  ticketId?: string
  ok: boolean
  reason: string
  at: string
}

export type BoardingState = {
  online: boolean
  tickets: Ticket[]
  slips: PaperSlip[]
  riders: Rider[]
  offlineQueue: OfflineOp[]
  boardingLedger: BoardingRecord[]
  redemptionLog: RedemptionRecord[]
  /** 已处理的离线操作 id，保证重复合并也安全。 */
  mergedOpIds: string[]
}

export type BoardingDecision = {
  verdict: BoardingVerdict
  reason: string
  ticketId?: string
}

const now = () => new Date().toISOString()

export function initialBoardingState(): BoardingState {
  return {
    online: false,
    tickets: [
      { id: 'T17-甲', route: '17路', holderClass: '甲班', status: 'confirmed', surrendered: false },
      { id: 'T17-乙', route: '17路', holderClass: '乙班', status: 'confirmed', surrendered: false },
    ],
    slips: [
      { id: 'SL-甲', ticketId: 'T17-甲', ownerClass: '甲班', transfers: [] },
      { id: 'SL-乙', ticketId: 'T17-乙', ownerClass: '乙班', transfers: [] },
    ],
    riders: [
      { id: 'R-甲-1', name: '甲班学员（已放弃）', riderClass: '甲班', ticketId: 'T17-甲', credential: 'paper', standby: false },
      { id: 'R-乙-1', name: '乙班一号学员', riderClass: '乙班', ticketId: 'T17-乙', credential: 'paper', standby: false },
      { id: 'R-乙-2', name: '乙班二号学员', riderClass: '乙班', ticketId: 'T17-甲', credential: 'paper', standby: false },
      { id: 'R-候补-1', name: '跟车候补生', riderClass: '乙班', credential: 'verbal', standby: true },
    ],
    offlineQueue: [],
    boardingLedger: [],
    redemptionLog: [],
    mergedOpIds: [],
  }
}

export function ticketById(state: BoardingState, ticketId?: string) {
  return state.tickets.find(ticket => ticket.id === ticketId)
}

export function slipForTicket(state: BoardingState, ticketId: string) {
  return state.slips.find(slip => slip.ticketId === ticketId)
}

/**
 * 离线点名：只依据本地可核验的事实判断。
 * - 候补：没有已确认座位，当场遣返。
 * - 票已被离线取消但尚未合并：本地仍按已确认处理（取消记录收车后才生效）。
 * - 口头转告：没有纸质凭据，挂起等待两班重连核对。
 * - 纸联/电子凭据且票仍有效：放行。
 */
export function decideBoarding(state: BoardingState, rider: Rider): BoardingDecision {
  if (rider.standby) {
    return { verdict: 'rejected', reason: '候补名单，没有已确认座位，当场遣返。' }
  }
  const ticket = ticketById(state, rider.ticketId)
  if (!ticket) {
    return { verdict: 'rejected', reason: '查不到对应车票，无法点名。' }
  }
  if (ticket.surrendered || ticket.status === 'cancelled') {
    return { verdict: 'rejected', reason: `车票 ${ticket.id} 已取消并让出，不再发给任何人。` }
  }
  const pendingCancel = state.offlineQueue.some(
    op => !op.merged && op.type === 'cancel' && op.ticketId === ticket.id,
  )
  if (rider.credential === 'verbal') {
    return {
      verdict: 'pending',
      ticketId: ticket.id,
      reason: pendingCancel
        ? '只有口头转告，且该票存在待合并的离线退票，须等两班重连核对。'
        : '只有口头转告，纸联未到，须等两班重连核对。',
    }
  }
  if (rider.credential === 'paper') {
    const slip = slipForTicket(state, ticket.id)
    if (!slip || slip.ownerClass !== rider.riderClass) {
      return { verdict: 'pending', ticketId: ticket.id, reason: '纸质转票联与持票班级对不上，等待核对。' }
    }
  }
  return {
    verdict: 'admitted',
    ticketId: ticket.id,
    reason: pendingCancel
      ? `持${rider.credential === 'paper' ? '纸质转票联' : '电子凭据'}，离线退票尚未合并，本地仍按已确认座位点名。`
      : `持${rider.credential === 'paper' ? '纸质转票联' : '电子凭据'}，座位已确认，准予上车。`,
  }
}

/** 老师一眼看出这趟能带几人：统计台账里最终放行的去重人数。 */
export function confirmedHeadcount(state: BoardingState): number {
  return new Set(
    state.boardingLedger.filter(record => record.verdict === 'admitted').map(record => record.riderId),
  ).size
}

export function rejectedRiders(state: BoardingState): BoardingRecord[] {
  return state.boardingLedger.filter(record => record.verdict === 'rejected')
}

export function pendingRiders(state: BoardingState): BoardingRecord[] {
  return state.boardingLedger.filter(record => record.verdict === 'pending')
}

/** 票池里仍可点名的有效座位数（已让出的票锁死，不计入）。 */
export function availableSeats(state: BoardingState): number {
  return state.tickets.filter(ticket => !ticket.surrendered && ticket.status === 'confirmed').length
}

/**
 * 甲班离线放弃：只写离线队列，不动票、不动座位。
 * 断网期间其他人看到的票池仍是两张有效票。
 */
export function queueOfflineCancel(state: BoardingState, ticketId: string, reason: string): BoardingState {
  const ticket = ticketById(state, ticketId)
  if (!ticket) return state
  if (state.offlineQueue.some(op => op.ticketId === ticketId && !op.merged)) return state
  const op: OfflineOp = {
    id: crypto.randomUUID(),
    type: 'cancel',
    ticketId,
    originClass: ticket.holderClass,
    at: now(),
    reason: reason.trim() || '甲班放弃跟车，离线登记退票。',
    merged: false,
  }
  return { ...state, offlineQueue: [op, ...state.offlineQueue] }
}

/** 纸质转票联当面交接：纸联过户并留痕，它是离线可核验的乘车凭据。 */
export function handPaperSlip(
  state: BoardingState,
  slipId: string,
  to: HolderClass,
  note: string,
): { state: BoardingState; error: string } {
  const slip = state.slips.find(item => item.id === slipId)
  if (!slip) return { state, error: '找不到这张纸质转票联。' }
  if (slip.ownerClass === to) return { state, error: `纸联已在${to}手中，无需重复转交。` }
  const next: PaperSlip = {
    ...slip,
    ownerClass: to,
    transfers: [...slip.transfers, { from: slip.ownerClass, to, at: now(), note: note.trim() || '当面交接纸质转票联。' }],
  }
  return {
    state: { ...state, slips: state.slips.map(item => (item.id === slipId ? next : item)) },
    error: '',
  }
}

/**
 * 点名登记。幂等键 = 学员 + 票 + 凭据，网络抖动重试同一次点名，
 * 台账里只保留一条，不会把同一个座位占两次。
 */
export function recordBoarding(state: BoardingState, riderId: string): { state: BoardingState; error: string } {
  const rider = state.riders.find(item => item.id === riderId)
  if (!rider) return { state, error: '找不到该学员。' }
  const idempotencyKey = [rider.id, rider.ticketId ?? 'no-ticket', rider.credential].join('|')
  if (state.boardingLedger.some(record => record.idempotencyKey === idempotencyKey)) {
    return { state, error: '本次点名已登记，重试不会重复占座。' }
  }
  const decision = decideBoarding(state, rider)
  const record: BoardingRecord = {
    idempotencyKey,
    riderId: rider.id,
    ticketId: decision.ticketId,
    verdict: decision.verdict,
    reason: decision.reason,
    at: now(),
  }
  return { state: { ...state, boardingLedger: [record, ...state.boardingLedger] }, error: '' }
}

/**
 * 兑票（重试安全）。同一个申请键重试直接返回首次结论，
 * 不会再去票池里扣第二个座位。
 */
export function redeemTicket(
  state: BoardingState,
  riderId: string,
  idempotencyKey: string,
): { state: BoardingState; ok: boolean; reason: string } {
  const rider = state.riders.find(item => item.id === riderId)
  if (!rider) return { state, ok: false, reason: '找不到该学员。' }
  const previous = state.redemptionLog.find(record => record.idempotencyKey === idempotencyKey)
  if (previous) {
    return { state, ok: previous.ok, reason: '兑票申请已处理过，沿用首次结论，未重复占座。' }
  }
  const decision = decideBoarding(state, rider)
  const ok = decision.verdict === 'admitted'
  const record: RedemptionRecord = {
    idempotencyKey,
    riderId: rider.id,
    ticketId: decision.ticketId,
    ok,
    reason: ok ? decision.reason : decision.reason,
    at: now(),
  }
  return {
    state: { ...state, redemptionLog: [record, ...state.redemptionLog] },
    ok,
    reason: record.reason,
  }
}

/**
 * 收车重连后合并离线队列。
 * 幂等：已处理过的操作跳过；甲班让出的票标记 surrendered，
 * 座位锁死，不会再被候补或任何第三人申领。
 */
export function mergeOfflineQueue(state: BoardingState): BoardingState {
  if (!state.online) return state
  const pending = state.offlineQueue.filter(op => !op.merged && !state.mergedOpIds.includes(op.id))
  if (!pending.length) return state

  let tickets = state.tickets
  const mergedAt = now()
  const processedIds: string[] = []
  for (const op of pending) {
    processedIds.push(op.id)
    if (op.type === 'cancel') {
      tickets = tickets.map(ticket =>
        ticket.id === op.ticketId
          ? { ...ticket, status: 'cancelled' as TicketStatus, surrendered: true }
          : ticket,
      )
    }
  }
  const offlineQueue = state.offlineQueue.map(op =>
    processedIds.includes(op.id) ? { ...op, merged: true, mergedAt } : op,
  )
  return {
    ...state,
    tickets,
    offlineQueue,
    mergedOpIds: [...state.mergedOpIds, ...processedIds],
  }
}

/** 重连后对挂起的口头转告做复核：仍无有效票则遣返，票有效则放行。 */
export function reconcilePendingAfterMerge(state: BoardingState): BoardingState {
  if (!state.online) return state
  const pendingKeys = new Set(
    state.boardingLedger.filter(record => record.verdict === 'pending').map(record => record.idempotencyKey),
  )
  if (!pendingKeys.size) return state
  const ledger = state.boardingLedger.map(record => {
    if (!pendingKeys.has(record.idempotencyKey)) return record
    const rider = state.riders.find(item => item.id === record.riderId)
    if (!rider) return record
    const decision = decideBoarding(state, rider)
    return { ...record, verdict: decision.verdict, reason: '重连核对：' + decision.reason, ticketId: decision.ticketId }
  })
  return { ...state, boardingLedger: ledger }
}

export function setOnline(state: BoardingState, online: boolean): BoardingState {
  return { ...state, online }
}

export function resetBoardingState(): BoardingState {
  return initialBoardingState()
}

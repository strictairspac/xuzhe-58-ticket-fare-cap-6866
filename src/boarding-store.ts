import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import { readBoardingState, writeBoardingState, clearBoardingState } from './core/boarding-storage'
import {
  handPaperSlip,
  mergeOfflineQueue,
  queueOfflineCancel,
  reconcilePendingAfterMerge,
  recordBoarding,
  redeemTicket,
  resetBoardingState,
  setOnline,
} from './domain/boarding'
import type { BoardingState, HolderClass } from './domain/boarding'

// 兑票申请键在一次课堂演示内固定，模拟同一笔请求因断网重试。
const REDEMPTION_KEY = 'redeem:17路:课堂跟车'

export const useBoarding = defineStore('boarding', () => {
  const state = shallowRef<BoardingState>(readBoardingState())

  function commit(next: BoardingState): string {
    const error = writeBoardingState(next)
    if (!error) state.value = next
    return error
  }

  return {
    state,
    toggleOnline(online: boolean) {
      return commit(setOnline(state.value, online))
    },
    /** 甲班放弃：离线退票只入队，票池当下不变。 */
    offlineCancel(ticketId: string, reason: string) {
      return commit(queueOfflineCancel(state.value, ticketId, reason))
    },
    /** 纸质转票联当面交接。 */
    transferSlip(slipId: string, to: HolderClass, note: string) {
      const result = handPaperSlip(state.value, slipId, to, note)
      return result.error || commit(result.state)
    },
    /** 老师点名登记（幂等）。 */
    rollCall(riderId: string) {
      const result = recordBoarding(state.value, riderId)
      return result.error || commit(result.state)
    },
    /** 重连后兑票：同一申请键重试不会重复占座。 */
    retryRedeem(riderId: string) {
      const result = redeemTicket(state.value, riderId, REDEMPTION_KEY)
      const error = commit(result.state)
      return { ok: result.ok, reason: result.reason, error }
    },
    /** 收车重连：合并离线退票，锁死让出的座位，再复核挂起点名。 */
    reconnectAndMerge() {
      const online = setOnline(state.value, true)
      const merged = mergeOfflineQueue(online)
      const reconciled = reconcilePendingAfterMerge(merged)
      return commit(reconciled)
    },
    reset() {
      clearBoardingState()
      return commit(resetBoardingState())
    },
  }
})

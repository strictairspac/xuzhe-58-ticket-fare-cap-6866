import { meta } from './workspace'
import { initialBoardingState } from '../domain/boarding'
import type { BoardingState } from '../domain/boarding'

const key = meta.slug + ':boarding:v1'

export function readBoardingState(): BoardingState {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!data || !Array.isArray(data.tickets) || !Array.isArray(data.riders)) return initialBoardingState()
    return data as BoardingState
  } catch {
    return initialBoardingState()
  }
}

export function writeBoardingState(state: BoardingState) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存跟车补位状态，请释放存储空间后重试。'
  }
}

export function clearBoardingState() {
  try {
    localStorage.removeItem(key)
  } catch {
    // 忽略清理失败，内存状态仍会重置。
  }
}

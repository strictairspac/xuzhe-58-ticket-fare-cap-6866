<script setup lang="ts">
import { computed, ref } from 'vue'
import { meta } from '../core/workspace'
import { useBoarding } from '../boarding-store'
import {
  availableSeats,
  confirmedHeadcount,
  pendingRiders,
  rejectedRiders,
  slipForTicket,
  ticketById,
} from '../domain/boarding'
import type { BoardingVerdict, CredentialKind } from '../domain/boarding'
import SectionHead from '../components/SectionHead.vue'

const boarding = useBoarding()
const feedback = ref('')
const redeemFeedback = ref('')

const credentialLabel: Record<CredentialKind, string> = {
  paper: '纸质转票联',
  digital: '电子凭据',
  verbal: '口头转告',
}

const verdictLabel: Record<BoardingVerdict, string> = {
  admitted: '准予上车',
  rejected: '当场遣返',
  pending: '挂起待核对',
}

const verdictTone: Record<BoardingVerdict, 'good' | 'warn' | 'neutral'> = {
  admitted: 'good',
  rejected: 'warn',
  pending: 'neutral',
}

const headcount = computed(() => confirmedHeadcount(boarding.state))
const seats = computed(() => availableSeats(boarding.state))
const rejected = computed(() => rejectedRiders(boarding.state))
const pending = computed(() => pendingRiders(boarding.state))
const pendingCancel = computed(() => boarding.state.offlineQueue.filter(op => !op.merged))
const mergedOps = computed(() => boarding.state.offlineQueue.filter(op => op.merged))

function riderName(riderId: string) {
  return boarding.state.riders.find(rider => rider.id === riderId)?.name ?? riderId
}

function ledgerOf(riderId: string) {
  return boarding.state.boardingLedger.find(record => record.riderId === riderId)
}

function slipOwner(ticketId: string) {
  return slipForTicket(boarding.state, ticketId)?.ownerClass ?? '—'
}

function ticketStatusLabel(ticketId: string) {
  const ticket = ticketById(boarding.state, ticketId)
  if (!ticket) return '查无此票'
  if (ticket.surrendered) return '已让出·锁座'
  if (ticket.status === 'cancelled') return '已取消'
  return '已确认'
}

function doOfflineCancel() {
  feedback.value = boarding.offlineCancel('T17-甲', '甲班放弃跟车，把唯一纸质转票联交给乙班。')
  if (!feedback.value) feedback.value = '离线退票已登记，收车重连后才会合并；当前票池仍按两张有效票处理。'
}

function doTransferSlip() {
  const error = boarding.transferSlip('SL-甲', '乙班', '甲班当面把 17 路纸质转票联交给乙班二号学员。')
  feedback.value = error || '纸质转票联已过户到乙班，纸联是离线可核验的乘车凭据。'
}

function doRollCall(riderId: string) {
  const error = boarding.rollCall(riderId)
  feedback.value = error || '点名已登记（同一学员重试不会重复占座）。'
}

function doRedeem() {
  const result = boarding.retryRedeem('R-乙-2')
  redeemFeedback.value = result.error || (result.ok ? '兑票成功：' : '兑票未放行：') + result.reason
}

function doReconnect() {
  feedback.value = boarding.reconnectAndMerge() || '两班已重连：离线退票合并完成，甲班让出的座位已锁死，挂起的口头转告已复核。'
}

function doReset() {
  boarding.reset()
  feedback.value = '已回到演练初始状态：两班断网，两张 17 路票各持一张。'
  redeemFeedback.value = ''
}
</script>

<template>
  <main>
    <SectionHead title="跟车补位" hint="17 路课堂跟车的离线票池演练：纸质转票联可离线核验，离线退票收车后才合并，点名只认已确认座位。">
      <AppButton @click="doReset">重置演练</AppButton>
    </SectionHead>

    <!-- 老师最关心的结论：这趟能带几人 -->
    <section class="panel headcount-banner" :class="{ 'is-final': boarding.state.online }">
      <div>
        <span class="hero-kicker">本趟 17 路·老师点名口径</span>
        <h2>这趟能带 <strong>{{ headcount }}</strong> 人上车</h2>
        <p>
          票池有效座位 <strong>{{ seats }}</strong> 个；已放行 {{ headcount }} 人，
          挂起待核对 {{ pending.length }} 人，当场遣返 {{ rejected.length }} 人。候补不进已确认人数。
        </p>
      </div>
      <div class="connection-box">
        <StatusPill :tone="boarding.state.online ? 'good' : 'warn'">
          {{ boarding.state.online ? '两班已重连' : '两班断网中' }}
        </StatusPill>
        <AppButton v-if="!boarding.state.online" primary @click="doReconnect">收车重连并合并</AppButton>
        <p v-else class="muted">离线记录已合并，锁座不再发放第三人。</p>
      </div>
    </section>

    <div class="boarding-grid">
      <!-- 左列：票池与凭据 -->
      <div class="result-stack">
        <section class="panel">
            <h2>17 路票池（两张票，票号固定）</h2>
            <div class="table-scroll">
              <table aria-label="17 路车票">
                <thead><tr><th scope="col">票号</th><th scope="col">持票班级</th><th scope="col">状态</th><th scope="col">纸联在谁手里</th></tr></thead>
                <tbody>
                  <tr v-for="ticket in boarding.state.tickets" :key="ticket.id">
                    <th scope="row">{{ ticket.id }}</th>
                    <td>{{ ticket.holderClass }}</td>
                    <td><StatusPill :tone="ticket.surrendered ? 'warn' : 'good'">{{ ticketStatusLabel(ticket.id) }}</StatusPill></td>
                    <td>{{ slipOwner(ticket.id) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="muted rule-note">离线退票在合并前不改票池；合并后甲班让出的票标记「已让出·锁座」，不会再发给候补或任何第三人。</p>
        </section>

        <section class="panel">
          <h2>离线操作队列</h2>
          <p v-if="!boarding.state.offlineQueue.length" class="empty">暂无离线操作。两班断网期间的退票会先排队，收车后才合并。</p>
          <ul v-else class="op-list">
            <li v-for="op in boarding.state.offlineQueue" :key="op.id">
              <div>
                <strong>{{ op.originClass }}离线退票 · {{ op.ticketId }}</strong>
                <p>{{ op.reason }}</p>
              </div>
              <StatusPill :tone="op.merged ? 'good' : 'neutral'">{{ op.merged ? '已合并' : '待合并' }}</StatusPill>
            </li>
          </ul>
          <div class="actions action-row">
            <AppButton primary :disabled="!!pendingCancel.length || boarding.state.online" @click="doOfflineCancel">
              甲班放弃（离线登记退票）
            </AppButton>
            <AppButton :disabled="slipOwner('T17-甲') === '乙班'" @click="doTransferSlip">
              甲班把纸联当面交给乙班
            </AppButton>
          </div>
        </section>

        <section class="panel">
          <h2>纸质转票联交接链</h2>
          <div v-for="slip in boarding.state.slips" :key="slip.id" class="slip-card">
            <div class="slip-head">
              <strong>{{ slip.id }} → 车票 {{ slip.ticketId }}</strong>
              <StatusPill tone="good">现持：{{ slip.ownerClass }}</StatusPill>
            </div>
            <p v-if="!slip.transfers.length" class="muted">尚未转交，纸联在出票班级手中。</p>
            <ol v-else class="transfer-chain">
              <li v-for="(transfer, index) in slip.transfers" :key="index">
                {{ transfer.from }} → {{ transfer.to }}：{{ transfer.note }}
              </li>
            </ol>
          </div>
        </section>
      </div>

      <!-- 右列：点名与兑票 -->
      <div class="result-stack">
        <section class="panel">
          <h2>老师点名（只按已确认人数）</h2>
          <div class="table-scroll">
            <table aria-label="点名名单">
              <thead><tr><th scope="col">学员</th><th scope="col">班级</th><th scope="col">凭据</th><th scope="col">候补</th><th scope="col">点名结论</th><th scope="col">操作</th></tr></thead>
              <tbody>
                <tr v-for="rider in boarding.state.riders" :key="rider.id">
                  <th scope="row">{{ rider.name }}</th>
                  <td>{{ rider.riderClass }}</td>
                  <td>{{ credentialLabel[rider.credential] }}</td>
                  <td>{{ rider.standby ? '是' : '否' }}</td>
                  <td>
                    <StatusPill v-if="ledgerOf(rider.id)" :tone="verdictTone[ledgerOf(rider.id)!.verdict]">
                      {{ verdictLabel[ledgerOf(rider.id)!.verdict] }}
                    </StatusPill>
                    <span v-else class="muted">未点名</span>
                  </td>
                  <td><AppButton class="small-button" @click="doRollCall(rider.id)">点名</AppButton></td>
                </tr>
              </tbody>
            </table>
          </div>
          <ul class="ledger-list">
            <li v-for="record in boarding.state.boardingLedger" :key="record.idempotencyKey">
              <StatusPill :tone="verdictTone[record.verdict]">{{ verdictLabel[record.verdict] }}</StatusPill>
              <div><strong>{{ riderName(record.riderId) }}</strong><p>{{ record.reason }}</p></div>
            </li>
          </ul>
        </section>

        <section class="panel">
          <h2>重连后重试兑票（幂等）</h2>
          <p>乙班二号学员凭纸联兑同一张票。断网重试或重复点击都走同一个申请键，只占一次座。</p>
          <div class="actions">
            <AppButton primary @click="doRedeem">重试兑票</AppButton>
          </div>
          <p v-if="redeemFeedback" class="feedback" role="alert">{{ redeemFeedback }}</p>
          <ul v-if="boarding.state.redemptionLog.length" class="op-list">
            <li v-for="record in boarding.state.redemptionLog" :key="record.idempotencyKey">
              <div>
                <strong>{{ riderName(record.riderId) }} · 票 {{ record.ticketId ?? '—' }}</strong>
                <p>{{ record.reason }}</p>
              </div>
              <StatusPill :tone="record.ok ? 'good' : 'warn'">{{ record.ok ? '占座一次' : '未占座' }}</StatusPill>
            </li>
          </ul>
        </section>

        <section class="panel">
          <h2>演练步骤对照</h2>
          <ol class="inline-list">
            <li>断网初始：两张 17 路票甲、乙各一张，乙班两人到场，另有一名口头候补。</li>
            <li>甲班放弃：离线退票入队（待合并），同时把唯一纸质转票联当面交给乙班。</li>
            <li>老师点名：乙班两人凭已确认票和纸联放行；候补无确认座位，当场遣返。</li>
            <li>只有口头转告的人先挂起，等两班重连核对；纸联持有人可直接上车。</li>
            <li>收车重连：合并离线退票，甲班让出的票锁座，不再发给第三人。</li>
            <li>重试兑票：同一申请键返回首次结论，不会重复占座。</li>
          </ol>
          <p v-if="mergedOps.length" class="muted rule-note">已合并 {{ mergedOps.length }} 条离线退票；锁座票在票池中始终可见但不可再申领。</p>
        </section>
      </div>
    </div>

    <p v-if="feedback" class="feedback" role="alert">{{ feedback }}</p>
  </main>
</template>

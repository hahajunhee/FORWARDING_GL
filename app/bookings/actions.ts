'use server'

import { createClient } from '@/lib/supabase-server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { BookingFormData } from '@/types'

// ── 기존 폼 페이지용 액션 ──────────────────────────────────────────

export async function createBooking(data: BookingFormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { error } = await supabase.from('bookings').insert({
    ...data,
    forwarder_handler_id: data.forwarder_handler_id || null,
    doc_cutoff_date: data.doc_cutoff_date || null,
    proforma_etd: data.proforma_etd || null,
    updated_etd: data.updated_etd || null,
    eta: data.eta || null,
    qty_20_normal: Number(data.qty_20_normal) || 0,
    qty_20_dg: Number(data.qty_20_dg) || 0,
    qty_20_reefer: Number(data.qty_20_reefer) || 0,
    qty_40_normal: Number(data.qty_40_normal) || 0,
    qty_40_dg: Number(data.qty_40_dg) || 0,
    qty_40_reefer: Number(data.qty_40_reefer) || 0,
    created_by: user.id,
  })

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  redirect('/bookings')
}

export async function updateBooking(id: string, data: BookingFormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { error } = await supabase
    .from('bookings')
    .update({
      ...data,
      forwarder_handler_id: data.forwarder_handler_id || null,
      doc_cutoff_date: data.doc_cutoff_date || null,
      proforma_etd: data.proforma_etd || null,
      updated_etd: data.updated_etd || null,
      eta: data.eta || null,
      qty_20_normal: Number(data.qty_20_normal) || 0,
      qty_20_dg: Number(data.qty_20_dg) || 0,
      qty_20_reefer: Number(data.qty_20_reefer) || 0,
      qty_40_normal: Number(data.qty_40_normal) || 0,
      qty_40_dg: Number(data.qty_40_dg) || 0,
      qty_40_reefer: Number(data.qty_40_reefer) || 0,
    })
    .eq('id', id)

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  redirect('/bookings')
}

// ── 인라인 편집용 액션 (redirect 없음) ────────────────────────────

type RowData = Record<string, unknown>

export async function saveBookingRow(
  id: string | null,
  data: RowData
): Promise<{ error: string | null; id: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.', id: null }

  const normalized: RowData = { ...data }
  if (normalized.forwarder_handler_id === '') normalized.forwarder_handler_id = null
  if (normalized.doc_cutoff_date === '') normalized.doc_cutoff_date = null
  if (normalized.proforma_etd === '') normalized.proforma_etd = null
  if (normalized.updated_etd === '') normalized.updated_etd = null
  if (normalized.eta === '') normalized.eta = null

  if (id) {
    const { error } = await supabase.from('bookings').update(normalized).eq('id', id)
    if (error) return { error: error.message, id: null }
    revalidatePath('/bookings')
    return { error: null, id }
  } else {
    if (!normalized.booking_no) return { error: '부킹번호는 필수입니다.', id: null }
    const { data: newRow, error } = await supabase
      .from('bookings')
      .insert({ ...normalized, created_by: user.id })
      .select('id')
      .single()
    if (error) return { error: error.message, id: null }
    revalidatePath('/bookings')
    return { error: null, id: newRow.id }
  }
}

// ── 일괄 저장 (단일 revalidatePath) ───────────────────────────────

export async function bulkSaveBookings(
  edits: { id: string; data: RowData }[],
  inserts: { tempId: string; data: RowData }[],
): Promise<{ errors: Record<string, string> }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { errors: { _: '로그인이 필요합니다.' } }

  const errors: Record<string, string> = {}

  // 아직 마이그레이션하지 않은 새 컬럼(etd_source 등)이 섞여 있으면
  // 그 컬럼만 빼고 다시 저장한다 — 마이그레이션 전에도 저장이 막히지 않도록.
  const missingColumn = (msg: string): string | null => {
    const m = msg.match(/Could not find the '([^']+)' column/)
    return m && m[1] ? m[1] : null
  }
  const runWithFallback = async (
    d: RowData,
    run: (data: RowData) => Promise<{ error: { message: string } | null }>,
  ): Promise<{ error: { message: string } | null }> => {
    const body = { ...d }
    for (let i = 0; i < 4; i++) {
      if (Object.keys(body).length === 0) return { error: null }
      const res = await run(body)
      if (!res.error) return res
      const col = missingColumn(res.error.message)
      if (!col || !(col in body)) return res
      delete body[col]
    }
    return { error: null }
  }

  const normalize = (data: RowData): RowData => {
    const d = { ...data }
    if (d.forwarder_handler_id === '') d.forwarder_handler_id = null
    if (d.doc_cutoff_date === '') d.doc_cutoff_date = null
    if (d.proforma_etd === '') d.proforma_etd = null
    if (d.updated_etd === '') d.updated_etd = null
    if (d.eta === '') d.eta = null
    return d
  }

  // updated_etd 변경 시 이전 값 저장을 위해 현재 값 미리 조회
  const etdEditIds = edits.filter(e => 'updated_etd' in e.data).map(e => e.id)
  const currentEtdMap: Record<string, string | null> = {}
  if (etdEditIds.length > 0) {
    const { data: rows } = await supabase.from('bookings').select('id, updated_etd').in('id', etdEditIds)
    if (rows) for (const r of rows) currentEtdMap[r.id] = r.updated_etd
  }

  await Promise.all([
    ...edits.map(async ({ id, data }) => {
      const d = normalize(data)
      // voyage는 rpc()로 별도 저장 (PostgREST schema cache 우회)
      const voyageValue = 'voyage' in d ? (d.voyage as string) : undefined
      delete d.voyage
      // updated_etd가 실제로 변경됐으면 이전 값을 updated_etd_prev에 저장
      if (id in currentEtdMap) {
        const prevEtd = currentEtdMap[id]
        const newEtd = (d.updated_etd as string | null | undefined) ?? null
        if (prevEtd !== newEtd) d.updated_etd_prev = prevEtd
      }
      if (Object.keys(d).length > 0) {
        const { error } = await runWithFallback(d, async body => {
          const r = await supabase.from('bookings').update(body).eq('id', id)
          return { error: r.error }
        })
        if (error) errors[id] = error.message
      }
      if (voyageValue !== undefined && !errors[id]) {
        const { error } = await supabase.rpc('update_booking_voyage', { booking_id: id, new_voyage: voyageValue })
        if (error) errors[id] = error.message
      }
    }),
    ...inserts.map(async ({ tempId, data }) => {
      const d = normalize(data)
      const voyageValue = 'voyage' in d ? (d.voyage as string) : undefined
      delete d.voyage
      let newId: string | null = null
      const { error } = await runWithFallback(d, async body => {
        const r = await supabase.from('bookings')
          .insert({ ...body, created_by: user.id })
          .select('id')
          .single()
        newId = (r.data as { id: string } | null)?.id ?? null
        return { error: r.error }
      })
      if (error) { errors[tempId] = error.message; return }
      if (voyageValue !== undefined && newId) {
        const { error: ve } = await supabase.rpc('update_booking_voyage', { booking_id: newId, new_voyage: voyageValue })
        if (ve) errors[tempId] = ve.message
      }
    }),
  ])

  if (Object.keys(errors).length === 0) revalidatePath('/bookings')
  return { errors }
}

// ── 주요 스케줄(new) 최종도착지 매핑 저장 (전체 공유) ───────────────

export async function saveScheduleDestGroups(
  groups: { label: string; members: string[]; carriers?: string[] }[]
): Promise<{ error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  const { error } = await supabase
    .from('global_settings')
    .upsert({ key: 'schedule_dest_groups', value: groups })

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { error: null }
}

// ── 예상선복확인: 시뮬레이션 저장 (전체 공유) ────────────────────────

export async function saveCapacitySims(
  sims: unknown[]
): Promise<{ error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  const { error } = await supabase
    .from('global_settings')
    .upsert({ key: 'capacity_sims', value: sims })

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { error: null }
}

// ── 서류마감: 레일 구간 최종도착지 저장 (전체 공유) ─────────────────

export async function saveRailDests(
  notes: Record<string, string>
): Promise<{ error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  const { error } = await supabase
    .from('global_settings')
    .upsert({ key: 'rail_dests', value: notes })

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { error: null }
}

// ── ETA 자동계산: 선사+양하항별 운송일수 저장 (전체 공유) ───────────

export async function saveEtaTransitDays(
  map: Record<string, number>
): Promise<{ error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  const { error } = await supabase
    .from('global_settings')
    .upsert({ key: 'eta_transit_days', value: map })

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { error: null }
}

// ── 서류마감: 팀트럭 대상 최종도착지 저장 (전체 공유) ────────────────

export async function saveTeamTruckDests(dests: string[]): Promise<{ error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  const { error } = await supabase
    .from('global_settings')
    .upsert({ key: 'team_truck_dests', value: dests })

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { error: null }
}

// ── 확보선복취합: 도착지별 주당 기본값(MQC·확보선복) 저장 ────────────

export async function saveSecuredBases(
  bases: Record<string, { mqc: number; secured: number }>
): Promise<{ error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  const { error } = await supabase
    .from('global_settings')
    .upsert({ key: 'secured_base_settings', value: bases })

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { error: null }
}

// ── 확보선복취합: 기준일별 ETD 스냅샷 저장 ──────────────────────────

export async function saveEtdSnapshot(
  dateKey: string,
  ids: string[],
): Promise<{ error: string | null; count: number }> {
  if (!dateKey || ids.length === 0) return { error: null, count: 0 }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.', count: 0 }

  const { data: rows, error: selErr } = await supabase
    .from('bookings')
    .select('id, updated_etd, updated_etd_prev, proforma_etd, updated_at, etd_history')
    .in('id', ids)
  if (selErr) {
    if (/etd_history/i.test(selErr.message)) return { error: 'DB 마이그레이션(v22) 실행이 필요합니다.', count: 0 }
    return { error: selErr.message, count: 0 }
  }

  let count = 0
  let firstErr: string | null = null
  await Promise.all((rows || []).map(async r => {
    // 기준일 시점의 ETD 추정: 그 이후에 수정된 행은 직전 값(updated_etd_prev)을 사용
    const changedOn = (r.updated_at as string | null)?.slice(0, 10) || ''
    const etd = (!changedOn || changedOn <= dateKey)
      ? ((r.updated_etd || r.proforma_etd || '') as string)
      : ((r.updated_etd_prev || r.updated_etd || r.proforma_etd || '') as string)
    const hist = { ...((r.etd_history as Record<string, string> | null) || {}), [dateKey]: etd }
    const { error } = await supabase.from('bookings').update({ etd_history: hist }).eq('id', r.id)
    if (error) { if (!firstErr) firstErr = error.message } else count++
  }))

  if (firstErr) return { error: firstErr, count }
  revalidatePath('/bookings')
  return { error: null, count }
}

export async function deleteEtdSnapshot(
  dateKey: string,
  ids: string[],
): Promise<{ error: string | null }> {
  if (!dateKey || ids.length === 0) return { error: null }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  const { data: rows, error: selErr } = await supabase
    .from('bookings').select('id, etd_history').in('id', ids)
  if (selErr) return { error: selErr.message }

  let firstErr: string | null = null
  await Promise.all((rows || []).map(async r => {
    const hist = { ...((r.etd_history as Record<string, string> | null) || {}) }
    if (!(dateKey in hist)) return
    delete hist[dateKey]
    const { error } = await supabase.from('bookings').update({ etd_history: hist }).eq('id', r.id)
    if (error && !firstErr) firstErr = error.message
  }))

  if (firstErr) return { error: firstErr }
  revalidatePath('/bookings')
  return { error: null }
}

// ── 주요 스케줄(new) BLANK SAILING 주차 설정 저장 (월별, 전체 공유) ──

export async function saveScheduleBlankWeeks(
  weeksByMonth: Record<string, number[]>
): Promise<{ error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  const { error } = await supabase
    .from('global_settings')
    .upsert({ key: 'schedule_blank_weeks', value: weeksByMonth })

  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { error: null }
}

// ── 일괄 삭제 ──────────────────────────────────────────────────────

export async function bulkDeleteBookings(ids: string[]): Promise<{ error: string | null }> {
  if (ids.length === 0) return { error: null }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  // 내 담당 건만 삭제 (DB 레벨에서도 강제)
  const { error } = await supabase.from('bookings').delete().in('id', ids).eq('forwarder_handler_id', user.id)
  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { error: null }
}

// ── 열 순서 저장 ───────────────────────────────────────────────────

export async function saveColumnOrder(columnOrder: string[]): Promise<void> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return
  await supabase.from('profiles').update({ column_order: columnOrder }).eq('id', user.id)
}

// ── 삭제 / 로그아웃 ───────────────────────────────────────────────

export async function deleteBooking(id: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { error } = await supabase.from('bookings').delete().eq('id', id)
  if (error) return { error: error.message }
  revalidatePath('/bookings')
  return { success: true }
}

export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/login')
}



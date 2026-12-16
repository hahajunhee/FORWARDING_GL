// 부킹장 엑셀 생성 — 화면 다운로드(클라이언트)와 매일 메일 발송(서버)이 함께 쓰는 공용 모듈
// 양쪽이 같은 코드를 쓰므로 엑셀 형식이 어긋나지 않는다.
import { parseISO, isValid, differenceInCalendarDays, addDays, getISOWeek, startOfISOWeek } from 'date-fns'
import type { Booking, ColumnDefinition } from '@/types'

export const WEEK1_START = new Date('2025-12-29') // 2026년 1주차 시작일(월요일)

// ── 주차 두 가지 ────────────────────────────────────────────────
//  · getWeekNum      : 내부 키용 "절대 주차" — 2026년 1주차부터 끊기지 않고 증가
//                      (주차 범위 비교·그룹핑에 쓰므로 연도가 바뀌어도 연속이어야 한다)
//  · getDisplayWeekNum / toDisplayWeek : 화면·엑셀에 보이는 주차 — ISO 기준으로 해마다 1주차로 돌아간다
//                      (2027-01-04 → 54주차가 아니라 1주차)

export function getWeekNum(d: string | null | undefined): number | null {
  if (!d) return null
  try {
    const p = parseISO(d)
    if (!isValid(p)) return null
    return Math.floor(differenceInCalendarDays(p, WEEK1_START) / 7) + 1
  } catch { return null }
}

// 화면 표시용 주차 (ISO 8601 — 1월 4일이 들어있는 주가 그 해의 1주차)
export function getDisplayWeekNum(d: string | null | undefined): number | null {
  if (!d) return null
  try {
    const p = parseISO(d)
    if (!isValid(p)) return null
    return getISOWeek(p)
  } catch { return null }
}

// 절대 주차 → 표시 주차
export function toDisplayWeek(seq: number): number {
  return getISOWeek(addDays(WEEK1_START, (seq - 1) * 7))
}

// 해당 연도 ISO n주차의 시작일(월요일)
function isoWeekStart(year: number, week: number): Date {
  return addDays(startOfISOWeek(new Date(year, 0, 4)), (week - 1) * 7)
}

// 표시 주차 → 절대 주차. 연도를 안 적었으므로 오늘과 가장 가까운 해로 해석한다.
// (2026년 12월에 "1주차"를 넣으면 2026년 1월이 아니라 2027년 1주차)
export function absWeekFromDisplay(w: number, ref: Date = new Date()): number {
  const y0 = ref.getFullYear()
  const score = (d: Date) => {
    const delta = differenceInCalendarDays(d, ref)
    return Math.abs(delta) - (delta > 0 ? 60 : 0) // 거리가 비슷하면 앞날 우선
  }
  let best = isoWeekStart(y0, w)
  let bestScore = score(best)
  for (const y of [y0 + 1, y0 - 1]) {
    const cand = isoWeekStart(y, w)
    if (score(cand) < bestScore) { best = cand; bestScore = score(cand) }
  }
  return Math.floor(differenceInCalendarDays(best, WEEK1_START) / 7) + 1
}

// 부킹수량 자동계산 (20ft = 0.5, 40ft = 1)
export function calcTotalQty(b: Partial<Booking>): number {
  if (b.booking_entries && b.booking_entries.length > 0) {
    return b.booking_entries.reduce((sum, e) => {
      const mult = e.ctr_type.startsWith('20') ? 0.5 : 1
      return sum + (e.ctr_qty || 0) * mult
    }, 0)
  }
  const qty20 = (b.qty_20_normal || 0) + (b.qty_20_dg || 0) + (b.qty_20_reefer || 0)
  const qty40 = (b.qty_40_normal || 0) + (b.qty_40_dg || 0) + (b.qty_40_reefer || 0)
  return qty20 * 0.5 + qty40
}

export function formatContainers(b: Partial<Booking>): string {
  if (b.booking_entries && b.booking_entries.length > 0) {
    return b.booking_entries.map(e => `${e.ctr_type}×${e.ctr_qty}`).join(' / ')
  }
  const parts: string[] = []
  if (b.qty_20_normal) parts.push(`20일반×${b.qty_20_normal}`)
  if (b.qty_20_dg) parts.push(`20DG×${b.qty_20_dg}`)
  if (b.qty_20_reefer) parts.push(`20리퍼×${b.qty_20_reefer}`)
  if (b.qty_40_normal) parts.push(`40일반×${b.qty_40_normal}`)
  if (b.qty_40_dg) parts.push(`40DG×${b.qty_40_dg}`)
  if (b.qty_40_reefer) parts.push(`40리퍼×${b.qty_40_reefer}`)
  return parts.join(' ') || '-'
}

export interface BlankSailingLike {
  _blankSailing: true
  id: string
  final_destination: string
  discharge_port: string
  carrier: string
  weekNum: number
}
export type ExcelRow = Booking | BlankSailingLike

type ColType = 'text' | 'number' | 'date' | 'qty'
type ColDef = { key: string; label: string; type: ColType; width?: number }
type CellValue = string | number | Date | null

function columnsOf(customColumns: ColumnDefinition[]): ColDef[] {
  return [
    { key: 'seq_no',               label: '고유번호',        type: 'number', width: 8 },
    { key: 'booking_no',           label: '부킹번호',        type: 'text',   width: 18 },
    { key: 'final_destination',    label: '최종도착지',      type: 'text',   width: 14 },
    { key: 'discharge_port',       label: '양하항',          type: 'text',   width: 18 },
    { key: 'carrier',              label: '담당선사',        type: 'text',   width: 12 },
    { key: 'vessel_name',          label: '모선명',          type: 'text',   width: 16 },
    { key: 'voyage',               label: 'VOYAGE',          type: 'text',   width: 10 },
    { key: 'week_no',              label: '주차',            type: 'text',   width: 7 },
    { key: 'secured_space',        label: '확보선복',        type: 'text',   width: 9 },
    { key: 'mqc',                  label: 'MQC',             type: 'text',   width: 8 },
    { key: 'customer_doc_handler', label: '고객사 서류',     type: 'text',   width: 12 },
    { key: 'forwarder_handler',    label: '포워더 담당',     type: 'text',   width: 11 },
    { key: 'handler_region',       label: '담당지역',        type: 'text',   width: 10 },
    { key: 'handler_customers',    label: '담당고객사',      type: 'text',   width: 14 },
    { key: 'doc_cutoff_date',      label: '서류마감',        type: 'date',   width: 12 },
    { key: 'proforma_etd',         label: 'Proforma ETD',    type: 'date',   width: 13 },
    { key: 'updated_etd',          label: 'Updated ETD',     type: 'date',   width: 13 },
    { key: 'eta',                  label: 'ETA',             type: 'date',   width: 12 },
    { key: 'containers',           label: '컨테이너',        type: 'text',   width: 22 },
    { key: 'con_pickup_qty',       label: '컨픽업수량',      type: 'number', width: 10 },
    { key: 'remarks',              label: '비고',            type: 'text',   width: 24 },
    { key: 'is_closed',            label: '마감',            type: 'text',   width: 7 },
    ...customColumns.map<ColDef>(cd => ({
      key: `__custom_${cd.key}`,
      label: cd.label,
      type: cd.key === 'custom_mmgcysit' ? 'qty' : 'text',
      width: cd.key === 'custom_mmgcysit' ? 10 : 14,
    })),
  ]
}

function getValue(r: ExcelRow, col: ColDef): CellValue {
  if ('_blankSailing' in r) {
    if (col.key === 'final_destination') return r.final_destination
    if (col.key === 'vessel_name') return 'BLANK SAILING'
    if (col.key === 'week_no') return `W${toDisplayWeek(r.weekNum)}`
    return ''
  }
  const b = r as Booking
  const toDate = (d: string | null | undefined): Date | string => {
    if (!d) return ''
    try { const p = parseISO(d); return isValid(p) ? p : '' } catch { return '' }
  }
  switch (col.key) {
    case 'seq_no':               return b.seq_no ?? ''
    case 'booking_no':
      return (b.booking_entries && b.booking_entries.length > 0)
        ? b.booking_entries.map(e => e.no).filter(Boolean).join(' / ')
        : (b.booking_no || '')
    case 'final_destination':    return b.final_destination || ''
    case 'discharge_port':       return b.discharge_port || ''
    case 'carrier':              return b.carrier || ''
    case 'vessel_name':          return b.vessel_name || ''
    case 'voyage':               return b.voyage || ''
    case 'week_no': {
      const wn = getDisplayWeekNum(b.proforma_etd)
      return wn !== null ? `W${wn}` : ''
    }
    case 'secured_space':        return b.secured_space || ''
    case 'mqc':                  return b.mqc || ''
    case 'customer_doc_handler': return b.customer_doc_handler || ''
    case 'forwarder_handler':    return b.forwarder_handler?.name || ''
    case 'handler_region':       return b.forwarder_handler?.region || ''
    case 'handler_customers':    return b.forwarder_handler?.customers || ''
    case 'doc_cutoff_date':      return toDate(b.doc_cutoff_date)
    case 'proforma_etd':         return toDate(b.proforma_etd)
    case 'updated_etd':          return toDate(b.updated_etd)
    case 'eta':                  return toDate(b.eta)
    case 'containers':           return formatContainers(b)
    case 'con_pickup_qty': {
      const q = b.con_pickup_qty || 0
      return q > 0 ? q : ''
    }
    case 'remarks':              return b.remarks || ''
    case 'is_closed':            return b.is_closed ? '마감' : ''
    default: {
      if (col.key.startsWith('__custom_')) {
        const ckey = col.key.replace('__custom_', '')
        if (ckey === 'custom_mmgcysit') {
          const q = calcTotalQty(b)
          return q > 0 ? q : ''
        }
        return (b.extra_data as Record<string, string> | null)?.[ckey] || ''
      }
      return ''
    }
  }
}

// 워크북 생성 — XLSX 모듈도 함께 돌려줘서 호출 쪽이 writeFile/write를 고를 수 있게 한다
export async function buildBookingWorkbook(rows: ExcelRow[], customColumns: ColumnDefinition[]) {
  const mod = await import('xlsx-js-style')
  const XLSX = (mod as unknown as { default: typeof import('xlsx-js-style') }).default ?? mod

  const cols = columnsOf(customColumns)
  const header = cols.map(c => c.label)
  const dataRows = rows.map(r => cols.map(c => getValue(r, c)))
  const aoa: CellValue[][] = [header, ...dataRows]
  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, dateNF: 'yyyy-mm-dd' })

  const border = {
    top:    { style: 'thin', color: { rgb: 'D1D5DB' } },
    bottom: { style: 'thin', color: { rgb: 'D1D5DB' } },
    left:   { style: 'thin', color: { rgb: 'D1D5DB' } },
    right:  { style: 'thin', color: { rgb: 'D1D5DB' } },
  } as const
  const headerStyle = {
    font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 11, name: '맑은 고딕' },
    fill: { patternType: 'solid', fgColor: { rgb: '1E40AF' } },
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
    border: {
      top:    { style: 'medium', color: { rgb: '1E3A8A' } },
      bottom: { style: 'medium', color: { rgb: '1E3A8A' } },
      left:   { style: 'thin',   color: { rgb: '3B82F6' } },
      right:  { style: 'thin',   color: { rgb: '3B82F6' } },
    },
  }
  const rowStyles = [
    { fill: { patternType: 'solid', fgColor: { rgb: 'FFFFFF' } } },
    { fill: { patternType: 'solid', fgColor: { rgb: 'F9FAFB' } } },
  ]

  for (let c = 0; c < cols.length; c++) {
    const addr = XLSX.utils.encode_cell({ r: 0, c })
    if (!ws[addr]) ws[addr] = { t: 's', v: header[c] }
    ws[addr].s = headerStyle
  }

  for (let r = 0; r < dataRows.length; r++) {
    const rowFill = rowStyles[r % 2].fill
    for (let c = 0; c < cols.length; c++) {
      const addr = XLSX.utils.encode_cell({ r: r + 1, c })
      const col = cols[c]
      if (!ws[addr]) continue
      const baseStyle: Record<string, unknown> = {
        font: { sz: 10, name: '맑은 고딕' },
        fill: rowFill,
        alignment: { vertical: 'center', wrapText: col.key === 'remarks' || col.key === 'containers' || col.key.startsWith('__custom_') },
        border,
      }
      if (col.type === 'number' || col.type === 'qty') {
        ;(baseStyle.alignment as Record<string, unknown>).horizontal = 'center'
        baseStyle.numFmt = '#,##0.##'
      } else if (col.type === 'date') {
        ;(baseStyle.alignment as Record<string, unknown>).horizontal = 'center'
        baseStyle.numFmt = 'yyyy-mm-dd'
      } else {
        ;(baseStyle.alignment as Record<string, unknown>).horizontal = 'left'
      }
      if ('_blankSailing' in rows[r] && col.key === 'vessel_name') {
        baseStyle.font = { sz: 10, name: '맑은 고딕', bold: true, color: { rgb: 'D97706' } }
        baseStyle.fill = { patternType: 'solid', fgColor: { rgb: 'FEF3C7' } }
      }
      ws[addr].s = baseStyle
    }
  }

  ws['!cols'] = cols.map(c => ({ wch: c.width ?? 12 }))
  ws['!rows'] = [{ hpt: 28 }]
  ws['!freeze'] = { xSplit: 0, ySplit: 1 }
  ws['!views'] = [{ state: 'frozen', xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft' }]

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, '부킹목록')
  return { XLSX, wb }
}

// 서버(메일 첨부)용 — 파일로 쓰지 않고 버퍼로 받는다
export async function buildBookingXlsxBuffer(rows: ExcelRow[], customColumns: ColumnDefinition[]): Promise<Buffer> {
  const { XLSX, wb } = await buildBookingWorkbook(rows, customColumns)
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', cellStyles: true }) as Buffer
}

// 매일 1회 부킹장 엑셀을 메일로 발송 (Vercel Cron → 이 라우트 호출)
//
// 환경변수 (Vercel 대시보드에서 설정)
//   CRON_SECRET          크론 호출 인증용 비밀값 (Vercel이 Authorization 헤더로 자동 전송)
//   GMAIL_USER           발신 Gmail 주소
//   GMAIL_APP_PASSWORD   Gmail 앱 비밀번호 (16자리, 공백 없이)
//   DAILY_REPORT_TO      수신 주소 (쉼표로 여러 명, 기본값 hahajunhee@glovis.net)
//
// 수동 확인:  curl -H "Authorization: Bearer <CRON_SECRET>" https://<도메인>/api/daily-excel
import { NextResponse } from 'next/server'
import nodemailer from 'nodemailer'
import { createAdminClient } from '@/lib/supabase-admin'
import { buildBookingXlsxBuffer } from '@/lib/booking-excel'
import type { Booking, ColumnDefinition } from '@/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DEFAULT_TO = 'hahajunhee@glovis.net'

// 한국시간 기준 날짜 문자열
function kstParts() {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000)
  const y = kst.getUTCFullYear()
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0')
  const d = String(kst.getUTCDate()).padStart(2, '0')
  const weekday = ['일', '월', '화', '수', '목', '금', '토'][kst.getUTCDay()]
  return { compact: `${y}${m}${d}`, pretty: `${y}-${m}-${d}(${weekday})`, dow: kst.getUTCDay() }
}

async function handle(req: Request) {
  // ── 인증: 크론(또는 본인)만 호출 가능 ──
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET이 설정되지 않았습니다.' }, { status: 500 })
  }
  const auth = req.headers.get('authorization') || ''
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const gmailUser = process.env.GMAIL_USER
  const gmailPass = process.env.GMAIL_APP_PASSWORD
  if (!gmailUser || !gmailPass) {
    return NextResponse.json({ error: 'GMAIL_USER / GMAIL_APP_PASSWORD가 설정되지 않았습니다.' }, { status: 500 })
  }
  const to = (process.env.DAILY_REPORT_TO || DEFAULT_TO)
    .split(',').map(s => s.trim()).filter(Boolean)

  // ── 데이터 조회 (부킹장 화면과 같은 컬럼·정렬) ──
  const supabase = createAdminClient()
  const [{ data: bookings, error: bErr }, { data: colDefs }, { data: seqRows }, { data: closedRows }] =
    await Promise.all([
      supabase
        .from('bookings')
        .select('id, booking_no, final_destination, discharge_port, carrier, vessel_name, voyage, secured_space, mqc, customer_doc_handler, forwarder_handler_id, doc_cutoff_date, proforma_etd, updated_etd, eta, qty_20_normal, qty_20_dg, qty_20_reefer, qty_40_normal, qty_40_dg, qty_40_reefer, con_pickup_qty, remarks, booking_entries, extra_data, created_at, forwarder_handler:profiles!bookings_forwarder_handler_id_fkey(id, name, email, color, region, customers)')
        .order('created_at', { ascending: false }),
      supabase.from('column_definitions').select('*').order('display_order').order('created_at'),
      supabase.from('bookings').select('id, seq_no'),
      supabase.from('bookings').select('id, is_closed'),
    ])

  if (bErr) return NextResponse.json({ error: bErr.message }, { status: 500 })

  // 마이그레이션 유무에 영향받지 않도록 별도 조회분을 병합 (부킹장 화면과 동일한 방식)
  const seqMap = new Map<string, number>()
  for (const r of (seqRows || []) as { id: string; seq_no: number | null }[]) {
    if (r.seq_no != null) seqMap.set(r.id, r.seq_no)
  }
  const closedSet = new Set<string>()
  for (const r of (closedRows || []) as { id: string; is_closed: boolean | null }[]) {
    if (r.is_closed) closedSet.add(r.id)
  }

  const rows = ((bookings || []) as unknown as Booking[]).map(b => ({
    ...b,
    forwarder_handler: Array.isArray(b.forwarder_handler) ? b.forwarder_handler[0] : b.forwarder_handler,
    seq_no: seqMap.get(b.id) ?? null,
    is_closed: closedSet.has(b.id),
  })) as Booking[]

  // 고유번호 오름차순 (없는 행은 뒤로)
  rows.sort((a, b) => {
    const x = a.seq_no ?? Number.MAX_SAFE_INTEGER
    const y = b.seq_no ?? Number.MAX_SAFE_INTEGER
    return x - y
  })

  const buffer = await buildBookingXlsxBuffer(rows, (colDefs || []) as ColumnDefinition[])

  // ── 메일 발송 ──
  const { compact, pretty } = kstParts()
  const openCount = rows.filter(r => !r.is_closed).length
  const fileName = `부킹목록_${compact}.xlsx`

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: gmailUser, pass: gmailPass },
  })

  await transporter.sendMail({
    from: `"FORWARDING_GL" <${gmailUser}>`,
    to,
    subject: `[부킹장] ${pretty} 부킹목록`,
    text: [
      `${pretty} 기준 부킹장 전체 목록입니다.`,
      ``,
      `· 전체 ${rows.length}건 (미마감 ${openCount}건)`,
      `· 첨부: ${fileName}`,
      ``,
      `이 메일은 FORWARDING_GL에서 매일 자동 발송됩니다.`,
    ].join('\n'),
    attachments: [{ filename: fileName, content: buffer }],
  })

  return NextResponse.json({ ok: true, rows: rows.length, to, sentAt: new Date().toISOString() })
}

export async function GET(req: Request) { return handle(req) }
export async function POST(req: Request) { return handle(req) }

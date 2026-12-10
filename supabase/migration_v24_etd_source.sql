-- ================================================================
-- Migration v24: UPDATED ETD 출처 구분
--   'manual' = 사람이 직접 입력, 그 외 = ETD 자동확인에서 반영한 터미널 코드(PNIT 등)
-- Supabase SQL Editor에서 실행하세요. (재실행 안전)
-- ================================================================

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS etd_source TEXT;

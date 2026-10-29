-- Migration: network (autonomous system) columns on usage_event, 2026-10.
--
-- Run once as the owner (rschaeff) over the local socket on sangala, BEFORE setting
-- GEOIP_ASN_DB for the app (until then the app does not write these columns):
--
--   env LD_LIBRARY_PATH=/usr/lib64 /usr/bin/psql -h /tmp -p 45000 -d ecod_usage \
--       -v ON_ERROR_STOP=1 -f sql/usage_tracking_asn.sql
--
-- Safe to re-run. The view is replaced in place, with the new columns appended,
-- so the grants other roles hold on it (ecodweb, the dashboard's usage_reader and
-- usage_rollup) are kept. Re-running the whole of usage_tracking.sql instead drops
-- and recreates the views, which loses those grants.

BEGIN;
ALTER TABLE usage_event ADD COLUMN IF NOT EXISTS asn integer;
ALTER TABLE usage_event ADD COLUMN IF NOT EXISTS as_org text;

CREATE OR REPLACE VIEW usage_event_classified AS
SELECT e.id, e.ts, e.site, e.kind, e.path, e.detail, e.visitor, e.is_bot, e.referrer_host,
       e.country, e.city, e.lat, e.lon,
       (e.ts AT TIME ZONE 'UTC')::date AS day,
       NOT e.is_bot AND EXISTS (
           SELECT 1 FROM usage_event p
           WHERE p.kind = 'pageview' AND NOT p.is_bot AND p.visitor = e.visitor
             AND (p.ts AT TIME ZONE 'UTC')::date = (e.ts AT TIME ZONE 'UTC')::date
       ) AS human,
       e.asn, e.as_org
FROM usage_event e;
COMMIT;

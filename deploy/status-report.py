"""Offline read-only diagnostic. Print categories, counts and IST times only."""
import sqlite3
import sys
from pathlib import Path

db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri()+'?mode=ro', uri=True, timeout=3)
db.execute('PRAGMA query_only=ON')
db.execute('BEGIN')

def report(title, sql):
    print(title)
    rows = db.execute(sql).fetchall()
    for row in rows:
        print(' | '.join('-' if v is None else str(v) for v in row))
    if not rows:
        print('none')

report('Reset schedule now', """
SELECT status, count(*) FROM auto_reset_schedule
WHERE status IN ('failed','pending','running') GROUP BY status
UNION ALL SELECT 'pending >2m overdue',count(*) FROM auto_reset_schedule
WHERE status='pending' AND datetime(run_at)<datetime('now','-2 minutes')
UNION ALL SELECT 'open customer holds',count(*) FROM booking_blocks WHERE approved_at IS NULL
""")
report('Resets 7d: last IST | type | result | count', """
SELECT datetime(max(created_at),'+330 minutes'),CASE WHEN source='auto' THEN 'auto' ELSE 'manual' END,
CASE WHEN success THEN 'success'
WHEN error LIKE '%timeout%' OR error LIKE '%timed out%' THEN 'timeout'
WHEN error LIKE '%captcha%' OR error LIKE '%challenge%' THEN 'challenge'
WHEN error LIKE '%network%' OR error LIKE '%net::%' THEN 'network'
WHEN error LIKE '%browser%' OR error LIKE '%chromium%' THEN 'browser'
WHEN error LIKE '%verif%' THEN 'verification'
WHEN error LIKE '%login%' OR error LIKE '%sign in%' THEN 'login'
WHEN error LIKE '%cancel%' THEN 'cancelled'
ELSE 'other failure' END,count(*) FROM reset_history
WHERE datetime(created_at)>=datetime('now','-7 days') GROUP BY 2,3 ORDER BY 1 DESC
""")
report('Recent exceptions: recorded IST | type | reason | seconds from hold deadline | matching customer hold at confirmation | failed reset around hold', """
SELECT datetime(coalesce(o.approved_at,o.claimed_at,o.created_at),'+330 minutes'),
CASE s.kind WHEN 'extension' THEN 'extension' WHEN 'advance' THEN 'advance' ELSE 'regular' END,
CASE WHEN o.status='payment_claimed' THEN 'claimed, awaiting review'
WHEN o.status='reservation_failed' THEN 'reservation failed'
WHEN o.error LIKE 'Customer approval%' THEN 'approval required'
WHEN o.error LIKE 'Payment confirmed after%' THEN 'hold expired or released'
WHEN o.error LIKE 'Booking ended%' THEN 'booking changed'
ELSE 'other' END,
strftime('%s',o.claimed_at)-strftime('%s',s.hold_until),
CASE WHEN b.id IS NULL THEN 'no record' ELSE 'yes' END,
CASE WHEN EXISTS(SELECT 1 FROM reset_history r WHERE r.account_id=b.account_id AND success=0
AND abs(strftime('%s',r.created_at)-strftime('%s',b.blocked_at))<=120) THEN 'yes' ELSE '-' END
FROM test_orders o LEFT JOIN booking_slots s ON s.order_id=o.id
LEFT JOIN booking_blocks b ON ((b.kind='telegram' AND b.identity=o.chat_id)
OR (b.kind='web' AND b.identity=o.customer_key))
AND b.blocked_at<=o.approved_at AND (b.approved_at IS NULL OR b.approved_at>o.approved_at)
WHERE o.status IN ('payment_late','reservation_failed','payment_claimed')
AND datetime(coalesce(o.approved_at,o.claimed_at,o.created_at))>=datetime('now','-7 days')
ORDER BY 1 DESC LIMIT 12
""")
report('Manual: last update IST | state | attempts | category | retry IST | auto state', """
SELECT datetime(j.updated_at,'+330 minutes'), j.status, j.attempts,
CASE WHEN j.error_code IN ('site_blocked','credentials_rejected','timeout','transient','busy','cancelled','account_missing')
THEN j.error_code WHEN j.error_code IS NOT NULL THEN 'other' END,
CASE WHEN j.status='retrying' THEN datetime(j.next_attempt_at,'+330 minutes') END,
CASE WHEN a.status IN ('pending','running','done','failed') THEN a.status END
FROM manual_reset_jobs j LEFT JOIN auto_reset_schedule a ON a.account_id=j.account_id
WHERE j.status IN ('running','queued','retrying') OR
(j.status IN ('blocked','failed','cancelled','succeeded') AND datetime(j.updated_at)>=datetime('now','-7 days'))
ORDER BY j.status IN ('running','queued','retrying') DESC,j.updated_at DESC LIMIT 10
""")
report('Auto: scheduled IST | state (scheduled time is not start time)', """
SELECT datetime(run_at,'+330 minutes'),status FROM auto_reset_schedule
WHERE status IN ('running','failed') OR (status='pending' AND datetime(run_at)<=datetime('now'))
ORDER BY status='running' DESC,run_at DESC LIMIT 10
""")
db.close()

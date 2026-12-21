"""Read one account's local state without printing identifiers, secrets or raw errors."""
from pathlib import Path
import re
import sqlite3
import sys

db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + '?mode=ro', uri=True, timeout=3)
db.execute('PRAGMA query_only=ON')
db.execute('BEGIN')
number = int(sys.argv[2])
pattern = re.compile(rf'(?:flingroulette|fling|fr|id|account|acc|accountid)?0*{number}')
matches = [key for key, name in db.execute('SELECT id,name FROM accounts')
           if key == str(number) or pattern.fullmatch(re.sub(r'[\s#_.:-]', '', name.lower()))]
if len(matches) != 1:
    sys.exit(f'{len(matches)} matches. Check the account label. No account selected.')
print(f'Account {number} by label or exact ID, times IST')

def show(title, query):
    print(title)
    rows = db.execute(query, matches).fetchall()
    for row in rows:
        print(' | '.join('-' if x is None else str(x) for x in row))
    if not rows:
        print('none')

reason = """CASE
 WHEN error IS NULL THEN NULL
 WHEN lower(error) LIKE '%challenge%' OR lower(error) LIKE '%captcha%' THEN 'verification challenge'
 WHEN lower(error) LIKE '%timeout%' OR lower(error) LIKE '%timed out%' THEN 'timeout'
 WHEN lower(error) LIKE '%net::%' OR lower(error) LIKE '%network%' THEN 'network'
 WHEN lower(error) LIKE '%login%' OR lower(error) LIKE '%sign in%' THEN 'login'
 WHEN lower(error) LIKE '%verif%' THEN 'verification'
 WHEN lower(error) LIKE '%browser%' THEN 'browser'
 ELSE 'uncategorized' END"""
show('Sold flag | last reset | schedule | scheduled time', """
 SELECT a.sold,datetime(a.last_reset_at,'+330 minutes'),s.status,datetime(s.run_at,'+330 minutes')
 FROM accounts a LEFT JOIN auto_reset_schedule s ON a.id=s.account_id WHERE a.id=?""")
show('Manual updated | state | attempts | category | error text category | next retry', f"""
 SELECT datetime(updated_at,'+330 minutes'),status,attempts,
 CASE WHEN error_code IN ('site_blocked','credentials_rejected','timeout','transient','busy','cancelled','account_missing')
 THEN error_code WHEN error_code IS NOT NULL THEN 'other' END,{reason},
 CASE WHEN status='retrying' THEN datetime(next_attempt_at,'+330 minutes') END
 FROM manual_reset_jobs WHERE account_id=? ORDER BY updated_at DESC LIMIT 5""")
show('History | source | result | error text category', f"""
 SELECT datetime(created_at,'+330 minutes'),source,CASE WHEN success THEN 'success' ELSE 'failed' END,{reason}
 FROM reset_history WHERE account_id=? ORDER BY created_at DESC LIMIT 8""")
show('Recent exceptions or active booking | count', """
 SELECT status,count(*) FROM test_orders WHERE account_id=? AND status IN
 ('approved','delivered','delivery_failed','reserved','reset_failed','reservation_failed','payment_late')
 AND datetime(coalesce(approved_at,created_at))>=datetime('now','-7 days') GROUP BY status""")
db.close()

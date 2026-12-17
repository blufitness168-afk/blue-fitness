"""Apply the FRIEND_PASS migration on a disposable loopback PostgreSQL cluster."""
from importlib import import_module
import json
import re
from uuid import uuid4

runner = import_module('r4-staff-free-display-postgres-test')
base = runner.base
MIGRATION = '20261217_R6_friend_pass_optional_guest'
ACTION = 'public.real_benefits_admin_action'
SIGNATURE = ACTION + '(text,text,uuid,jsonb)'


def exercise(query):
    def scalar(sql):
        return query(sql).stdout.strip()

    def deny(sql, code):
        result = query(sql, check=False)
        assert result.returncode and code in result.stderr, (sql, result.stderr)

    def migration(name):
        return (base.MIGRATIONS / (name + '.sql')).read_text(encoding='utf-8')

    def apply(*names):
        for name in names:
            query(migration(name))

    fixture = (base.ROOT / 'src/lib/package-payment-benefits.test.mjs').read_text(encoding='utf-8')
    query("CREATE TYPE scanner_type AS ENUM ('WEB_CAMERA','HARDWARE_USB','API_GATE');" +
          re.search(r'await db\.exec\(`([\s\S]*?)`\);', fixture)[1].replace('scanner_type text', 'scanner_type scanner_type'))
    query('ALTER TABLE members ADD COLUMN avatar_changed boolean DEFAULT false;')
    apply(*base.BASE, '20261024_real_rewards')
    query('ALTER FUNCTION finalize_package_payment(uuid,integer,text,uuid) SET search_path TO public,pg_catalog;')
    apply(*base.CATALOG, '20261118_R2_member_cards', '20261118_R2_staff_avatar', *base.R3,
          '20261118_R4_online_provenance', '20261119_R4_staff_free_foundation', '20261119_R4_staff_free_admission',
          '20261119_R4_staff_free_finance', '20261119_R4_staff_free_writer', runner.DISPLAY, '20261120_R4_staff_free_z_cancellation',
          '20261121_R4_staff_free_purchase_guard', '20261122_R4_staff_paid_transfer', '20261123_R4_staff_paid_cancellation',
          '20261124_R4_online_settlement_evidence', '20261125_R4_online_cancellation',
          '20261127_R6_coupon_activation', '20261128_R6_promo_scope', '20261129_R6_staff_grant_targeting', '20261201_R6_coupon_campaigns',
          '20261202_R347_admission_compatibility', '20261203_R6_checkout_coupons',
          '20261205_R36_current_term_targeting', '20261206_R6_promo_definition_history',
          '20261209_R6_promo_decimal_percent', '20261211_R6_shared_promo_codes', '20261212_R6_shared_coupon_codes',
          '20261213_R6_trainer_referral_codes')

    seed = (base.ROOT / 'scripts/r4-staff-free-postgres-test.sql').read_text(encoding='utf-8')
    query(seed.split('CREATE FUNCTION test_buy', 1)[0])
    coupon = scalar("""INSERT INTO coupons(member_id,type,title,status,total_quota,used_count,expire_date)
        VALUES(3,'FRIEND_PASS','Synthetic friend pass','AVAILABLE',4,0,now()+interval '1 day') RETURNING id;""")
    expired = scalar("""INSERT INTO coupons(member_id,type,title,status,total_quota,used_count,expire_date)
        VALUES(3,'FRIEND_PASS','Synthetic expired pass','AVAILABLE',1,0,now()-interval '1 day') RETURNING id;""")

    def consume(guest=None, *, key=None, actor=1, cid=coupon):
        payload = {'couponId': int(cid)}
        if guest is not None:
            payload['guestReference'] = guest
        return f"SELECT {ACTION}('token-{actor}','consume','{key or uuid4()}',$p${json.dumps(payload)}$p$);"

    omitted_key, blank_key = uuid4(), uuid4()
    omitted, blank = consume(key=omitted_key), consume('  ', key=blank_key)
    legacy = consume('  LEGACY-REF  ')
    deny(omitted, '22023')
    deny(blank, '22023')
    legacy_receipt = scalar(legacy)
    query(f'CREATE ROLE friend_pass_backend NOLOGIN; GRANT EXECUTE ON FUNCTION {SIGNATURE} TO friend_pass_backend;')
    metadata = f"SELECT oid,proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid='{SIGNATURE}'::regprocedure;"
    before = scalar(metadata)
    apply(MIGRATION)
    assert scalar(metadata) == before
    deny(migration(MIGRATION), '0A000')

    deny(consume(actor=3), '42501')
    deny(consume(cid=expired), 'P0001')
    deny(consume('X' * 121), '22023')
    assert json.loads(legacy_receipt)['usedCount'] == 1
    omitted_receipt = scalar(omitted)
    assert json.loads(omitted_receipt)['usedCount'] == 2
    assert scalar(omitted) == omitted_receipt
    deny(consume('  ', key=omitted_key), '22023')
    blank_receipt = scalar(blank)
    assert json.loads(blank_receipt)['usedCount'] == 3
    assert scalar(blank) == blank_receipt
    limit = 'X' * 120
    final = json.loads(scalar(consume(f'  {limit}  ')))
    assert final['usedCount'] == 4 and final['status'] == 'USED'
    deny(consume(), 'P0001')
    assert scalar(omitted) == omitted_receipt and scalar(blank) == blank_receipt
    assert scalar(legacy) == legacy_receipt

    assert scalar(f'SELECT used_count,status FROM coupons WHERE id={coupon};') == '4|USED'
    assert json.loads(scalar(f'SELECT jsonb_agg(guest_reference ORDER BY id) FROM benefit_consumptions WHERE coupon_id={coupon};')) == [
        'LEGACY-REF', None, None, limit]
    assert scalar("SELECT count(*) FROM benefit_action_audit WHERE action='consume';") == '4'
    assert scalar(f"SELECT payload ? 'guestReference' FROM benefit_action_audit WHERE request_key='{omitted_key}';") == 'f'
    assert scalar(f"SELECT (payload->>'guestReference') = '  ' FROM benefit_action_audit WHERE request_key='{blank_key}';") == 't'
    print('PASS: guarded install, unchanged grants, omitted/blank history, legacy value and 120-char cap, role, expiry, quota and replay', flush=True)


if __name__ == '__main__':
    runner.exercise = exercise
    runner.main()

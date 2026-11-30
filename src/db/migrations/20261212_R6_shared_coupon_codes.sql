-- Claim a campaign coupon by code. Claiming creates a wallet coupon but does not activate or use it.
BEGIN;
SET LOCAL search_path = public, pg_catalog;

CREATE FUNCTION public.r6_claim_coupon(p_session text, p_code text, p_key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $$
DECLARE
  member_id_value integer;
  d benefit_definitions;
  prior benefit_action_audit;
  issued integer;
  coupon_id_value integer;
  code_value text := upper(btrim(p_code));
  payload jsonb := jsonb_build_object('code', code_value);
  receipt jsonb;
BEGIN
  IF p_key IS NULL OR code_value IS NULL OR code_value !~ '^[A-Z0-9_-]{3,40}$' THEN
    RAISE EXCEPTION 'Invalid coupon code' USING ERRCODE = '22023';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Coupon claim requires READ COMMITTED' USING ERRCODE = '0A000';
  END IF;
  SELECT s.member_id INTO member_id_value FROM auth_sessions s
  WHERE s.token_hash = p_session AND s.mode = 'NORMAL' AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp() FOR SHARE;
  PERFORM 1 FROM members WHERE id = member_id_value AND status <> 'SUSPENDED' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Coupon claim forbidden' USING ERRCODE = '42501'; END IF;

  SELECT * INTO prior FROM benefit_action_audit WHERE actor_id = member_id_value AND request_key = p_key;
  IF FOUND THEN
    IF prior.action <> 'claim_coupon' OR prior.payload IS DISTINCT FROM payload THEN
      RAISE EXCEPTION 'Coupon claim request key reused' USING ERRCODE = '22023';
    END IF;
    RETURN prior.result;
  END IF;

  SELECT * INTO d FROM benefit_definitions WHERE campaign_code = code_value AND kind = 'COUPON' FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'Coupon code not found' USING ERRCODE = 'P6D01'; END IF;
  IF NOT d.active THEN RAISE EXCEPTION 'Coupon campaign closed' USING ERRCODE = 'P6D02'; END IF;
  IF d.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Coupon campaign expired' USING ERRCODE = 'P6D03'; END IF;
  SELECT count(*) INTO issued FROM benefit_assignments WHERE definition_id = d.id AND member_id = member_id_value;
  IF issued >= d.campaign_per_member THEN
    RAISE EXCEPTION 'Account coupon quota exhausted' USING ERRCODE = 'P6D04';
  END IF;
  IF d.campaign_issued >= d.campaign_total THEN
    RAISE EXCEPTION 'Campaign coupon quota exhausted' USING ERRCODE = 'P6D05';
  END IF;

  INSERT INTO coupons(member_id, source, type, title, total_quota, used_count, bonus_days_value,
    expire_date, status, campaign_expires_at, activation_duration_minutes)
  VALUES(member_id_value, 'ADMIN_BENEFIT:' || d.id || ':' || (issued + 1), d.coupon_type, d.title, d.quota, 0,
    d.bonus_days, d.expires_at, 'AVAILABLE', d.expires_at, d.activation_duration_minutes)
  RETURNING id INTO coupon_id_value;
  INSERT INTO benefit_assignments(definition_id, member_id, coupon_id, granted_by, issue_number)
  VALUES(d.id, member_id_value, coupon_id_value, d.created_by, issued + 1);
  UPDATE benefit_definitions SET campaign_issued = campaign_issued + 1 WHERE id = d.id;
  receipt := jsonb_build_object('couponId', coupon_id_value);
  INSERT INTO benefit_action_audit(actor_id, request_key, action, payload, result)
  VALUES(member_id_value, p_key, 'claim_coupon', payload, receipt);
  RETURN receipt;
END $$;

REVOKE ALL ON FUNCTION public.r6_claim_coupon(text, text, uuid) FROM PUBLIC;
COMMIT;

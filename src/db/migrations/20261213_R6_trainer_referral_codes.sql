-- Zero-baht referral codes reuse shared promo checkout and its per-account lock.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.benefit_definitions DROP CONSTRAINT benefit_definitions_kind_policy,
  ADD CONSTRAINT benefit_definitions_kind_policy CHECK (
    (kind = 'COUPON' AND coupon_type IS NOT NULL AND code IS NULL AND discount_type IS NULL AND discount_value = 0
      AND ((coupon_type = 'EXTRA_DAYS' AND quota = 1 AND bonus_days > 0)
        OR (coupon_type = 'FRIEND_PASS' AND bonus_days = 0)
        OR (coupon_type = 'CUSTOM' AND campaign_code IS NOT NULL AND bonus_days = 0)))
    OR (kind = 'PROMO' AND coupon_type IS NULL AND code IS NOT NULL AND discount_type IS NOT NULL AND bonus_days = 0
      AND ((discount_type = 'FIXED' AND discount_value = trunc(discount_value) AND discount_value BETWEEN 0 AND 100000000)
        OR (discount_type = 'PERCENT' AND discount_value BETWEEN 0.01 AND 100)))
  );

DO $migration$
DECLARE patch record; ddl text;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    ('public.r6_create_scoped_promo(text,uuid,jsonb)',
      $old$ELSE e.value::text !~ '^[1-9][0-9]{0,8}$' END)$old$,
      $new$ELSE e.value::text !~ '^(0|[1-9][0-9]{0,8})$' END)$new$),
    ('public.r6_create_scoped_promo(text,uuid,jsonb)',
      $old$ maximum:=(p_payload->>'maxSatang')::integer;$old$,
      $new$ IF p_payload->>'discountType'='FIXED' AND (p_payload->>'discountValue')::numeric=0 AND actor.role<>'OWNER' THEN
  RAISE EXCEPTION 'Only the owner can create referral codes' USING ERRCODE='42501'; END IF;
 maximum:=(p_payload->>'maxSatang')::integer;$new$),
    ('public.real_benefits_admin_action(text,text,uuid,jsonb)',
      $old$ INSERT INTO benefit_definitions(kind,title,coupon_type,quota,bonus_days,code,$old$,
      $new$ IF p_payload->>'kind'='PROMO' AND COALESCE((p_payload->>'discountValue')::numeric,0)=0 THEN
   RAISE EXCEPTION 'Referral codes require the scoped writer' USING ERRCODE='22023'; END IF;
 INSERT INTO benefit_definitions(kind,title,coupon_type,quota,bonus_days,code,$new$),
    ('public.real_benefits_admin_action(text,text,uuid,jsonb)',
      $old$ 'promoOrders',COALESCE$old$,
      $new$ 'referralCounts',CASE WHEN actor.role='OWNER' THEN COALESCE((
    SELECT jsonb_object_agg(counts.code,counts.total) FROM (
      SELECT defs.code,count(o.id) AS total FROM public.benefit_definitions defs
      LEFT JOIN r4_online_private.active_paid_orders o ON o.promo_code=defs.code AND o.discount_satang=0
        AND o.promo_snapshot @> '{"discountType":"FIXED","discountValue":0}'::jsonb
      WHERE defs.kind='PROMO' AND defs.discount_type='FIXED' AND defs.discount_value=0 GROUP BY defs.code
    ) counts),'{}'::jsonb) ELSE NULL END,
 'promoOrders',COALESCE$new$),
    ('public.create_package_payment_order(uuid,integer,text,uuid,jsonb,jsonb)',
      $old$ IF discount<=0 OR discount>=subtotal THEN$old$,
      $new$ IF discount<0 OR discount>=subtotal OR (discount=0 AND NOT (d.discount_type='FIXED' AND d.discount_value=0)) THEN$new$),
    ('r4_online_private.cancellation_eligible(uuid,integer,timestamptz)',
      $old$   AND o.amount_satang>0 AND o.discount_satang=0 AND o.promo_code IS NULL AND o.promo_snapshot IS NULL$old$,
      $new$   AND o.amount_satang>0 AND o.discount_satang=0
   AND ((o.promo_code IS NULL AND o.promo_snapshot IS NULL)
     OR (o.promo_code=o.promo_snapshot->>'code'
       AND o.promo_snapshot @> '{"discountType":"FIXED","discountValue":0}'::jsonb
       AND EXISTS (SELECT FROM public.benefit_promo_reservations x WHERE x.order_id=o.id
         AND x.actor_id=o.member_id AND x.assignment_id IS NULL)))$new$),
    ('r4_online_private.cancellation_eligible(uuid,integer,timestamptz)',
      $old$   AND NOT EXISTS (SELECT FROM public.benefit_promo_reservations x WHERE x.order_id=o.id)$old$,
      $new$   AND (o.promo_code IS NOT NULL OR NOT EXISTS (SELECT FROM public.benefit_promo_reservations x WHERE x.order_id=o.id))$new$)
  ) AS p(signature,old_text,new_text) LOOP
    SELECT replace(pg_get_functiondef(oid), chr(13), '') INTO STRICT ddl FROM pg_proc
    WHERE oid = patch.signature::regprocedure AND NOT prosecdef;
    IF length(ddl)-length(replace(ddl,patch.old_text,'')) <> length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected referral code baseline: %', patch.signature;
    END IF;
    EXECUTE replace(ddl,patch.old_text,patch.new_text);
  END LOOP;
END $migration$;
COMMIT;

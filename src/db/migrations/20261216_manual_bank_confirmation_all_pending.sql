BEGIN;

-- Separate provider leases from bank settlement evidence. Keep the provider's
-- attempt and any verified proof intact, including when a provider reply arrives late.
DROP INDEX public.package_payment_one_inflight;
CREATE UNIQUE INDEX package_payment_one_inflight ON public.package_payment_attempts(order_id)
 WHERE provider_calls > 0 AND state IN ('PROCESSING','UNKNOWN','VERIFIED');
CREATE UNIQUE INDEX package_payment_one_bank_settlement ON public.package_payment_attempts(order_id)
 WHERE provider_calls = 0;

CREATE OR REPLACE FUNCTION public.confirm_package_payment_from_bank(p_order uuid,p_session text,p_ref text) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE o public.package_payment_orders; m public.members;
 confirmed timestamptz; expiry timestamptz; proof jsonb; ref text:=btrim(p_ref);
 manual_attempt uuid:=gen_random_uuid();
 capture boolean:=to_regclass('r4_online_private.settlement_before') IS NOT NULL;
BEGIN
 IF NOT public.bank_confirmation_staff(p_session) THEN RETURN 'FORBIDDEN'; END IF;
 IF ref IS NULL OR ref !~ '^[A-Za-z0-9._:/-]{1,100}$' THEN RETURN 'INVALID_REF'; END IF;

 -- Same member-before-order lock order as automatic settlement.
 SELECT * INTO m FROM public.members WHERE id=(SELECT member_id FROM public.package_payment_orders WHERE id=p_order) FOR UPDATE;
 SELECT * INTO o FROM public.package_payment_orders WHERE id=p_order AND member_id=m.id FOR UPDATE;
 IF NOT public.bank_confirmation_staff(p_session) THEN RETURN 'FORBIDDEN'; END IF;
 IF o.id IS NULL OR o.status<>'PENDING' OR o.amount_satang<=0 OR m.status='SUSPENDED' THEN RETURN 'UNAVAILABLE'; END IF;

 INSERT INTO public.payment_transfer_refs(trans_ref,source) VALUES(ref,'PACKAGE_ORDER:'||o.id)
 ON CONFLICT (trans_ref) DO NOTHING;
 IF NOT FOUND THEN RETURN 'DUPLICATE'; END IF;

 -- Finalizers also take the order lock and short-circuit on PAID; only one
 -- transaction can grant benefits, even if a provider attempt later becomes VERIFIED.
 -- Actual transfer time was not entered. Use confirmation time for the required paid_at field.
 confirmed:=clock_timestamp();
 expiry:=(CASE WHEN m.status='ACTIVE' AND m.expire_date>confirmed THEN m.expire_date ELSE confirmed END)
   + ((o.package_snapshot->>'durationDays')::integer*interval '24 hours');
 proof:=jsonb_build_object('source','MANUAL_BANK_CONFIRMATION','orderId',o.id,'transRef',ref,
   'amountSatang',o.amount_satang,'confirmedAt',confirmed);
 INSERT INTO public.package_payment_attempts(id,order_id,image_sha256,lease_token,provider_calls,state,evidence,created_at,updated_at)
 VALUES(manual_attempt,o.id,'manual:'||manual_attempt,manual_attempt,0,'VERIFIED',proof,confirmed,confirmed);

 -- Keep the existing PAID triggers (benefits, checkout coupons and provenance), including the R4 pre-state contract.
 IF capture THEN
   INSERT INTO r4_online_private.settlement_before(order_id,member_id,verified_attempt_id,expiry_before,status_before,points_before)
   VALUES(o.id,m.id,manual_attempt,m.expire_date,m.status::text,m.points);
 END IF;
 UPDATE public.members SET expire_date=expiry,status='ACTIVE',points=m.points+o.points_earned,updated_at=confirmed WHERE id=m.id;
 INSERT INTO public.package_payment_point_ledger(order_id,member_id,delta,balance_after)
 VALUES(o.id,m.id,o.points_earned,m.points+o.points_earned);
 UPDATE public.package_payment_orders SET status='PAID',paid_at=confirmed,confirmed_at=confirmed,
   membership_expires_at=expiry,trans_ref=ref,verification_snapshot=proof WHERE id=o.id;
 IF capture AND to_regclass('r4_online_private.settlement_effects') IS NOT NULL THEN
   IF NOT EXISTS (SELECT FROM r4_online_private.settlement_effects WHERE order_id=o.id) THEN
     RAISE EXCEPTION 'R4 manual settlement evidence hook did not run';
   END IF;
 END IF;
 RETURN 'PAID';
END $$;

COMMIT;

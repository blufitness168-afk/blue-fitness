-- Apply after the existing payment stack (including R4 settlement hooks, if installed).
BEGIN;
CREATE FUNCTION public.owner_pending_payment_actor(p_session text) RETURNS integer
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT m.id FROM public.auth_sessions s JOIN public.members m ON m.id=s.member_id
 WHERE s.token_hash=p_session AND s.mode='NORMAL' AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.role='OWNER' AND m.status<>'SUSPENDED'
$$;

CREATE FUNCTION public.claim_owner_pending_payment(p_order uuid,p_member integer,p_session text,p_lease uuid,p_hash text,p_can_verify boolean)
RETURNS SETOF public.package_payment_attempts
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE actor integer; o public.package_payment_orders; a public.package_payment_attempts;
BEGIN
 actor:=public.owner_pending_payment_actor(p_session);
 IF actor IS NULL THEN RAISE EXCEPTION 'OWNER session required' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM public.package_payment_orders WHERE id=p_order AND member_id=p_member FOR UPDATE;
 IF o.id IS NULL OR o.status<>'PENDING' OR o.upload_deadline>clock_timestamp() THEN RETURN; END IF;
 SELECT * INTO a FROM public.package_payment_attempts WHERE order_id=o.id AND image_sha256=p_hash FOR UPDATE;
 IF a.id IS NULL OR a.created_at>o.upload_deadline THEN RETURN; END IF;
 IF a.state='VERIFIED' AND a.provider_calls=2 AND EXISTS (
   SELECT FROM public.package_payment_resolution_audit r WHERE r.order_id=o.id AND r.attempt_id=a.id
   AND r.actor_member_id=actor AND r.action='OWNER_RECHECK' AND r.reason_code='STAFF_PENDING_ORDER_RECOVERY'
 ) THEN RETURN NEXT a; RETURN; END IF;
 IF p_can_verify IS DISTINCT FROM true OR a.state<>'UNKNOWN' OR a.provider_calls<>1 OR a.evidence IS NOT NULL
   OR a.updated_at>clock_timestamp()-interval '2 minutes'
   OR EXISTS (SELECT FROM public.package_payment_resolution_audit r WHERE r.order_id=o.id AND r.action='OWNER_RECHECK')
   THEN RETURN; END IF;
 IF public.owner_pending_payment_actor(p_session) IS DISTINCT FROM actor THEN
   RAISE EXCEPTION 'OWNER session expired' USING ERRCODE='42501'; END IF;
 INSERT INTO public.package_payment_resolution_audit(id,order_id,attempt_id,actor_member_id,action,reason_code,reason,reconciliation_evidence)
 VALUES(gen_random_uuid(),o.id,a.id,actor,'OWNER_RECHECK','STAFF_PENDING_ORDER_RECOVERY',
   'Owner confirmed one retry for an on-time slip with an unknown result',jsonb_build_object('originalCreatedAt',a.created_at,'providerCalls',a.provider_calls));
 RETURN QUERY UPDATE public.package_payment_attempts SET state='PROCESSING',lease_token=p_lease,
   provider_calls=provider_calls+1,updated_at=clock_timestamp() WHERE id=a.id RETURNING *;
END $$;

-- Extend only the session gate. Keep the installed settlement, benefit and deduplication logic intact.
DO $migration$
DECLARE
 signature constant regprocedure := 'public.finalize_package_payment(uuid,integer,text,uuid)'::regprocedure;
 anchor constant text := $part$IF o.id IS NULL OR NOT EXISTS(SELECT 1 FROM auth_sessions WHERE member_id=p_member AND mode = 'NORMAL' AND token_hash=p_session AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN RAISE EXCEPTION 'Unauthorized'; END IF;$part$;
 replacement constant text := $part$IF o.id IS NULL OR (NOT EXISTS(SELECT 1 FROM auth_sessions WHERE member_id=p_member AND mode = 'NORMAL' AND token_hash=p_session AND revoked_at IS NULL AND expires_at>clock_timestamp()) AND NOT EXISTS (
   SELECT 1 FROM public.package_payment_resolution_audit r
   JOIN public.package_payment_attempts recovery ON recovery.id=r.attempt_id AND recovery.order_id=r.order_id
   WHERE r.order_id=o.id AND r.attempt_id=p_attempt AND recovery.provider_calls=2 AND recovery.state='VERIFIED'
   AND r.action='OWNER_RECHECK' AND r.reason_code='STAFF_PENDING_ORDER_RECOVERY'
   AND r.actor_member_id=public.owner_pending_payment_actor(p_session)
 )) THEN RAISE EXCEPTION 'Unauthorized'; END IF;$part$;
 definition text;
BEGIN
 SELECT replace(pg_get_functiondef(signature),chr(13),'') INTO definition;
 IF (length(definition)-length(replace(definition,anchor,'')))<>length(anchor) THEN
   RAISE EXCEPTION 'Unexpected payment finalizer session gate' USING ERRCODE='0A000';
 END IF;
 EXECUTE replace(definition,anchor,replacement);
END $migration$;

REVOKE ALL ON FUNCTION public.owner_pending_payment_actor(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_owner_pending_payment(uuid,integer,text,uuid,text,boolean) FROM PUBLIC;
COMMIT;

-- Shared promo codes: price, scope and quota checks still run inside checkout.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
SET LOCAL lock_timeout = '5s';

-- Keep historical assignments, but new redemptions do not need one.
ALTER TABLE public.benefit_promo_reservations ALTER COLUMN assignment_id DROP NOT NULL;

DO $migration$
DECLARE ddl text; patch record;
BEGIN
  SELECT replace(pg_get_functiondef(oid), chr(13), '') INTO STRICT ddl FROM pg_proc
  WHERE oid = 'public.create_package_payment_order(uuid,integer,text,uuid,jsonb,jsonb)'::regprocedure
    AND NOT prosecdef;

  FOR patch IN SELECT * FROM (VALUES
    ($old$ a benefit_assignments%ROWTYPE;$old$, ''),
    ($old$ SELECT * INTO a FROM benefit_assignments WHERE definition_id=d.id AND member_id=p_member;
$old$, ''),
    ($old$ OR a.id IS NULL OR a.cancelled_at IS NOT NULL$old$, ''),
    ($old$ -- One use per assignment;$old$, $new$ -- One use per account;$new$),
    ($old$Assignment already reserved or consumed$old$, $new$Promo already used or reserved$new$),
    ($old$,'assignmentId',a.id$old$, ''),
    ($old$ IF a.id IS NOT NULL THEN
 INSERT INTO benefit_promo_reservations(order_id,assignment_id,actor_id) VALUES(existing.id,a.id,p_member);$old$,
     $new$ IF d.id IS NOT NULL THEN
 INSERT INTO benefit_promo_reservations(order_id,actor_id) VALUES(existing.id,p_member) ON CONFLICT (order_id) DO NOTHING;$new$)
  ) AS p(old_text, new_text)
  LOOP
    IF length(ddl) - length(replace(ddl, patch.old_text, '')) <> length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected payment promo function; shared promo migration not applied';
    END IF;
    ddl := replace(ddl, patch.old_text, patch.new_text);
  END LOOP;
  EXECUTE ddl;
END $migration$;

COMMIT;

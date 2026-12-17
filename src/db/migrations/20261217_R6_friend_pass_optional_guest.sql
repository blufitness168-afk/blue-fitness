-- Patch the installed R6 invoker in place to preserve its ownership and grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;

DO $patch$
DECLARE ddl text; r record;
BEGIN
  SELECT replace(pg_get_functiondef(oid), chr(13), '') INTO ddl
  FROM pg_proc
  WHERE oid = to_regprocedure('public.real_benefits_admin_action(text,text,uuid,jsonb)')
    AND NOT prosecdef AND proconfig = ARRAY['search_path=public, pg_catalog'];
  IF ddl IS NULL THEN
    RAISE EXCEPTION 'Expected R6 benefits admin invoker' USING ERRCODE='0A000';
  END IF;

  FOR r IN SELECT replace(anchor, chr(13), '') AS anchor,
                  replace(replacement, chr(13), '') AS replacement
    FROM (VALUES
    ($old$ ELSIF c.type='FRIEND_PASS' THEN
 IF length(btrim(COALESCE(p_payload->>'guestReference',''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Guest reference required' USING ERRCODE='22023'; END IF;$old$,
     $new$ ELSIF c.type='FRIEND_PASS' THEN
 IF length(btrim(p_payload->>'guestReference')) > 120 THEN RAISE EXCEPTION 'Guest reference too long' USING ERRCODE='22023'; END IF;$new$),
    ($old$CASE WHEN c.type='FRIEND_PASS' THEN btrim(p_payload->>'guestReference') END$old$,
     $new$CASE WHEN c.type='FRIEND_PASS' THEN NULLIF(btrim(p_payload->>'guestReference'),'') END$new$)
  ) AS patch(anchor,replacement) LOOP
    IF length(ddl)-length(replace(ddl,r.anchor,'')) <> length(r.anchor) THEN
      RAISE EXCEPTION 'Unexpected R6 FRIEND_PASS consumption definition' USING ERRCODE='0A000';
    END IF;
    ddl := replace(ddl,r.anchor,r.replacement);
  END LOOP;
  EXECUTE ddl;
END $patch$;
COMMIT;

-- Zinxhiri hash i regjistrit të auditimit (kërkesë e ATK-së: modul auditimi me kontroll integriteti).
-- Çdo rresht mban seq rendor për biznes, prev_hash dhe hash = SHA-256(prev_hash | përmbajtja).
-- Çdo ndryshim, fshirje ose futje me dorë e prish zinxhirin dhe zbulohet nga audit_verify().

ALTER TABLE "audit_log" ADD COLUMN "seq" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "prev_hash" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "hash" text DEFAULT '' NOT NULL;--> statement-breakpoint

-- Koka e zinxhirit për çdo biznes: rreshti i fundit. Pa qasje për aplikacionin; e prek vetëm trigger-i.
CREATE TABLE audit_chain_heads (
  business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  hash text NOT NULL
);
--> statement-breakpoint
REVOKE ALL ON audit_chain_heads FROM kontabilist_app;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION audit_genesis() RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT repeat('0', 64) $$;
--> statement-breakpoint

-- Përmbajtja kanonike e rreshtit (koha në UTC me mikrosekonda, jsonb në formën e normalizuar).
CREATE OR REPLACE FUNCTION audit_hash(prev text, business uuid, seq bigint, user_id uuid, action text, entity text, entity_id uuid, data jsonb, at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',
    prev, business::text, seq::text, coalesce(user_id::text, ''), action, entity, coalesce(entity_id::text, ''),
    coalesce(data::text, ''), to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
  ), 'UTF8')), 'hex')
$$;
--> statement-breakpoint

-- Rreshtat ekzistues: zinxhiri ndërtohet sipas kohës dhe id-së, biznes për biznes.
DO $$
DECLARE b uuid; r record; prev text; n bigint;
BEGIN
  FOR b IN SELECT DISTINCT business_id FROM audit_log WHERE business_id IS NOT NULL LOOP
    PERFORM set_config('app.business_id', b::text, true);
    prev := audit_genesis();
    n := 0;
    FOR r IN SELECT id, user_id, action, entity, entity_id, data, at FROM audit_log WHERE business_id = b ORDER BY at, id LOOP
      n := n + 1;
      UPDATE audit_log SET seq = n, prev_hash = prev,
        hash = audit_hash(prev, b, n, r.user_id, r.action, r.entity, r.entity_id, r.data, r.at)
      WHERE id = r.id
      RETURNING hash INTO prev;
    END LOOP;
    INSERT INTO audit_chain_heads (business_id, seq, hash) VALUES (b, n, prev);
  END LOOP;
  PERFORM set_config('app.business_id', '', true);
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX "audit_log_chain_uq" ON "audit_log" USING btree ("business_id","seq");
--> statement-breakpoint

-- Çdo rresht i ri lidhet me të fundit të biznesit (kyçje e kokës: pa gara mes transaksioneve).
CREATE OR REPLACE FUNCTION audit_log_chain() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h record;
BEGIN
  IF NEW.business_id IS NULL THEN
    RAISE EXCEPTION 'Regjistri i auditimit kërkon biznesin';
  END IF;
  INSERT INTO audit_chain_heads (business_id, seq, hash) VALUES (NEW.business_id, 0, audit_genesis())
    ON CONFLICT (business_id) DO NOTHING;
  SELECT seq, hash INTO h FROM audit_chain_heads WHERE business_id = NEW.business_id FOR UPDATE;
  NEW.at := coalesce(NEW.at, now());
  NEW.seq := h.seq + 1;
  NEW.prev_hash := h.hash;
  NEW.hash := audit_hash(h.hash, NEW.business_id, NEW.seq, NEW.user_id, NEW.action, NEW.entity, NEW.entity_id, NEW.data, NEW.at);
  UPDATE audit_chain_heads SET seq = NEW.seq, hash = NEW.hash WHERE business_id = NEW.business_id;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_chain_trg BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_chain();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Regjistri i auditimit nuk ndryshohet';
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_immutable_trg BEFORE UPDATE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
--> statement-breakpoint

-- Verifikimi: rillogarit çdo hash, kontrollon lidhjen me rreshtin e mëparshëm, vazhdimësinë e seq
-- dhe kokën (zbulon edhe fshirjen e rreshtave të fundit). Vetëm për biznesin aktiv.
CREATE OR REPLACE FUNCTION audit_verify(p_business uuid)
RETURNS TABLE (checked bigint, last_seq bigint, broken_seq bigint, reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE head record; bad record; n bigint; mx bigint;
BEGIN
  IF p_business IS DISTINCT FROM app_current_business() THEN
    RAISE EXCEPTION 'Verifikimi lejohet vetëm për biznesin aktiv';
  END IF;
  SELECT count(*), max(a.seq) INTO n, mx FROM audit_log a WHERE a.business_id = p_business;
  SELECT x.seq, x.reason INTO bad FROM (
    SELECT a.seq,
      CASE
        WHEN a.seq <> coalesce(lag(a.seq) OVER w, 0) + 1 THEN 'mungon rreshti para këtij'
        WHEN a.prev_hash <> coalesce(lag(a.hash) OVER w, audit_genesis()) THEN 'lidhja me rreshtin e mëparshëm është prishur'
        WHEN a.hash <> audit_hash(a.prev_hash, a.business_id, a.seq, a.user_id, a.action, a.entity, a.entity_id, a.data, a.at) THEN 'përmbajtja është ndryshuar'
      END AS reason
    FROM audit_log a WHERE a.business_id = p_business
    WINDOW w AS (ORDER BY a.seq)
  ) x WHERE x.reason IS NOT NULL ORDER BY x.seq LIMIT 1;
  IF bad.seq IS NOT NULL THEN
    RETURN QUERY SELECT n, mx, bad.seq, bad.reason;
    RETURN;
  END IF;
  SELECT h.seq, h.hash INTO head FROM audit_chain_heads h WHERE h.business_id = p_business;
  IF coalesce(head.seq, 0) <> coalesce(mx, 0)
     OR (mx IS NOT NULL AND head.hash <> (SELECT a.hash FROM audit_log a WHERE a.business_id = p_business AND a.seq = mx)) THEN
    RETURN QUERY SELECT n, mx, coalesce(mx, 0) + 1, 'mungojnë rreshtat e fundit'::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT n, mx, NULL::bigint, NULL::text;
END $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION audit_verify(uuid) TO kontabilist_app;

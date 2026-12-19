-- Kontrolli i bazës së rikthyer (thirret nga scripts/restore.sh; mund të thirret edhe vetë me psql -f).
-- Ndalet me gabim kur diçka nuk shkon; përndryshe shtyp një përmbledhje.
\pset footer off

\echo 'Migrimet e zbatuara:'
SELECT count(*) AS migrimet, to_timestamp(max(created_at) / 1000)::date AS i_fundit FROM drizzle.__drizzle_migrations;

\echo 'Të dhënat:'
SELECT
  (SELECT count(*) FROM firms) AS zyrat,
  (SELECT count(*) FROM businesses) AS bizneset,
  (SELECT count(*) FROM users) AS perdoruesit,
  (SELECT count(*) FROM journal_entries) AS regjistrimet,
  (SELECT count(*) FROM invoices) AS faturat,
  (SELECT count(*) FROM fiscal_coupons) AS kuponat,
  (SELECT count(*) FROM tax_declarations) AS deklaratat;

DO $$
DECLARE n int; t text;
BEGIN
  -- 1) Çdo regjistrim i postuar është në ekuilibër (debi = kredi)
  SELECT count(*) INTO n FROM (
    SELECT e.id FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
     WHERE e.status = 'posted' GROUP BY e.id HAVING sum(l.debit) <> sum(l.credit)
  ) x;
  IF n > 0 THEN RAISE EXCEPTION '% regjistrime të postuara nuk janë në ekuilibër', n; END IF;

  -- 2) Bilanci provë i çdo biznesi: debitë = kreditë
  SELECT count(*) INTO n FROM (
    SELECT e.business_id FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
     WHERE e.status = 'posted' GROUP BY e.business_id HAVING sum(l.debit) <> sum(l.credit)
  ) x;
  IF n > 0 THEN RAISE EXCEPTION '% biznese nuk kanë bilanc provë në ekuilibër', n; END IF;

  -- 3) RLS: çdo tabelë me business_id e ka të aktivizuar dhe të detyruar
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'business_id' AND NOT a.attisdropped
     WHERE s.nspname = 'public' AND c.relkind = 'r' AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
  LOOP
    RAISE EXCEPTION 'Tabela % nuk ka RLS të aktivizuar', t;
  END LOOP;

  -- 4) Rregullat në bazë (triggers) dhe të drejtat e rolit të aplikacionit
  SELECT count(*) INTO n FROM pg_trigger WHERE NOT tgisinternal;
  IF n < 50 THEN RAISE EXCEPTION 'Mungojnë rregullat e bazës (vetëm % triggers)', n; END IF;
  IF NOT has_table_privilege('kontabilist_app', 'journal_entries', 'INSERT') THEN
    RAISE EXCEPTION 'Roli kontabilist_app nuk ka të drejtat në tabela';
  END IF;

  -- 5) Numrat e faturave të shitjes pa boshllëqe brenda vitit (faturat e gjendjes fillestare mbajnë numrin e programit të vjetër)
  SELECT count(*) INTO n FROM (
    SELECT business_id, extract(year FROM issue_date) y, count(*) c, max(sequence) m
      FROM invoices WHERE kind = 'sales' AND sequence IS NOT NULL AND NOT opening GROUP BY 1, 2 HAVING count(*) <> max(sequence)
  ) x;
  IF n > 0 THEN RAISE EXCEPTION 'Numërimi i faturave ka boshllëqe në % biznes-vite', n; END IF;

  RAISE NOTICE '✓ Regjistrimet në ekuilibër, RLS aktiv, rregullat dhe të drejtat në vend, numërimi i faturave i plotë';
END $$;

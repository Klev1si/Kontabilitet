-- Kthimi te furnitori si dokument i yni: numri KF-VVVV-NNNN për çdo notë blerjeje (numri i furnitorit bëhet opsional),
-- rabati ekstra në rreshtat e notës dhe dërgimi i notës me email (PDF).

-- 1) Numrat KF për notat ekzistuese të furnitorëve, sipas datës brenda vitit. Ndryshohen vetëm kolonat e reja, ndaj
--    rregullat e notës (edhe kontrolli i shtyrë i totaleve) çaktivizohen gjatë këtij përditësimi: kontrolli i shtyrë
--    përndryshe mbetet në pritje dhe Postgres nuk lejon ALTER TABLE në të njëjtin transaksion.
ALTER TABLE credit_notes DISABLE TRIGGER credit_notes_guard_trg;
--> statement-breakpoint
ALTER TABLE credit_notes DISABLE TRIGGER credit_notes_check_trg;
--> statement-breakpoint
UPDATE credit_notes c SET own_sequence = x.seq, own_number = 'KF-' || x.yr || '-' || lpad(x.seq::text, 4, '0')
  FROM (SELECT id, to_char(issue_date, 'YYYY') AS yr,
               row_number() OVER (PARTITION BY business_id, to_char(issue_date, 'YYYY') ORDER BY issue_date, created_at, id) AS seq
          FROM credit_notes WHERE kind = 'purchase') x
 WHERE c.id = x.id;
--> statement-breakpoint
ALTER TABLE credit_notes ENABLE TRIGGER credit_notes_guard_trg;
--> statement-breakpoint
ALTER TABLE credit_notes ENABLE TRIGGER credit_notes_check_trg;
--> statement-breakpoint
ALTER TABLE credit_notes ADD CONSTRAINT credit_notes_own_number_ck
  CHECK ((kind = 'purchase') = (own_number IS NOT NULL) AND (own_number IS NULL) = (own_sequence IS NULL));
--> statement-breakpoint

-- 2) Numërimi KF dhe pandryshueshmëria e tij
CREATE OR REPLACE FUNCTION credit_notes_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE inv record; je record; yr text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Nota e kreditit nuk fshihet; anulohet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'issued' OR NEW.reversal_entry_id IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'Nota e kreditit krijohet e lëshuar' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, kind, status, opening, partner_id, issue_date INTO inv FROM invoices WHERE id = NEW.invoice_id;
    IF inv IS NULL OR inv.business_id <> NEW.business_id OR inv.kind <> NEW.kind OR inv.status <> 'issued' OR inv.opening THEN
      RAISE EXCEPTION 'Nota e kreditit është për një faturë të lëshuar të të njëjtit lloj' USING ERRCODE = 'check_violation';
    END IF;
    IF inv.partner_id <> NEW.partner_id THEN
      RAISE EXCEPTION 'Nota e kreditit është me partnerin e faturës' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.issue_date < inv.issue_date THEN
      RAISE EXCEPTION 'Nota e kreditit nuk mund të jetë para datës së faturës' USING ERRCODE = 'check_violation';
    END IF;
    IF btrim(NEW.reason) = '' THEN
      RAISE EXCEPTION 'Shëno arsyen e notës së kreditit' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.warehouse_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.id = NEW.warehouse_id AND w.business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Magazina nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, source, date INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'credit_note' OR je.date <> NEW.issue_date THEN
      RAISE EXCEPTION 'Nota e kreditit postohet me regjistrimin e vet në të njëjtën datë' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind = 'purchase' THEN
      -- Numri ynë i dokumentit (KF-2026-0001), seri pa boshllëqe për vit; numri i furnitorit është opsional
      NEW.sequence := NULL;
      PERFORM pg_advisory_xact_lock(hashtext('credit_note_own_number:' || NEW.business_id::text));
      yr := to_char(NEW.issue_date, 'YYYY');
      SELECT COALESCE(max(own_sequence), 0) + 1 INTO NEW.own_sequence FROM credit_notes
       WHERE business_id = NEW.business_id AND kind = 'purchase' AND own_number LIKE 'KF-' || yr || '-%';
      NEW.own_number := 'KF-' || yr || '-' || lpad(NEW.own_sequence::text, 4, '0');
      IF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
        NEW.number := NEW.own_number;
      END IF;
      RETURN NEW;
    END IF;
    NEW.own_number := NULL;
    NEW.own_sequence := NULL;
    -- Numri: seri e veçantë për vit, pa boshllëqe
    PERFORM pg_advisory_xact_lock(hashtext('credit_note_number:' || NEW.business_id::text));
    yr := to_char(NEW.issue_date, 'YYYY');
    SELECT COALESCE(max(sequence), 0) + 1 INTO NEW.sequence FROM credit_notes
     WHERE business_id = NEW.business_id AND kind = 'sales' AND number LIKE 'NK-' || yr || '-%';
    NEW.number := 'NK-' || yr || '-' || lpad(NEW.sequence::text, 4, '0');
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Nota e anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.reversal_entry_id IS NULL
     OR ROW(NEW.business_id, NEW.kind, NEW.number, NEW.sequence, NEW.own_number, NEW.own_sequence, NEW.invoice_id, NEW.partner_id, NEW.issue_date, NEW.reason, NEW.return_goods,
            NEW.warehouse_id, NEW.subtotal, NEW.vat_total, NEW.total, NEW.applied, NEW.refund, NEW.journal_entry_id, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.kind, OLD.number, OLD.sequence, OLD.own_number, OLD.own_sequence, OLD.invoice_id, OLD.partner_id, OLD.issue_date, OLD.reason, OLD.return_goods,
            OLD.warehouse_id, OLD.subtotal, OLD.vat_total, OLD.total, OLD.applied, OLD.refund, OLD.journal_entry_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Nota e kreditit nuk ndryshon; anuloje' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, status, reversal_of, date INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
  IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id
     OR je.date < NEW.issue_date THEN
    RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të notës' USING ERRCODE = 'check_violation';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint

-- 3) Email-i me notën e kreditit
CREATE OR REPLACE FUNCTION email_outbox_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Email-et e dërguara nuk fshihen' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.sent_at IS NOT NULL THEN
      RAISE EXCEPTION 'Email-i regjistrohet para dërgimit' USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.kind::text = 'invoice') <> (NEW.invoice_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Email-i i faturës lidhet me faturën' USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.kind::text = 'credit_note') <> (NEW.credit_note_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Email-i i notës lidhet me notën e kreditit' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.credit_note_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM credit_notes WHERE id = NEW.credit_note_id AND business_id = NEW.business_id
    ) THEN
      RAISE EXCEPTION 'Nota e kreditit nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM invoices WHERE id = NEW.invoice_id AND business_id = NEW.business_id AND kind = 'sales' AND status IN ('issued', 'cancelled')
    ) THEN
      RAISE EXCEPTION 'Dërgohen vetëm faturat e shitjes të lëshuara' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'Statusi i email-it është caktuar tashmë' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.business_id, NEW.user_id, NEW.kind, NEW."to", NEW.reply_to, NEW.subject, NEW.text, NEW.html, NEW.created_by, NEW.dedupe_key, NEW.invoice_id, NEW.credit_note_id, NEW.created_at)
     IS DISTINCT FROM (OLD.business_id, OLD.user_id, OLD.kind, OLD."to", OLD.reply_to, OLD.subject, OLD.text, OLD.html, OLD.created_by, OLD.dedupe_key, OLD.invoice_id, OLD.credit_note_id, OLD.created_at) THEN
    RAISE EXCEPTION 'Përmbajtja e email-it nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'pending' OR (NEW.status = 'failed') <> (NEW.error IS NOT NULL) OR (NEW.status = 'failed') = (NEW.sent_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Statusi i email-it nuk është i vlefshëm' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

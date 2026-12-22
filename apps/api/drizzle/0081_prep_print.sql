ALTER TABLE dining_prep
  ADD COLUMN print_id uuid,
  ADD COLUMN print_sent boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT dining_print_sent CHECK (NOT print_sent OR print_id IS NOT NULL);

ALTER TABLE partners
  ADD COLUMN farmer_type text,
  ADD COLUMN farmer_number text,
  ADD COLUMN farmer_tax_id text,
  ADD CONSTRAINT partners_farmer_profile CHECK (
    (farmer_type IS NULL AND farmer_number IS NULL AND farmer_tax_id IS NULL)
    OR (farmer_type IS NOT NULL AND farmer_type IN ('individual', 'business') AND is_supplier)
  );

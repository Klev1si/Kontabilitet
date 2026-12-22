ALTER TABLE fiscal_coupon_items ADD COLUMN category_id integer NOT NULL DEFAULT 1 CHECK (category_id BETWEEN 1 AND 53);

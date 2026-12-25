ALTER TABLE dining_orders ADD COLUMN card_part numeric(18,2)
  CHECK(card_part IS NULL OR (payment IS NOT DISTINCT FROM 'cash' AND card_part>0 AND card_part<total));

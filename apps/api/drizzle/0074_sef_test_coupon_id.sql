-- Personal SEF tests share one durable namespace, even across POS, branch,
-- application, profile deletion and concurrent sessions. Leave legacy low IDs alone.
CREATE SEQUENCE public.sef_test_coupon_id AS bigint NO CYCLE;
--> statement-breakpoint
SELECT setval('public.sef_test_coupon_id', floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint);
--> statement-breakpoint
GRANT USAGE ON SEQUENCE public.sef_test_coupon_id TO kontabilist_app;

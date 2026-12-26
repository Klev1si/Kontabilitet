CREATE TABLE finance_budgets (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 year int NOT NULL CHECK(year BETWEEN 2000 AND 2099),
 account_id uuid NOT NULL REFERENCES accounts(id),
 amounts numeric(16,2)[] NOT NULL CHECK(cardinality(amounts)=12 AND 0<=ALL(amounts)),
 variable boolean NOT NULL, version int NOT NULL DEFAULT 1,
 PRIMARY KEY(business_id,year,account_id)
);
--> statement-breakpoint
CREATE TABLE finance_mail (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 frequency text NOT NULL CHECK(frequency IN ('daily','weekly','monthly')),
 active boolean NOT NULL, next_day date NOT NULL, last_day date, state text,
 PRIMARY KEY(business_id,user_id,frequency)
);
--> statement-breakpoint
CREATE INDEX finance_mail_due ON finance_mail(next_day) WHERE active;
--> statement-breakpoint
ALTER TABLE finance_budgets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE finance_budgets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY finance_business ON finance_budgets USING (business_id=app_current_business());
--> statement-breakpoint
ALTER TABLE finance_mail ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE finance_mail FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY finance_user ON finance_mail USING (business_id=app_current_business() AND user_id=app_current_user());
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON finance_budgets,finance_mail TO kontabilist_app;
--> statement-breakpoint
CREATE FUNCTION app_finance_due() RETURNS TABLE(business_id uuid,user_id uuid,frequency text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.business_id,m.user_id,m.frequency FROM public.finance_mail m
 WHERE m.active AND m.next_day <= (now() AT TIME ZONE 'Europe/Belgrade')::date
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_finance_due() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_finance_due() TO kontabilist_app;

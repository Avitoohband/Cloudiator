-- Cloudiator 2.0.3, M55: the ad test's two campaign codes (yt-ad-01, google-search-01) in the sign-up source registry.
-- Created by Supabase CLI 2.120.0 `migration new ad_links` on M01-M54 (data only, which db pull cannot see), then completed
-- verbatim from supabase/sql/63-ad-links.sql (SHA-256 74fdfdd60ecf745a108a9b55d3e64cb8dad19cb409fb2a4f6ac99d9aacaff97b) between its begin and commit: the CLI runs each
-- migration in its own transaction. Evidence: logs/p205-m55-20261209/. Locks: ROW EXCLUSIVE on private.signup_source_codes.

insert into private.signup_source_codes(code) values
  ('yt-ad-01'),('google-search-01')
on conflict (code) do nothing;

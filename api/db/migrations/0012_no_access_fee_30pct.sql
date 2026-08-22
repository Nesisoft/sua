-- No-access compensation: 40% -> 30% of the session rate.
--
-- This is what a tutor is paid when they travelled to a lesson that could not
-- happen — either because they claimed "Parent not home", or because they
-- checked in and no scan ever followed (the timeout sweep now resolves that
-- state here rather than leaving it stuck forever).
--
-- The rate has always been admin-settable in Catalog -> Fee rules; this only
-- moves the default. Rows an operator has already tuned away from the old
-- default are left alone.

ALTER TABLE fee_rules ALTER COLUMN no_access_fee_bps SET DEFAULT 3000;

UPDATE fee_rules SET no_access_fee_bps = 3000 WHERE no_access_fee_bps = 4000;

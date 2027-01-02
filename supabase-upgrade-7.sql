-- Royal Sleep upgrade 7
-- Adds global site-wide discount percent setting.
-- Run in Supabase SQL Editor.

alter table public.site_settings
  add column if not exists site_discount_percent numeric;

-- 0 or null = no discount
update public.site_settings
set site_discount_percent = coalesce(site_discount_percent, 0)
where id = 1;

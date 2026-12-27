-- ============================================================
-- Royal Sleep - UPGRADE 5: Shipping by governorate + Stock alerts + Order status history
-- شغّل الملف ده كامل في Supabase SQL Editor مرة واحدة
-- بعد supabase-setup.sql و supabase-upgrade-2/3/4.sql
-- ============================================================

-- ------------------------------------------------------------
-- 1) إعدادات الشحن حسب المحافظة
--    القيمة NULL = الشحن التلقائي معطّل؛ القيمة 0 = شحن مجاني للفئة
-- ------------------------------------------------------------
alter table public.site_settings
  add column if not exists shipping_cairo_giza numeric(10,2) default 150,
  add column if not exists shipping_near numeric(10,2) default 250,
  add column if not exists shipping_far numeric(10,2) default 350,
  add column if not exists shipping_free_over numeric(10,2) default null;

-- ------------------------------------------------------------
-- 2) حقول الشحن وسجل حالات الطلب
-- ------------------------------------------------------------
alter table public.orders
  add column if not exists shipping_fee numeric(10,2) not null default 0,
  add column if not exists shipping_label text not null default '',
  add column if not exists status_updated_at timestamptz not null default now(),
  add column if not exists status_history jsonb not null default '[]'::jsonb;

-- تسجيل كل تغيير في حالة الطلب تلقائياً (للخط الزمني في التتبع ولوحة الأدمن)
create or replace function public.track_order_status_history()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.status is distinct from old.status then
    new.status_updated_at := now();
    new.status_history := coalesce(old.status_history, '[]'::jsonb)
      || jsonb_build_array(jsonb_build_object('status', new.status, 'at', now()));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_order_status_history on public.orders;
create trigger trg_order_status_history
  before update on public.orders
  for each row execute function public.track_order_status_history();

-- ------------------------------------------------------------
-- 3) طلبات «أخبرني عند التوفر» للمقاسات النافدة
-- ------------------------------------------------------------
create table if not exists public.stock_notifications (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  size_label text not null default '',
  contact text not null,
  status text not null default 'pending', -- pending | done
  created_at timestamptz not null default now(),
  done_at timestamptz
);
alter table public.stock_notifications enable row level security;

drop policy if exists "Public create stock notification" on public.stock_notifications;
create policy "Public create stock notification" on public.stock_notifications
  for insert with check (
    status = 'pending'
    and char_length(trim(contact)) between 6 and 120
    and char_length(size_label) <= 60
  );

drop policy if exists "Admin read stock notifications" on public.stock_notifications;
create policy "Admin read stock notifications" on public.stock_notifications
  for select using (public.is_admin());

drop policy if exists "Admin update stock notifications" on public.stock_notifications;
create policy "Admin update stock notifications" on public.stock_notifications
  for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admin delete stock notifications" on public.stock_notifications;
create policy "Admin delete stock notifications" on public.stock_notifications
  for delete using (public.is_admin());

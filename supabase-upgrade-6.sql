-- ============================================================
-- Royal Sleep - UPGRADE 6: صور الموقع القابلة للتعديل من الأدمن
-- شغّل الملف ده مرة واحدة في Supabase SQL Editor
-- ============================================================

alter table public.site_settings
  add column if not exists site_images jsonb not null default '{}'::jsonb;

-- تأكيد إن سياسة الأدمن تسمح بتحديث العمود (السياسة الحالية for all using is_admin() تغطيه)
-- لا تغيير مطلوب على RLS.
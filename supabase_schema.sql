-- نفّذ هذا الملف مرة واحدة في Supabase SQL Editor.
-- لا تضع SUPABASE_SERVICE_ROLE_KEY داخل هذا الملف أو في الواجهة الأمامية.
create table if not exists public.wa_state (
  scope text not null,
  path text not null,
  content text not null,
  updated_at timestamptz not null default now(),
  primary key (scope, path)
);

create index if not exists wa_state_scope_idx on public.wa_state (scope);

-- الوصول يتم من الخادم فقط عبر Service Role Key.
-- لا تفتح صلاحيات القراءة/الكتابة العامة لهذا الجدول.
alter table public.wa_state enable row level security;

create table if not exists public.producao_hidraulica_subtarefas (
  id uuid primary key default gen_random_uuid(),
  obra_id integer not null references public.obras(id) on delete cascade,
  pagina_id uuid references public.producao_empreita_paginas(id) on delete restrict,
  tarefa_id uuid not null references public.producao_hidraulica_tarefas(id) on delete cascade,
  nome text not null,
  metragem_prevista numeric(12, 2) not null check (metragem_prevista > 0),
  ordem integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint producao_hidraulica_subtarefas_id_tarefa_unique unique (id, tarefa_id)
);

create index if not exists idx_producao_hidraulica_subtarefas_tarefa_ordem
  on public.producao_hidraulica_subtarefas (tarefa_id, ordem);

create table if not exists public.producao_eletrica_subtarefas (
  id uuid primary key default gen_random_uuid(),
  obra_id integer not null references public.obras(id) on delete cascade,
  tarefa_id uuid not null references public.producao_eletrica_tarefas(id) on delete cascade,
  nome text not null,
  metragem_prevista numeric(12, 2) not null check (metragem_prevista > 0),
  ordem integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint producao_eletrica_subtarefas_id_tarefa_unique unique (id, tarefa_id)
);

create index if not exists idx_producao_eletrica_subtarefas_tarefa_ordem
  on public.producao_eletrica_subtarefas (tarefa_id, ordem);

alter table public.producao_hidraulica_registros
  add column if not exists subtarefa_id uuid;

alter table public.producao_eletrica_registros
  add column if not exists subtarefa_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'producao_hidraulica_registros_subtarefa_tarefa_fkey'
      and conrelid = 'public.producao_hidraulica_registros'::regclass
  ) then
    alter table public.producao_hidraulica_registros
      add constraint producao_hidraulica_registros_subtarefa_tarefa_fkey
      foreign key (subtarefa_id, tarefa_id)
      references public.producao_hidraulica_subtarefas(id, tarefa_id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'producao_eletrica_registros_subtarefa_tarefa_fkey'
      and conrelid = 'public.producao_eletrica_registros'::regclass
  ) then
    alter table public.producao_eletrica_registros
      add constraint producao_eletrica_registros_subtarefa_tarefa_fkey
      foreign key (subtarefa_id, tarefa_id)
      references public.producao_eletrica_subtarefas(id, tarefa_id)
      on delete restrict;
  end if;
end;
$$;

alter table public.producao_hidraulica_subtarefas enable row level security;
alter table public.producao_eletrica_subtarefas enable row level security;

drop policy if exists producao_hidraulica_subtarefas_select_shared on public.producao_hidraulica_subtarefas;
drop policy if exists producao_hidraulica_subtarefas_insert_shared on public.producao_hidraulica_subtarefas;
drop policy if exists producao_hidraulica_subtarefas_update_shared on public.producao_hidraulica_subtarefas;
drop policy if exists producao_hidraulica_subtarefas_delete_shared on public.producao_hidraulica_subtarefas;

create policy producao_hidraulica_subtarefas_select_shared
  on public.producao_hidraulica_subtarefas for select to authenticated
  using (public.user_can_view_obra(obra_id::bigint));
create policy producao_hidraulica_subtarefas_insert_shared
  on public.producao_hidraulica_subtarefas for insert to authenticated
  with check (public.user_can_edit_obra(obra_id::bigint));
create policy producao_hidraulica_subtarefas_update_shared
  on public.producao_hidraulica_subtarefas for update to authenticated
  using (public.user_can_edit_obra(obra_id::bigint))
  with check (public.user_can_edit_obra(obra_id::bigint));
create policy producao_hidraulica_subtarefas_delete_shared
  on public.producao_hidraulica_subtarefas for delete to authenticated
  using (public.user_can_edit_obra(obra_id::bigint));

drop policy if exists producao_eletrica_subtarefas_select_shared on public.producao_eletrica_subtarefas;
drop policy if exists producao_eletrica_subtarefas_insert_shared on public.producao_eletrica_subtarefas;
drop policy if exists producao_eletrica_subtarefas_update_shared on public.producao_eletrica_subtarefas;
drop policy if exists producao_eletrica_subtarefas_delete_shared on public.producao_eletrica_subtarefas;

create policy producao_eletrica_subtarefas_select_shared
  on public.producao_eletrica_subtarefas for select to authenticated
  using (public.user_can_view_obra(obra_id::bigint));
create policy producao_eletrica_subtarefas_insert_shared
  on public.producao_eletrica_subtarefas for insert to authenticated
  with check (public.user_can_edit_obra(obra_id::bigint));
create policy producao_eletrica_subtarefas_update_shared
  on public.producao_eletrica_subtarefas for update to authenticated
  using (public.user_can_edit_obra(obra_id::bigint))
  with check (public.user_can_edit_obra(obra_id::bigint));
create policy producao_eletrica_subtarefas_delete_shared
  on public.producao_eletrica_subtarefas for delete to authenticated
  using (public.user_can_edit_obra(obra_id::bigint));

create or replace function public.atualizar_metragem_tarefa_hidraulica()
returns trigger
language plpgsql
as $$
declare
  id_tarefa uuid;
begin
  id_tarefa := coalesce(new.tarefa_id, old.tarefa_id);
  update public.producao_hidraulica_tarefas
  set metragem_prevista = coalesce((
    select sum(metragem_prevista)
    from public.producao_hidraulica_subtarefas
    where tarefa_id = id_tarefa
  ), 0)
  where id = id_tarefa;
  return null;
end;
$$;

create or replace function public.atualizar_metragem_tarefa_eletrica()
returns trigger
language plpgsql
as $$
declare
  id_tarefa uuid;
begin
  id_tarefa := coalesce(new.tarefa_id, old.tarefa_id);
  update public.producao_eletrica_tarefas
  set metragem_prevista = coalesce((
    select sum(metragem_prevista)
    from public.producao_eletrica_subtarefas
    where tarefa_id = id_tarefa
  ), 0)
  where id = id_tarefa;
  return null;
end;
$$;

drop trigger if exists trg_atualizar_metragem_tarefa_hidraulica
  on public.producao_hidraulica_subtarefas;
create trigger trg_atualizar_metragem_tarefa_hidraulica
  after insert or update of metragem_prevista or delete
  on public.producao_hidraulica_subtarefas
  for each row execute function public.atualizar_metragem_tarefa_hidraulica();

drop trigger if exists trg_atualizar_metragem_tarefa_eletrica
  on public.producao_eletrica_subtarefas;
create trigger trg_atualizar_metragem_tarefa_eletrica
  after insert or update of metragem_prevista or delete
  on public.producao_eletrica_subtarefas
  for each row execute function public.atualizar_metragem_tarefa_eletrica();

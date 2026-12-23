drop table if exists public.todos;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  avatar_url text,
  updated_at timestamptz not null default now()
);

create table public.task_boards (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  invite_code text not null unique check (length(invite_code) between 5 and 10),
  owner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.board_members (
  board_id uuid not null references public.task_boards (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (board_id, user_id)
);

create table public.sections (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.task_boards (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  description text not null default '',
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.sections (id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 240),
  note text not null default '',
  assignee_name text not null default '',
  done boolean not null default false,
  assignee_id uuid references public.profiles (id) on delete set null,
  due_date date,
  reminder_days smallint check (reminder_days is null or reminder_days in (1, 2, 7, 30)),
  position integer not null default 0,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.task_links (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks (id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 100),
  url text not null check (url ~ '^https?://'),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create index board_members_user_id_idx on public.board_members (user_id);
create index sections_board_position_idx on public.sections (board_id, position);
create index tasks_section_position_idx on public.tasks (section_id, position);
create index tasks_assignee_idx on public.tasks (assignee_id);
create index task_links_task_id_idx on public.task_links (task_id);

create or replace function public.is_board_member(target_board_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.board_members
    where board_id = target_board_id
      and user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_board_member(uuid) from public, anon;
grant execute on function public.is_board_member(uuid) to authenticated;

create or replace function public.join_board_by_code(invite_code_input text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  matched_board_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in is required to join a board';
  end if;

  select id into matched_board_id
  from public.task_boards
  where invite_code = upper(trim(invite_code_input));

  if matched_board_id is null then
    raise exception 'Room code was not found';
  end if;

  insert into public.board_members (board_id, user_id, role)
  values (matched_board_id, (select auth.uid()), 'member')
  on conflict (board_id, user_id) do nothing;

  return matched_board_id;
end;
$$;

revoke all on function public.join_board_by_code(text) from public, anon;
grant execute on function public.join_board_by_code(text) to authenticated;

alter table public.profiles enable row level security;
alter table public.task_boards enable row level security;
alter table public.board_members enable row level security;
alter table public.sections enable row level security;
alter table public.tasks enable row level security;
alter table public.task_links enable row level security;

create policy "Users read their profile and board teammates"
  on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1 from public.board_members teammate
      where teammate.user_id = profiles.id
        and public.is_board_member(teammate.board_id)
    )
  );
create policy "Users create their profile"
  on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy "Users update their profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "Members read their boards"
  on public.task_boards for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_board_member(id));
create policy "Users create boards they own"
  on public.task_boards for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "Owners update their boards"
  on public.task_boards for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy "Owners delete their boards"
  on public.task_boards for delete to authenticated
  using (owner_id = (select auth.uid()));

create policy "Members read board members"
  on public.board_members for select to authenticated
  using (public.is_board_member(board_id) or user_id = (select auth.uid()));
create policy "Owners add themselves as board owner"
  on public.board_members for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and role = 'owner'
    and exists (
      select 1 from public.task_boards board
      where board.id = board_id and board.owner_id = (select auth.uid())
    )
  );
create policy "Members leave or owners remove board members"
  on public.board_members for delete to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.task_boards board
      where board.id = board_id and board.owner_id = (select auth.uid())
    )
  );

create policy "Members read sections"
  on public.sections for select to authenticated
  using (public.is_board_member(board_id));
create policy "Members add sections"
  on public.sections for insert to authenticated
  with check (public.is_board_member(board_id));
create policy "Members update sections"
  on public.sections for update to authenticated
  using (public.is_board_member(board_id))
  with check (public.is_board_member(board_id));
create policy "Members delete sections"
  on public.sections for delete to authenticated
  using (public.is_board_member(board_id));

create policy "Members read tasks"
  on public.tasks for select to authenticated
  using (exists (select 1 from public.sections section where section.id = section_id and public.is_board_member(section.board_id)));
create policy "Members add tasks"
  on public.tasks for insert to authenticated
  with check (created_by = (select auth.uid()) and exists (select 1 from public.sections section where section.id = section_id and public.is_board_member(section.board_id)));
create policy "Members update tasks"
  on public.tasks for update to authenticated
  using (exists (select 1 from public.sections section where section.id = section_id and public.is_board_member(section.board_id)))
  with check (exists (select 1 from public.sections section where section.id = section_id and public.is_board_member(section.board_id)));
create policy "Members delete tasks"
  on public.tasks for delete to authenticated
  using (exists (select 1 from public.sections section where section.id = section_id and public.is_board_member(section.board_id)));

create policy "Members read task links"
  on public.task_links for select to authenticated
  using (exists (select 1 from public.tasks task join public.sections section on section.id = task.section_id where task.id = task_id and public.is_board_member(section.board_id)));
create policy "Members add task links"
  on public.task_links for insert to authenticated
  with check (created_by = (select auth.uid()) and exists (select 1 from public.tasks task join public.sections section on section.id = task.section_id where task.id = task_id and public.is_board_member(section.board_id)));
create policy "Members update task links"
  on public.task_links for update to authenticated
  using (exists (select 1 from public.tasks task join public.sections section on section.id = task.section_id where task.id = task_id and public.is_board_member(section.board_id)))
  with check (exists (select 1 from public.tasks task join public.sections section on section.id = task.section_id where task.id = task_id and public.is_board_member(section.board_id)));
create policy "Members delete task links"
  on public.task_links for delete to authenticated
  using (exists (select 1 from public.tasks task join public.sections section on section.id = task.section_id where task.id = task_id and public.is_board_member(section.board_id)));

grant select, insert, update, delete on public.profiles, public.task_boards, public.board_members, public.sections, public.tasks, public.task_links to authenticated;
grant usage on schema public to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-avatars', 'profile-avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Users upload their own profile avatar"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy "Users update their own profile avatar"
  on storage.objects for update to authenticated
  using (bucket_id = 'profile-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text))
  with check (bucket_id = 'profile-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy "Users delete their own profile avatar"
  on storage.objects for delete to authenticated
  using (bucket_id = 'profile-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text));

do $$
declare
  table_name text;
begin
  foreach table_name in array array['task_boards', 'board_members', 'sections', 'tasks', 'task_links'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end;
$$;

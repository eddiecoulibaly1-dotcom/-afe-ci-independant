-- AFE-CI Debate Engine: make workspace owner_id authoritative in direct RLS policies.
-- This migration changes policies only; it does not alter tables or data.
-- Apply only after the Preview/test database is explicitly confirmed isolated.

drop policy if exists debates_select_access on public.debates;
create policy debates_select_access on public.debates
for select to authenticated
using (
  public.debates.user_id = (select auth.uid())
  or exists (
    select 1 from public.debate_workspaces w
    where w.id = public.debates.workspace_id
      and w.owner_id = (select auth.uid())
  )
  or exists (
    select 1 from public.debate_workspace_members m
    where m.workspace_id = public.debates.workspace_id
      and m.user_id = (select auth.uid())
  )
  or exists (
    select 1 from public.debate_shares s
    where s.debate_id = public.debates.id
      and s.user_id = (select auth.uid())
  )
);

drop policy if exists debates_update_access on public.debates;
create policy debates_update_access on public.debates
for update to authenticated
using (
  public.debates.user_id = (select auth.uid())
  or exists (
    select 1 from public.debate_workspaces w
    where w.id = public.debates.workspace_id
      and w.owner_id = (select auth.uid())
  )
  or exists (
    select 1 from public.debate_workspace_members m
    where m.workspace_id = public.debates.workspace_id
      and m.user_id = (select auth.uid())
      and m.role in ('admin','editor')
  )
  or exists (
    select 1 from public.debate_shares s
    where s.debate_id = public.debates.id
      and s.user_id = (select auth.uid())
      and s.permission = 'editor'
  )
)
with check (
  public.debates.user_id = (select auth.uid())
  or public.debates.workspace_id is null
  or exists (
    select 1 from public.debate_workspaces w
    where w.id = public.debates.workspace_id
      and w.owner_id = (select auth.uid())
  )
  or exists (
    select 1 from public.debate_workspace_members m
    where m.workspace_id = public.debates.workspace_id
      and m.user_id = (select auth.uid())
      and m.role in ('admin','editor')
  )
);

drop policy if exists debate_rounds_select_access on public.debate_rounds;
create policy debate_rounds_select_access on public.debate_rounds
for select to authenticated
using (
  exists (
    select 1 from public.debates d
    where d.id = public.debate_rounds.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
        )
      )
  )
);

drop policy if exists debate_events_select_access on public.debate_events;
create policy debate_events_select_access on public.debate_events
for select to authenticated
using (
  exists (
    select 1 from public.debates d
    where d.id = public.debate_events.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
        )
      )
  )
);

drop policy if exists debate_hypotheses_select_access on public.debate_hypotheses;
create policy debate_hypotheses_select_access on public.debate_hypotheses
for select to authenticated
using (
  exists (
    select 1 from public.debates d
    where d.id = public.debate_hypotheses.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
        )
      )
  )
);

drop policy if exists debate_evidence_select_access on public.debate_evidence;
create policy debate_evidence_select_access on public.debate_evidence
for select to authenticated
using (
  exists (
    select 1 from public.debates d
    where d.id = public.debate_evidence.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
        )
      )
  )
);

drop policy if exists debate_decisions_select_access on public.debate_decisions;
create policy debate_decisions_select_access on public.debate_decisions
for select to authenticated
using (
  exists (
    select 1 from public.debates d
    where d.id = public.debate_decisions.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
        )
      )
  )
);

-- Share-link management uses the persisted workspace owner and admin/editor memberships.
-- A membership row whose role is 'owner' is never an ownership proof.
drop policy if exists debate_share_links_owner_select on public.debate_share_links;
create policy debate_share_links_owner_select on public.debate_share_links
for select to authenticated
using (
  created_by = (select auth.uid())
  and exists (
    select 1 from public.debates d
    where d.id = public.debate_share_links.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
            and m.role in ('admin','editor')
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
            and s.permission = 'editor'
        )
      )
  )
);

drop policy if exists debate_share_links_owner_insert on public.debate_share_links;
create policy debate_share_links_owner_insert on public.debate_share_links
for insert to authenticated
with check (
  created_by = (select auth.uid())
  and exists (
    select 1 from public.debates d
    where d.id = public.debate_share_links.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
            and m.role in ('admin','editor')
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
            and s.permission = 'editor'
        )
      )
  )
);

drop policy if exists debate_share_links_owner_update on public.debate_share_links;
create policy debate_share_links_owner_update on public.debate_share_links
for update to authenticated
using (
  created_by = (select auth.uid())
  and exists (
    select 1 from public.debates d
    where d.id = public.debate_share_links.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
            and m.role in ('admin','editor')
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
            and s.permission = 'editor'
        )
      )
  )
)
with check (
  created_by = (select auth.uid())
  and exists (
    select 1 from public.debates d
    where d.id = public.debate_share_links.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
            and m.role in ('admin','editor')
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
            and s.permission = 'editor'
        )
      )
  )
);

drop policy if exists debate_share_links_owner_delete on public.debate_share_links;
create policy debate_share_links_owner_delete on public.debate_share_links
for delete to authenticated
using (
  created_by = (select auth.uid())
  and exists (
    select 1 from public.debates d
    where d.id = public.debate_share_links.debate_id
      and (
        d.user_id = (select auth.uid())
        or exists (
          select 1 from public.debate_workspaces w
          where w.id = d.workspace_id
            and w.owner_id = (select auth.uid())
        )
        or exists (
          select 1 from public.debate_workspace_members m
          where m.workspace_id = d.workspace_id
            and m.user_id = (select auth.uid())
            and m.role in ('admin','editor')
        )
        or exists (
          select 1 from public.debate_shares s
          where s.debate_id = d.id
            and s.user_id = (select auth.uid())
            and s.permission = 'editor'
        )
      )
  )
);

notify pgrst, 'reload schema';

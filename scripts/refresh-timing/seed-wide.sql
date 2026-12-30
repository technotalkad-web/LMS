-- scripts/refresh-timing/seed-wide.sql — with --wide only, after seed.sql: many
-- enrolments with few attempts, the shape of a customer that assigns its
-- content to the whole organisation. The session setting refresh_timing.wide
-- says which product:
--   courses  500 more active learners in the largest organisation, and every
--            one of its courses assigned to the whole organisation
--   paths    the same learners, its paths brought up to ten (six steps each),
--            and every one of them assigned to the whole organisation
-- Half of the assignments are past their due date. The new learners have no
-- attempt. Synthetic only: no name, no address, no real id.
create temporary table rt_wide as
select current_setting('refresh_timing.wide') as kind, (select id from rt_orgs where o = 1) as org;

create temporary table rt_wide_learners as
select gen_random_uuid() as id, n from generate_series(1, 500) n;
insert into auth.users (id, email) select id, 'timing-wide-' || n from rt_wide_learners;
insert into public.organization_members (organization_id, user_id, role)
select w.org, l.id, 'user' from rt_wide_learners l cross join rt_wide w;

insert into public.course_assignments (course_id, organization_id, assignee_type, due_at)
select c.id, w.org, 'org', case when c.k % 2 = 1 then now() - interval '9 days' end
from rt_wide w join rt_courses c on c.o = 1
where w.kind = 'courses'
  and not exists (select 1 from public.course_assignments a where a.course_id = c.id and a.assignee_type = 'org');

create temporary table rt_wide_paths as
select p, gen_random_uuid() as id
from rt_wide w cross join generate_series(1, 10 - (select count(*) from rt_paths where o = 1)::int) p
where w.kind = 'paths';
insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility)
select x.id, w.org, 'Timing wide path ' || x.p, 'timing-wide-path-' || x.p, true, 'private'
from rt_wide_paths x cross join rt_wide w;
insert into public.learning_path_courses (path_id, course_id, step_number)
select x.id, c.id, s + 1
from rt_wide_paths x cross join generate_series(0, 5) s
join rt_courses c on c.o = 1 and c.k = (x.p * 5 + s) % c.n;
insert into public.learning_path_assignments (path_id, organization_id, assignee_type, due_at)
select x.id, w.org, 'org', case when x.k % 2 = 1 then now() - interval '9 days' end
from rt_wide w
join (select id, organization_id, row_number() over (order by name) as k from public.learning_paths) x on x.organization_id = w.org
where w.kind = 'paths';

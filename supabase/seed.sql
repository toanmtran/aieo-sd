-- ═══════════════════════════════════════════════════════════
-- AIEO Seed Data — Featured System Tasks
-- Run AFTER schema.sql
-- ═══════════════════════════════════════════════════════════

-- Task 1: Kolkata Temperature & Precipitation
insert into public.tasks (id, short_id, creator_id, type, prompt, diagram_code, visibility, is_system)
values (
  'a0000001-0000-0000-0000-000000000001',
  'kt01',
  null,
  'task1',
  'The climograph below shows average monthly temperatures and rainfall in the city of Kolkata. Summarize the information by selecting and reporting the main features, and make comparisons where relevant.',
  'CHART_KOLKATA',
  'public',
  true
);

-- Task 1: Internet Users
insert into public.tasks (id, short_id, creator_id, type, prompt, diagram_code, visibility, is_system)
values (
  'a0000001-0000-0000-0000-000000000002',
  'iu02',
  null,
  'task1',
  'The graph below shows the internet users as percentage of population in USA, Mexico and Canada. Summarize the information by selecting and reporting the main features, and make comparisons where relevant.',
  'CHART_INTERNET',
  'public',
  true
);

-- Task 1: Hotel Customer Service
insert into public.tasks (id, short_id, creator_id, type, prompt, diagram_code, visibility, is_system)
values (
  'a0000001-0000-0000-0000-000000000003',
  'hc03',
  null,
  'task1',
  'The charts below show the results of a questionnaire that asked visitors to the Parkway Hotel how they rated the hotel''s customer service. The same questionnaire was given to 100 guests in the years 2005 and 2010. Summarize the information by selecting and reporting the main features, and make comparisons where relevant.',
  'CHART_HOTEL',
  'public',
  true
);

-- Task 2: Media Influence
insert into public.tasks (id, short_id, creator_id, type, prompt, visibility, is_system)
values (
  'a0000001-0000-0000-0000-000000000004',
  'mi04',
  null,
  'task2',
  'Nowadays, news plays an important role in people''s lives, and the media is more influential than in the past. Why is this the case? Do you think this is a positive or negative development?',
  'public',
  true
);

-- Task 2: Prison vs Community Service
insert into public.tasks (id, short_id, creator_id, type, prompt, visibility, is_system)
values (
  'a0000001-0000-0000-0000-000000000005',
  'pv05',
  null,
  'task2',
  'Some people believe that all offenders should be sent to prison, while others argue that there are more effective alternatives for those who commit minor crimes, such as requiring them to do community service. Discuss both views and give your own opinion.',
  'public',
  true
);

-- Task 2: Environmental Responsibility
insert into public.tasks (id, short_id, creator_id, type, prompt, visibility, is_system)
values (
  'a0000001-0000-0000-0000-000000000006',
  'er06',
  null,
  'task2',
  'Environmental protection is the responsibility of politicians, not individuals, as individuals can only do so much. To what extent do you agree or disagree?',
  'public',
  true
);

-- ═══════════════════════════════════════════════════════════
-- FEATURED TASKS (change these IDs to feature different tasks)
-- ═══════════════════════════════════════════════════════════
insert into public.featured_tasks (task_id, display_order, title) values
  ('a0000001-0000-0000-0000-000000000001', 1, 'Monthly Temperature & Precipitation'),
  ('a0000001-0000-0000-0000-000000000002', 2, 'Internet Users by Country'),
  ('a0000001-0000-0000-0000-000000000003', 3, 'Hotel Customer Service Satisfaction'),
  ('a0000001-0000-0000-0000-000000000004', 4, 'Media Influence on Society'),
  ('a0000001-0000-0000-0000-000000000005', 5, 'Prison vs Community Service'),
  ('a0000001-0000-0000-0000-000000000006', 6, 'Responsibility for the Environment');

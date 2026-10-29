-- Run this in Supabase SQL Editor AFTER schema.sql

-- Fix project_contributors RLS: allow all project members to see all contributors
DROP POLICY IF EXISTS "Contributors viewable by members" ON public.project_contributors;
CREATE POLICY "Contributors viewable by members" ON public.project_contributors FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = project_id AND (
      p.creator_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.project_contributors pc WHERE pc.project_id = p.id AND pc.user_id = auth.uid())
    )
  )
);

-- Suggestion requests table
CREATE TABLE IF NOT EXISTS public.suggestion_requests (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE NOT NULL,
  contributor_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  contributor_name text NOT NULL DEFAULT '',
  contributor_email text NOT NULL DEFAULT '',
  contributor_avatar text NOT NULL DEFAULT '',
  boxes_snapshot jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'partial')),
  created_at timestamptz DEFAULT now() NOT NULL,
  reviewed_at timestamptz,
  note text
);
CREATE INDEX IF NOT EXISTS idx_suggestion_requests_project ON public.suggestion_requests(project_id);
CREATE INDEX IF NOT EXISTS idx_suggestion_requests_contributor ON public.suggestion_requests(contributor_id);
ALTER TABLE public.suggestion_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view suggestions" ON public.suggestion_requests FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = project_id AND (
      p.creator_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.project_contributors pc WHERE pc.project_id = p.id AND pc.user_id = auth.uid())
    )
  )
);
CREATE POLICY "Contributors can send suggestions" ON public.suggestion_requests FOR INSERT WITH CHECK (
  contributor_id = auth.uid() AND
  EXISTS (
    SELECT 1 FROM public.project_contributors
    WHERE project_id = suggestion_requests.project_id AND user_id = auth.uid()
  )
);
CREATE POLICY "Owner can review suggestions" ON public.suggestion_requests FOR UPDATE USING (
  EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.creator_id = auth.uid())
);

ALTER PUBLICATION supabase_realtime ADD TABLE public.suggestion_requests;

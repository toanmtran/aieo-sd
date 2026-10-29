export interface Profile {
  id: string
  email: string
  display_name: string
  avatar_url: string
  created_at: string
  is_admin?: boolean
}

// Just enough of a person to show their avatar and name.
export interface MiniProfile {
  id: string
  display_name: string
  avatar_url: string | null
}

export interface Tag {
  id: string
  name: string
  task_count: number
  created_at: string
}

export interface TaskTag {
  task_id: string
  tag_id: string
  // Joined
  tag?: Tag
}

export interface Task {
  id: string
  short_id: string
  creator_id: string | null
  type: 'task1' | 'task2'
  prompt: string
  diagram_code: string | null
  diagram_image_url: string | null
  visibility: 'public' | 'private'
  is_system: boolean
  like_count: number
  workspace_count: number
  created_at: string
  updated_at: string
  // Joined
  creator?: Profile
  tags?: Tag[]
}

export interface TaskLike {
  task_id: string
  user_id: string
  created_at: string
}

export interface FeaturedTaskRow {
  id: number
  task_id: string
  display_order: number
  title: string
  created_at: string
  // Joined
  task?: Task
}

export interface QuestionSnapshot {
  type: 'task1' | 'task2'
  prompt: string
  diagram_code: string | null
  diagram_image_url: string | null
  tags_snapshot: string[]
  version_number: number
  task_short_id: string
}

export interface Project {
  id: string
  type: 'task_edit' | 'writing'
  source_task_id: string | null
  creator_id: string
  title: string
  question_version_id: string | null
  question_snapshot: QuestionSnapshot | null
  created_at: string
  updated_at: string
  // Joined
  creator?: Profile
  source_task?: Task
  contributors?: ProjectContributor[]
}

export interface ProjectContributor {
  project_id: string
  user_id: string
  role: 'owner' | 'contributor'
  created_at: string
  // Joined
  user?: Profile
}

export interface WritingBox {
  id: string
  project_id: string
  box_order: number
  title: string
  content_html: string
  mode: 'editing' | 'suggesting'
  updated_at: string
  ai_review_dirty?: boolean
  had_ai_review?: boolean
}

export interface PlanningBox {
  id: string
  project_id: string
  box_order: number
  content_md: string
  created_at: string
  updated_at: string
}

export interface Comment {
  id: string
  writing_box_id: string
  author_id: string
  text: string
  quoted_text: string
  comment_type: 'comment' | 'add' | 'del'
  created_at: string
  updated_at: string
  // Joined
  author?: Profile
}

// ─── AI Chat ("Chat with Aieo AI") — migration 046 ───
export interface ChatConversation {
  id: string
  writing_box_id: string
  user_id: string
  title: string
  created_at: string
  updated_at: string
}

export interface ChatMessage {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string
  tags: { kind: 'add' | 'del' | 'comment'; content: string; quote?: string }[]
  status: 'complete' | 'partial' | 'error'
  client_disconnected: boolean
  credits_charged: number
  upstream_provider: string | null
  created_at: string
}

export interface TaskContribution {
  id: string
  task_id: string
  contributor_id: string
  status: 'pending' | 'accepted' | 'declined'
  type: 'task1' | 'task2'
  prompt: string
  diagram_code: string | null
  diagram_image_url: string | null
  tags_snapshot: string[]
  reviewed_at: string | null
  reviewed_by: string | null
  created_at: string
  updated_at: string
  // Joined
  contributor?: Profile
  task?: Pick<Task, 'id' | 'short_id' | 'type' | 'prompt'>
}

export interface TaskVersion {
  id: string
  task_id: string
  version_number: number
  created_by: string | null
  contribution_id: string | null
  type: 'task1' | 'task2'
  prompt: string
  diagram_code: string | null
  diagram_image_url: string | null
  tags_snapshot: string[]
  created_at: string
  // Joined
  creator?: Profile
}

export interface VocabTag {
  id: string
  user_id: string
  name: string
  created_at: string
}

export interface VocabItem {
  id: string
  project_id: string
  user_id: string
  phrase: string
  example: string
  note: string
  enabled: boolean
  created_at: string
  updated_at: string
  // Joined
  project?: Project
  tags?: { id: string; name: string }[]
}

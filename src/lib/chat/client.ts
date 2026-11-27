// The browser side of "Chat with Aieo AI": conversations and their messages
// read and written straight from Supabase (RLS, migration 046, limits both
// tables to their owner, and new conversations to boxes in the owner's
// workspaces), and replies streamed from /api/chat, which holds the model
// key and charges credits.
import { createClient } from '@/lib/supabase/client'
import type { ChatTag } from '@/lib/chat/compose'

const CONVERSATION_COLUMNS = 'id, writing_box_id, title, created_at, updated_at'
const MESSAGE_COLUMNS = 'id, role, content, tags, status, client_disconnected'

export interface Conversation {
  id: string
  writing_box_id: string
  title: string
  created_at: string
  updated_at: string
}

export interface ChatMsg {
  id: string
  role: 'user' | 'assistant'
  content: string
  /** Edits/comments attached to a user message — rendered below the
   *  question (divider + bullets) inside the bubble. */
  tags?: ChatTag[]
  status: 'complete' | 'partial' | 'error'
  client_disconnected: boolean
  /** transient client-only markers */
  streaming?: boolean
  contextRefreshed?: boolean
}

/** These boxes' conversations, newest-created first: the order stays put
 *  as the user keeps chatting (updated_at would reshuffle it on each
 *  message). Null if they couldn't be read. */
export async function readConversations(boxIds: string[]): Promise<Conversation[] | null> {
  try {
    const { data, error } = await createClient()
      .from('chat_conversations')
      .select(CONVERSATION_COLUMNS)
      .in('writing_box_id', boxIds)
      .order('created_at', { ascending: false })
    return error ? null : (data ?? []) as Conversation[]
  } catch {
    return null
  }
}

/** A conversation's messages, oldest first; null if they couldn't be read. */
export async function readThread(conversationId: string): Promise<ChatMsg[] | null> {
  try {
    const { data, error } = await createClient()
      .from('chat_messages')
      .select(MESSAGE_COLUMNS)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
    return error ? null : (data ?? []) as ChatMsg[]
  } catch {
    return null
  }
}

/** A new, empty conversation on a box; null if it couldn't be made. The
 *  insert policy checks both ownership and workspace membership. */
export async function createConversation(boxId: string): Promise<Conversation | null> {
  try {
    const supabase = createClient()
    const { data: { session } } = await supabase.auth.getSession()
    const { data, error } = await supabase
      .from('chat_conversations')
      .insert({ writing_box_id: boxId, user_id: session?.user.id })
      .select(CONVERSATION_COLUMNS)
      .single()
    return error || !data ? null : data as Conversation
  } catch {
    return null
  }
}

export async function deleteConversation(id: string): Promise<boolean> {
  try {
    const { data, error } = await createClient().from('chat_conversations').delete().eq('id', id).select('id').single()
    return !error && !!data
  } catch { return false }
}

// What /api/chat streams while it answers (server-sent events).
export type ChatEvent =
  | { type: 'context_refreshed' }
  | { type: 'delta'; text?: string }
  | { type: 'error'; message_id?: string; message?: string }
  | { type: 'done'; message_id?: string; content?: string; status?: ChatMsg['status']; credits_remaining?: number }

/** Calls `onEvent` for each event in a reply stream until it ends. */
export async function readChatEvents(body: ReadableStream<Uint8Array>, onEvent: (evt: ChatEvent) => void): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let terminal = false
  const dispatch = (frame: string) => {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
    if (!data) return
    const evt = JSON.parse(data) as ChatEvent
    if (evt.type === 'done' || evt.type === 'error') terminal = true
    onEvent(evt)
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      buf += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const parts = buf.split(/\r?\n\r?\n/)
      buf = parts.pop() || ''
      for (const part of parts) dispatch(part)
      if (done) {
        if (buf.trim()) dispatch(buf)
        break
      }
    }
    if (!terminal) throw new Error('Chat stream ended before confirmation')
  } finally {
    reader.releaseLock()
  }
}

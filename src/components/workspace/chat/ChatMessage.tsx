'use client'

import { memo, useMemo } from 'react'
import { renderMarkdown } from '@/lib/markdown'
import type { ChatMsg } from '@/lib/chat/client'

// Parsing and sanitising markdown is the costly part of rendering a thread.
// Memoised per message, so typing in the composer or streaming a reply
// re-parses only the message that changed, not the whole history.
const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text])
  return <div className="chat-md ws-remark-md" dangerouslySetInnerHTML={{ __html: html }} />
})

const Divider = ({ children }: { children: React.ReactNode }) => (
  <div className="chat-divider">
    <span className="chat-divider-text">{children}</span>
  </div>
)

// One message in a chat thread: the student's question with the edits and
// comments they attached, or Aieo's reply (typing dots while it starts),
// with notes when the reply was cut off or the connection dropped. A turn
// that failed shows as a divider with the error instead of a bubble.
const ChatMessage = memo(function ChatMessage({ m }: { m: ChatMsg }) {
  if (m.status === 'error') return <Divider>{m.content}</Divider>
  return (
    <div>
      {m.role === 'assistant' && m.contextRefreshed && (
        <Divider>Aieo re-read your latest version of this writing box</Divider>
      )}
      <div className={`chat-msg chat-msg-${m.role}`}>
        {m.role === 'assistant' ? (
          <div className="chat-bubble chat-bubble-asst">
            {m.content ? (
              <Markdown text={m.content} />
            ) : m.streaming ? (
              <div className="chat-typing">
                <span /><span /><span />
              </div>
            ) : (
              <div className="chat-md">…</div>
            )}
          </div>
        ) : (
          <div className="chat-bubble chat-bubble-user">
            {m.content && <div className="chat-user-q">{m.content}</div>}
            {m.tags && m.tags.length > 0 && (
              <div className="chat-user-edits">
                {m.tags.map((t, i) => (
                  <div key={i} className="chat-user-edit">
                    {t.kind === 'comment' ? (
                      <>
                        <span className="ce-comment">“{t.quote}”</span>
                        {' → '}
                        <span className="ce-comment-body">{t.content}</span>
                      </>
                    ) : (
                      <span className={t.kind === 'add' ? 'ce-add' : 'ce-del'}>{t.content}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {m.role === 'assistant' && m.status === 'partial' && (
        <Divider>Aieo’s reply was cut off and may be incomplete</Divider>
      )}
      {m.role === 'assistant' && m.client_disconnected && (
        <Divider>Connection lost — tab closed or network dropped. Aieo finished this reply in the background.</Divider>
      )}
    </div>
  )
})

export default ChatMessage

import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Bot,
  FileText,
  Loader2,
  MessageSquare,
  Moon,
  PanelLeft,
  Plus,
  Send,
  Sun,
  Trash2,
  Upload,
  User,
} from 'lucide-react'

const STORAGE_KEY = 'prism_rag_chats_v1'
const THEME_KEY = 'prism_rag_theme_v1'

function createChatWindow(index = 1) {
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
    title: `Chat ${index}`,
    messages: [],
  }
}

function formatBytes(bytes) {
  if (!bytes) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`
}

export default function App() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem(THEME_KEY) || 'light'
    } catch {
      return 'light'
    }
  })

  const [chats, setChats] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      }
    } catch {
      // ignore
    }
    return [createChatWindow(1)]
  })

  const [activeId, setActiveId] = useState(() => chats[0]?.id)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [windowSize, setWindowSize] = useState('compact')
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)

  const [documents, setDocuments] = useState([])
  const [uploading, setUploading] = useState(false)
  const [deletingDocs, setDeletingDocs] = useState(new Set())
  const [uploadStatus, setUploadStatus] = useState('')

  const bottomRef = useRef(null)
  const fileInputRef = useRef(null)

  const activeChat = chats.find((c) => c.id === activeId) || chats[0]

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch {
      // ignore
    }
  }, [theme])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(chats))
    } catch {
      // ignore
    }
  }, [chats])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeChat?.messages?.length, loading])

  useEffect(() => {
    fetchDocuments()
  }, [])

  async function fetchDocuments() {
    try {
      const res = await fetch('/api/documents')
      if (res.ok) {
        const data = await res.json()
        setDocuments(data.documents || [])
      }
    } catch {
      // backend might not be running yet
    }
  }

  async function handleFileUpload(e) {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return

    setUploading(true)
    setUploadStatus('Indexing documents…')

    const formData = new FormData()
    files.forEach((f) => formData.append('files', f))

    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || `Upload failed (${res.status})`)
      }
      const totalChunks = (data.uploaded || []).reduce((acc, item) => acc + item.chunks, 0)
      setUploadStatus(`Added ${files.length} file(s) • ${totalChunks} chunks`)
      await fetchDocuments()
    } catch (err) {
      setUploadStatus(`Error: ${err.message}`)
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  async function handleDeleteDocument(filename) {
    setDeletingDocs((prev) => new Set(prev).add(filename))

    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.detail || `Delete failed (${res.status})`)
      }
      setTimeout(async () => {
        setDeletingDocs((prev) => {
          const next = new Set(prev)
          next.delete(filename)
          return next
        })
        setUploadStatus(`Removed ${filename}`)
        await fetchDocuments()
      }, 240)
    } catch (err) {
      setDeletingDocs((prev) => {
        const next = new Set(prev)
        next.delete(filename)
        return next
      })
      setUploadStatus(`Error: ${err.message}`)
    }
  }

  function handleNewChat() {
    const next = createChatWindow(chats.length + 1)
    setChats((prev) => [next, ...prev])
    setActiveId(next.id)
  }

  function handleDeleteChat(e, id) {
    e.stopPropagation()
    setChats((prev) => {
      const filtered = prev.filter((c) => c.id !== id)
      if (filtered.length === 0) {
        const fresh = createChatWindow(1)
        setActiveId(fresh.id)
        return [fresh]
      }
      if (id === activeId) {
        setActiveId(filtered[0].id)
      }
      return filtered
    })
  }

  async function sendQuestion(questionText) {
    const question = questionText.trim()
    if (!question || loading || !activeChat) return

    const userMsg = { role: 'user', content: question }
    const targetId = activeChat.id

    setChats((prev) =>
      prev.map((c) => {
        if (c.id !== targetId) return c
        const isFirst = c.messages.length === 0
        return {
          ...c,
          title: isFirst ? question.slice(0, 32) + (question.length > 32 ? '…' : '') : c.title,
          messages: [...c.messages, userMsg],
        }
      }),
    )
    setInput('')
    setLoading(true)

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      })

      if (!res.ok) {
        throw new Error(`Server error (${res.status})`)
      }

      const data = await res.json()
      const assistantMsg = {
        role: 'assistant',
        content: data.answer || 'No response received.',
        sources: data.sources || [],
      }

      setChats((prev) =>
        prev.map((c) =>
          c.id === targetId ? { ...c, messages: [...c.messages, assistantMsg] } : c,
        ),
      )
    } catch (err) {
      setChats((prev) =>
        prev.map((c) =>
          c.id === targetId
            ? {
                ...c,
                messages: [
                  ...c.messages,
                  {
                    role: 'assistant',
                    content: `**Error:** ${err.message}. Make sure \`server.py\` is running.`,
                  },
                ],
              }
            : c,
        ),
      )
    } finally {
      setLoading(false)
    }
  }

  function handleSend(e) {
    e?.preventDefault()
    sendQuestion(input)
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendQuestion(input)
    }
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? '' : 'closed'}`}>
        <div className="sidebar-top">
          <div className="brand">
            <span className="brand-name">RAG</span>
          </div>
          <button className="new-chat-btn" onClick={handleNewChat}>
            <Plus size={14} />
            New
          </button>
        </div>

        <div className="sidebar-section-label">Chat Windows</div>
        <div className="chat-list">
          {chats.map((chat) => (
            <div
              key={chat.id}
              className={`chat-item ${chat.id === activeChat?.id ? 'active' : ''}`}
              onClick={() => setActiveId(chat.id)}
            >
              <span className="chat-item-title">
                <MessageSquare size={14} />
                {chat.title}
              </span>
              <button
                className="row-delete-btn"
                onClick={(e) => handleDeleteChat(e, chat.id)}
                title="Delete chat"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>

        <div className="docs-panel">
          <div className="docs-header">
            <span className="docs-title">Documents ({documents.length})</span>
            <button
              className="upload-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? <Loader2 size={12} className="spin-icon" /> : <Upload size={12} />}
              {uploading ? 'Uploading…' : 'Upload'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.txt,.md,.csv"
              style={{ display: 'none' }}
              onChange={handleFileUpload}
            />
          </div>

          {uploading && <div className="upload-progress-bar" />}

          <div className="docs-list">
            {documents.length === 0 ? (
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', padding: '2px 0' }}>
                No documents uploaded.
              </div>
            ) : (
              documents.map((doc) => (
                <div
                  key={doc.name}
                  className={`doc-item ${deletingDocs.has(doc.name) ? 'deleting' : ''}`}
                  title={doc.name}
                >
                  <span className="doc-name">
                    <FileText size={12} />
                    {doc.name}
                  </span>
                  <span className="doc-meta">
                    <span className="doc-size">{formatBytes(doc.size)}</span>
                    <button
                      className="row-delete-btn"
                      onClick={() => handleDeleteDocument(doc.name)}
                      title={`Delete ${doc.name}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </span>
                </div>
              ))
            )}
          </div>

          {uploadStatus && <div className="upload-status">{uploadStatus}</div>}
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-btn"
              onClick={() => setSidebarOpen((v) => !v)}
              title="Toggle sidebar"
            >
              <PanelLeft size={17} />
            </button>
            <span className="topbar-title">{activeChat?.title || 'RAG'}</span>
          </div>

          <div className="topbar-right">
            <div className="window-switcher" title="Chat window width">
              {['compact', 'wide', 'full'].map((size) => (
                <button
                  key={size}
                  className={`window-btn ${windowSize === size ? 'active' : ''}`}
                  onClick={() => setWindowSize(size)}
                >
                  {size.charAt(0).toUpperCase() + size.slice(1)}
                </button>
              ))}
            </div>

            <button
              className="icon-btn"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            >
              {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
            </button>
          </div>
        </header>

        <div className="chat-scroll">
          <div className={`chat-container ${windowSize}`}>
            {activeChat?.messages.length === 0 ? (
              <div className="empty-state">
                <h2>Welcome to RAG</h2>
                <p>Upload PDF, TXT, MD, or CSV files in the sidebar and ask anything.</p>
              </div>
            ) : (
              activeChat.messages.map((msg, idx) => (
                <div key={idx} className={`message-row ${msg.role}`}>
                  <div className={`avatar ${msg.role}`}>
                    {msg.role === 'user' ? <User size={15} /> : <Bot size={15} />}
                  </div>
                  <div className="message-bubble">
                    {msg.role === 'assistant' ? (
                      <>
                        <div className="markdown-body">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {msg.content}
                          </ReactMarkdown>
                        </div>
                        {msg.sources && msg.sources.length > 0 && (
                          <div className="sources-row">
                            {msg.sources.map((src, i) => (
                              <span key={i} className="source-pill">
                                {src.split('/').pop()}
                              </span>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      msg.content
                    )}
                  </div>
                </div>
              ))
            )}

            {loading && (
              <div className="message-row assistant">
                <div className="avatar assistant">
                  <Bot size={15} />
                </div>
                <div className="thinking-bubble">
                  <div className="thinking-dots">
                    <span />
                    <span />
                    <span />
                  </div>
                  <span className="thinking-text">RAG is thinking…</span>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        <div className="composer-wrap">
          <form className={`composer ${windowSize}`} onSubmit={handleSend}>
            <textarea
              rows={1}
              placeholder="Ask RAG anything about your documents..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
            />
            <button
              type="submit"
              className="send-btn"
              disabled={!input.trim() || loading}
              title="Send"
            >
              <Send size={15} />
            </button>
          </form>
        </div>
      </main>
    </div>
  )
}

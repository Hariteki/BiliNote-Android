import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon'
import MarkdownContent from './MarkdownContent'
import TextField from './TextField'
import { ConfirmDialog } from './Dialog'
import { useSnackbar } from './Snackbar'
import { askQuestion, getChatStatus, indexTask } from '../api/services'
import { errorMessage } from '../api/client'
import { useChatStore } from '../store/chatStore'
import { buildAndroidProviderOverride, resolveAndroidModel } from '../store/androidStore'
import { isAndroidMode } from '../utils/android'
import type { ChatMessage, ChatSource, IndexStatus, Task } from '../types'

function SourceBadges({ sources }: { sources: ChatSource[] }) {
  const [expanded, setExpanded] = useState(false)
  if (!sources || sources.length === 0) return null
  return (
    <div>
      <button type="button" className="sources-toggle" onClick={() => setExpanded(v => !v)}>
        <Icon name="menu_book" />
        <span>引用来源 ({sources.length})</span>
        <Icon name={expanded ? 'expand_less' : 'expand_more'} />
      </button>
      {expanded && (
        <div className="sources-list">
          {sources.map((s, i) => (
            <span key={i} className="badge outline">
              {s.source_type === 'markdown'
                ? s.section_title || '笔记'
                : `${(s.start_time ?? 0).toFixed(0)}s ~ ${(s.end_time ?? 0).toFixed(0)}s`}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

const suggestions = ['这个视频的核心观点是什么？', '帮我总结关键步骤', '有哪些注意事项？']

export default function ChatView({ task }: { task: Task }) {
  const taskId = task.id
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [indexStatus, setIndexStatus] = useState<IndexStatus | null>(null)
  const [pollTick, setPollTick] = useState(0)
  const [confirmClear, setConfirmClear] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const { show } = useSnackbar()

  const messages = useChatStore(state => state.chatHistory[taskId]) ?? []
  const addMessage = useChatStore(state => state.addMessage)
  const removeLastMessage = useChatStore(state => state.removeLastMessage)
  const clearChat = useChatStore(state => state.clearChat)

  useEffect(() => {
    if (!taskId) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const poll = async () => {
      try {
        const res = await getChatStatus(taskId)
        if (cancelled) return
        setIndexStatus(res.status)
        if (res.status === 'idle') {
          await indexTask(taskId)
          if (!cancelled) setIndexStatus('indexing')
        }
        if (res.status === 'indexing' || res.status === 'idle') {
          timer = setTimeout(poll, 2000)
        }
      } catch {
        if (!cancelled) setIndexStatus('failed')
      }
    }

    poll()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [taskId, pollTick])

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages, loading, indexStatus])

  const handleSend = useCallback(
    async (value: string) => {
      const question = value.trim()
      if (!question || loading) return

      const providerId = task.formData?.provider_id
      const modelName = task.formData?.model_name
      let askProviderId = providerId
      let askModelName = modelName
      let providerOverride = undefined as ReturnType<typeof buildAndroidProviderOverride>

      if (isAndroidMode) {
        const resolved = resolveAndroidModel(providerId, modelName)
        if (!resolved) {
          show('请先在「设置 → AI 模型」配置云服务与 API Key')
          return
        }
        askProviderId = resolved.provider_id
        askModelName = resolved.model_name
        providerOverride = buildAndroidProviderOverride(resolved.provider_id)
      } else if (!providerId || !modelName) {
        show('无法获取模型配置，请确认任务已完成')
        return
      }

      const history: ChatMessage[] = messages.map(m => ({ role: m.role, content: m.content }))
      addMessage(taskId, { role: 'user', content: question })
      setInput('')
      setLoading(true)

      try {
        const res = await askQuestion({
          task_id: taskId,
          question,
          history: history.map(m => ({ role: m.role, content: m.content })),
          provider_id: askProviderId || '',
          model_name: askModelName || '',
          provider_override: providerOverride,
        })
        addMessage(taskId, {
          role: 'assistant',
          content: res.answer,
          sources: res.sources,
        })
      } catch (err: any) {
        // 发送失败：删掉刚加上的那条提问，把输入内容还回去，免得留下一条没人回的消息
        removeLastMessage(taskId)
        setInput(question)
        show(errorMessage(err, '问答请求失败'))
      } finally {
        setLoading(false)
      }
    },
    [loading, task, messages, taskId, addMessage, removeLastMessage, show],
  )

  const suggestionsMemo = useMemo(() => suggestions, [])

  if (indexStatus === null || indexStatus === 'indexing' || indexStatus === 'idle') {
    return (
      <div className="note-loading">
        <span className="circular-progress large" />
        <div>
          <div className="note-loading-title">正在索引笔记内容…</div>
          <div className="note-loading-desc">
            首次使用需下载 Embedding 模型（约 80MB），请耐心等待
          </div>
        </div>
      </div>
    )
  }

  if (indexStatus === 'failed') {
    return (
      <div className="empty-state">
        <div className="empty-state-icon error">
          <Icon name="error" />
        </div>
        <div className="empty-state-title">索引失败，请重试</div>
        <button
          type="button"
          className="btn btn-tonal"
          onClick={async () => {
            setIndexStatus('indexing')
            try {
              await indexTask(taskId)
              setPollTick(t => t + 1)
            } catch (err: any) {
              show(errorMessage(err, '索引请求失败'))
              setIndexStatus('failed')
            }
          }}
        >
          重新索引
        </button>
      </div>
    )
  }

  return (
    <div className="chat-root">
      <div className="chat-topbar">
        <span>AI 问答</span>
        {messages.length > 0 && (
          <button
            type="button"
            className="icon-btn danger sm"
            aria-label="清空对话"
            onClick={() => setConfirmClear(true)}
          >
            <Icon name="delete" />
          </button>
        )}
      </div>

      {messages.length === 0 && !loading ? (
        <div className="chat-empty">
          <div className="empty-state-icon">
            <Icon name="forum" />
          </div>
          <div className="empty-state-title">针对笔记内容提问</div>
          <div className="chat-suggestions">
            {suggestionsMemo.map(s => (
              <button
                key={s}
                type="button"
                className="chip suggestion"
                onClick={() => handleSend(s)}
              >
                <Icon name="lightbulb" />
                {s}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="chat-messages" ref={listRef}>
          {messages.map((msg, i) =>
            msg.role === 'user' ? (
              <div key={i} className="chat-bubble-row user">
                <div className="chat-bubble user">{msg.content}</div>
              </div>
            ) : (
              <div key={i} className="chat-bubble-row assistant">
                <div className="chat-avatar">
                  <Icon name="smart_toy" filled />
                </div>
                <div className="chat-bubble assistant">
                  <MarkdownContent content={msg.content} compact />
                  {msg.sources && <SourceBadges sources={msg.sources} />}
                </div>
              </div>
            ),
          )}
          {loading && (
            <div className="chat-bubble-row assistant">
              <div className="chat-avatar">
                <Icon name="smart_toy" filled />
              </div>
              <div className="chat-bubble assistant">
                <div className="chat-thinking">
                  <span className="circular-progress small" />
                  思考中…
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="chat-input-bar">
        <TextField
          label="输入你的问题"
          value={input}
          onChange={setInput}
          disabled={loading}
          onEnter={() => handleSend(input)}
        />
        <button
          type="button"
          className="icon-btn filled"
          aria-label="发送问题"
          disabled={loading || !input.trim()}
          onClick={() => handleSend(input)}
        >
          {loading ? <span className="circular-progress small on-primary" /> : <Icon name="send" />}
        </button>
      </div>

      <ConfirmDialog
        open={confirmClear}
        title="清空对话记录？"
        message="将删除当前笔记下的全部问答消息，且无法恢复。"
        confirmLabel="清空"
        danger
        onConfirm={() => {
          clearChat(taskId)
          setConfirmClear(false)
          show('对话已清空')
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  )
}

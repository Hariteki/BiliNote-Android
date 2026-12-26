import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ChatMessage } from '../types'

interface ChatState {
  chatHistory: Record<string, ChatMessage[]>
  addMessage: (taskId: string, msg: ChatMessage) => void
  removeLastMessage: (taskId: string) => void
  clearChat: (taskId: string) => void
  getMessages: (taskId: string) => ChatMessage[]
}

/** 和桌面端用同一个本地存储 key，两边的 AI 问答记录能互通 */
export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      chatHistory: {},

      addMessage: (taskId, msg) =>
        set(state => ({
          chatHistory: {
            ...state.chatHistory,
            [taskId]: [...(state.chatHistory[taskId] || []), msg],
          },
        })),

      removeLastMessage: taskId =>
        set(state => {
          const list = state.chatHistory[taskId] || []
          if (!list.length) return state
          return {
            chatHistory: {
              ...state.chatHistory,
              [taskId]: list.slice(0, -1),
            },
          }
        }),

      clearChat: taskId =>
        set(state => {
          const { [taskId]: _, ...rest } = state.chatHistory
          return { chatHistory: rest }
        }),

      getMessages: taskId => get().chatHistory[taskId] || [],
    }),
    {
      name: 'bilinote-chat-storage',
      partialize: state => ({ chatHistory: state.chatHistory }),
    },
  ),
)

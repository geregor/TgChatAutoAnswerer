import type { Account, Chat, Message, Presence, ChatSettings, Suggestion, AiSettings, OpenRouterSettings } from './types'
import { emptyAiSettings } from './constants'

const now = Date.now()
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

const makeMessage = (id: number, text: string, minutes: number, outgoing = false): Message => ({
  id,
  text,
  date: ago(minutes),
  outgoing,
})

const guestAccount: Account = {
  id: 'guest',
  name: 'Guest Demo',
}

const guestChats: Chat[] = [
  {
    id: 'g1',
    title: 'Sofia',
    type: 'private',
    last_message_text: 'Thanks! That sounds good.',
    last_message_date: ago(6),
    last_message_outgoing: false,
    unread_count: 1,
  },
  {
    id: 'g2',
    title: 'Max',
    type: 'private',
    last_message_text: 'Yeah, I can do 8pm.',
    last_message_date: ago(18),
    last_message_outgoing: true,
    unread_count: 0,
  },
  {
    id: 'g3',
    title: 'Iris',
    type: 'private',
    last_message_text: 'How was your day?',
    last_message_date: ago(42),
    last_message_outgoing: false,
    unread_count: 2,
  },
  {
    id: 'g4',
    title: 'Project Team',
    type: 'group',
    last_message_text: 'Let’s sync tomorrow.',
    last_message_date: ago(90),
    last_message_outgoing: true,
    unread_count: 0,
  },
  {
    id: 'g5',
    title: 'New Fan',
    type: 'private',
    last_message_text: 'Hey! Just found your page.',
    last_message_date: ago(160),
    last_message_outgoing: false,
    unread_count: 1,
  },
]

const guestMessages: Record<string, Message[]> = {
  g1: [
    makeMessage(1, 'Did you see the photos?', 55, false),
    makeMessage(2, 'Yes, they look great.', 50, true),
    makeMessage(3, 'Thanks! That sounds good.', 6, false),
  ],
  g2: [
    makeMessage(4, 'Can we move it to 8pm?', 30, false),
    makeMessage(5, 'Yeah, I can do 8pm.', 18, true),
  ],
  g3: [
    makeMessage(6, 'Hey! Long time no see.', 70, false),
    makeMessage(7, 'Hi! I’ve been busy this week.', 62, true),
    makeMessage(8, 'How was your day?', 42, false),
  ],
  g4: [
    makeMessage(9, 'Draft is ready, please review.', 110, true),
    makeMessage(10, 'Let’s sync tomorrow.', 90, true),
  ],
  g5: [
    makeMessage(11, 'Hey! Just found your page.', 160, false),
  ],
}

const guestPresence: Record<string, Presence> = {
  g1: { is_online: true },
  g2: { is_online: false },
  g3: { is_online: true },
  g4: { is_online: false },
  g5: { is_online: false },
}

const guestChatSettings: Record<string, ChatSettings> = {
  g1: { auto_mode: 'off' },
  g2: { auto_mode: 'off' },
  g3: { auto_mode: 'off' },
  g4: { auto_mode: 'off' },
  g5: { auto_mode: 'off' },
}

const guestSuggestionsByChat: Record<string, Suggestion[]> = {
  g1: [
    { type: 'continue', text: 'Great! When do you want to share the final set?' },
    { type: 'continue_alt', text: 'Nice. Want me to add a short caption too?' },
    { type: 'continue_question', text: 'Anything else you want me to adjust?' },
    { type: 'soft_wrap', text: 'Cool, we can finalize this later if you want.' },
  ],
  g3: [
    { type: 'continue', text: 'Pretty good—worked a lot, but it was productive.' },
    { type: 'continue_alt', text: 'It was calm. How about yours?' },
    { type: 'continue_question', text: 'Nice! What was the best part of your day?' },
    { type: 'soft_wrap', text: 'Long day here, but I’m okay.' },
  ],
}

const guestAiSettings: AiSettings = {
  ...emptyAiSettings,
  system_prompt: '',
  tone: 'дружелюбный',
  history_limit: 30,
  variants: 4,
  temperature: 0.7,
  include_images: false,
  max_images: 3,
  persona_timezone: 'America/Los_Angeles',
  viewer_timezone: 'Europe/Moscow',
  use_time_context: true,
}

const guestOrSettings: OpenRouterSettings = {
  api_key: '',
  base_url: 'https://openrouter.ai/api/v1',
  app_url: '',
  app_name: 'TgChatAutoAnswerer',
  default_model: '',
  image_model: '',
}

export const createGuestState = () => {
  const accountId = guestAccount.id
  const messagesByChat = {
    [accountId]: { ...guestMessages },
  }
  return {
    accounts: [guestAccount],
    chats: guestChats,
    messagesByChat,
    presenceByChat: guestPresence,
    chatSettingsByChat: guestChatSettings,
    suggestionsByChat: guestSuggestionsByChat,
    aiSettings: guestAiSettings,
    orSettings: guestOrSettings,
  }
}

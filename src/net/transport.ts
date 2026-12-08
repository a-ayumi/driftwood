import type { ClientIntent, GameState } from '../game/types'

export type TransportKind = 'peerjs' | 'local'

export type TransportStatus =
  | { kind: 'idle' }
  | { kind: 'connecting'; detail: string }
  | { kind: 'ready'; roomCode: string }
  | { kind: 'error'; message: string }
  | { kind: 'closed'; reason: string }

export type NetMessage =
  | { type: 'HELLO'; senderId: string; name: string; avatarId?: number }
  | { type: 'INTENT'; senderId: string; intent: ClientIntent }
  | { type: 'WELCOME'; playerId: string; state: GameState }
  | { type: 'STATE_UPDATE'; state: GameState; sound?: string }
  | { type: 'ERROR'; message: string }
  | { type: 'ROOM_CLOSED'; reason: string }

export interface WireEnvelope {
  targetPeerId?: string
  fromPeerId: string
  payload: NetMessage
}

export interface RoomTransport {
  readonly kind: TransportKind
  readonly isHost: boolean
  readonly localPeerId: string
  createRoom(roomCode: string): Promise<string>
  joinRoom(
    roomCode: string,
    hello: { senderId: string; name: string; avatarId?: number }
  ): Promise<void>
  sendToHost(msg: NetMessage): void
  sendToGuest(peerId: string, msg: NetMessage): void
  broadcast(msg: NetMessage): void
  onMessage(cb: (fromPeerId: string, msg: NetMessage) => void): void
  onStatusChange(cb: (status: TransportStatus) => void): void
  disconnect(): void
}

export function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return '漂流者'
  const trimmed = raw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 14)
  return trimmed || '漂流者'
}

export function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

export function generateRoomCode(length = 5): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = ''
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}

const VALID_INTENT_TYPES = new Set<ClientIntent['type']>([
  'START_GAME',
  'UPDATE_OPTIONS',
  'ADD_CPU',
  'REMOVE_PLAYER',
  'ACTION_FISH',
  'ACTION_WATER',
  'ACTION_WOOD',
  'ACTION_SEARCH',
  'RESOLVE_EVENT_CHOICE',
  'EVENT_VOTE',
  'EVENT_TIE_BREAK',
  'PLAY_CARD',
  'CONFIRM_SHORTAGE_PREP',
  'CAST_VOTE',
  'TIE_BREAK_VOTE',
  'LAST_STAND_FORFEIT',
  'LAST_STAND_GLUTTON_EAT_WOOD',
  'OFFER_TRADE',
  'RESPOND_TRADE',
  'USE_CHAR_ABILITY',
  'SEND_CHAT',
  'DISMISS_PEEK',
  'RESTART_MATCH',
])

export function isValidNetMessage(raw: unknown): raw is NetMessage {
  if (!raw || typeof raw !== 'object') return false
  const msg = raw as Record<string, unknown>
  if (typeof msg.type !== 'string') return false
  if (msg.type === 'HELLO') {
    return typeof msg.senderId === 'string' && typeof msg.name === 'string'
  }
  if (msg.type === 'INTENT') {
    if (typeof msg.senderId !== 'string' || !msg.intent || typeof msg.intent !== 'object') {
      return false
    }
    const intent = msg.intent as Record<string, unknown>
    return typeof intent.type === 'string' && VALID_INTENT_TYPES.has(intent.type as ClientIntent['type'])
  }
  if (msg.type === 'WELCOME') {
    return typeof msg.playerId === 'string' && Boolean(msg.state)
  }
  if (msg.type === 'STATE_UPDATE') {
    return Boolean(msg.state)
  }
  if (msg.type === 'ERROR') {
    return typeof msg.message === 'string'
  }
  if (msg.type === 'ROOM_CLOSED') {
    return typeof msg.reason === 'string'
  }
  return false
}

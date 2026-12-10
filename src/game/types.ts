import type { EventLevel } from '../data/events'

export type GameMode = 'solo' | 'pass_and_play' | 'online'
export type GameSpeed = 'slow' | 'normal' | 'fast'

export type CpuPersonality =
  | 'assassin'
  | 'berserker'
  | 'opportunist'
  | 'vengeful'
  | 'paranoid'
  | 'gambler'
  | 'leader'
  | 'diplomat'

export type Phase =
  | 'LOBBY'
  | 'ROUND_EVENT'
  | 'ACTION'
  | 'SHORTAGE_PREP'
  | 'VOTING'
  | 'TIE_BREAK'
  | 'LAST_STAND'
  | 'GAME_OVER'

export type ActionType = 'fish' | 'water' | 'wood' | 'search'

export type ShortageStage =
  | 'water'
  | 'food'
  | 'escape_water'
  | 'escape_food'
  | 'escape_raft'

export interface GameOptions {
  useExpansionCards: boolean
  useExpansionCharacters: boolean
  useExpansionEvents: boolean
  tournamentMode: 'cooperative' | 'solitary'
  gameSpeed: GameSpeed
}

export interface DrawnBallResult {
  playerId: string
  playerName: string
  kind: 'fish' | 'wood' | 'jerrycan'
  balls: Array<{ color: 'white' | 'black'; fish: 1 | 2 | 3 }>
  gained: number
  bitten: boolean
  rerolled?: boolean
  timestamp: number
}

export type VisualEffectKind = 'event' | 'ability' | 'card' | 'equip' | 'gun' | 'shield'

export interface VisualEffectEvent {
  id: string
  kind: VisualEffectKind
  icon: string
  badge: string
  title: string
  detail: string
  actorId?: string
  targetId?: string
  tone: 'info' | 'good' | 'warn' | 'danger'
  timestamp: number
}

export interface ChatMessage {
  id: string
  playerId: string
  playerName: string
  text: string
  kind: 'chat' | 'system' | 'action'
  timestamp: number
}

export interface LogEntry {
  id: string
  round: number
  text: string
  tone: 'info' | 'good' | 'warn' | 'danger'
}

export interface PendingTrade {
  id: string
  fromId: string
  toId: string
  offeredCardInstanceId: string
  fromName: string
  toName: string
}

export interface PlayerState {
  id: string
  name: string
  avatarId: number
  isCpu: boolean
  isHost: boolean
  connected: boolean
  personality?: CpuPersonality
  alive: boolean
  sick: boolean
  sickJustAppliedRound: number | null
  hand: CardInstance[]
  handCount: number
  equipped: CardInstance[]
  characterId: string | null
  characterUsedOnce: boolean
  salespersonUsedThisRound: boolean
  actionsRemaining: number
  // Expansion special statuses
  hasSacredGrave: boolean
  hasBulletproofVest: boolean
  handRevealedToAll: boolean
  // Client visibility metadata
  peekedCardsByViewer?: Record<string, CardInstance[]>
  speechBubble: string | null
  speechUntil: number
  score: number
}

export interface CardInstance {
  uid: string
  cardId: string
}

export interface WeatherCardState {
  id: string
  rain: 0 | 1 | 2 | 3
  isHurricane: boolean
  label: string
}

export interface ActiveEventState {
  eventId: string
  level: EventLevel
  name: string
  icon: string
  description: string
  resolved: boolean
  mode: 'leader_choice' | 'vote_benefit' | 'vote_sacrifice'
  votes: Record<string, string>
  tieCandidates: string[]
}

export interface RoundModifiers {
  forbiddenAction: ActionType | null
  taxedResource: 'fish' | 'water' | 'wood' | null
  rainBonusFromDance: number
  nextWeatherPeekedByLeader: WeatherCardState | null
  lastActorAction: ActionType | null
}

export interface ShortageContext {
  stage: ShortageStage
  deficit: number
  zeroStockNoVote: boolean
  paidPlayerIds: string[]
  exemptPlayerIds: string[]
  readyPlayerIds: string[]
  votes: Record<string, string>
  crystalOrbPendingIds: string[]
  crystalOrbRevealDone: boolean
  tieCandidates: string[]
  accusedPlayerId: string | null
  canSelfSave: boolean
}

export interface GameOverSummary {
  outcome: 'escaped' | 'all_dead' | 'hurricane_wiped'
  survivorIds: string[]
  roundsSurvived: number
  scores: Record<string, number>
  reason: string
}

export interface GameState {
  roomCode: string
  mode: GameMode
  seed: number
  phase: Phase
  round: number
  options: GameOptions
  players: PlayerState[]
  leaderIndex: number
  currentActorIndex: number
  water: number
  food: number
  wood: number
  rafts: number
  currentWeather: WeatherCardState | null
  weatherDeck: WeatherCardState[]
  wreckageDeck: CardInstance[]
  discardPile: CardInstance[]
  eventDeck: string[]
  activeEvent: ActiveEventState | null
  roundMods: RoundModifiers
  shortage: ShortageContext | null
  lastBallDraw: DrawnBallResult | null
  lastEffect: VisualEffectEvent | null
  pendingTrades: PendingTrade[]
  logs: LogEntry[]
  chat: ChatMessage[]
  gameOver: GameOverSummary | null
  // Privacy & view metadata (populated in sanitized views)
  viewerId?: string
  knownEnemyHands?: Record<string, CardInstance[]>
  pendingPeekModal?: {
    viewerId?: string
    targetName: string
    cards: CardInstance[]
  } | null
}

export type ClientIntent =
  | { type: 'START_GAME' }
  | { type: 'UPDATE_OPTIONS'; options: Partial<GameOptions> }
  | { type: 'ADD_CPU'; count?: number }
  | { type: 'REMOVE_PLAYER'; targetId: string }
  | { type: 'ACTION_FISH' }
  | { type: 'ACTION_WATER' }
  | { type: 'ACTION_WOOD'; extraBalls: number }
  | { type: 'ACTION_SEARCH' }
  | { type: 'RESOLVE_EVENT_CHOICE'; choiceId: string }
  | { type: 'EVENT_VOTE'; targetId: string }
  | { type: 'EVENT_TIE_BREAK'; targetId: string }
  | { type: 'PLAY_CARD'; cardUid: string; targetId?: string; extraArg?: string }
  | { type: 'CONFIRM_SHORTAGE_PREP' }
  | { type: 'CAST_VOTE'; targetId: string }
  | { type: 'TIE_BREAK_VOTE'; targetId: string }
  | { type: 'LAST_STAND_FORFEIT' }
  | { type: 'LAST_STAND_GLUTTON_EAT_WOOD' }
  | { type: 'OFFER_TRADE'; toId: string; cardUid: string }
  | { type: 'RESPOND_TRADE'; tradeId: string; accept: boolean; returnCardUid?: string }
  | { type: 'USE_CHAR_ABILITY'; targetId?: string; targetId2?: string; arg?: string }
  | { type: 'SEND_CHAT'; text: string }
  | { type: 'DISMISS_PEEK' }
  | { type: 'RESTART_MATCH' }
  | { type: 'SET_GAME_SPEED'; speed: GameSpeed }

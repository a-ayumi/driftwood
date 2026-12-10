import {
  AVATARS,
  BAG_BALLS,
  CPU_NAMES,
  CPU_PERSONALITY_POOL,
  DEFAULT_MAX_LOG,
  INITIAL_RESOURCES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  RESOURCE_MAX,
  WEATHER_DISTRIBUTION,
  WOOD_PER_RAFT,
  initialHandSize,
  type BagBall,
} from '../data/constants'
import { CARD_BY_ID, buildWreckageDeckIds } from '../data/cards'
import { CHAR_BY_ID, CHARACTER_DEFS } from '../data/characters'
import { EVENT_BY_ID, buildEventDeckIds } from '../data/events'
import type {
  ActionType,
  CardInstance,
  ChatMessage,
  ClientIntent,
  CpuPersonality,
  GameMode,
  GameOptions,
  GameState,
  LogEntry,
  PlayerState,
  ShortageStage,
  VisualEffectEvent,
  WeatherCardState,
} from './types'

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface ActionResult {
  ok: boolean
  error?: string
  sound?:
    | 'click'
    | 'ball'
    | 'fish'
    | 'water'
    | 'wood'
    | 'snake'
    | 'raft'
    | 'gun'
    | 'card'
    | 'alarm'
    | 'vote'
    | 'win'
    | 'lose'
}

export class GameEngine {
  public state: GameState
  private rand: () => number
  private uidCounter = 1

  constructor(params: {
    roomCode: string
    mode: GameMode
    hostId: string
    hostName: string
    hostAvatarId?: number
    seed?: number
    options?: Partial<GameOptions>
  }) {
    const seed = params.seed ?? Math.floor(Math.random() * 0x7fffffff)
    this.rand = mulberry32(seed)
    this.state = {
      roomCode: params.roomCode,
      mode: params.mode,
      seed,
      phase: 'LOBBY',
      round: 0,
      options: {
        useExpansionCards: params.options?.useExpansionCards ?? false,
        useExpansionCharacters: params.options?.useExpansionCharacters ?? false,
        useExpansionEvents: params.options?.useExpansionEvents ?? false,
        tournamentMode: params.options?.tournamentMode ?? 'cooperative',
        gameSpeed: params.options?.gameSpeed ?? 'normal',
      },
      players: [
        this.makePlayer({
          id: params.hostId,
          name: params.hostName || 'あなた',
          avatarId: params.hostAvatarId ?? 0,
          isCpu: false,
          isHost: true,
        }),
      ],
      leaderIndex: 0,
      currentActorIndex: 0,
      water: 10,
      food: 8,
      wood: 0,
      rafts: 0,
      currentWeather: null,
      weatherDeck: [],
      wreckageDeck: [],
      discardPile: [],
      eventDeck: [],
      activeEvent: null,
      roundMods: {
        forbiddenAction: null,
        taxedResource: null,
        rainBonusFromDance: 0,
        nextWeatherPeekedByLeader: null,
        lastActorAction: null,
      },
      shortage: null,
      lastBallDraw: null,
      lastEffect: null,
      pendingTrades: [],
      logs: [],
      chat: [],
      gameOver: null,
      pendingPeekModal: null,
    }
  }

  private nextUid(prefix = 'u'): string {
    return `${prefix}_${this.uidCounter++}`
  }

  private makePlayer(opts: {
    id: string
    name: string
    avatarId: number
    isCpu: boolean
    isHost: boolean
    personality?: CpuPersonality
  }): PlayerState {
    return {
      id: opts.id,
      name: opts.name,
      avatarId: opts.avatarId % AVATARS.length,
      isCpu: opts.isCpu,
      isHost: opts.isHost,
      connected: true,
      personality: opts.personality,
      alive: true,
      sick: false,
      sickJustAppliedRound: null,
      hand: [],
      handCount: 0,
      equipped: [],
      characterId: null,
      characterUsedOnce: false,
      salespersonUsedThisRound: false,
      actionsRemaining: 1,
      hasSacredGrave: false,
      hasBulletproofVest: false,
      handRevealedToAll: false,
      peekedCardsByViewer: {},
      speechBubble: null,
      speechUntil: 0,
      score: 0,
    }
  }

  private shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1))
      const tmp = arr[i]!
      arr[i] = arr[j]!
      arr[j] = tmp
    }
    return arr
  }

  private log(text: string, tone: LogEntry['tone'] = 'info'): void {
    this.state.logs.unshift({
      id: this.nextUid('log'),
      round: this.state.round,
      text,
      tone,
    })
    if (this.state.logs.length > DEFAULT_MAX_LOG) {
      this.state.logs.length = DEFAULT_MAX_LOG
    }
  }

  private emitEffect(params: Omit<VisualEffectEvent, 'id' | 'timestamp'>): void {
    this.state.lastEffect = {
      id: this.nextUid('fx'),
      timestamp: Date.now(),
      ...params,
    }
  }

  public addChat(playerId: string, text: string, kind: ChatMessage['kind'] = 'chat'): void {
    const clean = text.trim().slice(0, 120)
    if (!clean) return
    const p = this.getPlayer(playerId)
    const msg: ChatMessage = {
      id: this.nextUid('chat'),
      playerId,
      playerName: p ? p.name : '島',
      text: clean,
      kind,
      timestamp: Date.now(),
    }
    this.state.chat.push(msg)
    if (this.state.chat.length > 60) {
      this.state.chat.shift()
    }
    if (p && kind === 'chat') {
      p.speechBubble = clean.slice(0, 32)
      p.speechUntil = Date.now() + 4800
    }
  }

  public setSpeech(playerId: string, text: string): void {
    const p = this.getPlayer(playerId)
    if (!p || !p.alive) return
    p.speechBubble = text.slice(0, 36)
    p.speechUntil = Date.now() + 4500
  }

  public getPlayer(id: string): PlayerState | undefined {
    return this.state.players.find((p) => p.id === id)
  }

  public getLivingPlayers(): PlayerState[] {
    return this.state.players.filter((p) => p.alive)
  }

  public addHumanPlayer(id: string, name: string, avatarId?: number): ActionResult {
    if (this.state.phase !== 'LOBBY') {
      return { ok: false, error: 'すでにゲームが開始されています' }
    }
    const existing = this.getPlayer(id)
    if (existing) {
      existing.connected = true
      return { ok: true }
    }
    if (this.state.players.length >= MAX_PLAYERS) {
      return { ok: false, error: '満員（最大12人）です' }
    }
    const usedAvatars = new Set(this.state.players.map((p) => p.avatarId))
    let chosenAvatar = avatarId ?? 0
    if (avatarId === undefined || usedAvatars.has(chosenAvatar)) {
      const free = AVATARS.find((a) => !usedAvatars.has(a.id))
      chosenAvatar = free ? free.id : this.state.players.length % AVATARS.length
    }
    const cleanName = name.trim().slice(0, 14) || `漂流者${this.state.players.length + 1}`
    this.state.players.push(
      this.makePlayer({
        id,
        name: cleanName,
        avatarId: chosenAvatar,
        isCpu: false,
        isHost: false,
      })
    )
    this.log(`${cleanName} が島に流れ着いた。`, 'info')
    return { ok: true, sound: 'click' }
  }

  public addCpuPlayers(count = 1): ActionResult {
    if (this.state.phase !== 'LOBBY') {
      return { ok: false, error: 'ロビー中のみ追加できます' }
    }
    let added = 0
    for (let i = 0; i < count; i++) {
      if (this.state.players.length >= MAX_PLAYERS) break
      const usedAvatars = new Set(this.state.players.map((p) => p.avatarId))
      const usedNames = new Set(this.state.players.map((p) => p.name))
      const freeAvatar = AVATARS.find((a) => !usedAvatars.has(a.id))
      const avatarId = freeAvatar ? freeAvatar.id : this.state.players.length % AVATARS.length
      const baseName = CPU_NAMES.find((n) => !usedNames.has(n)) ?? `CPU-${this.state.players.length + 1}`
      const personality =
        CPU_PERSONALITY_POOL[Math.floor(this.rand() * CPU_PERSONALITY_POOL.length)]!
      this.state.players.push(
        this.makePlayer({
          id: this.nextUid('cpu'),
          name: baseName,
          avatarId,
          isCpu: true,
          isHost: false,
          personality,
        })
      )
      added++
    }
    if (added === 0) return { ok: false, error: 'これ以上追加できません' }
    return { ok: true, sound: 'click' }
  }

  public removePlayer(targetId: string): ActionResult {
    if (this.state.phase !== 'LOBBY') return { ok: false, error: 'ゲーム中は削除できません' }
    const idx = this.state.players.findIndex((p) => p.id === targetId)
    if (idx === -1) return { ok: false, error: 'プレイヤーが見つかりません' }
    if (this.state.players[idx]!.isHost) return { ok: false, error: 'ホストは削除できません' }
    this.state.players.splice(idx, 1)
    return { ok: true, sound: 'click' }
  }

  public updateOptions(patch: Partial<GameOptions>): void {
    if (this.state.phase !== 'LOBBY') return
    this.state.options = { ...this.state.options, ...patch }
  }

  public startGame(): ActionResult {
    const count = this.state.players.length
    if (count < MIN_PLAYERS) {
      return { ok: false, error: `最低${MIN_PLAYERS}人必要です（CPUを追加できます）` }
    }
    if (count > MAX_PLAYERS) {
      return { ok: false, error: `最大${MAX_PLAYERS}人までです` }
    }

    // Reset player states for fresh match (keep scores across tournament)
    for (const p of this.state.players) {
      p.alive = true
      p.sick = false
      p.sickJustAppliedRound = null
      p.hand = []
      p.handCount = 0
      p.equipped = []
      p.characterId = null
      p.characterUsedOnce = false
      p.salespersonUsedThisRound = false
      p.actionsRemaining = 1
      p.hasSacredGrave = false
      p.hasBulletproofVest = false
      p.handRevealedToAll = false
      p.peekedCardsByViewer = {}
      p.speechBubble = null
      p.speechUntil = 0
    }

    const init = INITIAL_RESOURCES[count] ?? { water: count * 2, food: Math.ceil(count * 1.65) }
    this.state.water = init.water
    this.state.food = init.food
    this.state.wood = 0
    this.state.rafts = 0
    this.state.round = 0
    this.state.currentWeather = null
    this.state.discardPile = []
    this.state.shortage = null
    this.state.lastBallDraw = null
    this.state.lastEffect = null
    this.state.pendingTrades = []
    this.state.activeEvent = null
    this.state.gameOver = null
    this.state.logs = []

    // Build weather deck: bottom 6 contain Hurricane + 5 random; top 6 are non-hurricane
    const nonHurricane: WeatherCardState[] = []
    let hurricaneCard: WeatherCardState | null = null
    for (const def of WEATHER_DISTRIBUTION) {
      for (let i = 0; i < def.count; i++) {
        const card: WeatherCardState = {
          id: `${def.id}_${i}`,
          rain: def.rain,
          isHurricane: def.isHurricane,
          label: def.label,
        }
        if (def.isHurricane) hurricaneCard = card
        else nonHurricane.push(card)
      }
    }
    this.shuffle(nonHurricane)
    const bottomFive = nonHurricane.slice(0, 5)
    const topSix = nonHurricane.slice(5)
    const bottomSix = this.shuffle([...bottomFive, hurricaneCard!])
    this.state.weatherDeck = [...topSix, ...bottomSix]

    // Build wreckage deck
    const deckIds = this.shuffle(buildWreckageDeckIds(this.state.options.useExpansionCards))
    this.state.wreckageDeck = deckIds.map((cardId) => ({ uid: this.nextUid('c'), cardId }))

    // Assign expansion characters if enabled
    if (this.state.options.useExpansionCharacters) {
      const eligible = this.shuffle(
        CHARACTER_DEFS.filter((c) => count >= c.minPlayers).map((c) => c.id)
      )
      for (let i = 0; i < this.state.players.length; i++) {
        const charId = eligible[i % eligible.length]!
        const p = this.state.players[i]!
        p.characterId = charId
        if (charId === 'naturist') {
          p.handRevealedToAll = true
        }
      }
    }

    // Build expansion events deck
    this.state.eventDeck = this.state.options.useExpansionEvents ? buildEventDeckIds(this.rand) : []

    // Deal starting hands
    const baseHand = initialHandSize(count)
    for (const p of this.state.players) {
      const dealCount = baseHand + (p.characterId === 'sumo' ? 1 : 0)
      for (let k = 0; k < dealCount; k++) {
        const drawn = this.drawWreckageCard()
        if (drawn) p.hand.push(drawn)
      }
      this.syncHandMeta(p)
    }

    // Random starting leader
    this.state.leaderIndex = Math.floor(this.rand() * count)
    this.log(`無人島生活がスタート！（${count}人・水${init.water}・食料${init.food}）`, 'good')

    this.startRound(true)
    return { ok: true, sound: 'alarm' }
  }

  private syncHandMeta(p: PlayerState): void {
    p.handCount = p.hand.length
    if (p.characterId === 'naturist') {
      const hasUndies = p.hand.some((c) => c.cardId === 'holey_trunks')
      p.handRevealedToAll = !hasUndies
    }
  }

  private drawWreckageCard(): CardInstance | null {
    if (this.state.wreckageDeck.length === 0 && this.state.discardPile.length > 0) {
      this.state.wreckageDeck = this.shuffle([...this.state.discardPile])
      this.state.discardPile = []
      this.log('難破船の山札を捨て札からシャッフルして補充した。', 'info')
    }
    return this.state.wreckageDeck.shift() ?? null
  }

  private drawBalls(count: number): BagBall[] {
    const pool = [...BAG_BALLS]
    this.shuffle(pool)
    return pool.slice(0, Math.min(count, pool.length))
  }

  private findLivingNeighbor(fromIndex: number, step: 1 | -1): number {
    const n = this.state.players.length
    for (let i = 1; i <= n; i++) {
      const idx = (fromIndex + step * i + n * 4) % n
      if (this.state.players[idx]!.alive) return idx
    }
    return fromIndex
  }

  private startRound(isFirstRound: boolean): void {
    this.state.round += 1
    this.state.activeEvent = null
    this.state.shortage = null
    this.state.roundMods = {
      forbiddenAction: null,
      taxedResource: null,
      rainBonusFromDance: 0,
      nextWeatherPeekedByLeader: null,
      lastActorAction: null,
    }

    if (!isFirstRound) {
      // Leader passes to the RIGHT (index - 1)
      this.state.leaderIndex = this.findLivingNeighbor(this.state.leaderIndex, -1)
    }

    // Revive anyone marked by Sacred Grave at start of new round
    for (const p of this.state.players) {
      if (!p.alive && p.hasSacredGrave) {
        p.alive = true
        p.hasSacredGrave = false
        p.sick = false
        p.sickJustAppliedRound = null
        this.emitEffect({
          kind: 'event',
          icon: '⛩️',
          badge: '聖なる墓地',
          title: '奇跡の復活',
          detail: `${p.name} が墓地の加護で甦った！`,
          actorId: p.id,
          tone: 'good',
        })
        this.log(`⛩️ 聖なる墓地の力で ${p.name} が奇跡の復活を遂げた！`, 'good')
      }
      p.salespersonUsedThisRound = false
      p.actionsRemaining = p.alive ? (p.characterId === 'burly' ? 2 : 1) : 0
    }

    const leader = this.state.players[this.state.leaderIndex]!
    this.log(`--- ${this.state.round}日目（リーダー: ${leader.name}）---`, 'info')

    // Expansion events phase BEFORE weather
    if (this.state.options.useExpansionEvents && this.state.eventDeck.length > 0) {
      const evId = this.state.eventDeck.shift()!
      const def = EVENT_BY_ID[evId]
      if (def) {
        this.emitEffect({
          kind: 'event',
          icon: def.icon,
          badge: `先客イベント Lv.${def.level}`,
          title: def.name,
          detail: def.description,
          tone: def.level === 3 ? 'danger' : def.level === 2 ? 'warn' : 'good',
        })
        this.log(`🏝️ 先客イベント [Lv.${def.level}] ${def.icon} ${def.name}: ${def.description}`, 'warn')
        if (def.resolution === 'auto') {
          this.resolveAutoEvent(def.id)
          this.flipWeatherAndBeginActions()
          return
        }
        this.state.phase = 'ROUND_EVENT'
        this.state.activeEvent = {
          eventId: def.id,
          level: def.level,
          name: def.name,
          icon: def.icon,
          description: def.description,
          resolved: false,
          mode: def.resolution === 'vote_benefit' ? 'vote_benefit' : 'leader_choice',
          votes: {},
          tieCandidates: [],
        }
        return
      }
    }

    this.flipWeatherAndBeginActions()
  }

  private resolveAutoEvent(eventId: string): void {
    const leader = this.state.players[this.state.leaderIndex]!
    if (eventId === 'ev_secret_storage') {
      for (const p of this.getLivingPlayers()) {
        const c = this.drawWreckageCard()
        if (c) {
          p.hand.push(c)
          this.syncHandMeta(p)
        }
      }
      this.log('生存者全員が漂着品カードを1枚引いた！', 'good')
    } else if (eventId === 'ev_charity') {
      let n = 0
      for (const p of this.getLivingPlayers()) {
        if (p.hand.length <= 2) {
          const c = this.drawWreckageCard()
          if (c) {
            p.hand.push(c)
            this.syncHandMeta(p)
            n++
          }
        }
      }
      this.log(`手札2枚以下の ${n}人 がカードを1枚受け取った。`, 'good')
    } else if (eventId === 'ev_island_gift') {
      const c = this.drawWreckageCard()
      if (c) {
        leader.hand.push(c)
        this.syncHandMeta(leader)
        const def = CARD_BY_ID[c.cardId]
        this.log(`🎁 ${leader.name} が「${def?.icon ?? ''} ${def?.name ?? c.cardId}」を公開して獲得！`, 'info')
      }
    }
  }

  private flipWeatherAndBeginActions(): void {
    let w = this.state.weatherDeck.shift()
    if (!w) {
      // Fallback cycle non-hurricane cards if deck somehow exhausted
      const extras: WeatherCardState[] = []
      for (const def of WEATHER_DISTRIBUTION) {
        if (def.isHurricane) continue
        for (let i = 0; i < def.count; i++) {
          extras.push({ id: `${def.id}_x${i}`, rain: def.rain, isHurricane: false, label: def.label })
        }
      }
      this.shuffle(extras)
      this.state.weatherDeck = extras
      w = this.state.weatherDeck.shift()!
    }
    this.state.currentWeather = w
    if (w.isHurricane) {
      this.log('⛈️ 破滅の大嵐が接近！今夜の終わりに必ず島を脱出しなければならない！', 'danger')
    } else {
      this.log(`本日の天候: ${w.label}（雨量 ${w.rain}）`, w.rain === 0 ? 'warn' : 'info')
    }

    this.state.phase = 'ACTION'
    this.state.currentActorIndex = this.state.leaderIndex
    this.advanceActorIfDoneOrSick()
  }

  private advanceActorIfDoneOrSick(): void {
    const n = this.state.players.length
    // Start from currentActorIndex and check if they can act; if all players have 0 actionsRemaining, end action phase
    for (let step = 0; step < n; step++) {
      const idx = (this.state.currentActorIndex + step) % n
      const p = this.state.players[idx]!
      if (!p.alive || p.actionsRemaining <= 0) continue
      if (p.sick) {
        p.actionsRemaining = 0
        this.log(`🐍 ${p.name} は毒マヒのため今日は行動できない。`, 'warn')
        continue
      }
      this.state.currentActorIndex = idx
      return
    }
    // All living non-sick players finished actions -> Phase 4 Survival Check
    this.enterSurvivalCheck()
  }

  private handleIntentInternal(playerId: string, intent: ClientIntent): ActionResult {
    switch (intent.type) {
      case 'START_GAME':
        return this.startGame()
      case 'UPDATE_OPTIONS':
        this.updateOptions(intent.options)
        return { ok: true, sound: 'click' }
      case 'SET_GAME_SPEED':
        this.state.options = { ...this.state.options, gameSpeed: intent.speed }
        return { ok: true, sound: 'click' }
      case 'ADD_CPU':
        return this.addCpuPlayers(intent.count ?? 1)
      case 'REMOVE_PLAYER':
        return this.removePlayer(intent.targetId)
      case 'SEND_CHAT':
        this.addChat(playerId, intent.text, 'chat')
        return { ok: true }
      case 'DISMISS_PEEK':
        this.state.pendingPeekModal = null
        return { ok: true }
      case 'RESTART_MATCH':
        return this.startGame()
      case 'RESOLVE_EVENT_CHOICE':
        return this.resolveEventChoice(playerId, intent.choiceId)
      case 'EVENT_VOTE':
        return this.castEventVote(playerId, intent.targetId)
      case 'EVENT_TIE_BREAK':
        return this.resolveEventTieBreak(playerId, intent.targetId)
      case 'ACTION_FISH':
        return this.performAction(playerId, 'fish', 0)
      case 'ACTION_WATER':
        return this.performAction(playerId, 'water', 0)
      case 'ACTION_WOOD':
        return this.performAction(playerId, 'wood', intent.extraBalls)
      case 'ACTION_SEARCH':
        return this.performAction(playerId, 'search', 0)
      case 'PLAY_CARD':
        return this.playCard(playerId, intent.cardUid, intent.targetId, intent.extraArg)
      case 'CONFIRM_SHORTAGE_PREP':
        return this.confirmShortagePrep(playerId)
      case 'CAST_VOTE':
        return this.castSurvivalVote(playerId, intent.targetId)
      case 'TIE_BREAK_VOTE':
        return this.resolveSurvivalTieBreak(playerId, intent.targetId)
      case 'LAST_STAND_FORFEIT':
        return this.lastStandForfeit(playerId)
      case 'LAST_STAND_GLUTTON_EAT_WOOD':
        return this.gluttonEatWood(playerId)
      case 'OFFER_TRADE':
        return this.offerTrade(playerId, intent.toId, intent.cardUid)
      case 'RESPOND_TRADE':
        return this.respondTrade(playerId, intent.tradeId, intent.accept)
      case 'USE_CHAR_ABILITY':
        return this.useCharacterAbility(playerId, intent.targetId, intent.targetId2, intent.arg)
    }
  }

  public applyIntent(playerId: string, intent: ClientIntent): ActionResult {
    return this.handleIntentInternal(playerId, intent)
  }

  private resolveEventChoice(playerId: string, choiceId: string): ActionResult {
    const ev = this.state.activeEvent
    if (this.state.phase !== 'ROUND_EVENT' || !ev || ev.mode !== 'leader_choice') {
      return { ok: false, error: '現在はイベント選択中ではありません' }
    }
    const leader = this.state.players[this.state.leaderIndex]!
    if (playerId !== leader.id) {
      return { ok: false, error: 'リーダーのみ決定できます' }
    }
    const id = ev.eventId
    let fxDetail = `${ev.name}を解決した`
    let fxTone: VisualEffectEvent['tone'] = 'info'

    if (id === 'ev_deserted_camp') {
      if (choiceId === 'water2') this.addWater(2)
      else if (choiceId === 'food2') this.addFood(2)
      else if (choiceId === 'wood2') this.addWood(2)
      else {
        this.addWater(1)
        this.addFood(1)
      }
      fxDetail = '無人の野営地から物資を確保！'
      fxTone = 'good'
      this.log(`🏕️ ${fxDetail}`, 'good')
    } else if (id === 'ev_new_friend') {
      if (choiceId === 'cards') {
        for (let i = 0; i < 2; i++) {
          const c = this.drawWreckageCard()
          if (c) leader.hand.push(c)
        }
        this.syncHandMeta(leader)
        fxDetail = `${leader.name} が先客からカード2枚を獲得！`
        fxTone = 'warn'
        this.log(`🤝 ${fxDetail}`, 'warn')
      } else {
        this.addWater(1)
        this.addFood(1)
        fxDetail = '先客から水+1・食料+1を分けてもらった！'
        fxTone = 'good'
        this.log(`🤝 ${fxDetail}`, 'good')
      }
    } else if (id === 'ev_barter') {
      if (choiceId === 'w_to_f' && this.state.water >= 2) {
        this.state.water -= 2
        this.addFood(2)
        fxDetail = '物々交換：水2 → 食料2'
      } else if (choiceId === 'f_to_w' && this.state.food >= 2) {
        this.state.food -= 2
        this.addWater(2)
        fxDetail = '物々交換：食料2 → 水2'
      } else if (choiceId === 'w_to_wood' && this.state.water >= 2) {
        this.state.water -= 2
        this.addWood(2)
        fxDetail = '物々交換：水2 → 木材2'
      } else {
        fxDetail = '物々交換を見送った'
      }
      this.log(`⚖️ ${fxDetail}`, 'info')
    } else if (id === 'ev_lumberjack') {
      if (choiceId === 'trade' && leader.hand.length >= 2) {
        for (let i = 0; i < 2; i++) {
          const c = leader.hand.pop()!
          this.state.discardPile.push(c)
        }
        this.syncHandMeta(leader)
        this.addWood(3)
        fxDetail = `${leader.name} が手札2枚で木材+3を得た！`
        fxTone = 'good'
        this.log(`🪓 ${fxDetail}`, 'good')
      } else {
        fxDetail = '木こりとの取引を見送った'
        this.log(`🪓 ${fxDetail}`, 'info')
      }
    } else if (id === 'ev_marketplace') {
      if (choiceId === 'buy_w' && this.state.water >= 1) {
        this.state.water -= 1
        const c = this.drawWreckageCard()
        if (c) leader.hand.push(c)
        this.syncHandMeta(leader)
        fxDetail = `青空市：水1で ${leader.name} が漂着品を購入！`
      } else if (choiceId === 'buy_f' && this.state.food >= 1) {
        this.state.food -= 1
        const c = this.drawWreckageCard()
        if (c) leader.hand.push(c)
        this.syncHandMeta(leader)
        fxDetail = `青空市：食料1で ${leader.name} が漂着品を購入！`
      } else {
        fxDetail = '青空市では何も買わなかった'
      }
      this.log(`🏪 ${fxDetail}`, 'info')
    } else if (id === 'ev_mystery_tank') {
      if (choiceId === 'taste') {
        const balls = this.drawBalls(2)
        const hasBlack = balls.some((b) => b.color === 'black')
        this.state.lastBallDraw = {
          playerId: leader.id,
          playerName: leader.name,
          kind: 'jerrycan',
          balls: balls.map((b) => ({ color: b.color, fish: b.fish })),
          gained: hasBlack ? 0 : 4,
          bitten: hasBlack,
          timestamp: Date.now(),
        }
        if (hasBlack) {
          this.applySick(leader)
          fxDetail = `${leader.name} が試飲で腹痛（毒マヒ）！`
          fxTone = 'danger'
          this.log(`🛢️ ${leader.name} がポリタンクを試飲して腹痛（毒マヒ）！`, 'danger')
        } else {
          this.addWater(4)
          fxDetail = `${leader.name} が試飲成功！水+4を獲得！`
          fxTone = 'good'
          this.log(`🛢️ ${fxDetail}`, 'good')
        }
      } else {
        fxDetail = '謎のポリタンクを安全のため破棄'
        this.log(`🛢️ ${fxDetail}`, 'info')
      }
    } else if (id === 'ev_rain_dance') {
      if (choiceId === 'boost') {
        this.state.roundMods.rainBonusFromDance = 1
        fxDetail = '雨乞いの舞成功！今日の雨量+1！'
        fxTone = 'good'
        this.log(`💃 ${fxDetail}`, 'good')
      } else {
        this.state.roundMods.nextWeatherPeekedByLeader = this.state.weatherDeck[1] ?? null
        fxDetail = `${leader.name} が明日の天候を占った`
        this.log(`💃 ${fxDetail}`, 'info')
      }
    } else if (id === 'ev_forbidden_zone') {
      const map: Record<string, ActionType> = {
        block_search: 'search',
        block_wood: 'wood',
        block_fish: 'fish',
        block_water: 'water',
      }
      const blocked = map[choiceId] ?? 'search'
      this.state.roundMods.forbiddenAction = blocked
      fxDetail = `今日「${this.actionLabel(blocked)}」は立入禁止！`
      fxTone = 'warn'
      this.log(`🚧 先客の警告により、${fxDetail}`, 'warn')
    } else if (id === 'ev_looting') {
      if (choiceId === 'lose_cards') {
        let removed = 0
        for (const p of this.getLivingPlayers()) {
          while (removed < 3 && p.hand.length > 0) {
            const idx = Math.floor(this.rand() * p.hand.length)
            const [c] = p.hand.splice(idx, 1)
            this.state.discardPile.push(c!)
            this.syncHandMeta(p)
            removed++
          }
        }
        fxDetail = `略奪により手札が計${removed}枚奪われた`
      } else {
        this.state.water = Math.max(0, this.state.water - 1)
        this.state.food = Math.max(0, this.state.food - 1)
        fxDetail = '略奪により 水1・食料1 を失った'
      }
      fxTone = 'warn'
      this.log(`🦝 ${fxDetail}`, 'warn')
    } else if (id === 'ev_others_attack') {
      if (choiceId === 'repel_gun') {
        const gunner = this.findGunnerWithBullet()
        if (gunner) {
          this.consumeBullet(gunner)
          const det = `${gunner.name} が信号弾で襲撃を撃退した！`
          this.emitEffect({
            kind: 'gun',
            icon: '💥',
            badge: `先客イベント Lv.${ev.level}`,
            title: ev.name,
            detail: det,
            actorId: gunner.id,
            tone: 'good',
          })
          this.log(`🏹 ${det}`, 'good')
          this.flipWeatherAndBeginActions()
          return { ok: true, sound: 'gun' }
        }
      }
      if (choiceId === 'pay_wood') {
        this.state.water = Math.max(0, this.state.water - 1)
        this.state.food = Math.max(0, this.state.food - 1)
        this.spendWood(2)
        fxDetail = '襲撃で 水1・食料1・木材2 を奪われた！'
      } else {
        this.state.water = Math.max(0, this.state.water - 2)
        this.state.food = Math.max(0, this.state.food - 2)
        fxDetail = '襲撃で 水2・食料2 を奪われた！'
      }
      fxTone = 'danger'
      this.log(`🏹 ${fxDetail}`, 'danger')
    } else if (id === 'ev_counterattack') {
      if (choiceId === 'raid_gun') {
        const gunner = this.findGunnerWithBullet()
        if (gunner) {
          this.consumeBullet(gunner)
          this.addWater(2)
          this.addFood(1)
          const det = `${gunner.name} の銃声で水+2・食料+1を奪取！`
          this.emitEffect({
            kind: 'gun',
            icon: '🔥',
            badge: `先客イベント Lv.${ev.level}`,
            title: ev.name,
            detail: det,
            actorId: gunner.id,
            tone: 'good',
          })
          this.log(`🔥 ${det}`, 'good')
          this.flipWeatherAndBeginActions()
          return { ok: true, sound: 'gun' }
        }
      }
      if (choiceId === 'take_w1') this.addWater(1)
      else this.addFood(1)
      fxDetail = '反撃作戦で物資を1つ奪い返した！'
      fxTone = 'good'
      this.log(`🔥 ${fxDetail}`, 'good')
    } else if (id === 'ev_island_tax') {
      const map: Record<string, 'fish' | 'water' | 'wood'> = {
        tax_fish: 'fish',
        tax_water: 'water',
        tax_wood: 'wood',
      }
      const taxed = map[choiceId] ?? 'fish'
      this.state.roundMods.taxedResource = taxed
      fxDetail = `今日「${this.actionLabel(taxed)}」は毎回-1課税！`
      fxTone = 'warn'
      this.log(`💰 島の通行税：${fxDetail}`, 'warn')
    } else if (id === 'ev_volcano_rumble') {
      if (choiceId === 'sacrifice_vote') {
        ev.mode = 'vote_sacrifice'
        ev.votes = {}
        ev.tieCandidates = []
        const det = '火山への生贄を全員で投票して決める…！'
        this.emitEffect({
          kind: 'event',
          icon: '🌋',
          badge: `先客イベント Lv.${ev.level}`,
          title: ev.name,
          detail: det,
          tone: 'danger',
        })
        this.log(`🌋 ${det}`, 'danger')
        return { ok: true, sound: 'alarm' }
      } else {
        this.state.water = Math.max(0, this.state.water - 2)
        this.state.food = Math.max(0, this.state.food - 2)
        fxDetail = '水2・食料2を火山へ捧げて鎮めた'
        fxTone = 'warn'
        this.log(`🌋 ${fxDetail}`, 'warn')
      }
    }

    this.emitEffect({
      kind: 'event',
      icon: ev.icon,
      badge: `先客イベント Lv.${ev.level}`,
      title: ev.name,
      detail: fxDetail,
      actorId: leader.id,
      tone: fxTone,
    })
    this.flipWeatherAndBeginActions()
    return { ok: true, sound: 'click' }
  }

  private castEventVote(playerId: string, targetId: string): ActionResult {
    const ev = this.state.activeEvent
    if (this.state.phase !== 'ROUND_EVENT' || !ev) {
      return { ok: false, error: 'イベント投票中ではありません' }
    }
    if (ev.mode !== 'vote_benefit' && ev.mode !== 'vote_sacrifice') {
      return { ok: false, error: '投票イベントではありません' }
    }
    const voter = this.getPlayer(playerId)
    const target = this.getPlayer(targetId)
    if (!voter || !voter.alive || !target || !target.alive) {
      return { ok: false, error: '無効な投票対象です' }
    }
    const living = this.getLivingPlayers()
    if (ev.eventId === 'ev_bulletproof_vest' && playerId === targetId && living.length > 1) {
      return { ok: false, error: '防弾ベストは自分以外に投票してください' }
    }
    ev.votes[playerId] = targetId
    if (Object.keys(ev.votes).length < living.length) {
      return { ok: true, sound: 'vote' }
    }

    // Tally
    const counts: Record<string, number> = {}
    for (const [vId, tId] of Object.entries(ev.votes)) {
      const vp = this.getPlayer(vId)
      const weight = vp && this.hasEquipped(vp, 'drift_club') ? 2 : 1
      counts[tId] = (counts[tId] ?? 0) + weight
    }
    const maxVotes = Math.max(...Object.values(counts))
    const leaders = Object.keys(counts).filter((id) => counts[id] === maxVotes)
    if (leaders.length > 1) {
      ev.tieCandidates = leaders
      this.log('イベント投票が同票！リーダーが決定します。', 'warn')
      return { ok: true, sound: 'alarm' }
    }
    this.finalizeEventVote(leaders[0]!)
    return { ok: true, sound: 'vote' }
  }

  private resolveEventTieBreak(playerId: string, targetId: string): ActionResult {
    const ev = this.state.activeEvent
    const leader = this.state.players[this.state.leaderIndex]!
    if (this.state.phase !== 'ROUND_EVENT' || !ev || ev.tieCandidates.length === 0) {
      return { ok: false, error: '同票裁定中ではありません' }
    }
    if (playerId !== leader.id || !ev.tieCandidates.includes(targetId)) {
      return { ok: false, error: '候補から選んでください' }
    }
    this.finalizeEventVote(targetId)
    return { ok: true, sound: 'vote' }
  }

  private finalizeEventVote(winnerId: string): void {
    const ev = this.state.activeEvent!
    const target = this.getPlayer(winnerId)!
    if (ev.eventId === 'ev_sacred_grave') {
      target.hasSacredGrave = true
      const det = `${target.name} に聖なる墓地の加護（自動復活1回）が授けられた！`
      this.emitEffect({
        kind: 'event',
        icon: '⛩️',
        badge: `先客イベント Lv.${ev.level}`,
        title: ev.name,
        detail: det,
        targetId: target.id,
        tone: 'good',
      })
      this.log(`⛩️ ${det}`, 'good')
    } else if (ev.eventId === 'ev_bulletproof_vest') {
      target.hasBulletproofVest = true
      const det = `${target.name} が防弾ベスト（銃撃無効）を受け取った！`
      this.emitEffect({
        kind: 'event',
        icon: '🦺',
        badge: `先客イベント Lv.${ev.level}`,
        title: ev.name,
        detail: det,
        targetId: target.id,
        tone: 'good',
      })
      this.log(`🦺 ${det}`, 'good')
    } else if (ev.eventId === 'ev_volcano_rumble') {
      this.eliminatePlayer(target, 'vote', null)
      const det = `${target.name} が火山の生贄に選ばれて脱落した…！`
      this.emitEffect({
        kind: 'event',
        icon: '🌋',
        badge: `先客イベント Lv.${ev.level}`,
        title: ev.name,
        detail: det,
        targetId: target.id,
        tone: 'danger',
      })
      this.log(`🌋 ${det}`, 'danger')
      if (this.getLivingPlayers().length === 0) {
        this.triggerGameOver('all_dead', '全員が力尽きた…')
        return
      }
    }
    this.flipWeatherAndBeginActions()
  }

  public getAllowedActionsFor(playerId: string): ActionType[] {
    const p = this.getPlayer(playerId)
    if (!p || !p.alive || p.sick) return []
    const all: ActionType[] = ['fish', 'water', 'wood', 'search']
    let filtered = all.filter((a) => a !== this.state.roundMods.forbiddenAction)
    if (p.characterId === 'stubborn' && this.state.roundMods.lastActorAction) {
      const nonSame = filtered.filter((a) => a !== this.state.roundMods.lastActorAction)
      if (nonSame.length > 0) filtered = nonSame
    }
    return filtered.length > 0 ? filtered : all
  }

  private performAction(playerId: string, action: ActionType, extraBalls: number): ActionResult {
    if (this.state.phase !== 'ACTION') {
      return { ok: false, error: '今は行動フェイズではありません' }
    }
    const actor = this.state.players[this.state.currentActorIndex]!
    if (actor.id !== playerId) {
      return { ok: false, error: `今は ${actor.name} の番です` }
    }
    if (actor.sick) {
      return { ok: false, error: '毒マヒ状態のため行動できません' }
    }
    const allowed = this.getAllowedActionsFor(playerId)
    if (!allowed.includes(action)) {
      return { ok: false, error: 'この行動は現在制限されています' }
    }

    let sound: ActionResult['sound'] = 'click'
    const childCap = (n: number) => (actor.characterId === 'child' ? Math.min(2, n) : n)

    if (action === 'fish') {
      const ballCount = this.hasEquipped(actor, 'bamboo_rod') ? 2 : 1
      const balls = this.drawBalls(ballCount)
      let total = 0
      for (const b of balls) {
        if (actor.characterId === 'fisherman') {
          total += b.fish === 1 ? 0 : b.fish + 1
        } else {
          total += b.fish
        }
      }
      if (actor.characterId === 'model') total = Math.max(0, total - 1)
      if (this.state.roundMods.taxedResource === 'fish') total = Math.max(0, total - 1)
      total = childCap(total)
      this.addFood(total)
      this.state.lastBallDraw = {
        playerId: actor.id,
        playerName: actor.name,
        kind: 'fish',
        balls: balls.map((b) => ({ color: b.color, fish: b.fish })),
        gained: total,
        bitten: false,
        timestamp: Date.now(),
      }
      this.log(`🐟 ${actor.name} が釣りをして食料 +${total} を獲得！`, total > 0 ? 'good' : 'info')
      sound = 'fish'
    } else if (action === 'water') {
      const weatherRain = this.state.currentWeather?.rain ?? 1
      const effectiveRain = Math.min(3, weatherRain + this.state.roundMods.rainBonusFromDance)
      let total = 0
      if (effectiveRain === 0 && actor.characterId === 'dowser' && this.totalWood() >= 1) {
        this.spendWood(1)
        total = 2
        const det = `${actor.name}（水脈師）が木材1で水脈から水を掘り当てた！`
        this.emitEffect({
          kind: 'ability',
          icon: '🪵',
          badge: 'キャラ能力',
          title: '水脈師',
          detail: det,
          actorId: actor.id,
          tone: 'good',
        })
        this.log(`🪵 ${det}`, 'good')
      } else if (actor.characterId === 'foresighted') {
        total = effectiveRain === 0 ? 1 : effectiveRain === 3 ? 2 : effectiveRain
      } else {
        total = effectiveRain
      }
      if (this.hasEquipped(actor, 'tin_bucket')) total *= 2
      if (actor.characterId === 'model') total = Math.max(0, total - 1)
      if (this.state.roundMods.taxedResource === 'water') total = Math.max(0, total - 1)
      total = childCap(total)
      this.addWater(total)
      this.log(`💧 ${actor.name} が水汲みをして水 +${total} を獲得！`, total > 0 ? 'good' : 'warn')
      sound = 'water'
    } else if (action === 'wood') {
      const safe = this.hasEquipped(actor, 'hand_axe') ? 2 : 1
      const reqBalls = Math.max(0, Math.min(5, Math.floor(extraBalls)))
      let balls = reqBalls > 0 ? this.drawBalls(reqBalls) : []
      let bitten = balls.some((b) => b.color === 'black')
      let rerolled = false

      if (bitten && actor.characterId === 'snake_charmer') {
        rerolled = true
        balls = this.drawBalls(reqBalls)
        bitten = balls.some((b) => b.color === 'black')
        if (bitten) {
          // Snake charmer failed second time: both self and right neighbor sick!
          const rightIdx = this.findLivingNeighbor(this.state.players.indexOf(actor), -1)
          const rightPlayer = this.state.players[rightIdx]!
          if (rightPlayer.id !== actor.id) {
            this.applySick(rightPlayer)
            const det = `蛇使いの再失敗！隣人の ${rightPlayer.name} も毒ヘビに噛まれた！`
            this.emitEffect({
              kind: 'ability',
              icon: '🪈',
              badge: 'キャラ能力',
              title: '蛇使い（再挑戦失敗）',
              detail: det,
              actorId: actor.id,
              targetId: rightPlayer.id,
              tone: 'danger',
            })
            this.log(`🪈 ${det}`, 'danger')
          } else {
            this.emitEffect({
              kind: 'ability',
              icon: '🪈',
              badge: 'キャラ能力',
              title: '蛇使い（再挑戦失敗）',
              detail: `${actor.name}（蛇使い）が引き直したが再び黒玉…`,
              actorId: actor.id,
              tone: 'danger',
            })
          }
        } else {
          this.emitEffect({
            kind: 'ability',
            icon: '🪈',
            badge: 'キャラ能力',
            title: '蛇使い（引き直し成功）',
            detail: `${actor.name}（蛇使い）が黒玉を引き直して回避！`,
            actorId: actor.id,
            tone: 'good',
          })
        }
      }

      let gained = bitten ? safe : safe + reqBalls
      if (this.state.roundMods.taxedResource === 'wood') gained = Math.max(0, gained - 1)
      gained = childCap(gained)
      const completed = this.addWood(gained)

      if (bitten) {
        this.applySick(actor)
        this.log(
          `🐍 ${actor.name} が森で毒ヘビに噛まれてマヒ！（安全木材 +${gained}）`,
          'danger'
        )
        sound = 'snake'
      } else {
        this.log(
          `🪵 ${actor.name} が伐採（追加${reqBalls}玉クリア）で木材 +${gained}${completed > 0 ? ` → いかだ+${completed}完成！` : ''}`,
          completed > 0 ? 'good' : 'info'
        )
        sound = completed > 0 ? 'raft' : 'wood'
      }

      this.state.lastBallDraw = {
        playerId: actor.id,
        playerName: actor.name,
        kind: 'wood',
        balls: balls.map((b) => ({ color: b.color, fish: b.fish })),
        gained,
        bitten,
        rerolled,
        timestamp: Date.now(),
      }
    } else if (action === 'search') {
      if (this.hasEquipped(actor, 'duck_float')) {
        const c1 = this.drawWreckageCard()
        const c2 = this.drawWreckageCard()
        if (c1 && c2) {
          // Auto-keep higher utility for CPU, or if human we also pick smartest or first?
          // Keep non-useless if one is useless, else let's put c1 in hand and discard c2 (or support UI choice)
          const scoreCard = (id: string) => {
            const cat = CARD_BY_ID[id]?.category
            return cat === 'useless' ? 0 : cat === 'permanent' ? 3 : 2
          }
          const keep = scoreCard(c1.cardId) >= scoreCard(c2.cardId) ? c1 : c2
          const drop = keep === c1 ? c2 : c1
          actor.hand.push(keep)
          this.state.discardPile.push(drop)
          this.syncHandMeta(actor)
          this.notifyNosyNeighbors(actor, keep)
          this.log(`🦆 ${actor.name} がアヒル浮き輪で難破船を2枚探り、1枚を確保した！`, 'info')
        } else if (c1) {
          actor.hand.push(c1)
          this.syncHandMeta(actor)
          this.notifyNosyNeighbors(actor, c1)
        }
      } else {
        const card = this.drawWreckageCard()
        if (card) {
          actor.hand.push(card)
          this.syncHandMeta(actor)
          this.notifyNosyNeighbors(actor, card)
          this.log(`📦 ${actor.name} が難破船を探索してカードを1枚引いた。`, 'info')
        } else {
          this.log(`📦 ${actor.name} は難破船を探索したがもう何も残っていなかった。`, 'warn')
        }
      }
      sound = 'card'
    }

    this.state.roundMods.lastActorAction = action
    actor.actionsRemaining = Math.max(0, actor.actionsRemaining - 1)
    if (actor.actionsRemaining === 0) {
      this.state.currentActorIndex = (this.state.currentActorIndex + 1) % this.state.players.length
    }
    this.advanceActorIfDoneOrSick()
    return { ok: true, sound }
  }

  private notifyNosyNeighbors(drawer: PlayerState, card: CardInstance): void {
    for (const p of this.getLivingPlayers()) {
      if (p.id !== drawer.id && p.characterId === 'nosy') {
        if (!drawer.peekedCardsByViewer) drawer.peekedCardsByViewer = {}
        const list = drawer.peekedCardsByViewer[p.id] ?? []
        list.push(card)
        drawer.peekedCardsByViewer[p.id] = list.slice(-6)
      }
    }
  }

  private applySick(p: PlayerState): void {
    p.sick = true
    p.sickJustAppliedRound = this.state.round
  }

  private addWater(n: number): void {
    this.state.water = Math.min(RESOURCE_MAX, Math.max(0, this.state.water + n))
  }

  private addFood(n: number): void {
    this.state.food = Math.min(RESOURCE_MAX, Math.max(0, this.state.food + n))
  }

  private totalWood(): number {
    return this.state.rafts * WOOD_PER_RAFT + this.state.wood
  }

  private addWood(n: number): number {
    const beforeRafts = this.state.rafts
    this.state.wood += n
    while (this.state.wood >= WOOD_PER_RAFT) {
      this.state.wood -= WOOD_PER_RAFT
      this.state.rafts += 1
    }
    return this.state.rafts - beforeRafts
  }

  private spendWood(n: number): void {
    let rem = n
    while (rem > 0) {
      if (this.state.wood > 0) {
        this.state.wood -= 1
      } else if (this.state.rafts > 0) {
        this.state.rafts -= 1
        this.state.wood = WOOD_PER_RAFT - 1
      } else {
        break
      }
      rem--
    }
  }

  private hasEquipped(p: PlayerState, cardId: string): boolean {
    return p.equipped.some((c) => c.cardId === cardId)
  }

  private findGunnerWithBullet(): PlayerState | undefined {
    return this.getLivingPlayers().find(
      (p) =>
        !p.sick &&
        this.hasEquipped(p, 'flare_gun') &&
        p.hand.some((c) => c.cardId === 'flare_bullet' || c.cardId === 'exp_bullet_refill' || c.cardId === 'piercing_bullet')
    )
  }

  private consumeBullet(p: PlayerState): void {
    const idx = p.hand.findIndex(
      (c) => c.cardId === 'flare_bullet' || c.cardId === 'exp_bullet_refill' || c.cardId === 'piercing_bullet'
    )
    if (idx >= 0) {
      const [removed] = p.hand.splice(idx, 1)
      this.state.discardPile.push(removed!)
      this.syncHandMeta(p)
    }
  }

  private actionLabel(a: ActionType): string {
    return a === 'fish' ? '釣り' : a === 'water' ? '水汲み' : a === 'wood' ? '伐採' : '難破船探索'
  }

  // ===== Survival & Escape Phase =====
  private enterSurvivalCheck(): void {
    // Recover players whose sick status started BEFORE this round so they can vote tonight!
    for (const p of this.getLivingPlayers()) {
      if (p.sick && p.sickJustAppliedRound !== null && p.sickJustAppliedRound < this.state.round) {
        p.sick = false
        p.sickJustAppliedRound = null
        this.log(`💊 ${p.name} の毒マヒが治り、投票に参加できるようになった。`, 'info')
      }
    }
    this.beginShortageStage('water')
  }

  private needForStage(p: PlayerState, stage: ShortageStage): number {
    if (stage === 'water') {
      if (p.characterId === 'survivalist') return 0
      if (p.characterId === 'burly') return 2
      return 1
    }
    if (stage === 'food') {
      if (p.characterId === 'model') return 0
      if (p.characterId === 'burly') return 2
      return 1
    }
    if (stage === 'escape_water') {
      return p.characterId === 'survivalist' ? 0 : 1
    }
    if (stage === 'escape_food') {
      return p.characterId === 'model' ? 0 : 1
    }
    // escape_raft
    if (p.characterId === 'child') return 0
    if (p.characterId === 'survivalist') return 2
    return 1
  }

  private stockForStage(stage: ShortageStage): number {
    if (stage === 'water' || stage === 'escape_water') return this.state.water
    if (stage === 'food' || stage === 'escape_food') return this.state.food
    return this.state.rafts
  }

  private stageLabel(stage: ShortageStage): string {
    switch (stage) {
      case 'water':
        return '今夜の水'
      case 'food':
        return '今夜の食料'
      case 'escape_water':
        return '脱出航海用の水'
      case 'escape_food':
        return '脱出航海用の食料'
      case 'escape_raft':
        return 'いかだの席'
    }
  }

  private beginShortageStage(stage: ShortageStage): void {
    const living = this.getLivingPlayers()
    if (living.length === 0) {
      this.triggerGameOver('all_dead', '全員が力尽きた…')
      return
    }
    const stock = this.stockForStage(stage)
    const zeroStockNoVote = (stage === 'water' || stage === 'food') && stock === 0

    this.state.shortage = {
      stage,
      deficit: 0,
      zeroStockNoVote,
      paidPlayerIds: [],
      exemptPlayerIds: [],
      readyPlayerIds: [],
      votes: {},
      crystalOrbPendingIds: [],
      crystalOrbRevealDone: false,
      tieCandidates: [],
      accusedPlayerId: null,
      canSelfSave: false,
    }
    // Auto-mark 0-need players (e.g. survivalist in water, model in food, child in raft) as paid
    for (const p of living) {
      if (this.needForStage(p, stage) === 0) {
        this.state.shortage.paidPlayerIds.push(p.id)
        this.state.shortage.exemptPlayerIds.push(p.id)
      }
    }
    this.recomputeShortageAndAdvance()
  }

  private computeDeficit(ctx: NonNullable<GameState['shortage']>): number {
    const living = this.getLivingPlayers()
    const stock = this.stockForStage(ctx.stage)
    let unpaidNeed = 0
    for (const p of living) {
      if (!ctx.paidPlayerIds.includes(p.id)) {
        unpaidNeed += this.needForStage(p, ctx.stage)
      }
    }
    return Math.max(0, unpaidNeed - stock)
  }

  private recomputeShortageAndAdvance(): void {
    const living = this.getLivingPlayers()
    if (living.length === 0) {
      this.triggerGameOver('all_dead', '生存者がいなくなった…')
      return
    }
    const ctx = this.state.shortage
    if (!ctx) return

    ctx.deficit = this.computeDeficit(ctx)
    if (ctx.deficit === 0) {
      // Consume tonight's rations if water or food stage
      let unpaidTotal = 0
      for (const p of living) {
        if (!ctx.paidPlayerIds.includes(p.id)) {
          unpaidTotal += this.needForStage(p, ctx.stage)
        }
      }
      if (ctx.stage === 'water') {
        this.state.water = Math.max(0, this.state.water - unpaidTotal)
        this.log(`💧 水配給完了（残り水: ${this.state.water}）`, 'info')
        this.beginShortageStage('food')
        return
      }
      if (ctx.stage === 'food') {
        this.state.food = Math.max(0, this.state.food - unpaidTotal)
        this.log(`🐟 食料配給完了（残り食料: ${this.state.food}）`, 'info')
        this.checkEscapeOrNextRound()
        return
      }
      // Escape sub-stage satisfied -> re-check escape conditions!
      this.checkEscapeOrNextRound()
      return
    }

    // Still in deficit -> enter SHORTAGE_PREP so players can play cards, shoot, trade, or proceed to vote
    this.state.phase = 'SHORTAGE_PREP'
    ctx.readyPlayerIds = []
    ctx.votes = {}
    ctx.tieCandidates = []
    ctx.accusedPlayerId = null
  }

  private checkEscapeOrNextRound(): void {
    const living = this.getLivingPlayers()
    if (living.length === 0) {
      this.triggerGameOver('all_dead', '生存者がいなくなった…')
      return
    }
    const needW = living.reduce((s, p) => s + this.needForStage(p, 'escape_water'), 0)
    const needF = living.reduce((s, p) => s + this.needForStage(p, 'escape_food'), 0)
    const needR = living.reduce((s, p) => s + this.needForStage(p, 'escape_raft'), 0)
    const childAlone = living.length === 1 && living[0]!.characterId === 'child'

    if (!childAlone && this.state.water >= needW && this.state.food >= needF && this.state.rafts >= needR) {
      const names = living.map((p) => p.name).join('・')
      this.triggerGameOver('escaped', `${names} がいかだに乗って無人島から生還した！`)
      return
    }

    if (this.state.currentWeather?.isHurricane) {
      if (this.state.water < needW) {
        this.log(`⛈️ 嵐到来！脱出用の水が足りない（必要${needW} / 在庫${this.state.water}）`, 'danger')
        this.beginShortageStage('escape_water')
        return
      }
      if (this.state.food < needF) {
        this.log(`⛈️ 嵐到来！脱出用の食料が足りない（必要${needF} / 在庫${this.state.food}）`, 'danger')
        this.beginShortageStage('escape_food')
        return
      }
      if (this.state.rafts < needR) {
        this.log(`⛈️ 嵐到来！いかだの席が足りない（必要${needR} / 完成${this.state.rafts}）`, 'danger')
        this.beginShortageStage('escape_raft')
        return
      }
      if (childAlone) {
        this.triggerGameOver('hurricane_wiped', '子ども1人だけではいかだを出せず嵐に飲まれた…')
        return
      }
    }

    // Not escaping today -> next round!
    this.startRound(false)
  }

  private confirmShortagePrep(playerId: string): ActionResult {
    const ctx = this.state.shortage
    if (this.state.phase !== 'SHORTAGE_PREP' || !ctx) {
      return { ok: false, error: '不足解決中ではありません' }
    }
    if (!ctx.readyPlayerIds.includes(playerId)) {
      ctx.readyPlayerIds.push(playerId)
    }

    const humanActors = this.getLivingPlayers().filter((p) => !p.isCpu && p.connected)
    // In online mode, host or all humans ready advances; in solo/pass&play, clicking once advances immediately
    const allHumansReady =
      this.state.mode !== 'online' || humanActors.every((p) => ctx.readyPlayerIds.includes(p.id))
    if (!allHumansReady) {
      return { ok: true, sound: 'click' }
    }

    ctx.deficit = this.computeDeficit(ctx)
    if (ctx.deficit === 0) {
      this.recomputeShortageAndAdvance()
      return { ok: true, sound: 'click' }
    }

    if (ctx.zeroStockNoVote) {
      // Stock was 0 at start -> unpaid non-exempt players starve/dehydrate immediately without voting!
      const doomed = this.getLivingPlayers().filter(
        (p) => !ctx.paidPlayerIds.includes(p.id) && !ctx.exemptPlayerIds.includes(p.id)
      )
      for (const d of doomed) {
        this.eliminatePlayer(d, 'shortage', null)
      }
      if (this.getLivingPlayers().length === 0) {
        this.triggerGameOver('all_dead', `在庫ゼロにより全員が倒れた…`)
        return { ok: true, sound: 'lose' }
      }
      this.recomputeShortageAndAdvance()
      return { ok: true, sound: 'alarm' }
    }

    // Transition to VOTING!
    const candidates = this.getEligibleVoteTargets(ctx)
    if (candidates.length === 0) {
      // Safety fallback if everyone left is exempt/captain
      const fallback = this.getLivingPlayers()[0]
      if (fallback) this.eliminatePlayer(fallback, 'shortage', null)
      this.recomputeShortageAndAdvance()
      return { ok: true, sound: 'alarm' }
    }
    const voters = this.getEligibleVoters()
    if (voters.length === 0) {
      // All living players sick -> random candidate dies
      const victim = candidates[Math.floor(this.rand() * candidates.length)]!
      ctx.accusedPlayerId = victim.id
      this.enterLastStand(victim)
      return { ok: true, sound: 'alarm' }
    }

    ctx.votes = {}
    ctx.crystalOrbPendingIds = voters
      .filter((v) => v.alive && this.hasEquipped(v, 'crystal_orb'))
      .map((v) => v.id)
    ctx.crystalOrbRevealDone =
      ctx.crystalOrbPendingIds.length === 0 ||
      ctx.crystalOrbPendingIds.length === voters.length
    this.state.phase = 'VOTING'
    this.log(`⚖️ ${this.stageLabel(ctx.stage)}が${ctx.deficit}不足！追放投票を開始！`, 'danger')
    return { ok: true, sound: 'alarm' }
  }

  public getEligibleVoteTargets(ctx: NonNullable<GameState['shortage']>): PlayerState[] {
    const living = this.getLivingPlayers()
    let candidates = living.filter((p) => !ctx.exemptPlayerIds.includes(p.id))
    if (ctx.stage === 'escape_raft') {
      const nonCaptains = candidates.filter((p) => p.characterId !== 'captain')
      if (nonCaptains.length > 0) candidates = nonCaptains
    }
    return candidates
  }

  public getEligibleVoters(): PlayerState[] {
    return this.state.players.filter((p) => p.alive && !p.sick)
  }

  private castSurvivalVote(playerId: string, targetId: string): ActionResult {
    const ctx = this.state.shortage
    if (this.state.phase !== 'VOTING' || !ctx) {
      return { ok: false, error: '投票フェイズではありません' }
    }
    const voters = this.getEligibleVoters()
    if (!voters.some((v) => v.id === playerId)) {
      return { ok: false, error: '現在は投票権がありません' }
    }
    const candidates = this.getEligibleVoteTargets(ctx)
    if (!candidates.some((c) => c.id === targetId)) {
      return { ok: false, error: 'その相手は投票対象外です' }
    }
    if (playerId === targetId && candidates.length > 1) {
      return { ok: false, error: '自分自身には投票できません' }
    }

    // If crystal orb holder tries to vote early while non-orb voters remain
    const isOrb = ctx.crystalOrbPendingIds.includes(playerId)
    if (isOrb && !ctx.crystalOrbRevealDone) {
      return { ok: false, error: '予見ガラス玉の効果で他の全員の投票後に投票できます' }
    }

    ctx.votes[playerId] = targetId

    // Check if all non-orb voters have voted
    const normalVoters = voters.filter((v) => !ctx.crystalOrbPendingIds.includes(v.id))
    const normalsDone = normalVoters.every((v) => Boolean(ctx.votes[v.id]))
    if (ctx.crystalOrbPendingIds.length > 0 && normalsDone && !ctx.crystalOrbRevealDone) {
      ctx.crystalOrbRevealDone = true
      this.log('🔮 予見ガラス玉の所持者が全員の投票を見てから最後の一票を投じる！', 'warn')
      return { ok: true, sound: 'vote' }
    }

    const allDone = voters.every((v) => Boolean(ctx.votes[v.id]))
    if (!allDone) {
      return { ok: true, sound: 'vote' }
    }

    // Tally votes
    const counts: Record<string, number> = {}
    for (const [vId, tId] of Object.entries(ctx.votes)) {
      const vp = this.getPlayer(vId)
      const weight = vp && vp.alive && this.hasEquipped(vp, 'drift_club') ? 2 : 1
      counts[tId] = (counts[tId] ?? 0) + weight
    }
    const maxV = Math.max(...Object.values(counts))
    const tied = Object.keys(counts).filter((id) => counts[id] === maxV)

    if (tied.length > 1) {
      ctx.tieCandidates = tied
      this.state.phase = 'TIE_BREAK'
      const leader = this.state.players[this.state.leaderIndex]!
      this.log(`⚖️ 投票同数（${maxV}票）！リーダー ${leader.name} が脱落者を決定します！`, 'warn')
      return { ok: true, sound: 'alarm' }
    }

    const accused = this.getPlayer(tied[0]!)!
    this.enterLastStand(accused)
    return { ok: true, sound: 'vote' }
  }

  private resolveSurvivalTieBreak(playerId: string, targetId: string): ActionResult {
    const ctx = this.state.shortage
    const leader = this.state.players[this.state.leaderIndex]!
    if (this.state.phase !== 'TIE_BREAK' || !ctx) {
      return { ok: false, error: '同票裁定中ではありません' }
    }
    if (playerId !== leader.id || !ctx.tieCandidates.includes(targetId)) {
      return { ok: false, error: 'リーダーが候補から選んでください' }
    }
    const accused = this.getPlayer(targetId)!
    this.enterLastStand(accused)
    return { ok: true, sound: 'vote' }
  }

  private enterLastStand(accused: PlayerState): void {
    const ctx = this.state.shortage!
    ctx.accusedPlayerId = accused.id
    ctx.canSelfSave = this.canPlayerSelfSave(accused, ctx.stage)
    this.state.phase = 'LAST_STAND'
    this.log(`🫵 投票の結果、${accused.name} が最多票を集めた！（回避カード・銃撃の猶予）`, 'danger')
  }

  private canPlayerSelfSave(p: PlayerState, stage: ShortageStage): boolean {
    if (stage === 'water' || stage === 'escape_water') {
      if (p.hand.some((c) => ['water_bottle', 'water_tank', 'dirty_water', 'exp_water_refill'].includes(c.cardId))) {
        return true
      }
      if (this.state.water === 0 && p.hand.some((c) => c.cardId === 'fishtank')) return true
    } else if (stage === 'food' || stage === 'escape_food') {
      if (p.hand.some((c) => ['biscuit', 'tuna_can', 'bad_fish', 'exp_food_refill'].includes(c.cardId))) {
        return true
      }
      if (this.state.food === 0 && p.hand.some((c) => c.cardId === 'stray_cat')) return true
      if (p.characterId === 'glutton' && this.totalWood() >= 2) return true
    } else if (stage === 'escape_raft') {
      if (p.hand.some((c) => c.cardId === 'drift_plank')) return true
    }
    if (p.hand.some((c) => c.cardId === 'conch_shell' || c.cardId === 'fruit_basket')) return true
    if (
      this.hasEquipped(p, 'flare_gun') &&
      p.hand.some((c) => ['flare_bullet', 'exp_bullet_refill', 'piercing_bullet'].includes(c.cardId))
    ) {
      return true
    }
    if (this.hasEquipped(p, 'hand_axe') && p.hand.some((c) => c.cardId === 'whetstone')) return true
    return false
  }

  private lastStandForfeit(playerId: string): ActionResult {
    const ctx = this.state.shortage
    if (this.state.phase !== 'LAST_STAND' || !ctx || !ctx.accusedPlayerId) {
      return { ok: false, error: '最終猶予中ではありません' }
    }
    const leader = this.state.players[this.state.leaderIndex]!
    if (playerId !== ctx.accusedPlayerId && playerId !== leader.id) {
      return { ok: false, error: '本人またはリーダーのみ確定できます' }
    }
    const victim = this.getPlayer(ctx.accusedPlayerId)!
    this.eliminatePlayer(victim, 'vote', null)
    this.recomputeShortageAndAdvance()
    return { ok: true, sound: 'lose' }
  }

  private gluttonEatWood(playerId: string): ActionResult {
    const p = this.getPlayer(playerId)
    const ctx = this.state.shortage
    if (!p || !p.alive || p.characterId !== 'glutton' || !ctx) {
      return { ok: false, error: '大食い能力を使用できません' }
    }
    if (ctx.stage !== 'food' && ctx.stage !== 'escape_food') {
      return { ok: false, error: '食料不足のときのみ木材を食べられます' }
    }
    if (this.totalWood() < 2) {
      return { ok: false, error: '木材が2本足りません' }
    }
    this.spendWood(2)
    if (!ctx.paidPlayerIds.includes(p.id)) ctx.paidPlayerIds.push(p.id)
    if (!ctx.exemptPlayerIds.includes(p.id)) ctx.exemptPlayerIds.push(p.id)
    const det = `${p.name}（大食い）が木材2本を食べて食料を確保！`
    this.emitEffect({
      kind: 'ability',
      icon: '🍽️',
      badge: 'キャラ能力',
      title: '大食い',
      detail: det,
      actorId: p.id,
      tone: 'good',
    })
    this.log(`🍽️ ${det}`, 'good')
    this.recomputeShortageAndAdvance()
    return { ok: true, sound: 'click' }
  }

  // ===== Cards & Interruption =====
  private playCard(playerId: string, cardUid: string, targetId?: string, extraArg?: string): ActionResult {
    const p = this.getPlayer(playerId)
    if (!p || !p.alive) return { ok: false, error: '生存者のみカードを使用できます' }
    const idx = p.hand.findIndex((c) => c.uid === cardUid)
    if (idx === -1) return { ok: false, error: 'そのカードを持っていません' }
    const card = p.hand[idx]!
    const def = CARD_BY_ID[card.cardId]
    if (!def) return { ok: false, error: '未知のカードです' }

    const ctx = this.state.shortage
    const inLastStandForMe = this.state.phase === 'LAST_STAND' && ctx?.accusedPlayerId === p.id

    // Sick restriction check
    if (p.sick) {
      const canUseWhileSick =
        def.effectKey === 'cure_sick' ||
        (inLastStandForMe && def.category === 'resource')
      if (!canUseWhileSick) {
        return { ok: false, error: '毒マヒ中は（解毒または自分の生存用資源以外）カードを使えません' }
      }
    }

    if (def.timing === 'passive') {
      return { ok: false, error: 'このカードは撃たれたときに自動で発動します' }
    }

    // Equip permanent card
    if (def.category === 'permanent') {
      p.hand.splice(idx, 1)
      p.equipped.push(card)
      this.syncHandMeta(p)
      this.emitEffect({
        kind: 'equip',
        icon: def.icon,
        badge: '装備',
        title: def.name,
        detail: `${p.name} が「${def.name}」を装備した！`,
        actorId: p.id,
        tone: 'info',
      })
      this.log(`🛠️ ${p.name} が「${def.icon} ${def.name}」を装備した！`, 'info')
      return { ok: true, sound: 'card' }
    }

    // Resource cards
    if (def.category === 'resource') {
      return this.playResourceCard(p, idx, def.id, extraArg === 'personal')
    }

    // Special & useless cards
    let sound: ActionResult['sound'] = 'card'

    switch (def.effectKey) {
      case 'shoot':
      case 'shoot_piercing': {
        if (!this.hasEquipped(p, 'flare_gun')) {
          return { ok: false, error: '「信号拳銃」を装備していないと撃てません！' }
        }
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive || target.id === p.id) {
          return { ok: false, error: '有効な生存者を選んでください' }
        }
        if (!this.canTargetWithGun(p, target)) {
          return { ok: false, error: '護衛（ボディガード）の能力でその相手は撃てません！' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        this.resolveGunshot(p, target, def.effectKey === 'shoot_piercing')
        sound = 'gun'
        if (this.state.shortage) {
          this.recomputeShortageAndAdvance()
        }
        return { ok: true, sound }
      }
      case 'axe_kill': {
        if (!this.hasEquipped(p, 'hand_axe')) {
          return { ok: false, error: '「手斧」を装備していないと使えません' }
        }
        const pIdx = this.state.players.indexOf(p)
        const leftIdx = this.findLivingNeighbor(pIdx, 1)
        const rightIdx = this.findLivingNeighbor(pIdx, -1)
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive || target.id === p.id || (target.id !== this.state.players[leftIdx]!.id && target.id !== this.state.players[rightIdx]!.id)) {
          return { ok: false, error: '両隣の生存者のみ対象にできます' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        const axeIdx = p.equipped.findIndex((c) => c.cardId === 'hand_axe')
        if (axeIdx >= 0) {
          const [axe] = p.equipped.splice(axeIdx, 1)
          this.state.discardPile.push(axe!)
        }
        this.syncHandMeta(p)
        this.emitEffect({
          kind: 'gun',
          icon: '🪓',
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が研いだ手斧で隣人 ${target.name} を排除した！`,
          actorId: p.id,
          targetId: target.id,
          tone: 'danger',
        })
        this.log(`🪨🪓 ${p.name} が砥石で研いだ手斧で隣人 ${target.name} を排除した！`, 'danger')
        this.eliminatePlayer(target, 'shot', p)
        if (this.state.shortage) this.recomputeShortageAndAdvance()
        return { ok: true, sound: 'gun' }
      }
      case 'steal_card': {
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive || target.id === p.id || target.hand.length === 0) {
          return { ok: false, error: '手札を持つ他の生存者を選んでください' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        const stealIdx = Math.floor(this.rand() * target.hand.length)
        const [stolen] = target.hand.splice(stealIdx, 1)
        p.hand.push(stolen!)
        this.syncHandMeta(p)
        this.syncHandMeta(target)
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が ${target.name} から手札を1枚奪った！`,
          actorId: p.id,
          targetId: target.id,
          tone: 'warn',
        })
        this.log(`🌿 ${p.name} がねむりハーブで ${target.name} からカードを1枚奪った！`, 'warn')
        return { ok: true, sound: 'card' }
      }
      case 'cure_sick': {
        const target = targetId ? this.getPlayer(targetId) : p
        if (!target || !target.alive || !target.sick) {
          return { ok: false, error: '毒マヒ中の生存者を選んでください' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        target.sick = false
        target.sickJustAppliedRound = null
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が ${target.name} の毒マヒを治療した！`,
          actorId: p.id,
          targetId: target.id,
          tone: 'good',
        })
        this.log(`💉 ${p.name} が解毒アンプルで ${target.name} の毒マヒを治療した！`, 'good')
        return { ok: true, sound: 'card' }
      }
      case 'cancel_vote': {
        if (!ctx || (this.state.phase !== 'VOTING' && this.state.phase !== 'TIE_BREAK' && this.state.phase !== 'LAST_STAND' && this.state.phase !== 'SHORTAGE_PREP')) {
          return { ok: false, error: '不足・投票のタイミングでのみ使用できます' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        if (ctx.accusedPlayerId) {
          if (!ctx.paidPlayerIds.includes(ctx.accusedPlayerId)) ctx.paidPlayerIds.push(ctx.accusedPlayerId)
          if (!ctx.exemptPlayerIds.includes(ctx.accusedPlayerId)) ctx.exemptPlayerIds.push(ctx.accusedPlayerId)
        } else {
          // Cancel entire shortage round cleanly if played before accused selected
          for (const lp of this.getLivingPlayers()) {
            if (!ctx.paidPlayerIds.includes(lp.id)) ctx.paidPlayerIds.push(lp.id)
          }
        }
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} がほら貝を吹き鳴らし投票を無効化した！`,
          actorId: p.id,
          tone: 'good',
        })
        this.log(`🐚 ${p.name} がほら貝を吹き鳴らし、投票を無効化した！`, 'good')
        this.recomputeShortageAndAdvance()
        return { ok: true, sound: 'alarm' }
      }
      case 'revive': {
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || target.alive) {
          return { ok: false, error: '蘇生する脱落者を選んでください' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        target.alive = true
        target.sick = false
        target.sickJustAppliedRound = null
        target.actionsRemaining = this.state.phase === 'ACTION' ? 1 : 0
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} がワラ人形で ${target.name} を蘇生させた！`,
          actorId: p.id,
          targetId: target.id,
          tone: 'good',
        })
        this.log(`🪆 ${p.name} が禁断のワラ人形で ${target.name} を蘇生させた！`, 'good')
        return { ok: true, sound: 'card' }
      }
      case 'cook_fallen': {
        const dead = this.state.players.filter((pl) => !pl.alive)
        if (dead.length === 0) {
          return { ok: false, error: 'まだ脱落者がいないため使えません' }
        }
        const sumoBonus = dead.some((d) => d.characterId === 'sumo') ? 2 : 0
        const gained = dead.length * 2 + sumoBonus
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        this.addFood(gained)
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} がサバイバル調理鍋で食料 +${gained} を確保！`,
          actorId: p.id,
          tone: 'warn',
        })
        this.log(`🍲 ${p.name} がサバイバル調理鍋で食料 +${gained} を確保した！`, 'warn')
        if (ctx) this.recomputeShortageAndAdvance()
        return { ok: true, sound: 'fish' }
      }
      case 'purify_food': {
        // Consume match + any dirty card in hand if any, or give +1 safe ration / cure sick
        const dirtyIdx = p.hand.findIndex((c) => c.cardId === 'dirty_water' || c.cardId === 'bad_fish')
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        if (dirtyIdx !== -1) {
          const adjustedIdx = dirtyIdx > idx ? dirtyIdx - 1 : dirtyIdx
          const [dirty] = p.hand.splice(adjustedIdx, 1)
          this.state.discardPile.push(dirty!)
          if (dirty!.cardId === 'dirty_water') this.addWater(1)
          else this.addFood(1)
          this.log(`🔥 ${p.name} が防水マッチで汚染食料を浄化し安全に+1確保！`, 'good')
        } else {
          this.log(`🔥 ${p.name} が防水マッチを焚いて仲間を温めた（食料+1相当の士気）！`, 'info')
          this.addFood(1)
        }
        this.syncHandMeta(p)
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が防水マッチを灯して安全資源+1！`,
          actorId: p.id,
          tone: 'good',
        })
        if (ctx) this.recomputeShortageAndAdvance()
        return { ok: true, sound: 'card' }
      }
      case 'extra_action': {
        if (this.state.phase !== 'ACTION') {
          return { ok: false, error: '行動フェイズ中のみ使えます' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        p.actionsRemaining += 1
        this.state.currentActorIndex = this.state.players.indexOf(p)
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が追加行動権+1を獲得！`,
          actorId: p.id,
          tone: 'good',
        })
        this.log(`☕ ${p.name} が濃いエスプレッソを飲み、追加行動権+1を得た！`, 'good')
        return { ok: true, sound: 'card' }
      }
      case 'peek_hand': {
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive || target.id === p.id) {
          return { ok: false, error: '覗く相手を選んでください' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        if (!target.peekedCardsByViewer) target.peekedCardsByViewer = {}
        target.peekedCardsByViewer[p.id] = [...target.hand]
        this.state.pendingPeekModal = {
          viewerId: p.id,
          targetName: target.name,
          cards: [...target.hand],
        }
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が ${target.name} の手札を覗き見た！`,
          actorId: p.id,
          targetId: target.id,
          tone: 'warn',
        })
        this.log(`🔭 ${p.name} が双眼鏡で ${target.name} の手札を覗き見た！`, 'warn')
        return { ok: true, sound: 'card' }
      }
      case 'set_leader': {
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive) {
          return { ok: false, error: 'リーダーにする生存者を選んでください' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        this.state.leaderIndex = this.state.players.indexOf(target)
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `リーダーが ${target.name} に交代した！`,
          actorId: p.id,
          targetId: target.id,
          tone: 'warn',
        })
        this.log(`⏰ 目覚まし時計が鳴り、リーダーが ${target.name} に交代した！`, 'warn')
        return { ok: true, sound: 'alarm' }
      }
      case 'metal_detect': {
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        const metalIds = new Set([
          'flare_gun', 'flare_bullet', 'exp_bullet_refill', 'piercing_bullet',
          'tin_shield', 'concave_plate', 'hand_axe', 'tin_bucket', 'stun_rod', 'rusty_keys',
        ])
        const kept: string[] = []
        for (let i = 0; i < 4; i++) {
          const top = this.drawWreckageCard()
          if (!top) break
          if (metalIds.has(top.cardId)) {
            p.hand.push(top)
            kept.push(CARD_BY_ID[top.cardId]?.name ?? top.cardId)
          } else {
            this.state.discardPile.push(top)
          }
        }
        this.syncHandMeta(p)
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が金属探知機を使用！（${kept.length > 0 ? `${kept.length}枚回収` : '反応なし'}）`,
          actorId: p.id,
          tone: kept.length > 0 ? 'good' : 'info',
        })
        this.log(`📡 ${p.name} が金属探知機を使用！${kept.length > 0 ? kept.join('・') + ' を発見！' : '反応なし…'}`, 'info')
        return { ok: true, sound: 'card' }
      }
      case 'force_wood': {
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive || target.id === p.id) {
          return { ok: false, error: '対象を選んでください' }
        }
        const nBalls = Math.max(1, Math.min(5, Number(extraArg) || 2))
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        const balls = this.drawBalls(nBalls)
        const bitten = balls.some((b) => b.color === 'black')
        const safe = this.hasEquipped(target, 'hand_axe') ? 2 : 1
        const gained = bitten ? safe : safe + nBalls
        this.addWood(gained)
        if (bitten) this.applySick(target)
        this.state.lastBallDraw = {
          playerId: target.id,
          playerName: target.name,
          kind: 'wood',
          balls: balls.map((b) => ({ color: b.color, fish: b.fish })),
          gained,
          bitten,
          timestamp: Date.now(),
        }
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が ${target.name} に${nBalls}玉伐採を強要！${bitten ? '毒マヒ！' : `木材+${gained}`}`,
          actorId: p.id,
          targetId: target.id,
          tone: bitten ? 'danger' : 'warn',
        })
        this.log(
          `🪢 ${p.name} が督戦ムチで ${target.name} に${nBalls}玉伐採を強要！${bitten ? '毒ヘビに噛まれた！' : `木材+${gained}！`}`,
          bitten ? 'danger' : 'info'
        )
        return { ok: true, sound: bitten ? 'snake' : 'wood' }
      }
      case 'rain_0_to_1': {
        if (!this.state.currentWeather || this.state.currentWeather.rain !== 0) {
          return { ok: false, error: '雨量0の快晴の日のみ使えます' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        this.state.roundMods.rainBonusFromDance += 1
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が雨乞いセットを使い、今日の雨量が+1！`,
          actorId: p.id,
          tone: 'good',
        })
        this.log(`🌧️ ${p.name} が雨乞いセットを使い、今日の雨量が1になった！`, 'good')
        return { ok: true, sound: 'water' }
      }
      case 'rum_rotate': {
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        const living = this.getLivingPlayers()
        const gifts: Array<{ to: PlayerState; card: CardInstance }> = []
        for (let i = 0; i < living.length; i++) {
          const giver = living[i]!
          if (giver.hand.length === 0) continue
          const rIdx = Math.floor(this.rand() * giver.hand.length)
          const [gCard] = giver.hand.splice(rIdx, 1)
          const receiver = living[(i + 1) % living.length]!
          gifts.push({ to: receiver, card: gCard! })
        }
        for (const g of gifts) g.to.hand.push(g.card)
        for (const lp of living) this.syncHandMeta(lp)
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} がラム酒を振る舞い全員が手札を1枚隣へ渡した！`,
          actorId: p.id,
          tone: 'warn',
        })
        this.log(`🍾 ${p.name} が古びたラム酒を振る舞い、全員が手札を1枚隣へ渡した！`, 'warn')
        return { ok: true, sound: 'card' }
      }
      case 'steal_permanent': {
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive || target.id === p.id || target.equipped.length === 0) {
          return { ok: false, error: '永続装備を持つ他の生存者を選んでください' }
        }
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        const eqIdx = extraArg
          ? Math.max(0, target.equipped.findIndex((c) => c.uid === extraArg))
          : 0
        const [stolenEq] = target.equipped.splice(eqIdx, 1)
        p.equipped.push(stolenEq!)
        this.syncHandMeta(p)
        const eqName = CARD_BY_ID[stolenEq!.cardId]?.name ?? '装備'
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が ${target.name} の「${eqName}」を奪った！`,
          actorId: p.id,
          targetId: target.id,
          tone: 'danger',
        })
        this.log(`🔋 ${p.name} がスタンロッドで ${target.name} の「${eqName}」を奪った！`, 'danger')
        return { ok: true, sound: 'card' }
      }
      default: {
        // Useless card played as bluff / joke
        p.hand.splice(idx, 1)
        this.state.discardPile.push(card)
        this.syncHandMeta(p)
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が取り出した…何も起きなかった！`,
          actorId: p.id,
          tone: 'info',
        })
        this.log(`🃏 ${p.name} は「${def.icon} ${def.name}」を出した…が、特に何も起きなかった！`, 'info')
        return { ok: true, sound: 'click' }
      }
    }
  }

  private playResourceCard(p: PlayerState, idx: number, cardId: string, personalHint: boolean): ActionResult {
    const def = CARD_BY_ID[cardId]!
    const ctx = this.state.shortage
    const isAccusedInLastStand = this.state.phase === 'LAST_STAND' && ctx?.accusedPlayerId === p.id

    if (def.effectKey === 'fruit_basket') {
      if (!ctx || (ctx.stage !== 'water' && ctx.stage !== 'food')) {
        return { ok: false, error: '南国フルーツ盛りは通常の水・食料不足時のみ使えます（脱出用不可）' }
      }
      p.hand.splice(idx, 1)
      this.state.discardPile.push({ uid: this.nextUid('d'), cardId })
      this.syncHandMeta(p)
      if (ctx.stage === 'water') this.state.water = 0
      else this.state.food = 0
      for (const lp of this.getLivingPlayers()) {
        if (!ctx.paidPlayerIds.includes(lp.id)) ctx.paidPlayerIds.push(lp.id)
        if (!ctx.exemptPlayerIds.includes(lp.id)) ctx.exemptPlayerIds.push(lp.id)
      }
      this.emitEffect({
        kind: 'card',
        icon: '🍍',
        badge: '漂着品',
        title: def.name,
        detail: `${p.name} が南国フルーツ盛りを差し出し不足投票を全員回避！`,
        actorId: p.id,
        tone: 'good',
      })
      this.log(`🍍 ${p.name} が南国フルーツ盛りを差し出し、全員が不足から救われた！`, 'good')
      this.recomputeShortageAndAdvance()
      return { ok: true, sound: 'card' }
    }

    if (def.effectKey === 'water_if_zero' && this.state.water !== 0) {
      return { ok: false, error: '金魚鉢は共有の水が0のときのみ使えます' }
    }
    if (def.effectKey === 'food_if_zero_2' && this.state.food !== 0) {
      return { ok: false, error: '迷い猫は共有の食料が0のときのみ使えます' }
    }
    if (def.effectKey === 'water2_to_food2' && this.state.water < 2) {
      return { ok: false, error: 'カップ麺には共有の水が2必要です' }
    }

    const [removed] = p.hand.splice(idx, 1)
    this.state.discardPile.push(removed!)
    this.syncHandMeta(p)

    // Check if waterproof match is held in hand when playing dirty water/fish
    let sickPrevented = false
    if (def.causesSick) {
      const mIdx = p.hand.findIndex((c) => c.cardId === 'waterproof_match')
      if (mIdx >= 0) {
        const [mCard] = p.hand.splice(mIdx, 1)
        this.state.discardPile.push(mCard!)
        this.syncHandMeta(p)
        sickPrevented = true
        this.log(`🔥 防水マッチで ${def.name} を煮沸無害化した！`, 'good')
      }
    }

    if (def.effectKey === 'water2_to_food2') {
      this.state.water -= 2
      this.addFood(2)
      this.log(`🍜 ${p.name} がカップ麺で 水2 → 食料+2 に変換！`, 'info')
      if (ctx) this.recomputeShortageAndAdvance()
      return { ok: true, sound: 'fish' }
    }

    // Personal save during LAST_STAND or ZERO_STOCK
    const matchesWater = (def.waterDelta ?? 0) > 0
    const matchesFood = (def.foodDelta ?? 0) > 0
    const matchesRaft = (def.raftDelta ?? 0) > 0

    if (
      ctx &&
      (isAccusedInLastStand || (personalHint && ctx.zeroStockNoVote)) &&
      ((matchesWater && (ctx.stage === 'water' || ctx.stage === 'escape_water')) ||
        (matchesFood && (ctx.stage === 'food' || ctx.stage === 'escape_food')) ||
        (matchesRaft && ctx.stage === 'escape_raft'))
    ) {
      if (!ctx.paidPlayerIds.includes(p.id)) ctx.paidPlayerIds.push(p.id)
      if (!ctx.exemptPlayerIds.includes(p.id)) ctx.exemptPlayerIds.push(p.id)
      // If card yields > 1 (e.g. water_tank +2 or tuna_can +3), surplus goes to shared pool!
      if (matchesWater && (def.waterDelta ?? 0) > 1) this.addWater((def.waterDelta ?? 1) - 1)
      if (matchesFood && (def.foodDelta ?? 0) > 1) this.addFood((def.foodDelta ?? 1) - 1)
      if (def.causesSick && !sickPrevented) this.applySick(p)
      if (def.id === 'drift_plank') {
        this.emitEffect({
          kind: 'card',
          icon: def.icon,
          badge: '漂着品',
          title: def.name,
          detail: `${p.name} が流木パネルでいかだ席を確保！`,
          actorId: p.id,
          tone: 'good',
        })
      }
      this.log(`🛡️ ${p.name} が「${def.icon} ${def.name}」で自分を守り切った！`, 'good')
      this.recomputeShortageAndAdvance()
      return { ok: true, sound: 'card' }
    }

    // Otherwise add to shared reserves!
    if (def.waterDelta) this.addWater(def.waterDelta)
    if (def.foodDelta) this.addFood(def.foodDelta)
    if (def.woodDelta) this.addWood(def.woodDelta)
    if (def.raftDelta) this.state.rafts += def.raftDelta
    if (def.causesSick && !sickPrevented) {
      // Applying dirty item to group in shortage prep: actor drinks/eats tainted share if accused, or makes actor sick
      this.applySick(p)
    }

    if (def.id === 'drift_plank') {
      this.emitEffect({
        kind: 'card',
        icon: def.icon,
        badge: '漂着品',
        title: def.name,
        detail: `${p.name} が流木パネルでいかだ +1 完成！`,
        actorId: p.id,
        tone: 'good',
      })
    }
    this.log(`✨ ${p.name} が「${def.icon} ${def.name}」をみんなのために使った！`, 'good')
    if (ctx) {
      this.recomputeShortageAndAdvance()
    }
    return { ok: true, sound: matchesWater ? 'water' : matchesFood ? 'fish' : 'raft' }
  }

  public canTargetWithGun(shooter: PlayerState, target: PlayerState): boolean {
    if (!target.alive || target.id === shooter.id) return false
    const bgIdx = this.state.players.findIndex((p) => p.alive && p.characterId === 'bodyguard')
    if (bgIdx !== -1 && this.state.players[bgIdx]!.id !== shooter.id) {
      const leftIdx = this.findLivingNeighbor(bgIdx, 1)
      const rightIdx = this.findLivingNeighbor(bgIdx, -1)
      if (target.id === this.state.players[leftIdx]!.id || target.id === this.state.players[rightIdx]!.id) {
        return false
      }
    }
    return true
  }

  private resolveGunshot(shooter: PlayerState, target: PlayerState, isPiercing: boolean): void {
    // Bulletproof vest blocks gunshot unconditionally (unless? rule says cannot be killed by gunshot)
    if (target.hasBulletproofVest) {
      this.emitEffect({
        kind: 'shield',
        icon: '🦺',
        badge: '防御',
        title: '防弾ベスト',
        detail: `${target.name} の防弾ベストが ${shooter.name} の銃弾を弾き返した！`,
        actorId: shooter.id,
        targetId: target.id,
        tone: 'warn',
      })
      this.log(`🦺 ${shooter.name} が ${target.name} を撃ったが防弾ベストが弾き返した！`, 'warn')
      return
    }
    if (!isPiercing) {
      // Check concave plate first (ricochets to living left neighbor!)
      const plateIdx = target.hand.findIndex((c) => c.cardId === 'concave_plate')
      if (plateIdx >= 0) {
        const [plate] = target.hand.splice(plateIdx, 1)
        this.state.discardPile.push(plate!)
        this.syncHandMeta(target)
        const leftIdx = this.findLivingNeighbor(this.state.players.indexOf(target), 1)
        const ricochetTarget = this.state.players[leftIdx]!
        const det = `${target.name} の曲面鉄板が弾丸を跳ね返し、左隣の ${ricochetTarget.name} に命中！`
        this.emitEffect({
          kind: 'shield',
          icon: '🪩',
          badge: '跳弾防御',
          title: '曲面鉄板',
          detail: det,
          actorId: target.id,
          targetId: ricochetTarget.id,
          tone: 'danger',
        })
        this.log(`🪩 ${det}`, 'danger')
        if (ricochetTarget.id !== target.id && !ricochetTarget.hasBulletproofVest) {
          this.eliminatePlayer(ricochetTarget, 'shot', shooter)
        }
        return
      }
      // Check tin shield
      const shieldIdx = target.hand.findIndex((c) => c.cardId === 'tin_shield')
      if (shieldIdx >= 0) {
        const [shield] = target.hand.splice(shieldIdx, 1)
        this.state.discardPile.push(shield!)
        this.syncHandMeta(target)
        this.emitEffect({
          kind: 'shield',
          icon: '🛡️',
          badge: '防御',
          title: 'トタンの盾',
          detail: `${shooter.name} の銃撃を ${target.name} が「トタンの盾」で防いだ！`,
          actorId: shooter.id,
          targetId: target.id,
          tone: 'warn',
        })
        this.log(`🛡️ ${shooter.name} の銃撃を ${target.name} が「トタンの盾」で防いだ！`, 'warn')
        return
      }
    }

    this.emitEffect({
      kind: 'gun',
      icon: isPiercing ? '⚡' : '💥',
      badge: isPiercing ? '徹甲弾' : '信号拳銃',
      title: isPiercing ? '徹甲信号弾' : '狙撃',
      detail: `${shooter.name} が ${target.name} を撃ち抜いた！`,
      actorId: shooter.id,
      targetId: target.id,
      tone: 'danger',
    })
    this.log(`💥 ${shooter.name} が信号拳銃で ${target.name} を撃ち抜いた！`, 'danger')
    this.eliminatePlayer(target, 'shot', shooter)
  }

  private eliminatePlayer(victim: PlayerState, cause: 'vote' | 'shot' | 'shortage', killer: PlayerState | null): void {
    if (!victim.alive) return
    victim.alive = false
    victim.actionsRemaining = 0

    const vIdx = this.state.players.indexOf(victim)

    // Handle equipment: Gun (and Duck Float!) returns to hand to be distributed/looted; other equipment discarded
    const keptEquip: CardInstance[] = []
    for (const eq of victim.equipped) {
      if (eq.cardId === 'flare_gun' || eq.cardId === 'duck_float') {
        keptEquip.push(eq)
      } else {
        this.state.discardPile.push(eq)
      }
    }
    victim.equipped = []

    // Stubborn loses all cards on death
    if (victim.characterId === 'stubborn') {
      this.state.discardPile.push(...victim.hand, ...keptEquip)
      victim.hand = []
      this.syncHandMeta(victim)
      this.log(`😤 頑固者の ${victim.name} が倒れ、手札はすべて失われた。`, 'warn')
    } else {
      const pool = this.shuffle([...victim.hand, ...keptEquip])
      victim.hand = []
      this.syncHandMeta(victim)

      // Scavenger priority: takes 1 card first before anyone else!
      const scavenger = this.getLivingPlayers().find((p) => p.characterId === 'scavenger' && p.id !== victim.id)
      if (scavenger && pool.length > 0) {
        const c = pool.shift()!
        scavenger.hand.push(c)
        this.syncHandMeta(scavenger)
        this.emitEffect({
          kind: 'ability',
          icon: '🪶',
          badge: 'キャラ能力',
          title: '拾い屋',
          detail: `${scavenger.name}（拾い屋）が ${victim.name} から1枚先行回収！`,
          actorId: scavenger.id,
          targetId: victim.id,
          tone: 'info',
        })
        this.log(`🪶 拾い屋の ${scavenger.name} が真っ先に1枚回収した。`, 'info')
      }

      if (cause === 'shot' && killer && killer.alive) {
        killer.hand.push(...pool)
        this.syncHandMeta(killer)
        if (pool.length > 0) {
          this.log(`💰 ${killer.name} が ${victim.name} のカード${pool.length}枚をすべて奪った！`, 'warn')
        }
      } else if (pool.length > 0) {
        // Distribute alternately to living left & right neighbors
        const livingCount = this.getLivingPlayers().length
        if (livingCount > 0) {
          const leftIdx = this.findLivingNeighbor(vIdx, 1)
          const rightIdx = this.findLivingNeighbor(vIdx, -1)
          const left = this.state.players[leftIdx]!
          const right = this.state.players[rightIdx]!
          pool.forEach((c, i) => {
            const receiver = i % 2 === 0 ? left : right
            receiver.hand.push(c)
          })
          this.syncHandMeta(left)
          this.syncHandMeta(right)
        } else {
          this.state.discardPile.push(...pool)
        }
      }
    }

    // If victim was leader, immediately pass leader to right living neighbor!
    if (this.state.leaderIndex === vIdx && this.getLivingPlayers().length > 0) {
      this.state.leaderIndex = this.findLivingNeighbor(vIdx, -1)
      this.log(`👑 リーダーが ${this.state.players[this.state.leaderIndex]!.name} に移った。`, 'info')
    }

    if (this.state.shortage) {
      const ctx = this.state.shortage
      ctx.accusedPlayerId = null
      ctx.tieCandidates = []
    }

    if (this.state.phase === 'ACTION') {
      if (this.getLivingPlayers().length === 0) {
        this.triggerGameOver('all_dead', '島に生存者がいなくなった…')
      } else {
        this.advanceActorIfDoneOrSick()
      }
    }
  }

  private offerTrade(fromId: string, toId: string, cardUid: string): ActionResult {
    const from = this.getPlayer(fromId)
    const to = this.getPlayer(toId)
    if (!from || !to || !from.alive || !to.alive || from.id === to.id) {
      return { ok: false, error: '有効な相手を選んでください' }
    }
    const card = from.hand.find((c) => c.uid === cardUid)
    if (!card) return { ok: false, error: 'そのカードを持っていません' }
    if (from.sick) return { ok: false, error: '毒マヒ中は譲渡・交換できません' }

    // Direct gift (no return required, or recipient can ignore; wait: rulebook says cards can be freely given OR traded! Let's make direct gift instant or prompt? Wait: for CPU & smooth play, if `to.isCpu`, CPU either accepts gift immediately OR swaps if we want; actually let's support instant gift via OFFER_TRADE when `toId` is chosen: wait - giving a card directly vs trading: let's add a direct gift!)
    // Actually if `to` has 0 cards, direct gift! Even better: let's make OFFER_TRADE transfer card if it's a gift OR create pendingTrade for mutual swap!
    // Wait: to keep UI super intuitive: `OFFER_TRADE` gives 1 card to `to` immediately? Or if `to` is human in online/pass&play, creates pendingTrade? Let's make `OFFER_TRADE` immediately give the card to `to` (just like Hellapagos rulebook: "You may give them to other players / trade at any time"!), which works instantaneously for saving someone in LAST_STAND too!
    const idx = from.hand.findIndex((c) => c.uid === cardUid)
    from.hand.splice(idx, 1)
    to.hand.push(card)
    this.syncHandMeta(from)
    this.syncHandMeta(to)
    this.log(`🤝 ${from.name} が ${to.name} に手札を1枚渡した。`, 'info')
    return { ok: true, sound: 'card' }
  }

  private respondTrade(_playerId: string, tradeId: string, _accept: boolean): ActionResult {
    this.state.pendingTrades = this.state.pendingTrades.filter((t) => t.id !== tradeId)
    return { ok: true }
  }

  private useCharacterAbility(playerId: string, targetId?: string, targetId2?: string, arg?: string): ActionResult {
    const p = this.getPlayer(playerId)
    if (!p || !p.alive || !p.characterId || p.sick) {
      return { ok: false, error: 'キャラクター能力を使えません' }
    }
    const char = CHAR_BY_ID[p.characterId]
    if (!char) return { ok: false, error: '無効なキャラクターです' }
    if (char.oncePerGame && p.characterUsedOnce) {
      return { ok: false, error: 'この能力は1ゲームに1回しか使えません' }
    }

    switch (p.characterId) {
      case 'salesperson': {
        if (p.salespersonUsedThisRound) return { ok: false, error: 'このラウンドでは既に使用しました' }
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive || target.id === p.id || target.hand.length === 0 || p.hand.length === 0) {
          return { ok: false, error: 'お互い手札がある相手を選んでください' }
        }
        const i1 = Math.floor(this.rand() * p.hand.length)
        const i2 = Math.floor(this.rand() * target.hand.length)
        const [c1] = p.hand.splice(i1, 1)
        const [c2] = target.hand.splice(i2, 1)
        p.hand.push(c2!)
        target.hand.push(c1!)
        p.salespersonUsedThisRound = true
        this.syncHandMeta(p)
        this.syncHandMeta(target)
        this.emitEffect({
          kind: 'ability',
          icon: char.icon,
          badge: 'キャラ能力',
          title: char.name,
          detail: `${p.name}（${char.name}）が ${target.name} と手札を1枚交換！`,
          actorId: p.id,
          targetId: target.id,
          tone: 'info',
        })
        this.log(`🧳 ${p.name}（行商人）が ${target.name} と手札を1枚トレードした！`, 'info')
        return { ok: true, sound: 'card' }
      }
      case 'magician': {
        if (p.hand.length < 2) return { ok: false, error: '手札が2枚以上必要です' }
        for (let i = 0; i < 2; i++) {
          const c = p.hand.pop()!
          this.state.discardPile.push(c)
        }
        this.syncHandMeta(p)
        p.characterUsedOnce = true
        if (arg === 'water') this.addWater(2)
        else if (arg === 'wood') this.addWood(2)
        else this.addFood(2)
        const gainStr = arg === 'water' ? '水+2' : arg === 'wood' ? '木材+2' : '食料+2'
        this.emitEffect({
          kind: 'ability',
          icon: char.icon,
          badge: 'キャラ能力',
          title: char.name,
          detail: `${p.name}（${char.name}）がカード2枚を ${gainStr} に変換！`,
          actorId: p.id,
          tone: 'good',
        })
        this.log(`🎩 ${p.name}（手品師）がカード2枚を${gainStr}に変えた！`, 'good')
        if (this.state.shortage) this.recomputeShortageAndAdvance()
        return { ok: true, sound: 'card' }
      }
      case 'hypnotist': {
        const t1 = targetId ? this.getPlayer(targetId) : undefined
        const t2 = targetId2 ? this.getPlayer(targetId2) : undefined
        if (!t1 || !t2 || !t1.alive || !t2.alive || t1.id === p.id || t2.id === p.id || t1.id === t2.id) {
          return { ok: false, error: '自分以外の2人を選んでください' }
        }
        const tmp = t1.characterId
        t1.characterId = t2.characterId
        t2.characterId = tmp
        p.characterUsedOnce = true
        this.emitEffect({
          kind: 'ability',
          icon: char.icon,
          badge: 'キャラ能力',
          title: char.name,
          detail: `${p.name}（${char.name}）が ${t1.name} と ${t2.name} の能力を入替！`,
          actorId: p.id,
          targetId: t1.id,
          tone: 'warn',
        })
        this.log(`🌀 ${p.name}（催眠師）が ${t1.name} と ${t2.name} の役割を入れ替えた！`, 'warn')
        return { ok: true, sound: 'card' }
      }
      case 'naturist': {
        const target = targetId ? this.getPlayer(targetId) : undefined
        if (!target || !target.alive || target.id === p.id) {
          return { ok: false, error: '対象を選んでください' }
        }
        p.characterUsedOnce = true
        if (target.hand.some((c) => c.cardId === 'holey_trunks')) {
          this.emitEffect({
            kind: 'ability',
            icon: char.icon,
            badge: 'キャラ能力',
            title: char.name,
            detail: `${target.name} が「穴あき海パン」で強制公開を阻止！`,
            actorId: p.id,
            targetId: target.id,
            tone: 'info',
          })
          this.log(`🌴 ${p.name} の強制公開を ${target.name} が「穴あき海パン」で阻止した！`, 'info')
        } else {
          target.handRevealedToAll = true
          this.emitEffect({
            kind: 'ability',
            icon: char.icon,
            badge: 'キャラ能力',
            title: char.name,
            detail: `${p.name}（${char.name}）が ${target.name} の手札を全員へ公開！`,
            actorId: p.id,
            targetId: target.id,
            tone: 'warn',
          })
          this.log(`🌴 ${p.name}（開放主義者）の能力で ${target.name} の手札が全員に公開された！`, 'warn')
        }
        return { ok: true, sound: 'card' }
      }
      case 'time_traveler': {
        const valid = this.state.discardPile.filter((c) => c.cardId !== 'fruit_basket')
        if (valid.length === 0) return { ok: false, error: '捨て札に回収できるカードがありません' }
        const chosen = valid[valid.length - 1]!
        const dIdx = this.state.discardPile.indexOf(chosen)
        this.state.discardPile.splice(dIdx, 1)
        p.hand.push(chosen)
        this.syncHandMeta(p)
        p.characterUsedOnce = true
        this.emitEffect({
          kind: 'ability',
          icon: char.icon,
          badge: 'キャラ能力',
          title: char.name,
          detail: `${p.name}（${char.name}）が捨て札から1枚回収した！`,
          actorId: p.id,
          tone: 'good',
        })
        this.log(`⏳ ${p.name}（時渡り）が捨て札からカードを1枚手札に戻した！`, 'good')
        return { ok: true, sound: 'card' }
      }
      default:
        return { ok: false, error: 'このキャラクターは常時発動（パッシブ）能力です' }
    }
  }

  private triggerGameOver(outcome: 'escaped' | 'all_dead' | 'hurricane_wiped', reason: string): void {
    if (this.state.phase === 'GAME_OVER') return
    this.state.phase = 'GAME_OVER'
    const survivors = outcome === 'escaped' ? this.getLivingPlayers() : []
    const survivorIds = survivors.map((p) => p.id)
    const totalStart = this.state.players.length
    const scores: Record<string, number> = {}

    for (const p of this.state.players) {
      let pts = 0
      if (outcome === 'escaped' && p.alive) {
        pts =
          this.state.options.tournamentMode === 'cooperative'
            ? survivors.length
            : Math.max(1, totalStart - survivors.length + 1)
      }
      p.score += pts
      scores[p.id] = pts
    }

    this.state.gameOver = {
      outcome,
      survivorIds,
      roundsSurvived: this.state.round,
      scores,
      reason,
    }
    this.log(reason, outcome === 'escaped' ? 'good' : 'danger')
  }

  // ===== Privacy-Sanitized Snapshot for Client Transmission =====
  public getViewForPlayer(viewerId: string): GameState {
    const isGameOver = this.state.phase === 'GAME_OVER'
    const knownEnemyHands: Record<string, CardInstance[]> = {}

    const sanitizedPlayers: PlayerState[] = this.state.players.map((p) => {
      const canSeeHand =
        isGameOver ||
        p.id === viewerId ||
        p.handRevealedToAll

      if (!canSeeHand && p.peekedCardsByViewer?.[viewerId]) {
        knownEnemyHands[p.id] = p.peekedCardsByViewer[viewerId]!.map((c) => ({ ...c }))
      }

      return {
        ...p,
        hand: canSeeHand ? p.hand.map((c) => ({ ...c })) : [],
        handCount: p.hand.length,
        equipped: p.equipped.map((c) => ({ ...c })),
        peekedCardsByViewer: undefined,
      }
    })

    // Hide future weather deck & wreckage deck contents!
    const safeWeatherDeck: WeatherCardState[] = this.state.weatherDeck.map((_, idx) => ({
      id: `hidden_${idx}`,
      rain: 0,
      isHurricane: false,
      label: '?',
    }))
    const safeWreckageDeck: CardInstance[] = this.state.wreckageDeck.map((_, idx) => ({
      uid: `hidden_${idx}`,
      cardId: 'hidden',
    }))

    // Hide normal votes until reveal if crystal orb pending
    let safeShortage = this.state.shortage ? { ...this.state.shortage } : null
    if (safeShortage && this.state.phase === 'VOTING') {
      const maskedVotes: Record<string, string> = {}
      for (const [k, v] of Object.entries(safeShortage.votes)) {
        if (k === viewerId || safeShortage.crystalOrbRevealDone) {
          maskedVotes[k] = v
        } else {
          maskedVotes[k] = '__voted__'
        }
      }
      safeShortage.votes = maskedVotes
    }

    const leaderId = this.state.players[this.state.leaderIndex]?.id
    return {
      ...this.state,
      players: sanitizedPlayers,
      weatherDeck: safeWeatherDeck,
      wreckageDeck: safeWreckageDeck,
      shortage: safeShortage,
      roundMods: {
        ...this.state.roundMods,
        nextWeatherPeekedByLeader:
          viewerId === leaderId ? this.state.roundMods.nextWeatherPeekedByLeader : null,
      },
      viewerId,
      knownEnemyHands,
      pendingPeekModal:
        this.state.pendingPeekModal &&
        this.state.phase !== 'GAME_OVER' &&
        (!this.state.pendingPeekModal.viewerId || this.state.pendingPeekModal.viewerId === viewerId)
          ? this.state.pendingPeekModal
          : null,
    }
  }
}

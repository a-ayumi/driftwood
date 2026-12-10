import { GAME_SPEED_SPECS } from '../data/constants'
import { CpuBrain } from '../game/cpu'
import { GameEngine } from '../game/engine'
import type { ClientIntent, GameMode, GameOptions, GameState } from '../game/types'
import {
  generateRoomCode,
  sanitizePlayerName,
  type NetMessage,
  type RoomTransport,
  type TransportStatus,
} from './transport'

export interface SessionListener {
  onState: (view: GameState, sound?: string) => void
  onError: (msg: string) => void
  onStatus?: (status: TransportStatus) => void
}

export class HostSession {
  public readonly engine: GameEngine
  public readonly cpu = new CpuBrain()
  public readonly hostId: string
  public readonly transport: RoomTransport | null
  private readonly guestPeerIds = new Map<string, string>() // senderId -> peerId
  private readonly listener: SessionListener
  private cpuTimer: number | null = null
  private lastScheduledEffectId: string | null = null

  constructor(params: {
    mode: GameMode
    hostId: string
    hostName: string
    hostAvatarId?: number
    roomCode?: string
    options?: Partial<GameOptions>
    transport: RoomTransport | null
    listener: SessionListener
  }) {
    this.hostId = params.hostId
    this.transport = params.transport
    this.listener = params.listener
    const code = params.roomCode ?? generateRoomCode()
    this.engine = new GameEngine({
      roomCode: code,
      mode: params.mode,
      hostId: params.hostId,
      hostName: sanitizePlayerName(params.hostName),
      hostAvatarId: params.hostAvatarId,
      options: params.options,
    })

    if (this.transport) {
      this.transport.onMessage((fromPeerId, msg) => this.handleNetMessage(fromPeerId, msg))
      this.transport.onStatusChange((st) => this.listener.onStatus?.(st))
    }
  }

  public async openRoom(): Promise<string> {
    if (this.transport) {
      await this.transport.createRoom(this.engine.state.roomCode)
    }
    this.emitAll(undefined)
    return this.engine.state.roomCode
  }

  private handleNetMessage(fromPeerId: string, msg: NetMessage): void {
    if (msg.type === 'HELLO') {
      const cleanName = sanitizePlayerName(msg.name)
      const res = this.engine.addHumanPlayer(msg.senderId, cleanName, msg.avatarId)
      if (!res.ok) {
        this.transport?.sendToGuest(fromPeerId, {
          type: 'ERROR',
          message: res.error ?? '参加できませんでした',
        })
        return
      }
      this.guestPeerIds.set(msg.senderId, msg.senderId)
      this.transport?.sendToGuest(msg.senderId, {
        type: 'WELCOME',
        playerId: msg.senderId,
        state: this.engine.getViewForPlayer(msg.senderId),
      })
      this.emitAll(res.sound)
      return
    }

    if (msg.type === 'INTENT') {
      // Only host can START_GAME, UPDATE_OPTIONS, ADD_CPU, REMOVE_PLAYER, RESTART_MATCH, SET_GAME_SPEED
      const hostOnly = new Set<ClientIntent['type']>([
        'START_GAME',
        'UPDATE_OPTIONS',
        'ADD_CPU',
        'REMOVE_PLAYER',
        'RESTART_MATCH',
        'SET_GAME_SPEED',
      ])
      if (hostOnly.has(msg.intent.type) && msg.senderId !== this.hostId) {
        this.transport?.sendToGuest(fromPeerId, {
          type: 'ERROR',
          message: 'ルーム設定はホストのみ変更できます',
        })
        return
      }
      this.submitIntent(msg.senderId, msg.intent, fromPeerId)
    }
  }

  public submitIntent(actorId: string, intent: ClientIntent, replyPeerId?: string): void {
    if (intent.type === 'START_GAME' || intent.type === 'RESTART_MATCH') {
      this.cpu.reset()
      this.lastScheduledEffectId = null
    }
    const res = this.engine.applyIntent(actorId, intent)
    if (!res.ok) {
      if (replyPeerId && replyPeerId !== this.hostId) {
        this.transport?.sendToGuest(replyPeerId, {
          type: 'ERROR',
          message: res.error ?? '無効な操作です',
        })
      } else {
        this.listener.onError(res.error ?? '無効な操作です')
      }
      return
    }
    this.emitAll(res.sound)
    this.scheduleCpuIfNeeded()
  }

  private emitAll(sound?: string): void {
    // Emit host's view (in pass_and_play, caller picks active viewer separately too)
    this.listener.onState(this.engine.getViewForPlayer(this.hostId), sound)
    // Emit individualized sanitized view to every connected guest!
    if (this.transport) {
      for (const guestId of this.guestPeerIds.keys()) {
        this.transport.sendToGuest(guestId, {
          type: 'STATE_UPDATE',
          state: this.engine.getViewForPlayer(guestId),
          sound,
        })
      }
    }
  }

  public scheduleCpuIfNeeded(): void {
    if (this.cpuTimer !== null) {
      window.clearTimeout(this.cpuTimer)
      this.cpuTimer = null
    }
    const phase = this.engine.state.phase
    if (phase === 'LOBBY' || phase === 'GAME_OVER') return

    const spec = GAME_SPEED_SPECS[this.engine.state.options.gameSpeed ?? 'normal'] ?? GAME_SPEED_SPECS.normal
    const fx = this.engine.state.lastEffect
    let delay = spec.cpuStepMs
    if (fx && fx.id !== this.lastScheduledEffectId) {
      this.lastScheduledEffectId = fx.id
      delay = Math.max(delay, spec.eventHoldMs)
    } else if (phase === 'ROUND_EVENT') {
      delay = Math.max(delay, spec.eventHoldMs)
    }

    this.cpuTimer = window.setTimeout(() => {
      this.cpuTimer = null
      const stepped = this.cpu.step(this.engine)
      if (stepped) {
        this.emitAll(undefined)
        this.scheduleCpuIfNeeded()
      }
    }, delay)
  }

  public destroy(): void {
    if (this.cpuTimer !== null) {
      window.clearTimeout(this.cpuTimer)
      this.cpuTimer = null
    }
    this.transport?.broadcast({ type: 'ROOM_CLOSED', reason: 'ホストが退出しました' })
    this.transport?.disconnect()
  }
}

export class GuestSession {
  public readonly guestId: string
  public readonly transport: RoomTransport
  private readonly listener: SessionListener
  public latestState: GameState | null = null

  constructor(params: {
    guestId: string
    transport: RoomTransport
    listener: SessionListener
  }) {
    this.guestId = params.guestId
    this.transport = params.transport
    this.listener = params.listener

    this.transport.onMessage((_, msg) => {
      if (msg.type === 'WELCOME' || msg.type === 'STATE_UPDATE') {
        this.latestState = msg.state
        this.listener.onState(msg.state, msg.type === 'STATE_UPDATE' ? msg.sound : undefined)
      } else if (msg.type === 'ERROR') {
        this.listener.onError(msg.message)
      } else if (msg.type === 'ROOM_CLOSED') {
        this.listener.onStatus?.({ kind: 'closed', reason: msg.reason })
      }
    })
    this.transport.onStatusChange((st) => this.listener.onStatus?.(st))
  }

  public async join(roomCode: string, name: string, avatarId?: number): Promise<void> {
    await this.transport.joinRoom(roomCode, {
      senderId: this.guestId,
      name: sanitizePlayerName(name),
      avatarId,
    })
  }

  public sendIntent(intent: ClientIntent): void {
    this.transport.sendToHost({
      type: 'INTENT',
      senderId: this.guestId,
      intent,
    })
  }

  public destroy(): void {
    this.transport.disconnect()
  }
}

import {
  isValidNetMessage,
  sanitizeRoomCode,
  type NetMessage,
  type RoomTransport,
  type TransportStatus,
  type WireEnvelope,
} from './transport'

export class LocalChannelTransport implements RoomTransport {
  public readonly kind = 'local' as const
  public readonly isHost: boolean
  public readonly localPeerId: string

  private channel: BroadcastChannel | null = null
  private messageCb: ((fromPeerId: string, msg: NetMessage) => void) | null = null
  private statusCb: ((status: TransportStatus) => void) | null = null

  constructor(isHost: boolean, localPeerId: string) {
    this.isHost = isHost
    this.localPeerId = localPeerId
  }

  private openChannel(roomCode: string): void {
    const clean = sanitizeRoomCode(roomCode)
    this.channel?.close()
    const ch = new BroadcastChannel(`driftwood-room-${clean}`)
    this.channel = ch
    ch.onmessage = (ev: MessageEvent<WireEnvelope>) => {
      const env = ev.data
      if (!env || typeof env !== 'object') return
      if (env.fromPeerId === this.localPeerId) return
      if (env.targetPeerId && env.targetPeerId !== this.localPeerId) return
      if (!isValidNetMessage(env.payload)) return
      this.messageCb?.(env.fromPeerId, env.payload)
    }
  }

  public onMessage(cb: (fromPeerId: string, msg: NetMessage) => void): void {
    this.messageCb = cb
  }

  public onStatusChange(cb: (status: TransportStatus) => void): void {
    this.statusCb = cb
  }

  public async createRoom(roomCode: string): Promise<string> {
    const clean = sanitizeRoomCode(roomCode)
    this.openChannel(clean)
    this.statusCb?.({ kind: 'ready', roomCode: clean })
    return clean
  }

  public async joinRoom(
    roomCode: string,
    hello: { senderId: string; name: string; avatarId?: number }
  ): Promise<void> {
    const clean = sanitizeRoomCode(roomCode)
    this.openChannel(clean)
    this.statusCb?.({ kind: 'ready', roomCode: clean })
    this.sendToHost({
      type: 'HELLO',
      senderId: hello.senderId,
      name: hello.name,
      avatarId: hello.avatarId,
    })
  }

  public sendToHost(msg: NetMessage): void {
    if (!this.channel) return
    const env: WireEnvelope = {
      fromPeerId: this.localPeerId,
      payload: msg,
    }
    this.channel.postMessage(env)
  }

  public sendToGuest(peerId: string, msg: NetMessage): void {
    if (!this.channel) return
    const env: WireEnvelope = {
      targetPeerId: peerId,
      fromPeerId: this.localPeerId,
      payload: msg,
    }
    this.channel.postMessage(env)
  }

  public broadcast(msg: NetMessage): void {
    if (!this.channel) return
    const env: WireEnvelope = {
      fromPeerId: this.localPeerId,
      payload: msg,
    }
    this.channel.postMessage(env)
  }

  public disconnect(): void {
    this.channel?.close()
    this.channel = null
  }
}

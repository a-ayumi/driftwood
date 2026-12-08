import Peer, { type DataConnection } from 'peerjs'
import { PEER_ID_PREFIX } from '../data/constants'
import {
  isValidNetMessage,
  sanitizeRoomCode,
  type NetMessage,
  type RoomTransport,
  type TransportStatus,
} from './transport'

export class PeerRoomTransport implements RoomTransport {
  public readonly kind = 'peerjs' as const
  public readonly isHost: boolean
  public readonly localPeerId: string

  private peer: Peer | null = null
  private hostConn: DataConnection | null = null
  private guestConns = new Map<string, DataConnection>()
  private messageCb: ((fromPeerId: string, msg: NetMessage) => void) | null = null
  private statusCb: ((status: TransportStatus) => void) | null = null

  constructor(isHost: boolean, localPeerId: string) {
    this.isHost = isHost
    this.localPeerId = localPeerId
  }

  private emitStatus(status: TransportStatus): void {
    this.statusCb?.(status)
  }

  public onMessage(cb: (fromPeerId: string, msg: NetMessage) => void): void {
    this.messageCb = cb
  }

  public onStatusChange(cb: (status: TransportStatus) => void): void {
    this.statusCb = cb
  }

  public createRoom(roomCode: string): Promise<string> {
    const clean = sanitizeRoomCode(roomCode)
    const fullId = `${PEER_ID_PREFIX}${clean.toLowerCase()}`
    this.emitStatus({ kind: 'connecting', detail: 'WebRTCルームを作成中…' })

    return new Promise((resolve, reject) => {
      let settled = false
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true
          const msg = 'シグナリングサーバーへの接続がタイムアウトしました。ローカルテストやパス＆プレイも利用できます。'
          this.emitStatus({ kind: 'error', message: msg })
          reject(new Error(msg))
        }
      }, 9000)

      const peer = new Peer(fullId)
      this.peer = peer

      peer.on('open', () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        this.emitStatus({ kind: 'ready', roomCode: clean })
        resolve(clean)
      })

      peer.on('connection', (conn) => {
        conn.on('data', (raw) => {
          if (!isValidNetMessage(raw)) return
          if (raw.type === 'HELLO') {
            this.guestConns.set(raw.senderId, conn)
          }
          const sender = 'senderId' in raw ? raw.senderId : conn.peer
          this.messageCb?.(sender, raw)
        })
        conn.on('close', () => {
          for (const [sid, c] of this.guestConns.entries()) {
            if (c === conn) this.guestConns.delete(sid)
          }
        })
      })

      peer.on('error', (err) => {
        const message = `通信エラー: ${err.message || err.type}`
        this.emitStatus({ kind: 'error', message })
        if (!settled) {
          settled = true
          window.clearTimeout(timer)
          reject(new Error(message))
        }
      })
    })
  }

  public joinRoom(
    roomCode: string,
    hello: { senderId: string; name: string; avatarId?: number }
  ): Promise<void> {
    const clean = sanitizeRoomCode(roomCode)
    const hostPeerId = `${PEER_ID_PREFIX}${clean.toLowerCase()}`
    this.emitStatus({ kind: 'connecting', detail: `部屋 ${clean} に接続中…` })

    return new Promise((resolve, reject) => {
      let settled = false
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true
          const msg = `部屋 ${clean} に接続できませんでした（部屋コード誤りまたは通信制限）。`
          this.emitStatus({ kind: 'error', message: msg })
          reject(new Error(msg))
        }
      }, 9000)

      const peer = new Peer()
      this.peer = peer

      peer.on('open', () => {
        const conn = peer.connect(hostPeerId, { reliable: true })
        this.hostConn = conn

        conn.on('open', () => {
          if (!settled) {
            settled = true
            window.clearTimeout(timer)
            this.emitStatus({ kind: 'ready', roomCode: clean })
            conn.send({
              type: 'HELLO',
              senderId: hello.senderId,
              name: hello.name,
              avatarId: hello.avatarId,
            } satisfies NetMessage)
            resolve()
          }
        })

        conn.on('data', (raw) => {
          if (!isValidNetMessage(raw)) return
          this.messageCb?.(hostPeerId, raw)
        })

        conn.on('close', () => {
          this.emitStatus({ kind: 'closed', reason: 'ホストとの接続が切れました' })
        })

        conn.on('error', (err) => {
          const msg = `接続エラー: ${err.message}`
          this.emitStatus({ kind: 'error', message: msg })
          if (!settled) {
            settled = true
            window.clearTimeout(timer)
            reject(new Error(msg))
          }
        })
      })

      peer.on('error', (err) => {
        const msg = `接続エラー: ${err.message || err.type}`
        this.emitStatus({ kind: 'error', message: msg })
        if (!settled) {
          settled = true
          window.clearTimeout(timer)
          reject(new Error(msg))
        }
      })
    })
  }

  public sendToHost(msg: NetMessage): void {
    if (this.hostConn && this.hostConn.open) {
      this.hostConn.send(msg)
    }
  }

  public sendToGuest(peerId: string, msg: NetMessage): void {
    const conn = this.guestConns.get(peerId)
    if (conn && conn.open) {
      conn.send(msg)
    }
  }

  public broadcast(msg: NetMessage): void {
    for (const conn of this.guestConns.values()) {
      if (conn.open) conn.send(msg)
    }
  }

  public disconnect(): void {
    this.hostConn?.close()
    for (const conn of this.guestConns.values()) conn.close()
    this.guestConns.clear()
    this.peer?.destroy()
    this.peer = null
    this.hostConn = null
  }
}

import QRCode from 'qrcode'
import {
  AVATARS,
  CPU_NAMES,
  CPU_PERSONALITY_SPECS,
  GAME_SPEED_ORDER,
  GAME_SPEED_SPECS,
  QUICK_PHRASES,
  RESOURCE_MAX,
  WOOD_PER_RAFT,
} from '../data/constants'
import { CARD_BY_ID, CARD_DEFS } from '../data/cards'
import { CHAR_BY_ID, CHARACTER_DEFS } from '../data/characters'
import { EVENT_BY_ID, EVENT_DEFS } from '../data/events'
import type {
  ActionType,
  CardInstance,
  ClientIntent,
  GameMode,
  GameOptions,
  GameSpeed,
  GameState,
  PlayerState,
  VisualEffectEvent,
} from '../game/types'
import { GuestSession, HostSession } from '../net/hostSession'
import { LocalChannelTransport } from '../net/localChannelTransport'
import { PeerRoomTransport } from '../net/peerTransport'
import { generateRoomCode, sanitizePlayerName, sanitizeRoomCode, type TransportKind, type TransportStatus } from '../net/transport'
import { createAvatarSvg } from './avatars'
import { IslandCanvas } from './islandCanvas'
import { sound } from './sound'

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function btn(
  label: string,
  className: string,
  onClick: () => void,
  disabled = false
): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = `btn ${className}`.trim()
  b.textContent = label
  b.disabled = disabled
  b.addEventListener('click', onClick)
  return b
}

export class DriftwoodApp {
  private root: HTMLElement
  private screen: 'title' | 'lobby' | 'play' = 'title'
  private myName = 'あなた'
  private myAvatarId = 0
  private localHumanId = `p_${Math.random().toString(36).slice(2, 9)}`
  private joinCodeInput = ''
  private netKind: TransportKind = 'peerjs'
  private transportStatus: TransportStatus = { kind: 'idle' }

  public hostSession: HostSession | null = null
  public guestSession: GuestSession | null = null
  private viewState: GameState | null = null

  private islandCanvas: IslandCanvas | null = null
  private quality: 'high' | 'low' = 'high'
  private woodExtraBalls = 1

  // Tap-to-reveal modal states
  private selectedCardUid: string | null = null
  private inspectPlayerId: string | null = null
  private showWoodModal = false
  private showResourceModal = false
  private showPhraseModal = false
  private showChatHistoryModal = false
  private infoModal: { title: string; lines: string[] } | null = null
  private showLogsModal = false
  private showGuideModal = false
  private guideTab: 'rules' | 'cards' | 'chars' | 'events' = 'rules'

  private chatInputVal = ''
  private revealedPassPlayerId: string | null = null
  private toastText: string | null = null
  private toastTimer: number | null = null
  private passHumanNameInput = ''
  private hypnotistFirstId: string | null = null
  private activeEffect: VisualEffectEvent | null = null
  private lastSeenEffectId: string | null = null
  private fxTimer: number | null = null

  constructor(root: HTMLElement) {
    this.root = root
    this.checkUrlParams()
    this.render()
  }

  private checkUrlParams(): void {
    const params = new URLSearchParams(window.location.search)
    const room = sanitizeRoomCode(params.get('room') ?? '')
    const net = params.get('net')
    if (net === 'local') this.netKind = 'local'
    if (room) {
      this.joinCodeInput = room
    }
  }

  public showToast(msg: string): void {
    this.toastText = msg
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => {
      this.toastText = null
      this.render()
    }, 3000)
    this.render()
  }

  public setQuality(q: 'high' | 'low'): void {
    this.quality = q
    this.islandCanvas?.setQuality(q)
    this.render()
  }

  private cleanupSessions(): void {
    this.hostSession?.destroy()
    this.guestSession?.destroy()
    this.hostSession = null
    this.guestSession = null
    this.viewState = null
    this.revealedPassPlayerId = null
    this.selectedCardUid = null
    this.inspectPlayerId = null
    this.showWoodModal = false
    this.showResourceModal = false
    this.showPhraseModal = false
    this.showChatHistoryModal = false
    this.infoModal = null
    if (this.fxTimer !== null) {
      window.clearTimeout(this.fxTimer)
      this.fxTimer = null
    }
    this.activeEffect = null
    this.lastSeenEffectId = null
  }

  public async startQuickSolo(totalPlayers = 6, opts?: Partial<GameOptions>): Promise<void> {
    this.cleanupSessions()
    this.hostSession = new HostSession({
      mode: 'solo',
      hostId: this.localHumanId,
      hostName: sanitizePlayerName(this.myName),
      hostAvatarId: this.myAvatarId,
      options: opts,
      transport: null,
      listener: {
        onState: (st, snd) => this.handleStateUpdate(st, snd),
        onError: (e) => this.showToast(e),
      },
    })
    this.hostSession.engine.addCpuPlayers(Math.max(2, totalPlayers - 1))
    this.hostSession.submitIntent(this.localHumanId, { type: 'START_GAME' })
    this.screen = 'play'
    this.render()
  }

  public openLobby(mode: GameMode, transportKind?: TransportKind): void {
    this.cleanupSessions()
    const kind = transportKind ?? this.netKind
    this.netKind = kind

    const transport =
      mode === 'online'
        ? kind === 'local'
          ? new LocalChannelTransport(true, this.localHumanId)
          : new PeerRoomTransport(true, this.localHumanId)
        : null

    this.hostSession = new HostSession({
      mode,
      hostId: this.localHumanId,
      hostName: sanitizePlayerName(this.myName),
      hostAvatarId: this.myAvatarId,
      roomCode: generateRoomCode(),
      transport,
      listener: {
        onState: (st, snd) => this.handleStateUpdate(st, snd),
        onError: (e) => this.showToast(e),
        onStatus: (status) => {
          this.transportStatus = status
          if (status.kind === 'error') this.showToast(status.message)
          this.render()
        },
      },
    })

    if (mode === 'solo') {
      this.hostSession.engine.addCpuPlayers(5)
    } else if (mode === 'pass_and_play') {
      this.hostSession.engine.addHumanPlayer('local_p2', 'プレイヤー2', (this.myAvatarId + 1) % AVATARS.length)
      this.hostSession.engine.addHumanPlayer('local_p3', 'プレイヤー3', (this.myAvatarId + 2) % AVATARS.length)
    }

    this.screen = 'lobby'
    this.hostSession.openRoom().catch((err) => {
      this.showToast(err instanceof Error ? err.message : 'ルーム作成に失敗しました')
    })
    this.render()
  }

  public async joinOnlineRoom(roomCodeRaw: string, transportKind?: TransportKind): Promise<void> {
    const code = sanitizeRoomCode(roomCodeRaw)
    if (!code) {
      this.showToast('部屋コードを入力してください')
      return
    }
    this.cleanupSessions()
    const kind = transportKind ?? this.netKind
    this.netKind = kind
    const transport =
      kind === 'local'
        ? new LocalChannelTransport(false, this.localHumanId)
        : new PeerRoomTransport(false, this.localHumanId)

    this.guestSession = new GuestSession({
      guestId: this.localHumanId,
      transport,
      listener: {
        onState: (st, snd) => this.handleStateUpdate(st, snd),
        onError: (e) => this.showToast(e),
        onStatus: (status) => {
          this.transportStatus = status
          if (status.kind === 'error') this.showToast(status.message)
          if (status.kind === 'closed') {
            this.showToast(status.reason)
          }
          this.render()
        },
      },
    })

    this.screen = 'lobby'
    this.render()
    try {
      await this.guestSession.join(code, sanitizePlayerName(this.myName), this.myAvatarId)
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : '接続できませんでした')
    }
  }

  private handleStateUpdate(st: GameState, snd?: string): void {
    this.viewState = st
    if (st.phase !== 'LOBBY' && this.screen === 'lobby') {
      this.screen = 'play'
    }
    if (st.lastEffect && st.lastEffect.id !== this.lastSeenEffectId) {
      this.lastSeenEffectId = st.lastEffect.id
      this.activeEffect = st.lastEffect
      if (this.fxTimer !== null) {
        window.clearTimeout(this.fxTimer)
      }
      const speedSpec = GAME_SPEED_SPECS[st.options.gameSpeed ?? 'normal'] ?? GAME_SPEED_SPECS.normal
      this.fxTimer = window.setTimeout(() => {
        this.fxTimer = null
        this.activeEffect = null
        this.render()
      }, speedSpec.cutinDurationMs)
    }
    if (snd) sound.play(snd)
    this.render()
  }

  private getCurrentActiveViewerId(rawState: GameState): string {
    if (rawState.mode !== 'pass_and_play' || !this.hostSession) {
      return rawState.viewerId ?? this.localHumanId
    }
    const eng = this.hostSession.engine
    const s = eng.state
    if (s.phase === 'ROUND_EVENT' && s.activeEvent) {
      if (s.activeEvent.mode === 'leader_choice' || s.activeEvent.tieCandidates.length > 0) {
        const leader = s.players[s.leaderIndex]!
        if (!leader.isCpu) return leader.id
      } else {
        const unvoted = eng.getLivingPlayers().find((p) => !p.isCpu && !s.activeEvent!.votes[p.id])
        if (unvoted) return unvoted.id
      }
    }
    if (s.phase === 'ACTION') {
      const actor = s.players[s.currentActorIndex]
      if (actor && !actor.isCpu && actor.alive) return actor.id
    }
    if (s.phase === 'SHORTAGE_PREP' && s.shortage) {
      const unready = eng.getLivingPlayers().find((p) => !p.isCpu && !s.shortage!.readyPlayerIds.includes(p.id))
      if (unready) return unready.id
      const leader = s.players[s.leaderIndex]!
      if (!leader.isCpu) return leader.id
    }
    if (s.phase === 'VOTING' && s.shortage) {
      const voters = eng.getEligibleVoters().filter((v) => !v.isCpu && !s.shortage!.votes[v.id])
      const ready = voters.find((v) => !s.shortage!.crystalOrbPendingIds.includes(v.id) || s.shortage!.crystalOrbRevealDone)
      if (ready) return ready.id
    }
    if (s.phase === 'TIE_BREAK') {
      const leader = s.players[s.leaderIndex]!
      if (!leader.isCpu) return leader.id
    }
    if (s.phase === 'LAST_STAND' && s.shortage?.accusedPlayerId) {
      const acc = eng.getPlayer(s.shortage.accusedPlayerId)
      if (acc && !acc.isCpu) return acc.id
      const leader = s.players[s.leaderIndex]!
      if (!leader.isCpu) return leader.id
    }
    return this.localHumanId
  }

  private getEffectiveState(): GameState | null {
    if (!this.viewState) return null
    if (this.viewState.mode === 'pass_and_play' && this.hostSession) {
      const activeId = this.getCurrentActiveViewerId(this.viewState)
      return this.hostSession.engine.getViewForPlayer(activeId)
    }
    return this.viewState
  }

  private dispatchIntent(intent: ClientIntent): void {
    sound.play('click')
    if (this.guestSession) {
      this.guestSession.sendIntent(intent)
      return
    }
    if (this.hostSession) {
      const s = this.getEffectiveState()
      const actorId = s?.viewerId ?? this.localHumanId
      this.hostSession.submitIntent(actorId, intent)
    }
  }

  public render(): void {
    const activeEl = document.activeElement
    const chatFocused = activeEl instanceof HTMLInputElement && activeEl.classList.contains('chat-text-input')
    const selStart = chatFocused ? activeEl.selectionStart : null
    const selEnd = chatFocused ? activeEl.selectionEnd : null
    const prevHandGrid = this.root.querySelector('.hand-grid')
    const handScrollTop = prevHandGrid ? prevHandGrid.scrollTop : 0

    this.islandCanvas?.stop()
    this.islandCanvas = null

    this.root.replaceChildren()
    const wrapper = el('div', 'app-root')

    if (this.screen === 'title') {
      this.renderTitle(wrapper)
    } else if (this.screen === 'lobby') {
      this.renderLobby(wrapper)
    } else {
      this.renderPlay(wrapper)
    }

    if (this.infoModal) this.renderInfoModal(wrapper, this.infoModal)
    if (this.showGuideModal) this.renderGuideModal(wrapper)
    if (this.showLogsModal && this.viewState) this.renderLogsModal(wrapper, this.viewState)
    if (this.toastText) {
      wrapper.appendChild(el('div', 'toast-msg', this.toastText))
    }

    this.root.appendChild(wrapper)

    const nextHandGrid = wrapper.querySelector('.hand-grid')
    if (nextHandGrid && handScrollTop > 0) nextHandGrid.scrollTop = handScrollTop
    if (chatFocused) {
      const nextInp = wrapper.querySelector<HTMLInputElement>('.chat-text-input')
      if (nextInp) {
        nextInp.focus()
        if (selStart !== null && selEnd !== null) nextInp.setSelectionRange(selStart, selEnd)
      }
    }
  }

  // ===== TITLE SCREEN =====
  private renderTitle(parent: HTMLElement): void {
    const wrap = el('div', 'title-screen')

    // Flat Header (No overlay text on island art)
    const header = el('div', 'title-header')
    header.appendChild(el('h1', 'hero-logo', 'DRIFTWOOD'))
    header.appendChild(el('span', 'hero-sub', '嵐の前の漂流記'))
    wrap.appendChild(header)

    // Hero Canvas
    const canvasWrap = el('div', 'hero-canvas-wrap')
    const canvas = el('canvas', 'hero-canvas')
    canvasWrap.appendChild(canvas)
    wrap.appendChild(canvasWrap)

    // Profile
    const prof = el('div', 'profile-row')
    const avBtn = el('button', 'avatar-btn')
    avBtn.type = 'button'
    avBtn.appendChild(createAvatarSvg(this.myAvatarId, 'happy'))
    avBtn.appendChild(el('span', 'avatar-tap-hint', '変更'))
    avBtn.addEventListener('click', () => {
      this.myAvatarId = (this.myAvatarId + 1) % AVATARS.length
      sound.play('click')
      this.render()
    })
    prof.appendChild(avBtn)

    const nameInput = el('input', 'text-input')
    nameInput.type = 'text'
    nameInput.maxLength = 14
    nameInput.placeholder = 'ニックネーム（最大14文字）'
    nameInput.value = this.myName
    nameInput.addEventListener('input', () => {
      this.myName = nameInput.value
    })
    prof.appendChild(nameInput)
    wrap.appendChild(prof)

    // Compact Mode List (descriptions hidden behind ? tap)
    const modeList = el('div', 'mode-list')

    const addModeRow = (
      icon: string,
      title: string,
      tintClass: string,
      infoLines: string[],
      onClick: () => void
    ) => {
      const row = el('div', 'mode-row')
      const mainBtn = el('button', `mode-main-btn ${tintClass}`)
      mainBtn.type = 'button'
      mainBtn.appendChild(el('span', 'mode-icon', icon))
      mainBtn.appendChild(el('span', 'mode-title', title))
      mainBtn.addEventListener('click', onClick)
      row.appendChild(mainBtn)

      const qBtn = el('button', 'mode-info-btn', '?')
      qBtn.type = 'button'
      qBtn.addEventListener('click', () => {
        this.infoModal = { title: `${icon} ${title}`, lines: infoLines }
        sound.play('click')
        this.render()
      })
      row.appendChild(qBtn)
      modeList.appendChild(row)
    }

    addModeRow(
      '🤖',
      'ソロ / CPUとサバイバル',
      'primary-tint',
      ['6種類の性格を持つCPUとすぐ遊べます（3〜12人・拡張ON/OFF対応）。'],
      () => this.openLobby('solo')
    )
    addModeRow(
      '📱',
      '1台でパス＆プレイ',
      'amber-tint',
      ['1台のスマホを順番に回して遊びます。手番ごとに覗き見防止カバーが出ます。'],
      () => this.openLobby('pass_and_play')
    )
    wrap.appendChild(modeList)

    // Online Section
    const onSec = el('div', 'online-section')
    const onHead = el('div', 'phase-head')
    onHead.appendChild(el('span', 'phase-title', '🌐 オンライン対戦（各自のスマホで）'))
    onHead.appendChild(
      btn('?', 'btn-icon', () => {
        this.infoModal = {
          title: '🌐 オンライン対戦について',
          lines: [
            'テーブル中央の共有画面は不要！各自のスマホに島全体と秘密の手札が表示されます。',
            '部屋を作ってQRコードや招待URLを共有し、空き枠タップでCPUを補充できます。',
          ],
        }
        this.render()
      })
    )
    onSec.appendChild(onHead)

    const createRow = el('div', 'row-flex')
    createRow.appendChild(btn('部屋を作る (WebRTC)', 'btn-blue btn-flex', () => this.openLobby('online', 'peerjs')))
    createRow.appendChild(btn('同一ブラウザテスト', 'btn-sm', () => this.openLobby('online', 'local')))
    onSec.appendChild(createRow)

    const joinRow = el('div', 'row-flex')
    const codeInput = el('input', 'text-input')
    codeInput.type = 'text'
    codeInput.maxLength = 8
    codeInput.placeholder = '部屋コード入力 (例: A7K9P)'
    codeInput.value = this.joinCodeInput
    codeInput.addEventListener('input', () => {
      this.joinCodeInput = codeInput.value.toUpperCase()
    })
    joinRow.appendChild(codeInput)
    joinRow.appendChild(btn('参加する', 'btn-amber', () => this.joinOnlineRoom(this.joinCodeInput, this.netKind)))
    onSec.appendChild(joinRow)

    if (this.joinCodeInput) {
      onSec.appendChild(el('span', 'tag tag-good', `招待コード「${this.joinCodeInput}」検出済`))
    }
    wrap.appendChild(onSec)

    const guideSec = el('div', 'section-block title-footer')
    guideSec.appendChild(
      btn('📖 ルール・カード図鑑', 'btn-block', () => {
        this.showGuideModal = true
        this.render()
      })
    )
    wrap.appendChild(guideSec)

    parent.appendChild(wrap)

    this.islandCanvas = new IslandCanvas(canvas)
    this.islandCanvas.setQuality(this.quality)
    this.islandCanvas.setState(null)
    this.islandCanvas.start()
  }

  // ===== LOBBY SCREEN =====
  private renderLobby(parent: HTMLElement): void {
    const s = this.viewState
    const wrap = el('div', 'lobby-wrap')

    const topRow = el('div', 'lobby-topbar')
    topRow.appendChild(
      btn('← 戻る', 'btn-sm', () => {
        this.cleanupSessions()
        this.screen = 'title'
        this.render()
      })
    )
    topRow.appendChild(el('span', 'phase-title', '漂流ロビー'))
    topRow.appendChild(
      btn('📖 図鑑', 'btn-sm', () => {
        this.showGuideModal = true
        this.render()
      })
    )
    wrap.appendChild(topRow)

    if (!s) {
      const waitBox = el('div', 'section-block')
      waitBox.appendChild(el('div', 'phase-title', '接続中…'))
      const statusTxt =
        this.transportStatus.kind === 'connecting'
          ? this.transportStatus.detail
          : this.transportStatus.kind === 'error'
            ? this.transportStatus.message
            : '部屋情報を待機しています…'
      waitBox.appendChild(el('p', 'muted-note', statusTxt))
      wrap.appendChild(waitBox)
      parent.appendChild(wrap)
      return
    }

    const isHost = Boolean(this.hostSession)

    if (s.mode === 'online') {
      const banner = el('div', 'room-banner')
      const left = el('div')
      left.appendChild(el('div', 'res-sub', this.netKind === 'local' ? 'テスト部屋コード' : 'オンライン部屋コード'))
      left.appendChild(el('div', 'room-code-big', s.roomCode))
      const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${s.roomCode}${this.netKind === 'local' ? '&net=local' : ''}`
      const copyBtn = btn('🔗 招待URLコピー', 'btn-sm btn-primary', () => {
        navigator.clipboard?.writeText(inviteUrl).catch(() => {})
        this.showToast('招待URLをコピーしました！')
      })
      copyBtn.style.marginTop = '4px'
      left.appendChild(copyBtn)
      banner.appendChild(left)

      const qrBox = el('div', 'qr-box')
      const qrCanvas = el('canvas')
      qrBox.appendChild(qrCanvas)
      qrBox.appendChild(el('div', 'res-sub', 'QRで参加'))
      banner.appendChild(qrBox)

      wrap.appendChild(banner)
      QRCode.toCanvas(qrCanvas, inviteUrl, { width: 108, margin: 1 }).catch(() => {})
    }

    // Players Roster (expands to fill vertical space cleanly with 12 seat slots)
    const rosterBox = el('div', 'lobby-roster-box')
    const pHeadSec = el('div', 'section-block')
    const pHead = el('div', 'phase-head')
    pHead.appendChild(el('div', 'phase-title', `参加メンバー (${s.players.length}/12人)`))
    if (isHost) {
      pHead.appendChild(el('span', 'res-sub', '枠タップでCPU増減'))
    }
    pHeadSec.appendChild(pHead)
    rosterBox.appendChild(pHeadSec)

    const pGrid = el('div', 'lobby-players-grid')
    for (const p of s.players) {
      const pSpec = p.personality ? CPU_PERSONALITY_SPECS[p.personality] : undefined
      const roleLabel = p.isHost ? '👑親' : p.isCpu ? (pSpec ? `${pSpec.icon}${pSpec.label}` : '🤖CPU') : '🧑人間'
      if (isHost && p.isCpu) {
        const chip = el('button', 'lobby-player-chip is-cpu-removable')
        chip.type = 'button'
        chip.appendChild(createAvatarSvg(p.avatarId, 'happy'))
        const info = el('div')
        info.style.flex = '1'
        info.style.minWidth = '0'
        info.appendChild(el('div', 'player-name', p.name))
        info.appendChild(el('div', 'res-sub', roleLabel))
        chip.appendChild(info)
        chip.appendChild(el('span', 'cpu-remove-x', '×'))
        chip.addEventListener('click', () => {
          this.dispatchIntent({ type: 'REMOVE_PLAYER', targetId: p.id })
        })
        pGrid.appendChild(chip)
      } else {
        const chip = el('div', 'lobby-player-chip')
        chip.appendChild(createAvatarSvg(p.avatarId, 'happy'))
        const info = el('div')
        info.style.flex = '1'
        info.style.minWidth = '0'
        info.appendChild(el('div', 'player-name', p.name))
        info.appendChild(el('div', 'res-sub', roleLabel))
        chip.appendChild(info)
        if (isHost && !p.isHost && !p.isCpu) {
          chip.appendChild(btn('×', 'btn-sm', () => this.dispatchIntent({ type: 'REMOVE_PLAYER', targetId: p.id })))
        }
        pGrid.appendChild(chip)
      }
    }
    for (let i = s.players.length; i < 12; i++) {
      if (isHost) {
        const emptyBtn = el('button', 'lobby-player-chip is-empty is-addable')
        emptyBtn.type = 'button'
        emptyBtn.appendChild(el('span', '', `＋ #${i + 1} 空き`))
        emptyBtn.addEventListener('click', () => {
          this.dispatchIntent({ type: 'ADD_CPU', count: 1 })
        })
        pGrid.appendChild(emptyBtn)
      } else {
        const emptyChip = el('div', 'lobby-player-chip is-empty')
        emptyChip.appendChild(el('span', '', `#${i + 1} 空き`))
        pGrid.appendChild(emptyChip)
      }
    }
    rosterBox.appendChild(pGrid)
    wrap.appendChild(rosterBox)

    if (isHost && s.mode === 'pass_and_play') {
      const addRow = el('div', 'section-block row-flex')
      const inp = el('input', 'text-input')
      inp.type = 'text'
      inp.placeholder = '追加するプレイヤー名'
      inp.maxLength = 14
      inp.value = this.passHumanNameInput
      inp.addEventListener('input', () => {
        this.passHumanNameInput = inp.value
      })
      addRow.appendChild(inp)
      addRow.appendChild(
        btn('＋人間追加', 'btn-sm btn-primary', () => {
          const nm = sanitizePlayerName(this.passHumanNameInput || `プレイヤー${s.players.length + 1}`)
          this.hostSession?.engine.addHumanPlayer(`local_${Date.now()}`, nm)
          this.passHumanNameInput = ''
          this.hostSession?.submitIntent(this.localHumanId, { type: 'UPDATE_OPTIONS', options: {} })
        }, s.players.length >= 12)
      )
      wrap.appendChild(addRow)
    }

    // Rule Toggles
    const tList = el('div', 'toggle-list')
    const addToggle = (label: string, val: boolean, key: keyof GameOptions) => {
      const row = el('div', 'toggle-row')
      row.appendChild(el('span', '', label))
      row.appendChild(
        btn(val ? 'ON' : 'OFF', val ? 'btn-sm btn-primary' : 'btn-sm', () => {
          this.dispatchIntent({ type: 'UPDATE_OPTIONS', options: { [key]: !val } })
        }, !isHost)
      )
      tList.appendChild(row)
    }

    addToggle('拡張：漂着品カード +20枚', s.options.useExpansionCards, 'useExpansionCards')
    addToggle('拡張：キャラクター能力 (20種)', s.options.useExpansionCharacters, 'useExpansionCharacters')
    addToggle('拡張：先客イベント (Lv1〜3)', s.options.useExpansionEvents, 'useExpansionEvents')

    const tourRow = el('div', 'toggle-row')
    tourRow.appendChild(el('span', '', 'トーナメント得点'))
    tourRow.appendChild(
      btn(
        s.options.tournamentMode === 'cooperative' ? '🤝 協力型' : '🗡️ 単独型',
        'btn-sm',
        () => {
          this.dispatchIntent({
            type: 'UPDATE_OPTIONS',
            options: {
              tournamentMode: s.options.tournamentMode === 'cooperative' ? 'solitary' : 'cooperative',
            },
          })
        },
        !isHost
      )
    )
    tList.appendChild(tourRow)

    const curSpeed: GameSpeed = s.options.gameSpeed ?? 'normal'
    const speedSpec = GAME_SPEED_SPECS[curSpeed] ?? GAME_SPEED_SPECS.normal
    const speedRow = el('div', 'toggle-row')
    speedRow.appendChild(el('span', '', 'ゲーム速度'))
    speedRow.appendChild(
      btn(
        speedSpec.label,
        'btn-sm btn-speed',
        () => {
          const idx = GAME_SPEED_ORDER.indexOf(curSpeed)
          const next = GAME_SPEED_ORDER[(idx + 1) % GAME_SPEED_ORDER.length]!
          this.dispatchIntent({ type: 'SET_GAME_SPEED', speed: next })
        },
        !isHost
      )
    )
    tList.appendChild(speedRow)
    wrap.appendChild(tList)

    const foot = el('div', 'lobby-footer')
    if (isHost) {
      foot.appendChild(
        btn(
          `🏝️ サバイバル開始！ (${s.players.length}人)`,
          'btn-primary btn-block',
          () => this.dispatchIntent({ type: 'START_GAME' }),
          s.players.length < 3
        )
      )
    } else {
      foot.appendChild(el('div', 'muted-note', '⏳ ホストの開始待ち…'))
    }
    wrap.appendChild(foot)

    parent.appendChild(wrap)
  }

  // ===== PLAY SCREEN (Zero Vertical Scroll on Mobile 390x844) =====
  private renderPlay(parent: HTMLElement): void {
    const s = this.getEffectiveState()
    if (!s) return

    const me = s.players.find((p) => p.id === (s.viewerId ?? this.localHumanId))
    const living = s.players.filter((p) => p.alive)
    const leader = s.players[s.leaderIndex]
    const shell = el(
      'div',
      `play-shell${s.players.length > 6 ? ' is-many' : ''}${this.quality === 'low' ? ' is-low-quality' : ''}`
    )

    // Pass & Play Privacy Shield
    if (s.mode === 'pass_and_play' && s.phase !== 'GAME_OVER') {
      const targetId = this.getCurrentActiveViewerId(s)
      const targetP = s.players.find((p) => p.id === targetId)
      if (targetP && this.revealedPassPlayerId !== targetId) {
        const shield = el('div', 'privacy-shield')
        shield.appendChild(el('div', 'tag tag-warn', `Day ${s.round} · パス＆プレイ`))
        shield.appendChild(el('h2', '', `📱 「${targetP.name}」さんに渡してください`))
        shield.appendChild(
          btn('タップして画面を開く', 'btn-amber', () => {
            this.revealedPassPlayerId = targetId
            sound.play('click')
            this.render()
          })
        )
        parent.appendChild(shield)
        return
      }
    }

    // 1. Build Top Bar (placed below island canvas so mobile top edge blur never obscures buttons)
    const top = el('div', 'top-bar')
    const tLeft = el('div', 'top-left')
    tLeft.appendChild(el('span', 'tag tag-good', `Day${s.round}`))
    if (s.currentWeather) {
      const wTxt = s.currentWeather.isHurricane
        ? '⛈️嵐'
        : `${s.currentWeather.rain === 0 ? '☀️' : '🌧️'}雨${Math.min(3, s.currentWeather.rain + s.roundMods.rainBonusFromDance)}`
      tLeft.appendChild(el('span', `tag ${s.currentWeather.isHurricane ? 'tag-danger' : s.currentWeather.rain === 0 ? 'tag-warn' : ''}`, wTxt))
    }
    tLeft.appendChild(el('span', 'tag', `👥${living.length}/${s.players.length}`))
    if (me) {
      tLeft.appendChild(el('span', 'tag tag-me', `👤${me.name}`))
    }
    top.appendChild(tLeft)

    const tRight = el('div', 'top-right')
    const curSpeed: GameSpeed = s.options.gameSpeed ?? 'normal'
    const speedSpec = GAME_SPEED_SPECS[curSpeed] ?? GAME_SPEED_SPECS.normal
    tRight.appendChild(
      btn(
        speedSpec.shortLabel,
        'btn-sm btn-speed',
        () => {
          const idx = GAME_SPEED_ORDER.indexOf(curSpeed)
          const next = GAME_SPEED_ORDER[(idx + 1) % GAME_SPEED_ORDER.length]!
          this.dispatchIntent({ type: 'SET_GAME_SPEED', speed: next })
          this.showToast(`速度：${GAME_SPEED_SPECS[next].label}`)
        },
        s.mode === 'online' && !me?.isHost
      )
    )
    tRight.appendChild(
      btn(this.quality === 'high' ? '✨高' : '⚡低', 'btn-sm', () => {
        this.setQuality(this.quality === 'high' ? 'low' : 'high')
      })
    )
    tRight.appendChild(
      btn(sound.isMuted() ? '🔇' : '🔊', 'btn-sm', () => {
        sound.setMuted(!sound.isMuted())
        this.render()
      })
    )
    tRight.appendChild(
      btn('📜', 'btn-sm', () => {
        this.showLogsModal = true
        this.render()
      })
    )
    tRight.appendChild(
      btn('📖', 'btn-sm', () => {
        this.showGuideModal = true
        this.render()
      })
    )
    tRight.appendChild(
      btn('🏠', 'btn-sm', () => {
        this.cleanupSessions()
        this.screen = 'title'
        this.render()
      })
    )
    top.appendChild(tRight)

    // 2. Main Split Body
    const body = el('div', 'play-body')
    const colBoard = el('div', 'col-board')
    const colControls = el('div', 'col-controls')

    // Island Canvas (clean art at y=0 on mobile so top sky absorbs notch/blur cleanly)
    const canvasBox = el('div', 'island-canvas-box')
    const canvas = el('canvas', 'island-canvas')
    canvasBox.appendChild(canvas)
    colBoard.appendChild(canvasBox)
    colBoard.appendChild(top)

    // Resources Bar (Clickable for detailed rules/breakdown)
    const needW = living.reduce((sum, p) => sum + (p.characterId === 'survivalist' ? 0 : p.characterId === 'burly' ? 2 : 1), 0)
    const needF = living.reduce((sum, p) => sum + (p.characterId === 'model' ? 0 : p.characterId === 'burly' ? 2 : 1), 0)
    const needR = living.reduce((sum, p) => sum + (p.characterId === 'child' ? 0 : p.characterId === 'survivalist' ? 2 : 1), 0)

    const resBar = el('div', 'resources-bar')
    const addResCell = (icon: string, valText: string, subText: string, cls: string) => {
      const c = el('button', `res-cell ${cls}`)
      c.type = 'button'
      c.appendChild(el('div', 'res-val', `${icon}${valText}`))
      c.appendChild(el('div', 'res-sub', subText))
      c.addEventListener('click', () => {
        this.showResourceModal = true
        sound.play('click')
        this.render()
      })
      resBar.appendChild(c)
    }

    addResCell('💧', `${s.water}`, `必${needW}`, s.water < needW ? 'res-danger' : s.water >= needW * 2 ? 'res-good' : '')
    addResCell('🐟', `${s.food}`, `必${needF}`, s.food < needF ? 'res-danger' : s.food >= needF * 2 ? 'res-good' : '')
    addResCell('🪵', `${s.wood}/${WOOD_PER_RAFT}`, `木`, '')
    addResCell('🛶', `${s.rafts}/${needR}`, s.rafts >= needR ? '席OK' : `不${needR - s.rafts}`, s.rafts >= needR ? 'res-good' : s.currentWeather?.isHurricane ? 'res-danger' : '')
    colBoard.appendChild(resBar)

    // Fixed single-line status slot (never shifts layout heights)
    const statusParts: string[] = []
    if (s.roundMods.forbiddenAction) statusParts.push(`🚧禁止:${s.roundMods.forbiddenAction}`)
    if (s.roundMods.taxedResource) statusParts.push(`💰課税:${s.roundMods.taxedResource}`)
    if (s.roundMods.nextWeatherPeekedByLeader) statusParts.push(`🔮明日:${s.roundMods.nextWeatherPeekedByLeader.label}`)
    const fxIsNewer = Boolean(
      s.lastEffect && (!s.lastBallDraw || s.lastEffect.timestamp >= s.lastBallDraw.timestamp)
    )
    if (s.lastBallDraw && !fxIsNewer) {
      const b = s.lastBallDraw
      const ballsStr = b.balls.map((x) => (x.color === 'black' ? '⚫🐍' : `⚪${x.fish}`)).join(' ')
      statusParts.push(
        b.kind === 'fish'
          ? `🎣 ${b.playerName}: [${ballsStr}] → 食+${b.gained}`
          : b.bitten
            ? `🐍 ${b.playerName}: [${ballsStr}] 毒ヘビマヒ！`
            : `🪵 ${b.playerName}: [${ballsStr}] → 木+${b.gained}`
      )
    }
    const useEffectStatus = fxIsNewer && statusParts.length === 0 && s.lastEffect !== null
    const hasHighlight = statusParts.length > 0 || useEffectStatus
    const statusTxt =
      useEffectStatus && s.lastEffect
        ? `${s.lastEffect.icon} ${s.lastEffect.detail}`
        : hasHighlight
          ? statusParts.join(' ｜ ')
          : s.logs[0]?.text ?? `Day${s.round} サバイバル中`
    colBoard.appendChild(el('div', `status-slot${hasHighlight ? ' is-highlight' : ''}`, statusTxt))

    // Players Grid (3 cols <= 6 players, 4 cols >= 7 players; fixed height slots)
    const pGrid = el(
      'div',
      `players-grid${s.players.length > 6 ? ' many-players' : ''}${s.options.useExpansionCharacters ? ' has-chars' : ''}`
    )
    const now = Date.now()
    const currentActor = s.players[s.currentActorIndex]

    for (const p of s.players) {
      const isMe = me?.id === p.id
      const isActor = s.phase === 'ACTION' && currentActor?.id === p.id && p.alive
      const isAccused = s.phase === 'LAST_STAND' && s.shortage?.accusedPlayerId === p.id
      const isFxActor = this.activeEffect?.actorId === p.id
      const isFxTarget = this.activeEffect?.targetId === p.id
      const cls = [
        'player-tile',
        isMe ? 'is-me' : '',
        isActor ? 'is-active' : '',
        !p.alive ? 'is-dead' : '',
        isAccused ? 'is-accused' : '',
        isFxActor ? 'is-fx-actor' : '',
        isFxTarget ? 'is-fx-target' : '',
      ]
        .filter(Boolean)
        .join(' ')

      const tile = el('div', cls)
      tile.addEventListener('click', () => {
        this.inspectPlayerId = p.id
        sound.play('click')
        this.render()
      })

      const topRow = el('div', 'player-top')
      const mood = !p.alive ? 'dead' : p.sick ? 'sick' : isAccused ? 'worried' : 'normal'
      topRow.appendChild(createAvatarSvg(p.avatarId, mood))

      const nameCol = el('div')
      nameCol.style.minWidth = '0'
      nameCol.style.flex = '1'
      nameCol.appendChild(el('div', 'player-name', `${leader?.id === p.id ? '👑' : ''}${p.name}`))

      const badges = el('div', 'player-badges')
      badges.appendChild(el('span', 'mini-tag', `🃏${p.handCount}`))
      if (p.sick && p.alive) badges.appendChild(el('span', 'mini-tag', '🐍'))
      if (!p.alive) badges.appendChild(el('span', 'mini-tag', '💀'))
      if (p.hasSacredGrave) badges.appendChild(el('span', 'mini-tag', '⛩️'))
      if (p.hasBulletproofVest) badges.appendChild(el('span', 'mini-tag', '🦺'))
      for (const eq of p.equipped) {
        const def = CARD_BY_ID[eq.cardId]
        if (def) badges.appendChild(el('span', 'mini-tag', def.icon))
      }
      nameCol.appendChild(badges)
      topRow.appendChild(nameCol)
      tile.appendChild(topRow)

      if (s.options.useExpansionCharacters) {
        const ch = p.characterId ? CHAR_BY_ID[p.characterId] : undefined
        tile.appendChild(el('div', 'player-char', ch ? `${ch.icon}${ch.name}` : ''))
      }

      if (p.speechBubble && p.speechUntil > now) {
        tile.appendChild(el('div', 'speech-bubble is-speaking', p.speechBubble))
      } else {
        tile.appendChild(el('div', 'speech-bubble is-idle', ''))
      }

      pGrid.appendChild(tile)
    }
    colBoard.appendChild(pGrid)

    // Right / Lower Controls
    this.renderPhasePanel(colControls, s, me)
    if (me && s.phase !== 'GAME_OVER') this.renderHandTray(colControls, s, me)
    this.renderChatBox(colControls, s, me)

    body.appendChild(colBoard)
    body.appendChild(colControls)
    shell.appendChild(body)

    if (this.activeEffect) {
      const fx = this.activeEffect
      const cutin = el('div', `fx-cutin fx-${fx.kind}`)
      cutin.appendChild(el('div', 'fx-icon', fx.icon))
      const fxBody = el('div', 'fx-body')
      const fxHead = el('div', 'fx-head')
      fxHead.appendChild(el('span', 'fx-badge', fx.badge))
      fxHead.appendChild(el('span', 'fx-title', fx.title))
      fxBody.appendChild(fxHead)
      fxBody.appendChild(el('div', 'fx-detail', fx.detail))
      cutin.appendChild(fxBody)
      shell.appendChild(cutin)
    }

    // Tap-to-reveal Modals
    if (this.showWoodModal && me) this.renderWoodRiskModal(shell, s, me)
    if (this.showResourceModal) this.renderResourceModal(shell, s, needW, needF, needR)
    if (this.showPhraseModal) this.renderPhraseModal(shell)
    if (this.showChatHistoryModal) this.renderChatHistoryModal(shell, s)
    if (this.selectedCardUid && me) this.renderCardModal(shell, s, me)
    if (this.inspectPlayerId) this.renderPlayerInspectModal(shell, s, me)
    if (s.pendingPeekModal) this.renderPeekModal(shell, s.pendingPeekModal)

    parent.appendChild(shell)

    this.islandCanvas = new IslandCanvas(canvas)
    this.islandCanvas.setQuality(this.quality)
    this.islandCanvas.setState(s)
    this.islandCanvas.setEffect(this.activeEffect)
    this.islandCanvas.start()
  }

  private renderPhasePanel(parent: HTMLElement, s: GameState, me?: PlayerState): void {
    const box = el('div', s.phase === 'GAME_OVER' ? 'phase-panel is-gameover' : 'phase-panel')

    const makeHead = (title: string, helpTitle: string, helpLines: string[]) => {
      const head = el('div', 'phase-head')
      head.appendChild(el('div', 'phase-title', title))
      head.appendChild(
        btn('?', 'btn-icon', () => {
          this.infoModal = { title: helpTitle, lines: helpLines }
          this.render()
        })
      )
      return head
    }

    if (s.phase === 'ROUND_EVENT' && s.activeEvent) {
      const ev = s.activeEvent
      const leader = s.players[s.leaderIndex]!
      box.appendChild(
        makeHead(`🏝️ [Lv.${ev.level}] ${ev.icon}${ev.name}`, `${ev.icon} ${ev.name}`, [ev.description])
      )

      if (ev.tieCandidates.length > 0) {
        if (me?.id === leader.id) {
          const vGrid = el('div', 'vote-grid')
          for (const cid of ev.tieCandidates) {
            const cp = s.players.find((p) => p.id === cid)
            if (cp) vGrid.appendChild(btn(cp.name, 'btn-amber btn-sm', () => this.dispatchIntent({ type: 'EVENT_TIE_BREAK', targetId: cp.id })))
          }
          box.appendChild(vGrid)
        } else {
          box.appendChild(el('div', 'muted-note', `⏳ 親(${leader.name})が裁定中`))
        }
      } else if (ev.mode === 'leader_choice') {
        if (me?.id === leader.id) {
          const def = EVENT_BY_ID[ev.eventId]
          const cGrid = el('div', 'vote-grid')
          for (const ch of def?.choices ?? []) {
            cGrid.appendChild(btn(ch.label, 'btn-primary btn-sm', () => this.dispatchIntent({ type: 'RESOLVE_EVENT_CHOICE', choiceId: ch.id })))
          }
          box.appendChild(cGrid)
        } else {
          box.appendChild(el('div', 'muted-note', `⏳ 親(${leader.name})が選択中`))
        }
      } else {
        const alreadyVoted = me ? Boolean(ev.votes[me.id]) : true
        if (me && me.alive && !alreadyVoted) {
          const candidates = s.players.filter((x) => x.alive && !(ev.eventId === 'ev_bulletproof_vest' && x.id === me.id))
          const vGrid = el('div', `vote-grid ${candidates.length > 4 ? 'many-targets' : ''}`)
          for (const p of candidates) {
            vGrid.appendChild(btn(p.name, 'btn-amber btn-sm', () => this.dispatchIntent({ type: 'EVENT_VOTE', targetId: p.id })))
          }
          box.appendChild(vGrid)
        } else {
          box.appendChild(el('div', 'muted-note', '⏳ イベント投票中…'))
        }
      }
      parent.appendChild(box)
      return
    }

    if (s.phase === 'ACTION') {
      const actor = s.players[s.currentActorIndex]
      const isMyTurn = Boolean(me && actor && actor.id === me.id && me.alive && !me.sick)
      box.appendChild(
        makeHead(
          isMyTurn ? `🎯 あなたの番${me && me.actionsRemaining > 1 ? ` (残${me.actionsRemaining})` : ''}` : `⏳ ${actor?.name ?? ''} の番`,
          '行動フェイズのルール',
          [
            '🐟 釣り：麻袋から玉を1個引き、魚の絵の数(1〜3)だけ食料が増えます。',
            '💧 水汲み：本日の天候の雨量ぶん水が増えます（ブリキバケツ装備時は2倍）。',
            '📦 難破船探索：非公開の漂着品カードを1枚引きます。',
            '🪵 伐採：安全に木材+1（手斧で+2）。追加で1〜5玉引けば増えますが黒玉で毒マヒになります。',
            '※手札カードは誰の番でも割り込み使用できます。',
          ]
        )
      )

      const forbidden = s.roundMods.forbiddenAction
      const stubbornBlocked = me?.characterId === 'stubborn' ? s.roundMods.lastActorAction : null
      const isDisabled = (a: ActionType) => !isMyTurn || !me || forbidden === a || stubbornBlocked === a

      const rainNow = Math.min(3, (s.currentWeather?.rain ?? 1) + s.roundMods.rainBonusFromDance)
      const waterAmt =
        me?.characterId === 'foresighted'
          ? rainNow === 0 ? 1 : rainNow === 3 ? 2 : rainNow
          : rainNow === 0 && me?.characterId === 'dowser' && s.rafts * 6 + s.wood >= 1
            ? 2
            : rainNow

      const aGrid = el('div', 'action-grid')
      aGrid.appendChild(
        btn('🐟 釣り', 'btn-blue action-btn', () => this.dispatchIntent({ type: 'ACTION_FISH' }), isDisabled('fish'))
      )
      aGrid.appendChild(
        btn(`💧 水汲み (+${waterAmt})`, 'btn-primary action-btn', () => this.dispatchIntent({ type: 'ACTION_WATER' }), isDisabled('water'))
      )
      aGrid.appendChild(
        btn('📦 難破船探索', 'action-btn', () => this.dispatchIntent({ type: 'ACTION_SEARCH' }), isDisabled('search'))
      )
      aGrid.appendChild(
        btn('🪵 伐採…', 'btn-amber action-btn', () => {
          this.showWoodModal = true
          sound.play('click')
          this.render()
        }, isDisabled('wood'))
      )
      box.appendChild(aGrid)

      parent.appendChild(box)
      return
    }

    if (s.phase === 'SHORTAGE_PREP' && s.shortage) {
      const ctx = s.shortage
      const label =
        ctx.stage === 'water'
          ? '水'
          : ctx.stage === 'food'
            ? '食料'
            : ctx.stage === 'escape_water'
              ? '脱出用の水'
              : ctx.stage === 'escape_food'
                ? '脱出用の食料'
                : 'いかだ席'
      box.appendChild(
        makeHead(
          `⚠️ ${label}が ${ctx.deficit} 不足`,
          `${label}不足の解決方法`,
          [
            ctx.zeroStockNoVote
              ? '共有在庫が0のため投票は行われません。手札の資源カードで個人防衛できない人は脱落します。'
              : '手札の資源カードを出して補うか、交渉・銃撃のあと「投票へ進む」を押して追放者を決めます。',
          ]
        )
      )

      const row = el('div', 'row-flex')
      if (me && me.alive && !me.sick && me.characterId === 'glutton' && (ctx.stage === 'food' || ctx.stage === 'escape_food')) {
        row.appendChild(
          btn('🍽️木2食', 'btn-amber btn-sm', () => this.dispatchIntent({ type: 'LAST_STAND_GLUTTON_EAT_WOOD' }))
        )
      }
      const alreadyReady = me ? ctx.readyPlayerIds.includes(me.id) : true
      row.appendChild(
        btn(
          alreadyReady ? '待機中…' : ctx.zeroStockNoVote ? '個人処理を確定' : '投票へ進む',
          'btn-danger btn-flex',
          () => this.dispatchIntent({ type: 'CONFIRM_SHORTAGE_PREP' }),
          alreadyReady || !me || !me.alive
        )
      )
      box.appendChild(row)
      parent.appendChild(box)
      return
    }

    if (s.phase === 'VOTING' && s.shortage) {
      const ctx = s.shortage
      box.appendChild(
        makeHead(
          `🫵 追放投票 (不足${ctx.deficit})`,
          '追放投票のルール',
          ['最多票を集めた1人が脱落候補になります。同票は親が決定。手札カードで回避や銃撃も可能です。']
        )
      )

      const canIVote = Boolean(
        me &&
          me.alive &&
          !me.sick &&
          !ctx.votes[me.id] &&
          (!ctx.crystalOrbPendingIds.includes(me.id) || ctx.crystalOrbRevealDone)
      )

      if (me && ctx.crystalOrbPendingIds.includes(me.id) && !ctx.crystalOrbRevealDone) {
        box.appendChild(el('span', 'tag tag-warn', '🔮 他者の投票開示待ち…'))
      } else if (canIVote && me) {
        const targets = s.players.filter(
          (p) =>
            p.alive &&
            !ctx.exemptPlayerIds.includes(p.id) &&
            (ctx.stage !== 'escape_raft' || p.characterId !== 'captain') &&
            p.id !== me.id
        )
        const list = targets.length > 0 ? targets : s.players.filter((p) => p.alive && !ctx.exemptPlayerIds.includes(p.id))
        const vGrid = el('div', `vote-grid ${list.length > 4 ? 'many-targets' : ''}`)
        for (const t of list) {
          vGrid.appendChild(
            btn(`👉${t.name}`, 'btn-danger btn-sm', () => this.dispatchIntent({ type: 'CAST_VOTE', targetId: t.id }))
          )
        }
        box.appendChild(vGrid)
      } else {
        box.appendChild(
          el(
            'div',
            'muted-note',
            me && !me.alive ? '💀 脱落済み（観戦中）' : me && me.sick ? '🐍 毒マヒ中のため投票不可' : '⏳ 投票集計中…'
          )
        )
      }
      parent.appendChild(box)
      return
    }

    if (s.phase === 'TIE_BREAK' && s.shortage) {
      const leader = s.players[s.leaderIndex]!
      box.appendChild(makeHead('⚖️ 同票裁定', '同票時のルール', ['同票になった候補から親（リーダー）が1人を選びます。']))
      if (me?.id === leader.id) {
        const vGrid = el('div', `vote-grid ${s.shortage.tieCandidates.length > 4 ? 'many-targets' : ''}`)
        for (const cid of s.shortage.tieCandidates) {
          const cp = s.players.find((p) => p.id === cid)
          if (cp) {
            vGrid.appendChild(
              btn(`👉${cp.name}`, 'btn-danger btn-sm', () => this.dispatchIntent({ type: 'TIE_BREAK_VOTE', targetId: cp.id }))
            )
          }
        }
        box.appendChild(vGrid)
      } else {
        box.appendChild(el('div', 'muted-note', `⏳ 親(${leader.name})が決定中…`))
      }
      parent.appendChild(box)
      return
    }

    if (s.phase === 'LAST_STAND' && s.shortage && s.shortage.accusedPlayerId) {
      const acc = s.players.find((p) => p.id === s.shortage!.accusedPlayerId)!
      const isAccusedMe = me?.id === acc.id
      box.appendChild(
        makeHead(
          `🫵 ${acc.name} が最多票`,
          '最後のあがき',
          ['最多票になった人も、不足資源の個人カード・ほら貝・信号拳銃＋弾丸で助かることができます。']
        )
      )
      if (isAccusedMe) {
        const acts = el('div', 'row-flex')
        if (me?.characterId === 'glutton' && (s.shortage.stage === 'food' || s.shortage.stage === 'escape_food')) {
          acts.appendChild(btn('🍽️木2食', 'btn-amber btn-sm', () => this.dispatchIntent({ type: 'LAST_STAND_GLUTTON_EAT_WOOD' })))
        }
        acts.appendChild(btn('観念して脱落する', 'btn-danger btn-flex', () => this.dispatchIntent({ type: 'LAST_STAND_FORFEIT' })))
        box.appendChild(acts)
      } else {
        box.appendChild(el('div', 'muted-note', `⏳ ${acc.name} の対応待ち…`))
      }
      parent.appendChild(box)
      return
    }

    if (s.phase === 'GAME_OVER' && s.gameOver) {
      const go = s.gameOver
      const win = go.outcome === 'escaped'
      box.appendChild(
        makeHead(
          win ? '🎉 脱出成功！' : '💀 生還失敗…',
          '試合結果詳細',
          [go.reason, ...s.players.map((p) => `${p.name}: +${go.scores[p.id] ?? 0}pt (累計${p.score}pt)`)]
        )
      )
      box.appendChild(el('div', 'muted-note', go.reason))

      const rGrid = el('div', `result-grid ${s.players.length > 6 ? 'many-results' : ''}`)
      for (const p of s.players) {
        const survived = go.survivorIds.includes(p.id)
        const rRow = el('div', `result-row ${survived ? 'is-survivor' : ''}`)
        rRow.appendChild(el('span', 'player-name', `${survived ? '⛵' : '💀'} ${p.name}`))
        rRow.appendChild(el('span', 'res-sub', `+${go.scores[p.id] ?? 0}pt (計${p.score})`))
        rGrid.appendChild(rRow)
      }
      box.appendChild(rGrid)

      const btns = el('div', 'row-flex')
      if (this.hostSession) {
        btns.appendChild(btn('🔄 もう1戦', 'btn-primary btn-flex', () => this.dispatchIntent({ type: 'RESTART_MATCH' })))
      }
      btns.appendChild(
        btn('🏠 タイトルへ', 'btn-sm', () => {
          this.cleanupSessions()
          this.screen = 'title'
          this.render()
        })
      )
      box.appendChild(btns)
      parent.appendChild(box)
      return
    }

    parent.appendChild(box)
  }

  private renderHandTray(parent: HTMLElement, _s: GameState, me: PlayerState): void {
    const box = el('div', 'hand-section')
    const head = el('div', 'phase-head')
    head.appendChild(el('div', 'phase-title', `🃏 手札 (${me.hand.length}枚)`))
    head.appendChild(el('span', 'res-sub', 'タップで使用・譲渡'))
    box.appendChild(head)

    const grid = el('div', 'hand-grid')
    if (me.hand.length === 0) {
      grid.appendChild(el('div', 'res-sub', '手札なし'))
    } else {
      for (const c of me.hand) {
        const def = CARD_BY_ID[c.cardId]
        if (!def) continue
        const tile = el('button', `hand-item cat-${def.category}`)
        tile.type = 'button'
        tile.appendChild(el('div', 'hand-item-title', `${def.icon} ${def.name}`))
        tile.appendChild(el('div', 'hand-item-sub', def.shortText))
        tile.addEventListener('click', () => {
          this.selectedCardUid = c.uid
          sound.play('click')
          this.render()
        })
        grid.appendChild(tile)
      }
    }
    box.appendChild(grid)
    parent.appendChild(box)
  }

  private renderChatBox(parent: HTMLElement, s: GameState, me?: PlayerState): void {
    const box = el('div', 'chat-bar')

    const latest = s.chat[s.chat.length - 1]
    const latestBtn = el(
      'button',
      'chat-latest-line',
      latest ? `💬 ${latest.playerName}: ${latest.text}` : '💬 発言・履歴を見る（タップ）'
    )
    latestBtn.type = 'button'
    latestBtn.addEventListener('click', () => {
      this.showChatHistoryModal = true
      sound.play('click')
      this.render()
    })
    box.appendChild(latestBtn)

    const row = el('div', 'chat-input-row')
    row.appendChild(
      btn('💬定型', 'btn-sm btn-amber', () => {
        this.showPhraseModal = true
        sound.play('click')
        this.render()
      })
    )
    const inp = el('input', 'text-input chat-text-input')
    inp.type = 'text'
    inp.maxLength = 100
    inp.placeholder = me ? `${me.name} として発言…` : '発言…'
    inp.value = this.chatInputVal
    inp.addEventListener('input', () => {
      this.chatInputVal = inp.value
    })
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && this.chatInputVal.trim()) {
        const txt = this.chatInputVal
        this.chatInputVal = ''
        this.dispatchIntent({ type: 'SEND_CHAT', text: txt })
      }
    })
    row.appendChild(inp)
    row.appendChild(
      btn('送信', 'btn-sm btn-primary', () => {
        if (!this.chatInputVal.trim()) return
        const txt = this.chatInputVal
        this.chatInputVal = ''
        this.dispatchIntent({ type: 'SEND_CHAT', text: txt })
      })
    )
    box.appendChild(row)
    parent.appendChild(box)
  }

  // ===== Tap-to-Reveal Modals =====
  private renderWoodRiskModal(parent: HTMLElement, s: GameState, me: PlayerState): void {
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')
    const close = () => {
      this.showWoodModal = false
      this.render()
    }

    const safeAmt = me.equipped.some((c) => c.cardId === 'hand_axe') ? 2 : 1
    const pct = Math.round((this.woodExtraBalls / 6) * 100)

    modal.appendChild(el('div', 'phase-title', '🪵 森へ伐採に行く'))
    modal.appendChild(
      el('div', 'muted-note', `安全分 +${safeAmt}本に加え、追加で1〜5玉引けます。黒玉(毒ヘビ)が出ると追加分0＆毒マヒになります。`)
    )

    const riskHead = el('div', 'phase-head')
    riskHead.appendChild(el('span', 'res-sub', `現在木材 ${s.wood}/${WOOD_PER_RAFT} · いかだ ${s.rafts}`))
    riskHead.appendChild(el('span', `tag ${pct >= 50 ? 'tag-danger' : 'tag-warn'}`, `黒玉確率 ${pct}%`))
    modal.appendChild(riskHead)

    const pills = el('div', 'risk-pills')
    for (let k = 0; k <= 5; k++) {
      const rb = el('button', `risk-pill ${this.woodExtraBalls === k ? 'selected' : ''}`, k === 0 ? '安全0' : `+${k}玉`)
      rb.type = 'button'
      rb.addEventListener('click', () => {
        this.woodExtraBalls = k
        sound.play('click')
        this.render()
      })
      pills.appendChild(rb)
    }
    modal.appendChild(pills)

    modal.appendChild(
      btn(`🪵 伐採を実行 (+${safeAmt}〜+${safeAmt + this.woodExtraBalls}本)`, 'btn-amber btn-block', () => {
        this.showWoodModal = false
        this.dispatchIntent({ type: 'ACTION_WOOD', extraBalls: this.woodExtraBalls })
      })
    )
    modal.appendChild(btn('キャンセル', 'btn-sm', close))

    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close()
    })
    parent.appendChild(backdrop)
  }

  private renderResourceModal(parent: HTMLElement, s: GameState, needW: number, needF: number, needR: number): void {
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')
    const close = () => {
      this.showResourceModal = false
      this.render()
    }

    modal.appendChild(el('div', 'phase-title', '📊 島の資源と脱出条件'))
    modal.appendChild(el('div', '', `💧 水：${s.water} / ${RESOURCE_MAX}（今夜消費 ${needW} · 脱出にはさらに人数分）`))
    modal.appendChild(el('div', '', `🐟 食料：${s.food} / ${RESOURCE_MAX}（今夜消費 ${needF} · 脱出にはさらに人数分）`))
    modal.appendChild(el('div', '', `🪵 木材：${s.wood} / ${WOOD_PER_RAFT}（6本でいかだ1席完成）`))
    modal.appendChild(el('div', '', `🛶 いかだ：${s.rafts} 席（生存者必要席数 ${needR}）`))
    modal.appendChild(el('div', 'muted-note', '毎晩の水と食料を配ったあと、「いかだ・水・食料」がすべて生存人数以上あれば全員で脱出勝利！'))
    modal.appendChild(btn('閉じる', 'btn-sm', close))

    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close()
    })
    parent.appendChild(backdrop)
  }

  private renderPhraseModal(parent: HTMLElement): void {
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')
    const close = () => {
      this.showPhraseModal = false
      this.render()
    }

    modal.appendChild(el('div', 'phase-title', '💬 定型文で交渉・アピール'))
    const grid = el('div', 'vote-grid')
    for (const phrase of QUICK_PHRASES) {
      grid.appendChild(
        btn(phrase, 'btn-sm', () => {
          this.showPhraseModal = false
          this.dispatchIntent({ type: 'SEND_CHAT', text: phrase })
        })
      )
    }
    modal.appendChild(grid)
    modal.appendChild(btn('閉じる', 'btn-sm', close))

    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close()
    })
    parent.appendChild(backdrop)
  }

  private renderChatHistoryModal(parent: HTMLElement, s: GameState): void {
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')
    const close = () => {
      this.showChatHistoryModal = false
      this.render()
    }

    modal.appendChild(el('div', 'phase-title', '💬 会話履歴'))
    if (s.chat.length === 0) {
      modal.appendChild(el('div', 'muted-note', 'まだ発言はありません。'))
    } else {
      for (const m of s.chat) {
        const line = el('div', '')
        line.appendChild(el('strong', '', `${m.playerName}: `))
        line.appendChild(document.createTextNode(m.text))
        modal.appendChild(line)
      }
    }
    modal.appendChild(btn('閉じる', 'btn-sm', close))

    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close()
    })
    parent.appendChild(backdrop)
  }

  private renderInfoModal(parent: HTMLElement, info: { title: string; lines: string[] }): void {
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')
    const close = () => {
      this.infoModal = null
      this.render()
    }

    modal.appendChild(el('div', 'phase-title', info.title))
    for (const line of info.lines) {
      modal.appendChild(el('div', '', line))
    }
    modal.appendChild(btn('閉じる', 'btn-sm', close))

    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close()
    })
    parent.appendChild(backdrop)
  }

  private renderCardModal(parent: HTMLElement, s: GameState, me: PlayerState): void {
    const card = me.hand.find((c) => c.uid === this.selectedCardUid)
    if (!card) {
      this.selectedCardUid = null
      return
    }
    const def = CARD_BY_ID[card.cardId]!
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')

    modal.appendChild(el('div', 'phase-title', `${def.icon} ${def.name}`))
    modal.appendChild(el('span', 'tag', def.category === 'permanent' ? '永続装備' : def.category === 'resource' ? '資源カード' : def.category === 'useless' ? 'ハズレ（ブラフ）' : '特殊カード'))
    modal.appendChild(el('p', '', def.description))

    const closeModal = () => {
      this.selectedCardUid = null
      this.render()
    }

    if (def.category === 'permanent') {
      modal.appendChild(
        btn('🛠️ 手元に装備する', 'btn-primary btn-block', () => {
          this.selectedCardUid = null
          this.dispatchIntent({ type: 'PLAY_CARD', cardUid: card.uid })
        })
      )
    } else if (def.category === 'resource') {
      const ctx = s.shortage
      const inLastStandForMe = s.phase === 'LAST_STAND' && ctx?.accusedPlayerId === me.id
      if (inLastStandForMe || ctx?.zeroStockNoVote) {
        modal.appendChild(
          btn('🛡️ 自分の生存ために使う', 'btn-amber btn-block', () => {
            this.selectedCardUid = null
            this.dispatchIntent({ type: 'PLAY_CARD', cardUid: card.uid, extraArg: 'personal' })
          })
        )
      }
      modal.appendChild(
        btn('✨ 共有在庫に使う', 'btn-primary btn-block', () => {
          this.selectedCardUid = null
          this.dispatchIntent({ type: 'PLAY_CARD', cardUid: card.uid, extraArg: 'shared' })
        })
      )
    } else if (def.timing !== 'passive') {
      if (def.targetType === 'none') {
        modal.appendChild(
          btn('🔥 このカードを使う', 'btn-primary btn-block', () => {
            this.selectedCardUid = null
            this.dispatchIntent({ type: 'PLAY_CARD', cardUid: card.uid })
          })
        )
      } else {
        modal.appendChild(el('div', 'res-sub', '対象を選んで使用：'))
        const tGrid = el('div', 'vote-grid')
        const targets = s.players.filter((p) => {
          if (def.targetType === 'dead') return !p.alive
          if (!p.alive) return false
          if (def.targetType === 'alive_other' || def.targetType === 'permanent_other') {
            if (p.id === me.id) return false
            if (def.targetType === 'permanent_other' && p.equipped.length === 0) return false
          }
          return true
        })
        for (const t of targets) {
          tGrid.appendChild(
            btn(t.name, 'btn-danger btn-sm', () => {
              this.selectedCardUid = null
              this.dispatchIntent({ type: 'PLAY_CARD', cardUid: card.uid, targetId: t.id })
            })
          )
        }
        if (targets.length === 0) modal.appendChild(el('div', 'res-sub', '対象にできるプレイヤーがいません'))
        else modal.appendChild(tGrid)
      }
    }

    if (!me.sick && me.alive) {
      modal.appendChild(el('div', 'res-sub', '🤝 仲間に渡す（裏向き譲渡）：'))
      const gGrid = el('div', 'vote-grid')
      for (const other of s.players.filter((p) => p.alive && p.id !== me.id)) {
        gGrid.appendChild(
          btn(`${other.name}へ渡す`, 'btn-sm', () => {
            this.selectedCardUid = null
            this.dispatchIntent({ type: 'OFFER_TRADE', toId: other.id, cardUid: card.uid })
          })
        )
      }
      modal.appendChild(gGrid)
    }

    modal.appendChild(btn('閉じる', 'btn-sm', closeModal))
    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal()
    })
    parent.appendChild(backdrop)
  }

  private renderPlayerInspectModal(parent: HTMLElement, s: GameState, me?: PlayerState): void {
    const p = s.players.find((x) => x.id === this.inspectPlayerId)
    if (!p) {
      this.inspectPlayerId = null
      return
    }
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')

    const close = () => {
      this.inspectPlayerId = null
      this.hypnotistFirstId = null
      this.render()
    }

    modal.appendChild(el('div', 'phase-title', `${p.name} の情報`))
    if (p.isCpu && p.personality) {
      const pSpec = CPU_PERSONALITY_SPECS[p.personality]
      if (pSpec) {
        modal.appendChild(
          el('div', `tag ${pSpec.isAggressive ? 'tag-danger' : ''}`, `性格：${pSpec.icon} ${pSpec.label}`)
        )
        modal.appendChild(el('div', 'muted-note', pSpec.description))
      }
    }
    if (p.characterId) {
      const ch = CHAR_BY_ID[p.characterId]
      if (ch) {
        modal.appendChild(el('div', 'tag tag-good', `${ch.icon} ${ch.name}`))
        modal.appendChild(el('div', '', ch.description))
      }
    }

    if (p.equipped.length > 0) {
      modal.appendChild(el('div', 'res-sub', '装備中カード：'))
      for (const eq of p.equipped) {
        const d = CARD_BY_ID[eq.cardId]
        if (d) modal.appendChild(el('div', 'tag tag-warn', `${d.icon} ${d.name}: ${d.shortText}`))
      }
    }

    const peeked = s.knownEnemyHands?.[p.id]
    const visibleCards: CardInstance[] = p.hand.length > 0 ? p.hand : peeked ?? []
    if (visibleCards.length > 0) {
      modal.appendChild(el('div', 'res-sub', p.id === me?.id ? '手札：' : '判明している手札：'))
      const list = el('div', 'vote-grid')
      for (const vc of visibleCards) {
        const d = CARD_BY_ID[vc.cardId]
        if (d) list.appendChild(el('span', 'tag', `${d.icon} ${d.name}`))
      }
      modal.appendChild(list)
    }

    if (me && p.id === me.id && me.alive && !me.sick && me.characterId) {
      const ch = CHAR_BY_ID[me.characterId]
      if (ch && !(ch.oncePerGame && me.characterUsedOnce)) {
        if (me.characterId === 'magician' && me.hand.length >= 2) {
          modal.appendChild(el('div', 'res-sub', '🎩 手品師：手札2枚を資源+2に変換'))
          const mRow = el('div', 'row-flex')
          mRow.appendChild(btn('水+2', 'btn-sm btn-primary', () => { close(); this.dispatchIntent({ type: 'USE_CHAR_ABILITY', arg: 'water' }) }))
          mRow.appendChild(btn('食料+2', 'btn-sm btn-blue', () => { close(); this.dispatchIntent({ type: 'USE_CHAR_ABILITY', arg: 'food' }) }))
          mRow.appendChild(btn('木材+2', 'btn-sm btn-amber', () => { close(); this.dispatchIntent({ type: 'USE_CHAR_ABILITY', arg: 'wood' }) }))
          modal.appendChild(mRow)
        } else if (me.characterId === 'time_traveler' && s.discardPile.length > 0) {
          modal.appendChild(
            btn('⏳ 捨て札から直近1枚を回収', 'btn-primary', () => {
              close()
              this.dispatchIntent({ type: 'USE_CHAR_ABILITY' })
            })
          )
        } else if (me.characterId === 'salesperson' && !me.salespersonUsedThisRound && me.hand.length > 0) {
          modal.appendChild(el('div', 'res-sub', '🧳 行商人：他者とランダム1枚交換'))
          const sGrid = el('div', 'vote-grid')
          for (const o of s.players.filter((x) => x.alive && x.id !== me.id && x.handCount > 0)) {
            sGrid.appendChild(btn(`${o.name}と交換`, 'btn-sm btn-amber', () => { close(); this.dispatchIntent({ type: 'USE_CHAR_ABILITY', targetId: o.id }) }))
          }
          modal.appendChild(sGrid)
        } else if (me.characterId === 'naturist') {
          modal.appendChild(el('div', 'res-sub', '🌴 開放主義者：1人の手札を全員へ公開'))
          const nGrid = el('div', 'vote-grid')
          for (const o of s.players.filter((x) => x.alive && x.id !== me.id)) {
            nGrid.appendChild(btn(`${o.name}を公開`, 'btn-sm btn-amber', () => { close(); this.dispatchIntent({ type: 'USE_CHAR_ABILITY', targetId: o.id }) }))
          }
          modal.appendChild(nGrid)
        } else if (me.characterId === 'hypnotist') {
          modal.appendChild(el('div', 'res-sub', '🌀 催眠師：他の2人の能力を入替（2人選択）'))
          const hGrid = el('div', 'vote-grid')
          for (const o of s.players.filter((x) => x.alive && x.id !== me.id)) {
            const selected = this.hypnotistFirstId === o.id
            hGrid.appendChild(
              btn(`${selected ? '✓' : ''}${o.name}`, selected ? 'btn-sm btn-primary' : 'btn-sm', () => {
                if (!this.hypnotistFirstId) {
                  this.hypnotistFirstId = o.id
                  this.render()
                } else if (this.hypnotistFirstId !== o.id) {
                  const first = this.hypnotistFirstId
                  close()
                  this.dispatchIntent({ type: 'USE_CHAR_ABILITY', targetId: first, targetId2: o.id })
                }
              })
            )
          }
          modal.appendChild(hGrid)
        }
      }
    }

    modal.appendChild(btn('閉じる', 'btn-sm', close))
    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close()
    })
    parent.appendChild(backdrop)
  }

  private renderPeekModal(parent: HTMLElement, peek: { targetName: string; cards: CardInstance[] }): void {
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')
    modal.appendChild(el('div', 'phase-title', `🔭 ${peek.targetName} の手札`))
    const list = el('div', 'vote-grid')
    if (peek.cards.length === 0) {
      modal.appendChild(el('div', '', '手札は0枚です。'))
    } else {
      for (const c of peek.cards) {
        const d = CARD_BY_ID[c.cardId]
        if (d) list.appendChild(el('span', 'tag', `${d.icon} ${d.name}`))
      }
      modal.appendChild(list)
    }
    modal.appendChild(btn('確認した', 'btn-primary', () => this.dispatchIntent({ type: 'DISMISS_PEEK' })))
    backdrop.appendChild(modal)
    parent.appendChild(backdrop)
  }

  private renderLogsModal(parent: HTMLElement, s: GameState): void {
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')
    modal.appendChild(el('div', 'phase-title', '📜 島の記録（ログ）'))
    for (const entry of s.logs) {
      const row = el('div', 'muted-note', `[Day${entry.round}] ${entry.text}`)
      if (entry.tone === 'danger') row.style.color = '#dc2626'
      else if (entry.tone === 'good') row.style.color = '#0f766e'
      modal.appendChild(row)
    }
    modal.appendChild(
      btn('閉じる', 'btn-sm', () => {
        this.showLogsModal = false
        this.render()
      })
    )
    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this.showLogsModal = false
        this.render()
      }
    })
    parent.appendChild(backdrop)
  }

  private renderGuideModal(parent: HTMLElement): void {
    const backdrop = el('div', 'modal-backdrop')
    const modal = el('div', 'modal-card')
    modal.appendChild(el('div', 'phase-title', '📖 ルール・図鑑'))

    const tabs = el('div', 'row-flex')
    const addTab = (id: typeof this.guideTab, label: string) => {
      tabs.appendChild(
        btn(label, this.guideTab === id ? 'btn-sm btn-primary' : 'btn-sm', () => {
          this.guideTab = id
          this.render()
        })
      )
    }
    addTab('rules', '基本')
    addTab('cards', `漂着品(${CARD_DEFS.length})`)
    addTab('chars', `キャラ(${CHARACTER_DEFS.length})`)
    addTab('events', `イベント(${EVENT_DEFS.length})`)
    modal.appendChild(tabs)

    if (this.guideTab === 'rules') {
      const rules = [
        '【勝利条件】毎晩の水・食料消費後、「生存人数分のいかだ」「航海用の水×人数」「航海用の食料×人数」が揃えば脱出勝利！',
        '【大嵐の期限】天候の山札の下半分に1枚だけ「破滅の大嵐」が潜んでいます。嵐が出た日の終わりに脱出できなければ全員敗北（人数を投票や銃で減らしてでも脱出必須）。',
        '【1日の流れ】①リーダー交代(2日目〜右隣) → ②(拡張)イベント → ③天候公開 → ④各人1アクション(釣り/水汲み/伐採/難破船探索) → ⑤水＆食料消費(不足は投票) → ⑥脱出判定。',
        '【伐採と毒ヘビ】伐採は安全に木+1。追加で1〜5玉引けばその分増えるが、黒玉(1/6)を引くと毒マヒになり翌日まで動けません。',
        '【投票と裏切り】手札はいつでも使用・譲渡可能。投票で最多票になっても、不足資源カードやほら貝、信号拳銃で助かることができます！',
      ]
      for (const r of rules) modal.appendChild(el('div', 'muted-note', r))
    } else if (this.guideTab === 'cards') {
      for (const c of CARD_DEFS) {
        modal.appendChild(el('div', 'muted-note', `${c.icon} ${c.name} (${c.count}枚/${c.set === 'base' ? '基本' : '拡張'}): ${c.description}`))
      }
    } else if (this.guideTab === 'chars') {
      for (const ch of CHARACTER_DEFS) {
        modal.appendChild(el('div', 'muted-note', `${ch.icon} ${ch.name} (${ch.minPlayers}+人): ${ch.description}`))
      }
    } else {
      for (const ev of EVENT_DEFS) {
        modal.appendChild(el('div', 'muted-note', `[Lv.${ev.level}] ${ev.icon} ${ev.name}: ${ev.description}`))
      }
    }

    modal.appendChild(
      btn('閉じる', 'btn-sm', () => {
        this.showGuideModal = false
        this.render()
      })
    )
    backdrop.appendChild(modal)
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this.showGuideModal = false
        this.render()
      }
    })
    parent.appendChild(backdrop)
  }

  public getDebugCpuNames(): readonly string[] {
    return CPU_NAMES
  }
}

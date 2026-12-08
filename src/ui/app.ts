import QRCode from 'qrcode'
import { AVATARS, CPU_NAMES, QUICK_PHRASES, RESOURCE_MAX, WOOD_PER_RAFT } from '../data/constants'
import { CARD_BY_ID, CARD_DEFS } from '../data/cards'
import { CHAR_BY_ID, CHARACTER_DEFS } from '../data/characters'
import { EVENT_BY_ID, EVENT_DEFS } from '../data/events'
import type { ActionType, CardInstance, ClientIntent, GameMode, GameOptions, GameState, PlayerState } from '../game/types'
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
  private selectedCardUid: string | null = null
  private inspectPlayerId: string | null = null
  private showLogsModal = false
  private showGuideModal = false
  private guideTab: 'rules' | 'cards' | 'chars' | 'events' = 'rules'
  private showPhrasePicker = false
  private chatInputVal = ''
  private revealedPassPlayerId: string | null = null
  private toastText: string | null = null
  private toastTimer: number | null = null
  private passHumanNameInput = ''
  private hypnotistFirstId: string | null = null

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
    }, 3200)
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
    this.islandCanvas?.stop()
    this.islandCanvas = null

    const scrollTop = this.root.querySelector('.play-body')?.scrollTop ?? 0
    this.root.replaceChildren()
    const wrapper = el('div', 'app-root')

    if (this.screen === 'title') {
      this.renderTitle(wrapper)
    } else if (this.screen === 'lobby') {
      this.renderLobby(wrapper)
    } else {
      this.renderPlay(wrapper)
    }

    if (this.showGuideModal) this.renderGuideModal(wrapper)
    if (this.showLogsModal && this.viewState) this.renderLogsModal(wrapper, this.viewState)
    if (this.toastText) {
      wrapper.appendChild(el('div', 'toast-msg', this.toastText))
    }

    this.root.appendChild(wrapper)

    const body = wrapper.querySelector('.play-body')
    if (body && scrollTop > 0) body.scrollTop = scrollTop
  }

  // ===== TITLE SCREEN =====
  private renderTitle(parent: HTMLElement): void {
    const wrap = el('div', 'title-screen')

    // Hero card with live island canvas
    const hero = el('div', 'card-box hero-card')
    const canvasWrap = el('div', 'hero-canvas-wrap')
    const canvas = el('canvas', 'hero-canvas')
    canvasWrap.appendChild(canvas)

    const overlay = el('div', 'hero-title-overlay')
    overlay.appendChild(el('h1', 'hero-logo', 'DRIFTWOOD'))
    overlay.appendChild(el('p', 'hero-sub', '嵐の前の漂流記 — ニセ協力サバイバル'))
    canvasWrap.appendChild(overlay)
    hero.appendChild(canvasWrap)

    // Profile row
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
    hero.appendChild(prof)
    wrap.appendChild(hero)

    // Mode Buttons
    const modes = el('div', 'mode-grid')

    const soloCard = el('button', 'btn mode-card btn-primary')
    soloCard.type = 'button'
    soloCard.appendChild(el('span', 'mode-icon', '🤖'))
    const soloTxt = el('div')
    soloTxt.appendChild(el('div', 'mode-title', 'ソロ / CPUとサバイバル'))
    soloTxt.appendChild(el('div', 'mode-desc', '個性派CPUたちと協力＆裏切りの心理戦！拡張ON/OFFも自由'))
    soloCard.appendChild(soloTxt)
    soloCard.addEventListener('click', () => this.openLobby('solo'))
    modes.appendChild(soloCard)

    // Online Mode Card
    const onlineCard = el('div', 'card-box')
    const onlineHeader = el('div', 'mode-card')
    onlineHeader.style.padding = '0'
    onlineHeader.appendChild(el('span', 'mode-icon', '🌐'))
    const onTxt = el('div')
    onTxt.appendChild(el('div', 'mode-title', 'オンライン対戦（各自のスマホで）'))
    onTxt.appendChild(el('div', 'mode-desc', 'テーブル中央画面なし！各自の手元に島全体＋秘密の手札を表示（不足枠はCPU補充可）'))
    onlineHeader.appendChild(onTxt)
    onlineCard.appendChild(onlineHeader)

    const onlineBtns = el('div', 'join-row')
    onlineBtns.appendChild(
      btn('部屋を作る (WebRTC)', 'btn-blue btn-block', () => this.openLobby('online', 'peerjs'))
    )
    onlineBtns.appendChild(
      btn('同一ブラウザテスト', 'btn-sm', () => this.openLobby('online', 'local'))
    )
    onlineCard.appendChild(onlineBtns)

    const joinRow = el('div', 'join-row')
    const codeInput = el('input', 'text-input')
    codeInput.type = 'text'
    codeInput.maxLength = 8
    codeInput.placeholder = '部屋コード入力 (例: A7K9P)'
    codeInput.value = this.joinCodeInput
    codeInput.addEventListener('input', () => {
      this.joinCodeInput = codeInput.value.toUpperCase()
    })
    joinRow.appendChild(codeInput)
    joinRow.appendChild(
      btn('参加する', 'btn-amber', () => this.joinOnlineRoom(this.joinCodeInput, this.netKind))
    )
    onlineCard.appendChild(joinRow)

    // Quick local join option if URL has room
    if (this.joinCodeInput) {
      const hint = el('div', 'mode-desc', `招待コード「${this.joinCodeInput}」を検出しました。「参加する」で入室できます。`)
      hint.style.marginTop = '6px'
      hint.style.color = '#0f766e'
      hint.style.fontWeight = '700'
      onlineCard.appendChild(hint)
    }

    modes.appendChild(onlineCard)

    const passCard = el('button', 'btn mode-card btn-amber')
    passCard.type = 'button'
    passCard.appendChild(el('span', 'mode-icon', '📱'))
    const passTxt = el('div')
    passTxt.appendChild(el('div', 'mode-title', '1台でパス＆プレイ'))
    passTxt.appendChild(el('div', 'mode-desc', '覗き見防止カバー付きで1台のスマホを順番に回してプレイ'))
    passCard.appendChild(passTxt)
    passCard.addEventListener('click', () => this.openLobby('pass_and_play'))
    modes.appendChild(passCard)

    wrap.appendChild(modes)

    const footerRow = el('div', 'join-row')
    footerRow.appendChild(
      btn('📖 ルール・カード図鑑', 'btn-block', () => {
        this.showGuideModal = true
        this.render()
      })
    )
    wrap.appendChild(footerRow)

    parent.appendChild(wrap)

    // Initialize animated island hero
    this.islandCanvas = new IslandCanvas(canvas)
    this.islandCanvas.setQuality(this.quality)
    this.islandCanvas.setState(null)
    this.islandCanvas.start()
  }

  // ===== LOBBY SCREEN =====
  private renderLobby(parent: HTMLElement): void {
    const s = this.viewState
    const wrap = el('div', 'lobby-wrap')

    const topRow = el('div', 'join-row')
    topRow.appendChild(
      btn('← タイトルへ', 'btn-sm', () => {
        this.cleanupSessions()
        this.screen = 'title'
        this.render()
      })
    )
    topRow.appendChild(
      btn('📖 ルール図鑑', 'btn-sm', () => {
        this.showGuideModal = true
        this.render()
      })
    )
    wrap.appendChild(topRow)

    if (!s) {
      const waitBox = el('div', 'card-box')
      waitBox.appendChild(el('div', 'phase-title', '接続中…'))
      const statusTxt =
        this.transportStatus.kind === 'connecting'
          ? this.transportStatus.detail
          : this.transportStatus.kind === 'error'
            ? this.transportStatus.message
            : '部屋情報を待機しています…'
      waitBox.appendChild(el('p', '', statusTxt))
      wrap.appendChild(waitBox)
      parent.appendChild(wrap)
      return
    }

    const isHost = Boolean(this.hostSession)

    // Room Code & QR if online
    if (s.mode === 'online') {
      const banner = el('div', 'card-box room-banner')
      const left = el('div')
      left.appendChild(el('div', 'mode-desc', this.netKind === 'local' ? '同一ブラウザテスト部屋コード' : 'オンライン部屋コード'))
      left.appendChild(el('div', 'room-code-big', s.roomCode))

      const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${s.roomCode}${this.netKind === 'local' ? '&net=local' : ''}`
      const copyBtn = btn('🔗 招待URLコピー', 'btn-sm btn-primary', () => {
        navigator.clipboard?.writeText(inviteUrl).catch(() => {})
        this.showToast('招待URLをコピーしました！')
      })
      copyBtn.style.marginTop = '6px'
      left.appendChild(copyBtn)
      banner.appendChild(left)

      const qrBox = el('div', 'qr-box')
      const qrCanvas = el('canvas')
      qrBox.appendChild(qrCanvas)
      qrBox.appendChild(el('div', 'res-sub', 'スマホで読み取り参加'))
      banner.appendChild(qrBox)

      wrap.appendChild(banner)
      QRCode.toCanvas(qrCanvas, inviteUrl, { width: 120, margin: 1 }).catch(() => {})
    }

    // Players Card
    const playersCard = el('div', 'card-box')
    const pHead = el('div', 'phase-head')
    pHead.appendChild(el('div', 'phase-title', `漂流メンバー (${s.players.length} / 12人)`))
    if (isHost) {
      const addBtns = el('div', 'top-right')
      addBtns.appendChild(
        btn('+CPU', 'btn-sm btn-amber', () => this.dispatchIntent({ type: 'ADD_CPU', count: 1 }), s.players.length >= 12)
      )
      if (s.mode === 'solo') {
        addBtns.appendChild(
          btn('6人にする', 'btn-sm', () => {
            const need = Math.max(0, 6 - s.players.length)
            if (need > 0) this.dispatchIntent({ type: 'ADD_CPU', count: need })
          }, s.players.length >= 6)
        )
      }
      pHead.appendChild(addBtns)
    }
    playersCard.appendChild(pHead)

    const pGrid = el('div', 'lobby-players-grid')
    pGrid.style.marginTop = '8px'
    for (const p of s.players) {
      const chip = el('div', 'lobby-player-chip')
      chip.appendChild(createAvatarSvg(p.avatarId, 'happy'))
      const info = el('div')
      info.style.flex = '1'
      info.style.minWidth = '0'
      const nm = el('div', 'player-name', p.name)
      const role = el('div', 'res-sub', p.isHost ? '👑 ホスト' : p.isCpu ? '🤖 CPU' : '🧑 プレイヤー')
      info.appendChild(nm)
      info.appendChild(role)
      chip.appendChild(info)
      if (isHost && !p.isHost) {
        chip.appendChild(
          btn('×', 'btn-sm', () => this.dispatchIntent({ type: 'REMOVE_PLAYER', targetId: p.id }))
        )
      }
      pGrid.appendChild(chip)
    }
    playersCard.appendChild(pGrid)

    if (isHost && s.mode === 'pass_and_play') {
      const addRow = el('div', 'join-row')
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
      playersCard.appendChild(addRow)
    }

    wrap.appendChild(playersCard)

    // Rules & Expansion Toggles
    const rulesCard = el('div', 'card-box')
    rulesCard.appendChild(el('div', 'phase-title', 'ルール・拡張モジュール設定'))
    const tList = el('div', 'toggle-list')
    tList.style.marginTop = '8px'

    const addToggle = (label: string, val: boolean, key: keyof GameOptions) => {
      const row = el('div', 'toggle-row')
      row.appendChild(el('span', '', label))
      const toggleBtn = btn(val ? 'ON' : 'OFF', val ? 'btn-sm btn-primary' : 'btn-sm', () => {
        this.dispatchIntent({ type: 'UPDATE_OPTIONS', options: { [key]: !val } })
      }, !isHost)
      row.appendChild(toggleBtn)
      tList.appendChild(row)
    }

    addToggle('拡張：漂着品カード +20枚', s.options.useExpansionCards, 'useExpansionCards')
    addToggle('拡張：キャラクター固有能力 (20種)', s.options.useExpansionCharacters, 'useExpansionCharacters')
    addToggle('拡張：島の先客イベント (Lv1〜3)', s.options.useExpansionEvents, 'useExpansionEvents')
    addToggle('死者の声（脱落者も投票参加）', s.options.voiceOfTheDead, 'voiceOfTheDead')

    const tourRow = el('div', 'toggle-row')
    tourRow.appendChild(el('span', '', 'トーナメント得点方式'))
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
    rulesCard.appendChild(tList)
    wrap.appendChild(rulesCard)

    if (isHost) {
      wrap.appendChild(
        btn(
          `🏝️ サバイバル開始！ (${s.players.length}人)`,
          'btn-primary btn-block',
          () => this.dispatchIntent({ type: 'START_GAME' }),
          s.players.length < 3
        )
      )
    } else {
      wrap.appendChild(el('div', 'card-box', '⏳ ホストがゲームを開始するのを待っています…'))
    }

    parent.appendChild(wrap)
  }

  // ===== PLAY SCREEN =====
  private renderPlay(parent: HTMLElement): void {
    const s = this.getEffectiveState()
    if (!s) return

    const me = s.players.find((p) => p.id === (s.viewerId ?? this.localHumanId))
    const shell = el('div', 'play-shell')

    // Pass & Play Privacy Cover
    if (s.mode === 'pass_and_play' && s.phase !== 'GAME_OVER') {
      const targetId = this.getCurrentActiveViewerId(s)
      const targetP = s.players.find((p) => p.id === targetId)
      if (targetP && this.revealedPassPlayerId !== targetId) {
        const shield = el('div', 'privacy-shield')
        shield.appendChild(el('div', 'pill pill-warn', `Day ${s.round} · パス＆プレイ`))
        const h2 = el('h2', '', `📱 「${targetP.name}」さんに渡してください`)
        shield.appendChild(h2)
        shield.appendChild(el('p', '', '他の人に手札が見えないよう切り替えています。'))
        shield.appendChild(
          btn('タップして操作画面を開く', 'btn-amber', () => {
            this.revealedPassPlayerId = targetId
            sound.play('click')
            this.render()
          })
        )
        parent.appendChild(shield)
        return
      }
    }

    // 1. Top Bar
    const top = el('div', 'top-bar')
    const tLeft = el('div', 'top-left')
    tLeft.appendChild(el('span', 'pill pill-good', `Day ${s.round}`))
    if (s.currentWeather) {
      const wTxt = s.currentWeather.isHurricane
        ? '⛈️ 嵐到来！'
        : `${s.currentWeather.rain === 0 ? '☀️' : '🌧️'} 雨${Math.min(3, s.currentWeather.rain + s.roundMods.rainBonusFromDance)}`
      tLeft.appendChild(el('span', `pill ${s.currentWeather.isHurricane ? 'pill-danger' : s.currentWeather.rain === 0 ? 'pill-warn' : ''}`, wTxt))
    }
    if (me) {
      tLeft.appendChild(el('span', 'pill pill-me', `👤${me.name}`))
    }
    top.appendChild(tLeft)

    const tRight = el('div', 'top-right')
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
    shell.appendChild(top)

    // 2. Main Split Body
    const body = el('div', 'play-body')
    const colBoard = el('div', 'col-board')
    const colControls = el('div', 'col-controls')

    // Live Island Diorama + Resource Bar
    const islandCard = el('div', 'card-box island-card')
    const canvasBox = el('div', 'island-canvas-box')
    const canvas = el('canvas', 'island-canvas')
    canvasBox.appendChild(canvas)

    const hudOverlay = el('div', 'island-hud-overlay')
    const leader = s.players[s.leaderIndex]
    if (leader) {
      hudOverlay.appendChild(el('span', 'pill', `👑 親: ${leader.name}`))
    }
    const living = s.players.filter((p) => p.alive)
    hudOverlay.appendChild(el('span', 'pill', `生存 ${living.length}/${s.players.length}人`))
    canvasBox.appendChild(hudOverlay)
    islandCard.appendChild(canvasBox)

    // Resource Bar
    const needW = living.reduce((sum, p) => sum + (p.characterId === 'survivalist' ? 0 : p.characterId === 'burly' ? 2 : 1), 0)
    const needF = living.reduce((sum, p) => sum + (p.characterId === 'model' ? 0 : p.characterId === 'burly' ? 2 : 1), 0)
    const needR = living.reduce((sum, p) => sum + (p.characterId === 'child' ? 0 : p.characterId === 'survivalist' ? 2 : 1), 0)

    const resBar = el('div', 'resources-bar')
    const addResCell = (icon: string, valText: string, subText: string, cls: string) => {
      const c = el('div', `res-cell ${cls}`)
      c.appendChild(el('div', 'res-val', `${icon} ${valText}`))
      c.appendChild(el('div', 'res-sub', subText))
      resBar.appendChild(c)
    }

    addResCell('💧', `${s.water}/${RESOURCE_MAX}`, `今夜必要 ${needW}`, s.water < needW ? 'res-danger' : s.water >= needW * 2 ? 'res-good' : '')
    addResCell('🐟', `${s.food}/${RESOURCE_MAX}`, `今夜必要 ${needF}`, s.food < needF ? 'res-danger' : s.food >= needF * 2 ? 'res-good' : '')
    addResCell('🪵', `${s.wood}/${WOOD_PER_RAFT}`, `あと${WOOD_PER_RAFT - s.wood}でいかだ`, '')
    addResCell('🛶', `${s.rafts}/${needR}`, s.rafts >= needR ? '席OK!' : `不足 ${needR - s.rafts}`, s.rafts >= needR ? 'res-good' : s.currentWeather?.isHurricane ? 'res-danger' : '')
    islandCard.appendChild(resBar)
    colBoard.appendChild(islandCard)

    // Round Modifiers / Peeked Weather Banner
    if (s.roundMods.forbiddenAction || s.roundMods.taxedResource || s.roundMods.nextWeatherPeekedByLeader) {
      const modBar = el('div', 'ball-banner')
      const parts: string[] = []
      if (s.roundMods.forbiddenAction) parts.push(`🚧 禁止: ${s.roundMods.forbiddenAction}`)
      if (s.roundMods.taxedResource) parts.push(`💰 課税(-1): ${s.roundMods.taxedResource}`)
      if (s.roundMods.nextWeatherPeekedByLeader) parts.push(`🔮 明日の雨: ${s.roundMods.nextWeatherPeekedByLeader.label}`)
      modBar.appendChild(el('span', '', parts.join(' ｜ ')))
      colBoard.appendChild(modBar)
    }

    // Last Ball Draw Banner
    if (s.lastBallDraw) {
      const b = s.lastBallDraw
      const banner = el('div', 'ball-banner')
      const ballsStr = b.balls
        .map((x) => (x.color === 'black' ? '⚫🐍' : `⚪${x.fish}`))
        .join(' ')
      const txt =
        b.kind === 'fish'
          ? `🎣 ${b.playerName}: [ ${ballsStr} ] → 食料 +${b.gained}`
          : b.bitten
            ? `🐍 ${b.playerName}: [ ${ballsStr} ] 毒ヘビに噛まれた！`
            : `🪵 ${b.playerName}: [ ${ballsStr} ] → 木材 +${b.gained}`
      banner.appendChild(el('span', '', txt))
      colBoard.appendChild(banner)
    }

    // Players Grid
    const pGrid = el('div', 'players-grid')
    const now = Date.now()
    const currentActor = s.players[s.currentActorIndex]

    for (const p of s.players) {
      const isMe = me?.id === p.id
      const isActor = s.phase === 'ACTION' && currentActor?.id === p.id && p.alive
      const isAccused = s.phase === 'LAST_STAND' && s.shortage?.accusedPlayerId === p.id
      const cls = [
        'player-tile',
        isMe ? 'is-me' : '',
        isActor ? 'is-active' : '',
        !p.alive ? 'is-dead' : '',
        isAccused ? 'is-accused' : '',
      ]
        .filter(Boolean)
        .join(' ')

      const tile = el('div', cls)
      tile.addEventListener('click', () => {
        this.inspectPlayerId = p.id
        sound.play('click')
        this.render()
      })

      if (p.speechBubble && p.speechUntil > now) {
        tile.appendChild(el('div', 'speech-bubble', p.speechBubble))
      }

      const topRow = el('div', 'player-top')
      const mood = !p.alive ? 'dead' : p.sick ? 'sick' : isAccused ? 'worried' : 'normal'
      topRow.appendChild(createAvatarSvg(p.avatarId, mood))

      const nameCol = el('div')
      nameCol.style.minWidth = '0'
      const nm = el('div', 'player-name', `${leader?.id === p.id ? '👑' : ''}${p.name}`)
      nameCol.appendChild(nm)

      const badges = el('div', 'player-badges')
      badges.appendChild(el('span', 'mini-tag', `🃏${p.handCount}`))
      if (p.sick && p.alive) badges.appendChild(el('span', 'mini-tag', '🐍マヒ'))
      if (!p.alive) badges.appendChild(el('span', 'mini-tag', '💀脱落'))
      if (p.hasSacredGrave) badges.appendChild(el('span', 'mini-tag', '⛩️'))
      if (p.hasBulletproofVest) badges.appendChild(el('span', 'mini-tag', '🦺'))
      for (const eq of p.equipped) {
        const def = CARD_BY_ID[eq.cardId]
        if (def) badges.appendChild(el('span', 'mini-tag', def.icon))
      }
      nameCol.appendChild(badges)
      topRow.appendChild(nameCol)
      tile.appendChild(topRow)

      if (p.characterId) {
        const ch = CHAR_BY_ID[p.characterId]
        if (ch) {
          tile.appendChild(el('div', 'res-sub', `${ch.icon} ${ch.name}`))
        }
      }

      pGrid.appendChild(tile)
    }
    colBoard.appendChild(pGrid)

    // Right / Lower Column: Phase Actions + Hand + Chat
    this.renderPhasePanel(colControls, s, me)
    if (me) this.renderHandTray(colControls, s, me)
    this.renderChatBox(colControls, s, me)

    body.appendChild(colBoard)
    body.appendChild(colControls)
    shell.appendChild(body)

    if (this.selectedCardUid && me) this.renderCardModal(shell, s, me)
    if (this.inspectPlayerId) this.renderPlayerInspectModal(shell, s, me)
    if (s.pendingPeekModal) this.renderPeekModal(shell, s.pendingPeekModal)

    parent.appendChild(shell)

    this.islandCanvas = new IslandCanvas(canvas)
    this.islandCanvas.setQuality(this.quality)
    this.islandCanvas.setState(s)
    this.islandCanvas.start()
  }

  private renderPhasePanel(parent: HTMLElement, s: GameState, me?: PlayerState): void {
    const box = el('div', 'card-box phase-panel')

    if (s.phase === 'ROUND_EVENT' && s.activeEvent) {
      const ev = s.activeEvent
      const leader = s.players[s.leaderIndex]!
      box.appendChild(el('div', 'phase-title', `🏝️ イベント [Lv.${ev.level}] ${ev.icon} ${ev.name}`))
      box.appendChild(el('div', 'mode-desc', ev.description))

      if (ev.tieCandidates.length > 0) {
        if (me?.id === leader.id) {
          box.appendChild(el('div', 'pill pill-warn', '同票です！リーダーとして決定してください'))
          const vGrid = el('div', 'vote-grid')
          for (const cid of ev.tieCandidates) {
            const cp = s.players.find((p) => p.id === cid)
            if (cp) vGrid.appendChild(btn(cp.name, 'btn-amber btn-sm', () => this.dispatchIntent({ type: 'EVENT_TIE_BREAK', targetId: cp.id })))
          }
          box.appendChild(vGrid)
        } else {
          box.appendChild(el('div', '', `⏳ リーダー ${leader.name} が裁定中…`))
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
          box.appendChild(el('div', '', `⏳ リーダー ${leader.name} がイベント対応を選択中…`))
        }
      } else {
        // Vote benefit / sacrifice
        const alreadyVoted = me ? Boolean(ev.votes[me.id]) : true
        if (me && me.alive && !alreadyVoted) {
          box.appendChild(el('div', 'pill pill-warn', '対象を1人選んで投票してください'))
          const vGrid = el('div', 'vote-grid')
          for (const p of s.players.filter((x) => x.alive)) {
            if (ev.eventId === 'ev_bulletproof_vest' && p.id === me.id) continue
            vGrid.appendChild(btn(p.name, 'btn-amber btn-sm', () => this.dispatchIntent({ type: 'EVENT_VOTE', targetId: p.id })))
          }
          box.appendChild(vGrid)
        } else {
          box.appendChild(el('div', '', `⏳ 他のメンバーのイベント投票待ち…`))
        }
      }
      parent.appendChild(box)
      return
    }

    if (s.phase === 'ACTION') {
      const actor = s.players[s.currentActorIndex]
      const isMyTurn = Boolean(me && actor && actor.id === me.id && me.alive && !me.sick)
      const head = el('div', 'phase-head')
      head.appendChild(el('div', 'phase-title', isMyTurn ? '🎯 あなたの行動ターン' : `⏳ ${actor?.name ?? ''} の行動ターン`))
      if (isMyTurn && me && me.actionsRemaining > 1) {
        head.appendChild(el('span', 'pill pill-good', `残り${me.actionsRemaining}回行動`))
      }
      box.appendChild(head)

      if (isMyTurn && me) {
        const forbidden = s.roundMods.forbiddenAction
        const stubbornBlocked = me.characterId === 'stubborn' ? s.roundMods.lastActorAction : null
        const isDisabled = (a: ActionType) => forbidden === a || stubbornBlocked === a

        const rainNow = Math.min(3, (s.currentWeather?.rain ?? 1) + s.roundMods.rainBonusFromDance)
        const waterAmt =
          me.characterId === 'foresighted'
            ? rainNow === 0 ? 1 : rainNow === 3 ? 2 : rainNow
            : rainNow === 0 && me.characterId === 'dowser' && s.rafts * 6 + s.wood >= 1
              ? 2
              : rainNow

        const aGrid = el('div', 'action-grid')

        const fishBtn = el('button', 'btn btn-blue action-btn')
        fishBtn.type = 'button'
        fishBtn.disabled = isDisabled('fish')
        fishBtn.appendChild(el('span', 'action-btn-main', '🐟 釣りをする'))
        fishBtn.appendChild(el('span', 'action-btn-sub', '食料 +1〜3（玉引き）'))
        fishBtn.addEventListener('click', () => this.dispatchIntent({ type: 'ACTION_FISH' }))
        aGrid.appendChild(fishBtn)

        const waterBtn = el('button', 'btn btn-primary action-btn')
        waterBtn.type = 'button'
        waterBtn.disabled = isDisabled('water')
        waterBtn.appendChild(el('span', 'action-btn-main', '💧 水を汲む'))
        waterBtn.appendChild(el('span', 'action-btn-sub', `水 +${waterAmt}（バケツ時×2）`))
        waterBtn.addEventListener('click', () => this.dispatchIntent({ type: 'ACTION_WATER' }))
        aGrid.appendChild(waterBtn)

        const searchBtn = el('button', 'btn action-btn')
        searchBtn.type = 'button'
        searchBtn.disabled = isDisabled('search')
        searchBtn.appendChild(el('span', 'action-btn-main', '📦 難破船探索'))
        searchBtn.appendChild(el('span', 'action-btn-sub', '秘密のカード +1枚'))
        searchBtn.addEventListener('click', () => this.dispatchIntent({ type: 'ACTION_SEARCH' }))
        aGrid.appendChild(searchBtn)

        const woodGoBtn = el('button', 'btn btn-amber action-btn')
        woodGoBtn.type = 'button'
        woodGoBtn.disabled = isDisabled('wood')
        woodGoBtn.appendChild(el('span', 'action-btn-main', `🪵 伐採 (+${this.woodExtraBalls}玉)`))
        woodGoBtn.appendChild(el('span', 'action-btn-sub', `安全+1 / 成功で+${1 + this.woodExtraBalls}`))
        woodGoBtn.addEventListener('click', () =>
          this.dispatchIntent({ type: 'ACTION_WOOD', extraBalls: this.woodExtraBalls })
        )
        aGrid.appendChild(woodGoBtn)
        box.appendChild(aGrid)

        // Wood risk selector
        const riskRow = el('div', 'wood-risk-row')
        const riskHead = el('div', 'phase-head')
        riskHead.appendChild(el('span', 'res-sub', '伐採の追加玉数（黒玉1個で毒ヘビマヒ）'))
        const pct = Math.round((this.woodExtraBalls / 6) * 100)
        riskHead.appendChild(el('span', `pill ${pct >= 50 ? 'pill-danger' : 'pill-warn'}`, `危険度 ${pct}%`))
        riskRow.appendChild(riskHead)

        const pills = el('div', 'risk-pills')
        for (let k = 0; k <= 5; k++) {
          const rb = el('button', `risk-pill ${this.woodExtraBalls === k ? 'selected' : ''}`, k === 0 ? '安全0' : `+${k}玉`)
          rb.type = 'button'
          rb.addEventListener('click', () => {
            this.woodExtraBalls = k
            this.render()
          })
          pills.appendChild(rb)
        }
        riskRow.appendChild(pills)
        box.appendChild(riskRow)
      } else {
        box.appendChild(el('div', 'mode-desc', '他のメンバーの行動を待っています。手札の割り込みや相談はいつでも可能です。'))
      }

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
                : 'いかだの席'
      box.appendChild(el('div', 'phase-title', `⚠️ ${label} が ${ctx.deficit} 足りません！`))
      box.appendChild(
        el(
          'div',
          'mode-desc',
          ctx.zeroStockNoVote
            ? '共有在庫が0のため投票は行われません！個人用の資源カードを今すぐ使うか受け取らないと脱落します。'
            : '手札の資源カードを出して補うか、交渉・銃撃のあと投票へ進みます。'
        )
      )

      const row = el('div', 'join-row')
      if (me && me.alive && !me.sick && me.characterId === 'glutton' && (ctx.stage === 'food' || ctx.stage === 'escape_food')) {
        row.appendChild(
          btn('🍽️ 木材2本を食べる', 'btn-amber', () => this.dispatchIntent({ type: 'LAST_STAND_GLUTTON_EAT_WOOD' }))
        )
      }
      const alreadyReady = me ? ctx.readyPlayerIds.includes(me.id) : true
      row.appendChild(
        btn(
          alreadyReady ? '待機中…' : ctx.zeroStockNoVote ? '個人処理を終えて次へ' : '投票へ進む',
          'btn-danger btn-block',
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
      box.appendChild(el('div', 'phase-title', `🫵 追放投票（あと ${ctx.deficit} 不足）`))
      const canIVote = Boolean(
        me &&
          (me.alive ? !me.sick : s.options.voiceOfTheDead) &&
          !ctx.votes[me.id] &&
          (!ctx.crystalOrbPendingIds.includes(me.id) || ctx.crystalOrbRevealDone)
      )

      if (me && ctx.crystalOrbPendingIds.includes(me.id) && !ctx.crystalOrbRevealDone) {
        box.appendChild(el('div', 'pill pill-warn', '🔮 予見ガラス玉：他の人の投票が開示されるまで待機中…'))
      } else if (canIVote && me) {
        if (ctx.crystalOrbRevealDone && ctx.crystalOrbPendingIds.includes(me.id)) {
          const tally: string[] = []
          for (const [vId, tId] of Object.entries(ctx.votes)) {
            if (tId === '__voted__') continue
            const vn = s.players.find((p) => p.id === vId)?.name ?? ''
            const tn = s.players.find((p) => p.id === tId)?.name ?? ''
            tally.push(`${vn}→${tn}`)
          }
          if (tally.length > 0) box.appendChild(el('div', 'mode-desc', `先行投票: ${tally.join(' / ')}`))
        }
        const vGrid = el('div', 'vote-grid')
        const targets = s.players.filter(
          (p) =>
            p.alive &&
            !ctx.exemptPlayerIds.includes(p.id) &&
            (ctx.stage !== 'escape_raft' || p.characterId !== 'captain') &&
            p.id !== me.id
        )
        const list = targets.length > 0 ? targets : s.players.filter((p) => p.alive && !ctx.exemptPlayerIds.includes(p.id))
        for (const t of list) {
          vGrid.appendChild(
            btn(`👉 ${t.name}`, 'btn-danger btn-sm', () => this.dispatchIntent({ type: 'CAST_VOTE', targetId: t.id }))
          )
        }
        box.appendChild(vGrid)
      } else {
        box.appendChild(el('div', 'mode-desc', '⏳ 他の参加者の投票集計中…'))
      }
      parent.appendChild(box)
      return
    }

    if (s.phase === 'TIE_BREAK' && s.shortage) {
      const leader = s.players[s.leaderIndex]!
      box.appendChild(el('div', 'phase-title', '⚖️ 同票裁定！'))
      if (me?.id === leader.id) {
        box.appendChild(el('div', 'mode-desc', 'リーダーとして脱落させる1人を選んでください。'))
        const vGrid = el('div', 'vote-grid')
        for (const cid of s.shortage.tieCandidates) {
          const cp = s.players.find((p) => p.id === cid)
          if (cp) {
            vGrid.appendChild(
              btn(`👉 ${cp.name}`, 'btn-danger btn-sm', () => this.dispatchIntent({ type: 'TIE_BREAK_VOTE', targetId: cp.id }))
            )
          }
        }
        box.appendChild(vGrid)
      } else {
        box.appendChild(el('div', 'mode-desc', `⏳ リーダー ${leader.name} の最終決断を待っています…`))
      }
      parent.appendChild(box)
      return
    }

    if (s.phase === 'LAST_STAND' && s.shortage && s.shortage.accusedPlayerId) {
      const acc = s.players.find((p) => p.id === s.shortage!.accusedPlayerId)!
      const isAccusedMe = me?.id === acc.id
      box.appendChild(el('div', 'phase-title', `🫵 ${acc.name} が最多票を集めた！`))
      box.appendChild(
        el(
          'div',
          'mode-desc',
          isAccusedMe
            ? '手札から対応する資源カード・ほら貝・拳銃を使うか、誰かに助けてもらえなければ脱落します！'
            : `${acc.name} が切り札を出すか、観念するのを待っています（手札を譲渡して救うことも可）。`
        )
      )
      if (isAccusedMe) {
        const acts = el('div', 'join-row')
        if (me?.characterId === 'glutton' && (s.shortage.stage === 'food' || s.shortage.stage === 'escape_food')) {
          acts.appendChild(btn('🍽️ 木材2を食べて生存', 'btn-amber', () => this.dispatchIntent({ type: 'LAST_STAND_GLUTTON_EAT_WOOD' })))
        }
        acts.appendChild(btn('観念して脱落する', 'btn-danger btn-block', () => this.dispatchIntent({ type: 'LAST_STAND_FORFEIT' })))
        box.appendChild(acts)
      }
      parent.appendChild(box)
      return
    }

    if (s.phase === 'GAME_OVER' && s.gameOver) {
      const go = s.gameOver
      const win = go.outcome === 'escaped'
      box.appendChild(el('div', 'phase-title', win ? '🎉 無人島からの生還成功！' : '💀 生還失敗…全員が島に消えた'))
      box.appendChild(el('div', '', go.reason))
      const scoreLines = s.players
        .map((p) => `${p.name}: +${go.scores[p.id] ?? 0}pt (累計${p.score}pt)`)
        .join(' / ')
      box.appendChild(el('div', 'res-sub', scoreLines))

      const btns = el('div', 'join-row')
      if (this.hostSession) {
        btns.appendChild(btn('🔄 同じメンバーでもう1戦', 'btn-primary btn-block', () => this.dispatchIntent({ type: 'RESTART_MATCH' })))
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
    }

    parent.appendChild(box)
  }

  private renderHandTray(parent: HTMLElement, _s: GameState, me: PlayerState): void {
    const box = el('div', 'card-box hand-card-box')
    const head = el('div', 'phase-head')
    head.appendChild(el('div', 'phase-title', `🃏 あなたの手札 (${me.hand.length}枚)`))
    head.appendChild(el('span', 'res-sub', 'タップで使用・譲渡'))
    box.appendChild(head)

    const scroll = el('div', 'hand-scroll')
    if (me.hand.length === 0) {
      scroll.appendChild(el('div', 'res-sub', '手札はありません（難破船探索で入手できます）'))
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
        scroll.appendChild(tile)
      }
    }
    box.appendChild(scroll)
    parent.appendChild(box)
  }

  private renderChatBox(parent: HTMLElement, s: GameState, me?: PlayerState): void {
    const box = el('div', 'card-box chat-box')
    const feed = el('div', 'chat-feed')
    const recent = s.chat.slice(-12)
    if (recent.length === 0) {
      feed.appendChild(el('div', 'res-sub', '💬 相談・ハッタリ・命乞いをここで発言できます'))
    } else {
      for (const m of recent) {
        const line = el('div')
        const strong = el('strong', '', `${m.playerName}: `)
        line.appendChild(strong)
        line.appendChild(document.createTextNode(m.text))
        feed.appendChild(line)
      }
    }
    box.appendChild(feed)

    if (this.showPhrasePicker) {
      const pWrap = el('div', 'vote-grid')
      for (const phrase of QUICK_PHRASES) {
        pWrap.appendChild(
          btn(phrase, 'btn-sm', () => {
            this.showPhrasePicker = false
            this.dispatchIntent({ type: 'SEND_CHAT', text: phrase })
          })
        )
      }
      box.appendChild(pWrap)
    }

    const row = el('div', 'chat-input-row')
    row.appendChild(
      btn('💬定型', 'btn-sm btn-amber', () => {
        this.showPhrasePicker = !this.showPhrasePicker
        this.render()
      })
    )
    const inp = el('input', 'text-input')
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

  // ===== Modals =====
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
    modal.appendChild(el('span', 'pill', def.category === 'permanent' ? '永続装備' : def.category === 'resource' ? '資源カード' : def.category === 'useless' ? 'ハズレ（ブラフ）' : '特殊カード'))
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

    // Trade / Gift to another living player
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
    if (p.characterId) {
      const ch = CHAR_BY_ID[p.characterId]
      if (ch) {
        modal.appendChild(el('div', 'pill pill-good', `${ch.icon} ${ch.name}`))
        modal.appendChild(el('div', '', ch.description))
      }
    }

    if (p.equipped.length > 0) {
      modal.appendChild(el('div', 'res-sub', '装備中カード：'))
      for (const eq of p.equipped) {
        const d = CARD_BY_ID[eq.cardId]
        if (d) modal.appendChild(el('div', 'pill pill-warn', `${d.icon} ${d.name}: ${d.shortText}`))
      }
    }

    // Show known hand cards (self, revealed, or peeked via Binoculars/Nosy)
    const peeked = s.knownEnemyHands?.[p.id]
    const visibleCards: CardInstance[] = p.hand.length > 0 ? p.hand : peeked ?? []
    if (visibleCards.length > 0) {
      modal.appendChild(el('div', 'res-sub', p.id === me?.id ? '手札：' : '判明している手札：'))
      const list = el('div', 'vote-grid')
      for (const vc of visibleCards) {
        const d = CARD_BY_ID[vc.cardId]
        if (d) list.appendChild(el('span', 'pill', `${d.icon} ${d.name}`))
      }
      modal.appendChild(list)
    }

    // Active character ability UI when inspecting self
    if (me && p.id === me.id && me.alive && !me.sick && me.characterId) {
      const ch = CHAR_BY_ID[me.characterId]
      if (ch && !(ch.oncePerGame && me.characterUsedOnce)) {
        if (me.characterId === 'magician' && me.hand.length >= 2) {
          modal.appendChild(el('div', 'res-sub', '🎩 手品師：手札2枚を資源+2に変換'))
          const mRow = el('div', 'join-row')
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
        if (d) list.appendChild(el('span', 'pill', `${d.icon} ${d.name}`))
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
      const row = el('div', 'mode-desc', `[Day${entry.round}] ${entry.text}`)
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

    const tabs = el('div', 'join-row')
    const addTab = (id: typeof this.guideTab, label: string) => {
      tabs.appendChild(
        btn(label, this.guideTab === id ? 'btn-sm btn-primary' : 'btn-sm', () => {
          this.guideTab = id
          this.render()
        })
      )
    }
    addTab('rules', '基本ルール')
    addTab('cards', `漂着品(${CARD_DEFS.length}種)`)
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
      for (const r of rules) modal.appendChild(el('div', 'mode-desc', r))
    } else if (this.guideTab === 'cards') {
      for (const c of CARD_DEFS) {
        modal.appendChild(el('div', 'mode-desc', `${c.icon} ${c.name} (${c.count}枚/${c.set === 'base' ? '基本' : '拡張'}): ${c.description}`))
      }
    } else if (this.guideTab === 'chars') {
      for (const ch of CHARACTER_DEFS) {
        modal.appendChild(el('div', 'mode-desc', `${ch.icon} ${ch.name} (${ch.minPlayers}+人): ${ch.description}`))
      }
    } else {
      for (const ev of EVENT_DEFS) {
        modal.appendChild(el('div', 'mode-desc', `[Lv.${ev.level}] ${ev.icon} ${ev.name}: ${ev.description}`))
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

  // ===== Debug & Fast-Forward Helpers =====
  public getDebugCpuNames(): readonly string[] {
    return CPU_NAMES
  }
}

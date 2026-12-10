import { AVATARS } from '../data/constants'
import type { GameState, PlayerState, VisualEffectEvent } from '../game/types'

interface Raindrop {
  x: number
  y: number
  speed: number
  len: number
}

let sharedClock = 0
const SHARED_RAINDROPS: Raindrop[] = Array.from({ length: 45 }, () => ({
  x: Math.random(),
  y: Math.random(),
  speed: 0.6 + Math.random() * 0.8,
  len: 8 + Math.random() * 10,
}))

export class IslandCanvas {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private quality: 'high' | 'low' = 'high'
  private rafId: number | null = null
  private t = 0
  private raindrops: Raindrop[] = SHARED_RAINDROPS
  private latestState: GameState | null = null
  private activeEffect: VisualEffectEvent | null = null
  private lastEffectId: string | null = null
  private effectStartTime = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const context = canvas.getContext('2d')
    if (!context) throw new Error('2D canvas unavailable')
    this.ctx = context
    this.t = sharedClock
  }

  public setQuality(q: 'high' | 'low'): void {
    this.quality = q
    this.draw()
  }

  public getQuality(): 'high' | 'low' {
    return this.quality
  }

  public setState(state: GameState | null): void {
    this.latestState = state
    if (this.quality === 'low') {
      this.draw()
    }
  }

  public setEffect(fx: VisualEffectEvent | null): void {
    if (!fx) {
      this.activeEffect = null
      this.lastEffectId = null
      if (this.quality === 'low') this.draw()
      return
    }
    if (fx.id !== this.lastEffectId) {
      this.lastEffectId = fx.id
      this.effectStartTime = this.t
    }
    this.activeEffect = fx
    if (this.quality === 'low') {
      this.draw()
    }
  }

  public start(): void {
    if (this.rafId !== null) return
    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      this.t += dt
      sharedClock = this.t
      if (this.quality === 'high') {
        this.draw()
      }
      this.rafId = window.requestAnimationFrame(loop)
    }
    this.rafId = window.requestAnimationFrame(loop)
  }

  public stop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  public draw(): void {
    const rect = this.canvas.getBoundingClientRect()
    const w = Math.max(280, Math.round(rect.width || this.canvas.width || 360))
    const h = Math.max(64, Math.round(rect.height || this.canvas.height || 120))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const scale = Math.max(0.62, Math.min(2.0, h / 115))
    const itemScale = Math.min(1.35, scale)

    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr)
      this.canvas.height = Math.round(h * dpr)
    }

    const ctx = this.ctx
    ctx.save()
    ctx.scale(dpr, dpr)

    const s = this.latestState
    const rain = s?.currentWeather?.rain ?? 1
    const isHurricane = s?.currentWeather?.isHurricane ?? false
    const inCrisis =
      s?.phase === 'SHORTAGE_PREP' ||
      s?.phase === 'VOTING' ||
      s?.phase === 'TIE_BREAK' ||
      s?.phase === 'LAST_STAND'

    // Top open-sky buffer so iOS Dynamic Island / Liquid Glass blur stays strictly in empty sky
    const safeSky = h <= 130 ? Math.min(32, h * 0.28) : h * 0.16
    const seaY = Math.max(safeSky + 28, h * 0.68)

    // 1. Sky Gradient
    const sky = ctx.createLinearGradient(0, 0, 0, Math.max(40, seaY + 10))
    if (isHurricane) {
      sky.addColorStop(0, '#1e1b4b')
      sky.addColorStop(1, '#4c1d95')
    } else if (inCrisis) {
      sky.addColorStop(0, '#450a0a')
      sky.addColorStop(0.55, '#b91c1c')
      sky.addColorStop(1, '#fb923c')
    } else if (rain === 0) {
      sky.addColorStop(0, '#0284c7')
      sky.addColorStop(1, '#7dd3fc')
    } else if (rain >= 2) {
      sky.addColorStop(0, '#334155')
      sky.addColorStop(1, '#64748b')
    } else {
      sky.addColorStop(0, '#0369a1')
      sky.addColorStop(1, '#bae6fd')
    }
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, w, h)

    // Sun or Storm Flash
    if (isHurricane && this.quality === 'high' && Math.sin(this.t * 9) > 0.96) {
      ctx.fillStyle = 'rgba(255,255,255,0.34)'
      ctx.fillRect(0, 0, w, h)
    } else if (!isHurricane && !inCrisis && rain === 0) {
      const sunY = Math.max(safeSky + 14 * scale, h * 0.34)
      ctx.fillStyle = '#fde047'
      ctx.beginPath()
      ctx.arc(w * 0.84, sunY, 13 * scale, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = 'rgba(253, 224, 71, 0.25)'
      ctx.beginPath()
      ctx.arc(w * 0.84, sunY, 19 * scale, 0, Math.PI * 2)
      ctx.fill()
    }

    // Clouds (safely below safeSky)
    const cloudColor = isHurricane ? '#312e81' : rain >= 2 ? '#475569' : 'rgba(255,255,255,0.85)'
    const drift = this.quality === 'high' ? (this.t * 8) % (w + 120) : 40
    const cY1 = Math.max(safeSky + 10 * scale, h * 0.31)
    const cY2 = Math.max(safeSky + 8 * scale, h * 0.25)
    this.drawCloud(ctx, ((drift + 20) % (w + 100)) - 50, cY1, 0.9 * scale, cloudColor)
    this.drawCloud(ctx, ((drift * 0.7 + w * 0.55) % (w + 100)) - 50, cY2, 0.72 * scale, cloudColor)

    // 2. Ocean
    const seaGrad = ctx.createLinearGradient(0, seaY, 0, h)
    seaGrad.addColorStop(0, isHurricane ? '#1e3a8a' : inCrisis ? '#0f172a' : '#0284c7')
    seaGrad.addColorStop(1, isHurricane ? '#0f172a' : '#0369a1')
    ctx.fillStyle = seaGrad
    ctx.fillRect(0, seaY, w, h - seaY)

    // Waves
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'
    ctx.lineWidth = Math.max(1.1, 1.5 * itemScale)
    for (let row = 0; row < 2; row++) {
      ctx.beginPath()
      const baseY = seaY + Math.max(5, (h - seaY) * (0.28 + row * 0.38))
      for (let x = 0; x <= w; x += 14) {
        const y = baseY + Math.sin(x * 0.05 + this.t * (isHurricane ? 5 : 2) + row) * (isHurricane ? 2.4 : 1.2)
        if (x === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }

    // 3. Desert Island Beach (Left-Center 0 .. w*0.57)
    const rise = Math.min(h * 0.24, 24 * scale)
    ctx.fillStyle = '#f59e0b'
    ctx.beginPath()
    ctx.moveTo(0, h)
    ctx.lineTo(0, seaY - 2)
    ctx.quadraticCurveTo(w * 0.30, seaY - rise, w * 0.57, seaY + 6)
    ctx.lineTo(w * 0.57, h)
    ctx.closePath()
    ctx.fill()

    // Sand highlight
    ctx.fillStyle = '#fcd34d'
    ctx.beginPath()
    ctx.moveTo(0, seaY + 4)
    ctx.quadraticCurveTo(w * 0.28, seaY - rise * 0.85, w * 0.52, seaY + 5)
    ctx.quadraticCurveTo(w * 0.26, seaY - rise * 0.3, 0, seaY + Math.min(12, rise * 0.45))
    ctx.closePath()
    ctx.fill()

    // Palm Trees (behind castaways, frond tops kept below safeSky + 2)
    const sway = this.quality === 'high' ? Math.sin(this.t * (isHurricane ? 6 : 1.6)) * (isHurricane ? 4.5 * scale : 1.8 * scale) : 0
    const frondSafeMargin = safeSky + 9 * itemScale
    const palmBase1 = seaY - rise * 0.45
    const palmBase2 = seaY - rise * 0.55
    const palmH1 = Math.max(14, Math.min(palmBase1 - frondSafeMargin, 34 * scale))
    const palmH2 = Math.max(17, Math.min(palmBase2 - frondSafeMargin, 40 * scale))
    this.drawPalm(ctx, w * 0.12, palmBase1, palmH1, -3 * itemScale + sway, itemScale)
    this.drawPalm(ctx, w * 0.24, palmBase2, palmH2, 4 * itemScale + sway * 1.1, itemScale)

    // 4. Castaways, Dead Markers, Supplies & Rafts when state is active
    if (s) {
      const castawayScale = Math.max(0.7, Math.min(1.45, h / 118))
      const living = s.players.filter((p) => p.alive)
      const dead = s.players.filter((p) => !p.alive)
      const leaderId = s.players[s.leaderIndex]?.id
      const actorId = s.phase === 'ACTION' ? s.players[s.currentActorIndex]?.id : undefined

      // Fallen markers subtly on far-left ridge
      dead.forEach((dp, idx) => {
        const dx = w * 0.045 + (idx % 4) * 11 * castawayScale
        const dy = seaY - rise * 0.32 + Math.floor(idx / 4) * 7 * castawayScale
        this.drawGraveMarker(ctx, dx, dy, dp.hasSacredGrave, castawayScale)
      })

      // Living castaways on foreground left beach (w*0.05 .. w*0.35)
      if (living.length > 0) {
        const row2Count = living.length > 6 ? Math.ceil(living.length / 2) : living.length
        const spanStart = w * 0.055
        const spanWidth = w * 0.295
        living.forEach((p, idx) => {
          const isTwoRows = living.length > 6
          const row = isTwoRows ? Math.floor(idx / row2Count) : 0
          const rowLen = isTwoRows
            ? row === 0
              ? row2Count
              : living.length - row2Count
            : living.length
          const colIdx = isTwoRows ? (row === 0 ? idx : idx - row2Count) : idx
          const slotStep = rowLen <= 1 ? 0 : spanWidth / (rowLen - 1)
          const px = rowLen <= 1 ? spanStart + spanWidth * 0.5 : spanStart + colIdx * slotStep + (row === 1 ? slotStep * 0.25 : 0)
          const baseSandY = isTwoRows
            ? row === 0
              ? seaY - rise * 0.14
              : seaY + Math.max(4, (h - seaY) * 0.32)
            : seaY + Math.max(2, (h - seaY) * 0.18)
          const bob = this.quality === 'high' ? Math.sin(this.t * 3.1 + idx * 1.3) * 0.9 * castawayScale : 0
          this.drawCastaway(ctx, px, baseSandY + bob, p, {
            isLeader: p.id === leaderId,
            isActor: p.id === actorId,
            scale: castawayScale,
          })
        })
      }

      // Campfire & Camp Supplies (Water jugs + Fish drying rack + Wood logs) on right beach
      const fireX = w * 0.375
      const fireY = seaY - Math.max(3, rise * 0.18)
      this.drawCampfire(ctx, fireX, fireY, itemScale)
      this.drawWaterSupplies(ctx, w * 0.418, seaY + 2, s.water, itemScale)
      this.drawFoodSupplies(ctx, w * 0.472, seaY + 1, s.food, itemScale)
    } else {
      // Title backdrop campfire
      const fireX = w * 0.36
      const fireY = seaY - Math.max(4, rise * 0.2)
      this.drawCampfire(ctx, fireX, fireY, itemScale)
    }

    // Stacked wood logs near shoreline (w * 0.515)
    const wood = s?.wood ?? 0
    const logW = 5.5 * itemScale
    const logH = 3.5 * itemScale
    const logGapX = 7 * itemScale
    const logGapY = 4.2 * itemScale
    for (let i = 0; i < Math.min(9, wood); i++) {
      ctx.fillStyle = '#92400e'
      ctx.fillRect(w * 0.505 + (i % 2) * logGapX, seaY + 2 - Math.floor(i / 2) * logGapY, logW, logH)
      ctx.fillStyle = '#d97706'
      ctx.fillRect(w * 0.505 + (i % 2) * logGapX + 0.8, seaY + 2.8 - Math.floor(i / 2) * logGapY, logW - 1.6, 1.2 * itemScale)
    }

    // Built Rafts on Ocean (w * 0.59 .. w * 0.96)
    const rafts = Math.min(10, s?.rafts ?? 0)
    const raftCols = 4
    const raftStepX = Math.min(38 * itemScale, (w * 0.38) / raftCols)
    const oceanSpan = Math.max(10, h - (seaY + 8) - 8 * itemScale)
    const raftRows = Math.max(1, Math.ceil(rafts / raftCols))
    const rowStepY = Math.min(15 * itemScale, oceanSpan / Math.max(1, raftRows))
    for (let r = 0; r < rafts; r++) {
      const rx = w * 0.59 + (r % raftCols) * raftStepX
      const rawY = seaY + 6 + Math.floor(r / raftCols) * rowStepY + (this.quality === 'high' ? Math.sin(this.t * 2.5 + r) * 1.4 : 0)
      const ry = Math.max(seaY + 6, Math.min(h - 9 * itemScale, rawY))
      this.drawMiniRaft(ctx, rx, ry, itemScale)
    }

    // 5. Effect Burst Overlay (events, abilities, non-food items)
    if (this.activeEffect && this.quality === 'high') {
      const elapsed = this.t - this.effectStartTime
      if (elapsed >= 0 && elapsed < 1.8) {
        this.drawEffectBurst(ctx, w, h, seaY, this.activeEffect, elapsed)
      }
    }

    // 6. Rain streaks (High quality or heavy rain)
    const rainCount = isHurricane ? 45 : rain === 3 ? 35 : rain === 2 ? 20 : rain === 1 ? 8 : 0
    if (rainCount > 0 && (this.quality === 'high' || isHurricane)) {
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.55)'
      ctx.lineWidth = 1.2
      for (let i = 0; i < rainCount; i++) {
        const drop = this.raindrops[i]!
        const rx = ((drop.x * w + this.t * 45) % (w + 20)) - 10
        const ry = ((drop.y * h + this.t * 170 * drop.speed) % (h + 20)) - 10
        ctx.beginPath()
        ctx.moveTo(rx, ry)
        ctx.lineTo(rx - 4, ry + drop.len)
        ctx.stroke()
      }
    }

    ctx.restore()
  }

  private drawCampfire(ctx: CanvasRenderingContext2D, fireX: number, fireY: number, scale: number): void {
    ctx.fillStyle = '#78350f'
    ctx.fillRect(fireX - 6 * scale, fireY, 12 * scale, 3 * scale)
    const flicker = this.quality === 'high' ? Math.sin(this.t * 14) * 1.5 * scale : 0
    ctx.fillStyle = '#f97316'
    ctx.beginPath()
    ctx.moveTo(fireX - 4 * scale, fireY)
    ctx.lineTo(fireX, fireY - 10 * scale + flicker)
    ctx.lineTo(fireX + 4 * scale, fireY)
    ctx.fill()
    ctx.fillStyle = '#fde047'
    ctx.beginPath()
    ctx.moveTo(fireX - 2 * scale, fireY)
    ctx.lineTo(fireX, fireY - 6 * scale + flicker * 0.6)
    ctx.lineTo(fireX + 2 * scale, fireY)
    ctx.fill()
  }

  private drawWaterSupplies(ctx: CanvasRenderingContext2D, x: number, y: number, water: number, scale: number): void {
    const count = water === 0 ? 0 : Math.min(4, Math.ceil(water / 4))
    if (count === 0) {
      ctx.strokeStyle = '#64748b'
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.arc(x + 4 * scale, y - 3 * scale, 3 * scale, 0, Math.PI * 2)
      ctx.stroke()
      return
    }
    for (let i = 0; i < count; i++) {
      const bx = x + (i % 2) * 6 * scale
      const by = y - Math.floor(i / 2) * 7 * scale
      ctx.fillStyle = '#0284c7'
      ctx.fillRect(bx, by - 6 * scale, 5 * scale, 6 * scale)
      ctx.fillStyle = '#bae6fd'
      ctx.fillRect(bx + 1 * scale, by - 4 * scale, 3 * scale, 1.5 * scale)
      ctx.fillStyle = '#0f172a'
      ctx.fillRect(bx + 1.5 * scale, by - 7 * scale, 2 * scale, 1.2 * scale)
    }
  }

  private drawFoodSupplies(ctx: CanvasRenderingContext2D, x: number, y: number, food: number, scale: number): void {
    // Wooden A-frame drying rack
    ctx.strokeStyle = '#78350f'
    ctx.lineWidth = Math.max(1.1, 1.5 * scale)
    ctx.beginPath()
    ctx.moveTo(x - 1 * scale, y + 1 * scale)
    ctx.lineTo(x + 1.5 * scale, y - 10 * scale)
    ctx.moveTo(x + 15 * scale, y + 1 * scale)
    ctx.lineTo(x + 12.5 * scale, y - 10 * scale)
    ctx.moveTo(x, y - 9 * scale)
    ctx.lineTo(x + 14 * scale, y - 9 * scale)
    ctx.stroke()

    const count = food === 0 ? 0 : Math.min(4, Math.ceil(food / 3))
    for (let i = 0; i < count; i++) {
      const fx = x + 2.2 * scale + i * 3 * scale
      ctx.fillStyle = i % 2 === 0 ? '#e0f2fe' : '#bae6fd'
      ctx.fillRect(fx, y - 8 * scale, 1.8 * scale, 4.5 * scale)
      ctx.fillStyle = '#0284c7'
      ctx.fillRect(fx, y - 4 * scale, 1.8 * scale, 1.5 * scale)
    }
    if (food > 0) {
      // Small orange ration crate
      ctx.fillStyle = '#b45309'
      ctx.fillRect(x + 2 * scale, y - 3 * scale, 6 * scale, 4 * scale)
      ctx.fillStyle = '#fcd34d'
      ctx.fillRect(x + 3 * scale, y - 2 * scale, 4 * scale, 1.2 * scale)
    }
  }

  private drawGraveMarker(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    hasSacredGrave: boolean,
    scale: number
  ): void {
    if (hasSacredGrave) {
      ctx.strokeStyle = '#fbbf24'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.arc(x, y - 3 * scale, 4.5 * scale, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.strokeStyle = '#475569'
    ctx.lineWidth = Math.max(1.2, 1.5 * scale)
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x, y - 7 * scale)
    ctx.moveTo(x - 2.5 * scale, y - 4.8 * scale)
    ctx.lineTo(x + 2.5 * scale, y - 4.8 * scale)
    ctx.stroke()
  }

  private drawCastaway(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    p: PlayerState,
    opts: { isLeader: boolean; isActor: boolean; scale: number }
  ): void {
    const s = opts.scale
    const av = AVATARS[p.avatarId % AVATARS.length] ?? AVATARS[0]!

    // Feet / legs
    ctx.fillStyle = '#334155'
    ctx.fillRect(x - 2.2 * s, y - 3.5 * s, 1.8 * s, 3.5 * s)
    ctx.fillRect(x + 0.4 * s, y - 3.5 * s, 1.8 * s, 3.5 * s)

    // Torso
    ctx.fillStyle = p.sick ? '#84cc16' : av.outfit
    ctx.fillRect(x - 2.8 * s, y - 9.2 * s, 5.6 * s, 6 * s)

    // Bulletproof vest stripe
    if (p.hasBulletproofVest) {
      ctx.fillStyle = '#1f2937'
      ctx.fillRect(x - 2.8 * s, y - 9.0 * s, 5.6 * s, 4.2 * s)
      ctx.fillStyle = '#9ca3af'
      ctx.fillRect(x - 0.8 * s, y - 7.5 * s, 1.6 * s, 1.4 * s)
    }

    // Duck float ring around waist
    const hasCard = (id: string) => p.equipped.some((e) => e.cardId === id)
    if (hasCard('duck_float')) {
      ctx.fillStyle = '#facc15'
      ctx.fillRect(x - 4.2 * s, y - 6.2 * s, 8.4 * s, 2.6 * s)
      ctx.fillStyle = '#f97316'
      ctx.fillRect(x + 4.0 * s, y - 5.6 * s, 1.5 * s, 1.2 * s)
    }

    // Head
    ctx.fillStyle = p.sick ? '#d9f99d' : av.skin
    ctx.beginPath()
    ctx.arc(x, y - 12 * s, 3.1 * s, 0, Math.PI * 2)
    ctx.fill()

    // Hair cap
    if (av.hairStyle !== 'bald') {
      ctx.fillStyle = av.hair
      ctx.beginPath()
      ctx.arc(x, y - 12.6 * s, 3.1 * s, Math.PI, Math.PI * 2)
      ctx.fill()
    }

    // Sick mark
    if (p.sick) {
      ctx.fillStyle = '#65a30d'
      ctx.fillRect(x + 3.2 * s, y - 14.5 * s, 2 * s, 2 * s)
    }

    // Equipped gear icons right beside character
    if (hasCard('flare_gun')) {
      ctx.fillStyle = '#dc2626'
      ctx.fillRect(x + 2.8 * s, y - 8.2 * s, 4.5 * s, 1.8 * s)
      ctx.fillStyle = '#fb923c'
      ctx.fillRect(x + 6.8 * s, y - 8.6 * s, 1.4 * s, 2.2 * s)
    }
    if (hasCard('hand_axe')) {
      ctx.strokeStyle = '#78350f'
      ctx.lineWidth = Math.max(1, 1.2 * s)
      ctx.beginPath()
      ctx.moveTo(x - 2.5 * s, y - 7.2 * s)
      ctx.lineTo(x - 5.2 * s, y - 11.2 * s)
      ctx.stroke()
      ctx.fillStyle = '#e2e8f0'
      ctx.fillRect(x - 6.5 * s, y - 12.2 * s, 2.6 * s, 2.2 * s)
    }
    if (hasCard('bamboo_rod')) {
      ctx.strokeStyle = '#b45309'
      ctx.lineWidth = Math.max(1, 1.1 * s)
      ctx.beginPath()
      ctx.moveTo(x + 2.5 * s, y - 7.5 * s)
      ctx.quadraticCurveTo(x + 6 * s, y - 14.5 * s, x + 9 * s, y - 9.5 * s)
      ctx.stroke()
    }
    if (hasCard('tin_bucket')) {
      ctx.fillStyle = '#94a3b8'
      ctx.fillRect(x - 5.2 * s, y - 3.6 * s, 3.2 * s, 3.6 * s)
      ctx.fillStyle = '#38bdf8'
      ctx.fillRect(x - 4.8 * s, y - 3.4 * s, 2.4 * s, 1.1 * s)
    }
    if (hasCard('drift_club')) {
      ctx.strokeStyle = '#92400e'
      ctx.lineWidth = Math.max(1.4, 2 * s)
      ctx.beginPath()
      ctx.moveTo(x + 3 * s, y - 6.5 * s)
      ctx.lineTo(x + 5.5 * s, y - 12 * s)
      ctx.stroke()
    }
    if (hasCard('crystal_orb')) {
      ctx.fillStyle = '#a855f7'
      ctx.beginPath()
      ctx.arc(x - 4.4 * s, y - 8.5 * s, 2 * s, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#f3e8ff'
      ctx.fillRect(x - 5 * s, y - 9.2 * s, 1 * s, 1 * s)
    }

    // Leader crown
    if (opts.isLeader) {
      ctx.fillStyle = '#facc15'
      ctx.beginPath()
      ctx.moveTo(x - 2.6 * s, y - 15.4 * s)
      ctx.lineTo(x - 2.6 * s, y - 18.2 * s)
      ctx.lineTo(x - 1 * s, y - 16.8 * s)
      ctx.lineTo(x, y - 18.6 * s)
      ctx.lineTo(x + 1 * s, y - 16.8 * s)
      ctx.lineTo(x + 2.6 * s, y - 18.2 * s)
      ctx.lineTo(x + 2.6 * s, y - 15.4 * s)
      ctx.closePath()
      ctx.fill()
    }

    // Active actor turn arrow
    if (opts.isActor) {
      const bobY = this.quality === 'high' ? Math.sin(this.t * 8) * 1.4 * s : 0
      const baseArrowY = y - (opts.isLeader ? 21 : 17.5) * s + bobY
      ctx.fillStyle = '#f59e0b'
      ctx.beginPath()
      ctx.moveTo(x, baseArrowY + 3 * s)
      ctx.lineTo(x - 2.6 * s, baseArrowY)
      ctx.lineTo(x + 2.6 * s, baseArrowY)
      ctx.closePath()
      ctx.fill()
    }
  }

  private drawEffectBurst(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    seaY: number,
    fx: VisualEffectEvent,
    elapsed: number
  ): void {
    const progress = elapsed / 1.8
    const alpha = Math.max(0, 1 - progress)

    if (fx.kind === 'gun') {
      if (elapsed < 0.28) {
        ctx.fillStyle = `rgba(239, 68, 68, ${0.32 * (1 - elapsed / 0.28)})`
        ctx.fillRect(0, 0, w, h)
      }
      const arcP = Math.min(1, elapsed / 0.7)
      const sx = w * 0.22
      const sy = seaY - 12
      const ex = w * (0.22 + arcP * 0.56)
      const ey = seaY - 14 - Math.sin(arcP * Math.PI) * (h * 0.35)
      ctx.strokeStyle = `rgba(251, 146, 60, ${alpha})`
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(sx, sy)
      ctx.lineTo(ex, ey)
      ctx.stroke()
      ctx.fillStyle = `rgba(254, 240, 138, ${alpha})`
      ctx.beginPath()
      ctx.arc(ex, ey, 4.5, 0, Math.PI * 2)
      ctx.fill()
      return
    }

    const cx = w * 0.28
    const cy = seaY - 8
    const ringColor =
      fx.kind === 'shield'
        ? `rgba(16, 185, 129, ${alpha})`
        : fx.kind === 'event'
          ? `rgba(168, 85, 247, ${alpha})`
          : fx.kind === 'ability'
            ? `rgba(20, 184, 166, ${alpha})`
            : `rgba(245, 158, 11, ${alpha})`

    if (fx.kind === 'event' && elapsed < 0.35) {
      ctx.fillStyle = `rgba(147, 51, 234, ${0.22 * (1 - elapsed / 0.35)})`
      ctx.fillRect(0, 0, w, h)
    }

    ctx.strokeStyle = ringColor
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.arc(cx, cy, 10 + progress * 64, 0, Math.PI * 2)
    ctx.stroke()

    if (fx.kind === 'ability' || fx.kind === 'equip' || fx.kind === 'card') {
      ctx.fillStyle = ringColor
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI * 2 * i) / 6 + progress * 1.4
        const px = cx + Math.cos(ang) * (14 + progress * 36)
        const py = cy - progress * 24 + Math.sin(ang) * 10
        ctx.fillRect(px - 2, py - 2, 4, 4)
      }
    }
  }

  private drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, color: string): void {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, 11 * scale, 0, Math.PI * 2)
    ctx.arc(x + 12 * scale, y - 4 * scale, 13 * scale, 0, Math.PI * 2)
    ctx.arc(x + 24 * scale, y, 10 * scale, 0, Math.PI * 2)
    ctx.fill()
  }

  private drawPalm(ctx: CanvasRenderingContext2D, x: number, y: number, height: number, lean: number, scale: number): void {
    const topX = x + lean
    const topY = y - height
    ctx.strokeStyle = '#78350f'
    ctx.lineWidth = 3.6 * scale
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + lean * 0.3, y - height * 0.5, topX, topY)
    ctx.stroke()

    ctx.fillStyle = '#15803d'
    const angles = [-2.6, -1.9, -0.8, 0.1, 0.7]
    for (const a of angles) {
      ctx.save()
      ctx.translate(topX, topY)
      ctx.rotate(a)
      ctx.beginPath()
      ctx.ellipse(8.5 * scale, 0, 10.5 * scale, 3 * scale, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  private drawMiniRaft(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
    ctx.fillStyle = '#78350f'
    ctx.fillRect(x, y, 26 * scale, 8 * scale)
    ctx.fillStyle = '#b45309'
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(x + (1 + i * 6) * scale, y + 1 * scale, 5 * scale, 6 * scale)
    }
    ctx.strokeStyle = '#fef3c7'
    ctx.lineWidth = Math.max(1.0, 1.3 * scale)
    ctx.beginPath()
    ctx.moveTo(x + 13 * scale, y + 1 * scale)
    ctx.lineTo(x + 13 * scale, y - 10 * scale)
    ctx.stroke()
    ctx.fillStyle = '#fffbeb'
    ctx.beginPath()
    ctx.moveTo(x + 13 * scale, y - 10 * scale)
    ctx.lineTo(x + 23 * scale, y - 4 * scale)
    ctx.lineTo(x + 13 * scale, y - 2 * scale)
    ctx.closePath()
    ctx.fill()
  }
}

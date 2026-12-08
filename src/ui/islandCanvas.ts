import type { GameState } from '../game/types'

interface Raindrop {
  x: number
  y: number
  speed: number
  len: number
}

export class IslandCanvas {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private quality: 'high' | 'low' = 'high'
  private rafId: number | null = null
  private t = 0
  private raindrops: Raindrop[] = []
  private latestState: GameState | null = null

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const context = canvas.getContext('2d')
    if (!context) throw new Error('2D canvas unavailable')
    this.ctx = context
    for (let i = 0; i < 45; i++) {
      this.raindrops.push({
        x: Math.random(),
        y: Math.random(),
        speed: 0.6 + Math.random() * 0.8,
        len: 8 + Math.random() * 10,
      })
    }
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

  public start(): void {
    if (this.rafId !== null) return
    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      this.t += dt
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
    const h = Math.max(104, Math.round(rect.height || this.canvas.height || 120))
    const dpr = Math.min(2, window.devicePixelRatio || 1)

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

    // 1. Sky Gradient
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72)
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
      ctx.fillStyle = 'rgba(255,255,255,0.38)'
      ctx.fillRect(0, 0, w, h)
    } else if (!isHurricane && !inCrisis && rain === 0) {
      ctx.fillStyle = '#fde047'
      ctx.beginPath()
      ctx.arc(w * 0.84, h * 0.24, 15, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = 'rgba(253, 224, 71, 0.25)'
      ctx.beginPath()
      ctx.arc(w * 0.84, h * 0.24, 23, 0, Math.PI * 2)
      ctx.fill()
    }

    // Clouds
    const cloudColor = isHurricane ? '#312e81' : rain >= 2 ? '#475569' : 'rgba(255,255,255,0.85)'
    const drift = this.quality === 'high' ? (this.t * 8) % (w + 120) : 40
    this.drawCloud(ctx, ((drift + 20) % (w + 100)) - 50, h * 0.2, 1.0, cloudColor)
    this.drawCloud(ctx, ((drift * 0.7 + w * 0.55) % (w + 100)) - 50, h * 0.14, 0.8, cloudColor)

    // 2. Ocean
    const seaY = h * 0.64
    const seaGrad = ctx.createLinearGradient(0, seaY, 0, h)
    seaGrad.addColorStop(0, isHurricane ? '#1e3a8a' : inCrisis ? '#0f172a' : '#0284c7')
    seaGrad.addColorStop(1, isHurricane ? '#0f172a' : '#0369a1')
    ctx.fillStyle = seaGrad
    ctx.fillRect(0, seaY, w, h - seaY)

    // Waves
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'
    ctx.lineWidth = 1.6
    for (let row = 0; row < 2; row++) {
      ctx.beginPath()
      const baseY = seaY + 10 + row * 14
      for (let x = 0; x <= w; x += 14) {
        const y = baseY + Math.sin(x * 0.05 + this.t * (isHurricane ? 5 : 2) + row) * (isHurricane ? 3 : 1.5)
        if (x === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }

    // 3. Desert Island Beach (Left-Center)
    ctx.fillStyle = '#f59e0b'
    ctx.beginPath()
    ctx.moveTo(0, h)
    ctx.lineTo(0, seaY - 2)
    ctx.quadraticCurveTo(w * 0.32, seaY - 26, w * 0.56, seaY + 6)
    ctx.lineTo(w * 0.56, h)
    ctx.closePath()
    ctx.fill()

    // Sand highlight
    ctx.fillStyle = '#fcd34d'
    ctx.beginPath()
    ctx.moveTo(0, seaY + 4)
    ctx.quadraticCurveTo(w * 0.3, seaY - 22, w * 0.51, seaY + 5)
    ctx.quadraticCurveTo(w * 0.28, seaY - 8, 0, seaY + 12)
    ctx.closePath()
    ctx.fill()

    // Palm Trees
    const sway = this.quality === 'high' ? Math.sin(this.t * (isHurricane ? 6 : 1.6)) * (isHurricane ? 6 : 2) : 0
    this.drawPalm(ctx, w * 0.16, seaY - 12, 34, -4 + sway)
    this.drawPalm(ctx, w * 0.27, seaY - 16, 40, 5 + sway * 1.1)

    // Campfire on beach
    const fireX = w * 0.36
    const fireY = seaY - 6
    ctx.fillStyle = '#78350f'
    ctx.fillRect(fireX - 6, fireY, 12, 3)
    const flicker = this.quality === 'high' ? Math.sin(this.t * 14) * 1.5 : 0
    ctx.fillStyle = '#f97316'
    ctx.beginPath()
    ctx.moveTo(fireX - 4, fireY)
    ctx.lineTo(fireX, fireY - 10 + flicker)
    ctx.lineTo(fireX + 4, fireY)
    ctx.fill()
    ctx.fillStyle = '#fde047'
    ctx.beginPath()
    ctx.moveTo(fireX - 2, fireY)
    ctx.lineTo(fireX, fireY - 6 + flicker * 0.6)
    ctx.lineTo(fireX + 2, fireY)
    ctx.fill()

    // 4. Stacked wood logs & Built Rafts on the water (Right Side)
    const wood = s?.wood ?? 0
    for (let i = 0; i < wood; i++) {
      ctx.fillStyle = '#92400e'
      ctx.fillRect(w * 0.43 + (i % 3) * 8, seaY - 2 - Math.floor(i / 3) * 5, 6, 4)
    }

    const rafts = Math.min(10, s?.rafts ?? 0)
    for (let r = 0; r < rafts; r++) {
      const rx = w * 0.59 + (r % 4) * 34
      const ry = seaY + 10 + Math.floor(r / 4) * 16 + (this.quality === 'high' ? Math.sin(this.t * 2.5 + r) * 1.5 : 0)
      this.drawMiniRaft(ctx, rx, ry)
    }

    // 5. Rain streaks (High quality or heavy rain)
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

  private drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, color: string): void {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, 11 * scale, 0, Math.PI * 2)
    ctx.arc(x + 12 * scale, y - 4 * scale, 13 * scale, 0, Math.PI * 2)
    ctx.arc(x + 24 * scale, y, 10 * scale, 0, Math.PI * 2)
    ctx.fill()
  }

  private drawPalm(ctx: CanvasRenderingContext2D, x: number, y: number, height: number, lean: number): void {
    const topX = x + lean
    const topY = y - height
    ctx.strokeStyle = '#78350f'
    ctx.lineWidth = 4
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
      ctx.ellipse(9, 0, 11, 3.2, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  private drawMiniRaft(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.fillStyle = '#78350f'
    ctx.fillRect(x, y, 26, 8)
    ctx.fillStyle = '#b45309'
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(x + 1 + i * 6, y + 1, 5, 6)
    }
    ctx.strokeStyle = '#fef3c7'
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(x + 13, y + 1)
    ctx.lineTo(x + 13, y - 10)
    ctx.stroke()
    ctx.fillStyle = '#fffbeb'
    ctx.beginPath()
    ctx.moveTo(x + 13, y - 10)
    ctx.lineTo(x + 23, y - 4)
    ctx.lineTo(x + 13, y - 2)
    ctx.closePath()
    ctx.fill()
  }
}

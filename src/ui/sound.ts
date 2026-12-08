class SoundSynth {
  private ctx: AudioContext | null = null
  private muted = false

  public isMuted(): boolean {
    return this.muted
  }

  public setMuted(m: boolean): void {
    this.muted = m
  }

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (AC) {
        try {
          this.ctx = new AC()
        } catch {
          return null
        }
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
    return this.ctx
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'sine', gainVal = 0.08, delay = 0): void {
    const ctx = this.ensureCtx()
    if (!ctx) return
    const t0 = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t0)
    g.gain.setValueAtTime(gainVal, t0)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(g)
    g.connect(ctx.destination)
    osc.start(t0)
    osc.stop(t0 + dur + 0.02)
  }

  public play(kind?: string): void {
    if (!kind || this.muted) return
    switch (kind) {
      case 'click':
        this.tone(520, 0.06, 'triangle', 0.05)
        break
      case 'card':
        this.tone(660, 0.08, 'triangle', 0.06)
        this.tone(880, 0.09, 'sine', 0.05, 0.05)
        break
      case 'fish':
        this.tone(440, 0.08, 'sine', 0.07)
        this.tone(587, 0.1, 'sine', 0.07, 0.06)
        this.tone(784, 0.12, 'sine', 0.06, 0.12)
        break
      case 'water':
        this.tone(392, 0.09, 'sine', 0.06)
        this.tone(523, 0.14, 'sine', 0.06, 0.07)
        break
      case 'wood':
        this.tone(180, 0.08, 'square', 0.06)
        this.tone(240, 0.09, 'triangle', 0.07, 0.07)
        break
      case 'raft':
        this.tone(392, 0.09, 'triangle', 0.08)
        this.tone(523, 0.1, 'triangle', 0.08, 0.08)
        this.tone(659, 0.16, 'triangle', 0.08, 0.16)
        break
      case 'snake':
        this.tone(310, 0.14, 'sawtooth', 0.07)
        this.tone(210, 0.22, 'sawtooth', 0.08, 0.1)
        break
      case 'gun':
        this.tone(140, 0.18, 'sawtooth', 0.12)
        this.tone(90, 0.25, 'square', 0.1, 0.04)
        break
      case 'alarm':
        this.tone(440, 0.14, 'sawtooth', 0.06)
        this.tone(330, 0.18, 'sawtooth', 0.06, 0.14)
        break
      case 'vote':
        this.tone(294, 0.1, 'triangle', 0.07)
        break
      case 'win':
        this.tone(523, 0.12, 'triangle', 0.08, 0)
        this.tone(659, 0.12, 'triangle', 0.08, 0.1)
        this.tone(784, 0.14, 'triangle', 0.08, 0.2)
        this.tone(1046, 0.3, 'triangle', 0.09, 0.32)
        break
      case 'lose':
        this.tone(262, 0.2, 'sawtooth', 0.07, 0)
        this.tone(220, 0.25, 'sawtooth', 0.07, 0.18)
        this.tone(165, 0.4, 'sawtooth', 0.07, 0.38)
        break
    }
  }
}

export const sound = new SoundSynth()

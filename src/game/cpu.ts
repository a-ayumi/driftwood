import { CARD_BY_ID } from '../data/cards'
import { EVENT_BY_ID } from '../data/events'
import type { GameEngine } from './engine'
import type { ActionType, CpuPersonality, PlayerState, ShortageStage } from './types'

export class CpuBrain {
  private trust: Record<string, Record<string, number>> = {}
  private searchCounts: Record<string, number> = {}
  private seenLogIds = new Set<string>()

  public reset(): void {
    this.trust = {}
    this.searchCounts = {}
    this.seenLogIds.clear()
  }

  private isKiller(p?: CpuPersonality): boolean {
    return p === 'assassin' || p === 'berserker'
  }

  private isAggressive(p?: CpuPersonality): boolean {
    return (
      p === 'assassin' ||
      p === 'berserker' ||
      p === 'opportunist' ||
      p === 'vengeful' ||
      p === 'paranoid'
    )
  }

  private isCooperative(p?: CpuPersonality): boolean {
    return p === 'leader' || p === 'diplomat'
  }

  private observeLogs(engine: GameEngine): void {
    for (const entry of engine.state.logs) {
      if (this.seenLogIds.has(entry.id)) break
      this.seenLogIds.add(entry.id)
      for (const p of engine.state.players) {
        if (!entry.text.includes(p.name)) continue
        if (entry.text.includes('難破船を探索') || entry.text.includes('2枚探り')) {
          this.searchCounts[p.id] = (this.searchCounts[p.id] ?? 0) + 1
          for (const cpu of engine.getLivingPlayers().filter((c) => c.isCpu && c.id !== p.id)) {
            this.adjustTrust(cpu.id, p.id, -8)
          }
        } else if (
          entry.text.includes('撃ち抜いた') ||
          entry.text.includes('排除した') ||
          entry.text.includes('奪った')
        ) {
          for (const cpu of engine.getLivingPlayers().filter((c) => c.isCpu && c.id !== p.id)) {
            this.adjustTrust(cpu.id, p.id, -26)
          }
        } else if (
          entry.text.includes('みんなのために使った') ||
          entry.text.includes('全員が不足から救われた')
        ) {
          for (const cpu of engine.getLivingPlayers().filter((c) => c.isCpu && c.id !== p.id)) {
            this.adjustTrust(cpu.id, p.id, +16)
          }
        } else if (
          entry.text.includes('水汲み') ||
          entry.text.includes('釣り') ||
          entry.text.includes('伐採')
        ) {
          for (const cpu of engine.getLivingPlayers().filter((c) => c.isCpu && c.id !== p.id)) {
            this.adjustTrust(cpu.id, p.id, +4)
          }
        }
      }
    }
  }

  private getTrust(fromId: string, toId: string): number {
    return this.trust[fromId]?.[toId] ?? 0
  }

  public adjustTrust(fromId: string, toId: string, delta: number): void {
    if (!this.trust[fromId]) this.trust[fromId] = {}
    const next = Math.max(-100, Math.min(100, (this.trust[fromId]![toId] ?? 0) + delta))
    this.trust[fromId]![toId] = next
  }

  private pickTargetByTrust(
    actor: PlayerState,
    candidates: PlayerState[],
    preferLowest: boolean
  ): PlayerState {
    if (candidates.length <= 1) return candidates[0]!
    let best = candidates[0]!
    let bestScore = preferLowest ? Infinity : -Infinity
    const p = actor.personality
    for (const c of candidates) {
      const searchPenalty = (this.searchCounts[c.id] ?? 0) * 8
      const sickPenalty = c.sick ? 12 : 0
      const equipThreat = c.equipped.some((e) => e.cardId === 'flare_gun') ? 16 : 0
      const hoardThreat =
        p === 'assassin' || p === 'opportunist' ? c.handCount * 5 : c.handCount * 1.5
      const mult = p === 'paranoid' ? 1.6 : p === 'vengeful' ? 1.2 : 0.5
      const score =
        this.getTrust(actor.id, c.id) -
        searchPenalty -
        sickPenalty -
        hoardThreat -
        equipThreat * mult
      if (preferLowest ? score < bestScore : score > bestScore) {
        bestScore = score
        best = c
      }
    }
    return best
  }

  private pickShootTarget(actor: PlayerState, candidates: PlayerState[]): PlayerState {
    if (candidates.length <= 1) return candidates[0]!
    let best = candidates[0]!
    let bestPriority = -Infinity
    const p = actor.personality
    for (const c of candidates) {
      const hasGun = c.equipped.some((e) => e.cardId === 'flare_gun')
      const hasAxe = c.equipped.some((e) => e.cardId === 'hand_axe')
      const hoardScore =
        c.handCount * (p === 'assassin' || p === 'opportunist' ? 12 : 5)
      const threatScore = (hasGun ? 20 : 0) + (hasAxe ? 10 : 0)
      const grudgeScore = -this.getTrust(actor.id, c.id) * (p === 'vengeful' ? 1.4 : 0.8)
      const searchThreat = (this.searchCounts[c.id] ?? 0) * (p === 'paranoid' ? 12 : 5)
      const priority = hoardScore + threatScore + grudgeScore + searchThreat
      if (priority > bestPriority) {
        bestPriority = priority
        best = c
      }
    }
    return best
  }

  private findLivingNeighborIds(engine: GameEngine, playerId: string): string[] {
    const players = engine.state.players
    const n = players.length
    const idx = players.findIndex((p) => p.id === playerId)
    if (idx === -1) return []
    const res: string[] = []
    for (const dir of [1, -1]) {
      for (let step = 1; step < n; step++) {
        const cand = players[(idx + dir * step + n) % n]!
        if (cand.alive && cand.id !== playerId) {
          if (!res.includes(cand.id)) res.push(cand.id)
          break
        }
      }
    }
    return res
  }

  private maybeEquipUsefulCards(engine: GameEngine, cpu: PlayerState): boolean {
    if (cpu.sick) {
      const anti = cpu.hand.find((c) => c.cardId === 'antidote')
      if (anti) {
        engine.applyIntent(cpu.id, { type: 'PLAY_CARD', cardUid: anti.uid, targetId: cpu.id })
        engine.setSpeech(cpu.id, '解毒剤があって助かった！')
        return true
      }
      return false
    }
    // Equip weapons first before utility gear
    const perms = cpu.hand.filter((c) => CARD_BY_ID[c.cardId]?.category === 'permanent')
    if (perms.length > 0) {
      const priorityOrder = ['flare_gun', 'hand_axe', 'concave_plate', 'tin_shield']
      perms.sort((a, b) => {
        const ia = priorityOrder.indexOf(a.cardId)
        const ib = priorityOrder.indexOf(b.cardId)
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
      })
      const perm = perms[0]!
      const res = engine.applyIntent(cpu.id, { type: 'PLAY_CARD', cardUid: perm.uid })
      if (res.ok) {
        const name = CARD_BY_ID[perm.cardId]?.name ?? '道具'
        engine.setSpeech(cpu.id, `${name}を装備したぞ！`)
        return true
      }
    }
    return false
  }

  private maybeShootThreat(
    engine: GameEngine,
    cpu: PlayerState,
    context: 'action' | 'shortage' | 'last_stand'
  ): boolean {
    if (cpu.sick) return false
    const bullet = cpu.hand.find((c) =>
      ['flare_bullet', 'exp_bullet_refill', 'piercing_bullet'].includes(c.cardId)
    )
    if (!bullet) return false

    const others = engine
      .getLivingPlayers()
      .filter((p) => p.id !== cpu.id && engine.canTargetWithGun(cpu, p))
    if (others.length === 0) return false

    const p = cpu.personality ?? 'opportunist'
    const round = engine.state.round
    const isHurricane = engine.state.currentWeather?.isHurricane ?? false
    const lowestTrust = Math.min(...others.map((o) => this.getTrust(cpu.id, o.id)))
    const hasRichTarget = others.some((o) => o.handCount >= 4)
    const hasArmedOrSearcher = others.some(
      (o) =>
        o.equipped.some((e) => e.cardId === 'flare_gun' || e.cardId === 'hand_axe') ||
        (this.searchCounts[o.id] ?? 0) > 0
    )

    let shouldShoot = false
    if (context === 'last_stand') {
      shouldShoot = true
    } else if (isHurricane) {
      shouldShoot = Math.random() < (this.isAggressive(p) || p === 'gambler' ? 0.9 : 0.75)
    } else if (context === 'shortage') {
      if (this.isKiller(p)) {
        shouldShoot = Math.random() < 0.9
      } else if (p === 'opportunist' || p === 'vengeful' || p === 'paranoid') {
        shouldShoot = Math.random() < 0.75
      } else if (p === 'gambler') {
        shouldShoot = Math.random() < 0.55
      } else {
        const deficit = engine.state.shortage?.deficit ?? 0
        shouldShoot = (deficit >= 2 || lowestTrust <= -15) && Math.random() < 0.45
      }
    } else {
      // 'action' context: aggressive personalities strike early!
      if (p === 'berserker') {
        shouldShoot = Math.random() < 0.8
      } else if (p === 'assassin') {
        shouldShoot =
          (others.some((o) => o.handCount >= 3) || round >= 2) && Math.random() < 0.75
      } else if (p === 'opportunist') {
        shouldShoot =
          (hasRichTarget && Math.random() < 0.6) || (round >= 2 && Math.random() < 0.5)
      } else if (p === 'vengeful') {
        shouldShoot =
          (lowestTrust < 0 && Math.random() < 0.65) || (round >= 2 && Math.random() < 0.5)
      } else if (p === 'paranoid') {
        shouldShoot =
          (hasArmedOrSearcher && Math.random() < 0.6) || (round >= 2 && Math.random() < 0.4)
      } else if (p === 'gambler') {
        shouldShoot = round >= 2 && Math.random() < 0.35
      } else {
        shouldShoot = lowestTrust <= -20 && Math.random() < 0.55
      }
    }

    if (!shouldShoot) return false

    const hasGun = cpu.equipped.some((c) => c.cardId === 'flare_gun')
    if (!hasGun) {
      const gunCard = cpu.hand.find((c) => c.cardId === 'flare_gun')
      if (!gunCard) return false
      const equipRes = engine.applyIntent(cpu.id, { type: 'PLAY_CARD', cardUid: gunCard.uid })
      if (equipRes.ok) {
        engine.setSpeech(cpu.id, '信号拳銃を構えた…！')
        return true
      }
      return false
    }

    const target = this.pickShootTarget(cpu, others)
    engine.setSpeech(cpu.id, this.pickShootSpeech(p, target.name))
    const res = engine.applyIntent(cpu.id, {
      type: 'PLAY_CARD',
      cardUid: bullet.uid,
      targetId: target.id,
    })
    return res.ok
  }

  private maybePlayOffensiveCard(engine: GameEngine, cpu: PlayerState): boolean {
    if (cpu.sick) return false
    const p = cpu.personality ?? 'opportunist'
    const round = engine.state.round
    const isHurricane = engine.state.currentWeather?.isHurricane ?? false

    // 1. Whetstone + Hand Axe -> lethal neighbor kill
    if (cpu.equipped.some((e) => e.cardId === 'hand_axe')) {
      const whetstone = cpu.hand.find((c) => c.cardId === 'whetstone')
      if (whetstone) {
        const neighborIds = this.findLivingNeighborIds(engine, cpu.id)
        const neighbors = neighborIds
          .map((id) => engine.getPlayer(id)!)
          .filter((pl) => pl && pl.alive)
        if (neighbors.length > 0) {
          const trigger =
            isHurricane ||
            (this.isKiller(p) && Math.random() < (round === 1 ? 0.5 : 0.65)) ||
            (this.isAggressive(p) && round >= 2 && Math.random() < 0.65)
          if (trigger) {
            const victim = this.pickShootTarget(cpu, neighbors)
            engine.setSpeech(cpu.id, this.pickShootSpeech(p, victim.name))
            const res = engine.applyIntent(cpu.id, {
              type: 'PLAY_CARD',
              cardUid: whetstone.uid,
              targetId: victim.id,
            })
            if (res.ok) return true
          }
        }
      }
    }

    // 2. Steal permanent gear (stun_rod) / steal hand card (sleep_herb)
    if (this.isAggressive(p) || p === 'gambler') {
      const stun = cpu.hand.find((c) => c.cardId === 'stun_rod')
      if (stun && Math.random() < 0.6) {
        const armed = engine
          .getLivingPlayers()
          .filter((o) => o.id !== cpu.id && o.equipped.length > 0)
        if (armed.length > 0) {
          const target = this.pickShootTarget(cpu, armed)
          const gunEq = target.equipped.find((e) => e.cardId === 'flare_gun' || e.cardId === 'hand_axe')
          const pickedEq = gunEq ?? target.equipped[0]!
          const res = engine.applyIntent(cpu.id, {
            type: 'PLAY_CARD',
            cardUid: stun.uid,
            targetId: target.id,
            extraArg: pickedEq.uid,
          })
          if (res.ok) {
            engine.setSpeech(cpu.id, `${target.name}、その装備は俺のものだ！`)
            return true
          }
        }
      }

      const herb = cpu.hand.find((c) => c.cardId === 'sleep_herb')
      if (herb && Math.random() < 0.6) {
        const targets = engine
          .getLivingPlayers()
          .filter((o) => o.id !== cpu.id && o.handCount > 0)
        if (targets.length > 0) {
          const target = this.pickShootTarget(cpu, targets)
          const res = engine.applyIntent(cpu.id, {
            type: 'PLAY_CARD',
            cardUid: herb.uid,
            targetId: target.id,
          })
          if (res.ok) {
            engine.setSpeech(cpu.id, `${target.name}、1枚もらっていくぜ！`)
            return true
          }
        }
      }
    }

    return false
  }

  public step(engine: GameEngine): boolean {
    const s = engine.state
    if (s.phase === 'LOBBY' || s.phase === 'GAME_OVER') return false
    this.observeLogs(engine)

    // 1. ROUND_EVENT
    if (s.phase === 'ROUND_EVENT' && s.activeEvent) {
      const ev = s.activeEvent
      const leader = s.players[s.leaderIndex]!

      if (ev.tieCandidates.length > 0 && leader.isCpu) {
        const cands = ev.tieCandidates.map((id) => engine.getPlayer(id)!).filter(Boolean)
        if (cands.length === 0) return false
        const preferLow = ev.mode === 'vote_sacrifice'
        const pick = this.pickTargetByTrust(leader, cands, preferLow)
        engine.applyIntent(leader.id, { type: 'EVENT_TIE_BREAK', targetId: pick.id })
        return true
      }

      if (ev.mode === 'leader_choice') {
        if (!leader.isCpu) return false
        const def = EVENT_BY_ID[ev.eventId]
        const choiceId = this.chooseEventOption(
          engine,
          leader,
          ev.eventId,
          def?.choices?.map((c) => c.id) ?? []
        )
        engine.applyIntent(leader.id, { type: 'RESOLVE_EVENT_CHOICE', choiceId })
        return true
      }

      // Event voting
      const voter = engine.getLivingPlayers().find((p) => p.isCpu && !ev.votes[p.id])
      if (voter) {
        const living = engine.getLivingPlayers()
        const filtered =
          ev.eventId === 'ev_bulletproof_vest'
            ? living.filter((p) => p.id !== voter.id)
            : living
        const pool = filtered.length > 0 ? filtered : living
        if (pool.length === 0) return false
        const preferLow = ev.mode === 'vote_sacrifice'
        const target = this.pickTargetByTrust(voter, pool, preferLow)
        engine.applyIntent(voter.id, { type: 'EVENT_VOTE', targetId: target.id })
        return true
      }
      return false
    }

    // 2. ACTION
    if (s.phase === 'ACTION') {
      const actor = s.players[s.currentActorIndex]
      if (!actor || !actor.alive || !actor.isCpu) return false

      if (this.maybeEquipUsefulCards(engine, actor)) return true

      // Opportunistic character abilities
      if (actor.characterId === 'magician' && !actor.characterUsedOnce && actor.hand.length >= 4) {
        const arg = s.water < s.food ? 'water' : 'food'
        const res = engine.applyIntent(actor.id, { type: 'USE_CHAR_ABILITY', arg })
        if (res.ok) return true
      }
      if (
        actor.characterId === 'salesperson' &&
        !actor.salespersonUsedThisRound &&
        actor.hand.some((c) => CARD_BY_ID[c.cardId]?.category === 'useless')
      ) {
        const target = engine
          .getLivingPlayers()
          .find((p) => p.id !== actor.id && p.hand.length >= 2)
        if (target) {
          const res = engine.applyIntent(actor.id, {
            type: 'USE_CHAR_ABILITY',
            targetId: target.id,
          })
          if (res.ok) return true
        }
      }

      // Offensive plays & early gunshots!
      if (this.maybeShootThreat(engine, actor, 'action')) return true
      if (this.maybePlayOffensiveCard(engine, actor)) return true

      const allowed = engine.getAllowedActionsFor(actor.id)
      const { action, extraBalls } = this.chooseAction(engine, actor, allowed)
      if (action === 'search') {
        this.searchCounts[actor.id] = (this.searchCounts[actor.id] ?? 0) + 1
        engine.setSpeech(actor.id, this.pickSearchSpeech(actor.personality))
      } else if (action === 'water') {
        engine.setSpeech(actor.id, '水を確保してくる！')
      } else if (action === 'fish') {
        engine.setSpeech(actor.id, '魚を釣ってくるぞ！')
      } else {
        engine.setSpeech(
          actor.id,
          extraBalls >= 2
            ? `木材${extraBalls + 1}本狙いで突っ込む！`
            : '安全にいかだ用の木を集めるよ'
        )
      }

      if (action === 'fish') engine.applyIntent(actor.id, { type: 'ACTION_FISH' })
      else if (action === 'water') engine.applyIntent(actor.id, { type: 'ACTION_WATER' })
      else if (action === 'wood') engine.applyIntent(actor.id, { type: 'ACTION_WOOD', extraBalls })
      else engine.applyIntent(actor.id, { type: 'ACTION_SEARCH' })
      return true
    }

    // 3. SHORTAGE_PREP
    if (s.phase === 'SHORTAGE_PREP' && s.shortage) {
      const ctx = s.shortage
      const livingCpus = engine.getLivingPlayers().filter((p) => p.isCpu)

      // Aggressive CPUs may solve shortage permanently with gunfire before handing over cards!
      for (const cpu of livingCpus) {
        if (!cpu.sick && this.isAggressive(cpu.personality)) {
          if (this.maybeShootThreat(engine, cpu, 'shortage')) return true
        }
      }

      for (const cpu of livingCpus) {
        if (cpu.sick) continue
        if (
          (ctx.stage === 'food' || ctx.stage === 'escape_food') &&
          cpu.characterId === 'glutton' &&
          !ctx.paidPlayerIds.includes(cpu.id)
        ) {
          const res = engine.applyIntent(cpu.id, { type: 'LAST_STAND_GLUTTON_EAT_WOOD' })
          if (res.ok) return true
        }
        const isGreedy = this.isAggressive(cpu.personality)
        const needCard = this.findMatchingResourceCard(
          engine,
          cpu,
          ctx.stage,
          isGreedy && !ctx.zeroStockNoVote ? 2 : 1
        )
        if (needCard && (ctx.zeroStockNoVote || !isGreedy || ctx.deficit === 1)) {
          const res = engine.applyIntent(cpu.id, {
            type: 'PLAY_CARD',
            cardUid: needCard.uid,
            extraArg: ctx.zeroStockNoVote ? 'personal' : 'shared',
          })
          if (res.ok) {
            engine.setSpeech(
              cpu.id,
              ctx.zeroStockNoVote ? 'これで自分は助かる…！' : '俺の物資を使おう！'
            )
            return true
          }
        }
        if ((ctx.stage === 'water' || ctx.stage === 'food') && !isGreedy) {
          const fruit = cpu.hand.find((c) => c.cardId === 'fruit_basket')
          if (fruit && ctx.deficit >= 2) {
            const res = engine.applyIntent(cpu.id, { type: 'PLAY_CARD', cardUid: fruit.uid })
            if (res.ok) {
              engine.setSpeech(cpu.id, 'フルーツ盛りで全員救おう！')
              return true
            }
          }
        }
      }

      const unreadyHumans = engine
        .getLivingPlayers()
        .filter((p) => !p.isCpu && p.connected && !ctx.readyPlayerIds.includes(p.id))
      if (unreadyHumans.length === 0 || s.mode !== 'online') {
        const anyCpu = livingCpus.find((c) => !ctx.readyPlayerIds.includes(c.id)) ?? livingCpus[0]
        if (anyCpu) {
          engine.applyIntent(anyCpu.id, { type: 'CONFIRM_SHORTAGE_PREP' })
          return true
        }
      }
      return false
    }

    // 4. VOTING
    if (s.phase === 'VOTING' && s.shortage) {
      const ctx = s.shortage
      const voters = engine.getEligibleVoters().filter((v) => v.isCpu && !ctx.votes[v.id])
      if (voters.length === 0) return false

      const readyVoter = voters.find((v) => {
        const isOrb = ctx.crystalOrbPendingIds.includes(v.id)
        return !isOrb || ctx.crystalOrbRevealDone
      })
      if (!readyVoter) return false

      if (!readyVoter.sick && Math.random() < 0.55) {
        if (this.maybeShootThreat(engine, readyVoter, 'shortage')) return true
      }

      const candidates = engine.getEligibleVoteTargets(ctx)
      const validTargets = candidates.filter((c) => c.id !== readyVoter.id)
      const pool = validTargets.length > 0 ? validTargets : candidates
      const target = this.pickTargetByTrust(readyVoter, pool, true)
      engine.setSpeech(readyVoter.id, this.pickVoteSpeech(readyVoter.personality, target.name))
      engine.applyIntent(readyVoter.id, { type: 'CAST_VOTE', targetId: target.id })
      return true
    }

    // 5. TIE_BREAK
    if (s.phase === 'TIE_BREAK' && s.shortage) {
      const leader = s.players[s.leaderIndex]!
      if (!leader.isCpu) return false
      const cands = s.shortage.tieCandidates
        .map((id) => engine.getPlayer(id)!)
        .filter(Boolean)
      const nonSelf = cands.filter((c) => c.id !== leader.id)
      const pick = this.pickTargetByTrust(leader, nonSelf.length > 0 ? nonSelf : cands, true)
      engine.setSpeech(leader.id, `リーダーとして決断する。${pick.name} だ！`)
      engine.applyIntent(leader.id, { type: 'TIE_BREAK_VOTE', targetId: pick.id })
      return true
    }

    // 6. LAST_STAND
    if (s.phase === 'LAST_STAND' && s.shortage && s.shortage.accusedPlayerId) {
      const accused = engine.getPlayer(s.shortage.accusedPlayerId)
      if (!accused || !accused.isCpu) return false

      const ctx = s.shortage
      if (ctx.stage === 'food' || ctx.stage === 'escape_food') {
        if (accused.characterId === 'glutton') {
          const res = engine.applyIntent(accused.id, { type: 'LAST_STAND_GLUTTON_EAT_WOOD' })
          if (res.ok) return true
        }
      }
      const saveCard = this.findMatchingResourceCard(engine, accused, ctx.stage, 1)
      if (saveCard) {
        const res = engine.applyIntent(accused.id, {
          type: 'PLAY_CARD',
          cardUid: saveCard.uid,
          extraArg: 'personal',
        })
        if (res.ok) {
          engine.setSpeech(accused.id, 'まだ死ぬわけにはいかない！これを使う！')
          return true
        }
      }
      const conchOrFruit = accused.hand.find(
        (c) =>
          c.cardId === 'conch_shell' ||
          (c.cardId === 'fruit_basket' && (ctx.stage === 'water' || ctx.stage === 'food'))
      )
      if (conchOrFruit) {
        const res = engine.applyIntent(accused.id, {
          type: 'PLAY_CARD',
          cardUid: conchOrFruit.uid,
        })
        if (res.ok) {
          engine.setSpeech(accused.id, '待った！このカードで無効だ！')
          return true
        }
      }
      if (this.maybeShootThreat(engine, accused, 'last_stand')) return true

      engine.setSpeech(accused.id, 'くそっ…ここまでか…')
      engine.applyIntent(accused.id, { type: 'LAST_STAND_FORFEIT' })
      return true
    }

    return false
  }

  private findMatchingResourceCard(
    engine: GameEngine,
    p: PlayerState,
    stage: ShortageStage,
    minCopies: number
  ) {
    const isWater = stage === 'water' || stage === 'escape_water'
    const isFood = stage === 'food' || stage === 'escape_food'
    const isRaft = stage === 'escape_raft'

    const matching = p.hand.filter((c) => {
      if (isWater) {
        return (
          ['water_bottle', 'water_tank', 'dirty_water', 'exp_water_refill'].includes(c.cardId) ||
          (c.cardId === 'fishtank' && engine.state.water === 0)
        )
      }
      if (isFood) {
        return (
          ['biscuit', 'tuna_can', 'bad_fish', 'exp_food_refill'].includes(c.cardId) ||
          (c.cardId === 'stray_cat' && engine.state.food === 0)
        )
      }
      if (isRaft) {
        return c.cardId === 'drift_plank'
      }
      return false
    })
    if (matching.length < minCopies) return undefined
    const clean = matching.find((c) => c.cardId !== 'dirty_water' && c.cardId !== 'bad_fish')
    return clean ?? matching[0]
  }

  private chooseEventOption(
    engine: GameEngine,
    leader: PlayerState,
    eventId: string,
    choices: string[]
  ): string {
    if (choices.length === 0) return 'skip'
    const s = engine.state
    const p = leader.personality
    if (eventId === 'ev_deserted_camp') {
      if (s.water <= s.food && s.water < 10) return 'water2'
      if (s.food < 10) return 'food2'
      return 'wood2'
    }
    if (eventId === 'ev_new_friend') {
      return this.isAggressive(p) || p === 'gambler' ? 'cards' : 'supply'
    }
    if (eventId === 'ev_lumberjack') {
      return leader.hand.length >= 4 &&
        s.rafts < engine.getLivingPlayers().length &&
        this.isCooperative(p)
        ? 'trade'
        : 'skip'
    }
    if (eventId === 'ev_mystery_tank') {
      return (p === 'gambler' || p === 'berserker') && s.water < 8 ? 'taste' : 'discard'
    }
    if (eventId === 'ev_rain_dance') {
      return (s.currentWeather?.rain ?? 0) < 3 ? 'boost' : 'peek'
    }
    if (eventId === 'ev_forbidden_zone') {
      return p === 'leader' ? 'block_search' : 'block_wood'
    }
    if (eventId === 'ev_others_attack') {
      return choices.includes('repel_gun') && !this.isAggressive(p) ? 'repel_gun' : 'pay_wf'
    }
    if (eventId === 'ev_volcano_rumble') {
      return this.isKiller(p) || s.water < 5 || s.food < 5 ? 'sacrifice_vote' : 'sacrifice_res'
    }
    return choices[0]!
  }

  private chooseAction(
    engine: GameEngine,
    actor: PlayerState,
    allowed: ActionType[]
  ): { action: ActionType; extraBalls: number } {
    const s = engine.state
    const living = engine.getLivingPlayers()
    const nWater = living.reduce(
      (sum, p) =>
        sum + (p.characterId === 'survivalist' ? 0 : p.characterId === 'burly' ? 2 : 1),
      0
    )
    const nFood = living.reduce(
      (sum, p) => sum + (p.characterId === 'model' ? 0 : p.characterId === 'burly' ? 2 : 1),
      0
    )
    const nRafts = living.reduce(
      (sum, p) => sum + (p.characterId === 'child' ? 0 : p.characterId === 'survivalist' ? 2 : 1),
      0
    )
    const rain = Math.min(3, (s.currentWeather?.rain ?? 1) + s.roundMods.rainBonusFromDance)
    const canWater =
      allowed.includes('water') &&
      (rain > 0 ||
        actor.characterId === 'foresighted' ||
        (actor.characterId === 'dowser' && s.rafts * 6 + s.wood >= 1))

    const p = actor.personality ?? 'opportunist'
    const aggressive = this.isAggressive(p)
    const coop = this.isCooperative(p)
    const isGambler = p === 'gambler'
    const isHurricane = s.currentWeather?.isHurricane ?? false

    const waterGoal = isHurricane
      ? nWater * 2
      : nWater + (rain >= 2 ? Math.ceil(nWater * 0.4) : 1)
    const foodGoal = isHurricane ? nFood * 2 : nFood + 1

    const woodChance = isHurricane
      ? 0.85
      : coop
        ? s.round <= 3
          ? 0.55
          : 0.75
        : isGambler
          ? 0.45
          : s.wood >= 4
            ? 0.55
            : s.round <= 3
              ? 0.22
              : 0.4

    const pickWoodBalls = (): number => {
      if (isGambler || actor.characterId === 'snake_charmer') return 3
      if (isHurricane) return 2
      if (p === 'paranoid') return 0
      return 1
    }

    // 1. Predatory / aggressive CPUs hunt the wreckage early for weapons & loot
    if (
      allowed.includes('search') &&
      aggressive &&
      s.water >= nWater - 1 &&
      s.food >= nFood - 1
    ) {
      const searchChance = isHurricane ? 0.25 : s.round <= 3 ? (this.isKiller(p) || p === 'opportunist' ? 0.72 : 0.62) : 0.48
      if (Math.random() < searchChance) {
        return { action: 'search', extraBalls: 0 }
      }
    }

    // 2. Secure water & food buffers before worrying about rafts
    if (canWater && (s.water < waterGoal || (rain >= 2 && s.water <= s.food + 1))) {
      return { action: 'water', extraBalls: 0 }
    }
    if (allowed.includes('fish') && s.food < foodGoal) {
      return { action: 'fish', extraBalls: 0 }
    }

    // 3. Even non-aggressive players explore wreckage instead of rushing rafts nonstop
    if (
      allowed.includes('search') &&
      !isHurricane &&
      (s.round <= 2 || actor.hand.length < 4) &&
      Math.random() < (coop ? 0.35 : 0.65)
    ) {
      return { action: 'search', extraBalls: 0 }
    }

    // 4. Lowered raft priority: only chop wood probabilistically (except in Hurricane crunch)
    if (allowed.includes('wood') && s.rafts < nRafts && Math.random() < woodChance) {
      return { action: 'wood', extraBalls: pickWoodBalls() }
    }

    // 5. Fallback priority: search (esp. for non-cooperatives), extra water/fish, lastly wood
    if (allowed.includes('search') && (!coop || Math.random() < 0.55)) {
      return { action: 'search', extraBalls: 0 }
    }
    if (canWater && rain >= 2) return { action: 'water', extraBalls: 0 }
    if (allowed.includes('fish') && s.food <= s.water + 2) return { action: 'fish', extraBalls: 0 }
    if (canWater) return { action: 'water', extraBalls: 0 }
    if (allowed.includes('wood')) return { action: 'wood', extraBalls: pickWoodBalls() }
    return { action: allowed[0] ?? 'fish', extraBalls: 0 }
  }

  private pickSearchSpeech(p?: CpuPersonality): string {
    if (p === 'assassin') return '使えそうな凶器を探してこよう…'
    if (p === 'berserker') return '銃と弾があれば話が早いんだよ！'
    if (p === 'opportunist') return 'いいお宝を独り占めだぜ！'
    if (p === 'vengeful') return 'やり返すための切り札が必要だ…'
    if (p === 'paranoid') return '護身用の道具を確保しておかないと…'
    return 'いい物資がないか探してくる！'
  }

  private pickVoteSpeech(p: CpuPersonality | undefined, targetName: string): string {
    if (p === 'berserker') return `${targetName}、お前から島を去れ！`
    if (p === 'assassin') return `悪いな、${targetName}。消えてもらう。`
    if (p === 'vengeful') return `${targetName}の行動、ずっと怪しかったんだよ！`
    if (p === 'paranoid') return `${targetName}が怖いんだ…先に対処しよう！`
    if (p === 'opportunist') return `${targetName}の荷物を分け合おうぜ！`
    return `ごめん、${targetName}…生き残るためだ！`
  }

  private pickShootSpeech(p: CpuPersonality | undefined, targetName: string): string {
    if (p === 'berserker') return `ヒャッハ！${targetName}、お前から消えろ！`
    if (p === 'assassin') return `静かに眠れ、${targetName}…`
    if (p === 'opportunist') return `${targetName}の荷物、全部もらうぜ！`
    if (p === 'vengeful') return `恨みは晴らすぞ、${targetName}！`
    if (p === 'paranoid') return `やられる前に撃つしかない…！`
    return `悪いな ${targetName}…俺が生き残る！`
  }
}

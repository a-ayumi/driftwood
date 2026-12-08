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

  private observeLogs(engine: GameEngine): void {
    for (const entry of engine.state.logs) {
      if (this.seenLogIds.has(entry.id)) break
      this.seenLogIds.add(entry.id)
      for (const p of engine.state.players) {
        if (!entry.text.includes(p.name)) continue
        if (entry.text.includes('難破船を探索') || entry.text.includes('2枚探り')) {
          this.searchCounts[p.id] = (this.searchCounts[p.id] ?? 0) + 1
          for (const cpu of engine.getLivingPlayers().filter((c) => c.isCpu && c.id !== p.id)) {
            this.adjustTrust(cpu.id, p.id, -6)
          }
        } else if (entry.text.includes('撃ち抜いた') || entry.text.includes('排除した') || entry.text.includes('奪った')) {
          for (const cpu of engine.getLivingPlayers().filter((c) => c.isCpu && c.id !== p.id)) {
            this.adjustTrust(cpu.id, p.id, -24)
          }
        } else if (entry.text.includes('みんなのために使った') || entry.text.includes('全員が不足から救われた')) {
          for (const cpu of engine.getLivingPlayers().filter((c) => c.isCpu && c.id !== p.id)) {
            this.adjustTrust(cpu.id, p.id, +16)
          }
        } else if (entry.text.includes('水汲み') || entry.text.includes('釣り') || entry.text.includes('伐採')) {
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
    for (const c of candidates) {
      const searchPenalty = (this.searchCounts[c.id] ?? 0) * 8
      const sickPenalty = c.sick ? 12 : 0
      const equipThreat = c.equipped.some((e) => e.cardId === 'flare_gun') ? 15 : 0
      const score = this.getTrust(actor.id, c.id) - searchPenalty - sickPenalty - equipThreat * (actor.personality === 'paranoid' ? 1.5 : 0.4)
      if (preferLowest ? score < bestScore : score > bestScore) {
        bestScore = score
        best = c
      }
    }
    return best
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
    const perm = cpu.hand.find((c) => CARD_BY_ID[c.cardId]?.category === 'permanent')
    if (perm) {
      engine.applyIntent(cpu.id, { type: 'PLAY_CARD', cardUid: perm.uid })
      const name = CARD_BY_ID[perm.cardId]?.name ?? '道具'
      engine.setSpeech(cpu.id, `${name}を装備したぞ！`)
      return true
    }
    return false
  }

  private maybeShootThreat(engine: GameEngine, cpu: PlayerState, aggressiveOnly: boolean): boolean {
    if (cpu.sick) return false
    const hasGun = cpu.equipped.some((c) => c.cardId === 'flare_gun')
    if (!hasGun) return false
    const bullet = cpu.hand.find((c) =>
      ['flare_bullet', 'exp_bullet_refill', 'piercing_bullet'].includes(c.cardId)
    )
    if (!bullet) return false

    const others = engine
      .getLivingPlayers()
      .filter((p) => p.id !== cpu.id && engine.canTargetWithGun(cpu, p))
    if (others.length === 0) return false

    const p = cpu.personality ?? 'diplomat'
    const isHurricane = engine.state.currentWeather?.isHurricane ?? false
    const shouldShoot =
      !aggressiveOnly ||
      isHurricane ||
      ((p === 'vengeful' || p === 'paranoid') && engine.state.round >= 3 && Math.random() < 0.35) ||
      (p === 'selfish' && others.some((o) => o.handCount >= 5) && Math.random() < 0.25)

    if (!shouldShoot) return false

    const target = this.pickTargetByTrust(cpu, others, true)
    engine.setSpeech(cpu.id, `悪いな ${target.name}…俺が生き残る！`)
    const res = engine.applyIntent(cpu.id, {
      type: 'PLAY_CARD',
      cardUid: bullet.uid,
      targetId: target.id,
    })
    return res.ok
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
        const choiceId = this.chooseEventOption(engine, leader, ev.eventId, def?.choices?.map((c) => c.id) ?? [])
        engine.applyIntent(leader.id, { type: 'RESOLVE_EVENT_CHOICE', choiceId })
        return true
      }

      // Event voting
      const voter = engine
        .getLivingPlayers()
        .find((p) => p.isCpu && !ev.votes[p.id])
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
      if (actor.characterId === 'salesperson' && !actor.salespersonUsedThisRound && actor.hand.some((c) => CARD_BY_ID[c.cardId]?.category === 'useless')) {
        const target = engine.getLivingPlayers().find((p) => p.id !== actor.id && p.hand.length >= 2)
        if (target) {
          const res = engine.applyIntent(actor.id, { type: 'USE_CHAR_ABILITY', targetId: target.id })
          if (res.ok) return true
        }
      }

      // Opportunistic gunshot if paranoid/hurricane
      if (this.maybeShootThreat(engine, actor, true)) return true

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
        engine.setSpeech(actor.id, extraBalls >= 2 ? `木材${extraBalls + 1}本狙いで突っ込む！` : '安全にいかだ用の木を集めるよ')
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

      for (const cpu of livingCpus) {
        if (cpu.sick) continue
        // Glutton eats wood on food shortage
        if ((ctx.stage === 'food' || ctx.stage === 'escape_food') && cpu.characterId === 'glutton' && !ctx.paidPlayerIds.includes(cpu.id)) {
          const res = engine.applyIntent(cpu.id, { type: 'LAST_STAND_GLUTTON_EAT_WOOD' })
          if (res.ok) return true
        }
        // Cooperative personalities help group if surplus cards, or zeroStock self-save!
        const isSelfish = cpu.personality === 'selfish' || cpu.personality === 'paranoid'
        const needCard = this.findMatchingResourceCard(engine, cpu, ctx.stage, isSelfish && !ctx.zeroStockNoVote ? 2 : 1)
        if (needCard && (ctx.zeroStockNoVote || !isSelfish || ctx.deficit === 1)) {
          const res = engine.applyIntent(cpu.id, {
            type: 'PLAY_CARD',
            cardUid: needCard.uid,
            extraArg: ctx.zeroStockNoVote ? 'personal' : 'shared',
          })
          if (res.ok) {
            engine.setSpeech(cpu.id, ctx.zeroStockNoVote ? 'これで自分は助かる…！' : '俺の物資を使おう！')
            return true
          }
        }
        if ((ctx.stage === 'water' || ctx.stage === 'food') && !isSelfish) {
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

      // If no humans alive/connected OR all humans already clicked ready, CPU confirms to advance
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

      const candidates = engine.getEligibleVoteTargets(ctx)
      const validTargets = candidates.filter((c) => c.id !== readyVoter.id)
      const pool = validTargets.length > 0 ? validTargets : candidates
      const target = this.pickTargetByTrust(readyVoter, pool, true)
      engine.setSpeech(readyVoter.id, `ごめん、${target.name}…生き残るためだ！`)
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
        const res = engine.applyIntent(accused.id, { type: 'PLAY_CARD', cardUid: saveCard.uid, extraArg: 'personal' })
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
        const res = engine.applyIntent(accused.id, { type: 'PLAY_CARD', cardUid: conchOrFruit.uid })
        if (res.ok) {
          engine.setSpeech(accused.id, '待った！このカードで無効だ！')
          return true
        }
      }
      if (this.maybeShootThreat(engine, accused, false)) return true

      engine.setSpeech(accused.id, 'くそっ…ここまでか…')
      engine.applyIntent(accused.id, { type: 'LAST_STAND_FORFEIT' })
      return true
    }

    return false
  }

  private findMatchingResourceCard(engine: GameEngine, p: PlayerState, stage: ShortageStage, minCopies: number) {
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
    // Prefer clean cards first
    const clean = matching.find((c) => c.cardId !== 'dirty_water' && c.cardId !== 'bad_fish')
    return clean ?? matching[0]
  }

  private chooseEventOption(engine: GameEngine, leader: PlayerState, eventId: string, choices: string[]): string {
    if (choices.length === 0) return 'skip'
    const s = engine.state
    if (eventId === 'ev_deserted_camp') {
      if (s.water <= s.food && s.water < 10) return 'water2'
      if (s.food < 10) return 'food2'
      return 'wood2'
    }
    if (eventId === 'ev_new_friend') {
      return leader.personality === 'selfish' || leader.personality === 'gambler' ? 'cards' : 'supply'
    }
    if (eventId === 'ev_lumberjack') {
      return leader.hand.length >= 4 && s.rafts < engine.getLivingPlayers().length ? 'trade' : 'skip'
    }
    if (eventId === 'ev_mystery_tank') {
      return leader.personality === 'gambler' && s.water < 8 ? 'taste' : 'discard'
    }
    if (eventId === 'ev_rain_dance') {
      return (s.currentWeather?.rain ?? 0) < 3 ? 'boost' : 'peek'
    }
    if (eventId === 'ev_forbidden_zone') {
      return leader.personality === 'leader' ? 'block_search' : 'block_wood'
    }
    if (eventId === 'ev_others_attack') {
      return choices.includes('repel_gun') && leader.personality !== 'selfish' ? 'repel_gun' : 'pay_wf'
    }
    if (eventId === 'ev_volcano_rumble') {
      return s.water >= 5 && s.food >= 5 ? 'sacrifice_res' : 'sacrifice_vote'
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
      (sum, p) => sum + (p.characterId === 'survivalist' ? 0 : p.characterId === 'burly' ? 2 : 1),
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
      (rain > 0 || actor.characterId === 'foresighted' || (actor.characterId === 'dowser' && s.rafts * 6 + s.wood >= 1))

    const isSelfish = actor.personality === 'selfish' || actor.personality === 'paranoid'
    const isGambler = actor.personality === 'gambler'
    const isHurricane = s.currentWeather?.isHurricane ?? false

    const waterGoal = isHurricane ? nWater * 2 : nWater
    const foodGoal = isHurricane ? nFood * 2 : nFood

    // Selfish/paranoid might sneak to wreckage if not critically starving
    if (
      allowed.includes('search') &&
      isSelfish &&
      s.water >= nWater - 1 &&
      s.food >= nFood - 1 &&
      Math.random() < (isHurricane ? 0.2 : 0.48)
    ) {
      return { action: 'search', extraBalls: 0 }
    }

    if (canWater && (s.water < waterGoal || (rain >= 2 && s.water <= s.food + 1))) {
      return { action: 'water', extraBalls: 0 }
    }
    if (allowed.includes('fish') && s.food < foodGoal) {
      return { action: 'fish', extraBalls: 0 }
    }
    if (allowed.includes('wood') && s.rafts < nRafts) {
      let extraBalls = 1
      if (isGambler || actor.characterId === 'snake_charmer') extraBalls = 3
      else if (isHurricane) extraBalls = 2
      else if (actor.personality === 'paranoid') extraBalls = 0
      return { action: 'wood', extraBalls }
    }
    if (allowed.includes('search') && Math.random() < 0.45) {
      return { action: 'search', extraBalls: 0 }
    }
    if (canWater && rain >= 2) return { action: 'water', extraBalls: 0 }
    if (allowed.includes('fish') && s.food <= s.water) return { action: 'fish', extraBalls: 0 }
    if (allowed.includes('wood')) return { action: 'wood', extraBalls: isGambler ? 2 : 1 }
    return { action: allowed[0] ?? 'fish', extraBalls: 0 }
  }

  private pickSearchSpeech(p?: CpuPersonality): string {
    if (p === 'selfish') return 'ちょっと漂流物を見てくるだけさ…'
    if (p === 'paranoid') return '護身用の道具が必要なんだ…'
    return 'いい物資がないか探してくる！'
  }
}

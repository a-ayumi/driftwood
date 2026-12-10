import './style.css'
import { BASE_DECK_COUNT, EXPANSION_DECK_COUNT } from './data/cards'
import { CpuBrain } from './game/cpu'
import { GameEngine } from './game/engine'
import type { GameOptions, Phase, ShortageStage } from './game/types'
import { DriftwoodApp } from './ui/app'

const root = document.getElementById('app')
if (!root) {
  throw new Error('Root element #app not found')
}

const app = new DriftwoodApp(root)

interface SimulationReport {
  games: number
  players: number
  useExpansion: boolean
  escapedCount: number
  allSurvivedCount: number
  allDeadCount: number
  hurricaneWipedCount: number
  avgRounds: number
  avgSurvivors: number
  stalledGames: number
  baseDeckCount: number
  expansionDeckCount: number
}

function runSimulation(games = 20, players = 6, useExpansion = false): SimulationReport {
  let escapedCount = 0
  let allSurvivedCount = 0
  let allDeadCount = 0
  let hurricaneWipedCount = 0
  let totalRounds = 0
  let totalSurvivors = 0
  let stalledGames = 0

  for (let g = 0; g < games; g++) {
    const engine = new GameEngine({
      roomCode: `SIM${g}`,
      mode: 'solo',
      hostId: 'sim_0',
      hostName: 'Sim0',
      seed: 1000 + g * 97 + (useExpansion ? 5000 : 0),
      options: {
        useExpansionCards: useExpansion,
        useExpansionCharacters: useExpansion,
        useExpansionEvents: useExpansion,
        tournamentMode: 'cooperative',
        gameSpeed: 'fast',
      },
    })
    // Convert host to CPU so simulation runs autonomously
    engine.state.players[0]!.isCpu = true
    engine.state.players[0]!.personality = 'leader'
    engine.addCpuPlayers(players - 1)
    engine.startGame()

    const brain = new CpuBrain()
    let steps = 0
    while (engine.state.phase !== 'GAME_OVER' && steps < 600) {
      const ok = brain.step(engine)
      if (!ok) break
      steps++
    }

    if (engine.state.phase !== 'GAME_OVER' || !engine.state.gameOver) {
      stalledGames++
      continue
    }

    const go = engine.state.gameOver
    totalRounds += go.roundsSurvived
    totalSurvivors += go.survivorIds.length
    if (go.outcome === 'escaped') {
      escapedCount++
      if (go.survivorIds.length === players) allSurvivedCount++
    } else if (go.outcome === 'all_dead') {
      allDeadCount++
    } else {
      hurricaneWipedCount++
    }
  }

  const finished = Math.max(1, games - stalledGames)
  return {
    games,
    players,
    useExpansion,
    escapedCount,
    allSurvivedCount,
    allDeadCount,
    hurricaneWipedCount,
    avgRounds: Number((totalRounds / finished).toFixed(2)),
    avgSurvivors: Number((totalSurvivors / finished).toFixed(2)),
    stalledGames,
    baseDeckCount: BASE_DECK_COUNT,
    expansionDeckCount: EXPANSION_DECK_COUNT,
  }
}

declare global {
  interface Window {
    __driftwood: {
      app: DriftwoodApp
      readonly engine: GameEngine | null
      state: () => ReturnType<DriftwoodApp['hostSession'] extends infer H ? () => H : never> | unknown
      startQuickSolo: (players?: number, opts?: Partial<GameOptions>) => Promise<void>
      stepCpu: (n?: number) => number
      forcePhase: (phase: Phase) => void
      forceShortage: (stage?: ShortageStage, waterVal?: number, foodVal?: number) => void
      setWeather: (rain: 0 | 1 | 2 | 3, isHurricane?: boolean) => void
      setQuality: (q: 'high' | 'low') => void
      setGameSpeed: (speed: import('./game/types').GameSpeed) => void
      runSimulation: (games?: number, players?: number, useExpansion?: boolean) => SimulationReport
    }
  }
}

window.__driftwood = {
  app,
  get engine() {
    return app.hostSession?.engine ?? null
  },
  state() {
    if (app.hostSession) {
      return app.hostSession.engine.state
    }
    return app.guestSession?.latestState ?? null
  },
  startQuickSolo(players = 6, opts?: Partial<GameOptions>) {
    return app.startQuickSolo(players, opts)
  },
  stepCpu(n = 1) {
    const hs = app.hostSession
    if (!hs) return 0
    let done = 0
    for (let i = 0; i < n; i++) {
      if (hs.cpu.step(hs.engine)) done++
      else break
    }
    // Sync UI via fake harmless render update
    hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' })
    return done
  },
  forcePhase(phase: Phase) {
    const hs = app.hostSession
    if (!hs) return
    hs.engine.state.phase = phase
    hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' })
  },
  forceShortage(stage: ShortageStage = 'water', waterVal = 2, foodVal = 2) {
    const hs = app.hostSession
    if (!hs) return
    const eng = hs.engine
    eng.state.water = waterVal
    eng.state.food = foodVal
    eng.state.phase = 'SHORTAGE_PREP'
    const living = eng.getLivingPlayers()
    const stock = stage === 'water' || stage === 'escape_water' ? waterVal : stage === 'food' || stage === 'escape_food' ? foodVal : eng.state.rafts
    eng.state.shortage = {
      stage,
      deficit: Math.max(1, living.length - stock),
      zeroStockNoVote: false,
      paidPlayerIds: [],
      exemptPlayerIds: [],
      readyPlayerIds: [],
      votes: {},
      crystalOrbPendingIds: [],
      crystalOrbRevealDone: false,
      tieCandidates: [],
      accusedPlayerId: null,
      canSelfSave: false,
    }
    hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' })
  },
  setWeather(rain: 0 | 1 | 2 | 3, isHurricane = false) {
    const hs = app.hostSession
    if (!hs) return
    hs.engine.state.currentWeather = {
      id: 'dbg_w',
      rain,
      isHurricane,
      label: isHurricane ? '破滅の大嵐' : `雨量${rain}`,
    }
    hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' })
  },
  setQuality(q: 'high' | 'low') {
    app.setQuality(q)
  },
  setGameSpeed(speed: import('./game/types').GameSpeed) {
    const hs = app.hostSession
    if (!hs) return
    hs.submitIntent(hs.hostId, { type: 'SET_GAME_SPEED', speed })
  },
  runSimulation,
}

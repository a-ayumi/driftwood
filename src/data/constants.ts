export const GAME_TITLE = 'DRIFTWOOD'
export const GAME_SUBTITLE = '嵐の前の漂流記'

export const MIN_PLAYERS = 3
export const MAX_PLAYERS = 12
export const RESOURCE_MAX = 36
export const WOOD_PER_RAFT = 6

export interface BagBall {
  readonly id: number
  readonly color: 'white' | 'black'
  readonly fish: 1 | 2 | 3
}

export const BAG_BALLS: readonly BagBall[] = [
  { id: 1, color: 'white', fish: 1 },
  { id: 2, color: 'white', fish: 1 },
  { id: 3, color: 'white', fish: 1 },
  { id: 4, color: 'white', fish: 2 },
  { id: 5, color: 'white', fish: 2 },
  { id: 6, color: 'black', fish: 3 },
]

export const INITIAL_RESOURCES: Readonly<Record<number, { water: number; food: number }>> = {
  3: { water: 6, food: 5 },
  4: { water: 8, food: 7 },
  5: { water: 10, food: 8 },
  6: { water: 12, food: 10 },
  7: { water: 14, food: 12 },
  8: { water: 16, food: 13 },
  9: { water: 18, food: 15 },
  10: { water: 20, food: 16 },
  11: { water: 22, food: 18 },
  12: { water: 24, food: 20 },
}

export function initialHandSize(playerCount: number): number {
  return playerCount <= 8 ? 4 : 3
}

export interface WeatherDef {
  readonly id: string
  readonly rain: 0 | 1 | 2 | 3
  readonly isHurricane: boolean
  readonly label: string
  readonly count: number
}

export const WEATHER_DISTRIBUTION: readonly WeatherDef[] = [
  { id: 'w0', rain: 0, isHurricane: false, label: '灼熱の快晴', count: 3 },
  { id: 'w1', rain: 1, isHurricane: false, label: 'おだやかな小雨', count: 3 },
  { id: 'w2', rain: 2, isHurricane: false, label: '恵みの通り雨', count: 3 },
  { id: 'w3', rain: 3, isHurricane: false, label: '激しいスコール', count: 2 },
  { id: 'wh', rain: 2, isHurricane: true, label: '破滅の大嵐', count: 1 },
]

export interface AvatarConfig {
  readonly id: number
  readonly name: string
  readonly skin: string
  readonly hair: string
  readonly hairStyle: 'spiky' | 'bob' | 'ponytail' | 'bun' | 'curly' | 'bald'
  readonly outfit: string
  readonly accessory: 'none' | 'bandana' | 'glasses' | 'strawhat' | 'flower' | 'eyepatch'
}

export const AVATARS: readonly AvatarConfig[] = [
  { id: 0, name: 'カイト', skin: '#f6d0b1', hair: '#2a3342', hairStyle: 'spiky', outfit: '#2b7a78', accessory: 'bandana' },
  { id: 1, name: 'ミナト', skin: '#f2c19c', hair: '#7c4d2b', hairStyle: 'bob', outfit: '#e06d53', accessory: 'glasses' },
  { id: 2, name: 'サクラ', skin: '#fde0c8', hair: '#c04868', hairStyle: 'ponytail', outfit: '#4a7c59', accessory: 'flower' },
  { id: 3, name: 'レン', skin: '#e8b691', hair: '#1d222b', hairStyle: 'curly', outfit: '#3d5a80', accessory: 'none' },
  { id: 4, name: 'ヒナタ', skin: '#f7d2b4', hair: '#d9822b', hairStyle: 'bun', outfit: '#d4a373', accessory: 'strawhat' },
  { id: 5, name: 'ソラ', skin: '#f0c4a0', hair: '#3b6ea5', hairStyle: 'spiky', outfit: '#e76f51', accessory: 'none' },
  { id: 6, name: 'アオイ', skin: '#fae0cb', hair: '#2e4057', hairStyle: 'bob', outfit: '#6d597a', accessory: 'bandana' },
  { id: 7, name: 'ハルト', skin: '#d9a17a', hair: '#262322', hairStyle: 'bald', outfit: '#b56576', accessory: 'eyepatch' },
  { id: 8, name: 'ユイ', skin: '#f9d7bd', hair: '#5a3e2b', hairStyle: 'ponytail', outfit: '#2a9d8f', accessory: 'glasses' },
  { id: 9, name: 'リク', skin: '#eab994', hair: '#8d5b4c', hairStyle: 'curly', outfit: '#bc6c25', accessory: 'strawhat' },
  { id: 10, name: 'コハル', skin: '#f6d1b3', hair: '#a44a3f', hairStyle: 'bun', outfit: '#52796f', accessory: 'flower' },
  { id: 11, name: 'タクミ', skin: '#e2af88', hair: '#1f2937', hairStyle: 'spiky', outfit: '#457b9d', accessory: 'none' },
]

export const CPU_NAMES: readonly string[] = AVATARS.map((a) => a.name)

export const QUICK_PHRASES: readonly string[] = [
  '水を取りに行くよ！',
  '食料がヤバい、誰か釣り頼む！',
  'いかだ作り進めよう！',
  '船あさりばっかり怪しくない？',
  '水か食料カード持ってるよ！',
  '今夜はみんな助かるはず…！',
  '撃たないで！協力する！',
  'あやしい奴に投票しよう…',
]

export const CPU_THINK_DELAY_MS = 1050
export const PEER_ID_PREFIX = 'drft-'
export const ROOM_CODE_LENGTH = 5
export const DEFAULT_MAX_LOG = 80

import type { CpuPersonality, GameSpeed } from '../game/types'

export interface GameSpeedSpec {
  readonly id: GameSpeed
  readonly label: string
  readonly shortLabel: string
  readonly cpuStepMs: number
  readonly eventHoldMs: number
  readonly cutinDurationMs: number
}

export const GAME_SPEED_ORDER: readonly GameSpeed[] = ['slow', 'normal', 'fast']

export const GAME_SPEED_SPECS: Readonly<Record<GameSpeed, GameSpeedSpec>> = {
  slow: {
    id: 'slow',
    label: '🐢 じっくり',
    shortLabel: '🐢遅',
    cpuStepMs: 1700,
    eventHoldMs: 2800,
    cutinDurationMs: 3600,
  },
  normal: {
    id: 'normal',
    label: '▶ ふつう',
    shortLabel: '▶並',
    cpuStepMs: 1050,
    eventHoldMs: 2000,
    cutinDurationMs: 2800,
  },
  fast: {
    id: 'fast',
    label: '⏩ はやめ',
    shortLabel: '⏩速',
    cpuStepMs: 520,
    eventHoldMs: 1100,
    cutinDurationMs: 1800,
  },
}

export interface CpuPersonalitySpec {
  readonly id: CpuPersonality
  readonly icon: string
  readonly label: string
  readonly isAggressive: boolean
  readonly description: string
}

export const CPU_PERSONALITY_SPECS: Readonly<Record<CpuPersonality, CpuPersonalitySpec>> = {
  assassin: {
    id: 'assassin',
    icon: '🔪',
    label: '暗殺者',
    isAggressive: true,
    description: '難破船で武器を集め、手札の多い相手や脅威を容赦なく狙撃・排除する冷酷派',
  },
  berserker: {
    id: 'berserker',
    icon: '🔥',
    label: '狂犬',
    isAggressive: true,
    description: '銃と弾が揃えば1日目からでも即発砲する超好戦派。口減らしに躊躇なし',
  },
  opportunist: {
    id: 'opportunist',
    icon: '🦊',
    label: '略奪者',
    isAggressive: true,
    description: '難破船漁りと強奪が大好き。危機時は銃や罠で出し抜くハイエナ型',
  },
  vengeful: {
    id: 'vengeful',
    icon: '⚡',
    label: '執念',
    isAggressive: true,
    description: '怪しい動きや裏切りを根に持ち、銃撃と投票で徹底的に追い詰める攻撃派',
  },
  paranoid: {
    id: 'paranoid',
    icon: '👁️',
    label: '猜疑心',
    isAggressive: true,
    description: '銃持ちや探索常習者を極度に警戒し、やられる前に先手で撃つ防衛過剰派',
  },
  gambler: {
    id: 'gambler',
    icon: '🎲',
    label: '博徒',
    isAggressive: false,
    description: '伐採で大玉を狙い、危険なイベントにも突っ込むハイリスク志向',
  },
  leader: {
    id: 'leader',
    icon: '🧭',
    label: '統率者',
    isAggressive: false,
    description: '水・食料と秩序を整えつつ、嵐や裏切り者には冷徹に決断を下す',
  },
  diplomat: {
    id: 'diplomat',
    icon: '🕊️',
    label: '協調派',
    isAggressive: false,
    description: 'なるべく全員脱出を目指し物資を差し出すが、追い詰められれば自衛する',
  },
}

// 12-entry pool: 9/12 (75%) aggressive/predatory personalities
export const CPU_PERSONALITY_POOL: readonly CpuPersonality[] = [
  'assassin',
  'assassin',
  'berserker',
  'berserker',
  'opportunist',
  'opportunist',
  'vengeful',
  'vengeful',
  'paranoid',
  'gambler',
  'leader',
  'diplomat',
]

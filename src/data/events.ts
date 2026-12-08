export type EventLevel = 1 | 2 | 3

export interface EventChoice {
  readonly id: string
  readonly label: string
  readonly description: string
}

export interface EventDef {
  readonly id: string
  readonly level: EventLevel
  readonly name: string
  readonly icon: string
  readonly flavor: string
  readonly description: string
  readonly resolution: 'auto' | 'leader_choice' | 'vote_benefit' | 'vote_sacrifice'
  readonly choices?: readonly EventChoice[]
}

export const EVENT_DEFS: readonly EventDef[] = [
  // ===== Level 1 (穏やか・探索発見系: 6種) =====
  {
    id: 'ev_deserted_camp',
    level: 1,
    name: '無人の野営地',
    icon: '🏕️',
    flavor: '先客たちが留守にしている隙に…',
    description: 'リーダーが選んだ資源を合計2つ（水・食料・木材から選択）獲得する。',
    resolution: 'leader_choice',
    choices: [
      { id: 'water2', label: '💧 水 +2', description: '共有の水を2増やす' },
      { id: 'food2', label: '🐟 食料 +2', description: '共有の食料を2増やす' },
      { id: 'wood2', label: '🪵 木材 +2', description: 'いかだトラックを2進める' },
      { id: 'wf1', label: '💧+1 & 🐟+1', description: '水と食料を1ずつ増やす' },
    ],
  },
  {
    id: 'ev_secret_storage',
    level: 1,
    name: '隠し倉庫',
    icon: '🗝️',
    flavor: '砂浜の岩陰から木箱が見つかった！',
    description: '生存している全員が漂着品カードを1枚ずつ引く。',
    resolution: 'auto',
  },
  {
    id: 'ev_charity',
    level: 1,
    name: '島の施し',
    icon: '🧺',
    flavor: '先客が哀れんでお裾分けしてくれた。',
    description: '手札が2枚以下の生存者全員が、漂着品カードを1枚引く。',
    resolution: 'auto',
  },
  {
    id: 'ev_new_friend',
    level: 1,
    name: '陽気な先客',
    icon: '🤝',
    flavor: '長い友情の始まりかもしれない？',
    description: 'リーダーの選択で「共有の水+1＆食料+1」または「リーダーがカード2枚引く」。',
    resolution: 'leader_choice',
    choices: [
      { id: 'supply', label: 'みんなに 水+1・食料+1', description: '共有在庫を増やす' },
      { id: 'cards', label: 'リーダーがカード2枚引く', description: '自分だけ2枚獲得！' },
    ],
  },
  {
    id: 'ev_barter',
    level: 1,
    name: '物々交換',
    icon: '⚖️',
    flavor: '持ちつ持たれつの交渉だ。',
    description: 'リーダーの選択で資源2を別の資源2に変換（または交換しない）。',
    resolution: 'leader_choice',
    choices: [
      { id: 'w_to_f', label: '水2 → 食料2', description: '水を2減らし食料を2増やす' },
      { id: 'f_to_w', label: '食料2 → 水2', description: '食料を2減らし水を2増やす' },
      { id: 'w_to_wood', label: '水2 → 木材2', description: '水を2減らし木材を2増やす' },
      { id: 'skip', label: '交換しない', description: '何もしない' },
    ],
  },
  {
    id: 'ev_island_gift',
    level: 1,
    name: '島の祝福',
    icon: '🎁',
    flavor: '思ったより悪い連中じゃないかも…？',
    description: 'リーダーは漂着品山札の一番上を全員に公開してから手札に加える。',
    resolution: 'auto',
  },

  // ===== Level 2 (取引と試練: 6種) =====
  {
    id: 'ev_lumberjack',
    level: 2,
    name: '木こりとの取引',
    icon: '🪓',
    flavor: '先客の鋭い斧なら早そうだ。',
    description: 'リーダーが決めれば、グループでランダム2枚の手札と引き換えに木材+3を得る。',
    resolution: 'leader_choice',
    choices: [
      { id: 'trade', label: 'リーダー手札2枚 → 木材+3', description: 'カード2枚を捨てて木材を3得る' },
      { id: 'skip', label: '取引しない', description: '見送る' },
    ],
  },
  {
    id: 'ev_marketplace',
    level: 2,
    name: '森の青空市',
    icon: '🏪',
    flavor: '毎週火曜…いや今日は何曜日だ？',
    description: '山札の上から3枚のうち1枚を水1または食料1で買うか、見送る（リーダー決定）。',
    resolution: 'leader_choice',
    choices: [
      { id: 'buy_w', label: '水1払ってトップを引く', description: '水を1消費してリーダーが1枚獲得' },
      { id: 'buy_f', label: '食料1払ってトップを引く', description: '食料を1消費してリーダーが1枚獲得' },
      { id: 'skip', label: '買わない', description: '見送る' },
    ],
  },
  {
    id: 'ev_mystery_tank',
    level: 2,
    name: '謎のポリタンク',
    icon: '🛢️',
    flavor: '飲める水かどうか試してみる？',
    description: 'リーダーは試飲（玉2個引き：全白なら水+4、黒が含まれると毒マヒ）か破棄を選べる。',
    resolution: 'leader_choice',
    choices: [
      { id: 'taste', label: '試飲する（成功で水+4 / 失敗でマヒ）', description: '麻袋から2玉引く賭け' },
      { id: 'discard', label: '危険なので捨てる', description: '安全策をとる' },
    ],
  },
  {
    id: 'ev_rain_dance',
    level: 2,
    name: '雨乞いの舞',
    icon: '💃',
    flavor: '天に祈れば雨雲も動くかもしれない。',
    description: 'リーダーは今日の天候の雨量を+1するか、次の日の雨予報を覗いて雨+0のまま進めるか選べる。',
    resolution: 'leader_choice',
    choices: [
      { id: 'boost', label: '踊って今日の雨量+1', description: '今日の雨量を最大3まで1増やす' },
      { id: 'peek', label: '明日の天気を覗く', description: '次の天候カードを自分だけ確認' },
    ],
  },
  {
    id: 'ev_forbidden_zone',
    level: 2,
    name: '立入禁止区域',
    icon: '🚧',
    flavor: '先客の縄張りには近づくなと警告された。',
    description: 'リーダーがこのラウンド終了まで封鎖するアクション（釣り/水汲み/伐採/探索）を1つ決める。',
    resolution: 'leader_choice',
    choices: [
      { id: 'block_search', label: '難破船探索を封鎖', description: '今日は船あさり禁止' },
      { id: 'block_wood', label: '伐採を封鎖', description: '今日は伐採禁止' },
      { id: 'block_fish', label: '釣りを封鎖', description: '今日は釣り禁止' },
      { id: 'block_water', label: '水汲みを封鎖', description: '今日は水汲み禁止' },
    ],
  },
  {
    id: 'ev_looting',
    level: 2,
    name: '拠点の略奪',
    icon: '🦝',
    flavor: '先客にキャンプが見つかってしまった！',
    description: 'グループ全体で手札合計3枚を捨てるか、水1と食料1を失うかリーダーが決める。',
    resolution: 'leader_choice',
    choices: [
      { id: 'lose_res', label: '水1 & 食料1 を失う', description: '備蓄を差し出す' },
      { id: 'lose_cards', label: '手札を計3枚差し出す', description: '生存者から計3枚ランダム破棄' },
    ],
  },

  // ===== Level 3 (過酷・襲撃と犠牲: 6種) =====
  {
    id: 'ev_others_attack',
    level: 3,
    name: '先客の襲撃',
    icon: '🏹',
    flavor: 'やはり連中は友好的ではなかった！',
    description: '共有資源を合計4失う（銃＋信号弾を持つ者が1発撃てば撃退して無効化！）。',
    resolution: 'leader_choice',
    choices: [
      { id: 'pay_wf', label: '水2 & 食料2 を失う', description: '備蓄を奪われる' },
      { id: 'pay_wood', label: '水1・食1・木2 を失う', description: '木材も使って被害分散' },
      { id: 'repel_gun', label: '信号弾を撃って撃退！', description: '拳銃装備者が弾1発消費で被害0' },
    ],
  },
  {
    id: 'ev_counterattack',
    level: 3,
    name: '反撃作戦',
    icon: '🔥',
    flavor: '飢えが手段を選ばせなくする。奪い返せ！',
    description: '好きな資源+1を得る。銃＋信号弾を使えば威嚇して資源+3を得る。',
    resolution: 'leader_choice',
    choices: [
      { id: 'take_w1', label: '水 +1', description: 'こっそり水を奪う' },
      { id: 'take_f1', label: '食料 +1', description: 'こっそり食料を奪う' },
      { id: 'raid_gun', label: '信号弾で威嚇！ 資源+3', description: '拳銃装備者が弾1発消費で水2・食1' },
    ],
  },
  {
    id: 'ev_sacred_grave',
    level: 3,
    name: '聖なる墓地',
    icon: '⛩️',
    flavor: '神秘的な気配…あと一人分の場所があるようだ。',
    description: '投票で1人を選ぶ。選ばれた者は次に死亡しても次のラウンド開始時に1度だけ自動復活する！',
    resolution: 'vote_benefit',
  },
  {
    id: 'ev_bulletproof_vest',
    level: 3,
    name: '防弾ベスト',
    icon: '🦺',
    flavor: '掘り出し物だが1着しかない…（自分には投票不可）',
    description: '自分以外に投票して最多票の1人が受け取る。所持者はこの試合中、銃撃で死ななくなる。',
    resolution: 'vote_benefit',
  },
  {
    id: 'ev_island_tax',
    level: 3,
    name: '島の通行税',
    icon: '💰',
    flavor: 'この島はタックスヘイブンじゃないぞ。',
    description: 'リーダーが課税する資源（水/食料/木材）を1つ選ぶ。このラウンド中その行動ごとに収穫-1。',
    resolution: 'leader_choice',
    choices: [
      { id: 'tax_fish', label: '釣りに課税 (-1)', description: '釣りの成果が毎回-1' },
      { id: 'tax_water', label: '水汲みに課税 (-1)', description: '水汲みの成果が毎回-1' },
      { id: 'tax_wood', label: '伐採に課税 (-1)', description: '伐採の成果が毎回-1' },
    ],
  },
  {
    id: 'ev_volcano_rumble',
    level: 3,
    name: '火山の鳴動',
    icon: '🌋',
    flavor: '火山の神が供物を求めている…！',
    description: 'リーダーが「生贄を1人投票で選ぶ」か「水2＆食料2を捧げる」かを決断する。',
    resolution: 'leader_choice',
    choices: [
      { id: 'sacrifice_res', label: '水2 & 食料2 を捧げる', description: '資源を差し出して鎮める' },
      { id: 'sacrifice_vote', label: '投票で生贄を1人選ぶ', description: '最多票の1人が犠牲になる' },
    ],
  },
]

export const EVENT_BY_ID: Readonly<Record<string, EventDef>> = Object.fromEntries(
  EVENT_DEFS.map((e) => [e.id, e])
)

export function buildEventDeckIds(rand: () => number): string[] {
  const pick4 = (lvl: EventLevel) => {
    const pool = EVENT_DEFS.filter((e) => e.level === lvl).map((e) => e.id)
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      const tmp = pool[i]!
      pool[i] = pool[j]!
      pool[j] = tmp
    }
    return pool.slice(0, 4)
  }
  return [...pick4(1), ...pick4(2), ...pick4(3)]
}

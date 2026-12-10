import os
import subprocess
import sys
import time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SHOTS = os.path.join(ROOT, "tools", "test", "shots")
os.makedirs(SHOTS, exist_ok=True)
PORT = 4182
BASE_URL = f"http://localhost:{PORT}/"


def main():
    server = subprocess.Popen(
        ["npx", "vite", "preview", "--port", str(PORT), "--strictPort"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    time.sleep(1.5)
    errors = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # 1. Fast-forward simulations + Mobile Portrait (390x844)
            ctx = browser.new_context(viewport={"width": 390, "height": 844})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)

            page.goto(BASE_URL, wait_until="networkidle")
            page.wait_for_timeout(450)

            # Simulations
            sim_base = page.evaluate("window.__driftwood.runSimulation(20, 6, false)")
            sim_exp = page.evaluate("window.__driftwood.runSimulation(15, 6, true)")
            print("SIM_BASE:", sim_base)
            print("SIM_EXP :", sim_exp)
            assert sim_base["baseDeckCount"] == 54, f"Expected 54 base cards, got {sim_base['baseDeckCount']}"
            assert sim_base["expansionDeckCount"] == 20, f"Expected 20 exp cards, got {sim_base['expansionDeckCount']}"
            assert sim_base["stalledGames"] == 0, f"Stalled base games: {sim_base['stalledGames']}"
            assert sim_exp["stalledGames"] == 0, f"Stalled exp games: {sim_exp['stalledGames']}"

            # Screenshot 1: Mobile Title + safe-edge, non-overlap & zero-scroll check
            title_check = page.evaluate("""() => {
                const doc = document.documentElement;
                const svg = document.querySelector('.avatar-btn .avatar-svg');
                const hint = document.querySelector('.avatar-tap-hint');
                const logo = document.querySelector('.hero-logo');
                const footerBtn = document.querySelector('.title-footer button');
                const svgRect = svg ? svg.getBoundingClientRect() : null;
                const hintRect = hint ? hint.getBoundingClientRect() : null;
                const logoRect = logo ? logo.getBoundingClientRect() : null;
                const footerRect = footerBtn ? footerBtn.getBoundingClientRect() : null;
                return {
                    docOk: doc.scrollHeight <= doc.clientHeight + 1,
                    docSizes: [doc.scrollHeight, doc.clientHeight],
                    avatarNoOverlap: Boolean(svgRect && hintRect && hintRect.top >= svgRect.bottom - 1),
                    logoTop: logoRect ? logoRect.top : null,
                    footerClearance: footerRect ? (844 - footerRect.bottom) : null,
                };
            }""")
            print("TITLE_CHECK:", title_check)
            assert title_check["docOk"], f"Title scroll overflow: {title_check}"
            assert title_check["avatarNoOverlap"], f"Avatar hint overlaps SVG: {title_check}"
            assert title_check["logoTop"] is not None and title_check["logoTop"] >= 38, f"Title too close to top edge: {title_check}"
            assert title_check["footerClearance"] is not None and title_check["footerClearance"] >= 20, f"Title footer too close to bottom edge: {title_check}"
            page.screenshot(path=os.path.join(SHOTS, "mobile_title.png"))

            # Screenshot 2: Mobile Online Lobby with QR + slot-tap CPU add/remove + speed cycle + safe-edge check
            page.get_by_text("同一ブラウザテスト").click()
            page.wait_for_timeout(350)
            assert page.get_by_role("button", name="+CPU").count() == 0, "Legacy +CPU button still present!"
            assert page.get_by_role("button", name="6人化").count() == 0, "Legacy 6人化 button still present!"

            page.locator(".lobby-player-chip.is-empty").first.click()
            page.wait_for_timeout(120)
            page.locator(".lobby-player-chip.is-empty").first.click()
            page.wait_for_timeout(120)
            assert len(page.evaluate("() => window.__driftwood.state().players")) == 3, "Slot-tap add failed!"

            page.locator(".lobby-player-chip.is-cpu-removable").first.click()
            page.wait_for_timeout(120)
            assert len(page.evaluate("() => window.__driftwood.state().players")) == 2, "CPU chip tap remove failed!"

            page.locator(".lobby-player-chip.is-empty").first.click()
            page.wait_for_timeout(200)
            assert len(page.evaluate("() => window.__driftwood.state().players")) == 3, "Slot-tap re-add failed!"

            speed_seq = []
            for _ in range(3):
                page.locator(".toggle-row button.btn-speed").click()
                page.wait_for_timeout(80)
                speed_seq.append(page.evaluate("() => window.__driftwood.state().options.gameSpeed"))
            print("LOBBY_SPEED_SEQ:", speed_seq)
            assert speed_seq == ["fast", "slow", "normal"], f"Unexpected Lobby speed sequence: {speed_seq}"

            qr_present = page.evaluate("() => { const c = document.querySelector('.qr-box canvas'); return Boolean(c && c.width > 0); }")
            assert qr_present, "QR canvas did not render!"
            lobby_check = page.evaluate("""() => {
                const doc = document.documentElement;
                const topBtn = document.querySelector('.lobby-topbar button');
                const footBtn = document.querySelector('.lobby-footer button');
                const tr = topBtn ? topBtn.getBoundingClientRect() : null;
                const fr = footBtn ? footBtn.getBoundingClientRect() : null;
                const cpuChips = [...document.querySelectorAll('.lobby-player-chip.is-cpu-removable')];
                const cpuRoleLabels = cpuChips.map(c => c.querySelector('.res-sub')?.textContent || '');
                return {
                    docOk: doc.scrollHeight <= doc.clientHeight + 1,
                    sizes: [doc.scrollHeight, doc.clientHeight],
                    topBtnTop: tr ? tr.top : null,
                    footerClearance: fr ? (844 - fr.bottom) : null,
                    hasDeadVoiceToggle: document.body.innerText.includes('死者の声'),
                    cpuRoleLabels,
                };
            }""")
            print("LOBBY_CHECK:", lobby_check)
            assert lobby_check["docOk"], f"Lobby overflow: {lobby_check}"
            assert lobby_check["topBtnTop"] is not None and lobby_check["topBtnTop"] >= 38, f"Lobby topbar too close to top: {lobby_check}"
            assert lobby_check["footerClearance"] is not None and lobby_check["footerClearance"] >= 20, f"Lobby footer too close to bottom: {lobby_check}"
            assert not lobby_check["hasDeadVoiceToggle"], f"Dead voices toggle still present: {lobby_check}"
            assert len(lobby_check["cpuRoleLabels"]) == 2 and all(x and '🤖CPU' not in x for x in lobby_check["cpuRoleLabels"]), f"Personality labels missing: {lobby_check}"
            page.screenshot(path=os.path.join(SHOTS, "mobile_lobby_qr.png"))

            # Start Quick Solo 6-player (with expansion characters enabled to test visual richness)
            page.evaluate("""() => {
                window.__driftwood.startQuickSolo(6, {
                    useExpansionCards: true,
                    useExpansionCharacters: true,
                    useExpansionEvents: false,
                });
                const hs = window.__driftwood.app.hostSession;
                hs.engine.state.phase = 'ACTION';
                hs.engine.state.leaderIndex = 0;
                hs.engine.state.currentActorIndex = 0;
                hs.engine.state.players[0].actionsRemaining = 1;
                hs.engine.state.players[0].sick = false;
                hs.engine.state.water = 10;
                hs.engine.state.food = 10;
                hs.engine.state.wood = 3;
                hs.engine.state.rafts = 2;
                hs.engine.state.players[0].equipped.push({ uid: 'demo_axe', cardId: 'hand_axe' });
                hs.engine.state.players[1].equipped.push({ uid: 'demo_rod', cardId: 'bamboo_rod' });
                hs.engine.state.players[2].equipped.push({ uid: 'demo_gun', cardId: 'flare_gun' });
                hs.engine.state.players[3].hasBulletproofVest = true;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(350)
            page.screenshot(path=os.path.join(SHOTS, "mobile_day.png"))

            snap_js = """() => {
                const pick = (sel) => {
                    const el = document.querySelector(sel);
                    return el ? Math.round(el.getBoundingClientRect().top * 10) / 10 : null;
                };
                return {
                    res: pick('.resources-bar'),
                    grid: pick('.players-grid'),
                    phase: pick('.phase-panel'),
                    hand: pick('.hand-section'),
                    chat: pick('.chat-bar'),
                };
            }"""

            # Verify zero vertical overflow, sharp 0px corners, safe top/bottom clearance, zero hand/chat gap, unclipped cards
            layout_check = page.evaluate("""() => {
                const doc = document.documentElement;
                const shell = document.querySelector('.play-shell');
                const body = document.querySelector('.play-body');
                const canvasBox = document.querySelector('.island-canvas-box');
                const topBar = document.querySelector('.top-bar');
                const chatRow = document.querySelector('.chat-input-row');
                const hand = document.querySelector('.hand-section');
                const chat = document.querySelector('.chat-bar');
                const canvasRect = canvasBox ? canvasBox.getBoundingClientRect() : null;
                const topRect = topBar ? topBar.getBoundingClientRect() : null;
                const rowRect = chatRow ? chatRow.getBoundingClientRect() : null;
                const handRect = hand ? hand.getBoundingClientRect() : null;
                const chatRect = chat ? chat.getBoundingClientRect() : null;
                const handCards = [...document.querySelectorAll('.hand-item')];
                const clippedCards = handCards
                    .map(c => c.getBoundingClientRect())
                    .filter(r => r.left < 0 || r.right > 390);
                const els = [
                    ...document.querySelectorAll('button, .player-tile, .hand-item, .res-cell, .section-block')
                ].slice(0, 20);
                const nonZeroRadii = els
                    .map(e => ({ cls: e.className, r: getComputedStyle(e).borderRadius }))
                    .filter(x => x.r !== '0px' && x.r !== '');
                return {
                    docOk: doc.scrollHeight <= doc.clientHeight + 1,
                    shellOk: shell ? shell.scrollHeight <= shell.clientHeight + 1 : false,
                    bodyOk: body ? body.scrollHeight <= body.clientHeight + 1 : false,
                    topBelowCanvas: Boolean(canvasRect && topRect && topRect.top >= canvasRect.bottom - 1 && topRect.top >= 105),
                    topBarTop: topRect ? topRect.top : null,
                    chatBottomClearance: rowRect ? (844 - rowRect.bottom) : null,
                    handChatGap: (handRect && chatRect) ? Math.abs(chatRect.top - handRect.bottom) : null,
                    handCardCount: handCards.length,
                    clippedCardCount: clippedCards.length,
                    nonZeroRadii,
                };
            }""")
            print("MOBILE_6P_LAYOUT:", layout_check)
            assert layout_check["docOk"] and layout_check["shellOk"] and layout_check["bodyOk"], f"Mobile 6p overflow: {layout_check}"
            assert not layout_check["nonZeroRadii"], f"Rounded borders found: {layout_check['nonZeroRadii']}"
            assert layout_check["topBelowCanvas"], f"Top bar should sit >=105px below canvas: {layout_check}"
            assert layout_check["chatBottomClearance"] is not None and layout_check["chatBottomClearance"] >= 24, f"Chat input too close to bottom edge: {layout_check}"
            assert layout_check["handChatGap"] is not None and layout_check["handChatGap"] <= 2, f"Gap between hand and chat: {layout_check}"
            assert layout_check["handCardCount"] >= 4 and layout_check["clippedCardCount"] == 0, f"Hand cards clipped horizontally: {layout_check}"

            snap_state1 = page.evaluate(snap_js)

            # Verify top-bar speed toggle button & zero horizontal wrap/clipping + CPU inspect personality
            top_fit = page.evaluate("""() => {
                const topLeft = document.querySelector('.top-left');
                const topRight = document.querySelector('.top-right');
                const trRect = topRight ? topRight.getBoundingClientRect() : null;
                const tlRect = topLeft ? topLeft.getBoundingClientRect() : null;
                return {
                    topRightRight: trRect ? Math.round(trRect.right * 10) / 10 : null,
                    topLeftWidth: tlRect ? Math.round(tlRect.width * 10) / 10 : null,
                };
            }""")
            print("TOP_BAR_FIT:", top_fit)
            assert top_fit["topRightRight"] is not None and top_fit["topRightRight"] <= 390, f"Top-right clipped: {top_fit}"
            assert top_fit["topLeftWidth"] is not None and top_fit["topLeftWidth"] >= 90, f"Top-left squeezed: {top_fit}"

            play_speed_seq = []
            for _ in range(3):
                page.locator(".top-right .btn-speed").click()
                page.wait_for_timeout(80)
                play_speed_seq.append(page.evaluate("() => window.__driftwood.state().options.gameSpeed"))
            print("PLAY_SPEED_SEQ:", play_speed_seq)
            assert play_speed_seq == ["fast", "slow", "normal"], f"Play speed button cycle failed: {play_speed_seq}"
            snap_after_speed = page.evaluate(snap_js)
            for key in ["res", "grid", "phase", "hand", "chat"]:
                assert abs(snap_after_speed[key] - snap_state1[key]) <= 1.0, f"Speed toggle shifted '{key}': {snap_state1} -> {snap_after_speed}"

            # Tap-to-reveal resource breakdown modal
            page.locator(".res-cell").first.click()
            page.wait_for_timeout(200)
            res_modal_text = page.locator(".modal-card").inner_text()
            assert "島の資源と脱出条件" in res_modal_text, f"Resource modal unexpected: {res_modal_text}"
            modal_radius = page.evaluate("() => getComputedStyle(document.querySelector('.modal-card')).borderRadius")
            assert modal_radius == "0px", f"Modal has rounded corners: {modal_radius}"
            page.locator(".modal-card button", has_text="閉じる").click()
            page.wait_for_timeout(200)

            # Screenshot 4: Wood risk selection modal & action draw + speech bubble injection (State 2 stability check)
            page.locator("button.action-btn", has_text="伐採").click()
            page.wait_for_timeout(250)
            page.locator(".modal-card button.risk-pill", has_text="+2玉").click()
            page.wait_for_timeout(150)
            page.screenshot(path=os.path.join(SHOTS, "mobile_wood_risk.png"))
            page.locator(".modal-card button", has_text="伐採を実行").click()
            page.wait_for_timeout(350)
            ball_draw = page.evaluate("() => window.__driftwood.state().lastBallDraw")
            assert ball_draw is not None, "Wood action did not record ball draw!"

            page.evaluate("""() => {
                const hs = window.__driftwood.app.hostSession;
                hs.engine.state.players[0].speechBubble = '木材をたくさん持ち帰るぞ！';
                hs.engine.state.players[0].speechUntil = Date.now() + 8000;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(200)
            snap_state2 = page.evaluate(snap_js)

            # State 3 stability check: CPU's turn (action buttons dimmed, zero layout collapse)
            page.evaluate("""() => {
                const hs = window.__driftwood.app.hostSession;
                hs.engine.state.phase = 'ACTION';
                hs.engine.state.currentActorIndex = 1;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(200)
            cpu_turn_btns = page.evaluate("() => [...document.querySelectorAll('.action-grid .action-btn')].every(b => b.disabled)")
            assert cpu_turn_btns, "Action buttons should stay visible and disabled during CPU turn!"
            snap_state3 = page.evaluate(snap_js)

            # Screenshot 5: Voting crisis with storm weather (State 4 stability check)
            page.evaluate("""() => {
                const eng = window.__driftwood.engine;
                eng.state.players[0].sick = false;
                window.__driftwood.setWeather(2, true);
                window.__driftwood.forceShortage('water', 2, 4);
                eng.applyIntent(eng.state.players[0].id, { type: 'CONFIRM_SHORTAGE_PREP' });
                window.__driftwood.app.hostSession.submitIntent(eng.state.players[0].id, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(350)
            vote_check = page.evaluate("""() => {
                const shell = document.querySelector('.play-shell');
                const body = document.querySelector('.play-body');
                return {
                    voteBtns: document.querySelectorAll('.vote-grid button').length,
                    shellOk: shell ? shell.scrollHeight <= shell.clientHeight + 1 : false,
                    bodyOk: body ? body.scrollHeight <= body.clientHeight + 1 : false,
                };
            }""")
            print("MOBILE_VOTING_6P:", vote_check)
            assert vote_check["voteBtns"] > 0, f"Voting buttons missing: {vote_check}"
            assert vote_check["shellOk"] and vote_check["bodyOk"], f"Mobile 6p voting overflow: {vote_check}"
            snap_state4 = page.evaluate(snap_js)

            # Verify <= 1px shift across all 4 states for every landmark!
            snaps = [snap_state1, snap_state2, snap_state3, snap_state4]
            print("STABILITY_SNAPS:", snaps)
            for key in ["res", "grid", "phase", "hand", "chat"]:
                vals = [s[key] for s in snaps]
                assert all(v is not None for v in vals), f"Missing landmark {key}: {snaps}"
                drift = max(vals) - min(vals)
                assert drift <= 1.0, f"Layout jitter detected on '{key}' ({vals}, drift={drift}px)!"

            page.screenshot(path=os.path.join(SHOTS, "mobile_voting.png"))

            # Verify eliminated players have zero voting eligibility (no Voices of the Dead)
            dead_vote_check = page.evaluate("""() => {
                const eng = window.__driftwood.engine;
                const deadP = eng.state.players[2];
                const prevAlive = deadP.alive;
                deadP.alive = false;
                deadP.speechBubble = null;
                eng.setSpeech(deadP.id, '幽霊の発言テスト');
                const voters = eng.getEligibleVoters();
                const res = eng.applyIntent(deadP.id, { type: 'CAST_VOTE', targetId: eng.state.players[1].id });
                const speechAfter = deadP.speechBubble;
                deadP.alive = prevAlive;
                return {
                    allVotersAlive: voters.every(p => p.alive),
                    deadInVoters: voters.some(p => p.id === deadP.id),
                    voteOk: res.ok,
                    speechAfter,
                };
            }""")
            print("DEAD_VOTE_CHECK:", dead_vote_check)
            assert dead_vote_check["allVotersAlive"] and not dead_vote_check["deadInVoters"], f"Dead player included in eligible voters: {dead_vote_check}"
            assert dead_vote_check["voteOk"] is False, f"Dead player vote unexpectedly succeeded: {dead_vote_check}"
            assert dead_vote_check["speechAfter"] is None, f"Dead player received speech bubble: {dead_vote_check}"

            # Screenshot 6: Result screen
            page.evaluate("""() => {
                const eng = window.__driftwood.engine;
                eng.state.phase = 'GAME_OVER';
                eng.state.gameOver = {
                    outcome: 'escaped',
                    survivorIds: eng.state.players.slice(0, 4).map(p => p.id),
                    roundsSurvived: 7,
                    scores: Object.fromEntries(eng.state.players.map((p, i) => [p.id, i < 4 ? 4 : 0])),
                    reason: 'あなた・ミナト・サクラ・レン がいかだに乗って無人島から生還した！'
                };
                window.__driftwood.app.hostSession.submitIntent(eng.state.players[0].id, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(350)
            result_check = page.evaluate("""() => {
                const shell = document.querySelector('.play-shell');
                const body = document.querySelector('.play-body');
                const panel = document.querySelector('.phase-panel.is-gameover');
                const chat = document.querySelector('.chat-bar');
                const panelRect = panel ? panel.getBoundingClientRect() : null;
                const chatRect = chat ? chat.getBoundingClientRect() : null;
                const btns = panel ? [...panel.querySelectorAll('button')] : [];
                const againBtn = btns.find(b => b.textContent && b.textContent.includes('もう1戦'));
                const titleBtn = btns.find(b => b.textContent && b.textContent.includes('タイトルへ'));
                const insidePanel = (btn) => {
                    if (!btn || !panelRect) return false;
                    const r = btn.getBoundingClientRect();
                    return r.top >= panelRect.top - 1 && r.bottom <= panelRect.bottom + 1;
                };
                return {
                    rows: document.querySelectorAll('.result-row').length,
                    shellOk: shell ? shell.scrollHeight <= shell.clientHeight + 1 : false,
                    bodyOk: body ? body.scrollHeight <= body.clientHeight + 1 : false,
                    panelNoScroll: panel ? panel.scrollHeight <= panel.clientHeight + 1 : false,
                    againVisible: insidePanel(againBtn),
                    titleVisible: insidePanel(titleBtn),
                    panelChatGap: (panelRect && chatRect) ? Math.abs(chatRect.top - panelRect.bottom) : null,
                };
            }""")
            print("MOBILE_RESULT_6P:", result_check)
            assert result_check["rows"] == 6 and result_check["shellOk"] and result_check["bodyOk"], f"Result layout invalid: {result_check}"
            assert result_check["panelNoScroll"] and result_check["againVisible"] and result_check["titleVisible"], f"GAME_OVER buttons clipped: {result_check}"
            assert result_check["panelChatGap"] is not None and result_check["panelChatGap"] <= 2, f"Gap between GAME_OVER panel and chat: {result_check}"
            page.screenshot(path=os.path.join(SHOTS, "mobile_result.png"))

            # Verify Food/Water Skip + Special Card Effect Cut-In + Actor/Target Tile Highlights
            page.evaluate("""() => {
                window.__driftwood.startQuickSolo(6, {
                    useExpansionCards: true,
                    useExpansionCharacters: true,
                    useExpansionEvents: false,
                });
                const hs = window.__driftwood.app.hostSession;
                hs.engine.state.phase = 'ACTION';
                hs.engine.state.leaderIndex = 0;
                hs.engine.state.currentActorIndex = 0;
                hs.engine.state.players[0].sick = false;
                hs.engine.state.players[0].actionsRemaining = 1;
                hs.engine.state.lastEffect = null;
                if (hs.engine.state.players[1].hand.length === 0) {
                    hs.engine.state.players[1].hand.push({ uid: 'fx_target_card', cardId: 'water_bottle' });
                    hs.engine.state.players[1].handCount = 1;
                }
                hs.engine.state.players[0].hand.push(
                    { uid: 'fx_biscuit', cardId: 'biscuit' },
                    { uid: 'fx_sleep', cardId: 'sleep_herb' }
                );
                hs.engine.state.players[0].handCount = hs.engine.state.players[0].hand.length;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(200)
            fx_snap_before = page.evaluate(snap_js)

            page.evaluate("""() => {
                const hs = window.__driftwood.app.hostSession;
                hs.submitIntent(hs.hostId, { type: 'PLAY_CARD', cardUid: 'fx_biscuit' });
            }""")
            page.wait_for_timeout(150)
            food_skip = page.evaluate("""() => ({
                lastEffect: window.__driftwood.state().lastEffect,
                hasCutin: Boolean(document.querySelector('.fx-cutin')),
            })""")
            print("FX_FOOD_SKIP:", food_skip)
            assert food_skip["lastEffect"] is None and not food_skip["hasCutin"], f"Plain food should not trigger cut-in: {food_skip}"

            page.evaluate("""() => {
                const hs = window.__driftwood.app.hostSession;
                hs.submitIntent(hs.hostId, {
                    type: 'PLAY_CARD',
                    cardUid: 'fx_sleep',
                    targetId: hs.engine.state.players[1].id,
                });
            }""")
            page.wait_for_timeout(200)
            fx_check = page.evaluate("""() => {
                const cutin = document.querySelector('.fx-cutin');
                const badge = document.querySelector('.fx-cutin .fx-badge');
                const detail = document.querySelector('.fx-cutin .fx-detail');
                const actors = document.querySelectorAll('.player-tile.is-fx-actor').length;
                const targets = document.querySelectorAll('.player-tile.is-fx-target').length;
                return {
                    present: Boolean(cutin),
                    radius: cutin ? getComputedStyle(cutin).borderRadius : null,
                    badge: badge ? badge.textContent : '',
                    detail: detail ? detail.textContent : '',
                    actors,
                    targets,
                };
            }""")
            fx_snap_after = page.evaluate(snap_js)
            print("FX_CUTIN_CHECK:", fx_check)
            assert fx_check["present"] and fx_check["badge"] and fx_check["detail"], f"Cut-in missing: {fx_check}"
            assert fx_check["radius"] == "0px", f"Cut-in has rounded borders: {fx_check}"
            assert fx_check["actors"] == 1 and fx_check["targets"] == 1, f"Actor/target tile highlights wrong: {fx_check}"
            for key in ["res", "grid", "phase", "hand", "chat"]:
                assert abs(fx_snap_after[key] - fx_snap_before[key]) <= 1.0, f"Cut-in shifted '{key}': {fx_snap_before} -> {fx_snap_after}"
            page.screenshot(path=os.path.join(SHOTS, "mobile_fx_cutin.png"))

            # Verify 12-player ACTION and VOTING fit cleanly in 390x844 with zero vertical overflow + capture mobile_12p.png
            ev_fx = page.evaluate("""() => {
                window.__driftwood.startQuickSolo(12, {
                    useExpansionCards: true,
                    useExpansionCharacters: true,
                    useExpansionEvents: true,
                });
                const hs = window.__driftwood.app.hostSession;
                const eventFx = hs.engine.state.lastEffect;
                hs.engine.state.phase = 'ACTION';
                hs.engine.state.leaderIndex = 0;
                hs.engine.state.currentActorIndex = 0;
                hs.engine.state.players[0].actionsRemaining = 1;
                hs.engine.state.players[0].sick = false;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
                return eventFx;
            }""")
            print("EXP_EVENT_FX:", ev_fx)
            assert ev_fx and ev_fx.get("kind") == "event", f"Expansion event did not emit event effect: {ev_fx}"
            page.wait_for_timeout(350)
            layout_12p = page.evaluate("""() => {
                const shell = document.querySelector('.play-shell');
                const body = document.querySelector('.play-body');
                const grid = document.querySelector('.players-grid');
                return {
                    isManyShell: shell ? shell.classList.contains('is-many') : false,
                    hasManyClass: grid ? grid.classList.contains('many-players') : false,
                    shellOk: shell ? shell.scrollHeight <= shell.clientHeight + 1 : false,
                    bodyOk: body ? body.scrollHeight <= body.clientHeight + 1 : false,
                    shellSizes: shell ? [shell.scrollHeight, shell.clientHeight] : null,
                    bodySizes: body ? [body.scrollHeight, body.clientHeight] : null,
                };
            }""")
            print("MOBILE_12P_ACTION:", layout_12p)
            assert layout_12p["isManyShell"] and layout_12p["hasManyClass"] and layout_12p["shellOk"] and layout_12p["bodyOk"], f"Mobile 12p action overflow: {layout_12p}"
            page.screenshot(path=os.path.join(SHOTS, "mobile_12p.png"))

            # Verify 12-player VOTING also has zero vertical overflow
            page.evaluate("""() => {
                const eng = window.__driftwood.engine;
                eng.state.players[0].sick = false;
                window.__driftwood.forceShortage('water', 3, 6);
                eng.applyIntent(eng.state.players[0].id, { type: 'CONFIRM_SHORTAGE_PREP' });
                window.__driftwood.app.hostSession.submitIntent(eng.state.players[0].id, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(300)
            vote_12p = page.evaluate("""() => {
                const shell = document.querySelector('.play-shell');
                const body = document.querySelector('.play-body');
                return {
                    voteBtns: document.querySelectorAll('.vote-grid button').length,
                    shellOk: shell ? shell.scrollHeight <= shell.clientHeight + 1 : false,
                    bodyOk: body ? body.scrollHeight <= body.clientHeight + 1 : false,
                };
            }""")
            print("MOBILE_12P_VOTING:", vote_12p)
            assert vote_12p["voteBtns"] > 0 and vote_12p["shellOk"] and vote_12p["bodyOk"], f"Mobile 12p voting overflow: {vote_12p}"

            # Compact mobile viewport (390x715, Safari bars open) zero-outer-scroll check
            page.set_viewport_size({"width": 390, "height": 715})
            page.evaluate("""() => {
                const hs = window.__driftwood.app.hostSession;
                hs.engine.state.phase = 'ACTION';
                hs.engine.state.currentActorIndex = 0;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(200)
            c12 = page.evaluate("() => { const d = document.documentElement; const s = document.querySelector('.play-shell'); return { docOk: d.scrollHeight <= d.clientHeight + 1, shellOk: s ? s.scrollHeight <= s.clientHeight + 1 : false, sizes: [d.scrollHeight, d.clientHeight] }; }")
            page.evaluate("""() => {
                window.__driftwood.startQuickSolo(6, { useExpansionCards: true, useExpansionCharacters: true, useExpansionEvents: false });
                const hs = window.__driftwood.app.hostSession;
                hs.engine.state.phase = 'ACTION';
                hs.engine.state.currentActorIndex = 0;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(200)
            c6 = page.evaluate("() => { const d = document.documentElement; const s = document.querySelector('.play-shell'); return { docOk: d.scrollHeight <= d.clientHeight + 1, shellOk: s ? s.scrollHeight <= s.clientHeight + 1 : false, sizes: [d.scrollHeight, d.clientHeight] }; }")
            print("COMPACT_390x715:", {"c12": c12, "c6": c6})
            assert c12["docOk"] and c12["shellOk"], f"Compact 12p overflow: {c12}"
            assert c6["docOk"] and c6["shellOk"], f"Compact 6p overflow: {c6}"
            ctx.close()

            # 2. PC Desktop (1280x800) + full-height column fill check
            pc_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            pc_page = pc_ctx.new_page()
            pc_page.on("pageerror", lambda e: errors.append(f"pc pageerror: {e}"))
            pc_page.on("console", lambda m: errors.append(f"pc console.{m.type}: {m.text}") if m.type == "error" else None)
            pc_page.goto(BASE_URL, wait_until="networkidle")
            pc_page.evaluate("""() => {
                window.__driftwood.startQuickSolo(6, {
                    useExpansionCards: true,
                    useExpansionCharacters: true,
                    useExpansionEvents: false,
                });
                const hs = window.__driftwood.app.hostSession;
                hs.engine.state.phase = 'ACTION';
                hs.engine.state.leaderIndex = 0;
                hs.engine.state.currentActorIndex = 0;
                hs.engine.state.players[0].actionsRemaining = 1;
                hs.engine.state.players[0].sick = false;
                hs.engine.state.water = 10;
                hs.engine.state.food = 10;
                hs.engine.state.wood = 3;
                hs.engine.state.rafts = 2;
                hs.engine.state.players[0].equipped.push({ uid: 'demo_axe', cardId: 'hand_axe' });
                hs.engine.state.players[1].equipped.push({ uid: 'demo_rod', cardId: 'bamboo_rod' });
                hs.engine.state.players[2].equipped.push({ uid: 'demo_gun', cardId: 'flare_gun' });
                hs.engine.state.players[3].hasBulletproofVest = true;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            pc_page.wait_for_timeout(450)
            pc_check = pc_page.evaluate("""() => {
                const shell = document.querySelector('.play-shell');
                const colBoard = document.querySelector('.col-board');
                const colControls = document.querySelector('.col-controls');
                const grid = document.querySelector('.players-grid');
                const hand = document.querySelector('.hand-section');
                const chat = document.querySelector('.chat-bar');
                const gridRect = grid ? grid.getBoundingClientRect() : null;
                const handRect = hand ? hand.getBoundingClientRect() : null;
                const chatRect = chat ? chat.getBoundingClientRect() : null;
                return {
                    shellOk: shell ? shell.scrollHeight <= shell.clientHeight + 1 : false,
                    boardOk: colBoard ? colBoard.scrollHeight <= colBoard.clientHeight + 1 : false,
                    controlsOk: colControls ? colControls.scrollHeight <= colControls.clientHeight + 1 : false,
                    boardBottomGap: gridRect ? (800 - gridRect.bottom) : null,
                    handChatGap: (handRect && chatRect) ? Math.abs(chatRect.top - handRect.bottom) : null,
                };
            }""")
            print("PC_LAYOUT:", pc_check)
            assert pc_check["shellOk"] and pc_check["boardOk"] and pc_check["controlsOk"], f"PC overflow: {pc_check}"
            assert pc_check["boardBottomGap"] is not None and pc_check["boardBottomGap"] <= 4, f"PC left column empty bottom space: {pc_check}"
            assert pc_check["handChatGap"] is not None and pc_check["handChatGap"] <= 2, f"PC hand/chat gap: {pc_check}"
            pc_page.screenshot(path=os.path.join(SHOTS, "pc_play.png"))
            pc_ctx.close()

            # 3. Multi-Client Sync + Secret Hand Privacy Test (2 Mobile Tabs via BroadcastChannel)
            mc_ctx = browser.new_context(viewport={"width": 390, "height": 844})
            host_page = mc_ctx.new_page()
            guest_page = mc_ctx.new_page()
            host_page.on("pageerror", lambda e: errors.append(f"host pageerror: {e}"))
            guest_page.on("pageerror", lambda e: errors.append(f"guest pageerror: {e}"))

            host_page.goto(BASE_URL, wait_until="networkidle")
            host_page.locator("input[placeholder*='ニックネーム']").fill("ホスト花子")
            host_page.get_by_text("同一ブラウザテスト").click()
            host_page.wait_for_timeout(300)
            room_code = host_page.locator(".room-code-big").inner_text().strip()
            print("ONLINE_ROOM_CODE:", room_code)

            guest_page.goto(f"{BASE_URL}?room={room_code}&net=local", wait_until="networkidle")
            guest_page.locator("input[placeholder*='ニックネーム']").fill("ゲスト太郎")
            guest_page.get_by_role("button", name="参加する").click()
            guest_page.wait_for_timeout(450)

            # Host adds 2 CPUs via slot-tap and starts
            host_page.locator(".lobby-player-chip.is-empty").first.click()
            host_page.wait_for_timeout(120)
            host_page.locator(".lobby-player-chip.is-empty").first.click()
            host_page.wait_for_timeout(200)
            host_page.get_by_role("button", name="サバイバル開始！").click()
            host_page.wait_for_timeout(700)
            guest_page.wait_for_timeout(500)

            # Verify both tabs show Day1
            host_day = host_page.locator(".top-left .tag-good").inner_text()
            guest_day = guest_page.locator(".top-left .tag-good").inner_text()
            assert host_day == "Day1" and guest_day == "Day1", f"Day mismatch: {host_day} vs {guest_day}"

            # Verify Host hand is hidden from Guest!
            privacy = guest_page.evaluate("""() => {
                const st = window.__driftwood.state();
                const hostP = st.players.find(p => p.isHost);
                const me = st.players.find(p => p.id === st.viewerId);
                return {
                    hostHandLength: hostP.hand.length,
                    hostHandCount: hostP.handCount,
                    myHandLength: me.hand.length,
                    deckAllHidden: st.wreckageDeck.every(c => c.cardId === 'hidden'),
                    weatherAllHidden: st.weatherDeck.every(w => w.label === '?'),
                };
            }""")
            print("PRIVACY_CHECK:", privacy)
            assert privacy["hostHandLength"] == 0, f"Host secret hand leaked to guest! {privacy}"
            assert privacy["hostHandCount"] >= 3, "Host handCount missing"
            assert privacy["myHandLength"] >= 3, "Guest should see own hand"
            assert privacy["deckAllHidden"], "Wreckage deck contents leaked!"
            assert privacy["weatherAllHidden"], "Weather deck contents leaked!"

            # Chat sync test + strict non-overlapping speech-bubble geometry check
            host_page.locator(".chat-input-row input").fill("みんなで生き残ろう！")
            host_page.get_by_role("button", name="送信").click()
            guest_page.wait_for_timeout(350)
            guest_chat = guest_page.locator(".chat-latest-line").inner_text()
            assert "みんなで生き残ろう！" in guest_chat, f"Chat did not sync to guest: {guest_chat}"

            bubble_check = host_page.evaluate("""() => {
                const resBar = document.querySelector('.resources-bar');
                const resRect = resBar ? resBar.getBoundingClientRect() : null;
                const bubbles = [...document.querySelectorAll('.speech-bubble.is-speaking')];
                const violations = [];
                for (const b of bubbles) {
                    const tile = b.closest('.player-tile');
                    const br = b.getBoundingClientRect();
                    const tr = tile ? tile.getBoundingClientRect() : null;
                    if (resRect && br.top < resRect.bottom - 1) violations.push({ msg: 'above_res_bar', br, resBottom: resRect.bottom });
                    if (tr && (br.top < tr.top - 1 || br.bottom > tr.bottom + 1)) violations.push({ msg: 'outside_tile', br, tr });
                }
                return { bubbleCount: bubbles.length, violations };
            }""")
            print("SPEECH_BUBBLE_CHECK:", bubble_check)
            assert bubble_check["bubbleCount"] >= 1, "No speech bubble rendered after chat!"
            assert not bubble_check["violations"], f"Speech bubble overlap violation: {bubble_check['violations']}"

            host_page.screenshot(path=os.path.join(SHOTS, "mobile_online_host.png"))
            guest_page.screenshot(path=os.path.join(SHOTS, "mobile_online_guest.png"))
            mc_ctx.close()

            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=5)

    if errors:
        print("ERRORS FOUND:", errors)
        sys.exit(1)
    print("ALL_VERIFICATIONS_PASSED")


if __name__ == "__main__":
    main()

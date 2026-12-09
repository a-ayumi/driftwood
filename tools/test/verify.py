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

            # Screenshot 1: Mobile Title
            page.screenshot(path=os.path.join(SHOTS, "mobile_title.png"))

            # Screenshot 2: Mobile Online Lobby with QR
            page.get_by_text("同一ブラウザテスト").click()
            page.wait_for_timeout(350)
            page.get_by_text("+CPU").click()
            page.get_by_text("+CPU").click()
            page.wait_for_timeout(350)
            qr_present = page.evaluate("() => { const c = document.querySelector('.qr-box canvas'); return Boolean(c && c.width > 0); }")
            assert qr_present, "QR canvas did not render!"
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
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(350)
            page.screenshot(path=os.path.join(SHOTS, "mobile_day.png"))

            # Verify zero vertical overflow & sharp 0px corners on 6-player mobile play
            layout_check = page.evaluate("""() => {
                const doc = document.documentElement;
                const shell = document.querySelector('.play-shell');
                const body = document.querySelector('.play-body');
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
                    docSizes: [doc.scrollHeight, doc.clientHeight],
                    shellSizes: shell ? [shell.scrollHeight, shell.clientHeight] : null,
                    bodySizes: body ? [body.scrollHeight, body.clientHeight] : null,
                    nonZeroRadii,
                };
            }""")
            print("MOBILE_6P_LAYOUT:", layout_check)
            assert layout_check["docOk"] and layout_check["shellOk"] and layout_check["bodyOk"], f"Mobile 6p overflow: {layout_check}"
            assert not layout_check["nonZeroRadii"], f"Rounded borders found: {layout_check['nonZeroRadii']}"

            # Tap-to-reveal resource breakdown modal
            page.locator(".res-cell").first.click()
            page.wait_for_timeout(200)
            res_modal_text = page.locator(".modal-card").inner_text()
            assert "島の資源と脱出条件" in res_modal_text, f"Resource modal unexpected: {res_modal_text}"
            modal_radius = page.evaluate("() => getComputedStyle(document.querySelector('.modal-card')).borderRadius")
            assert modal_radius == "0px", f"Modal has rounded corners: {modal_radius}"
            page.locator(".modal-card button", has_text="閉じる").click()
            page.wait_for_timeout(200)

            # Screenshot 4: Wood risk selection modal & action draw
            page.locator("button.action-btn", has_text="伐採").click()
            page.wait_for_timeout(250)
            page.locator(".modal-card button.risk-pill", has_text="+2玉").click()
            page.wait_for_timeout(150)
            page.screenshot(path=os.path.join(SHOTS, "mobile_wood_risk.png"))
            page.locator(".modal-card button", has_text="伐採を実行").click()
            page.wait_for_timeout(350)
            ball_draw = page.evaluate("() => window.__driftwood.state().lastBallDraw")
            assert ball_draw is not None, "Wood action did not record ball draw!"

            # Screenshot 5: Voting crisis with storm weather
            page.evaluate("""() => {
                window.__driftwood.setWeather(2, true);
                window.__driftwood.forceShortage('water', 2, 4);
                window.__driftwood.engine.applyIntent(window.__driftwood.engine.state.players[0].id, { type: 'CONFIRM_SHORTAGE_PREP' });
                window.__driftwood.app.hostSession.submitIntent(window.__driftwood.engine.state.players[0].id, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(350)
            page.screenshot(path=os.path.join(SHOTS, "mobile_voting.png"))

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
            page.screenshot(path=os.path.join(SHOTS, "mobile_result.png"))

            # Verify 12-player layout fits cleanly in 390x844 with zero vertical overflow
            page.evaluate("""() => {
                window.__driftwood.startQuickSolo(12, {
                    useExpansionCards: true,
                    useExpansionCharacters: true,
                    useExpansionEvents: true,
                });
                const hs = window.__driftwood.app.hostSession;
                hs.engine.state.phase = 'ACTION';
                hs.engine.state.leaderIndex = 0;
                hs.engine.state.currentActorIndex = 0;
                hs.engine.state.players[0].actionsRemaining = 1;
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            page.wait_for_timeout(300)
            layout_12p = page.evaluate("""() => {
                const shell = document.querySelector('.play-shell');
                const body = document.querySelector('.play-body');
                const grid = document.querySelector('.players-grid');
                return {
                    hasManyClass: grid ? grid.classList.contains('many-players') : false,
                    shellOk: shell ? shell.scrollHeight <= shell.clientHeight + 1 : false,
                    bodyOk: body ? body.scrollHeight <= body.clientHeight + 1 : false,
                    shellSizes: shell ? [shell.scrollHeight, shell.clientHeight] : null,
                    bodySizes: body ? [body.scrollHeight, body.clientHeight] : null,
                };
            }""")
            print("MOBILE_12P_LAYOUT:", layout_12p)
            assert layout_12p["hasManyClass"] and layout_12p["shellOk"] and layout_12p["bodyOk"], f"Mobile 12p overflow: {layout_12p}"
            ctx.close()

            # 2. PC Desktop (1280x800)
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
                hs.submitIntent(hs.hostId, { type: 'DISMISS_PEEK' });
            }""")
            pc_page.wait_for_timeout(450)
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

            # Host adds 2 CPUs and starts
            host_page.get_by_text("+CPU").click()
            host_page.get_by_text("+CPU").click()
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

            # Chat sync test
            host_page.locator(".chat-input-row input").fill("みんなで生き残ろう！")
            host_page.get_by_role("button", name="送信").click()
            guest_page.wait_for_timeout(350)
            guest_chat = guest_page.locator(".chat-latest-line").inner_text()
            assert "みんなで生き残ろう！" in guest_chat, f"Chat did not sync to guest: {guest_chat}"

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

"""Browser checks for the input and accessibility batch (500/07) against a running local app.

uv run --with playwright python scripts/test_500_input-a11y_browser.py --url http://127.0.0.1:8322 [--shots DIR]

Drives the real page in headless Chromium: rebinding a driving key in Settings and driving with it,
the keyboard help following the keys, the spoken status (K), assertive incident announcements, a
fake gamepad moving focus through the explorer dialog and turning the camera with the right stick,
explorer arrow keys and Escape, photo-mode presets, guides, field of view and keys, and the touch
steering keys and slide setting. With --shots it saves screenshots to DIR; --shots-only takes them
without the checks (for the base tree's "before" pictures).
"""

import argparse
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

TIMEOUT_MS = 240_000

CHECKS = """async () => {
  const app = window.__jev, $ = id => document.getElementById(id);
  const results = [], check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
  const key = (node, k, extra = {}) => {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });
    node.dispatchEvent(ev);
    return ev;
  };
  const keyup = (node, k, extra = {}) => node.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true, ...extra }));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  app.view.render = () => {};
  app.world.paused = true;

  // Settings: rebind Accelerate to Z, drive with it, see the help follow, refuse a shortcut, reset.
  $('settings-toggle').click();
  $('settings-tab-controls')?.click();
  const section = document.querySelector('.controls-settings');
  check('The section sits on the Controls tab', section.closest('[data-settings-panel]')?.dataset.settingsPanel === 'controls');
  check('Settings has a Controls and sound section', section && section.querySelector('summary').textContent === 'Controls and sound');
  section.open = true;
  const slot = section.querySelector('[data-binding="throttle:0"]');
  check('Each driving key is a labelled button', slot.getAttribute('aria-label') === 'Accelerate, first key: W. Activate to change.');
  slot.focus(); slot.click();
  check('Activating a key button waits for a key', slot.textContent === 'Press a key…' && slot.getAttribute('aria-pressed') === 'true');
  const status = section.querySelector('.binding-status');
  key(slot, 'Escape');
  check('Escape cancels the change and keeps Settings open', !$('settings').hidden && status.textContent === 'Key change cancelled.'
    && slot.textContent === 'W');
  slot.click(); key(slot, 'z', { code: 'KeyW' });
  check('A new key is applied and read out', slot.textContent === 'Z' && status.textContent === 'Accelerate: Z.');
  check('The new key is saved', JSON.parse(localStorage.getItem('jev-fsd-ui-driving-keys')).throttle[0] === 'z');
  check('The keyboard help shows the new key', $('keyboard-drive-keys').textContent === 'ZASD / ↑←↓→');
  $('view').focus();
  key($('view'), 'z', { code: 'KeyW' });
  check('The remapped key drives', app.input.throttle === 1);
  keyup($('view'), 'z', { code: 'KeyW' });
  key($('view'), 'w', { code: 'KeyW' });
  check('The old key no longer drives', app.input.throttle === 0);
  keyup($('view'), 'w', { code: 'KeyW' });
  const brake = section.querySelector('[data-binding="brake:0"]');
  brake.focus(); brake.click(); key(brake, 'c');
  check('A shortcut key is refused with the reason', status.textContent.includes('already a shortcut') && brake.textContent === 'S');
  const second = section.querySelector('[data-binding="hardBrake:1"]');
  check('An empty second key offers to add one', second.textContent === 'Add key' && second.classList.contains('empty'));
  [...section.querySelectorAll('button')].find(b => b.textContent === 'Reset driving keys').click();
  check('Reset restores the defaults and clears the saved keys', slot.textContent === 'W'
    && localStorage.getItem('jev-fsd-ui-driving-keys') === null && $('keyboard-drive-keys').textContent === 'WASD / ↑←↓→');
  const response = section.querySelector('select');
  response.value = 'fine'; response.dispatchEvent(new Event('change'));
  check('Gamepad steering response is saved', localStorage.getItem('jev-gamepad-steer-response') === 'fine');
  response.value = 'linear'; response.dispatchEvent(new Event('change'));
  const alerts = section.querySelector('input[type="range"]');
  alerts.value = '40'; alerts.dispatchEvent(new Event('input'));
  check('Alert volume applies at once', Math.abs(app.audio.alertVolume - 0.4) < 1e-9 && alerts.getAttribute('aria-valuetext') === '40 percent');
  alerts.value = '100'; alerts.dispatchEvent(new Event('input'));
  $('settings-toggle').click();

  // Keyboard help lists the new keys.
  const help = $('keys-help').textContent;
  check('Keyboard help lists the status key, zoom and gamepad navigation', help.includes('Read out speed') && help.includes('Turn the 360° camera')
    && help.includes('A selects, B goes back'));

  // K reads the status politely; a collision is announced assertively.
  $('view').focus();
  key($('view'), 'k');
  await wait(80);
  const polite = [...document.querySelectorAll('[aria-live="polite"].sr-only')].map(n => n.textContent).join(' ');
  check('K reads out the driving status', polite.includes('kilometres per hour') && polite.includes('Paused'), polite);
  app.assists.events([{ type: 'collision', kind: 'parked_car' }]);
  await wait(80);
  check('A collision is announced assertively', document.querySelector('[role="alert"].sr-only').textContent === 'Collision with parked car.');
  key($('view'), 'h');
  check('The horn with sound off says how to turn sound on', $('badge').textContent.includes('Sound is off'));

  // A fake gamepad: dialog navigation in the explorer, then the right stick turns the camera.
  const pad = { id: 'Fake pad (STANDARD GAMEPAD)', index: 0, mapping: 'standard', connected: true,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
  const press = (i, on) => { pad.buttons[i] = { value: on ? 1 : 0, pressed: on }; };
  const setPads = (list) => Object.defineProperty(navigator, 'getGamepads', { value: () => list, configurable: true });
  setPads([pad]);
  const padState = () => JSON.stringify({ active: document.activeElement?.tagName + '#' + (document.activeElement?.id || ''),
    pad: app.assists.gamepad?.pad, blocked: app.input.isBlocked(), focused: app.input.windowFocused, hidden: document.hidden,
    pads: navigator.getGamepads().length, mode: app.view.mode });
  app.advance(0.05);
  app.explorer.open();
  await wait(50);
  app.advance(0.05);
  const dialog = app.explorer.dialog;
  const start = document.activeElement;
  press(13, true); app.advance(0.04); press(13, false); app.advance(0.04);
  check('D-pad down moves focus within the open dialog', dialog.contains(document.activeElement) && document.activeElement !== start, padState());
  press(1, true); app.advance(0.04); press(1, false); app.advance(0.04);
  check('B closes the dialog', !dialog.open, padState());
  const azimuth = app.view.orbit.azimuth;
  pad.axes[2] = 1;
  app.world.paused = true;
  for (let i = 0; i < 5; i++) { app.advance(0.04); await wait(20); }
  pad.axes[2] = 0; app.advance(0.04);
  check('The right stick turns the 360° camera', app.view.mode === 'orbit' && app.view.orbit.azimuth !== azimuth, padState());
  app.view.setCamera('chase');
  setPads([]);
  app.advance(0.05);

  // Explorer: arrow keys between cards, Escape empties the search before closing.
  await app.explorer.open();
  await wait(300);
  const cards = [...dialog.querySelectorAll('[data-map]:not([disabled])')];
  if (cards.length >= 2) {
    cards[0].focus(); key(cards[0], 'ArrowRight');
    check('Arrow keys move between neighbourhood cards', document.activeElement !== cards[0] && document.activeElement.dataset.map);
    key(document.activeElement, 'Home');
    check('Home goes to the first card', document.activeElement === dialog.querySelector('[data-map]:not([disabled])'));
  } else check('The explorer lists at least two maps to move between', false, String(cards.length));
  const search = app.explorer.search;
  search.focus(); search.value = 'van'; search.dispatchEvent(new Event('input'));
  const spoken = () => app.explorer.mapStatus.textContent;
  const early = spoken();
  await wait(900);
  check('The result count is read once typing pauses', early === '' && spoken().includes('neighbourhoods'), early + ' | ' + spoken());
  search.value = 'zzz'; search.dispatchEvent(new Event('input'));
  key(search, 'Escape');
  check('Escape empties a search and keeps the explorer open', dialog.open && search.value === '' && app.explorer.filters.query === '');
  app.explorer.close();

  // Photo mode: preset, guide, field of view and keys.
  const photo = app.photo;
  photo.enter();
  [...photo.panel.querySelectorAll('[data-photo-preset]')].find(b => b.dataset.photoPreset === 'vivid').click();
  check('A look preset sets the grades and shows as pressed', app.view.look.saturation === 0.3
    && photo.panel.querySelector('[data-photo-preset="vivid"]').getAttribute('aria-pressed') === 'true');
  photo.guide.value = 'phi'; photo.guide.dispatchEvent(new Event('change'));
  check('A composition guide shows over the view', !photo.grid.hidden && photo.grid.classList.contains('photo-guide-phi'));
  photo.fovInput.value = '35'; photo.fovInput.dispatchEvent(new Event('input'));
  app.view.updateCamera(app.world.ego, 0.016);
  check('The field of view reaches the camera', app.view.camera.fov === 35 && photo.fovInput.getAttribute('aria-valuetext') === '35 degrees');
  document.body.focus();
  key(document.body, 'g');
  check('G changes the guide', photo.guide.value === 'centre');
  const before = app.view.orbit.azimuth;
  key(document.body, 'ArrowLeft');
  check('Arrows orbit the photo camera', app.view.mode === 'orbit' && app.view.orbit.azimuth !== before);
  const distance = app.view.orbit.distance;
  key(document.body, '-');
  check('Minus zooms out', app.view.orbit.distance > distance);
  const canvas = $('view'), toBlob = canvas.toBlob, render = app.view.render;
  canvas.toBlob = (cb) => cb(new Blob(['png'], { type: 'image/png' }));
  const clicks = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  photo.capture();
  HTMLAnchorElement.prototype.click = clicks;
  check('The save status names the file', /as jev-.*\\.png$/.test(photo.status.textContent), photo.status.textContent);
  let copied = null;
  const clipboard = navigator.clipboard.write;
  navigator.clipboard.write = async (items) => { copied = items; };
  photo.copy();
  await wait(50);
  check('Copy puts the frame on the clipboard', !photo.copyButton.hidden && copied?.length === 1
    && photo.status.textContent === 'Photo copied to the clipboard', photo.status.textContent);
  navigator.clipboard.write = clipboard; canvas.toBlob = toBlob; app.view.render = render;
  app.view.render = () => {};
  photo.exit();
  check('Leaving photo mode restores the automatic field of view', !app.view.photoFov);
  photo.guide.value = 'none'; photo.guide.dispatchEvent(new Event('change'));

  // The focused driving view: + zooms, a double click recentres the orbit.
  app.view.setCamera('orbit');
  app.view.orbit.rotate(200, 0);
  const view = $('view');
  view.focus();
  const d0 = app.view.orbit.distance;
  key(view, '+');
  check('+ zooms in on the focused view', app.view.orbit.distance < d0);
  const tap = (t) => {
    view.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, button: 0, clientX: 400, clientY: 300, bubbles: true }));
    view.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, button: 0, clientX: 400, clientY: 300, bubbles: true }));
  };
  tap(); tap();
  check('A double click recentres the orbit', Math.abs(app.view.orbit.azimuth - Math.PI) < 1e-9);
  app.view.setCamera('chase');

  // Touch: Home steers to full lock; the slide setting reaches the controls.
  const touch = app.touch;
  if (touch) {
    touch.wheel.focus();
    key(touch.wheel, 'Home');
    check('Home on the steering pad is full left lock', touch.wheel.getAttribute('aria-valuenow') === '-100');
    keyup(touch.wheel, 'Home');
    check('Releasing Home centres the steering', touch.wheel.getAttribute('aria-valuenow') === '0');
    const range = [...document.querySelectorAll('.controls-settings select')][1];
    range.value = 'quick'; range.dispatchEvent(new Event('change'));
    check('The touch slide setting applies at once', touch.range === 60);
    range.value = 'standard'; range.dispatchEvent(new Event('change'));
    const brakePedal = touch.pedalEls.brake, goPedal = touch.pedalEls.throttle;
    const at = (el) => { const r = el.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
    const pointer = (el, type, where) => el.dispatchEvent(new PointerEvent(type, { pointerId: 31, pointerType: 'touch', button: 0, bubbles: true, ...where }));
    pointer(brakePedal, 'pointerdown', at(brakePedal));
    check('A finger on the brake pedal brakes', touch.state.brake === 1 && touch.state.throttle === 0);
    pointer(brakePedal, 'pointermove', at(goPedal));
    check('Sliding the finger onto the accelerator moves it there', touch.state.brake === 0 && touch.state.throttle === 1
      && goPedal.getAttribute('aria-pressed') === 'true');
    pointer(goPedal, 'pointerup', at(goPedal));
    check('Lifting the finger releases the accelerator', touch.state.throttle === 0);
  } else check('Touch controls are shown with ?touch=1', false);
  // Reduced motion (the page emulates it): the collision flash is a faint vignette.
  const flash = document.createElement('div');
  flash.className = 'flash';
  document.body.append(flash);
  const background = getComputedStyle(flash).backgroundImage;
  flash.remove();
  check('Under reduced motion the collision flash is faint', background.includes('0.18'), background);
  return results;
}"""


FORCED = """() => {
  const photo = window.__jev.photo, preset = photo.panel.querySelector('[data-photo-preset="vivid"]');
  preset.setAttribute('aria-pressed', 'true');
  const width = getComputedStyle(preset).borderTopWidth;
  photo.showPreset();
  return [{ name: 'Forced colours keep a pressed photo preset marked', ok: width === '2px', detail: width }];
}"""


def report(label, results):
    failed = [r for r in results if not r.get("ok")]
    for r in failed:
        print("FAIL %s: %s %s" % (label, r.get("name"), r.get("detail") or ""), flush=True)
    print("%s: %d/%d passed" % (label, len(results) - len(failed), len(results)), flush=True)
    return not failed and len(results) > 0


def clip(page, selector, path):
    """A screenshot of one element's box (no stability wait: software WebGL frames are slow)."""
    box = page.locator(selector).bounding_box()
    page.screenshot(path=path, clip=box, full_page=True, animations="disabled", timeout=TIMEOUT_MS)


def shots(browser, url, out, errors):
    """Settings, keyboard help, photo mode with a guide, and high-contrast touch controls."""
    out.mkdir(parents=True, exist_ok=True)
    page = browser.new_page(viewport={"width": 1100, "height": 720}, bypass_csp=True)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url.rstrip("/") + "/?drive=manual&quality=low", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    page.evaluate("window.__jev.advance(0.5)")
    page.evaluate("""() => { document.getElementById('settings-toggle').click();
      document.getElementById('settings-tab-controls')?.click();
      const s = document.querySelector('.controls-settings'); if (s) { s.open = true; s.scrollIntoView(); } }""")
    clip(page, "#settings", str(out / "settings.png"))
    page.evaluate("document.getElementById('settings-toggle').click(); document.getElementById('keys-toggle').click()")
    clip(page, "#keys-help", str(out / "keys-help.png"))
    page.evaluate("document.getElementById('keys-toggle').click()")
    page.set_viewport_size({"width": 720, "height": 450})
    page.evaluate("""() => { const p = window.__jev.photo; p.enter();
      if (p.guide) { p.applyPreset('moody'); p.setGuide('phi'); } else if (p.gridToggle) { p.gridToggle.click(); }
      window.__jev.advance(0.2); }""")
    page.screenshot(path=str(out / "photo.png"), timeout=TIMEOUT_MS)
    page.evaluate("() => { const p = window.__jev.photo; if (p.setGuide) p.setGuide('none'); p.exit(); }")
    page.close()
    touch = browser.new_page(viewport={"width": 390, "height": 700}, bypass_csp=True, has_touch=True)
    touch.on("pageerror", lambda error: errors.append(str(error)))
    touch.emulate_media(contrast="more")
    touch.goto(
        url.rstrip("/") + "/?drive=manual&quality=low&touch=1", wait_until="domcontentloaded", timeout=TIMEOUT_MS
    )
    touch.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    touch.evaluate("window.__jev.advance(0.5)")
    clip(touch, "#touch-controls", str(out / "touch.png"))
    touch.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--shots-only", action="store_true")
    args = parser.parse_args()
    ok = True
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=args.chromium,
            args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        if not args.shots_only:
            page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(
                args.url.rstrip("/") + "/?drive=manual&quality=low&touch=1",
                wait_until="domcontentloaded",
                timeout=TIMEOUT_MS,
            )
            page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
            page.emulate_media(reduced_motion="reduce")
            page.evaluate("localStorage.clear()")
            ok &= report("input and accessibility (500/07)", page.evaluate(CHECKS))
            page.emulate_media(forced_colors="active")
            ok &= report("forced colours (500/07)", page.evaluate(FORCED))
            page.close()
        if args.shots:
            shots(browser, args.url, args.shots, errors)
        browser.close()
    if errors:
        ok = False
        print("Page errors:\n  " + "\n  ".join(errors))
    return ok


if __name__ == "__main__":
    sys.exit(0 if main() else 1)

"""Browser checks for the input and accessibility batch (500/07) against a running local app.

uv run --with playwright python scripts/test_500_input-a11y_browser.py --url http://127.0.0.1:8322 [--shots DIR]

Drives the real page in headless Chromium: rebinding a driving key in Settings and driving with it,
the keyboard help following the keys, the spoken status (K), assertive incident announcements, a
fake gamepad moving focus through the explorer dialog and turning the camera with the right stick,
explorer arrow keys and Escape, photo-mode presets, guides, field of view and keys, and the touch
steering keys and slide setting. With --shots it saves screenshots to DIR; --shots-only takes them
without the checks (for the base tree's "before" pictures).
Use --matrix for all twelve rendering conditions or repeat --case QUALITY:WEATHER to select cases.
--record PATH writes the assertion counts, effective settings and WebGL diagnostics for each case.
"""

import argparse
import json
import sys
from pathlib import Path
from time import sleep

from playwright.sync_api import sync_playwright
from test_browser_pages import allow_one_driving_frame, is_webgl_message, matrix_cases, record_matrix_case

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
  const response = section.querySelector('select[id$="-response"]');
  response.value = 'fine'; response.dispatchEvent(new Event('change'));
  check('Gamepad steering response is saved', localStorage.getItem('jev-gamepad-steer-response') === 'fine');
  response.value = 'linear'; response.dispatchEvent(new Event('change'));
  const alerts = section.querySelector('input[type="range"][id$="-alerts"]');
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
  const mapsView = app.explorer.mapsView;
  const enabledMaps = () => mapsView.querySelectorAll('[data-map]:not([disabled])');
  const mapsReady = () => mapsView.getAttribute('aria-busy') === 'false' && enabledMaps().length >= 2;
  const deadline = performance.now() + 30_000;
  while (!mapsReady() && performance.now() < deadline) await wait(50);
  if (mapsReady()) {
    const firstCard = enabledMaps()[0];
    firstCard.focus(); key(firstCard, 'ArrowRight');
    check('Arrow keys move between neighbourhood cards', document.activeElement !== firstCard && document.activeElement.dataset.map);
    key(document.activeElement, 'Home');
    check('Home goes to the first card', document.activeElement === firstCard);
  } else {
    check('The explorer map list becomes ready with at least two enabled cards', false,
      `${enabledMaps().length} enabled cards, ${app.explorer.mapStatus.textContent}`);
  }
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
    const range = document.querySelector('.controls-settings select[id$="-range"]');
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


# The second-thousand batch (docs/validation/second-thousand/06-input-a11y.md): accessibility
# settings, captions, spoken guidance, the status key twice, the sticky accelerator, smooth steering,
# key presets and swaps, gamepad buttons, families and tabs, a steering wheel, the controls test,
# touch options and the photo tools.
K2_CHECKS = """async () => {
  const app = window.__jev, $ = id => document.getElementById(id);
  const results = [], check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
  const key = (node, k, extra = {}) => {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });
    node.dispatchEvent(ev);
    return ev;
  };
  const keyup = (node, k, extra = {}) => node.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true, ...extra }));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const change = (el, value) => { if (el.type === 'checkbox') el.checked = value; else el.value = String(value);
    el.dispatchEvent(new Event(el.type === 'range' ? 'input' : 'change', { bubbles: true })); };
  // (what the announcer was asked to say: frames keep running, so a live region may already hold the next line)
  const said = [];
  const say = app.assists.announcer.say.bind(app.assists.announcer);
  app.assists.announcer.say = (text, options) => { said.push(String(text)); return say(text, options); };
  const polite = () => said.join(' | ');
  const captions = () => $('sound-captions').textContent;
  app.view.render = () => {};
  app.world.paused = true;
  const view = $('view');

  // Settings > Controls holds the new sections.
  $('settings-toggle').click();
  $('settings-tab-controls').click();
  const panel = document.querySelector('[data-settings-panel="controls"]');
  const a11y = panel.querySelector('.a11y-settings'), monitor = panel.querySelector('.input-monitor');
  check('Controls has Test controls and Accessibility sections', a11y && monitor
    && a11y.querySelector('summary').textContent === 'Accessibility' && monitor.querySelector('summary').textContent === 'Test controls');
  a11y.open = true;
  const pick = (suffix) => a11y.querySelector(`[id$="-${suffix}"]`);
  change(pick('text'), 130);
  const zoom = getComputedStyle(document.querySelector('.hud-column')).zoom;
  check('Text size scales the HUD panels', document.body.classList.contains('ui-scaled') && zoom === '1.3'
    && localStorage.getItem('jev-fsd-ui-text-size') === '130', zoom);
  change(pick('text'), 100);
  change(pick('contrast'), true);
  check('High contrast makes panels solid', document.body.classList.contains('high-contrast')
    && getComputedStyle(document.body).getPropertyValue('--panel').trim() === getComputedStyle(document.body).getPropertyValue('--panel-solid').trim());
  change(pick('contrast'), false);
  change(pick('palette'), 'cvd');
  check('The colour-blind palette swaps the status colours', getComputedStyle(document.body).getPropertyValue('--bad').trim() === '#ff8c33');
  change(pick('palette'), 'standard');
  change(pick('motion'), 'reduce');
  check('Reduced interface motion also turns camera motion off', document.body.classList.contains('reduce-motion') && !$('camera-motion').checked);
  change(pick('motion'), 'full');
  check('Full motion turns it back on', !document.body.classList.contains('reduce-motion') && $('camera-motion').checked);
  change(pick('motion'), 'system');
  change(pick('spacing'), true);
  check('Wider text spacing applies', document.body.classList.contains('text-spacing'));
  change(pick('spacing'), false);
  change(pick('mono'), true);
  check('Mono sound reaches the audio', app.audio.mono === true);
  change(pick('mono'), false);
  change(pick('captions'), true);
  change(pick('guidance'), true);
  change(pick('sticky'), true);
  change(pick('ramp'), 'short');
  check('Smooth keyboard steering reaches the input', app.input.steerRamp === 0.25);
  change(pick('ramp'), 'off');
  // Sound options.
  const controls = panel.querySelector('.controls-settings');
  controls.open = true;
  const ctl = (suffix) => controls.querySelector(`[id$="-${suffix}"]`);
  change(ctl('ambience'), 40);
  check('The engine and road volume applies at once', Math.abs(app.audio.ambienceVolume - 0.4) < 1e-9);
  change(ctl('ambience'), 100);
  // Start sound with the first key: the next key press asks for sound (M and the Sound button excepted).
  const toggle = app.audio.toggle;
  let asked = 0;
  app.audio.toggle = async () => { asked++; };
  change(ctl('autostart'), true);
  key(view, 'm');
  const afterM = asked;
  key(view, 'Shift'); keyup(view, 'Shift');
  check('Start sound with the first key turns sound on at a key press', afterM === 1 && asked === 2, afterM + ' ' + asked);
  key(view, 'Shift'); keyup(view, 'Shift');
  check('and only once', asked === 2);
  app.audio.toggle = toggle;
  change(ctl('autostart'), false);
  const testButton = [...controls.querySelectorAll('button')].find(b => b.textContent === 'Play test sound');
  testButton.click();
  check('The test sound says when sound is off', controls.textContent.includes('Sound is off. Turn it on'));
  // Key presets and swaps.
  const preset = controls.querySelector('.binding-preset');
  change(preset, 'numpad');
  check('A key preset applies and the help follows', $('keyboard-drive-keys').textContent === '8456 / ↑←↓→' && app.input.bindings.hardBrake[0] === '0');
  change(preset, 'standard');
  const slot = controls.querySelector('[data-binding="throttle:0"]');
  slot.focus(); slot.click(); key(slot, 'a');
  const status = controls.querySelector('.binding-status');
  check('A key another control has offers a swap', status.textContent.includes('again to swap') && slot.textContent === 'Press a key…', status.textContent);
  key(slot, 'a');
  check('Pressing it again swaps the keys', app.input.bindings.throttle[0] === 'a' && app.input.bindings.left[0] === 'w'
    && status.textContent.startsWith('Swapped'), status.textContent);
  check('The preset list shows a custom table', preset.value === 'custom');
  change(preset, 'standard');
  // Gamepad buttons: X takes the horn, B takes X's camera.
  const xSelect = controls.querySelector('[data-pad-button="2"]'), bSelect = controls.querySelector('[data-pad-button="1"]');
  change(xSelect, 'horn');
  check('A remapped button swaps with the one that had the action', bSelect.value === 'camera'
    && JSON.parse(localStorage.getItem('jev-fsd-ui-gamepad-buttons'))[2] === 'horn');
  // Gamepad LB / RB switch the Settings tabs.
  const pad = { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, mapping: 'standard', connected: true,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
  const press = (i, on) => { pad.buttons[i] = { value: on ? 1 : 0, pressed: on }; };
  let pads = [pad];
  Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
  app.advance(0.05);
  app.advance(0.05);
  press(5, true); app.advance(0.04); press(5, false); app.advance(0.04);
  check('RB moves to the next Settings tab', $('settings-tab-agents').getAttribute('aria-selected') === 'true');
  press(4, true); app.advance(0.04); press(4, false); app.advance(0.04);
  check('LB moves back', $('settings-tab-controls').getAttribute('aria-selected') === 'true');
  $('settings-toggle').click();
  app.advance(0.05);
  check('The help names a PlayStation pad\\'s buttons', document.querySelector('#keys-help kbd[data-pad-button="0"]').textContent === 'Cross'
    && document.querySelector('#keys-help kbd[data-pad-button="3"]').textContent === 'Triangle');
  app.assists.captions.queue.clear();
  press(2, true); app.advance(0.04); press(2, false); app.advance(0.04);
  check('The remapped button sounds the horn (captioned with sound off)', captions().includes('[Horn]'), captions());
  app.view.setCamera('orbit');
  app.view.orbit.rotate(300, 0);
  press(11, true); app.advance(0.04); press(11, false); app.advance(0.04);
  check('A right-stick click recentres the camera', Math.abs(app.view.orbit.azimuth - Math.PI) < 1e-9, String(app.view.orbit.azimuth));
  app.view.setCamera('chase');
  // A steering wheel: left to the wheel source, which steers.
  const wheel = { id: 'G29 Driving Force Racing Wheel (Vendor: 046d Product: c24f)', index: 1, mapping: '', connected: true,
    axes: [0, 1, 1, 1, 0, 0], buttons: Array.from({ length: 12 }, () => ({ value: 0, pressed: false })) };
  pads = [];
  app.advance(0.05);
  pads = [wheel];
  app.advance(0.05);
  check('A wheel is announced as a wheel', $('badge').textContent.includes('STEERING WHEEL CONNECTED'), $('badge').textContent);
  check('The gamepad source leaves the wheel alone', app.assists.gamepad.pad === null);
  wheel.axes[0] = 0.2;
  app.advance(0.05);
  check('Turning the wheel steers', app.input.right > 0.5, String(app.input.right));
  // Set up its pedals from Settings.
  $('settings-toggle').click();
  $('settings-tab-controls').click();
  [...controls.querySelectorAll('button')].find(b => b.textContent === 'Set up pedals').click();
  const wheelStatus = () => [...controls.querySelectorAll('.binding-status')].map(n => n.textContent).join(' ');
  check('Set up pedals asks for the accelerator', wheelStatus().includes('Press the accelerator'));
  wheel.axes[2] = -1; app.advance(0.04); wheel.axes[2] = 1; app.advance(0.04);
  wheel.axes[3] = -1; app.advance(0.04); wheel.axes[3] = 1; app.advance(0.04);
  check('Pressing each pedal sets them up', wheelStatus().includes('Pedals set up') && !!localStorage.getItem('jev-wheel-pedals'), wheelStatus());
  $('settings-toggle').click();
  wheel.axes[0] = 0;
  app.advance(0.04);
  wheel.axes[2] = 0;
  app.advance(0.04);
  check('The learned accelerator drives', Math.abs(app.input.throttle - 0.5) < 0.01, String(app.input.throttle));
  wheel.axes[2] = 1;
  pads = [];
  app.advance(0.05);
  // The controls test shows what the car receives.
  $('settings-toggle').click();
  monitor.open = true;
  // (the key goes to the road view while Settings stays open: focusing a setting would release it)
  view.focus();
  key(view, 'd', { code: 'KeyD' });
  app.assists.monitor.update(true);
  const steerMeter = monitor.querySelector('[aria-label="Steering"]');
  check('The controls test shows the keyboard steering', steerMeter.getAttribute('aria-valuetext') === '100% right'
    && monitor.textContent.includes('Last used: keyboard'), steerMeter.getAttribute('aria-valuetext') + ' | ' + monitor.textContent);
  keyup(view, 'd', { code: 'KeyD' });
  $('settings-toggle').click();
  // Sticky accelerator (switched on above).
  view.focus();
  key(view, 'w'); keyup(view, 'w');
  check('The sticky accelerator holds after one tap', app.input.throttle === 1);
  app.assists.monitor.update(true);
  check('Test controls says the accelerator is held', monitor.textContent.includes('accelerator held'), monitor.textContent);
  key(view, 's'); keyup(view, 's');
  check('A brake lets it go', app.input.throttle === 0);
  // Captions: incidents, sirens, indicators.
  app.assists.events([{ type: 'collision', kind: 'parked_car' }]);
  check('A collision is captioned', captions().includes('[Crash]'));
  app.assists.sound('siren', 150, 1); app.assists.sound('siren', 120, 2);
  check('A siren caption says it is approaching', captions().includes('Siren approaching, 120 m'), captions());
  app.assists.sound('siren', Infinity, 3);
  check('It goes when the siren does', !captions().includes('Siren'));
  // Spoken guidance: pausing and resuming, and the status key twice.
  app.world.paused = false;
  app.advance(0.05);
  app.input.actions.pause();
  app.advance(0.05);
  await wait(80);
  check('Spoken guidance says Paused', polite().includes('Paused'), polite());
  app.world.ego.signal = 'left';
  app.world.paused = false;
  app.advance(0.05);
  check('An indicator is captioned on its side', captions().includes('Indicator ticking, left'), captions());
  app.world.ego.signal = null;
  app.world.paused = true;
  said.length = 0;
  key(view, 'k');
  check('K reads the heading', polite().includes('Heading'), polite());
  key(view, 'k');
  check('K again reads the incidents', polite().includes('This drive:') || polite().includes('No incidents this drive.'), polite());
  // Touch options.
  const touch = app.touch;
  change(ctl('size'), 'large');
  check('Large touch controls', document.body.classList.contains('touch-large'));
  change(ctl('size'), 'standard');
  change(ctl('opacity'), 60);
  check('Touch opacity applies', touch.el.style.getPropertyValue('--touch-opacity') === '0.6');
  change(ctl('opacity'), 100);
  change(ctl('actions'), false);
  check('The action buttons can be hidden', getComputedStyle(touch.buttons[0]).display === 'none'
    && getComputedStyle(touch.pedalEls.hardBrake).display !== 'none');
  change(ctl('actions'), true);
  change(ctl('analog'), true);
  const go = touch.pedalEls.throttle, r = go.getBoundingClientRect();
  go.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 41, pointerType: 'touch', button: 0, bubbles: true, clientX: r.left + 5, clientY: r.bottom - 1 }));
  const low = touch.state.throttle;
  go.dispatchEvent(new PointerEvent('pointermove', { pointerId: 41, pointerType: 'touch', bubbles: true, clientX: r.left + 5, clientY: r.top + 1 }));
  const high = touch.state.throttle;
  go.dispatchEvent(new PointerEvent('pointerup', { pointerId: 41, pointerType: 'touch', bubbles: true }));
  check('Analog pedals press harder higher up', low < 0.35 && high > 0.95 && touch.state.throttle === 0, low + ' ' + high);
  change(ctl('analog'), false);
  // Photo mode: timer, crop and stamp, hidden car, time jumps, keys, gallery, shutter.
  const photo = app.photo;
  app.view.render = () => {};
  photo.enter();
  photo.timerSelect.value = '3'; photo.timerSelect.dispatchEvent(new Event('change'));
  photo.capture();
  check('The self-timer counts down', photo.status.textContent === 'Saving in 3 seconds…' && photo.captureButton.textContent === 'Cancel timer');
  photo.capture();
  check('Saving again cancels it', photo.status.textContent === 'Timer cancelled' && !photo.timer);
  photo.timerSelect.value = '0'; photo.timerSelect.dispatchEvent(new Event('change'));
  photo.setGuide('cinema');
  check('The 2.39:1 guide shows', !photo.grid.hidden && photo.grid.classList.contains('photo-guide-cinema'));
  photo.cropCheck.checked = true; photo.stampCheck.checked = true; photo.saveOptions();
  const savedOptions = JSON.parse(localStorage.getItem('jev-fsd-ui-photo-options') || '{}');
  check('The saving options are remembered', savedOptions.crop === true && savedOptions.stamp === true && savedOptions.timer === 0,
    JSON.stringify(savedOptions));
  const made = [];
  const toBlob = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (cb) { made.push([this.width, this.height]); cb(new Blob(['png'], { type: 'image/png' })); };
  const clicks = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  app.assists.captions.queue.clear();
  photo.capture();
  const canvas = $('view');
  const ratio = made.length ? made[0][0] / made[0][1] : 0;
  check('Crop to guide saves a 2.39:1 photo', Math.abs(ratio - 2.39) < 0.02 && made[0][0] === canvas.width, JSON.stringify(made));
  check('The photo joins the session strip', photo.galleryEl.querySelectorAll('img').length === 1 && !photo.galleryEl.hidden);
  check('The shutter is captioned', captions().includes('[Camera shutter]'), captions());
  HTMLAnchorElement.prototype.click = clicks;
  HTMLCanvasElement.prototype.toBlob = toBlob;
  photo.cropCheck.checked = false; photo.stampCheck.checked = false; photo.saveOptions();
  photo.setGuide('none');
  // Share where the browser can share files.
  const nav = { share: navigator.share, canShare: navigator.canShare };
  let shared = null;
  navigator.share = async (data) => { shared = data; };
  navigator.canShare = () => true;
  HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new Blob(['png'], { type: 'image/png' })); };
  photo.share();
  await wait(30);
  check('Share sends the photo as a file', shared?.files?.[0]?.name?.endsWith('.png') && photo.status.textContent === 'Photo shared', photo.status.textContent);
  HTMLCanvasElement.prototype.toBlob = toBlob;
  navigator.share = nav.share; navigator.canShare = nav.canShare;
  photo.carCheck.checked = false; photo.carCheck.dispatchEvent(new Event('change'));
  check('The car can be hidden', app.egoMesh.visible === false && photo.status.textContent === 'Car hidden');
  photo.panel.querySelector('[data-photo-time="golden"]').click();
  check('Golden hour is one press', photo.timeOutput.textContent === '18:18', photo.timeOutput.textContent);
  document.body.focus();
  key(document.body, '.');
  check('Full stop moves the time on a quarter hour', photo.timeOutput.textContent === '18:30', photo.timeOutput.textContent);
  key(document.body, ']');
  check('] applies the next look preset', photo.panel.querySelector('[data-photo-preset="vivid"]').getAttribute('aria-pressed') === 'true');
  key(document.body, 'r');
  check('R resets the look', photo.panel.querySelector('[data-photo-preset="natural"]').getAttribute('aria-pressed') === 'true');
  key(document.body, ']');
  photo.exit();
  check('Leaving photo mode shows the car again', app.egoMesh.visible === true);
  photo.enter();
  check('Photo mode remembers the last look', photo.panel.querySelector('[data-photo-preset="vivid"]').getAttribute('aria-pressed') === 'true');
  photo.resetLook();
  photo.exit();
  return results;
}"""


PSEUDO = """async () => {
  const view = document.getElementById('view');
  view.focus();
  view.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 80));
  const text = [...document.querySelectorAll('[aria-live="polite"].sr-only')].map(n => n.textContent).join(' ');
  return [{ name: 'Pseudo-localisation marks the catalog strings', ok: text.includes('[') && /[éíóú]/.test(text), detail: text }];
}"""


FORCED_K2 = """() => {
  const captions = document.getElementById('sound-captions');
  window.__jev.assists.captions.show('test', 'Test caption', 5000);
  const caption = captions.querySelector('.sound-caption');
  const border = caption ? getComputedStyle(caption).borderTopStyle : '';
  return [{ name: 'Forced colours keep captions outlined', ok: border === 'solid', detail: border }];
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
    page.screenshot(path=str(out / "photo.jpg"), quality=80, timeout=TIMEOUT_MS)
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
    if args_k2(browser, url):
        k2_shots(browser, url, out, errors)


def args_k2(browser, url):
    """Whether this tree has the second-thousand controls (the base tree's script lacks them)."""
    page = browser.new_page(viewport={"width": 800, "height": 600}, bypass_csp=True)
    page.goto(url.rstrip("/") + "/?drive=manual&quality=low", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    has = page.evaluate("!!window.__jev.assists?.a11y")
    page.close()
    return has


def k2_shots(browser, url, out, errors):
    """The Accessibility and Test controls sections, captions over the road, the colour-blind
    palette with high contrast, and large analog touch controls."""
    page = browser.new_page(viewport={"width": 1100, "height": 720}, bypass_csp=True)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url.rstrip("/") + "/?drive=manual&quality=low", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    page.evaluate("window.__jev.advance(0.5)")
    page.evaluate("""() => { document.getElementById('settings-toggle').click();
      document.getElementById('settings-tab-controls')?.click();
      const a = document.querySelector('.a11y-settings'); a.open = true;
      const m = document.querySelector('.input-monitor'); m.open = true;
      window.__jev.assists.monitor.update(true); m.scrollIntoView(); }""")
    clip(page, "#settings", str(out / "a11y-settings.png"))
    page.evaluate("document.getElementById('settings-toggle').click()")
    page.evaluate("""() => { const a = window.__jev.assists; a.captions.setEnabled(true);
      a.horn(); a.sound('siren', 160, 1); a.sound('siren', 130, 2);
      a.captions.show('indicator', 'Indicator ticking, left', 60000); window.__jev.advance(0.1); }""")
    page.evaluate("""() => { const a = window.__jev.assists; a.horn(); a.sound('siren', 130, 2.1); }""")
    page.screenshot(path=str(out / "captions.jpg"), quality=80, timeout=TIMEOUT_MS)
    page.evaluate("""() => { document.body.classList.add('cvd-palette', 'high-contrast');
      const b = document.getElementById('badge'); b.className = 'badge alert'; b.textContent = 'KERB STRIKE'; b.hidden = false; }""")
    page.screenshot(path=str(out / "palette.jpg"), quality=80, timeout=TIMEOUT_MS)
    page.close()
    touch = browser.new_page(viewport={"width": 390, "height": 700}, bypass_csp=True, has_touch=True)
    touch.on("pageerror", lambda error: errors.append(str(error)))
    touch.goto(
        url.rstrip("/") + "/?drive=manual&quality=low&touch=1", wait_until="domcontentloaded", timeout=TIMEOUT_MS
    )
    touch.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    touch.evaluate("""() => { const t = window.__jev.touch; t.setSize('large'); t.setAnalogPedals(true);
      t.pedals.throttle.add(5); t.travel.throttle.set(5, 0.6); t.showPedal('throttle'); window.__jev.advance(0.3); }""")
    clip(touch, "#touch-controls", str(out / "touch-large.png"))
    touch.close()


def slow_map_catalog(route):
    # Keep the real catalog pending past the old 300 ms wait.
    sleep(2)
    route.continue_()


def record_assertions(case, name, results):
    case["assertions"] += len(results)
    label = f"input and accessibility, {case['quality']}, {case['weather']}, {name}"
    if not report(label, results):
        case["failed"].extend([f"{name}: {r['name']}" for r in results if not r.get("ok")] or [name])


def check_case(browser, url, case, *, matrix):
    quality, weather = case["quality"], case["weather"]
    label = f"input and accessibility, {quality}, {weather}"
    for name, checks, forced in (
        ("500/07", CHECKS, FORCED),
        ("second thousand", K2_CHECKS, FORCED_K2),
        ("pseudo-localisation", PSEUDO, None),
    ):
        pseudo = checks == PSEUDO
        viewport = {"width": 1100, "height": 720} if pseudo else {"width": 1440, "height": 900}
        page = browser.new_page(viewport=viewport, bypass_csp=True)
        page.on("pageerror", lambda error: case["page_errors"].append(str(error)))
        page.on(
            "console",
            lambda message: case["webgl_messages"].append(message.text) if is_webgl_message(message.text) else None,
        )
        try:
            if checks == CHECKS:
                page.route("**/api/maps", slow_map_catalog)
            if matrix:
                allow_one_driving_frame(page)
            extra = "pseudo=1" if pseudo else "touch=1"
            page.goto(
                f"{url.rstrip('/')}/?drive=manual&quality={quality}&weather={weather}&{extra}",
                wait_until="domcontentloaded",
                timeout=TIMEOUT_MS,
            )
            ready = "window.__testFrameRendered === true" if matrix else "!!window.__jev?.advance"
            page.wait_for_function(ready, timeout=TIMEOUT_MS)
            if checks == CHECKS:
                page.emulate_media(reduced_motion="reduce")
            if not pseudo:
                page.evaluate("localStorage.clear()")
            record_assertions(case, name, page.evaluate(checks))
            if forced:
                page.emulate_media(forced_colors="active")
                record_assertions(case, f"{name}, forced colours", page.evaluate(forced))
            state = page.evaluate("""() => {
              const { view, world } = window.__jev, gl = view.renderer.getContext(), errors = [];
              for (let i = 0; i < 10; i++) {
                const error = gl.getError();
                if (error === gl.NO_ERROR) break;
                errors.push(error);
              }
              return { quality: view.quality, weather: world.weather, lost: gl.isContextLost(), errors };
            }""")
            case["pages"].append({"name": name, **state})
            case["gl_errors"].extend(state["errors"])
            if state["lost"] or state["quality"] != quality or state["weather"] != weather:
                case["failed"].append(f"{name}: unexpected rendering state {state}")
        finally:
            page.close()
    case["ok"] = not any(case[k] for k in ("failed", "gl_errors", "webgl_messages", "page_errors"))
    if not case["ok"]:
        print(f"FAIL {label}: {json.dumps(case)}", flush=True)
    return case


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--shots-only", action="store_true")
    parser.add_argument("--matrix", action="store_true", help="run every rendering condition")
    parser.add_argument("--case", action="append", metavar="QUALITY:WEATHER", help="select a case (repeatable)")
    parser.add_argument("--record", type=Path, help="write per-case results as JSON")
    args = parser.parse_args()
    if args.shots_only and (args.matrix or args.case or args.record):
        parser.error("--shots-only cannot be combined with matrix checks or --record")
    matrix = args.matrix or args.case is not None
    cases = matrix_cases(args.case) if matrix else [("low", "dry")]
    ok = True
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=args.chromium,
            args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        if not args.shots_only:
            runs = []
            for quality, weather in cases:
                case = {
                    "quality": quality,
                    "weather": weather,
                    "assertions": 0,
                    "failed": [],
                    "webgl_messages": [],
                    "gl_errors": [],
                    "page_errors": [],
                    "pages": [],
                }
                with record_matrix_case(runs, quality, weather, observations=case):
                    runs.append(check_case(browser, args.url, case, matrix=matrix))
            ok = all(run["ok"] for run in runs)
            if args.record:
                args.record.write_text(json.dumps({"cases": runs, "ok": ok}, indent=1) + "\n", encoding="utf-8")
        if args.shots:
            shots(browser, args.url, args.shots, errors)
        browser.close()
    if errors:
        ok = False
        print("Page errors:\n  " + "\n  ".join(errors))
    return ok


if __name__ == "__main__":
    sys.exit(0 if main() else 1)

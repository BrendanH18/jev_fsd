// Moving through a dialog's controls without a keyboard (gamepad navigation, ui/gamepad.js): focus
// steps through the visible, enabled controls in document order, left and right change a focused
// slider, list or number field, activate clicks, and back closes the dialog the way Escape would.

const FOCUSABLE =
  "a[href], button, input:not([type='hidden']), select, textarea, summary, [tabindex]:not([tabindex='-1']), [contenteditable='true']";

function visible(el) {
  if (el.closest("[hidden], [inert]")) return false;
  if (typeof el.getClientRects === "function" && !el.getClientRects().length) return false;
  const style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  return style?.visibility !== "hidden";
}

// The controls focus can move to inside `root`, in document (tab) order.
export function focusables(root) {
  if (!root?.querySelectorAll) return [];
  return [...root.querySelectorAll(FOCUSABLE)].filter(
    (el) => !el.disabled && el.getAttribute("aria-disabled") !== "true" && visible(el),
  );
}

// The index focus moves to from `index` (-1: nothing focused yet) by `delta`, wrapping round.
export function stepIndex(index, delta, count) {
  if (!(count > 0)) return -1;
  if (index < 0) return delta < 0 ? count - 1 : 0;
  return (((index + delta) % count) + count) % count;
}

export function moveFocus(root, delta, active = document.activeElement) {
  const items = focusables(root);
  const next = items[stepIndex(items.indexOf(active), delta, items.length)];
  next?.focus({ preventScroll: false });
  next?.scrollIntoView?.({ block: "nearest" });
  return next ?? null;
}

const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));

// Change a focused control by one step. Returns false when it has no value to change.
export function adjust(el, delta) {
  if (!el) return false;
  if (el.tagName === "SELECT") {
    if (el.multiple || !el.options.length) return false;
    const options = [...el.options];
    let i = el.selectedIndex;
    do i += delta;
    while (options[i]?.disabled);
    if (i < 0 || i >= options.length) return true;
    el.selectedIndex = i;
    fire(el, "input");
    fire(el, "change");
    return true;
  }
  if (el.tagName === "INPUT" && ["range", "number"].includes(el.type)) {
    const before = el.value;
    try {
      if (delta > 0) el.stepUp();
      else el.stepDown();
    } catch {
      return true;
    }
    if (el.value !== before) {
      fire(el, "input");
      fire(el, "change");
    }
    return true;
  }
  return false;
}

export function activate(el) {
  if (!el || el.disabled) return false;
  if (el.tagName === "INPUT" && ["range", "number", "text", "search", "email", "url"].includes(el.type)) return false;
  el.click();
  return true;
}

// Close a dialog as Escape does: a cancellable cancel event first, then close.
export function back(root) {
  if (!root) return false;
  if (root.tagName === "DIALOG") {
    if (!root.open) return false;
    const cancel = new Event("cancel", { cancelable: true });
    if (root.dispatchEvent(cancel)) root.close();
    return true;
  }
  return false;
}

// Select the tab `delta` steps from the selected one in `root`'s first tab list (wrapping round),
// as a click would, and focus it. Returns the tab, or null when there is no other tab.
export function switchTab(root, delta) {
  const list = root?.querySelector?.("[role='tablist']");
  if (!list) return null;
  const tabs = [...list.querySelectorAll("[role='tab']")].filter(
    (tab) => !tab.disabled && tab.getAttribute("aria-disabled") !== "true" && visible(tab),
  );
  if (tabs.length < 2) return null;
  const current = tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
  const next = tabs[stepIndex(current, delta, tabs.length)];
  next.click();
  next.focus({ preventScroll: false });
  return next;
}

// One gamepad navigation action (ui/gamepad.js NAVIGATION) inside `root`. `onBack` replaces the
// dialog close (photo mode leaves the mode instead).
export function navigate(root, action, { onBack = null } = {}) {
  if (!root) return false;
  const active = root.contains(document.activeElement) ? document.activeElement : null;
  if (action === "next" || action === "previous") return !!moveFocus(root, action === "next" ? 1 : -1, active);
  if (action === "increase" || action === "decrease") {
    const delta = action === "increase" ? 1 : -1;
    return adjust(active, delta) || !!moveFocus(root, delta, active);
  }
  if (action === "activate") return active ? activate(active) : !!moveFocus(root, 1, null);
  if (action === "previousTab" || action === "nextTab") return !!switchTab(root, action === "nextTab" ? 1 : -1);
  if (action !== "back") return false;
  if (!onBack) return back(root);
  onBack();
  return true;
}

const steps = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

// Keep the keyboard marker in the map's own coordinates so it scales with the map on phones. `size` gives
// that coordinate space when it differs from the canvas's backing store (a HiDPI minimap); `onZoom`
// receives -1 for + and 1 for − while the map is focused; `onMove` hears each marker position.
export function bindMapPicker(
  canvas,
  cursor,
  { fromCar, onSelect, bounds = null, openOverview = null, size = null, onZoom = null, onMove = null },
) {
  let x, y;
  const extent = () => size?.() ?? [canvas.width, canvas.height];
  const keepInside = (value, min, max) => Math.min(max, Math.max(min, value));
  function move(nextX, nextY) {
    // Keep the marker on the map itself, not in the letterbox around a rectangular map.
    const [width, height] = extent();
    const [minX, minY, maxX, maxY] = bounds?.() ?? [0, 0, width, height];
    x = keepInside(nextX, minX, maxX);
    y = keepInside(nextY, minY, maxY);
    cursor.style.left = `${(100 * x) / width}%`;
    cursor.style.top = `${(100 * y) / height}%`;
    cursor.hidden = false;
    onMove?.(x, y); // (the overview names the street under the marker)
  }
  canvas.addEventListener("blur", () => (cursor.hidden = true));
  canvas.addEventListener("pointerdown", () => (cursor.hidden = true));
  canvas.addEventListener("keydown", (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "Escape") cursor.hidden = true;
    const zoom = event.key === "+" || event.key === "=" ? -1 : event.key === "-" || event.key === "_" ? 1 : 0;
    if (zoom && onZoom) {
      event.preventDefault();
      event.stopPropagation();
      onZoom(zoom);
      return;
    }
    const step = Object.hasOwn(steps, event.key) ? steps[event.key] : null;
    if (!step && event.key !== "Enter" && event.key !== "Home") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Enter" && event.repeat) return;
    const opened = openOverview?.();
    if (opened || cursor.hidden || event.key === "Home") move(...fromCar());
    if (step) {
      const distance = event.shiftKey ? 1 : 6;
      move(x + step[0] * distance, y + step[1] * distance);
    }
    if (event.key === "Enter" && !opened) {
      const picked = onSelect(x, y);
      if (picked && openOverview) cursor.hidden = true;
    }
  });
}

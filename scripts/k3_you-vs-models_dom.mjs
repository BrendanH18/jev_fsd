// A minimal DOM for the third-thousand you-vs-models checks (scripts/test_k3_you-vs-models_*.mjs):
// enough for common.js `h()` to build a tree a check can search, and a clipboard and a download to
// read back. Import it before any module under static/js/ui/.
export class Element {
  constructor(tag = "", text = "") {
    this.tag = tag;
    this.text = text;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.className = "";
  }
  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join("");
  }
  set textContent(value) {
    this.text = String(value);
    this.children = [];
  }
  setAttribute(k, v) {
    this.attributes[k] = v;
  }
  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }
  append(...children) {
    for (const child of children) this.children.push(typeof child === "string" ? new Element("#text", child) : child);
  }
  remove() {}
  click() {
    clicked.push(this);
  }
  has(name) {
    return this.className.split(" ").includes(name);
  }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const hit = child.find(predicate);
      if (hit) return hit;
    }
    return null;
  }
  all(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.all(predicate, out);
    return out;
  }
  // The first element with the class, and every element with it.
  one(name) {
    return this.find((n) => n.has(name));
  }
  every(name) {
    return this.all((n) => n.has(name));
  }
  button(label) {
    return this.find((n) => n.tag === "button" && n.textContent === label);
  }
}

// The text last copied, the links clicked for a download and the blobs behind them.
export const copied = [];
export const clicked = [];
export const blobs = [];

globalThis.Node = Element;
globalThis.document = {
  querySelector: () => null,
  createElement: (tag) => new Element(tag),
  createTextNode: (text) => new Element("#text", text),
  body: new Element("body"),
};
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { writeText: async (text) => void copied.push(text) } },
});
URL.createObjectURL = (blob) => {
  blobs.push(blob);
  return `blob:${blobs.length}`;
};
URL.revokeObjectURL = () => {};

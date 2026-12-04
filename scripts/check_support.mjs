// Shared parts of the tooling checks (scripts/test_k3_tooling-docs_*.mjs): a named-test runner that
// counts, a throwaway file tree (optionally a git repository), and running a repository CLI and
// reading its exit status and output. Checks import these instead of each defining its own.
//
//   import { cli, finish, tempTree, test } from "./check_support.mjs";
//   await test("the tool refuses an unknown option", () => { ... });
//   finish();   // prints the count, and fails a file in which no test ran
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SCRIPTS = fileURLToPath(new URL(".", import.meta.url));
export const REPO = path.resolve(SCRIPTS, "..");

let passed = 0;
const names = new Set();

// Runs one named test. A name used twice is a mistake that hides a test, so it throws.
export async function test(name, fn) {
  if (names.has(name)) throw new Error(`two tests are named "${name}"`);
  names.add(name);
  try {
    await fn();
  } catch (error) {
    console.error(`✗ ${name}`);
    throw error;
  }
  passed++;
  console.log(`✓ ${name}`);
}

export const testCount = () => passed;

// Prints the number of tests that ran. A check file in which none ran passes nothing, so it throws.
export function finish(label = "tests") {
  if (!passed) throw new Error("no test ran");
  console.log(`${passed} ${label} passed`);
  return passed;
}

const trees = [];

// A temporary directory holding `files` ({ "a/b.txt": "text" }). With git, the files are committed
// to a new repository there and `untracked` is written afterwards. `modes` sets file modes
// ({ "run.sh": 0o755 }) before the commit. Removed when the process exits.
export function tempTree(files = {}, { git = false, untracked = {}, modes = {} } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "k3-tree-"));
  trees.push(root);
  const write = (all) => {
    for (const [file, text] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text, modes[file] === undefined ? {} : { mode: modes[file] });
    }
  };
  write(files);
  if (git) {
    const run = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
    run("init", "-q", "-b", "main");
    run("add", "-A");
    run(
      "-c",
      "user.name=check",
      "-c",
      "user.email=check@example.invalid",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "tree",
    );
  }
  write(untracked);
  return root;
}

// Commits the tree's current files (after a test edits them).
export function commitTree(root, message = "change") {
  const run = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  run("add", "-A");
  run(
    "-c",
    "user.name=check",
    "-c",
    "user.email=check@example.invalid",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    message,
  );
}

process.on("exit", () => {
  for (const root of trees) rmSync(root, { recursive: true, force: true });
});

// Runs `node scripts/<script> ...args` and returns { status, stdout, stderr }. Never throws on a
// non-zero exit: the caller asserts on the status.
export function cli(script, args = [], { cwd = REPO, input, env } = {}) {
  const file = path.isAbsolute(script) ? script : path.join(SCRIPTS, script);
  const result = spawnSync(process.execPath, ["--experimental-default-type=module", file, ...args], {
    cwd,
    input,
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 64 << 20,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Runs any program the same way (bash, python3).
export function run(command, args = [], { cwd = REPO, input, env } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    input,
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 64 << 20,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

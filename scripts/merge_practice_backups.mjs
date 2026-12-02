// Combine private aggregate progress exports before importing them into the browser.
import { canonicalJson } from "../static/js/brain/recording.js";
import { importPracticeBackup, PRACTICE_BACKUP_FORMAT } from "../static/js/lab/practice.js";
import { checkFiles, commaList, isMain, parseOptions, readJson, writeArtifact } from "./cli_tools.mjs";

const FORMAT = "jev-practice-backup-merge/1";
const TYPES = ["practice", "road_tests"];

function normalizedBackup({ file, data }) {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  try {
    const { practice, roadTests } = importPracticeBackup(data, storage);
    return { practice, road_tests: roadTests };
  } catch (error) {
    throw new Error(`${file}: ${error.message}`, { cause: error });
  }
}

export function mergePracticeBackups(inputs, choices = new Map()) {
  const backups = inputs.map(normalizedBackup);
  const validatedChoices = new Set();
  const sections = {};
  const backup = { format: PRACTICE_BACKUP_FORMAT };
  let unresolved = 0;
  for (const section of TYPES) {
    const ids = [...new Set(backups.flatMap((input) => Object.keys(input[section])))].sort();
    const records = {};
    const evidence = [];
    for (const id of ids) {
      const candidates = new Map();
      for (const [index, input] of backups.entries()) {
        if (!Object.hasOwn(input[section], id)) continue;
        const record = input[section][id];
        const key = canonicalJson(record);
        if (!candidates.has(key)) candidates.set(key, { record, inputs: [] });
        candidates.get(key).inputs.push(index + 1);
      }
      const alternatives = [...candidates.values()];
      const key = `${section}/${id}`;
      const choice = choices.get(key);
      let selected = alternatives[0];
      let status = selected.inputs.length > 1 ? "identical" : "unique";
      if (alternatives.length > 1) {
        selected = alternatives.find((candidate) => candidate.inputs.includes(choice));
        status = selected ? "chosen" : "conflict";
        if (choice !== undefined) {
          if (!selected) throw new Error(`Backup ${choice} does not contain ${key}.`);
          validatedChoices.add(key);
        }
      }
      if (selected) records[id] = selected.record;
      else unresolved++;
      evidence.push({
        id,
        status,
        sources: alternatives.map(({ inputs }) => inputs),
        ...(alternatives.length > 1 && { alternatives, selected: choice ?? null }),
      });
    }
    backup[section] = records;
    sections[section] = evidence;
  }
  for (const key of choices.keys())
    if (!validatedChoices.has(key)) throw new Error(`No conflict to resolve for ${key}.`);
  return {
    report: {
      format: FORMAT,
      inputs: inputs.map(({ file }, index) => ({ number: index + 1, file })),
      unresolved,
      sections,
    },
    backup: unresolved ? null : backup,
  };
}

function selectedChoices(value) {
  const selections = new Map();
  for (const item of commaList("choose", value) ?? []) {
    const match = /^(practice|road_tests)\/([a-z0-9]+(?:-[a-z0-9]+)*)=([1-9]\d*)$/.exec(item);
    if (!match || !Number.isSafeInteger(Number(match[3])))
      throw new Error("Use --choose practice/ID=N or road_tests/ID=N with a one-based backup number.");
    const key = `${match[1]}/${match[2]}`;
    if (selections.has(key)) throw new Error(`Choose only one backup for ${key}.`);
    selections.set(key, Number(match[3]));
  }
  return selections;
}

function cli(argv) {
  const { help, args } = parseOptions(argv, ["backups", "choose", "output"]);
  if (help) {
    console.log(
      "Usage: node --experimental-default-type=module scripts/merge_practice_backups.mjs --backups FILE,FILE [...] [--choose SECTION/ID=N,...] [--output FILE]",
    );
    return 0;
  }
  const files = commaList("backups", args.backups);
  if (!files || files.length < 2) throw new Error("Supply at least two Drive Lab progress backups.");
  if (args.output && !args.output.endsWith(".json")) throw new Error("--output needs a .json file for browser import.");
  checkFiles(Object.fromEntries(files.map((file, index) => [`backup-${index + 1}`, file])), { output: args.output });
  const choices = selectedChoices(args.choose);
  const maxBytes = 1024 * 1024;
  const { report, backup } = mergePracticeBackups(
    files.map((file) => ({ file, data: readJson(file, { maxBytes }) })),
    choices,
  );
  if (args.output && backup) {
    const saved = { ...backup, exported_at: new Date().toISOString() };
    let text = `${JSON.stringify(saved, null, 2)}\n`;
    if (Buffer.byteLength(text) > maxBytes) text = `${JSON.stringify(saved)}\n`;
    if (Buffer.byteLength(text) > maxBytes) throw new Error("Merged backup exceeds the 1 MiB input limit.");
    writeArtifact(args.output, text);
  }
  console.log(JSON.stringify(report, null, 2));
  return backup ? 0 : 1;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

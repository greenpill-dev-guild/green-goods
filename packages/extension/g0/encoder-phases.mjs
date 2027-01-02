// The `--encoder-phases` selection. A bad selection throws before anything launches, because an
// ignored one would start the full run: two fresh profiles and two model downloads.
const ENCODER_PHASES = ["wasm", "webgpu", "constrained", "node"];
const FLAG = "--encoder-phases";

// Returns null when the flag is absent (run every phase), otherwise the set of named phases.
export function parseEncoderPhases(argv) {
  const given = argv.filter((arg) => arg === FLAG || arg.startsWith(`${FLAG}=`));
  if (given.length === 0) return null;
  const allowed = `name one or more of ${ENCODER_PHASES.join(", ")}, separated by commas`;
  if (given.length > 1) throw new Error(`${FLAG} was given ${given.length} times; ${allowed} in one flag`);
  const value = given[0] === FLAG ? argv[argv.indexOf(FLAG) + 1] : given[0].slice(FLAG.length + 1);
  if (value === undefined || value.startsWith("--")) throw new Error(`${FLAG} has no value; ${allowed}`);
  const names = value.split(",").map((name) => name.trim());
  if (names.includes("")) throw new Error(`${FLAG} has an empty phase in "${value}"; ${allowed}`);
  const unknown = names.filter((name) => !ENCODER_PHASES.includes(name));
  if (unknown.length > 0) throw new Error(`${FLAG} does not know ${unknown.join(", ")}; ${allowed}`);
  return new Set(names);
}

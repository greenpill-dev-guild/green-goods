/** @direct-test-command ./check-vocab.sh */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const script = resolve(import.meta.dirname, "check-vocab.sh");
// The real Brazilian Portuguese rules, so the test proves what the catalog is held to.
const { pt_brazilian } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../data/banned-vocabulary.json"), "utf8"),
);

// Runs the check in a scratch repository whose English, Portuguese, and Spanish catalogs hold
// only the given messages, with optional nested QA app locales.
function check(messages, ptMessages = {}, qaPtLocale = {}, esMessages = {}, qaEsLocale = {}) {
  const root = mkdtempSync(join(tmpdir(), "check-vocab-"));
  try {
    for (const directory of ["scripts/design", "scripts/data", "packages/shared/src/i18n", "packages/qa/locales"]) {
      mkdirSync(join(root, directory), { recursive: true });
    }
    writeFileSync(join(root, "packages/qa/locales/pt.json"), JSON.stringify(qaPtLocale));
    writeFileSync(join(root, "packages/qa/locales/es.json"), JSON.stringify(qaEsLocale));
    copyFileSync(script, join(root, "scripts/design/check-vocab.sh"));
    writeFileSync(
      join(root, "scripts/data/banned-vocabulary.json"),
      JSON.stringify({
        linter_enforced: { terms: ["fomo"] },
        us_spelling: { globs: ["packages/shared/src/i18n/en.json"], terms: { cancelled: "canceled" } },
        pt_brazilian,
      }),
    );
    writeFileSync(join(root, "packages/shared/src/i18n/en.json"), JSON.stringify(messages));
    writeFileSync(join(root, "packages/shared/src/i18n/pt.json"), JSON.stringify(ptMessages));
    writeFileSync(join(root, "packages/shared/src/i18n/es.json"), JSON.stringify(esMessages));
    return spawnSync("bash", [join(root, "scripts/design/check-vocab.sh")], { encoding: "utf8" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("US spelling reads ICU branch text, one-word branches included, and skips the keys that choose them", () => {
  const keys = check({ "app.state": "{state, select, cancelled {Stopped} other {Open}}" });
  assert.equal(keys.status, 0, keys.stdout + keys.stderr);

  const branch = check({ "app.state": "{state, select, stopped {cancelled} other {open}}" });
  assert.equal(branch.status, 1, branch.stdout + branch.stderr);
  assert.match(branch.stdout, /en\.json: app\.state: cancelled -> canceled/);
});

test("Portuguese copy fails on European forms, nested QA strings included, and passes the Brazilian lookalikes", () => {
  const european = check({}, { "pool.ask": "A tua carteira vai pedir-te mais uma vez.", "pool.pause": "O grupo está a reorganizar-se." });
  assert.equal(european.status, 1, european.stdout + european.stderr);
  assert.match(european.stdout, /pt\.json: pool\.ask: .*-te.*tua|pt\.json: pool\.ask: .*tua.*-te/);
  assert.match(european.stdout, /pt\.json: pool\.pause: está a reorganizar/);

  const brazilian = check({}, {
    "pool.take": "Aceite uma destas promessas.",
    "pool.aware": "Ela já está a par do pedido.",
    "pool.count": "{tua, plural, one {# promessa} other {# promessas}}",
    "pool.steps": "Siga as instruções precisas.",
  });
  assert.equal(brazilian.status, 0, brazilian.stdout + brazilian.stderr);

  const qa = check({}, {}, { ui: { carry: "Veredictos registados nesta rodada" } });
  assert.equal(qa.status, 1, qa.stdout + qa.stderr);
  assert.match(qa.stdout, /qa\/locales\/pt\.json: ui\.carry: registados/);
});

test("Spanish and Portuguese copy passes when accents are present, including ICU arguments and valid Spanish cacao", () => {
  const result = check(
    {},
    {
      "pool.summary": "Confirmação da provisão e ações concluídas. Sessões: {session}. Versão {version}.",
      "pool.state": "{state, select, decision {Decisão} other {Outra}}",
      "pool.docs": "Veja https://www.greengoods.app/version/2",
    },
    {},
    {
      "pool.summary": "Confirmación de la transacción y provisión de cacao. Sesión {session}. Versión {version}.",
      "pool.state": "{state, select, session {Sesión} other {Otra}}",
    },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("Spanish and Portuguese copy fails on missing-accent -cao, -coes, -sao, -soes, -cion, and -sion words", () => {
  const pt = check(
    {},
    {
      "tx.confirm": "Confirmacao da transacao e acoes",
      "pool.fund": "Provisao e provisoes da sessao",
    },
  );
  assert.equal(pt.status, 1, pt.stdout + pt.stderr);
  assert.match(pt.stdout, /pt\.json: tx\.confirm: Confirmacao, transacao, acoes/);
  assert.match(pt.stdout, /pt\.json: pool\.fund: Provisao, provisoes, sessao/);

  const es = check(
    {},
    {},
    {},
    {
      "tx.confirm": "Confirmacion de transaccion y provision",
      "auth.state": "{state, select, ok {sesion} other {otra}}",
    },
    { ui: { verdict: "Decision pendiente" } },
  );
  assert.equal(es.status, 1, es.stdout + es.stderr);
  assert.match(es.stdout, /es\.json: tx\.confirm: Confirmacion, transaccion, provision/);
  assert.match(es.stdout, /es\.json: auth\.state: sesion/);
  assert.match(es.stdout, /qa\/locales\/es\.json: ui\.verdict: Decision/);
});

test("Spanish and Portuguese missing-accent check exempts plain ASCII slug examples while checking surrounding prose", () => {
  const exempt = check(
    {},
    {
      "app.admin.actions.create.slugHint": "Formato: dominio.nome_acao (minúsculas).",
      "slug.end": "Use dominio.nome_acao.",
    },
    {},
    {
      "app.admin.actions.create.slugHint": "Formato: dominio.nombre_accion (minúsculas).",
      "slug.code": "Ejemplo: `nombre_accion`",
    },
  );
  assert.equal(exempt.status, 0, exempt.stdout + exempt.stderr);

  const mixed = check({}, { "slug.mixed": "Formato: dominio.nome_acao para confirmacao" });
  assert.equal(mixed.status, 1, mixed.stdout + mixed.stderr);
  assert.match(mixed.stdout, /pt\.json: slug\.mixed: confirmacao\n/);
});

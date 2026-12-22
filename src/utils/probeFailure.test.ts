import assert from "node:assert/strict";
import { it } from "node:test";
import { probeFailureReason } from "./streamQuality.ts";

it("explains provider failures in Portuguese", () => {
  assert.match(probeFailureReason("<url>: Server returned 5XX Server Error reply"), /falhou \(5XX\)/);
  assert.match(probeFailureReason("<url>: Server returned 403 Forbidden (access denied)"), /recusou \(403\)/);
  assert.match(probeFailureReason("Connection timed out"), /não respondeu/);
  assert.equal(probeFailureReason("whatever"), "Não foi possível ler esta versão.");
});

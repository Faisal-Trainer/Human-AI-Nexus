const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GuardRunner = require("../../agent/core/guards/GuardRunner");

const telemetryDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-guard-dry-run-"));
try {
  const source = { view: "<button>Save</button>", nested: { count: 1 } };
  const runner = new GuardRunner({ telemetryDir });
  const guard = {
    id: "dry-run-fixture",
    fields: ["view"],
    run(ctx) {
      ctx.view = "<button type=\"button\">Save</button>";
      ctx.nested.count++;
      return { ctx, changed: true, notes: ["fixture"] };
    },
  };

  const result = runner.run("DRY_RUN_TEST", [guard], source, { dryRun: true });
  assert.strictEqual(source.view, "<button>Save</button>", "dry-run must not mutate input fields");
  assert.strictEqual(source.nested.count, 1, "dry-run must isolate nested input state");
  assert.strictEqual(result.ctx.view, "<button type=\"button\">Save</button>");
  assert.strictEqual(result.diff.before.view, source.view);
  assert.strictEqual(result.diff.after.view, result.ctx.view);
  assert.strictEqual(result.report[0].fired, true);
  assert.deepStrictEqual(fs.readdirSync(telemetryDir), [], "dry-run must not emit telemetry");
  console.log("✅ GuardRunner dry-run isolates context, returns diff, and skips telemetry");
} finally {
  fs.rmSync(telemetryDir, { recursive: true, force: true });
}

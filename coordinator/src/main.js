#!/usr/bin/env node
// Entry point: `coordinator gateway` or `coordinator sync`.

const mode = process.argv[2];
if (mode === "gateway") {
  await import("./gateway.js");
} else if (mode === "sync") {
  const { Sync } = await import("./sync.js");
  await new Sync().run();
} else {
  console.error("usage: coordinator gateway|sync");
  process.exit(2);
}

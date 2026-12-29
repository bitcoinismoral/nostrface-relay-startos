import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const coordinator = path.resolve(import.meta.dirname, "..");

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function rawRequest(port, target) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.end(`GET ${target} HTTP/1.1\r\nHost: audit.local\r\nConnection: close\r\n\r\n`);
    });
    let response = "";
    socket.on("data", (chunk) => (response += chunk.toString()));
    socket.on("end", () => resolve(response));
    socket.on("error", reject);
    socket.setTimeout(5000, () => {
      socket.destroy();
      reject(new Error(`timeout requesting ${target}`));
    });
  });
}

test("malformed request targets are rejected without crashing the gateway", { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "nostrface-gateway-"));
  await mkdir(path.join(dir, "state"), { recursive: true });
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(coordinator, "src/main.js"), "gateway"], {
    env: {
      ...process.env,
      DATA_DIR: dir,
      NF_SECRET_KEY: "01".repeat(32),
      GATEWAY_PORT: String(port),
      INTERNAL_RELAY: "ws://127.0.0.1:1",
      MIRROR_ENABLED: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let exited = false;
  child.once("exit", () => (exited = true));
  t.after(async () => {
    if (!exited) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await rm(dir, { recursive: true, force: true });
  });

  for (let i = 0; i < 100; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (response.ok) break;
    } catch {}
    if (i === 99) throw new Error("gateway did not start");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  for (const target of ["//", "///", "//attacker.example/"]) {
    const response = await rawRequest(port, target);
    assert.match(response.split("\r\n", 1)[0], / 400 /, target);
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(health.status, 200, `gateway stopped responding after ${target}`);
  }
  assert.equal(exited, false);
});

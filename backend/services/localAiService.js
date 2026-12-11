const path = require("path");
const { Worker } = require("worker_threads");

const WORKER_PATH = path.resolve(__dirname, "localAiWorker.js");

let worker = null;
let reqSeq = 0;
const pendingRequests = new Map();

function rejectAllPending(reason) {
  for (const [, pending] of pendingRequests.entries()) {
    pending.reject(new Error(reason));
  }
  pendingRequests.clear();
}

function getOrCreateWorker() {
  if (worker) return worker;

  worker = new Worker(WORKER_PATH);
  // Allow Node process to exit cleanly if only idle background worker remains
  worker.unref();

  worker.on("message", (msg) => {
    const { id, ok, result, error } = msg || {};
    const pending = pendingRequests.get(id);
    if (!pending) return;
    pendingRequests.delete(id);
    if (ok) {
      pending.resolve(result);
    } else {
      pending.reject(new Error(error || "Local AI inference failed."));
    }
  });

  worker.on("error", (err) => {
    console.error("[CARE Local AI] Worker error:", err);
    worker = null;
    rejectAllPending(err?.message || "Local AI worker encountered an error.");
  });

  worker.on("exit", (code) => {
    if (code !== 0) {
      console.error(`[CARE Local AI] Worker exited unexpectedly with code ${code}`);
    }
    worker = null;
    rejectAllPending(`Local AI worker exited (code ${code}).`);
  });

  return worker;
}

function callWorker(payload) {
  return new Promise((resolve, reject) => {
    const id = ++reqSeq;
    const w = getOrCreateWorker();
    pendingRequests.set(id, { resolve, reject });
    w.postMessage({ id, ...payload });
  });
}

async function initLocalAI() {
  return callWorker({ type: "init" });
}

async function generateClinicalSummary(systemPrompt, jsonDataPayload) {
  return callWorker({ type: "generate", systemPrompt, jsonDataPayload });
}

async function terminateLocalAIWorker() {
  if (!worker) return;
  const w = worker;
  worker = null;
  rejectAllPending("Local AI worker terminated during shutdown.");
  await w.terminate().catch(() => {});
}

module.exports = {
  initLocalAI,
  generateClinicalSummary,
  terminateLocalAIWorker,
};

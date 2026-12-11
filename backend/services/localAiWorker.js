const { parentPort } = require("worker_threads");
const path = require("path");
const os = require("os");

const MODEL_ID = process.env.LOCAL_AI_MODEL || "onnx-community/Qwen2.5-1.5B-Instruct";
const CACHE_DIR = path.resolve(__dirname, "..", "ai-models-cache");

let generator = null;
let initPromise = null;

async function ensureInitialized() {
  if (generator) return generator;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    console.log(`[CARE Local AI Worker] Loading ONNX model: ${MODEL_ID}`);
    const { pipeline, env } = await import("@huggingface/transformers");
    env.cacheDir = CACHE_DIR;

    const workerThreads = Math.max(2, os.cpus().length - 2);

    generator = await pipeline("text-generation", MODEL_ID, {
      dtype: "q4",
      device: "cpu",
      session_options: {
        intraOpNumThreads: workerThreads,
        interOpNumThreads: 1,
      },
    });

    console.log(`[CARE Local AI Worker] Qwen 2.5 ONNX ready (threads=${workerThreads}).`);
    return generator;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

async function runGeneration(systemPrompt, jsonDataPayload) {
  const pipe = await ensureInitialized();

  let serialized = JSON.stringify(jsonDataPayload);
  if (serialized.length > 4500) {
    serialized = serialized.slice(0, 4500) + "\n... [truncated to fit local context window]";
  }

  const messages = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: `Analyze the following verified Cardiovascular Disease Registry (CARE) JSON data and generate a concise clinical summary:\n\n${serialized}`,
    },
  ];

  const output = await pipe(messages, {
    max_new_tokens: 210,
    temperature: 0.2,
    do_sample: false,
    repetition_penalty: 1.08,
  });

  const generated = output?.[0]?.generated_text;
  let reply = "";

  if (Array.isArray(generated)) {
    const assistantMsg = [...generated].reverse().find((m) => m.role === "assistant");
    reply = assistantMsg?.content || "";
  } else if (typeof generated === "string") {
    reply = generated;
  }

  return reply.trim();
}

// Serialize worker inference tasks sequentially so CPU/RAM stay bounded
let taskQueue = Promise.resolve();

parentPort.on("message", (msg) => {
  const { id, type, systemPrompt, jsonDataPayload } = msg || {};
  taskQueue = taskQueue.then(async () => {
    try {
      if (type === "init") {
        await ensureInitialized();
        parentPort.postMessage({ id, ok: true, result: true });
      } else if (type === "generate") {
        const result = await runGeneration(systemPrompt, jsonDataPayload);
        parentPort.postMessage({ id, ok: true, result });
      } else {
        throw new Error(`Unknown worker message type: ${type}`);
      }
    } catch (error) {
      parentPort.postMessage({
        id,
        ok: false,
        error: error?.message || "Local AI worker failed",
      });
    }
  });
});

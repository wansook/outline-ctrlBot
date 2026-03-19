/**
 * Outline CtrlBot - 웹 서버 + API 프록시
 * Outline API를 프록시하여 브라우저에서 안전하게 접근
 */

const path = require("path");
const fs = require("fs");

// exe 실행 시 오류로 종료되면 콘솔이 바로 닫히므로, 오류 시 15초 대기
if (process.pkg) {
  const keepOpen = (title, err) => {
    const msg = err?.message || err?.toString?.() || String(err);
    console.error(`\n[${title}]`, msg);
    console.error("\n15초 후 종료됩니다... (오류 메시지를 확인하세요)");
    setTimeout(() => process.exit(1), 15000);
  };
  process.on("uncaughtException", (err) => keepOpen("오류", err));
  process.on("unhandledRejection", (reason) => keepOpen("오류", reason));
}

// 단독 실행형(pkg)일 때: exe 위치 기준, 일반 실행 시: 스크립트 위치 기준
const APP_ROOT = process.pkg ? path.dirname(process.execPath) : __dirname;
const CONFIG_PATH = path.join(APP_ROOT, "config.json");

if (process.pkg) {
  console.log("Outline CtrlBot 시작 중... (설정 경로:", CONFIG_PATH + ")");
}

const DEFAULT_CONFIG = {
  OUTLINE_URL: "https://outline.njoygo.synology.me:55443",
  OUTLINE_TOKEN: "",
  GEMINI_API_KEY: "",
  GEMINI_API_KEYS: "",
  GEMINI_MODEL: "gemini-2.5-flash",
  ANTHROPIC_API_KEY: "",
  CLAUDE_MODEL: "claude-3-5-sonnet-20241022",
  OPENAI_API_KEY: "",
  OPENAI_MODEL: "gpt-4o-mini",
  AI_PROVIDER_PRIORITY: "gemini,claude,openai",
};

function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, "utf-8");
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    // .env가 있으면 config.json으로 마이그레이션
    const envPath = path.join(APP_ROOT, ".env");
    try {
      const content = fs.readFileSync(envPath, "utf-8");
      const migrated = { ...DEFAULT_CONFIG };
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq > 0) {
          const key = trimmed.slice(0, eq).trim();
          let val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
          const CONFIG_KEYS = ["OUTLINE_URL", "OUTLINE_TOKEN", "GEMINI_API_KEY", "GEMINI_API_KEYS", "GEMINI_MODEL", "ANTHROPIC_API_KEY", "CLAUDE_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL", "AI_PROVIDER_PRIORITY"];
          if (CONFIG_KEYS.includes(key)) {
            migrated[key] = val;
          }
        }
      }
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(migrated, null, 2), "utf-8");
      return migrated;
    } catch {
      try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2), "utf-8");
      } catch {}
      return { ...DEFAULT_CONFIG };
    }
  }
}

const config = loadConfig();
const OUTLINE_URL = (config.OUTLINE_URL || DEFAULT_CONFIG.OUTLINE_URL).replace(/\/$/, "");
const OUTLINE_TOKEN = config.OUTLINE_TOKEN;
const PORT = process.env.PORT || 3000;

const express = require("express");
const cors = require("cors");

// pkg exe: public 폴더를 exe 옆으로 추출 (express.static이 가상 경로에서 제대로 안 읽히는 문제 회피)
let PUBLIC_DIR = path.join(__dirname, "public");
if (process.pkg) {
  const extractedPublic = path.join(APP_ROOT, "public");
  const files = ["index.html", "app.js", "style.css", "settings.html"];
  try {
    if (!fs.existsSync(extractedPublic)) fs.mkdirSync(extractedPublic, { recursive: true });
    for (const f of files) {
      const src = path.join(__dirname, "public", f);
      const dest = path.join(extractedPublic, f);
      if (fs.existsSync(src)) fs.copyFileSync(src, dest);
    }
    PUBLIC_DIR = extractedPublic;
  } catch (e) {
    console.warn("public 추출 실패, 기본 경로 사용:", e.message);
  }
}

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

/** Outline RPC API 호출 */
async function outlineRequest(endpoint, data = {}) {
  if (!OUTLINE_TOKEN) {
    throw new Error("OUTLINE_TOKEN이 설정되지 않았습니다. ⚙ 설정에서 API 키를 입력하세요.");
  }
  const url = `${OUTLINE_URL}/api/${endpoint}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${OUTLINE_TOKEN}`,
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Outline API 오류 (${res.status}): ${text}`);
  }
  return res.json();
}

// --- API 라우트 ---

app.get("/api/collections", async (req, res) => {
  try {
    const result = await outlineRequest("collections.list");
    res.json(result.data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/collections/:id/tree", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await outlineRequest("collections.documents", { id });
    res.json(result.data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/documents", async (req, res) => {
  try {
    const { collectionId, limit = 25 } = req.query;
    const data = { limit: parseInt(limit, 10) };
    if (collectionId) data.collectionId = collectionId;
    const result = await outlineRequest("documents.list", data);
    res.json(result.data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/documents/search", async (req, res) => {
  try {
    const { q, collectionId, limit = 25 } = req.query;
    if (!q) return res.status(400).json({ error: "검색어(q)가 필요합니다." });
    const data = { query: q, limit: parseInt(limit, 10) };
    if (collectionId) data.collectionId = collectionId;
    const result = await outlineRequest("documents.search", data);
    res.json(result.data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** 제목으로 문서 찾기 (참고 문서 설정용) */
app.get("/api/documents/find-by-title", async (req, res) => {
  try {
    const { title } = req.query;
    if (!title?.trim()) return res.status(400).json({ error: "title이 필요합니다." });
    const result = await outlineRequest("documents.search", { query: title.trim(), limit: 10 });
    const items = result.data || [];
    for (const item of items) {
      const doc = item.document || item;
      if ((doc.title || "").toLowerCase() === title.trim().toLowerCase()) {
        const info = await outlineRequest("documents.info", { id: doc.id });
        return res.json({
          id: doc.id,
          collectionId: info.data?.collectionId || info.data?.collection?.id,
          title: info.data?.title || doc.title,
        });
      }
    }
    if (items.length > 0) {
      const doc = items[0].document || items[0];
      const info = await outlineRequest("documents.info", { id: doc.id });
      return res.json({
        id: doc.id,
        collectionId: info.data?.collectionId || info.data?.collection?.id,
        title: info.data?.title || doc.title,
      });
    }
    res.status(404).json({ error: "해당 제목의 문서를 찾을 수 없습니다." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/documents/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const [infoResult, exportResult] = await Promise.all([
      outlineRequest("documents.info", { id }),
      outlineRequest("documents.export", { id }),
    ]);
    res.json({
      ...(infoResult.data || {}),
      content: exportResult.data || "",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/documents", async (req, res) => {
  try {
    const { title, text, collectionId, parentDocumentId, publish = true } = req.body;
    if (!title || !text || !collectionId) {
      return res.status(400).json({ error: "title, text, collectionId가 필요합니다." });
    }
    const data = { title, text, collectionId, publish };
    if (parentDocumentId) data.parentDocumentId = parentDocumentId;
    const result = await outlineRequest("documents.create", data);
    res.json(result.data || {});
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/documents/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { text, title, append = false, publish = false } = req.body;
    if (!text) return res.status(400).json({ error: "text가 필요합니다." });
    const data = { id, text, append, publish };
    if (title) data.title = title;
    const result = await outlineRequest("documents.update", data);
    res.json(result.data || {});
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Gemini AI ---

/** 트리에서 특정 문서 노드를 찾고, 해당 하위 트리 구조 반환 */
function findNodeAndSubtree(nodes, targetId) {
  for (const node of nodes) {
    if (node.id === targetId) return node;
    const found = findNodeAndSubtree(node.children || [], targetId);
    if (found) return found;
  }
  return null;
}

/** 노드에 내용(content) 채우기 (재귀) */
async function fillNodeContent(node) {
  try {
    const [exp, inf] = await Promise.all([
      outlineRequest("documents.export", { id: node.id }),
      outlineRequest("documents.info", { id: node.id }),
    ]);
    node.title = inf.data?.title || node.title || "(제목 없음)";
    node.content = exp.data || "";
  } catch {
    node.content = "";
  }
  for (const child of node.children || []) {
    await fillNodeContent(child);
  }
}

/** 트리 구조를 마크다운으로 변환 (계층 유지) */
function treeToMarkdown(node, depth = 0) {
  const prefix = "#".repeat(Math.min(depth + 1, 6));
  let md = "";
  if (depth > 0) {
    md += `\n\n${prefix} ${node.title}\n\n`;
  }
  if (node.content?.trim()) {
    md += node.content.trim() + "\n";
  }
  for (const child of node.children || []) {
    md += treeToMarkdown(child, depth + 1);
  }
  return md;
}

/** 문서 + 모든 하위 문서를 하나의 마크다운으로 통합 */
async function buildConsolidatedMarkdown(documentId, collectionId) {
  const [infoRes, exportRes, treeRes] = await Promise.all([
    outlineRequest("documents.info", { id: documentId }),
    outlineRequest("documents.export", { id: documentId }),
    outlineRequest("collections.documents", { id: collectionId }),
  ]);

  const rootNode = findNodeAndSubtree(treeRes.data || [], documentId);
  if (!rootNode) {
    return {
      title: infoRes.data?.title || "(현재 문서)",
      md: exportRes.data || "",
      hasChildren: false,
    };
  }

  rootNode.title = infoRes.data?.title || rootNode.title || "(현재 문서)";
  rootNode.content = exportRes.data || "";
  for (const child of rootNode.children || []) {
    await fillNodeContent(child);
  }

  let md = `# ${rootNode.title}\n\n${(rootNode.content || "").trim()}\n`;
  for (const child of rootNode.children || []) {
    md += treeToMarkdown(child, 1);
  }
  return {
    title: rootNode.title,
    md: md.trim(),
    hasChildren: (rootNode.children?.length || 0) > 0,
  };
}

/** 여러 API 키를 배열로 반환 (GEMINI_API_KEYS 또는 GEMINI_API_KEY) */
function getGeminiApiKeys() {
  const keysEnv = config.GEMINI_API_KEYS || config.GEMINI_API_KEY;
  if (!keysEnv) return [];
  return keysEnv
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

function isQuotaExceeded(err) {
  if (!err) return false;
  const msg = [err.message, err.status, err.code, err.toString?.(), JSON.stringify(err)]
    .filter(Boolean)
    .join(" ");
  return (
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("quota") ||
    msg.includes("exceeded") ||
    msg.includes("rate") ||
    err.status === 429 ||
    err.code === 429
  );
}

async function callProvider(provider, fullPrompt) {
  if (provider === "claude") {
    const apiKey = config.ANTHROPIC_API_KEY?.trim();
    if (!apiKey) return { skip: true, error: "ANTHROPIC_API_KEY가 필요합니다." };
    const Anthropic = require("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey });
    const model = config.CLAUDE_MODEL || "claude-3-5-sonnet-20241022";
    const msg = await client.messages.create({
      model,
      max_tokens: 4096,
      messages: [{ role: "user", content: fullPrompt }],
    });
    const block = msg.content?.find((b) => b.type === "text");
    return { text: block?.text ?? "", provider: "Claude", model };
  }
  if (provider === "openai") {
    const apiKey = config.OPENAI_API_KEY?.trim();
    if (!apiKey) return { skip: true, error: "OPENAI_API_KEY가 필요합니다." };
    const OpenAI = require("openai");
    const client = new OpenAI({ apiKey });
    const model = config.OPENAI_MODEL || "gpt-4o-mini";
    const completion = await client.chat.completions.create({
      model,
      messages: [{ role: "user", content: fullPrompt }],
    });
    return { text: completion.choices?.[0]?.message?.content ?? "", provider: "ChatGPT", model };
  }
  // gemini
  const apiKeys = getGeminiApiKeys();
  if (!apiKeys.length) return { skip: true, error: "GEMINI_API_KEY가 필요합니다." };
  const model = config.GEMINI_MODEL || "gemini-2.5-flash";
  const { GoogleGenAI } = require("@google/genai");
  for (let i = 0; i < apiKeys.length; i++) {
    try {
      const ai = new GoogleGenAI({ apiKey: apiKeys[i] });
      const response = await ai.models.generateContent({ model, contents: fullPrompt });
      return { text: response?.text ?? "", provider: "Gemini", model };
    } catch (err) {
      if (isQuotaExceeded(err) && i < apiKeys.length - 1) {
        console.warn(`Gemini API 키 ${i + 1}/${apiKeys.length} 할당량 초과, 다음 키 시도...`);
        continue;
      }
      throw err;
    }
  }
  throw new Error("Gemini 처리 실패");
}

app.post("/api/ai/chat", async (req, res) => {
  const { prompt, referenceDocumentId, referenceCollectionId, targetDocumentId, targetDocumentTitle, targetDocumentContent } = req.body;

  if (!prompt) {
    return res.status(400).json({ error: "prompt가 필요합니다." });
  }

  let fullPrompt = "";
  const hasReference = referenceDocumentId && referenceCollectionId;
  const hasTarget = targetDocumentId && (targetDocumentTitle || targetDocumentContent !== undefined);

  fullPrompt += `당신은 세계관·설정 문서 작업을 돕는 AI입니다. 마크다운 형식으로 답변하세요.\n\n`;

  if (hasReference) {
    try {
      const { md } = await buildConsolidatedMarkdown(referenceDocumentId, referenceCollectionId);
      fullPrompt += `## [참고 맥락] 아래 문서들은 참고용입니다. 요청에 응답할 때 이 맥락을 활용하세요.\n\n`;
      fullPrompt += md + "\n\n---\n\n";
    } catch (err) {
      console.warn("참고 문서 로드 실패:", err.message);
    }
  }

  if (hasTarget) {
    fullPrompt += `## [작업 대상 문서] "${targetDocumentTitle || "(제목 없음)"}"\n\n`;
    fullPrompt += `현재 내용:\n\`\`\`\n${targetDocumentContent || ""}\n\`\`\`\n\n`;
    fullPrompt += `---\n## 사용자 요청\n\n${prompt}\n\n`;
    fullPrompt += `※ 답변에는 작업 대상 문서에 들어갈 내용만 작성하세요. 참고 문서를 나열·요약하지 마세요.`;
  } else {
    fullPrompt += `## 사용자 요청\n\n${prompt}`;
  }

  const priorityRaw = config.AI_PROVIDER_PRIORITY || "gemini,claude,openai";
  const providers = priorityRaw.split(",").map((p) => p.trim().toLowerCase()).filter((p) => ["gemini", "claude", "openai"].includes(p));
  if (!providers.length) providers.push("gemini", "claude", "openai");

  let lastError = null;

  for (const provider of providers) {
    try {
      const result = await callProvider(provider, fullPrompt);
      if (result.skip) continue;
      console.log(`[AI] 사용: ${result.provider} (${result.model})`);
      return res.json({
        text: result.text,
        documentId: targetDocumentId || null,
        provider: result.provider,
        model: result.model,
      });
    } catch (err) {
      lastError = err;
      if (isQuotaExceeded(err)) {
        console.warn(`${provider} 할당량 초과, 다음 프로바이더 시도...`);
        continue;
      }
      console.error(`${provider} 오류:`, err);
      break;
    }
  }

  let errMsg = lastError?.message || "모든 AI 프로바이더 처리 실패.";
  if (isQuotaExceeded(lastError)) {
    errMsg += " 설정에서 Claude·ChatGPT API 키를 추가하거나, AI 우선순위를 변경해 보세요.";
  } else {
    errMsg += " 설정에서 API 키와 우선순위를 확인하세요.";
  }
  return res.status(500).json({ error: errMsg });
});

function saveConfig(data) {
  const merged = { ...DEFAULT_CONFIG, ...data };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), "utf-8");
  Object.assign(config, merged);
}

app.get("/api/settings", (req, res) => {
  try {
    const c = loadConfig();
    res.json({
      OUTLINE_URL: c.OUTLINE_URL || "",
      OUTLINE_TOKEN: c.OUTLINE_TOKEN || "",
      GEMINI_API_KEY: c.GEMINI_API_KEY || "",
      GEMINI_API_KEYS: c.GEMINI_API_KEYS || "",
      GEMINI_MODEL: c.GEMINI_MODEL || "gemini-2.5-flash",
      ANTHROPIC_API_KEY: c.ANTHROPIC_API_KEY || "",
      CLAUDE_MODEL: c.CLAUDE_MODEL || "claude-3-5-sonnet-20241022",
      OPENAI_API_KEY: c.OPENAI_API_KEY || "",
      OPENAI_MODEL: c.OPENAI_MODEL || "gpt-4o-mini",
      AI_PROVIDER_PRIORITY: c.AI_PROVIDER_PRIORITY || "gemini,claude,openai",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/settings", (req, res) => {
  try {
    const { OUTLINE_URL, OUTLINE_TOKEN, GEMINI_API_KEY, GEMINI_API_KEYS, GEMINI_MODEL, ANTHROPIC_API_KEY, CLAUDE_MODEL, OPENAI_API_KEY, OPENAI_MODEL, AI_PROVIDER_PRIORITY } = req.body;
    saveConfig({
      OUTLINE_URL: OUTLINE_URL || "",
      OUTLINE_TOKEN: OUTLINE_TOKEN || "",
      GEMINI_API_KEY: GEMINI_API_KEY || "",
      GEMINI_API_KEYS: GEMINI_API_KEYS || "",
      GEMINI_MODEL: GEMINI_MODEL || "gemini-2.5-flash",
      ANTHROPIC_API_KEY: ANTHROPIC_API_KEY || "",
      CLAUDE_MODEL: CLAUDE_MODEL || "claude-3-5-sonnet-20241022",
      OPENAI_API_KEY: OPENAI_API_KEY || "",
      OPENAI_MODEL: OPENAI_MODEL || "gpt-4o-mini",
      AI_PROVIDER_PRIORITY: AI_PROVIDER_PRIORITY || "gemini,claude,openai",
    });
    res.json({ ok: true, message: "설정이 저장되었습니다. 적용하려면 재시작하세요." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/restart", (req, res) => {
  res.json({ ok: true });
  setTimeout(() => {
    const { spawn } = require("child_process");
    const isPkg = !!process.pkg;
    const opts = {
      cwd: APP_ROOT,
      detached: true,
      stdio: "ignore",
      env: process.env,
      shell: false,
    };
    if (process.platform === "win32") opts.windowsHide = true;
    const child = spawn(
      isPkg ? process.execPath : process.execPath,
      isPkg ? [] : [path.join(APP_ROOT, "server.js")],
      opts
    );
    child.on("error", (err) => console.error("재시작 spawn 오류:", err));
    child.unref();
    process.exit(0);
  }, 800);
});

// 설정 페이지
app.get("/settings", (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "settings.html"));
});

// SPA: 모든 경로를 index.html로
app.get("*", (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

function openBrowser(url) {
  const { exec } = require("child_process");
  const cmd = process.platform === "win32" ? `start "" "${url}"` : process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

function tryListen(port) {
  const server = app.listen(port, () => {
    const actualPort = server.address()?.port ?? port;
    const url = `http://localhost:${actualPort}`;
    if (!OUTLINE_TOKEN) {
      console.warn("⚠ OUTLINE_TOKEN이 설정되지 않았습니다. ⚙ 설정에서 API 키를 입력하세요.");
    }
    console.log(`Outline CtrlBot: ${url}`);
    if (process.pkg) openBrowser(url);
  });
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE" && port < 3010) {
      server.close();
      console.warn(`포트 ${port} 사용 중, ${port + 1} 시도...`);
      tryListen(port + 1);
    } else {
      throw err;
    }
  });
}
tryListen(PORT);

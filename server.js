/**
 * Outline CtrlBot - 웹 서버 + API 프록시
 * Outline API를 프록시하여 브라우저에서 안전하게 접근
 */

require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");

const OUTLINE_URL = (process.env.OUTLINE_URL || "https://outline.njoygo.synology.me:55443").replace(/\/$/, "");
const OUTLINE_TOKEN = process.env.OUTLINE_TOKEN;
const PORT = process.env.PORT || 3000;

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

/** Outline RPC API 호출 */
async function outlineRequest(endpoint, data = {}) {
  if (!OUTLINE_TOKEN) {
    throw new Error("OUTLINE_TOKEN이 설정되지 않았습니다. .env 파일을 확인하세요.");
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
  const keysEnv = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY;
  if (!keysEnv) return [];
  return keysEnv
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

function isQuotaExceeded(err) {
  const msg = (err.message || err.toString || "") + JSON.stringify(err);
  return (
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("quota") ||
    msg.includes("exceeded")
  );
}

app.post("/api/ai/chat", async (req, res) => {
  let apiKeys = getGeminiApiKeys();
  const reqKeys = req.body.apiKeys || (req.body.apiKey ? [req.body.apiKey] : []);
  if (reqKeys.length) apiKeys = [...reqKeys, ...apiKeys.filter((k) => !reqKeys.includes(k))];
  if (!apiKeys.length) {
    return res.status(500).json({
      error: "GEMINI_API_KEY가 필요합니다. 상단에서 입력하거나 .env에 설정하세요.",
    });
  }

  const { prompt, referenceDocumentId, referenceCollectionId, targetDocumentId, targetDocumentTitle, targetDocumentContent } =
    req.body;
  if (!prompt) {
    return res.status(400).json({ error: "prompt가 필요합니다." });
  }

  let fullPrompt = "";

  const hasReference = referenceDocumentId && referenceCollectionId;
  const hasTarget = targetDocumentId && (targetDocumentTitle || targetDocumentContent !== undefined);

  fullPrompt += `당신은 세계관·설정 문서 작업을 돕는 AI입니다. 마크다운 형식으로 답변하세요.\n\n`;

  if (hasReference) {
    try {
      const { title, md } = await buildConsolidatedMarkdown(referenceDocumentId, referenceCollectionId);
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

  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  let lastError = null;

  const { GoogleGenAI } = await import("@google/genai");

  for (let i = 0; i < apiKeys.length; i++) {
    try {
      const ai = new GoogleGenAI({ apiKey: apiKeys[i] });
      const response = await ai.models.generateContent({
        model,
        contents: fullPrompt,
      });
      const text = response?.text ?? "";
      return res.json({ text, documentId: targetDocumentId || null });
    } catch (err) {
      lastError = err;
      if (isQuotaExceeded(err) && i < apiKeys.length - 1) {
        console.warn(`Gemini API 키 ${i + 1}/${apiKeys.length} 할당량 초과, 다음 키 시도...`);
        continue;
      }
      break;
    }
  }

  console.error("Gemini 오류:", lastError);
  let msg = (lastError && lastError.message) || "AI 처리 중 오류가 발생했습니다.";
  let status = 500;
  if (isQuotaExceeded(lastError)) {
    status = 429;
    msg = `모든 API 키(${apiKeys.length}개) 할당량이 초과되었습니다. 잠시 후 다시 시도하거나, Google AI Studio에서 사용량을 확인하세요.`;
  }
  res.status(status).json({ error: msg });
});

const ENV_PATH = path.join(__dirname, ".env");

function parseEnvFile() {
  try {
    const content = fs.readFileSync(ENV_PATH, "utf-8");
    const result = {};
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq > 0) {
        const key = trimmed.slice(0, eq).trim();
        let val = trimmed.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        result[key] = val;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeEnvFile(data) {
  const geminiLine = data.GEMINI_API_KEYS
    ? `GEMINI_API_KEYS=${data.GEMINI_API_KEYS}`
    : `GEMINI_API_KEY=${data.GEMINI_API_KEY || ""}`;
  const lines = [
    "# Outline 인스턴스 URL (슬래시 제외)",
    `OUTLINE_URL=${data.OUTLINE_URL || ""}`,
    "",
    "# Outline API 키 (설정 > API 키에서 생성)",
    `OUTLINE_TOKEN=${data.OUTLINE_TOKEN || ""}`,
    "",
    "# Google Gemini API 키 (https://aistudio.google.com/apikey)",
    "# 단일: GEMINI_API_KEY, 여러 개: GEMINI_API_KEYS=key1,key2",
    geminiLine,
    "",
    "# 사용할 모델 (선택)",
    `GEMINI_MODEL=${data.GEMINI_MODEL || "gemini-2.5-flash"}`,
  ];
  fs.writeFileSync(ENV_PATH, lines.join("\n") + "\n", "utf-8");
}

app.get("/api/settings", (req, res) => {
  try {
    const env = parseEnvFile();
    res.json({
      OUTLINE_URL: env.OUTLINE_URL || "",
      OUTLINE_TOKEN: env.OUTLINE_TOKEN || "",
      GEMINI_API_KEY: env.GEMINI_API_KEY || "",
      GEMINI_API_KEYS: env.GEMINI_API_KEYS || "",
      GEMINI_MODEL: env.GEMINI_MODEL || "gemini-2.5-flash",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/settings", (req, res) => {
  try {
    const { OUTLINE_URL, OUTLINE_TOKEN, GEMINI_API_KEY, GEMINI_API_KEYS, GEMINI_MODEL } = req.body;
    writeEnvFile({
      OUTLINE_URL: OUTLINE_URL || "",
      OUTLINE_TOKEN: OUTLINE_TOKEN || "",
      GEMINI_API_KEY: GEMINI_API_KEY || "",
      GEMINI_API_KEYS: GEMINI_API_KEYS || "",
      GEMINI_MODEL: GEMINI_MODEL || "gemini-2.5-flash",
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
    const child = spawn("node", ["restart-helper.js"], {
      cwd: __dirname,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    process.exit(0);
  }, 300);
});

// 설정 페이지
app.get("/settings", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "settings.html"));
});

// SPA: 모든 경로를 index.html로
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  if (!OUTLINE_TOKEN) {
    console.warn("⚠ OUTLINE_TOKEN이 설정되지 않았습니다. .env 파일을 확인하세요.");
  }
  console.log(`Outline CtrlBot: http://localhost:${PORT}`);
});

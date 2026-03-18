/**
 * Outline CtrlBot - 프론트엔드
 */

const API = "/api";

function $(sel) {
  return document.querySelector(sel);
}

function setStatus(msg, type = "") {
  const el = $("#status");
  el.textContent = msg;
  el.className = "status " + type;
}

function setAiStatus(status, msg = "") {
  const el = $("#aiStatus");
  el.textContent = msg;
  el.className = "ai-status " + status;
  const labels = {
    idle: "",
    processing: "처리 중...",
    success: "완료",
    error: "오류",
  };
  if (!msg) el.textContent = labels[status] || "";
}

async function fetchApi(path, options = {}) {
  const res = await fetch(API + path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || res.statusText);
  }
  return data;
}

// --- 트리 뷰 ---

let expandedCollections = new Set();
let collectionTrees = new Map();

/** 참고 문서 (AI가 이 문서 + 하위 문서를 참고) */
let referenceDoc = null;

/** UI에 입력한 API 키 (localStorage, .env보다 우선) */
const API_KEY_STORAGE = "outline_ctrlbot_gemini_key";

function renderDocNodeCompact(doc, depth = 0) {
  const hasChildren = doc.children && doc.children.length > 0;
  const arrow = hasChildren ? "▾ " : "• ";
  const indent = depth ? `padding-left: ${depth * 14}px` : "";
  let html = `<div class="tree-item tree-doc" data-doc-id="${doc.id}" ${indent ? `style="${indent}"` : ""}><span class="tree-toggle">${arrow}</span><span class="tree-label">${escapeHtml(doc.title || "(제목 없음)")}</span></div>`;
  if (hasChildren) {
    doc.children.forEach((c) => {
      html += renderDocNodeCompact(c, depth + 1);
    });
  }
  return html;
}

function renderCollectionRow(coll, isExpanded) {
  const tree = collectionTrees.get(coll.id);
  const isLoading = isExpanded && !tree && coll.id;
  let docHtml = "";
  if (isExpanded && tree && tree.length > 0) {
    docHtml = '<div class="tree-children">' + tree.map((d) => renderDocNodeCompact(d)).join("") + "</div>";
  } else if (isExpanded && tree && tree.length === 0) {
    docHtml = '<div class="tree-children"><span class="muted">문서 없음</span></div>';
  } else if (isLoading) {
    docHtml = '<div class="tree-children"><span class="muted">로딩...</span></div>';
  }
  return `
    <div class="tree-collection" data-collection-id="${coll.id}">
      <div class="tree-item tree-item-toggle toggle" data-collection-id="${coll.id}">
        <span class="tree-toggle">${isExpanded ? "▾" : "▸"}</span>
        <span class="tree-label">${escapeHtml(coll.name)}</span>
      </div>
      ${docHtml}
    </div>
  `;
}

async function loadTree() {
  const container = $("#treeView");
  container.innerHTML = '<span class="loading">로딩...</span>';
  setAiStatus("idle");
  try {
    const collections = await fetchApi("/collections");
    if (!collections.length) {
      container.innerHTML = '<span class="muted">컬렉션 없음</span>';
      return;
    }
    let html = "";
    for (const c of collections) {
      const expanded = expandedCollections.has(c.id);
      html += renderCollectionRow(c, expanded);
    }
    container.innerHTML = html;

    // 이벤트 바인딩
    container.querySelectorAll(".tree-item-toggle").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const cid = el.dataset.collectionId;
        if (expandedCollections.has(cid)) {
          expandedCollections.delete(cid);
        } else {
          expandedCollections.add(cid);
          if (!collectionTrees.has(cid)) {
            loadCollectionTree(cid);
          }
        }
        loadTree();
      });
    });
    container.querySelectorAll(".tree-doc[data-doc-id]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        loadDocument(el.dataset.docId);
      });
    });
  } catch (err) {
    container.innerHTML = `<span class="error">${escapeHtml(err.message)}</span>`;
  }
}

async function loadCollectionTree(collectionId) {
  try {
    const tree = await fetchApi(`/collections/${collectionId}/tree`);
    collectionTrees.set(collectionId, tree);
    loadTree();
  } catch (err) {
    collectionTrees.set(collectionId, []);
    loadTree();
  }
}

// --- 참고 문서 ---

function updateReferenceDisplay() {
  const el = $("#referenceDisplay");
  if (referenceDoc) {
    el.textContent = `참고 중: ${referenceDoc.title}`;
    el.classList.add("set");
  } else {
    el.textContent = "참고 문서 없음";
    el.classList.remove("set");
  }
}

async function setReferenceByTitle() {
  const title = $("#referenceDocInput").value.trim();
  if (!title) {
    setStatus("문서 제목을 입력하세요.", "error");
    return;
  }
  setStatus("검색 중...");
  try {
    const doc = await fetchApi(`/documents/find-by-title?title=${encodeURIComponent(title)}`);
    referenceDoc = doc;
    updateReferenceDisplay();
    setStatus(`참고 문서 설정: ${doc.title}`);
    setTimeout(() => setStatus(""), 2000);
  } catch (err) {
    setStatus(err.message, "error");
  }
}

function setCurrentAsReference() {
  if (!currentDoc?.id || !currentDoc?.collectionId) {
    setStatus("참고할 문서를 먼저 열어주세요.", "error");
    return;
  }
  referenceDoc = {
    id: currentDoc.id,
    collectionId: currentDoc.collectionId,
    title: currentDoc.title || "(제목 없음)",
  };
  updateReferenceDisplay();
  setStatus(`참고 문서 설정: ${referenceDoc.title}`);
  setTimeout(() => setStatus(""), 2000);
}

// --- 문서 보기 / 수정 ---

let currentDoc = null;

function markTreeActive(docId) {
  $("#treeView").querySelectorAll("[data-doc-id]").forEach((el) => {
    el.classList.toggle("active", el.dataset.docId === docId);
  });
}

async function loadDocument(docId) {
  $("#emptyState").classList.add("hidden");
  $("#documentView").classList.remove("hidden");
  $("#createForm").classList.add("hidden");
  setStatus("로딩...");

  try {
    const data = await fetchApi(`/documents/${docId}`);
    currentDoc = { ...data, id: docId };
    $("#docTitle").textContent = data.title || "(제목 없음)";
    $("#docContent").textContent = data.content || "";
    $("#docEdit").value = data.content || "";
    $("#docContent").classList.remove("hidden");
    $("#docEdit").classList.add("hidden");
    $("#editBtn").classList.remove("hidden");
    $("#saveBtn").classList.add("hidden");
    $("#cancelBtn").classList.add("hidden");

    markTreeActive(docId);
    $("#aiResponse").textContent = "";
    $("#aiApplyBtn").classList.add("hidden");
    lastAiResponse = null;
    setAiStatus("idle");
    setStatus("");
  } catch (err) {
    setStatus(err.message, "error");
  }
}

function startEdit() {
  $("#docContent").classList.add("hidden");
  $("#docEdit").classList.remove("hidden");
  $("#editBtn").classList.add("hidden");
  $("#saveBtn").classList.remove("hidden");
  $("#cancelBtn").classList.remove("hidden");
}

function cancelEdit() {
  $("#docContent").classList.remove("hidden");
  $("#docEdit").classList.add("hidden");
  $("#editBtn").classList.remove("hidden");
  $("#saveBtn").classList.add("hidden");
  $("#cancelBtn").classList.add("hidden");
  $("#docEdit").value = $("#docContent").textContent;
}

async function saveDocument() {
  if (!currentDoc) return;
  const text = $("#docEdit").value;
  setStatus("저장 중...");
  try {
    await fetchApi(`/documents/${currentDoc.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    $("#docContent").textContent = text;
    cancelEdit();
    setStatus("저장됨", "success");
    setTimeout(() => setStatus(""), 2000);
  } catch (err) {
    setStatus(err.message, "error");
  }
}

// --- 새 문서 ---

async function showCreateForm() {
  $("#emptyState").classList.add("hidden");
  $("#documentView").classList.add("hidden");
  $("#createForm").classList.remove("hidden");
  currentDoc = null;

  const select = $("#newCollection");
  const collections = await fetchApi("/collections").catch(() => []);
  select.innerHTML =
    '<option value="">컬렉션 선택</option>' +
    collections.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  $("#newTitle").value = "";
  $("#newContent").value = "";
}

async function createDocument() {
  const title = $("#newTitle").value.trim();
  const collectionId = $("#newCollection").value;
  const text = $("#newContent").value;

  if (!title) {
    setStatus("제목을 입력하세요.", "error");
    return;
  }
  if (!collectionId) {
    setStatus("컬렉션을 선택하세요.", "error");
    return;
  }

  setStatus("생성 중...");
  try {
    const doc = await fetchApi("/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        text: text || "",
        collectionId,
        publish: true,
      }),
    });
    setStatus("생성됨", "success");
    collectionTrees.delete(collectionId);
    if (expandedCollections.has(collectionId)) {
      loadCollectionTree(collectionId);
    } else {
      expandedCollections.add(collectionId);
      loadCollectionTree(collectionId);
    }
    loadDocument(doc.id);
    $("#createForm").classList.add("hidden");
    $("#documentView").classList.remove("hidden");
    setTimeout(() => setStatus(""), 2000);
  } catch (err) {
    setStatus(err.message, "error");
  }
}

// --- Gemini AI ---

let lastAiResponse = null;

async function runAi() {
  const prompt = $("#aiPrompt").value.trim();
  if (!prompt) {
    setAiStatus("error", "요청을 입력하세요.");
    return;
  }
  $("#aiResponse").textContent = "처리 중...";
  $("#aiApplyBtn").classList.add("hidden");
  setAiStatus("processing", "처리 중...");

  try {
    const payload = { prompt };
    const storedKey = localStorage.getItem(API_KEY_STORAGE);
    const multiKeys = localStorage.getItem(API_KEY_STORAGE + "_multiple");
    if (storedKey) payload.apiKey = storedKey;
    else if (multiKeys) payload.apiKeys = multiKeys.split(",").map((k) => k.trim()).filter(Boolean);
    if (referenceDoc) {
      payload.referenceDocumentId = referenceDoc.id;
      payload.referenceCollectionId = referenceDoc.collectionId;
    }
    if (currentDoc) {
      payload.targetDocumentId = currentDoc.id;
      payload.targetDocumentTitle = currentDoc.title;
      payload.targetDocumentContent = currentDoc.content ?? "";
    }
    const res = await fetchApi("/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    lastAiResponse = stripMarkdownCodeBlock(res.text || "");
    $("#aiResponse").textContent = lastAiResponse || "(응답 없음)";
    if (lastAiResponse && currentDoc) $("#aiApplyBtn").classList.remove("hidden");
    setAiStatus("success", "완료");
    setTimeout(() => setAiStatus("idle"), 3000);
  } catch (err) {
    $("#aiResponse").textContent = "";
    setAiStatus("error", "오류: " + err.message);
  }
}

function stripMarkdownCodeBlock(text) {
  return (text || "")
    .replace(/^```(?:markdown|md)?\s*\n?/i, "")
    .replace(/\n?```\s*$/m, "")
    .trim();
}

function applyAiToDocument() {
  if (!lastAiResponse || !currentDoc) return;
  const cleaned = stripMarkdownCodeBlock(lastAiResponse);
  $("#docEdit").value = cleaned;
  $("#docContent").textContent = cleaned;
  currentDoc.content = cleaned;
  startEdit();
  $("#aiApplyBtn").classList.add("hidden");
  setStatus("내용이 적용되었습니다. 저장 버튼을 눌러 Outline에 반영하세요.");
}

// --- 유틸 ---

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}

// --- 이벤트 ---

$("#editBtn").addEventListener("click", startEdit);
$("#saveBtn").addEventListener("click", saveDocument);
$("#cancelBtn").addEventListener("click", cancelEdit);

$("#newDocBtn").addEventListener("click", showCreateForm);
$("#createBtn").addEventListener("click", createDocument);
$("#cancelCreateBtn").addEventListener("click", () => {
  $("#createForm").classList.add("hidden");
  $("#emptyState").classList.remove("hidden");
});

$("#aiSendBtn").addEventListener("click", runAi);
$("#aiPrompt").addEventListener("keydown", (e) => {
  if (e.key === "Enter") runAi();
});
$("#aiApplyBtn").addEventListener("click", applyAiToDocument);

$("#setReferenceBtn").addEventListener("click", setReferenceByTitle);
$("#referenceDocInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") setReferenceByTitle();
});
$("#useCurrentAsRefBtn").addEventListener("click", setCurrentAsReference);

$("#saveApiKeyBtn").addEventListener("click", () => {
  const val = $("#apiKeyInput").value.trim();
  if (val) {
    const keys = val.split(",").map((k) => k.trim()).filter(Boolean);
    if (keys.length === 1) {
      localStorage.setItem(API_KEY_STORAGE, keys[0]);
      localStorage.removeItem(API_KEY_STORAGE + "_multiple");
    } else {
      localStorage.removeItem(API_KEY_STORAGE);
      localStorage.setItem(API_KEY_STORAGE + "_multiple", keys.join(","));
    }
    setStatus("API 키 저장됨 (" + keys.length + "개)");
  } else {
    localStorage.removeItem(API_KEY_STORAGE);
    localStorage.removeItem(API_KEY_STORAGE + "_multiple");
    setStatus("API 키 삭제됨");
  }
  $("#apiKeyInput").value = "";
  $("#apiKeyInput").placeholder = val
    ? "저장된 키 사용 중 (비우고 저장 시 삭제)"
    : "API 키 입력 (쉼표로 여러 개 가능)";
  setTimeout(() => setStatus(""), 2000);
});

$("#restartBtn").addEventListener("click", async () => {
  setStatus("재시작 중...");
  try {
    await fetchApi("/restart", { method: "POST" });
    setStatus("재시작됨. 페이지를 새로고침합니다...");
    setTimeout(() => location.reload(), 2000);
  } catch (err) {
    setStatus("재시작 실패: " + err.message, "error");
  }
});

// --- 초기화 ---

if (localStorage.getItem(API_KEY_STORAGE) || localStorage.getItem(API_KEY_STORAGE + "_multiple")) {
  $("#apiKeyInput").placeholder = "저장된 키 사용 중 (비우고 저장 시 삭제)";
}

loadTree();
updateReferenceDisplay();

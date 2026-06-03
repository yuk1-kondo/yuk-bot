// ===========================================================================
// Omi → YUK-bot ナレッジ自動同期スクリプト（完全無料・GitHub Actions実行）
// ===========================================================================
// 動作:
//   1. OMI_REPO_DIR で指定されたOmiAIリポジトリのファイルを走査
//   2. ファイル内容を読み込み、PIIマスキング
//   3. 既存ナレッジと sourceKey で重複チェック
//   4. Firestore `knowledge/` に admin SDK で直書き
//   5. `userActions/` に `auto_ingest` ログ記録
//
// 必須環境変数:
//   FIREBASE_SERVICE_ACCOUNT  - サービスアカウントJSON（文字列）
//   OWNER_EMAIL               - 所有者メール（rules許可リストに一致）
//   OWNER_UID                 - 所有者UID（FirebaseコンソールAuthタブから取得）
//   OMI_REPO_DIR              - 取り込み対象のローカルパス（Actionsではcheckout後のパス）
//   OMI_INCLUDE_EXTS          - 対象拡張子（カンマ区切り, 例: ".md,.json,.txt"）
//   OMI_INCLUDE_DIRS          - 対象サブディレクトリ（カンマ区切り, 空なら全体）
// ===========================================================================

import { readFileSync, statSync, readdirSync } from "node:fs";
import { resolve, relative, extname, join, sep } from "node:path";
import { createHash } from "node:crypto";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

// ---- 設定 -----------------------------------------------------------------
const SERVICE_ACCOUNT = process.env.FIREBASE_SERVICE_ACCOUNT;
const OWNER_EMAIL = process.env.OWNER_EMAIL || "";
const OWNER_UID = process.env.OWNER_UID || "";
const OMI_REPO_DIR = process.env.OMI_REPO_DIR || "./omi-source";
const OMI_INCLUDE_EXTS = (process.env.OMI_INCLUDE_EXTS || ".md,.txt,.json")
  .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
const OMI_INCLUDE_DIRS = (process.env.OMI_INCLUDE_DIRS || "")
  .split(",").map(s => s.trim()).filter(Boolean);
const SOURCE_LABEL = process.env.OMI_SOURCE_LABEL || "omi";
const MAX_BODY_LEN = Number(process.env.OMI_MAX_BODY || 8000);
const MAX_FILES = Number(process.env.OMI_MAX_FILES || 500);
const DRY_RUN = process.env.DRY_RUN === "1";

if (!SERVICE_ACCOUNT) { console.error("❌ FIREBASE_SERVICE_ACCOUNT が未設定"); process.exit(1); }
if (!OWNER_UID || !OWNER_EMAIL) { console.error("❌ OWNER_UID / OWNER_EMAIL が未設定"); process.exit(1); }

// ---- Firebase 初期化 ------------------------------------------------------
const sa = JSON.parse(SERVICE_ACCOUNT);
initializeApp({ credential: cert(sa) });
const db = getFirestore();

// ---- PIIマスキング --------------------------------------------------------
const PII_PATTERNS = [
  { re: /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, tag: "[CARD]" },
  { re: /\b0\d{1,4}-\d{1,4}-\d{4}\b/g, tag: "[PHONE]" },
  { re: /\b\d{3}-\d{4}-\d{4}\b/g, tag: "[PHONE]" },
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, tag: "[EMAIL]" },
  { re: /(?:sk|pk|api[_-]?key)[-_=:]\s*[A-Za-z0-9_-]{16,}/gi, tag: "[SECRET]" },
];
function maskPII(text) {
  let out = text;
  for (const { re, tag } of PII_PATTERNS) out = out.replace(re, tag);
  return out;
}

// ---- ファイル走査（再帰） ------------------------------------------------
const IGNORE_DIRS = new Set([".git", "node_modules", ".github", ".next", "out", "dist", "build"]);
function walk(dir, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith(".") && e.name !== "." && e.name !== "..") continue;
    if (IGNORE_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

function collectFiles() {
  const root = resolve(OMI_REPO_DIR);
  const all = walk(root);
  return all.filter(p => {
    const rel = relative(root, p);
    if (!OMI_INCLUDE_EXTS.includes(extname(p).toLowerCase())) return false;
    if (OMI_INCLUDE_DIRS.length > 0) {
      const first = rel.split(sep)[0];
      if (!OMI_INCLUDE_DIRS.includes(first)) return false;
    }
    return true;
  }).slice(0, MAX_FILES);
}

// ---- 本文整形 -------------------------------------------------------------
function extractTextFromJson(raw) {
  try {
    const data = JSON.parse(raw);
    const parts = [];
    const pick = (v) => {
      if (typeof v === "string") parts.push(v);
      else if (Array.isArray(v)) v.forEach(pick);
      else if (v && typeof v === "object") {
        for (const k of ["transcript", "content", "text", "summary", "title", "body", "segments"]) {
          if (k in v) pick(v[k]);
        }
      }
    };
    pick(data);
    const joined = parts.join("\n").trim();
    return joined || raw;
  } catch {
    return raw;
  }
}

function buildKnowledgeRecord(filePath) {
  const root = resolve(OMI_REPO_DIR);
  const rel = relative(root, filePath);
  const ext = extname(filePath).toLowerCase();
  const stat = statSync(filePath);
  const raw = readFileSync(filePath, "utf8");
  let body = ext === ".json" ? extractTextFromJson(raw) : raw;
  body = maskPII(body).trim();
  if (!body) return null;
  if (body.length > MAX_BODY_LEN) body = body.slice(0, MAX_BODY_LEN) + "\n…(truncated)";

  const hash = createHash("sha1").update(raw).digest("hex").slice(0, 12);
  const sourceKey = `${SOURCE_LABEL}:${rel}#${hash}`;

  const firstLine = body.split("\n").find(l => l.trim()) || rel;
  const title = firstLine.replace(/^#+\s*/, "").slice(0, 80);

  return {
    sourceKey,
    title,
    body,
    sourceName: `omi:${rel}`,
    fileMtime: stat.mtimeMs,
    relPath: rel,
  };
}

// ---- 重複チェック ---------------------------------------------------------
async function existsBySourceKey(sourceKey) {
  const q = await db.collection("knowledge")
    .where("ownerId", "==", OWNER_UID)
    .where("sourceMetadata.sourceKey", "==", sourceKey)
    .limit(1)
    .get();
  return !q.empty;
}

// ---- メイン ---------------------------------------------------------------
async function main() {
  console.log(`📂 走査ディレクトリ: ${resolve(OMI_REPO_DIR)}`);
  console.log(`🔍 拡張子: ${OMI_INCLUDE_EXTS.join(", ")} / サブDir: ${OMI_INCLUDE_DIRS.join(", ") || "(all)"}`);
  console.log(`👤 ownerUid: ${OWNER_UID} / ownerEmail: ${OWNER_EMAIL}`);
  console.log(`🧪 DRY_RUN: ${DRY_RUN}`);

  const files = collectFiles();
  console.log(`📑 候補ファイル: ${files.length}件`);

  let created = 0, skipped = 0, errors = 0;
  for (const f of files) {
    try {
      const rec = buildKnowledgeRecord(f);
      if (!rec) { skipped++; continue; }
      if (await existsBySourceKey(rec.sourceKey)) { skipped++; continue; }

      const now = Date.now();
      const doc = {
        title: rec.title,
        body: rec.body,
        sourceName: rec.sourceName,
        ownerId: OWNER_UID,
        createdAt: now,
        updatedAt: now,
        enabled: true,
        priority: 0,
        confidence: 0.7,
        referenceCount: 0,
        category: "omi",
        tags: ["auto-ingest", SOURCE_LABEL],
        sourceMetadata: {
          sourceKey: rec.sourceKey,
          source: SOURCE_LABEL,
          path: rec.relPath,
          fileMtime: rec.fileMtime,
          ingestedAt: now,
        },
      };

      if (DRY_RUN) {
        console.log(`🧪 [dry] ${rec.title}  (${rec.sourceKey})`);
      } else {
        const ref = await db.collection("knowledge").add(doc);
        await db.collection("userActions").add({
          userId: OWNER_UID,
          type: "auto_ingest",
          knowledgeId: ref.id,
          context: { source: SOURCE_LABEL, sourceKey: rec.sourceKey, title: rec.title, path: rec.relPath },
          createdAt: FieldValue.serverTimestamp(),
        });
        console.log(`✅ ${rec.title}  → ${ref.id}`);
      }
      created++;
    } catch (e) {
      console.error(`❌ ${f}: ${e.message}`);
      errors++;
    }
  }

  console.log(`\n📊 結果: created=${created} skipped=${skipped} errors=${errors}`);
  if (errors > 0) process.exit(2);
}

main().catch(e => { console.error("FATAL", e); process.exit(1); });

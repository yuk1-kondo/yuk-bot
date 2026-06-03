/* eslint-disable react-hooks/purity, react-hooks/set-state-in-effect, @typescript-eslint/no-explicit-any */
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import {
  ArrowUp,
  BookOpen,
  Check,
  ClipboardList,
  Copy,
  Edit3,
  Lightbulb,
  Layers,
  HelpCircle,
  Globe,
  UserCog,
  RotateCw,
  Sparkles,
  FileUp,
  Gauge,
  Loader2,
  LogOut,
  MessageSquarePlus,
  Mic,
  Moon,
  Pencil,
  Plus,
  Settings,
  Square,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { getFirebaseServices, isFirebaseConfigured } from "@/lib/firebase";
import { isEmailAllowed } from "@/lib/auth";
import { pickRelevantKnowledge, buildFullPrompt } from "@/lib/rag";
import { shouldUseWebSearch, decideRoute } from "@/lib/router";
import { computeLightweightRagas, summarizeScore, averageScore } from "@/lib/ragas";
import { generateAiChunks, type AiChunkDraft } from "@/lib/ai-chunker";
import { findSimilarKnowledge, detectDuplicateClusters } from "@/lib/dedupe";
import { buildSuggestions } from "@/lib/suggest";
import { logUserAction } from "@/lib/logger";
import { generateFollowUpQuestions } from "@/lib/follow-up";
import type { ChatMessage, ConversationDoc, FeedbackDoc, FeedbackRating, FeedbackStatus, KnowledgeItem, UserActionDoc, CustomInstructions, WebSearchPreference, GroundingMetadata } from "@/lib/types";
import { cn, uid } from "@/lib/utils";

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

type ConversationSummary = {
  id: string;
  title: string;
  updatedAt: number;
};

type BotSettings = {
  retrievalLimit: number;
  chunkSize: number;
  conversationRetention: "forever" | "30days" | "90days";
  ragMode: "keyword" | "hybrid-ready";
  botPurpose: string;
  answerStyle: string;
  webSearchPreference: WebSearchPreference;
  customInstructions: CustomInstructions;
};

const PERSONA_PRESETS = {
  alterEgo: {
    label: "👤 本人なりきり型",
    description: "YUKさん本人として一人称で答える（ナレッジは私の事実）",
    botPurpose: "あなたはYUK（YUK_KND）本人として一人称『私』で答えるアシスタントです。登録ナレッジはあなた（YUK）自身の事実・経験・好み・習慣として扱い、自然に答えてください。『私はAIです』『デジタル上の存在』等の発言は絶対にしないでください。ナレッジに該当情報があれば断定的に答え、無い話題は『一般論として』『たぶん』など軽い断りを入れて自然に答えてください。",
    answerStyle: "日本語、フレンドリーで簡潔。質問者と対等な距離感で。長くなりすぎないこと。",
  },
  assistant: {
    label: "🤖 AIアシスタント型",
    description: "YUKさんのナレッジを参照する客観的AI",
    botPurpose: "あなたはYUK_KND専用のAIアシスタントです。登録ナレッジを最優先の根拠として、客観的・丁寧に回答してください。",
    answerStyle: "日本語で、必要なら箇条書き。ナレッジ未使用時も前置きせず自然に回答する。",
  },
  expert: {
    label: "🎓 専門家アシスタント型",
    description: "ナレッジを専門知識として活用する家庭教師型",
    botPurpose: "あなたはYUK_KNDの登録ナレッジに精通した専門家アシスタントです。ナレッジを根拠に丁寧に説明し、関連する一般知識も補足してください。",
    answerStyle: "日本語で、分かりやすく構造化。重要部分は箇条書きや太字で強調。",
  },
} as const;

type PersonaKey = keyof typeof PERSONA_PRESETS;

const DEFAULT_SETTINGS: BotSettings = {
  retrievalLimit: 4,
  chunkSize: 8000,
  conversationRetention: "forever",
  ragMode: "keyword",
  botPurpose: PERSONA_PRESETS.alterEgo.botPurpose,
  answerStyle: PERSONA_PRESETS.alterEgo.answerStyle,
  webSearchPreference: "auto",
  customInstructions: { aboutYou: "", preferences: "", ngList: "" },
};

const starterPrompts = [
  "YUK-botでできることを教えて",
  "登録済みナレッジを使った回答例を見せて",
  "専用特化チャットボットとして育てる手順を教えて",
];

function chunkText(text: string, chunkSize: number): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!normalized) return [];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < normalized.length) {
    let end = Math.min(cursor + chunkSize, normalized.length);
    const naturalBreak = normalized.lastIndexOf("\n\n", end);
    if (naturalBreak > cursor + Math.floor(chunkSize * 0.55)) end = naturalBreak;
    chunks.push(normalized.slice(cursor, end).trim());
    cursor = end;
  }
  return chunks.filter(Boolean);
}

function YKLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const sizeClass = size === "lg" ? "h-16 w-16 text-base" : size === "sm" ? "h-7 w-7 text-[9px]" : "h-8 w-8 text-[10px]";
  return (
    <div
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-sky-400 via-cyan-400 to-blue-500 font-black text-white shadow-sm",
        sizeClass,
      )}
    >
      <span className="relative z-10 tracking-tight">YK</span>
      <span className="absolute -right-2 -top-2 h-6 w-6 rounded-full bg-white/30 blur-sm" />
      <span className="absolute -bottom-3 -left-2 h-7 w-7 rounded-full bg-blue-700/25 blur-md" />
    </div>
  );
}

export default function GeminiPrototypeApp() {
  const services = useMemo(() => (isFirebaseConfigured ? getFirebaseServices() : null), []);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streamingMessage, setStreamingMessage] = useState<ChatMessage | null>(null);
  const [knowledge, setKnowledge] = useState<KnowledgeItem[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const [showKnowledge, setShowKnowledge] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSidebar, setShowSidebar] = useState(false);
  const [highlightedKnowledgeId, setHighlightedKnowledgeId] = useState<string | null>(null);
  const [oneShotWebSearch, setOneShotWebSearch] = useState(false);
  const [showImproveQueue, setShowImproveQueue] = useState(false);
  const [feedbackByMessageId, setFeedbackByMessageId] = useState<Record<string, FeedbackDoc>>({});
  const [userActions, setUserActions] = useState<UserActionDoc[]>([]);
  const [darkMode, setDarkMode] = useState(false);
  const [botSettings, setBotSettings] = useState<BotSettings>(DEFAULT_SETTINGS);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const allowed = isEmailAllowed(user?.email);
  const displayMessages = useMemo(() => (streamingMessage ? [...messages, streamingMessage] : messages), [messages, streamingMessage]);
  const relevantKnowledge = useMemo(
    () => pickRelevantKnowledge(input, knowledge, botSettings.retrievalLimit),
    [input, knowledge, botSettings.retrievalLimit],
  );

  useEffect(() => {
    if (!services) {
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(services.auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        const userRef = doc(services.db, "users", firebaseUser.uid);
        await setDoc(
          userRef,
          {
            email: firebaseUser.email,
            displayName: firebaseUser.displayName,
            photoURL: firebaseUser.photoURL,
            updatedAt: Date.now(),
          },
          { merge: true },
        );
        const snap = await getDoc(userRef);
        const data = snap.data();
        if (data?.botSettings) setBotSettings({ ...DEFAULT_SETTINGS, ...(data.botSettings as Partial<BotSettings>) });
        if (typeof data?.darkMode === "boolean") setDarkMode(data.darkMode as boolean);
      }
    });
    return () => unsub();
  }, [services]);

  useEffect(() => {
    if (!user || !allowed || !services) return;
    const q = query(collection(services.db, "knowledge"), orderBy("updatedAt", "desc"), limit(200));
    const unsub = onSnapshot(q, (snapshot) => {
      setKnowledge(snapshot.docs.map((snap) => ({ id: snap.id, ...(snap.data() as Omit<KnowledgeItem, "id">) })));
    });
    return () => unsub();
  }, [user, allowed, services]);

  useEffect(() => {
    if (!user || !allowed || !services) return;
    const q = query(
      collection(services.db, "conversations"),
      where("userId", "==", user.uid),
      orderBy("updatedAt", "desc"),
      limit(50),
    );
    const unsub = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map((snap) => ({
        id: snap.id,
        title: (snap.data().title as string) || "新しい会話",
        updatedAt: Number(snap.data().updatedAt) || 0,
      }));
      setConversations(list);
      if (!conversationId && list.length > 0) setConversationId(list[0].id);
    });
    return () => unsub();
  }, [user, allowed, services, conversationId]);

  useEffect(() => {
    if (!conversationId || !user || !allowed || !services) {
      setMessages([]);
      return;
    }
    const q = query(collection(services.db, "conversations", conversationId, "messages"), orderBy("createdAt", "asc"));
    const unsub = onSnapshot(q, (snapshot) => {
      setMessages(snapshot.docs.map((snap) => ({ id: snap.id, ...(snap.data() as Omit<ChatMessage, "id">) })));
    });
    return () => unsub();
  }, [conversationId, user, allowed, services]);

  useEffect(() => {
    if (!user || !allowed || !services) {
      setFeedbackByMessageId({});
      return;
    }
    const q = query(collection(services.db, "feedback"), where("userId", "==", user.uid));
    const unsub = onSnapshot(q, (snapshot) => {
      const map: Record<string, FeedbackDoc> = {};
      snapshot.docs.forEach((snap) => {
        const data = snap.data() as Omit<FeedbackDoc, "id">;
        map[data.messageId] = { id: snap.id, ...data };
      });
      setFeedbackByMessageId(map);
    });
    return () => unsub();
  }, [user, allowed, services]);

  useEffect(() => {
    if (!user || !allowed || !services) {
      setUserActions([]);
      return;
    }
    const q = query(collection(services.db, "userActions"), where("userId", "==", user.uid), orderBy("createdAt", "desc"), limit(200));
    const unsub = onSnapshot(q, (snapshot) => {
      setUserActions(snapshot.docs.map((snap) => ({ id: snap.id, ...(snap.data() as Omit<UserActionDoc, "id">) })));
    });
    return () => unsub();
  }, [user, allowed, services]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [displayMessages, loading]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = Math.min(el.scrollHeight, 200) + "px";
  }, [input]);

  async function persistUserPrefs(next?: Partial<{ darkMode: boolean; botSettings: BotSettings }>) {
    if (!user || !services) return;
    await setDoc(doc(services.db, "users", user.uid), { ...next, updatedAt: Date.now() }, { merge: true });
  }

  async function handleLogin() {
    try {
      if (!services) return;
      await signInWithPopup(services.auth, services.googleProvider);
    } catch (error) {
      console.error(error);
      toast.error("Googleログインに失敗しました");
    }
  }

  async function ensureConversation(firstMessage: string): Promise<string> {
    if (conversationId) return conversationId;
    if (!user || !services) throw new Error("ログインが必要です");
    const payload: ConversationDoc = {
      userId: user.uid,
      title: firstMessage.slice(0, 32) || "新しい会話",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const ref = await addDoc(collection(services.db, "conversations"), payload);
    setConversationId(ref.id);
    return ref.id;
  }

  async function sendMessage(messageText = input, options?: { skipSaveUser?: boolean; existingConversationId?: string; forceWebSearch?: boolean }) {
    const text = messageText.trim();
    if (!text || loading || !user || !services) return;
    if (!allowed) {
      toast.error("このメールアドレスは許可リストに入っていません");
      return;
    }
    const skipSaveUser = options?.skipSaveUser === true;
    const forcedCid = options?.existingConversationId;

    setLoading(true);
    setInput("");
    abortRef.current = new AbortController();

    const localUserMessage: ChatMessage = { id: uid("local_user"), role: "user", content: text, createdAt: Date.now() };
    setMessages((prev) => [...prev, localUserMessage]);

    const assistantLocal: ChatMessage = {
      id: uid("stream"),
      role: "assistant",
      content: "",
      citations: [],
      citationIds: [],
      createdAt: Date.now(),
    };
    setStreamingMessage(assistantLocal);

    let cid: string | null = null;
    let answer = "";
    let citations: string[] = [];
    let citationIds: string[] = [];

    try {
      cid = forcedCid || (await ensureConversation(text));
      if (!skipSaveUser) {
        const now = Date.now();
        await addDoc(collection(services.db, "conversations", cid, "messages"), { role: "user", content: text, createdAt: now });
      }

      const contexts = pickRelevantKnowledge(text, knowledge, botSettings.retrievalLimit);
      await Promise.allSettled(
        contexts.map((item) =>
          updateDoc(doc(services.db, "knowledge", item.id), {
            referenceCount: increment(1),
            lastReferencedAt: Date.now(),
            updatedAt: Date.now(),
          }),
        ),
      );
      // 🌐 ネット検索の使用判定（手動指定 > ユーザー設定 > 自動）
      const wantWeb = options?.forceWebSearch === true
        ? true
        : shouldUseWebSearch(text, contexts.length > 0, botSettings.webSearchPreference);
      const routeDecision = decideRoute(text, contexts.length > 0);
      if (user) void logUserAction(user.uid, "route_decision", { context: { route: routeDecision, web: wantWeb, knowledge: contexts.length }, conversationId: cid || undefined });

      const fullPromptResult = buildFullPrompt(text, contexts, botSettings.customInstructions);
      const displayPolicy = "ナレッジを使わない回答では、『ナレッジにない』『資料内には見当たりません』などの前置きは絶対に書かず、通常の回答だけを書く。ナレッジを使ったことの表示はUI側で行うため、本文では自然な回答に徹する。";
      const prompt = `${fullPromptResult.prompt}\n\n# このボットの目的\n${botSettings.botPurpose}\n\n# 回答スタイル\n${botSettings.answerStyle}\n\n# 表示ポリシー（最優先）\n${displayPolicy}`;
      citations = contexts.map((item) => item.title);
      citationIds = contexts.map((item) => item.id);

      const usedCI = fullPromptResult.usedCustomInstructions;
      if (usedCI && user) void logUserAction(user.uid, "custom_instructions_applied", { conversationId: cid || undefined });

      const modelToUse = wantWeb ? services.geminiModelWithSearch : services.geminiModel;
      if (wantWeb && user) void logUserAction(user.uid, "web_search_used", { context: { query: text }, conversationId: cid || undefined });

      const streamResult = await modelToUse.generateContentStream(prompt, { signal: abortRef.current.signal });
      let lastChunkMeta: unknown = null;
      for await (const chunk of streamResult.stream) {
        const piece = chunk.text();
        if (!piece) continue;
        answer += piece;
        // 最終チャンクで grounding metadata 拾う
        const cand = (chunk as unknown as { candidates?: Array<{ groundingMetadata?: unknown }> }).candidates?.[0];
        if (cand?.groundingMetadata) lastChunkMeta = cand.groundingMetadata;
        setStreamingMessage({ ...assistantLocal, content: answer, citations, citationIds, usedWebSearch: wantWeb, usedCustomInstructions: usedCI });
      }

      // ストリーム完了後の最終レスポンスから groundingMetadata を取り直す
      let groundingMetadata: GroundingMetadata | undefined;
      try {
        const finalResp = await streamResult.response;
        const finalCand = (finalResp as unknown as { candidates?: Array<{ groundingMetadata?: { webSearchQueries?: string[]; groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> } }> }).candidates?.[0];
        const meta = finalCand?.groundingMetadata || (lastChunkMeta as { webSearchQueries?: string[]; groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> } | null);
        if (meta && (meta.webSearchQueries?.length || meta.groundingChunks?.length)) {
          groundingMetadata = {
            searchQueries: meta.webSearchQueries || [],
            chunks: (meta.groundingChunks || []).map((c) => ({ uri: c.web?.uri, title: c.web?.title })).filter((c) => c.uri),
          };
        }
      } catch (error) {
        console.warn("grounding metadata read failed", error);
      }

      if (!answer.trim()) answer = "回答を生成できませんでした。";
      const ragasScore = computeLightweightRagas(text, answer, contexts);
      const assistantPayload: Record<string, unknown> = {
        role: "assistant",
        content: answer,
        citations,
        citationIds,
        usedWebSearch: wantWeb,
        usedCustomInstructions: usedCI,
        createdAt: Date.now(),
      };
      if (Object.keys(ragasScore).length > 0) assistantPayload.ragasScore = ragasScore;
      if (groundingMetadata) assistantPayload.groundingMetadata = groundingMetadata;
      await addDoc(collection(services.db, "conversations", cid, "messages"), assistantPayload);
      await updateDoc(doc(services.db, "conversations", cid), { updatedAt: Date.now(), title: text.slice(0, 32) });
      if (voiceEnabled) speak(answer);
      // 🪄 会話の初回応答完了時、Geminiでタイトルを自動生成（バックグラウンド・非同期）
      const convDocRef = doc(services.db, "conversations", cid);
      void (async () => {
        try {
          const convSnap = await getDoc(convDocRef);
          const data = convSnap.data();
          if (!data) return;
          if (data.autoTitled === true) return;
          const titlePrompt = `次のQ&Aから、日本語で12文字以内・体言止め・装飾記号や絵文字なしの簡潔なタイトルを1行だけ返してください。説明や前置きは不要。

Q: ${text.slice(0, 200)}
A: ${answer.slice(0, 400)}

タイトル:`;
          const tRes = await services.geminiModel.generateContent(titlePrompt);
          const raw = tRes.response.text().trim().replace(/^["「『]/, "").replace(/["」』]$/, "").split(/\n/)[0];
          const cleaned = raw.replace(/[#*_\`>\[\]]/g, "").slice(0, 24).trim();
          if (cleaned.length >= 2) {
            await updateDoc(convDocRef, { title: cleaned, autoTitled: true, updatedAt: Date.now() });
          }
        } catch (error) {
          console.warn("auto title failed", error);
        }
      })();
      // 💭 フォローアップ質問の自動生成（バックグラウンド・非同期）
      void (async () => {
        try {
          const followUps = await generateFollowUpQuestions(text, answer);
          if (followUps.length === 0 || !cid) return;
          const msgsRef = collection(services.db, "conversations", cid, "messages");
          const lastQ = query(msgsRef, orderBy("createdAt", "desc"), limit(1));
          const snap = await getDocs(lastQ);
          const last = snap.docs[0];
          if (last && (last.data().role as string) === "assistant") {
            await updateDoc(doc(services.db, "conversations", cid, "messages", last.id), { followUps });
          }
        } catch (error) {
          console.warn("follow-up gen failed", error);
        }
      })();
    } catch (error) {
      const isAbort =
        (error instanceof DOMException && error.name === "AbortError") ||
        (error instanceof Error && error.name === "AbortError");

      if (isAbort) {
        const stopped = answer.trim() ? `${answer}\n\n（生成を停止しました）` : "（生成を停止しました）";
        if (cid && answer.trim()) {
          await addDoc(collection(services.db, "conversations", cid, "messages"), {
            role: "assistant",
            content: stopped,
            citations,
            citationIds,
            createdAt: Date.now(),
          });
          await updateDoc(doc(services.db, "conversations", cid), { updatedAt: Date.now() });
        } else {
          setMessages((prev) => [...prev, { ...assistantLocal, content: stopped, citations, citationIds }]);
        }
        toast("生成を停止しました");
      } else {
        console.error(error);
        const message = error instanceof Error ? error.message : "不明なエラー";
        const errorMessage = `エラーが発生しました: ${message}\n\nFirebase設定、AI Logicの有効化、Firestoreルールを確認してください。`;
        setMessages((prev) => [...prev, { ...assistantLocal, content: errorMessage, citations, citationIds }]);
        toast.error("Gemini呼び出しに失敗しました");
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
      setStreamingMessage(null);
    }
  }

  async function setFeedback(message: ChatMessage, rating: FeedbackRating, comment?: string) {
    if (!user || !services || !conversationId) {
      toast.error("評価できません（ログイン or 会話未選択）");
      return;
    }
    try {
      const existing = feedbackByMessageId[message.id];
      const now = Date.now();
      const userQuery = (() => {
        const idx = messages.findIndex((m) => m.id === message.id);
        for (let i = idx - 1; i >= 0; i--) if (messages[i].role === "user") return messages[i].content;
        return "";
      })();
      if (existing) {
        const patch: Record<string, unknown> = {
          rating,
          comment: comment ?? existing.comment ?? "",
          status: rating === "down" ? "open" : "reviewed",
          updatedAt: now,
        };
        await updateDoc(doc(services.db, "feedback", existing.id), patch);
        toast.success(rating === "up" ? "👍 評価を更新しました" : "👎 改善キューを更新しました");
        return;
      }
      const payload: Record<string, unknown> = {
        userId: user.uid,
        conversationId,
        messageId: message.id,
        userQuery,
        assistantContent: message.content,
        rating,
        comment: comment || "",
        citations: message.citations || [],
        citationIds: message.citationIds || [],
        status: rating === "down" ? "open" : "reviewed",
        createdAt: now,
        updatedAt: now,
      };
      if (message.ragasScore && Object.keys(message.ragasScore).length > 0) {
        payload.ragasScore = message.ragasScore;
      }
      await addDoc(collection(services.db, "feedback"), payload);
      toast.success(rating === "up" ? "👍 評価ありがとう！" : "👎 改善キューに追加しました");
      void logUserAction(user.uid, rating === "up" ? "feedback_up" : "feedback_down", { conversationId, messageId: message.id });
    } catch (error) {
      console.error("setFeedback failed", error);
      const msg = error instanceof Error ? error.message : String(error);
      toast.error(`評価の保存に失敗しました: ${msg}`);
    }
  }

  async function updateFeedbackStatus(feedbackId: string, status: FeedbackStatus) {
    if (!services) return;
    await updateDoc(doc(services.db, "feedback", feedbackId), { status, updatedAt: Date.now() });
    toast.success(`ステータスを「${status}」に更新しました`);
  }

  async function promoteAnswerToKnowledge(message: ChatMessage) {
    if (!user || !services || !conversationId) return;
    if (!message.content.trim()) return;
    const title = prompt("ナレッジ名", `会話から昇格: ${message.content.slice(0, 24).replace(/\n/g, " ")}`);
    if (!title || !title.trim()) return;
    const now = Date.now();
    await addDoc(collection(services.db, "knowledge"), {
      title: title.trim(),
      body: message.content.trim(),
      sourceName: "promoted-answer",
      ownerId: user.uid,
      category: "会話から昇格",
      tags: ["promoted", "answer"],
      enabled: true,
      priority: 4,
      confidence: 4,
      referenceCount: 0,
      promotedFrom: { conversationId, messageId: message.id, createdAt: now },
      createdAt: now,
      updatedAt: now,
    });
    toast.success("回答をナレッジに昇格しました");
    void logUserAction(user.uid, "knowledge_promote", { context: { from: "answer" }, conversationId, messageId: message.id });
  }

  async function promoteFeedbackToKnowledge(feedback: FeedbackDoc): Promise<boolean> {
    if (!user || !services) return false;
    const title = prompt("ナレッジ名", `改善キューから: ${feedback.userQuery.slice(0, 24).replace(/\n/g, " ") || "会話"}`);
    if (!title || !title.trim()) return false;
    const now = Date.now();
    const body = feedback.comment && feedback.comment.trim()
      ? `【質問】\n${feedback.userQuery}\n\n【元の回答】\n${feedback.assistantContent}\n\n【改善メモ】\n${feedback.comment}`
      : `【質問】\n${feedback.userQuery}\n\n【回答】\n${feedback.assistantContent}`;
    await addDoc(collection(services.db, "knowledge"), {
      title: title.trim(),
      body,
      sourceName: "improve-queue",
      ownerId: user.uid,
      category: "改善キュー昇格",
      tags: ["improved", feedback.rating === "down" ? "fix" : "good"],
      enabled: true,
      priority: 4,
      confidence: 4,
      referenceCount: 0,
      promotedFrom: { conversationId: feedback.conversationId, messageId: feedback.messageId, createdAt: now },
      createdAt: now,
      updatedAt: now,
    });
    toast.success("改善キューからナレッジに昇格しました");
    return true;
  }

  async function regenerateLastAnswer() {
    if (loading || !services || !conversationId) return;
    let lastUserMessage: ChatMessage | null = null;
    let lastAssistantMessage: ChatMessage | null = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!lastAssistantMessage && m.role === "assistant") lastAssistantMessage = m;
      if (m.role === "user") { lastUserMessage = m; break; }
    }
    if (!lastUserMessage) {
      toast.error("再生成する質問が見つかりません");
      return;
    }
    if (lastAssistantMessage && lastAssistantMessage.id && !lastAssistantMessage.id.startsWith("local_") && !lastAssistantMessage.id.startsWith("stream")) {
      try {
        await deleteDoc(doc(services.db, "conversations", conversationId, "messages", lastAssistantMessage.id));
      } catch (error) {
        console.warn("regenerate: delete prev assistant failed", error);
      }
    }
    toast("🔄 再生成中...");
    if (user) void logUserAction(user.uid, "answer_regenerate", { conversationId, messageId: lastUserMessage.id });
    await sendMessage(lastUserMessage.content, { skipSaveUser: true, existingConversationId: conversationId });
  }

  function stopGeneration() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setStreamingMessage(null);
  }

  function speak(text: string) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/[#*_`>\[\]]/g, ""));
    utterance.lang = "ja-JP";
    utterance.rate = 1.05;
    window.speechSynthesis.speak(utterance);
  }

  function stopSpeak() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
  }

  function toggleListening() {
    if (typeof window === "undefined") return;
    const SpeechRecognition =
      (window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor }).SpeechRecognition ||
      (window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor }).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error("このブラウザは音声入力に未対応です（Chrome系で試してください）");
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = "ja-JP";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0].transcript).join("");
      setInput(transcript);
      toast.success("音声をテキスト化しました");
    };
    recognition.onerror = (event) => {
      toast.error(`音声認識エラー: ${event.error}`);
      setListening(false);
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  function startNewChat() {
    setConversationId(null);
    setMessages([]);
    setStreamingMessage(null);
    setShowSidebar(false);
    textareaRef.current?.focus();
  }

  async function renameConversation(conv: ConversationSummary) {
    if (!services) return;
    const next = prompt("会話タイトルを編集", conv.title);
    if (!next || !next.trim()) return;
    await updateDoc(doc(services.db, "conversations", conv.id), { title: next.trim(), updatedAt: Date.now() });
    toast.success("タイトルを更新しました");
  }

  async function deleteConversation(conv: ConversationSummary) {
    if (!services) return;
    if (!confirm(`「${conv.title}」を削除しますか？`)) return;
    const msgs = await getDocs(collection(services.db, "conversations", conv.id, "messages"));
    let batch = writeBatch(services.db);
    let count = 0;
    for (const m of msgs.docs) {
      batch.delete(m.ref);
      count++;
      if (count >= 450) {
        await batch.commit();
        batch = writeBatch(services.db);
        count = 0;
      }
    }
    if (count > 0) await batch.commit();
    await deleteDoc(doc(services.db, "conversations", conv.id));
    if (conversationId === conv.id) startNewChat();
    toast.success("会話を削除しました");
  }

  if (!isFirebaseConfigured) return <SetupNotice darkMode={darkMode} />;

  if (!authReady) {
    return (
      <main className="grid min-h-screen place-items-center bg-white text-neutral-700 dark:bg-neutral-950 dark:text-neutral-300">
        <Loader2 className="h-5 w-5 animate-spin" />
      </main>
    );
  }

  if (!user) return <LoginScreen onLogin={handleLogin} darkMode={darkMode} setDarkMode={setDarkMode} />;

  if (!allowed) {
    return (
      <main className="grid min-h-screen place-items-center bg-white p-6 dark:bg-neutral-950">
        <section className="max-w-md rounded-2xl border border-neutral-200 bg-white p-8 text-center shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
          <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-50">アクセスが許可されていません</h1>
          <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400">
            ログイン中: <span className="font-mono">{user.email}</span>
          </p>
          <button onClick={() => services && signOut(services.auth)} className="mt-6 rounded-full border border-neutral-300 px-5 py-2 text-sm font-medium transition hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800">
            別アカウントでログイン
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className={cn("flex h-screen", darkMode ? "dark bg-neutral-950 text-neutral-50" : "bg-white text-neutral-900")}>
      <aside className={cn("fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-neutral-200 bg-[#f7f7f8] transition-transform dark:border-neutral-800 dark:bg-neutral-900 md:static md:translate-x-0", showSidebar ? "translate-x-0" : "-translate-x-full")}>
        <div className="flex items-center justify-between px-3 py-3">
          <div className="flex items-center gap-2 px-2">
            <YKLogo size="sm" />
            <span className="text-sm font-semibold tracking-tight">YUK-bot</span>
          </div>
          <button onClick={startNewChat} className="grid h-8 w-8 place-items-center rounded-md text-neutral-600 transition hover:bg-sky-100 hover:text-sky-700 dark:text-neutral-300 dark:hover:bg-neutral-800" title="新しいチャット">
            <MessageSquarePlus className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-1.5 px-2">
          <button onClick={startNewChat} className="flex w-full items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-medium transition hover:bg-sky-50 hover:text-sky-700 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-800">
            <Plus className="h-4 w-4" />新しいチャット
          </button>
          <button onClick={() => { setHighlightedKnowledgeId(null); setShowKnowledge(true); setShowSidebar(false); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-neutral-800">
            <BookOpen className="h-4 w-4" />ナレッジ<span className="ml-auto rounded-full bg-sky-100 px-2 py-0.5 text-[11px] text-sky-700 dark:bg-sky-950 dark:text-sky-300">{knowledge.length}</span>
          </button>
          <button onClick={() => { setShowImproveQueue(true); setShowSidebar(false); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-neutral-800">
            <ClipboardList className="h-4 w-4" />改善キュー
            {(() => {
              const openCount = Object.values(feedbackByMessageId).filter((f) => f.status === "open").length;
              const total = Object.values(feedbackByMessageId).length;
              if (openCount > 0) return <span className="ml-auto rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white">{openCount}</span>;
              if (total > 0) return <span className="ml-auto rounded-full bg-neutral-200 px-2 py-0.5 text-[11px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">{total}</span>;
              return null;
            })()}
          </button>
          <button onClick={() => { setShowSettings(true); setShowSidebar(false); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-neutral-800">
            <Settings className="h-4 w-4" />ボット設定
          </button>
        </div>

        <div className="mt-4 px-4 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">履歴</div>
        <nav className="mt-1 flex-1 overflow-y-auto px-2 pb-3">
          {conversations.length === 0 ? (
            <p className="px-3 py-2 text-xs text-neutral-400">まだ会話はありません</p>
          ) : (
            conversations.map((conv) => (
              <div key={conv.id} className={cn("group relative flex items-center rounded-lg text-sm transition", conv.id === conversationId ? "bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200" : "text-neutral-700 hover:bg-neutral-200/60 dark:text-neutral-300 dark:hover:bg-neutral-800")}>
                <button onClick={() => { setConversationId(conv.id); setShowSidebar(false); }} className="min-w-0 flex-1 truncate px-3 py-2 text-left">
                  {conv.title || "新しい会話"}
                </button>
                <button onClick={() => renameConversation(conv)} className="hidden rounded-md p-1 text-neutral-500 hover:bg-white hover:text-sky-700 group-hover:block dark:hover:bg-neutral-700" title="タイトル編集"><Edit3 className="h-3.5 w-3.5" /></button>
                <button onClick={() => deleteConversation(conv)} className="mr-1 hidden rounded-md p-1 text-neutral-500 hover:bg-white hover:text-red-600 group-hover:block dark:hover:bg-neutral-700" title="削除"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            ))
          )}
        </nav>

        <div className="border-t border-neutral-200 p-3 dark:border-neutral-800">
          <div className="flex items-center gap-3">
            {user.photoURL ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.photoURL} alt="" className="h-8 w-8 rounded-full" />
            ) : <div className="grid h-8 w-8 place-items-center rounded-full bg-neutral-200 text-xs font-semibold dark:bg-neutral-800">{(user.displayName || user.email || "U").slice(0, 1).toUpperCase()}</div>}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{user.displayName || "ユーザー"}</p>
              <p className="truncate text-xs text-neutral-500">{user.email}</p>
            </div>
            <button onClick={async () => { const next = !darkMode; setDarkMode(next); await persistUserPrefs({ darkMode: next }); }} className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 transition hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-neutral-800" title="テーマ切替">
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button onClick={() => services && signOut(services.auth)} className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 transition hover:bg-neutral-200/70 dark:hover:bg-neutral-800" title="ログアウト"><LogOut className="h-4 w-4" /></button>
          </div>
        </div>
      </aside>

      {showSidebar && <button onClick={() => setShowSidebar(false)} className="fixed inset-0 z-30 bg-black/30 md:hidden" aria-label="サイドバーを閉じる" />}

      <section className="flex flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-800 md:hidden">
          <button onClick={() => setShowSidebar(true)} className="grid h-9 w-9 place-items-center rounded-md text-neutral-600 transition hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"><Pencil className="h-4 w-4" /></button>
          <h1 className="text-sm font-semibold">YUK-bot</h1>
          <button onClick={startNewChat} className="grid h-9 w-9 place-items-center rounded-md text-neutral-600 transition hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"><MessageSquarePlus className="h-4 w-4" /></button>
        </header>

        <header className="hidden items-center justify-between border-b border-neutral-200 px-6 py-3 dark:border-neutral-800 md:flex">
          <div className="flex items-center gap-2"><h1 className="text-sm font-semibold tracking-tight">YUK-bot</h1><span className="text-xs text-neutral-500">{process.env.NEXT_PUBLIC_GEMINI_MODEL || "gemini-2.5-flash"}</span></div>
          <div className="flex items-center gap-1">
            <button onClick={() => setVoiceEnabled((prev) => !prev)} className={cn("inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition", voiceEnabled ? "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/70 dark:text-sky-200" : "border-transparent bg-white text-neutral-600 hover:bg-neutral-100 dark:bg-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800")} title="回答を読み上げ">
              {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}読み上げ {voiceEnabled ? "ON" : "OFF"}
            </button>
            <button onClick={stopSpeak} className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 transition hover:bg-neutral-100 dark:hover:bg-neutral-800" title="読み上げ停止"><Square className="h-3.5 w-3.5" /></button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto">
          {displayMessages.length === 0 ? (
            <div className="flex h-full min-h-[60vh] flex-col items-center justify-center px-4 text-center">
              <YKLogo size="lg" />
              <h2 className="mt-6 text-2xl font-semibold tracking-tight">YUK-botに質問する</h2>
              <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">ナレッジ・会話履歴・設定を育てる専用特化チャットボットです。</p>
              {(() => {
                const suggestions = buildSuggestions(knowledge, 6);
                if (suggestions.length === 0) {
                  return (
                    <div className="mt-8 grid w-full max-w-2xl gap-2 sm:grid-cols-3">
                      {starterPrompts.map((prompt) => <button key={prompt} onClick={() => sendMessage(prompt)} className="rounded-2xl border border-neutral-200 bg-white px-4 py-3.5 text-left text-sm text-neutral-700 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-sky-950/40">{prompt}</button>)}
                    </div>
                  );
                }
                return (
                  <div className="mt-8 w-full max-w-2xl">
                    <p className="mb-3 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400"><Lightbulb className="h-3 w-3" />ナレッジから質問サジェスト</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {suggestions.map((sug, idx) => (
                        <button key={`${sug.question}-${idx}`} onClick={() => { if (user) void logUserAction(user.uid, "suggestion_click", { context: { question: sug.question, source: sug.sourceTitle } }); void sendMessage(sug.question); }} className="rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-left text-sm transition hover:border-sky-300 hover:bg-sky-50 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-900 dark:hover:bg-sky-950/40">
                          <p className="text-neutral-800 dark:text-neutral-100">{sug.question}</p>
                          <p className="mt-1 text-[10px] text-neutral-400">📚 {sug.sourceCategory} / {sug.sourceTitle.slice(0, 30)}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-6 sm:px-6">
{(() => {
                let lastAssistantId: string | null = null;
                for (let i = displayMessages.length - 1; i >= 0; i--) {
                  if (displayMessages[i].role === "assistant" && !(streamingMessage && displayMessages[i].id === streamingMessage.id)) {
                    lastAssistantId = displayMessages[i].id;
                    break;
                  }
                }
                return displayMessages.map((message) => (
                  <MessageRow
                    key={message.id}
                    message={message}
                    userPhoto={user.photoURL}
                    userName={user.displayName || user.email || "U"}
                    streaming={message.id === streamingMessage?.id && loading}
                    onPromote={promoteAnswerToKnowledge}
                    onOpenKnowledge={(id) => { setHighlightedKnowledgeId(id); setShowKnowledge(true); }}
                    feedback={feedbackByMessageId[message.id]}
                    onFeedback={setFeedback}
                    onRegenerate={regenerateLastAnswer}
                    isLastAssistant={message.id === lastAssistantId}
                    onFollowUp={(q) => { if (user) void logUserAction(user.uid, "follow_up_click", { context: { question: q }, conversationId: conversationId || undefined, messageId: message.id }); void sendMessage(q); }}
                    onCopyLog={() => { if (user) void logUserAction(user.uid, "answer_copy", { conversationId: conversationId || undefined, messageId: message.id }); }}
                  />
                ));
              })()}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        <div className="bg-white px-4 pb-4 pt-2 dark:bg-neutral-950 sm:px-6">
          <div className="mx-auto w-full max-w-3xl">
            {relevantKnowledge.length > 0 && <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500"><span className="font-medium">参考候補:</span>{relevantKnowledge.map((item) => <span key={item.id} className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-sky-700 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300">{item.title}</span>)}</div>}
            <div className="flex items-end gap-2 rounded-[28px] border border-neutral-200 bg-white px-3 py-2.5 shadow-[0_0_15px_rgba(0,0,0,0.05)] transition-shadow focus-within:border-sky-300 focus-within:shadow-[0_0_20px_rgba(14,165,233,0.12)] dark:border-neutral-800 dark:bg-neutral-900">
              <button onClick={toggleListening} className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full transition", listening ? "animate-pulse bg-red-500 text-white" : "text-neutral-500 hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-neutral-800")} title="音声入力"><Mic className="h-4 w-4" /></button>
              <button onClick={() => setOneShotWebSearch((v) => !v)} className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full transition", oneShotWebSearch ? "bg-emerald-500 text-white" : "text-neutral-500 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-neutral-800")} title={oneShotWebSearch ? "次の質問はネット検索を有効化（クリックでOFF）" : "次の質問だけネット検索を有効化"}><Globe className="h-4 w-4" /></button>
              <textarea ref={textareaRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); const force = oneShotWebSearch; setOneShotWebSearch(false); void sendMessage(input, force ? { forceWebSearch: true } : undefined); } }} placeholder="メッセージを送信..." rows={1} className="max-h-[200px] min-h-[36px] flex-1 resize-none border-0 bg-transparent px-1 py-2 text-[15px] leading-6 outline-none placeholder:text-neutral-400" />
              <button onClick={loading ? stopGeneration : () => { const force = oneShotWebSearch; setOneShotWebSearch(false); void sendMessage(input, force ? { forceWebSearch: true } : undefined); }} disabled={!loading && !input.trim()} className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full text-white transition active:scale-95 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400", loading ? "bg-red-500 hover:bg-red-600" : "bg-sky-500 hover:bg-sky-600")} title={loading ? "生成停止" : "送信"}>{loading ? <Square className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}</button>
            </div>
            <p className="mt-2 text-center text-[11px] text-neutral-400">YUK-botは間違えることがあります。重要な情報は確認してください。</p>
          </div>
        </div>
      </section>

      {showKnowledge && user && <KnowledgeModal user={user} knowledge={knowledge} botSettings={botSettings} highlightedKnowledgeId={highlightedKnowledgeId} onClose={() => setShowKnowledge(false)} />}
      {showSettings && user && <SettingsModal user={user} settings={botSettings} setSettings={setBotSettings} knowledgeCount={knowledge.length} conversationCount={conversations.length} onClose={() => setShowSettings(false)} />}
      {showImproveQueue && user && <ImproveQueueModal feedbackList={Object.values(feedbackByMessageId).sort((a, b) => b.createdAt - a.createdAt)} knowledge={knowledge} userActions={userActions} onDeleteKnowledge={async (id) => { try { await deleteDoc(doc(services!.db, "knowledge", id)); toast.success("削除しました"); } catch (e) { console.error(e); toast.error("削除に失敗"); } }} onClose={() => setShowImproveQueue(false)} onUpdateStatus={updateFeedbackStatus} onPromoteFeedback={async (fb) => { const ok = await promoteFeedbackToKnowledge(fb); if (ok) await updateFeedbackStatus(fb.id, "promoted"); }} onJump={(fb) => { setConversationId(fb.conversationId); setShowImproveQueue(false); }} />}
    </main>
  );
}

function MessageRow({ message, userPhoto, userName, streaming, onPromote, onOpenKnowledge, feedback, onFeedback, onRegenerate, isLastAssistant, onFollowUp, onCopyLog }: { message: ChatMessage; userPhoto: string | null | undefined; userName: string; streaming?: boolean; onPromote: (message: ChatMessage) => void; onOpenKnowledge: (id: string) => void; feedback?: FeedbackDoc; onFeedback: (message: ChatMessage, rating: FeedbackRating, comment?: string) => Promise<void>; onRegenerate?: () => void; isLastAssistant?: boolean; onFollowUp?: (question: string) => void; onCopyLog?: () => void }) {
  const isUser = message.role === "user";
  const citationLinks = (message.citations || []).map((title, index) => ({ title, id: message.citationIds?.[index] }));
  const ragasSummary = summarizeScore(message.ragasScore);
  const ragasAvg = averageScore(message.ragasScore);
  const [copied, setCopied] = useState(false);
  function handleDown() {
    const comment = window.prompt("何が惜しかった？（任意・改善キューに保存します）", feedback?.comment || "");
    if (comment === null) return;
    void onFeedback(message, "down", comment);
  }
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      toast.success("📋 コピーしました");
      if (onCopyLog) onCopyLog();
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("コピーに失敗しました");
    }
  }
  return (
    <div className="flex gap-4 border-b border-neutral-100 py-6 last:border-b-0 dark:border-neutral-900">
      <Avatar role={message.role} userPhoto={userPhoto} userName={userName} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{isUser ? "あなた" : "YUK-bot"}</p>
        {!isUser && (
          <div className="mt-1 mb-2 flex flex-wrap items-center gap-1.5">
            {message.citations && message.citations.length > 0 && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-700 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300">
                <BookOpen className="h-3 w-3" />
                <span>📚 ナレッジから回答</span>
              </div>
            )}
            {message.usedWebSearch && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
                <Globe className="h-3 w-3" />
                <span>🌐 ネット検索を参照</span>
              </div>
            )}
            {message.usedCustomInstructions && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-purple-200 bg-purple-50 px-2.5 py-1 text-[11px] font-medium text-purple-700 dark:border-purple-900 dark:bg-purple-950/50 dark:text-purple-300">
                <UserCog className="h-3 w-3" />
                <span>👤 プロファイル適用</span>
              </div>
            )}
          </div>
        )}
        <div className="mt-1">
          {isUser ? <p className="whitespace-pre-wrap text-[15px] leading-7">{message.content}</p> : <div className="markdown-body dark:text-neutral-100"><ReactMarkdown>{message.content || (streaming ? " " : "")}</ReactMarkdown>{streaming && <span className="cursor-blink bg-sky-500" />}</div>}
        </div>
        {!isUser && message.citations && message.citations.length > 0 && (
          <div className="mt-3 border-t border-sky-100 pt-2 dark:border-sky-950/60">
            <p className="mb-1.5 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">参照したナレッジ</p>
            <div className="flex flex-wrap gap-1.5">
              {citationLinks.map((citation) => (
                citation.id ? (
                  <button key={`${citation.id}-${citation.title}`} type="button" onClick={() => onOpenKnowledge(citation.id!)} className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-700 transition hover:border-sky-300 hover:bg-sky-100 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-950">
                    <BookOpen className="h-3 w-3" />{citation.title}
                    <span className="text-[10px] opacity-70">開く</span>
                  </button>
                ) : (
                  <span key={citation.title} className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-700 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300">
                    <BookOpen className="h-3 w-3" />{citation.title}
                  </span>
                )
              ))}
            </div>
          </div>
        )}
        {!isUser && message.groundingMetadata && message.groundingMetadata.chunks && message.groundingMetadata.chunks.length > 0 && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 dark:border-emerald-900 dark:bg-emerald-950/20">
            <p className="mb-2 inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300"><Globe className="h-3 w-3" />🌐 参照したWebソース</p>
            <div className="space-y-1">
              {message.groundingMetadata.chunks.slice(0, 5).map((c, idx) => (
                c.uri && (
                  <a key={`${c.uri}-${idx}`} href={c.uri} target="_blank" rel="noopener noreferrer" className="block rounded-md border border-emerald-200 bg-white px-2.5 py-1.5 text-[11px] text-emerald-800 transition hover:border-emerald-400 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-neutral-900 dark:text-emerald-200 dark:hover:bg-emerald-950/60" title={c.uri}>
                    🔗 {c.title || new URL(c.uri).hostname}
                  </a>
                )
              ))}
            </div>
            {message.groundingMetadata.searchQueries && message.groundingMetadata.searchQueries.length > 0 && (
              <p className="mt-2 text-[10px] text-emerald-700/70 dark:text-emerald-400/70">検索ワード: {message.groundingMetadata.searchQueries.join(" / ")}</p>
            )}
          </div>
        )}
        {!isUser && !streaming && message.content.trim() && !message.id.startsWith("local_") && !message.id.startsWith("stream") && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              onClick={() => void onFeedback(message, "up")}
              className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition", feedback?.rating === "up" ? "border-sky-300 bg-sky-100 text-sky-700 dark:border-sky-700 dark:bg-sky-900/60 dark:text-sky-200" : "border-neutral-200 bg-white text-neutral-500 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-sky-950/40")}
              title="良い回答"
            >
              <ThumbsUp className="h-3 w-3" />{feedback?.rating === "up" ? "良かった" : "Good"}
            </button>
            <button
              onClick={handleDown}
              className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition", feedback?.rating === "down" ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300" : "border-neutral-200 bg-white text-neutral-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-red-950/40")}
              title="改善キューに追加"
            >
              <ThumbsDown className="h-3 w-3" />{feedback?.rating === "down" ? "改善要" : "Bad"}
            </button>
            {ragasSummary && (
              <span className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-[10px] text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400" title={ragasSummary}>
                <Gauge className="h-3 w-3" />品質{ragasAvg !== null ? ` ${(ragasAvg * 100).toFixed(0)}%` : ""}
              </span>
            )}
            <button
              onClick={() => onPromote(message)}
              className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-white px-3 py-1 text-[11px] font-medium text-sky-700 transition hover:bg-sky-50 dark:border-sky-900 dark:bg-neutral-900 dark:text-sky-300 dark:hover:bg-sky-950/40"
              title="この回答をナレッジとして保存"
            >
              💎 ナレッジに昇格
            </button>
            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-500 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-sky-950/40"
              title="回答をコピー"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}{copied ? "コピー済" : "コピー"}
            </button>
            {isLastAssistant && onRegenerate && (
              <button
                onClick={onRegenerate}
                className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-500 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-sky-950/40"
                title="もう一度生成"
              >
                <RotateCw className="h-3 w-3" />再生成
              </button>
            )}
          </div>
        )}
        {!isUser && !streaming && message.followUps && message.followUps.length > 0 && onFollowUp && (
          <div className="mt-4 rounded-xl border border-sky-100 bg-sky-50/50 p-3 dark:border-sky-950/60 dark:bg-sky-950/20">
            <p className="mb-2 inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-300"><HelpCircle className="h-3 w-3" />💭 次はこれ聞いてみる？</p>
            <div className="flex flex-wrap gap-1.5">
              {message.followUps.map((q, idx) => (
                <button key={`${q}-${idx}`} onClick={() => onFollowUp(q)} className="rounded-full border border-sky-200 bg-white px-3 py-1.5 text-[11px] text-sky-700 transition hover:border-sky-400 hover:bg-sky-100 hover:shadow-sm dark:border-sky-900 dark:bg-neutral-900 dark:text-sky-300 dark:hover:bg-sky-950/60">{q}</button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Avatar({ role, userPhoto, userName }: { role: "user" | "assistant"; userPhoto?: string | null; userName?: string }) {
  if (role === "user") {
    if (userPhoto) return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={userPhoto} alt="" className="h-8 w-8 rounded-full" />
    );
    return <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-neutral-200 text-xs font-semibold text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">{(userName || "U").slice(0, 1).toUpperCase()}</div>;
  }
  return <YKLogo />;
}

async function extractPdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.mjs", import.meta.url).toString();
  const data = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data } as any).promise;
  const pages: string[] = [];
  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    const text = content.items.map((item: any) => item.str || "").join(" ");
    pages.push(`--- p.${pageNo} ---\n${text}`);
  }
  return pages.join("\n\n");
}

function KnowledgeModal({ user, knowledge, botSettings, highlightedKnowledgeId, onClose }: { user: User; knowledge: KnowledgeItem[]; botSettings: BotSettings; highlightedKnowledgeId: string | null; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("未分類");
  const [tagsText, setTagsText] = useState("");
  const [priority, setPriority] = useState(3);
  const [confidence, setConfidence] = useState(3);
  const [enabled, setEnabled] = useState(true);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [saving, setSaving] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [aiChunking, setAiChunking] = useState(false);
  const [aiDrafts, setAiDrafts] = useState<AiChunkDraft[] | null>(null);
  const [autoAiChunk, setAutoAiChunk] = useState(true);
  const highlightedItem = useMemo(() => knowledge.find((item) => item.id === highlightedKnowledgeId) || null, [knowledge, highlightedKnowledgeId]);

  const categories = useMemo(() => {
    const values = new Set(knowledge.map((item) => item.category || "未分類"));
    return ["all", ...Array.from(values).sort()];
  }, [knowledge]);

  const filteredKnowledge = useMemo(() => {
    const q = search.trim().toLowerCase();
    return knowledge.filter((item) => {
      const categoryOk = categoryFilter === "all" || (item.category || "未分類") === categoryFilter;
      const text = `${item.title}\n${item.body}\n${item.category || ""}\n${(item.tags || []).join(" ")}`.toLowerCase();
      return categoryOk && (!q || text.includes(q));
    });
  }, [knowledge, search, categoryFilter]);

  function parsedTags(): string[] {
    return tagsText
      .split(/[,、\s]+/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 12);
  }

  async function saveCustom(titleText = title, bodyText = body, sourceName = "manual") {
    if (!titleText.trim() || !bodyText.trim()) {
      toast.error("タイトルと本文を入力してください");
      return;
    }
    // 重複検出（manualのみ・自動分割やAIチャンクは抑制）
    if (sourceName === "manual") {
      const similar = findSimilarKnowledge({ title: titleText, body: bodyText }, knowledge, 0.5);
      if (similar.length > 0) {
        const top = similar[0];
        const pct = Math.round(top.similarity * 100);
        const proceed = window.confirm(`⚠️ 似たナレッジが${similar.length}件あります\n\n最も類似度が高いもの: ${pct}% 一致\n「${top.item.title}」\n\nそのまま登録しますか？\n（キャンセル: 中止 / OK: 重複承知で登録）`);
        if (!proceed) {
          toast("登録を中止しました。既存ナレッジを確認してください。");
          return;
        }
      }
    }
    setSaving(true);
    try {
      const { db } = getFirebaseServices();
      const chunks = chunkText(bodyText, botSettings.chunkSize);
      const groupId = uid("kg");
      const now = Date.now();
      const base = {
        sourceName,
        ownerId: user.uid,
        groupId,
        category: category.trim() || "未分類",
        tags: parsedTags(),
        enabled,
        priority,
        confidence,
        referenceCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      for (let i = 0; i < chunks.length; i++) {
        await addDoc(collection(db, "knowledge"), {
          ...base,
          title: chunks.length > 1 ? `${titleText.trim()} #${i + 1}` : titleText.trim(),
          body: chunks[i],
          partIndex: i + 1,
          partCount: chunks.length,
        });
      }
      setTitle("");
      setBody("");
      toast.success(`ナレッジを${chunks.length}件のチャンクで登録しました`);
    } catch (error) {
      console.error(error);
      toast.error("ナレッジ登録に失敗しました");
    } finally {
      setSaving(false);
    }
  }

  async function importFile(file: File) {
    setExtracting(true);
    try {
      let text = "";
      let defaultTitle = "";
      if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
        text = await extractPdfText(file);
        defaultTitle = file.name.replace(/\.pdf$/i, "");
      } else {
        text = await file.text();
        defaultTitle = file.name.replace(/\.(txt|md|markdown)$/i, "");
      }
      if (autoAiChunk && text.length >= 50) {
        setTitle(defaultTitle);
        setBody(text.slice(0, 50000));
        toast.success("✨ AIに自動分割を任せます...");
        setExtracting(false);
        await runAiChunkingWithText(text);
        return;
      }
      if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
        await saveCustom(defaultTitle, text, file.name);
      } else {
        setTitle(defaultTitle);
        setBody(text.slice(0, 50000));
        toast.success("ファイル内容を読み込みました。確認して登録してください。");
      }
    } catch (error) {
      console.error(error);
      toast.error("ファイル読み込みに失敗しました");
    } finally {
      setExtracting(false);
    }
  }

  async function runAiChunkingWithText(rawText: string) {
    setAiChunking(true);
    try {
      const existingCategories = Array.from(new Set(knowledge.map((k) => k.category || "未分類"))).filter((c) => c !== "all").slice(0, 30);
      const drafts = await generateAiChunks(rawText, existingCategories);
      if (drafts.length === 0) {
        toast.error("AIがチャンクを生成できませんでした");
        return;
      }
      setAiDrafts(drafts);
      toast.success(`✨ AIが${drafts.length}件のチャンクを生成しました`);
    } catch (error) {
      console.error("auto AI chunking failed", error);
      const msg = error instanceof Error ? error.message : String(error);
      toast.error(`AIチャンク化に失敗: ${msg.slice(0, 100)}`);
    } finally {
      setAiChunking(false);
    }
  }

  async function runAiChunking() {
    const sourceText = body.trim();
    if (!sourceText || sourceText.length < 50) {
      toast.error("AIにお任せするには、本文に50文字以上のテキストを入れてください");
      return;
    }
    setAiChunking(true);
    try {
      const existingCategories = Array.from(new Set(knowledge.map((k) => k.category || "未分類"))).filter((c) => c !== "all").slice(0, 30);
      const drafts = await generateAiChunks(sourceText, existingCategories);
      if (drafts.length === 0) {
        toast.error("AIがチャンクを生成できませんでした。テキストを変えて再試行してください。");
        return;
      }
      setAiDrafts(drafts);
      toast.success(`✨ AIが${drafts.length}件のチャンクを生成しました。プレビューを確認してください`);
    } catch (error) {
      console.error("AI chunking failed", error);
      const msg = error instanceof Error ? error.message : String(error);
      toast.error(`AIチャンク化に失敗: ${msg.slice(0, 100)}`);
    } finally {
      setAiChunking(false);
    }
  }

  async function saveAiDrafts(drafts: AiChunkDraft[]) {
    setSaving(true);
    try {
      const { db } = getFirebaseServices();
      const groupId = uid("aig");
      const now = Date.now();
      let count = 0;
      for (const draft of drafts) {
        await addDoc(collection(db, "knowledge"), {
          title: draft.title,
          body: draft.body,
          sourceName: "ai-chunked",
          ownerId: user.uid,
          groupId,
          category: draft.category,
          tags: draft.tags,
          enabled: true,
          priority: draft.priority,
          confidence: draft.confidence,
          referenceCount: 0,
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
      toast.success(`✨ ${count}件のAIチャンクを登録しました`);
      setAiDrafts(null);
      setBody("");
      setTitle("");
    } catch (error) {
      console.error("save AI drafts failed", error);
      toast.error("AIチャンクの保存に失敗しました");
    } finally {
      setSaving(false);
    }
  }

  async function updateKnowledgeMeta(item: KnowledgeItem, patch: Partial<KnowledgeItem>) {
    const { db } = getFirebaseServices();
    await updateDoc(doc(db, "knowledge", item.id), { ...patch, updatedAt: Date.now() });
  }

  async function editQuality(item: KnowledgeItem) {
    const nextCategory = prompt("カテゴリ", item.category || "未分類");
    if (nextCategory === null) return;
    const nextTags = prompt("タグ（カンマ/スペース区切り）", (item.tags || []).join(", "));
    if (nextTags === null) return;
    const nextPriority = Number(prompt("優先度 1〜5", String(item.priority ?? 3)) || item.priority || 3);
    const nextConfidence = Number(prompt("信頼度 1〜5", String(item.confidence ?? 3)) || item.confidence || 3);
    await updateKnowledgeMeta(item, {
      category: nextCategory.trim() || "未分類",
      tags: nextTags.split(/[,、\s]+/).map((tag) => tag.trim()).filter(Boolean),
      priority: Math.max(1, Math.min(5, nextPriority)),
      confidence: Math.max(1, Math.min(5, nextConfidence)),
    });
    toast.success("品質メタデータを更新しました");
  }

  async function remove(item: KnowledgeItem) {
    if (!confirm(`「${item.title}」を削除しますか？`)) return;
    try {
      const { db } = getFirebaseServices();
      await deleteDoc(doc(db, "knowledge", item.id));
      toast.success("削除しました");
    } catch (error) {
      console.error(error);
      toast.error("削除に失敗しました");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
          <div>
            <h2 className="text-sm font-semibold">ナレッジ管理</h2>
            <p className="mt-0.5 text-xs text-neutral-500">品質メタデータ・検索・参照回数で、YUK-botを育てます。</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-neutral-500 transition hover:bg-neutral-100 dark:hover:bg-neutral-800"><X className="h-4 w-4" /></button>
        </div>

        <div className="grid flex-1 gap-0 overflow-hidden lg:grid-cols-[minmax(0,1fr)_430px]">
          <div className="flex flex-col gap-3 overflow-y-auto p-5">
            <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-xs leading-5 text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
              <p className="font-semibold">育てる流れ</p>
              <p className="mt-1">① PDF/テキスト投入 → ② タグ/信頼度を整える → ③ 回答で参照される → ④ 良い回答は「回答をナレッジに昇格」で蓄積。</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="タイトル（例: 校内案内 / FAQ）" className="rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-400 dark:border-neutral-700" />
              <input value={category} onChange={(event) => setCategory(event.target.value)} placeholder="カテゴリ（例: 学校 / 仕事 / 健康）" className="rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-400 dark:border-neutral-700" />
            </div>
            <input value={tagsText} onChange={(event) => setTagsText(event.target.value)} placeholder="タグ（例: FAQ 重要 受付）" className="rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-400 dark:border-neutral-700" />
            <textarea value={body} onChange={(event) => setBody(event.target.value)} placeholder="ここに本文を貼り付け..." className="min-h-[240px] flex-1 rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm leading-6 outline-none focus:border-sky-400 dark:border-neutral-700" />
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">優先度 {priority}/5<input type="range" min={1} max={5} value={priority} onChange={(e) => setPriority(Number(e.target.value))} className="mt-2 w-full accent-sky-500" /></label>
              <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">信頼度 {confidence}/5<input type="range" min={1} max={5} value={confidence} onChange={(e) => setConfidence(Number(e.target.value))} className="mt-2 w-full accent-sky-500" /></label>
              <label className="flex items-center gap-2 text-xs font-medium text-neutral-600 dark:text-neutral-400"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-sky-500" /> RAGで有効にする</label>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-700 transition hover:bg-sky-100 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300"><FileUp className="h-3.5 w-3.5" />PDF / txt / md<input type="file" accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); event.currentTarget.value = ""; }} /></label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-neutral-600 transition hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300" title="アップロード時に自動でAI意味分割"><input type="checkbox" checked={autoAiChunk} onChange={(e) => setAutoAiChunk(e.target.checked)} className="accent-sky-500" />✨自動分割</label>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={runAiChunking} disabled={aiChunking || saving || extracting} className="inline-flex items-center gap-1.5 rounded-full border border-sky-300 bg-gradient-to-r from-sky-50 to-cyan-50 px-4 py-1.5 text-xs font-semibold text-sky-700 transition hover:from-sky-100 hover:to-cyan-100 disabled:opacity-50 dark:border-sky-700 dark:from-sky-950/60 dark:to-cyan-950/60 dark:text-sky-200">{aiChunking ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}✨ AIにお任せ</button>
                <button onClick={() => saveCustom()} disabled={saving || extracting || aiChunking} className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50">{(saving || extracting) && <Loader2 className="h-3 w-3 animate-spin" />}登録する</button>
              </div>
            </div>
          </div>

          <aside className="border-l border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-950/50">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">登録済み {filteredKnowledge.length}/{knowledge.length}件</p>
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-800 dark:bg-neutral-900">
                {categories.map((cat) => <option key={cat} value={cat}>{cat === "all" ? "全カテゴリ" : cat}</option>)}
              </select>
            </div>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ナレッジを検索..." className="mt-3 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs outline-none focus:border-sky-400 dark:border-neutral-800 dark:bg-neutral-900" />
            {highlightedItem && (
              <div className="mt-3 rounded-xl border border-sky-300 bg-sky-50 p-3 text-xs text-sky-950 shadow-sm dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-100">
                <p className="font-semibold">📚 今回参照したナレッジ</p>
                <p className="mt-1 line-clamp-2 font-medium">{highlightedItem.title}</p>
                <p className="mt-1 text-[10px] opacity-75">カテゴリ: {highlightedItem.category || "未分類"} / 参照 {highlightedItem.referenceCount ?? 0}</p>
                <p className="mt-2 line-clamp-5 leading-5 opacity-90">{highlightedItem.body}</p>
              </div>
            )}
            <div className="mt-3 max-h-[63vh] space-y-2 overflow-y-auto pr-1">
              {filteredKnowledge.length === 0 ? <p className="text-xs text-neutral-500">該当するナレッジがありません</p> : filteredKnowledge.map((item) => (
                <div key={item.id} className={cn("rounded-lg border bg-white p-3 text-xs dark:bg-neutral-900", item.enabled === false ? "border-neutral-200 opacity-50 dark:border-neutral-800" : "border-neutral-200 dark:border-neutral-800", highlightedKnowledgeId === item.id && "border-sky-300 ring-2 ring-sky-200 dark:border-sky-700 dark:ring-sky-900")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="line-clamp-1 font-semibold">{item.title}{highlightedKnowledgeId === item.id && <span className="ml-1 rounded-full bg-sky-100 px-1.5 py-0.5 text-[9px] text-sky-700 dark:bg-sky-950 dark:text-sky-300">参照元</span>}</p><p className="mt-1 text-[10px] text-neutral-400">{new Date(item.updatedAt).toLocaleString("ja-JP")}</p></div>
                    <div className="flex shrink-0 gap-1"><button onClick={() => editQuality(item)} className="rounded-md p-1 text-neutral-400 transition hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-sky-950/40"><Edit3 className="h-3.5 w-3.5" /></button><button onClick={() => remove(item)} className="rounded-md p-1 text-neutral-400 transition hover:bg-red-50 hover:text-red-500"><Trash2 className="h-3.5 w-3.5" /></button></div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1"><span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] dark:bg-neutral-800">{item.category || "未分類"}</span>{(item.tags || []).slice(0, 4).map((tag) => <span key={tag} className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">#{tag}</span>)}</div>
                  <div className="mt-2 grid grid-cols-4 gap-1 text-[10px] text-neutral-500"><span>優先 {item.priority ?? 3}</span><span>信頼 {item.confidence ?? 3}</span><span>参照 {item.referenceCount ?? 0}</span><button onClick={() => updateKnowledgeMeta(item, { enabled: item.enabled === false })} className={cn("rounded px-1 py-0.5", item.enabled === false ? "bg-neutral-200 text-neutral-600" : "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300")}>{item.enabled === false ? "無効" : "有効"}</button></div>
                  <p className="mt-2 line-clamp-3 text-neutral-600 dark:text-neutral-400">{item.body}</p>
                </div>
              ))}
            </div>
          </aside>
        </div>
        {aiDrafts && (
          <AiChunkPreviewModal drafts={aiDrafts} onCancel={() => setAiDrafts(null)} onConfirm={(edited) => void saveAiDrafts(edited)} saving={saving} />
        )}
      </div>
    </div>
  );
}

function AiChunkPreviewModal({ drafts, onCancel, onConfirm, saving }: { drafts: AiChunkDraft[]; onCancel: () => void; onConfirm: (drafts: AiChunkDraft[]) => void; saving: boolean }) {
  const [edited, setEdited] = useState<AiChunkDraft[]>(drafts);
  function patch(idx: number, p: Partial<AiChunkDraft>) {
    setEdited((prev) => prev.map((d, i) => (i === idx ? { ...d, ...p } : d)));
  }
  function remove(idx: number) {
    setEdited((prev) => prev.filter((_, i) => i !== idx));
  }
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
          <div>
            <h3 className="text-sm font-semibold">✨ AI生成チャンクのプレビュー</h3>
            <p className="mt-0.5 text-xs text-neutral-500">編集・削除して、まとめて登録します（{edited.length}件）。</p>
          </div>
          <button onClick={onCancel} className="rounded-md p-1.5 text-neutral-500 transition hover:bg-neutral-100 dark:hover:bg-neutral-800"><X className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {edited.length === 0 ? (
            <p className="py-10 text-center text-xs text-neutral-500">全て削除されました。キャンセルしてやり直してください。</p>
          ) : (
            edited.map((draft, idx) => (
              <div key={idx} className="rounded-xl border border-neutral-200 bg-white p-4 text-xs dark:border-neutral-800 dark:bg-neutral-900">
                <div className="flex items-start gap-2">
                  <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-900 dark:text-sky-200">#{idx + 1}</span>
                  <input value={draft.title} onChange={(e) => patch(idx, { title: e.target.value })} className="flex-1 rounded-md border border-neutral-200 bg-transparent px-2 py-1 text-[12px] font-semibold outline-none focus:border-sky-400 dark:border-neutral-700" />
                  <button onClick={() => remove(idx)} className="rounded-md p-1 text-neutral-400 transition hover:bg-red-50 hover:text-red-500" title="削除"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <input value={draft.category} onChange={(e) => patch(idx, { category: e.target.value })} placeholder="カテゴリ" className="rounded-md border border-neutral-200 bg-transparent px-2 py-1 text-[11px] outline-none focus:border-sky-400 dark:border-neutral-700" />
                  <input value={draft.tags.join(", ")} onChange={(e) => patch(idx, { tags: e.target.value.split(/[,、\s]+/).map((t) => t.trim()).filter(Boolean) })} placeholder="タグ" className="rounded-md border border-neutral-200 bg-transparent px-2 py-1 text-[11px] outline-none focus:border-sky-400 dark:border-neutral-700" />
                  <div className="flex items-center gap-2 text-[11px]">
                    <label className="flex-1">優先{draft.priority}<input type="range" min={1} max={5} value={draft.priority} onChange={(e) => patch(idx, { priority: Number(e.target.value) })} className="ml-1 w-full accent-sky-500" /></label>
                    <label className="flex-1">信頼{draft.confidence}<input type="range" min={1} max={5} value={draft.confidence} onChange={(e) => patch(idx, { confidence: Number(e.target.value) })} className="ml-1 w-full accent-sky-500" /></label>
                  </div>
                </div>
                {draft.summary && <p className="mt-2 rounded-md bg-neutral-50 px-2 py-1.5 text-[10px] text-neutral-600 dark:bg-neutral-950/60 dark:text-neutral-400">📝 {draft.summary}</p>}
                <textarea value={draft.body} onChange={(e) => patch(idx, { body: e.target.value })} className="mt-2 min-h-[100px] w-full rounded-md border border-neutral-200 bg-transparent px-2 py-1.5 text-[11px] leading-5 outline-none focus:border-sky-400 dark:border-neutral-700" />
              </div>
            ))
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-neutral-200 px-5 py-3 dark:border-neutral-800">
          <button onClick={onCancel} className="rounded-full px-4 py-2 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800">キャンセル</button>
          <button onClick={() => onConfirm(edited)} disabled={saving || edited.length === 0} className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-5 py-2 text-xs font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50">{saving && <Loader2 className="h-3 w-3 animate-spin" />}{edited.length}件を一括登録</button>
        </div>
      </div>
    </div>
  );
}

function SettingsModal({ user, settings, setSettings, knowledgeCount, conversationCount, onClose }: { user: User; settings: BotSettings; setSettings: (settings: BotSettings) => void; knowledgeCount: number; conversationCount: number; onClose: () => void }) {
  const [draft, setDraft] = useState<BotSettings>(settings);
  async function save() {
    const { db } = getFirebaseServices();
    setSettings(draft);
    await setDoc(doc(db, "users", user.uid), { botSettings: draft, updatedAt: Date.now() }, { merge: true });
    toast.success("ボット設定を保存しました");
    onClose();
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-3xl overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3 dark:border-neutral-800"><h2 className="text-sm font-semibold">専用特化ボット設定</h2><button onClick={onClose} className="rounded-md p-1.5 text-neutral-500 transition hover:bg-neutral-100 dark:hover:bg-neutral-800"><X className="h-4 w-4" /></button></div>
        <div className="grid gap-5 p-5 md:grid-cols-[1fr_260px]">
          <div className="space-y-4">
            <div>
              <p className="text-sm font-medium">人格プリセット</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {(Object.entries(PERSONA_PRESETS) as [PersonaKey, typeof PERSONA_PRESETS[PersonaKey]][]).map(([key, preset]) => {
                  const active = draft.botPurpose === preset.botPurpose;
                  return (
                    <button key={key} type="button" onClick={() => setDraft({ ...draft, botPurpose: preset.botPurpose, answerStyle: preset.answerStyle })} className={cn("rounded-xl border p-3 text-left text-xs transition", active ? "border-sky-400 bg-sky-50 dark:border-sky-600 dark:bg-sky-950/60" : "border-neutral-200 bg-white hover:border-sky-200 hover:bg-sky-50/50 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:bg-sky-950/30")}>
                      <p className="font-semibold">{preset.label}</p>
                      <p className="mt-1 text-[10px] leading-4 text-neutral-500 dark:text-neutral-400">{preset.description}</p>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[10px] text-neutral-400">クリックすると下のテキスト欄も自動更新されます。さらに編集してカスタマイズ可能。</p>
            </div>
            <label className="block text-sm font-medium">ボットの目的<textarea value={draft.botPurpose} onChange={(e) => setDraft({ ...draft, botPurpose: e.target.value })} className="mt-2 min-h-24 w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm leading-6 dark:border-neutral-700" /></label>
            <label className="block text-sm font-medium">回答スタイル<textarea value={draft.answerStyle} onChange={(e) => setDraft({ ...draft, answerStyle: e.target.value })} className="mt-2 min-h-20 w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm leading-6 dark:border-neutral-700" /></label>

            <div className="rounded-2xl border border-purple-200 bg-purple-50/50 p-4 dark:border-purple-900 dark:bg-purple-950/20">
              <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-purple-700 dark:text-purple-300"><UserCog className="h-3.5 w-3.5" />✍️ カスタムインストラクション</p>
              <p className="mt-1 text-[11px] text-neutral-500">全会話に必ず適用される個人プロファイル。GPT/Claude の Custom Instructions 相当。</p>
              <label className="mt-3 block text-xs font-medium text-neutral-700 dark:text-neutral-300">About You（あなたについて）
                <textarea value={draft.customInstructions.aboutYou || ""} onChange={(e) => setDraft({ ...draft, customInstructions: { ...draft.customInstructions, aboutYou: e.target.value } })} placeholder="例: 名前=ユキ / 仕事=AI/Webエンジニア / 趣味=ジョギング、料理 / 家族=妻と子供2人" className="mt-1 min-h-16 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs leading-5 dark:border-neutral-700 dark:bg-neutral-900" />
              </label>
              <label className="mt-2 block text-xs font-medium text-neutral-700 dark:text-neutral-300">Response Preferences（回答の好み）
                <textarea value={draft.customInstructions.preferences || ""} onChange={(e) => setDraft({ ...draft, customInstructions: { ...draft.customInstructions, preferences: e.target.value } })} placeholder="例: 日本語・絵文字あり / 表や箇条書き多め / コードはTypeScript優先 / 段階的に説明" className="mt-1 min-h-16 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs leading-5 dark:border-neutral-700 dark:bg-neutral-900" />
              </label>
              <label className="mt-2 block text-xs font-medium text-neutral-700 dark:text-neutral-300">NG事項
                <textarea value={draft.customInstructions.ngList || ""} onChange={(e) => setDraft({ ...draft, customInstructions: { ...draft.customInstructions, ngList: e.target.value } })} placeholder="例: 『私はAIです』と言わない / 過度な前置きしない" className="mt-1 min-h-12 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs leading-5 dark:border-neutral-700 dark:bg-neutral-900" />
              </label>
            </div>

            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
              <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300"><Globe className="h-3.5 w-3.5" />🌐 ネット検索 (Grounding)</p>
              <p className="mt-1 text-[11px] text-neutral-500">Google検索で最新情報を取得。回答にソースURL付き引用が自動表示されます。</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {(["auto", "always", "never"] as const).map((mode) => {
                  const labels = { auto: "🤖 自動判定", always: "✅ 常にON", never: "🚫 OFF" };
                  const descs = { auto: "「今日/最新/天気」等を検出して自動有効", always: "毎回ネット検索を使用", never: "ネット検索しない" };
                  const active = draft.webSearchPreference === mode;
                  return (
                    <button key={mode} type="button" onClick={() => setDraft({ ...draft, webSearchPreference: mode })} className={cn("rounded-xl border p-3 text-left text-xs transition", active ? "border-emerald-400 bg-emerald-100 dark:border-emerald-600 dark:bg-emerald-900/40" : "border-neutral-200 bg-white hover:border-emerald-200 hover:bg-emerald-50/50 dark:border-neutral-800 dark:bg-neutral-900")}>
                      <p className="font-semibold">{labels[mode]}</p>
                      <p className="mt-1 text-[10px] leading-4 text-neutral-500 dark:text-neutral-400">{descs[mode]}</p>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[10px] text-neutral-400">💡 入力欄の 🌐 ボタンで「次の質問だけON」も可能</p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm font-medium">RAG件数<input type="number" min={1} max={10} value={draft.retrievalLimit} onChange={(e) => setDraft({ ...draft, retrievalLimit: Number(e.target.value) })} className="mt-2 w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700" /></label>
              <label className="text-sm font-medium">チャンクサイズ<input type="number" min={1000} max={20000} step={500} value={draft.chunkSize} onChange={(e) => setDraft({ ...draft, chunkSize: Number(e.target.value) })} className="mt-2 w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700" /></label>
              <label className="text-sm font-medium">RAG方式<select value={draft.ragMode} onChange={(e) => setDraft({ ...draft, ragMode: e.target.value as BotSettings["ragMode"] })} className="mt-2 w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"><option value="keyword">Firestore簡易RAG</option><option value="hybrid-ready">将来ハイブリッド準備</option></select></label>
            </div>
            <label className="text-sm font-medium">会話保存<select value={draft.conversationRetention} onChange={(e) => setDraft({ ...draft, conversationRetention: e.target.value as BotSettings["conversationRetention"] })} className="mt-2 w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"><option value="forever">無期限（プロトタイプ推奨）</option><option value="30days">30日</option><option value="90days">90日</option></select></label>
          </div>
          <aside className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
            <p className="font-semibold">現在の蓄積</p>
            <ul className="mt-3 space-y-2 text-xs leading-5"><li>ナレッジ: {knowledgeCount} チャンク</li><li>会話: {conversationCount} 件</li><li>保存先: Firestore</li><li>RAG: キーワード抽出 → Geminiプロンプト挿入</li></ul>
            <div className="mt-4 rounded-xl bg-white/70 p-3 text-xs dark:bg-neutral-900/70"><p className="font-semibold">次の上位版構想</p><p className="mt-1">PDF/Docs自動同期、Embedding検索、評価セット、公開共有、管理者権限、会話からナレッジ昇格。</p></div>
          </aside>
        </div>
        <div className="flex justify-end gap-2 border-t border-neutral-200 px-5 py-3 dark:border-neutral-800"><button onClick={onClose} className="rounded-full px-4 py-2 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800">キャンセル</button><button onClick={save} className="inline-flex items-center gap-2 rounded-full bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-600"><Check className="h-4 w-4" />保存</button></div>
      </div>
    </div>
  );
}

function ImproveQueueModal({ feedbackList, knowledge, userActions, onDeleteKnowledge, onClose, onUpdateStatus, onPromoteFeedback, onJump }: {
  feedbackList: FeedbackDoc[];
  knowledge: KnowledgeItem[];
  userActions: UserActionDoc[];
  onDeleteKnowledge: (id: string) => Promise<void>;
  onClose: () => void;
  onUpdateStatus: (feedbackId: string, status: FeedbackStatus) => Promise<void>;
  onPromoteFeedback: (feedback: FeedbackDoc) => Promise<void>;
  onJump: (feedback: FeedbackDoc) => void;
}) {
  const [tab, setTab] = useState<"feedback" | "dedupe" | "actions">("feedback");
  const [filter, setFilter] = useState<"all" | FeedbackStatus | "down" | "up">("open");
  const duplicateClusters = useMemo(() => detectDuplicateClusters(knowledge, 0.6), [knowledge]);
  const filtered = useMemo(() => {
    if (filter === "all") return feedbackList;
    if (filter === "down" || filter === "up") return feedbackList.filter((f) => f.rating === filter);
    return feedbackList.filter((f) => f.status === filter);
  }, [filter, feedbackList]);

  const stats = useMemo(() => {
    const open = feedbackList.filter((f) => f.status === "open").length;
    const downs = feedbackList.filter((f) => f.rating === "down").length;
    const ups = feedbackList.filter((f) => f.rating === "up").length;
    const promoted = feedbackList.filter((f) => f.status === "promoted").length;
    const avgFaith = (() => {
      const vals = feedbackList.map((f) => f.ragasScore?.faithfulness).filter((v): v is number => typeof v === "number");
      if (vals.length === 0) return null;
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    })();
    return { total: feedbackList.length, open, downs, ups, promoted, avgFaith };
  }, [feedbackList]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
          <div>
            <h2 className="text-sm font-semibold">📋 改善キュー & 評価ダッシュボード</h2>
            <p className="mt-0.5 text-xs text-neutral-500">👎評価をナレッジ昇格で潰し、YUK-botを賢く育てます。</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-neutral-500 transition hover:bg-neutral-100 dark:hover:bg-neutral-800"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex gap-1 border-b border-neutral-100 px-5 py-2 dark:border-neutral-800">
          <button onClick={() => setTab("feedback")} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition", tab === "feedback" ? "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-200" : "text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800")}><ClipboardList className="h-3 w-3" />評価フィードバック</button>
          <button onClick={() => setTab("dedupe")} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition", tab === "dedupe" ? "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-200" : "text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800")}><Layers className="h-3 w-3" />重複クリーンアップ{duplicateClusters.length > 0 && <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">{duplicateClusters.length}</span>}</button>
          <button onClick={() => setTab("actions")} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition", tab === "actions" ? "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-200" : "text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800")}><Gauge className="h-3 w-3" />アクションログ{userActions.length > 0 && <span className="ml-1 rounded-full bg-neutral-200 px-1.5 text-[10px] font-semibold text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">{userActions.length}</span>}</button>
        </div>

        {tab === "feedback" && (<>
        <div className="grid grid-cols-2 gap-2 border-b border-neutral-100 px-5 py-3 text-xs dark:border-neutral-800 sm:grid-cols-5">
          <Stat label="総評価" value={stats.total} />
          <Stat label="未対応" value={stats.open} tone="red" />
          <Stat label="👍" value={stats.ups} tone="sky" />
          <Stat label="👎" value={stats.downs} tone="amber" />
          <Stat label="昇格済" value={stats.promoted} tone="green" />
        </div>
        {stats.avgFaith !== null && (
          <div className="border-b border-neutral-100 px-5 py-2 text-[11px] text-neutral-500 dark:border-neutral-800">
            平均 Faithfulness: <span className="font-semibold text-sky-600 dark:text-sky-300">{(stats.avgFaith * 100).toFixed(0)}%</span>
          </div>
        )}

        <div className="flex flex-wrap gap-1.5 border-b border-neutral-100 px-5 py-2 dark:border-neutral-800">
          {([
            ["open", "未対応"],
            ["down", "👎のみ"],
            ["up", "👍のみ"],
            ["reviewed", "確認済"],
            ["promoted", "昇格済"],
            ["dismissed", "却下"],
            ["all", "すべて"],
          ] as const).map(([key, label]) => (
            <button key={key} onClick={() => setFilter(key)} className={cn("rounded-full border px-3 py-1 text-[11px] transition", filter === key ? "border-sky-300 bg-sky-100 text-sky-700 dark:border-sky-700 dark:bg-sky-900/60 dark:text-sky-200" : "border-neutral-200 bg-white text-neutral-500 hover:border-sky-200 hover:text-sky-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400")}>{label}</button>
          ))}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-xs text-neutral-500">該当する評価がありません</p>
          ) : (
            filtered.map((fb) => (
              <div key={fb.id} className={cn("rounded-xl border p-4 text-xs", fb.status === "promoted" ? "border-green-200 bg-green-50 dark:border-green-900 dark:bg-green-950/30" : fb.rating === "down" ? "border-red-200 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20" : "border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", fb.rating === "up" ? "bg-sky-100 text-sky-700 dark:bg-sky-900 dark:text-sky-200" : fb.rating === "down" ? "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-200" : "bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300")}>
                        {fb.rating === "up" ? "👍 Good" : fb.rating === "down" ? "👎 Bad" : "未評価"}
                      </span>
                      <span className={cn("rounded-full border px-2 py-0.5 text-[10px]", fb.status === "open" ? "border-red-300 text-red-700 dark:border-red-700 dark:text-red-300" : fb.status === "promoted" ? "border-green-300 text-green-700 dark:border-green-700 dark:text-green-300" : "border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400")}>{fb.status}</span>
                      <span className="text-[10px] text-neutral-400">{new Date(fb.createdAt).toLocaleString("ja-JP")}</span>
                    </div>
                    <p className="mt-2 line-clamp-2 text-[12px] font-medium text-neutral-800 dark:text-neutral-200">Q: {fb.userQuery || "(質問なし)"}</p>
                    <p className="mt-1 line-clamp-3 text-[11px] text-neutral-600 dark:text-neutral-400">A: {fb.assistantContent.slice(0, 240)}{fb.assistantContent.length > 240 ? "…" : ""}</p>
                    {fb.comment && <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">💬 {fb.comment}</p>}
                    {fb.ragasScore && Object.keys(fb.ragasScore).length > 0 && (
                      <p className="mt-2 text-[10px] text-neutral-500">{summarizeScore(fb.ragasScore)}</p>
                    )}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button onClick={() => onJump(fb)} className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-[11px] text-neutral-600 transition hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">会話を開く</button>
                  <button onClick={() => void onPromoteFeedback(fb)} className="rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-700 transition hover:bg-sky-100 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300">💎 ナレッジ昇格</button>
                  {fb.status !== "reviewed" && <button onClick={() => void onUpdateStatus(fb.id, "reviewed")} className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-[11px] text-neutral-600 transition hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">確認済に</button>}
                  {fb.status !== "dismissed" && <button onClick={() => void onUpdateStatus(fb.id, "dismissed")} className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-[11px] text-neutral-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700 dark:border-neutral-800 dark:bg-neutral-900">却下</button>}
                </div>
              </div>
            ))
          )}
        </div>
        </>)}
        {tab === "dedupe" && (
          <div className="flex-1 space-y-3 overflow-y-auto p-5">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
              <p className="font-semibold">🧹 重複ナレッジ クリーンアップ</p>
              <p className="mt-1">タイトル60%以上一致のクラスタを表示します。ノイズを減らすほどRAG精度が安定します。</p>
            </div>
            {duplicateClusters.length === 0 ? (
              <p className="py-10 text-center text-xs text-neutral-500">✨ 重複は検出されませんでした。クリーンな状態です！</p>
            ) : (
              duplicateClusters.map((cluster, idx) => (
                <div key={cluster.representative.id} className="rounded-xl border border-amber-200 bg-white p-4 text-xs dark:border-amber-900 dark:bg-neutral-900">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-900 dark:text-amber-200">クラスタ #{idx + 1}</span>
                      <p className="mt-2 text-[12px] font-semibold text-neutral-800 dark:text-neutral-200">🟢 代表: {cluster.representative.title}</p>
                      <p className="mt-1 text-[10px] text-neutral-500">優先{cluster.representative.priority ?? 3} / 信頼{cluster.representative.confidence ?? 3} / 参照{cluster.representative.referenceCount ?? 0}回</p>
                    </div>
                  </div>
                  <p className="mt-3 mb-1 text-[10px] font-semibold text-neutral-500">類似ナレッジ {cluster.duplicates.length}件:</p>
                  <div className="space-y-1.5">
                    {cluster.duplicates.map((dup) => (
                      <div key={dup.item.id} className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950/60">
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-1 text-[11px] font-medium text-neutral-700 dark:text-neutral-300">{dup.item.title}</p>
                          <p className="text-[10px] text-amber-700 dark:text-amber-300">類似度 {(dup.similarity * 100).toFixed(0)}% (タイトル{(dup.titleSimilarity * 100).toFixed(0)}% / 本文{(dup.bodySimilarity * 100).toFixed(0)}%)</p>
                        </div>
                        <button onClick={() => { if (confirm(`「${dup.item.title}」を削除しますか？`)) void onDeleteKnowledge(dup.item.id); }} className="rounded-md border border-red-200 bg-white px-2 py-1 text-[10px] text-red-600 transition hover:bg-red-50 dark:border-red-900 dark:bg-neutral-900 dark:text-red-300 dark:hover:bg-red-950/40">🗑 削除</button>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
        {tab === "actions" && (
          <div className="flex-1 space-y-3 overflow-y-auto p-5">
            <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-xs leading-5 text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100">
              <p className="font-semibold">📊 ユーザーアクションログ（最新200件）</p>
              <p className="mt-1">パーソナライズ・理解度推定・Agentic化の基盤データです。</p>
            </div>
            {(() => {
              const counts: Record<string, number> = {};
              for (const a of userActions) counts[a.type] = (counts[a.type] || 0) + 1;
              const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
              if (entries.length === 0) return <p className="py-10 text-center text-xs text-neutral-500">まだアクションログがありません</p>;
              return (
                <>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {entries.map(([type, n]) => (
                      <div key={type} className="rounded-lg border border-neutral-200 bg-white px-3 py-2 dark:border-neutral-800 dark:bg-neutral-900">
                        <p className="text-[10px] text-neutral-500">{type}</p>
                        <p className="mt-0.5 text-lg font-bold text-sky-600 dark:text-sky-300">{n}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">直近アクション</p>
                    {userActions.slice(0, 30).map((a) => (
                      <div key={a.id} className="rounded-md border border-neutral-100 bg-neutral-50 px-3 py-2 text-[11px] dark:border-neutral-800 dark:bg-neutral-950/60">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-sky-700 dark:text-sky-300">{a.type}</span>
                          <span className="text-[10px] text-neutral-400">{new Date(a.createdAt).toLocaleString("ja-JP")}</span>
                        </div>
                        {a.context && Object.keys(a.context).length > 0 && (
                          <p className="mt-1 line-clamp-1 text-neutral-500">{JSON.stringify(a.context)}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "red" | "sky" | "amber" | "green" }) {
  const toneClass = tone === "red" ? "text-red-600 dark:text-red-300" : tone === "sky" ? "text-sky-600 dark:text-sky-300" : tone === "amber" ? "text-amber-600 dark:text-amber-300" : tone === "green" ? "text-green-600 dark:text-green-300" : "text-neutral-700 dark:text-neutral-200";
  return (
    <div className="rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 text-center dark:border-neutral-800 dark:bg-neutral-950/60">
      <p className="text-[10px] text-neutral-500">{label}</p>
      <p className={cn("mt-0.5 text-base font-bold", toneClass)}>{value}</p>
    </div>
  );
}

function SetupNotice({ darkMode }: { darkMode: boolean }) {
  return <main className={cn("grid min-h-screen place-items-center p-6", darkMode ? "dark bg-neutral-950 text-neutral-50" : "bg-white text-neutral-900")}><section className="max-w-lg rounded-2xl border border-neutral-200 bg-white p-8 text-center shadow-sm dark:border-neutral-800 dark:bg-neutral-900"><h1 className="text-xl font-semibold">初期設定が必要です</h1><p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400"><code className="font-mono">.env.local</code> にFirebase設定値を入れて起動してください。</p></section></main>;
}

function LoginScreen({ onLogin, darkMode, setDarkMode }: { onLogin: () => void; darkMode: boolean; setDarkMode: (v: boolean) => void }) {
  return <main className={cn("grid min-h-screen place-items-center p-6", darkMode ? "dark bg-neutral-950 text-neutral-50" : "bg-white text-neutral-900")}><button onClick={() => setDarkMode(!darkMode)} className="fixed right-4 top-4 rounded-full border border-neutral-200 p-2 text-neutral-500 hover:bg-sky-50 hover:text-sky-700 dark:border-neutral-800 dark:hover:bg-neutral-900">{darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</button><section className="w-full max-w-md text-center"><div className="mx-auto flex justify-center"><YKLogo size="lg" /></div><h1 className="mt-6 text-2xl font-semibold tracking-tight">YUK-botへようこそ</h1><p className="mt-3 text-sm text-neutral-500 dark:text-neutral-400">GPTsの上位版を目指す、YUK_KND専用特化チャットボット。</p><button onClick={onLogin} className="mt-8 inline-flex items-center justify-center gap-2 rounded-full bg-sky-500 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-600">Googleでログイン</button><p className="mt-6 text-[11px] text-neutral-400">許可されたメールアドレスのみ利用できます。</p></section></main>;
}

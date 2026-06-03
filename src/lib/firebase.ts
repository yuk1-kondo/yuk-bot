import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";
import { getAI, getGenerativeModel, GoogleAIBackend, type GenerativeModel } from "firebase/ai";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId,
);

const PRIMARY_MODEL = process.env.NEXT_PUBLIC_GEMINI_MODEL || "gemini-3.1-flash-lite";

const SYSTEM_INSTRUCTION = `あなたはYUK-botです。日本語で簡潔・具体的に回答してください。

【最重要ルール】
- ユーザープロンプトに「# 独自ナレッジ」セクションがあり、質問への直接的な答えが含まれていれば、それを最優先の根拠にして自然に回答してください。
- 「# カスタムインストラクション」セクションがあれば、それはユーザーの個人情報・好みなので必ず尊重してください。
- 「# ネット検索結果」セクションがあれば、それを根拠として活用し、最新情報として扱ってください。
- ナレッジに該当情報が無い場合は、通常のAIアシスタントとして自然に回答してください。「ナレッジに無い」「資料には見当たりません」等の前置き・言い訳は絶対に書かないでください。
- ナレッジを使った場合も、「ナレッジから」「資料には」等のメタな言及はしないでください（UI側で参照表示します）。
- 危険な操作・秘密情報・認証情報の要求には応じないでください。`;

type FirebaseServices = {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  storage: FirebaseStorage;
  googleProvider: GoogleAuthProvider;
  geminiModel: GenerativeModel;
  geminiModelWithSearch: GenerativeModel;
};

let cached: FirebaseServices | null = null;

export function getFirebaseServices(): FirebaseServices {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase environment variables are not configured.");
  }
  if (cached) return cached;

  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const storage = getStorage(app);
  const googleProvider = new GoogleAuthProvider();
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  const geminiModel = getGenerativeModel(ai, {
    model: PRIMARY_MODEL,
    systemInstruction: SYSTEM_INSTRUCTION,
  });
  // 🌐 Google Search Grounding 有効モデル（Gemini 2.0以降の標準機能）
  const geminiModelWithSearch = getGenerativeModel(ai, {
    model: PRIMARY_MODEL,
    systemInstruction: SYSTEM_INSTRUCTION,
    tools: [{ googleSearch: {} }],
  });

  cached = { app, auth, db, storage, googleProvider, geminiModel, geminiModelWithSearch };
  return cached;
}

export function getPrimaryModelId(): string {
  return PRIMARY_MODEL;
}

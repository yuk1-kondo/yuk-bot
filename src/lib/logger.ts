import { addDoc, collection } from "firebase/firestore";
import { getFirebaseServices } from "./firebase";
import type { UserActionType } from "./types";

/**
 * ユーザーの行動を userActions/{id} に1ドキュメント追加。
 * 失敗してもUXを止めないよう、エラーは握りつぶしてconsole.warnのみ。
 * Quri PJの「ログ構造設計」テーマを参考に、後付け不可能な基盤として早期導入。
 */
export async function logUserAction(
  userId: string,
  type: UserActionType,
  payload?: {
    context?: Record<string, unknown>;
    conversationId?: string;
    messageId?: string;
    knowledgeId?: string;
  },
): Promise<void> {
  try {
    const { db } = getFirebaseServices();
    const doc: Record<string, unknown> = {
      userId,
      type,
      createdAt: Date.now(),
    };
    if (payload?.context) doc.context = payload.context;
    if (payload?.conversationId) doc.conversationId = payload.conversationId;
    if (payload?.messageId) doc.messageId = payload.messageId;
    if (payload?.knowledgeId) doc.knowledgeId = payload.knowledgeId;
    await addDoc(collection(db, "userActions"), doc);
  } catch (error) {
    console.warn("logUserAction failed", type, error);
  }
}

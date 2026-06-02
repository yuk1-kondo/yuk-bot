export type Role = "user" | "assistant";

export type ChatMessage = {
  id: string;
  role: Role;
  content: string;
  citations?: string[];
  citationIds?: string[];
  ragasScore?: RagasScore;
  feedbackId?: string;
  createdAt: number;
};

export type KnowledgeItem = {
  id: string;
  title: string;
  body: string;
  sourceName?: string;
  ownerId: string;
  createdAt: number;
  updatedAt: number;
  groupId?: string;
  partIndex?: number;
  partCount?: number;
  category?: string;
  tags?: string[];
  enabled?: boolean;
  priority?: number;
  confidence?: number;
  referenceCount?: number;
  lastReferencedAt?: number;
  promotedFrom?: {
    conversationId?: string;
    messageId?: string;
    createdAt?: number;
  };
  botId?: string;
};

export type ConversationDoc = {
  userId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
};

export type FeedbackRating = "up" | "down";
export type FeedbackStatus = "open" | "reviewed" | "promoted" | "dismissed";

export type RagasScore = {
  faithfulness?: number;       // 0-1: 回答が文脈に忠実か
  answerRelevancy?: number;    // 0-1: 質問に対する回答の関連性
  contextPrecision?: number;   // 0-1: 取った文脈の精度
  contextRecall?: number;      // 0-1: 必要文脈を取れたか
};

export type FeedbackDoc = {
  id: string;
  userId: string;
  conversationId: string;
  messageId: string;
  userQuery: string;
  assistantContent: string;
  rating: FeedbackRating | null;
  comment?: string;
  citations?: string[];
  citationIds?: string[];
  ragasScore?: RagasScore;
  status: FeedbackStatus;
  createdAt: number;
  updatedAt: number;
};

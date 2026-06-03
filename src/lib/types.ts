export type Role = "user" | "assistant";

export type ChatMessage = {
  id: string;
  role: Role;
  content: string;
  citations?: string[];
  citationIds?: string[];
  ragasScore?: RagasScore;
  feedbackId?: string;
  followUps?: string[];
  groundingMetadata?: GroundingMetadata;
  usedWebSearch?: boolean;
  usedCustomInstructions?: boolean;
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
  sourceMetadata?: {
    sourceKey?: string;
    source?: string;
    path?: string;
    url?: string;
    fileMtime?: number;
    ingestedAt?: number;
  };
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

export type UserActionType =
  | "suggestion_click"
  | "follow_up_click"
  | "answer_copy"
  | "answer_regenerate"
  | "knowledge_promote"
  | "feedback_up"
  | "feedback_down"
  | "knowledge_view"
  | "knowledge_delete"
  | "knowledge_create"
  | "ai_chunk_run"
  | "dedupe_delete"
  | "web_search_used"
  | "custom_instructions_applied"
  | "route_decision"
  | "auto_ingest";

export type UserActionDoc = {
  id: string;
  userId: string;
  type: UserActionType;
  context?: Record<string, unknown>; // 自由形式メタデータ（質問テキスト・対象ID等）
  conversationId?: string;
  messageId?: string;
  knowledgeId?: string;
  createdAt: number;
};


export type CustomInstructions = {
  aboutYou?: string;       // 自分について（名前/職業/趣味/家族 等）
  preferences?: string;    // 回答の好み（口調/絵文字/長さ/形式 等）
  ngList?: string;         // やってほしくないこと
};

export type WebSearchPreference = "auto" | "always" | "never";

export type GroundingChunk = {
  uri?: string;
  title?: string;
};

export type GroundingMetadata = {
  searchQueries?: string[];
  chunks?: GroundingChunk[];
};

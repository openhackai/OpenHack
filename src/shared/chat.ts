import { z } from "zod";
import { providerIds, isCustomRef } from "./providers";

/**
 * A risky action the assistant prepared (create, edit or delete a pentest, or
 * start a pentest run). It runs only when the person clicks Run on its card.
 */
export const chatActionSchema = z.object({
  id: z.string(),
  tool: z.string(),
  title: z.string(),
  detail: z.array(z.string()),
  payload: z.record(z.string(), z.unknown()),
  state: z.enum(["pending", "running", "done", "failed", "cancelled"]),
  /** What happened when it ran. */
  result: z.string().optional(),
  /** Dashboard route to see the outcome ("#/pentests/<id>"). */
  link: z.string().optional(),
  decidedAt: z.string().optional(),
});
export type ChatAction = z.infer<typeof chatActionSchema>;

/** Home chat: questions and actions across the dashboard, answered by any configured provider. */
export const chatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  at: z.string(),
  /** Assistant answers only. */
  state: z.enum(["pending", "complete", "failed", "stopped"]).optional(),
  /** Source steps the answer took ("Read src/app.ts"), live while answering. */
  steps: z.array(z.string()).optional(),
  finishedAt: z.string().optional(),
  error: z.string().optional(),
  provider: z.string().refine(v => (providerIds as readonly string[]).includes(v) || isCustomRef(v)).optional(),
  model: z.string().optional(),
  /** User messages: the project the question was limited to (null = all projects). */
  root: z.string().nullable().optional(),
  /** Risky actions waiting for, or after, the person's Run / Cancel decision. */
  actions: z.array(chatActionSchema).optional(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const chatSchema = z.object({
  version: z.literal(1),
  id: z.string(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  messages: z.array(chatMessageSchema),
});
export type Chat = z.infer<typeof chatSchema>;

export interface ChatSummary { id: string; title: string; updatedAt: string; messageCount: number; pending: boolean }

/**
 * A message: which provider and model answer, and which scanned project
 * (root) it may read source from. null = all projects. No model = the
 * provider's saved model.
 */
export const chatAskSchema = z.object({
  message: z.string().trim().min(1).max(16000),
  provider: z.string().refine(v => (providerIds as readonly string[]).includes(v) || isCustomRef(v)),
  model: z.string().trim().min(1).max(200).optional(),
  root: z.string().min(1).max(4096).nullable(),
}).strict();
export type ChatAsk = z.infer<typeof chatAskSchema>;

/** The person's answer to an action card. */
export const chatDecisionSchema = z.object({ decision: z.enum(["run", "cancel"]) }).strict();
export type ChatDecision = z.infer<typeof chatDecisionSchema>;

export interface ChatsResponse { chats: ChatSummary[] }
export interface ChatResponse { chat: Chat }

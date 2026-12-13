import { z } from "zod";
import { providerIds, isCustomRef } from "./providers";

/** Home chat: questions about locally scanned projects, answered by the configured scan providers. */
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

/** A question: which provider answers, and which scanned project (root) it may read. null = all projects. */
export const chatAskSchema = z.object({
  message: z.string().trim().min(1).max(16000),
  provider: z.string().refine(v => (providerIds as readonly string[]).includes(v) || isCustomRef(v)),
  root: z.string().min(1).max(4096).nullable(),
}).strict();
export type ChatAsk = z.infer<typeof chatAskSchema>;

export interface ChatsResponse { chats: ChatSummary[] }
export interface ChatResponse { chat: Chat }

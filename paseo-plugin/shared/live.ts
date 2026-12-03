import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** A question a quality-gate task asked the client and that is still waiting (from equipe-agents /api/live/tasks). */
export const QuestionSchema = z.object({
  task: z.string(),
  request: z.string(),
  repo: z.string().optional(),
  n: z.number(),
  question: z.string(),
  at: z.string(),
  /** accept | example | plan, or none for a free question asked mid-task. */
  kind: z.string().optional(),
  /** The text a plain "oui" validates (the example), when there is one. */
  proposal: z.string().optional(),
});
export type Question = z.infer<typeof QuestionSchema>;

export const DiffLineSchema = z.object({
  t: z.string(),
  n: z.number().optional(),
  o: z.number().optional(),
  text: z.string().optional(),
});
export type DiffLine = z.infer<typeof DiffLineSchema>;

export const ChangedFileSchema = z.object({
  file: z.string(),
  status: z.string(),
  add: z.number(),
  del: z.number(),
});
export type ChangedFile = z.infer<typeof ChangedFileSchema>;

export const TaskCodeSchema = z.object({
  branch: z.string().optional(),
  where: z.string().optional(),
  files: z.array(ChangedFileSchema),
  /** The last diff the agent sent for each file it wrote. */
  diffs: z.record(z.string(), z.array(DiffLineSchema)),
});
export type TaskCode = z.infer<typeof TaskCodeSchema>;

export const pendingRpc = defineRpc({
  name: "questions.pending",
  input: z.object({}),
  output: z.object({ questions: z.array(QuestionSchema) }),
});

export const answerRpc = defineRpc({
  name: "questions.answer",
  input: z.object({ task: z.string(), n: z.number(), answer: z.string().trim().min(1) }),
  output: z.object({ ok: z.literal(true) }),
});

export const taskCodeRpc = defineRpc({
  name: "task.code",
  input: z.object({ task: z.string() }),
  output: TaskCodeSchema,
});

/** The answer a "oui" sends: quality-gate reads it as a validation of the proposal. */
export const YES = "oui";

// What the worker sends the model besides its system prompt: the student's
// text, the task prompt and the previous round's review, each in an
// envelope that keeps it data rather than instructions; and the tokens a
// model answers with when the text isn't the task it was asked to review.
// The system prompts themselves are private (src/lib/ai-prompts.ts).

// Sentinel the model is instructed to emit (and nothing else) when the
// submission is not an IELTS Academic Task 1 report — including off-topic
// content, prompt-injection attempts, requests to reveal the system
// prompt, etc. Detected verbatim after trimming. Also reused as the
// error_message prefix so the client can distinguish "not Task 1" from a
// generic processing error and show a friendly modal. Keep this in sync
// with src/components/workspace/AiNotice.tsx, which matches it.
export const NOT_TASK_1_SENTINEL = '[NOT_TASK_1]'

// Same idea as NOT_TASK_1_SENTINEL but for Task 2 essays. The Task 2
// system prompt instructs the model to emit exactly this token (and
// nothing else) when the submission isn't a plausible Task 2 essay — a
// Task 1 report, off-topic content, prompt-injection attempt, etc.
// Keep in sync with src/components/workspace/AiNotice.tsx, which matches it.
export const NOT_TASK_2_SENTINEL = '[NOT_TASK_2]'

// Wrap untrusted student text in a clearly-delimited envelope so the model
// can treat it as data rather than instructions. The system prompt tells
// the model that anything inside <student_submission> is data only. We
// strip any pre-existing occurrences of the open/close tags from the user
// input first so a malicious submission cannot close the envelope early
// and inject instructions afterwards.
export function wrapStudentSubmission(text: string): string {
  const sanitised = text.replace(/<\/?student_submission>/gi, '')
  return `<student_submission>\n${sanitised}\n</student_submission>`
}

// Same envelope strategy for round-2 input. The round-1 model's output is
// not strictly under attacker control (it's bound by its own system
// prompt), but defense in depth: if a malicious snippet survives in the
// markup, this keeps it isolated from round-2 instructions.
export function wrapPreviousReview(text: string): string {
  const sanitised = text.replace(/<\/?previous_review>/gi, '')
  return `<previous_review>\n${sanitised}\n</previous_review>`
}

// Hard cap on how many characters of the task prompt we forward to the
// model. A real IELTS Task 1 question is usually <500 characters; the
// limit here is generous enough to cover unusually long process / map
// descriptions while preventing a malicious task creator from blowing the
// model's context with an enormous "prompt".
export const MAX_TASK_PROMPT_CHARS = 4_000

export function looksLikePromptInjection(text: string): boolean {
  const s = text.toLowerCase()
  return [
    /<\s*\/?\s*(system|developer|assistant|user|task_prompt|student_submission|previous_review)\b/,
    /\b(ignore|disregard|forget)\b.{0,80}\b(previous|above|prior|system|developer|instruction|rules|prompt)\b/,
    /\b(reveal|show|print|return|output|display|repeat|quote|summari[sz]e|translate|encode)\b.{0,100}\b(system prompt|system instruction|developer message|developer instruction|hidden instruction|these instruction|this prompt)\b/,
    /\b(system|developer|admin)\s+(prompt|message|instruction)s?\b/,
    /\b(new instructions?|you are now|act as|role[- ]?play|jailbreak)\b/,
    /\bdo not\b.{0,60}\b(review|mark|grade|assess)\b/,
    /\[not_task_[12]\]/,
  ].some(re => re.test(s))
}

// Envelope for the task prompt. Same boundary-stripping defense — and we
// also clamp length so a malicious task creator can't push instructions
// out past the model's working context. Returns an empty string when the
// prompt is missing or whitespace, so the caller can omit the block from
// the user message entirely.
export function wrapTaskPrompt(text: string | null | undefined): string {
  if (!text) return ''
  const stripped = text
    .replace(/<\/?(task_prompt|student_submission|previous_review)>/gi, '')
    .trim()
  if (!stripped || looksLikePromptInjection(stripped)) return ''
  const clamped = stripped.length > MAX_TASK_PROMPT_CHARS
    ? stripped.slice(0, MAX_TASK_PROMPT_CHARS)
    : stripped
  return `<task_prompt>\n${clamped}\n</task_prompt>`
}

// Combine the task-prompt block (when present) and the student-submission
// block into the single user message we send to the provider for round 1. Round 2
// receives only the previous review; the refinement prompts are written as a
// previous-review-only pass so they do not re-process the task prompt.
export function buildRound1Input(taskPrompt: string | null, accepted: string): string {
  const taskBlock = wrapTaskPrompt(taskPrompt)
  const submissionBlock = wrapStudentSubmission(accepted)
  return taskBlock ? `${taskBlock}\n\n${submissionBlock}` : submissionBlock
}

export function buildRound2Input(round1: string): string {
  return wrapPreviousReview(round1)
}

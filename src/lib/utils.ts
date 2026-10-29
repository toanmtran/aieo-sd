export function truncate(str: string, len: number) {
  if (str.length <= len) return str
  return str.slice(0, len) + '…'
}

export const MAX_TASK_PROMPT_WORDS = 120
export const MAX_AI_FEEDBACK_WORDS_BY_TASK = {
  task1: 380,
  task2: 400,
} as const

export type AiFeedbackTaskType = keyof typeof MAX_AI_FEEDBACK_WORDS_BY_TASK

export const MAX_AI_FEEDBACK_WORDS = Math.max(
  ...Object.values(MAX_AI_FEEDBACK_WORDS_BY_TASK),
)

export function getAiFeedbackWordLimit(taskType: AiFeedbackTaskType): number {
  return MAX_AI_FEEDBACK_WORDS_BY_TASK[taskType]
}

export function trimToWordLimit(text: string, maxWords = MAX_TASK_PROMPT_WORDS): string {
  const words = text.match(/\S+/g)
  if (!words || words.length <= maxWords) return text
  return words.slice(0, maxWords).join(' ')
}

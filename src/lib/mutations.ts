// Resolve only acknowledged writes. A denied/no-row update is not success.
// Callers keep their current UI state and show an error on null.
export async function acknowledged<T>(request: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
  try {
    const { data, error } = await request
    return error ? null : data
  } catch {
    return null
  }
}

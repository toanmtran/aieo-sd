/** JSON input must be an object. `null`, arrays and invalid JSON are not bodies. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json()
    return body !== null && typeof body === 'object' && !Array.isArray(body)
      ? body as Record<string, unknown> : {}
  } catch { return {} }
}

import { submissionStatus, type Receipt, type SubmissionResult } from "./ebt";
import type { Note } from "./note-validation";

// Only the app's known pre-insertion failures can safely release the batch.
// A proxy or an interrupted connection may return a JSON error after EBT inserted it.
export function knownNoInsertion(status: number, body: { code?: string; outcome?: string; error?: string }) {
  if (body.outcome === "unknown") return false;
  return body.outcome === "not_sent" || (Boolean(body.error) && (
    [400, 401, 403, 415].includes(status) || (status === 409 && body.code === "session_changed")
  ));
}

export function matchResults(batch: Note[], results: unknown): Receipt[] {
  if (!Array.isArray(results) || results.length !== batch.length) throw new Error("Missing submission results.");
  const byId = new Map<string, SubmissionResult | null>();
  for (const entry of results) {
    if (!entry || !batch.some(note => note.id === entry.id) || byId.has(entry.id)) throw new Error("Unexpected submission result.");
    const status = submissionStatus(entry.result?.status);
    byId.set(entry.id, status === null ? null : { ...entry.result, status });
  }
  return batch.map(({ id, serial, denomination }) => ({ id, serial, denomination, result: byId.get(id) ?? null }));
}

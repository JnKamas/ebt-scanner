import { blankDraft, Draft, draftFields, isDraft, Note } from "./note-validation";

type StorageAccess = Pick<Storage, "getItem" | "setItem">;
const keys = { queue: "ebt-web-queue", draft: "ebt-web-draft", pending: "ebt-web-pending-submission", cleanup: "ebt-web-photo-cleanup" } as const;
const draftOnly = (draft: Draft): Draft => Object.fromEntries(draftFields.map((key) => [key, draft[key]])) as Draft;

export type LocalSnapshot = { notes: Note[]; draft: Draft; inherited?: boolean };
export type Pending = { attempt: string; pendingIds: string[] };
export type SavedState = LocalSnapshot & Pending & { error: string };
const idsOnly = (value: unknown): value is string[] => Array.isArray(value) && value.every(id => typeof id === "string");

export function readLocalState(storage: StorageAccess): SavedState {
  const result: SavedState = { notes: [], draft: blankDraft(), pendingIds: [], attempt: "", error: "" };
  try {
    const queue = storage.getItem(keys.queue);
    if (queue) {
      const parsed: unknown = JSON.parse(queue);
      if (!Array.isArray(parsed) || !parsed.every((note) => isDraft(note) && typeof (note as Note).id === "string" && typeof (note as Note).createdAt === "string")) throw new Error("Invalid queue");
      result.notes = parsed.map((note) => ({ ...draftOnly(note), id: note.id, createdAt: note.createdAt }));
    }
    const pending = JSON.parse(storage.getItem(keys.pending) || "[]");
    if (idsOnly(pending)) {
      result.pendingIds = pending;
      result.attempt = pending.length ? "legacy" : "";
    } else if (pending && typeof pending.attempt === "string" && pending.attempt && idsOnly(pending.pendingIds)) {
      result.attempt = pending.attempt;
      result.pendingIds = pending.pendingIds;
    } else throw new Error("Invalid pending submission");
    const draft = storage.getItem(keys.draft);
    if (draft) {
      const parsed: unknown = JSON.parse(draft);
      if (!isDraft(parsed)) throw new Error("Invalid draft");
      result.draft = { ...draftOnly(parsed), denomination: parsed.denomination || result.draft.denomination };
      // Older drafts had no provenance. Only infer reuse if it was enabled.
      result.inherited = "inherited" in parsed ? parsed.inherited === true
        : Boolean(parsed.printerCode && !parsed.serial && storage.getItem("ebt-web-reuse-printer-code") === "true");
    } else {
      const legacy = storage.getItem("ebt-web-location");
      if (legacy) {
        const parsed = JSON.parse(legacy);
        for (const key of ["country", "city", "postalCode", "comment"] as const) if (typeof parsed?.[key] === "string") result.draft[key] = parsed[key];
      }
    }
  } catch {
    result.error = "Saved data could not be restored. Your existing browser data has been kept; saving is paused to avoid overwriting it. Export or recover it before clearing this site's data.";
  }
  return result;
}

export function writeLocalState(storage: StorageAccess, notes: Note[], draft: Draft, previous?: LocalSnapshot, inherited = false): string {
  try {
    if (previous) {
      const latest = readLocalState(storage);
      if (latest.error) return latest.error;
      const queueChanged = JSON.stringify(notes) !== JSON.stringify(previous.notes);
      if (queueChanged && JSON.stringify(latest.notes) !== JSON.stringify(notes)) {
        if (JSON.stringify(latest.notes) !== JSON.stringify(previous.notes)) {
          return "The queue changed in another tab. Export unsaved notes before reloading. The saved queue has been kept.";
        }
        // An edit may have been started just before another tab started sending.
        for (const id of latest.pendingIds) {
          if (!sameRow(latest.notes.find(note => note.id === id), notes.find(note => note.id === id))) {
            return "A submission is pending. Review it before changing these notes.";
          }
        }
        storage.setItem(keys.queue, JSON.stringify(notes.map(note => ({ ...draftOnly(note), id: note.id, createdAt: note.createdAt }))));
      }
      const changes = draftFields.filter((key) => draft[key] !== previous.draft[key]);
      if (changes.length || Boolean(previous.inherited) !== inherited) {
        const merged = draftOnly(latest.draft);
        for (const key of changes) merged[key] = draft[key];
        const carry = changes.includes("printerCode") || Boolean(previous.inherited) !== inherited ? inherited : latest.inherited;
        storage.setItem(keys.draft, JSON.stringify({ ...merged, inherited: Boolean(carry) }));
      }
      return "";
    }
    storage.setItem(keys.queue, JSON.stringify(notes.map((note) => ({ ...draftOnly(note), id: note.id, createdAt: note.createdAt }))));
    storage.setItem(keys.draft, JSON.stringify({ ...draftOnly(draft), inherited }));
    return "";
  } catch {
    return "Your notes could not be saved in this browser. Keep this page open and free browser storage before continuing.";
  }
}

export function writePendingSubmission(storage: StorageAccess, ids: string[], attempt = "legacy"): string {
  try {
    storage.setItem(keys.pending, JSON.stringify(ids.length ? { attempt, pendingIds: ids } : []));
    return "";
  } catch { return "Cannot save submission status in this browser. Keep this page open and free browser storage before retrying."; }
}

export function sameRow(a?: Note, b?: Note) {
  return a === b || Boolean(a && b && a.id === b.id && a.createdAt === b.createdAt && draftFields.every(key => a[key] === b[key]));
}

function cleanupIds(storage: StorageAccess) {
  const ids = JSON.parse(storage.getItem(keys.cleanup) || "[]");
  if (!idsOnly(ids)) throw new Error("Invalid cleanup list.");
  return ids;
}

// Call under the local-state lock. Record cleanup intent first. If saving the
// smaller queue fails, cleanup must still skip every row present on disk.
export function removeSavedRows(storage: StorageAccess, rows: Note[], attempt?: string) {
  const saved = readLocalState(storage);
  if (saved.error) throw new Error(saved.error);
  if (attempt && saved.attempt !== attempt) throw new Error("The submission changed. Check EBT before retrying.");
  const ids = new Set(rows.map(note => note.id));
  if (!attempt && saved.pendingIds.some(id => ids.has(id))) throw new Error("Check the pending submission before removing this note.");
  if (rows.some(row => !sameRow(row, saved.notes.find(note => note.id === row.id)))) {
    throw new Error("A banknote changed in another tab. Its saved details have been kept. Review the queue.");
  }
  const remaining = saved.notes.filter(note => !ids.has(note.id));
  storage.setItem(keys.cleanup, JSON.stringify([...new Set([...cleanupIds(storage), ...ids])]));
  storage.setItem(keys.queue, JSON.stringify(remaining));
  return remaining;
}

export async function finishPhotoCleanup(storage: StorageAccess, remove: (ids: ReadonlySet<string>) => Promise<void>) {
  const ids = new Set(cleanupIds(storage));
  if (!ids.size) return;
  const saved = readLocalState(storage);
  if (saved.error) throw new Error(saved.error);
  for (const note of saved.notes) ids.delete(note.id);
  if (ids.size) await remove(ids);
  storage.setItem(keys.cleanup, "[]");
}

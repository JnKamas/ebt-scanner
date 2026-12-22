import type { Note } from "./note-validation";

export const maxSubmissionBatch = 25;
type NoteLocation = Pick<Note, "city" | "country" | "postalCode">;

export function locationKey(location: NoteLocation) {
  const { city, country, postalCode } = location;
  const zip = ["Slovakia", "Czech Republic"].includes(country) && /^\d{3} ?\d{2}$/.test(postalCode)
    ? postalCode.replace(" ", "") : postalCode;
  return JSON.stringify([city, country, zip]);
}

export function sameLocation(a: NoteLocation, b: NoteLocation) {
  return locationKey(a) === locationKey(b);
}

export function submissionBatch(notes: Note[], selected?: string): Note[] {
  const first = notes.find(note => locationKey(note) === selected) ?? notes[0];
  return first ? notes.filter(note => sameLocation(note, first)).slice(0, maxSubmissionBatch) : [];
}

export function newestFirst(notes: Note[]) {
  return [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

"use client";

import { useEffect, useState } from "react";
import type { Note } from "../lib/note-validation";
import { newestFirst } from "../lib/note-queue";
import { deleteSubmittedScanNoteCards, ScanNoteCard, type ScanPhoto } from "../lib/scan-photos";
import type { ScanTarget } from "../lib/banknote-scan";
import BanknotePhotoCard from "./banknote-photo-card";

export default function BanknoteQueueList({ notes, uncertainIds, isSubmitting, editingNote, onEdit, onEditingChange, onSaveEdit, onCancelEdit, onRemove, demo, blocked, sending }: {
  blocked?: boolean; sending?: boolean;
  notes: Note[]; uncertainIds: string[]; isSubmitting: boolean;
  editingNote: Note | null; onEditingChange: (note: Note) => void;
  onSaveEdit: (note: Note) => string; onCancelEdit: () => void;
  onEdit: (note: Note) => void; onRemove: (id: string) => void;
  demo?: { cards: ScanNoteCard[]; photos: Record<string, Partial<Record<ScanTarget, ScanPhoto>>> };
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editError, setEditError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (editingNote && !notes.some((note) => note.id === editingNote.id)) {
      setEditError("");
      onCancelEdit();
    }
  }, [editingNote, notes, onCancelEdit]);

  useEffect(() => {
    if (demo) return;
    let active = true;
    setBusy(true);
    void deleteSubmittedScanNoteCards().then(() => {
      if (active) setError("");
    }).catch(() => {
      if (active) setError("Some banknotes could not be loaded. Your queued notes are still shown.");
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [revision, Boolean(demo)]);

  function remove(note: Note) {
    if (window.confirm(`Delete banknote ${note.serial} and its code crops from this browser? This cannot be undone.`)) onRemove(note.id);
  }

  const banknotes = newestFirst(notes);
  return <>
    {error && <p className="notice" role="alert">{error} <button type="button" onClick={() => setRevision((value) => value + 1)}>Retry</button></p>}
    {!busy && !error && banknotes.length === 0 && <div className="empty"><span>◌</span><h2>No banknotes yet</h2><p>Scanned and manually added banknotes will appear here.</p></div>}
    <div className="note-list">{banknotes.map((note, index) => {
      const pending = uncertainIds.includes(note.id);
      const editing = editingNote?.id === note.id ? editingNote : null;
      const status = pending ? (sending ? "Submitting to EBT…" : "Check EBT before retrying") : "Queued: not submitted";
      return <article key={note.id} className="banknote-queue-card"><p className="banknote-card-number">Banknote {index + 1}/{banknotes.length}</p>
        <form className={editing ? "banknote-inline-edit" : "banknote-card-view"} onSubmit={(event) => {
          event.preventDefault();
          if (editing && !pending && !isSubmitting) setEditError(onSaveEdit(editing));
        }}>
          <BanknotePhotoCard note={editing ?? note} status={status} photos={demo ? demo.photos[note.id] ?? {} : undefined} onChange={editing ? onEditingChange : undefined} />
          {editing && editError && <p className="notice" role="alert">{editError}</p>}
          <div className="queue-actions">{editing ? <><button key="save" className="edit-note save-inline-note" type="submit" disabled={isSubmitting || pending}>Save changes</button><button key="cancel" className="edit-note" type="button" onClick={() => { setEditError(""); onCancelEdit(); }}>Cancel</button></> : <><button key="edit" className="edit-note" type="button" disabled={isSubmitting || pending || Boolean(editingNote)} onClick={(event) => { event.preventDefault(); setEditError(""); onEdit(note); }} aria-label={`Edit ${note.serial}`}>Edit</button><button key="remove" type="button" disabled={isSubmitting || pending || blocked || busy} aria-label={`Remove ${note.serial}`} onClick={() => void remove(note)}>×</button></>}</div>
        </form>
      </article>;
    })}</div>
  </>;
}

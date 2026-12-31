"use client";

import { FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import AppInformation from "./app-information";
import { AccountExpiry, EntryLocationFields, PersonalProfile, SubmissionReceipts } from "./ebt-account-tools";
import { knownNoInsertion, matchResults } from "../lib/submission";
import { EbtAccount, Receipt, submissionStatus } from "../lib/ebt";
import BanknoteFlag from "./banknote-flag";
import CountryFlag from "./country-flag";
import BanknoteQueueList from "./banknote-queue-list";
import { saveScanNoteCard, deleteScanNoteCards, ScanPhoto } from "../lib/scan-photos";
import { cropScanPhoto } from "../lib/scan-photo-crop";
import { locateAddress, locationPermissionMessage } from "../lib/location";
import { findValidCode, minimumOcrConfidence, ScanTarget, selectSerial } from "../lib/banknote-scan";
import type { createOcrWorker } from "../lib/ocr-client";
import { locationKey, newestFirst, submissionBatch } from "../lib/note-queue";
import { blankDraft, clean, commentError, duplicateSerial, denominations, isCodeValid, isSerialValid, noteErrors, Note } from "../lib/note-validation";
import { finishPhotoCleanup, LocalSnapshot, Pending, readLocalState, removeSavedRows, sameRow, writeLocalState, writePendingSubmission } from "../lib/local-state";

type Tab = "entry" | "queue" | "profile" | "settings";
type CameraPreference = { deviceId: string };
const defaultCameras = (): Record<ScanTarget, CameraPreference> => ({ printerCode: { deviceId: "" }, serial: { deviceId: "" } });
type PaddleEngine = Awaited<ReturnType<typeof createOcrWorker>>;
type OcrStatus = "loading" | "ready" | "error";
type CapturePhotos = Partial<Record<ScanTarget, ScanPhoto>>;
type PreviousScan = Pick<Note, "printerCode" | "serial"> & { photos: CapturePhotos };
type ScanTimeout = { message: string; target: ScanTarget; reviewAfterPrinter: boolean };

const scanLocationHint = "Enter the country, postal code, and city before scanning.";
const queuedSerialHint = "This serial number is already queued. Scan a different banknote.";

function duplicateWarning(notes: Note[], serial: string, editingId?: string) {
  const match = duplicateSerial(notes, serial, editingId);
  if (!match) return "";
  const number = newestFirst(notes).indexOf(match) + 1;
  return `${match.serial} is already queued as Banknote ${number}/${notes.length} (€${match.denomination}, ${match.city}). Check that entry in Queue.`;
}

function accountLocation(account: EbtAccount) {
  return { country: String(account.my_country ?? ""), city: String(account.my_city ?? ""), postalCode: String(account.my_zip ?? "") };
}

function CameraOptions({ cameras, deviceId }: { cameras: MediaDeviceInfo[]; deviceId: string }) {
  return <>
    <option value="">Automatic rear camera</option>
    {deviceId && !cameras.some((camera) => camera.deviceId === deviceId) && <option value={deviceId}>Previously selected camera</option>}
    {cameras.map((camera, index) => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${index + 1}`}</option>)}
  </>;
}

function showScannerDialog(dialog: HTMLDialogElement | null) {
  if (dialog && !dialog.open) dialog.showModal();
}

function hasScanLocation({ country, postalCode, city }: Pick<Note, "country" | "postalCode" | "city">) {
  return Boolean(country.trim() && postalCode.trim() && city.trim());
}

function ScanCapture({ capture, value, label, active, field, emptyLabel = "Waiting", showPrevious = false }: { capture?: ScanPhoto; value: string; label: string; active: boolean; field?: ReactNode; emptyLabel?: string; showPrevious?: boolean }) {
  const scanning = active && !showPrevious;
  // A standard monospace glyph takes about 0.6em. Leave a small margin for font differences.
  const fontSize = !scanning && (value.length === 6 || value.length === 12)
    ? `calc(100cqi / ${value.length * 0.625})`
    : undefined;
  return <section className={`camera-capture${active ? " camera-capture-active" : ""}`} aria-label={label}>
    <span>{label}</span>
    {field || <strong style={{ fontSize }}>{scanning ? "Scanning…" : value || emptyLabel}</strong>}
    {capture && !scanning && <svg className="camera-capture-photo" role="img" aria-label={`Captured ${label.toLowerCase()}`}
      width={capture.width} height={capture.height} viewBox={`0 0 ${capture.width} ${capture.height}`}>
      <image href={capture.image} width={capture.width} height={capture.height} />
      {capture.boxes.map((box, index) => <rect key={index} className="result-box" vectorEffect="non-scaling-stroke"
        x={box.x0} y={box.y0} width={box.x1 - box.x0} height={box.y1 - box.y0} />)}
    </svg>}
  </section>;
}

export default function EbtScanner({ version }: { version: string }) {
  const [tab, setTab] = useState<Tab>("entry");
  const [keyboardViewport, setKeyboardViewport] = useState<{ height: number; top: number } | null>(null);
  const [isIPhone, setIsIPhone] = useState(false);
  const [logoutNeedsConfirmation, setLogoutNeedsConfirmation] = useState(false);
  const [installPlatform, setInstallPlatform] = useState<"ios" | "android" | null>(null);
  const [draft, setDraft] = useState(blankDraft);
  const [notes, setNotes] = useState<Note[]>([]);
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState("");
  const storageBlockedRef = useRef(false);
  const savedRef = useRef<LocalSnapshot>({ notes: [], draft: blankDraft() });
  const [pending, setPending] = useState<Pending>({ attempt: "", pendingIds: [] });
  const uncertainIds = pending.pendingIds;
  const [reviewAttempt, setReviewAttempt] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [cleanupNeeded, setCleanupNeeded] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState("");
  const editingOriginal = useRef<Note | null>(null);
  const [account, setAccount] = useState<EbtAccount | null>(null);
  const [accountSessionKey, setAccountSessionKey] = useState("");
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const updateTotals = useCallback((totalbills: number, totalhits: number) => {
    setAccount((current) => current ? { ...current, totalbills, totalhits } : null);
  }, []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const accountRequestRef = useRef(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [messages, setMessages] = useState<Partial<Record<Tab, string>>>({});
  const message = messages[tab] || "";
  function setMessage(value: string) {
    // Async actions retain their originating tab, so scan results stay in Entry.
    setMessages((current) => ({ ...current, [tab]: value }));
  }
  function readPreference(key: string) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }
  function writePreference(key: string, value: string) {
    try { window.localStorage.setItem(key, value); }
    catch { setStorageError("Browser storage is unavailable or full. Your latest changes could not be saved."); }
  }
  const [isLocating, setIsLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<OcrStatus>("loading");
  const [ocrError, setOcrError] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraSession, setCameraSession] = useState(0);
  const [scanTarget, setScanTarget] = useState<ScanTarget>("printerCode");
  const [cameraHint, setCameraHint] = useState("");
  const [previewReady, setPreviewReady] = useState(false);
  const [reviewingNote, setReviewingNote] = useState(false);
  const [editingCodes, setEditingCodes] = useState(false);
  const [scanMessage, setScanMessage] = useState("");
  const [scannerComment, setScannerComment] = useState<string | null>(null);
  const editingCommentRef = useRef(false);
  const [scanTimeout, setScanTimeout] = useState<ScanTimeout | null>(null);
  const [latestPhotos, setLatestPhotos] = useState<CapturePhotos>({});
  const latestPhotosRef = useRef<CapturePhotos>({});
  const [previousScan, setPreviousScan] = useState<PreviousScan | null>(null);
  const [unsavedCards, setUnsavedCards] = useState<Array<{ note: Note; photos: CapturePhotos }>>([]);
  const pendingCardCropsRef = useRef<Record<string, Partial<Record<ScanTarget, ScanPhoto>>>>({});
  const photoWritesRef = useRef<Promise<void>>(Promise.resolve());
  const [reusePrinterCode, setReusePrinterCode] = useState(false);
  const [cameraPreferences, setCameraPreferences] = useState(defaultCameras);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [cameraListMessage, setCameraListMessage] = useState("");
  const [cameraPending, setCameraPending] = useState(false);
  const [cameraPreviewOnly, setCameraPreviewOnly] = useState(false);
  const [testCameraId, setTestCameraId] = useState("");
  const previewOnlyRef = useRef(false);
  const cameraRequestRef = useRef(0);
  const draftRef = useRef(draft);
  // Scan timers and queue actions need the latest draft before React renders it.
  const updateDraft = useCallback((update: (current: typeof draft) => typeof draft) => {
    const next = update(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  }, []);
  const notesRef = useRef(notes);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraFrameRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ocrRef = useRef<PaddleEngine | null>(null);
  const ocrLoadingRef = useRef<Promise<PaddleEngine> | null>(null);
  const cameraActiveRef = useRef(false);
  const targetRef = useRef<ScanTarget>("printerCode");
  const readingFrameRef = useRef<number | null>(null);
  const predictingRef = useRef<number | null>(null);
  const cameraDialog = useRef<HTMLDialogElement>(null);
  const scanTimeoutRef = useRef<number | null>(null);
  const reviewAfterPrinterRef = useRef(false);
  const previousPrinterInFrameRef = useRef<string | null>(null);
  const carriedPrinterCodeRef = useRef(false);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    let keyboardWasOpen = false;
    let focusFrame = 0;
    const updateKeyboardViewport = () => {
      // iOS can pan the visual viewport as well as shrink it when revealing a field.
      const layoutHeight = document.documentElement.clientHeight;
      const height = viewport.height;
      const top = Math.max(0, viewport.offsetTop);
      const active = document.activeElement;
      const editing = active instanceof HTMLElement && (active.isContentEditable || active.matches(
        'textarea, input:not([type="checkbox"], [type="radio"], [type="file"], [type="button"], [type="submit"]):not([readonly])',
      ));
      const keyboardOpen = viewport.scale === 1 && layoutHeight - height > 100 && (!isIPhone || editing);
      setKeyboardViewport(previous => {
        if (!keyboardOpen) return null;
        return previous?.height === height && previous.top === top ? previous : { height, top };
      });
      const keyboardClosed = keyboardWasOpen && !keyboardOpen;
      keyboardWasOpen = keyboardOpen;
      // The form's own scroll position stays in .shell-content.
      if (isIPhone && keyboardClosed) window.scrollTo(0, 0);
    };

    const updateAfterFocus = () => {
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(updateKeyboardViewport);
    };
    viewport.addEventListener("resize", updateKeyboardViewport);
    viewport.addEventListener("scroll", updateKeyboardViewport);
    window.addEventListener("resize", updateKeyboardViewport);
    document.addEventListener("focusin", updateAfterFocus);
    document.addEventListener("focusout", updateAfterFocus);
    updateKeyboardViewport();
    return () => {
      cancelAnimationFrame(focusFrame);
      viewport.removeEventListener("resize", updateKeyboardViewport);
      viewport.removeEventListener("scroll", updateKeyboardViewport);
      window.removeEventListener("resize", updateKeyboardViewport);
      document.removeEventListener("focusin", updateAfterFocus);
      document.removeEventListener("focusout", updateAfterFocus);
    };
  }, [isIPhone]);

  useEffect(() => {
    const userAgent = navigator.userAgent;
    if (/Windows/i.test(userAgent)) return;
    setIsIPhone(/iPhone/i.test(userAgent));
    if (/Android/i.test(userAgent)) setInstallPlatform("android");
    else if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && navigator.maxTouchPoints > 1)) {
      // iPadOS can identify itself as a Mac when requesting desktop websites.
      setInstallPlatform("ios");
    }
  }, []);

  useEffect(() => {
    try {
      const saved = readLocalState(window.localStorage);
      const inherited = Boolean(saved.inherited && readPreference("ebt-web-reuse-printer-code") === "true");
      savedRef.current = { notes: saved.notes, draft: saved.draft, inherited };
      carriedPrinterCodeRef.current = inherited;
      notesRef.current = saved.notes;
      setNotes(saved.notes);
      setPending({ attempt: saved.attempt, pendingIds: saved.pendingIds });
      updateDraft(() => saved.inherited && !inherited ? { ...saved.draft, printerCode: "" } : saved.draft);
      markStorage(saved.error);
    } catch {
      markStorage("Browser storage is unavailable. Your notes cannot be saved. Keep this page open.");
    }
    setStorageReady(true);
    if ("serviceWorker" in navigator) {
      const retiredScript = new URL("/sw.js", window.location.origin).href;
      void navigator.serviceWorker.getRegistrations().then((registrations) => Promise.all(
        registrations.filter((registration) => [registration.active, registration.waiting, registration.installing].some((worker) => worker?.scriptURL === retiredScript))
          .map((registration) => registration.unregister())
      )).catch(() => undefined);
    }
    // Remove old app-shell caches without touching drafts, notes or other apps.
    void window.caches?.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("ebt-web-")).map((key) => window.caches.delete(key)))).catch(() => undefined);
  }, [updateDraft]);

  function markStorage(error: string) {
    storageBlockedRef.current = Boolean(error);
    setBlocked(Boolean(error));
    setStorageError(error);
  }

  function saveLatest() {
    const next = { notes: notesRef.current, draft: draftRef.current, inherited: carriedPrinterCodeRef.current };
    const error = writeLocalState(window.localStorage, next.notes, next.draft, savedRef.current, next.inherited);
    if (!error) savedRef.current = next;
    else {
      // The queue and draft are separate localStorage writes. A draft error
      // must not make our own successful queue write look like a tab conflict.
      const saved = readLocalState(window.localStorage);
      if (!saved.error && JSON.stringify(saved.notes) === JSON.stringify(next.notes)) {
        savedRef.current = { ...savedRef.current, notes: next.notes };
      }
    }
    markStorage(error);
  }

  function retryQueueSave() {
    void navigator.locks.request("ebt-web-local-state", saveLatest)
      .catch(() => markStorage("Saving failed. Keep this tab open and export your unsaved notes."));
  }

  function exportRecovery() {
    const data = { notes: notesRef.current, draft: draftRef.current, pendingIds: uncertainIds };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    link.download = "ebt-queue-recovery.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  useEffect(() => {
    if (!storageReady || storageBlockedRef.current) return;
    void navigator.locks.request("ebt-web-local-state", () => {
      if (!storageBlockedRef.current && notes === notesRef.current && draft === draftRef.current) saveLatest();
    }).catch(() => markStorage("Browser storage is unavailable. Keep this page open."));
  }, [notes, draft, storageReady]);

  // A marker can outlive a closed tab. Wait for the sending tab to release
  // its lock before treating a surviving attempt as an unknown outcome.
  useEffect(() => {
    if (!pending.attempt) return;
    let active = true;
    void navigator.locks.request("ebt-web-submission", () => {
      if (!active) return;
      const saved = readLocalState(window.localStorage);
      if (saved.error) { markStorage(saved.error); return; }
      if (saved.attempt === pending.attempt) setReviewAttempt(saved.attempt);
      else setPending({ attempt: saved.attempt, pendingIds: saved.pendingIds });
    }).catch(() => markStorage("Cannot read the submission status. Keep this tab open."));
    return () => { active = false; };
  }, [pending.attempt]);

  useEffect(() => {
    if (storageReady && !storageBlockedRef.current) void retryPhotoCleanup();
  }, [storageReady]);

  useEffect(() => {
    function syncQueue(event: StorageEvent) {
      if (event.key === "ebt-web-sign-in-change") {
        accountRequestRef.current += 1;
        setAccount(null);
        setAccountSessionKey("");
        setReceipts([]);
        setMessages((current) => ({ ...current, queue: "Sign-in changed in another tab. Reload to review the current account before submitting.", profile: "Sign-in changed in another tab. Reload to see the current account." }));
        return;
      }
      if (event.key !== "ebt-web-queue" && event.key !== "ebt-web-pending-submission" && event.key !== null) return;
      const saved = readLocalState(window.localStorage);
      if (saved.error) { markStorage(saved.error); return; }
      setPending({ attempt: saved.attempt, pendingIds: saved.pendingIds });
      if (JSON.stringify(notesRef.current) === JSON.stringify(savedRef.current.notes)) {
        savedRef.current = { ...savedRef.current, notes: saved.notes };
        notesRef.current = saved.notes;
        setNotes(saved.notes);
      }
    }
    window.addEventListener("storage", syncQueue);
    return () => window.removeEventListener("storage", syncQueue);
  }, []);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  useEffect(() => {
    setReusePrinterCode(readPreference("ebt-web-reuse-printer-code") === "true");
    try {
      const saved = JSON.parse(readPreference("ebt-web-cameras") || "null");
      if (saved) setCameraPreferences(Object.fromEntries((["printerCode", "serial"] as const).map((target) => [target, {
        deviceId: typeof saved[target]?.deviceId === "string" ? saved[target].deviceId : "",
      }])) as Record<ScanTarget, CameraPreference>);
    } catch { /* Ignore an invalid saved camera preference. */ }
    setPreferencesReady(true);
  }, []);

  useEffect(() => {
    if (!preferencesReady) return;
    writePreference("ebt-web-cameras", JSON.stringify(cameraPreferences));
    writePreference("ebt-web-reuse-printer-code", String(reusePrinterCode));
  }, [cameraPreferences, reusePrinterCode, preferencesReady]);

  useEffect(() => {
    // Listing devices never asks for camera permission. Labels appear after Scan.
    void refreshCameras();
    navigator.mediaDevices?.addEventListener("devicechange", refreshCameras);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", refreshCameras);
  }, []);

  async function refreshCameras() {
    try {
      const devices = await navigator.mediaDevices?.enumerateDevices();
      const available = devices?.filter((device) => device.kind === "videoinput" && device.deviceId) ?? [];
      setCameras(available);
      return available;
    } catch { return []; }
  }

  function updateCameraPreference(target: ScanTarget, change: Partial<CameraPreference>) {
    setCameraPreferences((current) => ({ ...current, [target]: { ...current[target], ...change } }));
  }

  async function discoverCameras() {
    if (cameraPending || cameraOpen) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraListMessage("Camera access is unavailable. Open this page over HTTPS or localhost.");
      return;
    }
    setCameraPending(true);
    setCameraListMessage("Allow camera access to list your cameras…");
    let stream: MediaStream | undefined;
    try {
      // Permission must be granted before browsers expose the full device list.
      // Keep the stream alive while enumerating, then release it without OCR.
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      const available = await refreshCameras();
      setCameraListMessage(available.length
        ? `${available.length} camera${available.length === 1 ? "" : "s"} available. Choose a camera below for each code.${available.length === 1 ? " This browser exposes only one camera; additional phone lenses may not be available to websites." : ""}`
        : "No cameras were listed. Check camera permissions and click Scan for cameras again.");
    } catch (error) {
      setCameraListMessage(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Camera access was blocked. Allow camera access in browser settings, then click Scan for cameras again."
        : "Could not list cameras. Close other camera apps and click Scan for cameras again.");
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      setCameraPending(false);
    }
  }

  useEffect(() => {
    const request = accountRequestRef.current;
    void fetch("/api/ebt/session", { cache: "no-store" })
      .then(async (response) => response.ok ? response.json() : null)
      .then((data: { account?: EbtAccount | null; sessionKey?: string } | null) => {
        if (request === accountRequestRef.current) { setAccount(data?.account ?? null); setAccountSessionKey(data?.sessionKey ?? ""); }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    // Create the OCR worker on every app opening. Model files may come from the
    // browser cache after the first visit, but this page still needs a ready engine.
    void getOcr().catch(() => undefined);
  }, []);

  const serialOk = isSerialValid(clean(draft.serial));
  const codeOk = isCodeValid(clean(draft.printerCode));
  const denominationOk = denominations.includes(draft.denomination);
  const scanLocationOk = hasScanLocation(draft);
  const savedLocation = account && !scanLocationOk ? accountLocation(account) : null;
  const canScan = storageReady && scanLocationOk && ocrStatus !== "loading" && !isScanning && !cameraPending;
  const locations = useMemo(() => {
    const groups = new Map<string, Note[]>();
    for (const note of notes) {
      const key = locationKey(note);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(note);
    }
    return groups;
  }, [notes]);
  const batch = useMemo(() => submissionBatch(notes, selectedLocation), [notes, selectedLocation]);
  const batchValue = batch.reduce((sum, note) => sum + Number(note.denomination), 0);
  const unsavedCount = blocked ? notes.filter(note => !sameRow(note, savedRef.current.notes.find(saved => saved.id === note.id))).length : 0;
  const total = useMemo(() => notes.reduce((sum, note) => sum + Number(note.denomination), 0), [notes]);
  const notesPerHit = account && Number(account.totalhits) > 0 ? (Number(account.totalbills) / Number(account.totalhits)).toFixed(1) : "—";

  function update(field: keyof ReturnType<typeof blankDraft>, value: string) {
    if (field === "printerCode") carriedPrinterCodeRef.current = false;
    updateDraft((current) => ({ ...current, [field]: field === "serial" || field === "printerCode" ? clean(value) : value }));
  }

  function updateLatestPhotos(photos: CapturePhotos) {
    latestPhotosRef.current = photos;
    setLatestPhotos(photos);
  }

  function toggleReuse(enabled: boolean) {
    setReusePrinterCode(enabled);
    if (!enabled && carriedPrinterCodeRef.current) {
      update("printerCode", "");
      const { serial } = latestPhotosRef.current;
      updateLatestPhotos(serial ? { serial } : {});
      setPreviousScan(null);
    }
  }

  function chooseDenomination(value: string) {
    if (value === draftRef.current.denomination) return;
    setScanMessage("");
    // A code inherited from the previous banknote cannot be reused across denominations.
    const clearPrinter = carriedPrinterCodeRef.current;
    updateDraft((current) => ({ ...current, denomination: value, printerCode: clearPrinter ? "" : current.printerCode }));
    if (!clearPrinter) return;
    carriedPrinterCodeRef.current = false;
    const { serial } = latestPhotosRef.current;
    updateLatestPhotos(serial ? { serial } : {});
    setPreviousScan(null);
    if (cameraActiveRef.current && targetRef.current === "serial") switchLiveTarget("printerCode");
  }

  function labelFor(target: ScanTarget) {
    return target === "printerCode" ? "printer code" : "serial number";
  }

  useEffect(() => () => {
    cameraRequestRef.current += 1;
    cameraActiveRef.current = false;
    if (scanTimeoutRef.current) window.clearTimeout(scanTimeoutRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    ocrRef.current?.dispose();
  }, []);

  function clearScanDeadline() {
    if (scanTimeoutRef.current !== null) window.clearTimeout(scanTimeoutRef.current);
    scanTimeoutRef.current = null;
  }

  function setScanDeadline(message: string, retryTarget?: ScanTarget) {
    clearScanDeadline();
    scanTimeoutRef.current = window.setTimeout(() => {
      stopCamera();
      setMessage(message);
      if (retryTarget) setScanTimeout({
        message, target: retryTarget, reviewAfterPrinter: reviewAfterPrinterRef.current,
      });
    }, 15000);
  }

  function startCodeDeadline(target: ScanTarget) {
    setScanDeadline(`No valid banknote ${labelFor(target)} found in 15 seconds. Check lighting and focus before trying again.`, target);
  }

  useEffect(() => {
    if (!cameraOpen || !videoRef.current || !streamRef.current) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    let cancelled = false;
    let frameCallback: number | null = null;
    let framePoll: number | null = null;
    // Bound startup failures separately so loading never consumes live scan time.
    setScanDeadline("The camera preview could not start. Close other camera apps and check permissions before trying again.", previewOnlyRef.current ? undefined : targetRef.current);

    const revealPreview = () => {
      if (cancelled || !cameraActiveRef.current || video.srcObject !== stream) return;
      if (!video.videoWidth || !video.videoHeight || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        waitForFrame();
        return;
      }
      setPreviewReady(true);
      if (previewOnlyRef.current) {
        setScanDeadline("Camera preview finished. Your camera choice is saved; no note values were changed.");
      } else {
        startCodeDeadline(targetRef.current);
        void readFrame();
      }
    };
    const waitForFrame = () => {
      if (cancelled) return;
      if (typeof video.requestVideoFrameCallback === "function") frameCallback = video.requestVideoFrameCallback(revealPreview);
      else framePoll = window.setTimeout(revealPreview, 50);
    };
    const startPreview = async () => {
      try {
        await video.play();
        waitForFrame();
      } catch {
        if (!cancelled) setCameraHint("The webcam started, but its preview could not play. Try closing and scanning again.");
      }
    };

    video.srcObject = stream;
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) void startPreview();
    else video.addEventListener("loadedmetadata", startPreview, { once: true });

    return () => {
      cancelled = true;
      if (frameCallback !== null) video.cancelVideoFrameCallback(frameCallback);
      if (framePoll !== null) window.clearTimeout(framePoll);
      video.removeEventListener("loadedmetadata", startPreview);
      video.srcObject = null;
    };
  }, [cameraOpen, cameraSession]);

  function releaseCamera() {
    cameraRequestRef.current += 1;
    setCameraPending(false);
    cameraActiveRef.current = false;
    previousPrinterInFrameRef.current = null;
    clearScanDeadline();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setIsScanning(false);
    setPreviewReady(false);
    setReviewingNote(false);
    setEditingCodes(false);
  }

  function stopCamera() {
    releaseCamera();
    setCameraOpen(false);
    setScanMessage("");
  }

  function editScannerComment() {
    editingCommentRef.current = true;
    setScannerComment(draftRef.current.comment);
    clearScanDeadline();
  }

  function saveScannerComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (scannerComment === null || commentError(scannerComment)) return;
    update("comment", scannerComment);
    event.currentTarget.closest("dialog")?.close();
  }

  useEffect(() => {
    const dialog = cameraDialog.current;
    if (!cameraOpen || !dialog) return;
    const opener = document.activeElement instanceof HTMLButtonElement ? document.activeElement
      : document.querySelector(".entry-scan");
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [cameraOpen]);

  function closeScanner() {
    stopCamera();
    setPreviousScan(null);
  }

  function enterCodesManually(message = "") {
    releaseCamera();
    setPreviousScan(null);
    setCameraOpen(true);
    setCameraPreviewOnly(false);
    setEditingCodes(true);
    setReviewingNote(true);
    setScanMessage(message);
  }

  function restartRecognition() {
    predictingRef.current = null;
    void ocrRef.current?.dispose();
    ocrRef.current = null;
    ocrLoadingRef.current = null;
    void getOcr().catch(() => undefined);
  }

  async function getOcr() {
    if (!ocrRef.current) {
      setOcrStatus("loading");
      setOcrError("");
      if (!ocrLoadingRef.current) {
        ocrLoadingRef.current = import("../lib/ocr-client").then(({ createOcrWorker }) => createOcrWorker());
      }
      try {
        ocrRef.current = await ocrLoadingRef.current;
        setOcrStatus("ready");
      } catch (error) {
        ocrLoadingRef.current = null;
        setOcrStatus("error");
        setOcrError(error instanceof Error ? error.message : "Unknown OCR initialization error.");
        throw error;
      }
    }
    return ocrRef.current;
  }

  function switchLiveTarget(target: ScanTarget) {
    if (cameraPreferences[targetRef.current].deviceId !== cameraPreferences[target].deviceId) {
      void openCamera(target);
      return;
    }
    targetRef.current = target;
    setScanTarget(target);
    setCameraHint(`Looking for the ${labelFor(target)}…`);
    startCodeDeadline(target);
  }

  function startNextNote(lastCapturedPrinterCode?: string) {
    reviewAfterPrinterRef.current = false;
    const target = reusePrinterCode ? "serial" : "printerCode";
    previousPrinterInFrameRef.current = target === "printerCode" && cameraActiveRef.current ? lastCapturedPrinterCode ?? null : null;
    if (cameraActiveRef.current) switchLiveTarget(target);
    else void openCamera(target);
  }

  function acceptScannedNote(scanNext: boolean) {
    if (!addNote(scanNext)) return;
    if (scanNext) {
      startNextNote();
      return;
    }
    closeScanner();
    setTab("queue");
    setMessages((current) => ({ ...current, queue: "Banknote added to the queue. Review or edit it here before submitting." }));
  }

  function redoLiveScan(target: ScanTarget) {
    const reviewAfterPrinter = target === "printerCode" && isSerialValid(clean(draftRef.current.serial));
    void openCamera(target, false, reviewAfterPrinter);
  }

  function queuePhotoWrite(action: () => Promise<void>) {
    photoWritesRef.current = photoWritesRef.current.then(action);
  }

  async function storePhotoCard(note: Note, photos: CapturePhotos) {
    const pairedPhotos = { ...pendingCardCropsRef.current[note.id], ...photos };
    pendingCardCropsRef.current[note.id] = pairedPhotos;
    try {
      await navigator.locks.request("ebt-web-local-state", async () => {
        const current = notesRef.current.find(row => row.id === note.id);
        if (!current) return;
        const saved = readLocalState(window.localStorage);
        // A tab may have removed the card while this write was waiting.
        if (savedRef.current.notes.some(row => row.id === note.id) && !saved.notes.some(row => row.id === note.id)) return;
        await saveScanNoteCard(current, pairedPhotos);
      });
      delete pendingCardCropsRef.current[note.id];
      setUnsavedCards(current => current.filter(item => item.note.id !== note.id));
    } catch {
      setUnsavedCards(current => [...current.filter(item => item.note.id !== note.id), { note, photos: pairedPhotos }]);
    }
  }

  async function retryPhotoCleanup() {
    try {
      await navigator.locks.request("ebt-web-local-state", () => finishPhotoCleanup(window.localStorage, deleteScanNoteCards));
      setCleanupNeeded(false);
    } catch {
      setCleanupNeeded(true);
    }
  }

  function finishLiveScan(target: ScanTarget, capture: ReturnType<typeof cropScanPhoto>) {
    setPreviousScan(null);
    update(target, capture.value);
    const photo: ScanPhoto = {
      ...capture, target, id: crypto.randomUUID(), capturedAt: new Date().toISOString(),
      denomination: draftRef.current.denomination, printerCode: draftRef.current.printerCode,
    };
    updateLatestPhotos({ ...latestPhotosRef.current, [target]: photo });
    if (target === "printerCode" && !reviewAfterPrinterRef.current) {
      switchLiveTarget("serial");
      return;
    }
    // A complete camera scan follows the same queue path as Next note, including
    // when the printer code is the last code to be rescanned.
    if (addNote(true)) {
      startNextNote(target === "printerCode" ? capture.value : undefined);
      return;
    }
    releaseCamera();
    setReviewingNote(true);
  }

  async function readFrame() {
    if (!cameraActiveRef.current) return;
    const request = cameraRequestRef.current;
    const scheduleFrame = () => window.setTimeout(() => {
      if (request === cameraRequestRef.current) void readFrame();
    }, 50);
    const target = targetRef.current;
    const video = videoRef.current;
    if (editingCommentRef.current || readingFrameRef.current === request || !video?.videoWidth || video.srcObject !== streamRef.current) {
      scheduleFrame();
      return;
    }
    readingFrameRef.current = request;
    try {
      const canvas = document.createElement("canvas");
      const sourceWidth = video.videoWidth;
      const sourceHeight = video.videoHeight;
      const videoBounds = video.getBoundingClientRect();
      const guideBounds = cameraFrameRef.current?.getBoundingClientRect();
      const scale = Math.max(videoBounds.width / sourceWidth, videoBounds.height / sourceHeight);
      const renderedLeft = videoBounds.left + (videoBounds.width - sourceWidth * scale) / 2;
      const renderedTop = videoBounds.top + (videoBounds.height - sourceHeight * scale) / 2;
      const guideX = guideBounds ? (guideBounds.left - renderedLeft) / scale : sourceWidth * 0.12;
      const guideY = guideBounds ? (guideBounds.top - renderedTop) / scale : sourceHeight * 0.28;
      const guideWidth = guideBounds ? guideBounds.width / scale : sourceWidth * 0.76;
      const guideHeight = guideBounds ? guideBounds.height / scale : sourceHeight * 0.25;
      const horizontalPadding = guideWidth * 0.04;
      const verticalPadding = guideHeight * 0.16;
      const cropX = Math.max(0, Math.floor(guideX - horizontalPadding));
      const cropY = Math.max(0, Math.floor(guideY - verticalPadding));
      const cropWidth = Math.min(sourceWidth - cropX, Math.ceil(guideWidth + horizontalPadding * 2));
      const cropHeight = Math.min(sourceHeight - cropY, Math.ceil(guideHeight + verticalPadding * 2));
      canvas.width = cropWidth;
      canvas.height = cropHeight;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Camera frame could not be prepared.");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(video, cropX, cropY, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
      const pixels = context.getImageData(0, 0, cropWidth, cropHeight);
      if (!cameraActiveRef.current || request !== cameraRequestRef.current) return;
      const ocr = await getOcr();
      if (!cameraActiveRef.current || request !== cameraRequestRef.current) return;
      // The SDK defaults to a minimum-side limit, which enlarges narrow guide
      // crops toward 4000px. Cap the longest side instead; keep native pixels
      // for recognition and the saved code crop.
      predictingRef.current = request;
      const [result] = await ocr.predict(pixels, { textDetLimitSideLen: 1280, textDetLimitType: "max", textRecScoreThresh: 0 });
      if (predictingRef.current === request) predictingRef.current = null;
      if (!cameraActiveRef.current || request !== cameraRequestRef.current || target !== targetRef.current || editingCommentRef.current) return;
      const items = result?.items ?? [];
      const serial = target === "serial" ? selectSerial(items, new Set(notesRef.current.map(note => clean(note.serial)))) : null;
      if (serial?.reason) {
        setCameraHint(serial.reason === "queued" ? queuedSerialHint : "More than one serial number found. Centre just one banknote.");
        return;
      }
      const match = serial ? serial.match : findValidCode(items, "printerCode");
      if (target === "printerCode" && previousPrinterInFrameRef.current) {
        // If a printer-code rescan completed the previous note, wait for that
        // code to leave the view or for a different code before starting the next.
        if (match?.value === previousPrinterInFrameRef.current) return;
        previousPrinterInFrameRef.current = null;
      }
      if (match) {
        const crop = cropScanPhoto(canvas, canvas.width, canvas.height, match);
        finishLiveScan(target, crop);
        return;
      }
    } catch {
      if (predictingRef.current === request) {
        predictingRef.current = null;
        if (cameraActiveRef.current && request === cameraRequestRef.current) {
          restartRecognition();
          enterCodesManually("Text recognition stopped responding. Enter codes manually or try scanning again.");
        }
      } else if (cameraActiveRef.current && request === cameraRequestRef.current && target === targetRef.current) {
        setCameraHint(current => current === queuedSerialHint ? current : "Could not read that view. Try more light or move closer.");
      }
    } finally {
      if (readingFrameRef.current === request) readingFrameRef.current = null;
      if (cameraActiveRef.current && request === cameraRequestRef.current) scheduleFrame();
    }
  }

  async function openCamera(target: ScanTarget, previewOnly = false, reviewAfterPrinter = false, testDeviceId?: string) {
    if (!previewOnly && !hasScanLocation(draftRef.current)) {
      stopCamera();
      setMessage(scanLocationHint);
      return;
    }
    // A previous prediction can remain pending for 30 seconds. Never spend a
    // fresh scan's 15 seconds waiting for work from a closed camera.
    if (!previewOnly && predictingRef.current !== null) restartRecognition();
    if (!previewOnly && !ocrRef.current && ocrStatus === "error") {
      enterCodesManually("Text recognition could not start. Enter codes manually or retry preparation.");
      return;
    }
    targetRef.current = target;
    reviewAfterPrinterRef.current = reviewAfterPrinter;
    setScanTarget(target);
    setCameraHint(`Looking for the ${labelFor(target)}…`);
    if (!navigator.mediaDevices?.getUserMedia) {
      const message = "Live camera is unavailable. Check your browser’s camera permissions or enter the codes manually.";
      if (previewOnly) setMessage(message);
      else enterCodesManually(message);
      return;
    }
    releaseCamera();
    setScanMessage("");
    setCameraOpen(true);
    const request = ++cameraRequestRef.current;
    setCameraPending(true);
    previewOnlyRef.current = previewOnly;
    setCameraPreviewOnly(previewOnly);
    const deviceId = testDeviceId ?? cameraPreferences[target].deviceId;
    if (previewOnly) setTestCameraId(deviceId);
    try {
      if (!previewOnly && !ocrRef.current) {
        try { await getOcr(); }
        catch {
          if (request === cameraRequestRef.current) enterCodesManually("Text recognition could not restart. Enter the codes manually.");
          return;
        }
        if (request !== cameraRequestRef.current) return;
      }
      const constraints = (id: string): MediaStreamConstraints => ({ video: {
        ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: "environment" } }),
        width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 },
      }, audio: false });
      let stream: MediaStream;
      let fallback = false;
      try { stream = await navigator.mediaDevices.getUserMedia(constraints(deviceId)); }
      catch (error) {
        if (!deviceId || !(error instanceof DOMException) || !["OverconstrainedError", "NotFoundError"].includes(error.name)) throw error;
        fallback = true;
        stream = await navigator.mediaDevices.getUserMedia(constraints(""));
      }
      if (request !== cameraRequestRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      await refreshCameras();
      if (request !== cameraRequestRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      if (testDeviceId !== undefined && !fallback) updateCameraPreference(target, { deviceId });
      const activeLabel = stream.getVideoTracks()[0]?.label || "Camera";
      setCameraHint(`${activeLabel}. ${fallback ? "Selected camera unavailable; using the default. " : ""}${previewOnly ? "Check close-up focus. Recognition is off. Camera test closes after 15 seconds; no codes or photos are saved." : `Centre the ${labelFor(target)} inside the guide.`}`);
      cameraActiveRef.current = true;
      setPreviewReady(false);
      setCameraSession((current) => current + 1);
      setIsScanning(true);
      setMessage("");
    } catch (error) {
      if (request !== cameraRequestRef.current) return;
      const message = error instanceof DOMException && error.name === "NotAllowedError"
        ? "Camera access was blocked. Allow it in your browser settings or enter the codes manually."
        : "Could not start this camera. Close other camera apps, choose another camera in Settings, or enter the codes manually.";
      if (testDeviceId !== undefined) {
        setScanMessage("Could not switch cameras. Choose another camera or close the test.");
      } else if (previewOnly) {
        stopCamera();
        setMessage(message);
      } else {
        enterCodesManually(message);
      }
    } finally {
      if (request === cameraRequestRef.current) setCameraPending(false);
    }
  }

  function useLocation() {
    if (isLocating) return;
    if (!window.isSecureContext) {
      setLocationMessage("Location needs HTTPS or localhost. Open the secure app address or enter your location manually.");
      return;
    }
    if (!navigator.geolocation) {
      setLocationMessage("Location is not available in this browser. Enter your city, country, and postcode manually.");
      return;
    }
    const original = draftRef.current;
    setIsLocating(true);
    setLocationMessage("Getting your location…");
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        setLocationMessage("Finding your city and postcode…");
        try {
          const location = await locateAddress(coords.latitude, coords.longitude);
          const current = draftRef.current;
          if (current.city !== original.city || current.country !== original.country || current.postalCode !== original.postalCode) {
            setLocationMessage("Your location fields changed during the lookup. Click Use my location again to replace them, or keep your edits.");
            return;
          }
          updateDraft((current) => ({ ...current, ...location }));
          setLocationMessage("");
        } catch (error) {
          setLocationMessage(error instanceof Error && !["TypeError", "TimeoutError", "AbortError"].includes(error.name) ? error.message : "Could not look up your city and postcode. Check your connection and retry, or enter them manually.");
        } finally { setIsLocating(false); }
      },
      (error) => { setIsLocating(false); setLocationMessage(locationPermissionMessage(error.code)); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }

  function addNote(keepVisible: boolean) {
    const currentDraft = draftRef.current;
    const errors = noteErrors(currentDraft);
    const duplicate = duplicateWarning(notesRef.current, currentDraft.serial);
    if (duplicate) errors.push(duplicate);
    if (errors.length) {
      setScanMessage(errors.join(" "));
      return false;
    }
    const newNote: Note = { ...currentDraft, serial: clean(currentDraft.serial), printerCode: clean(currentDraft.printerCode), id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    const photos = latestPhotosRef.current;
    const queued = [newNote, ...notesRef.current];
    notesRef.current = queued;
    setNotes(queued);
    queuePhotoWrite(() => storePhotoCard(newNote, photos));
    if (keepVisible) {
      setPreviousScan({ printerCode: newNote.printerCode, serial: newNote.serial, photos });
    }
    carriedPrinterCodeRef.current = reusePrinterCode;
    updateLatestPhotos(reusePrinterCode && photos.printerCode?.value === newNote.printerCode ? { printerCode: photos.printerCode } : {});
    const nextDraft = { ...currentDraft, serial: "", printerCode: reusePrinterCode ? clean(currentDraft.printerCode) : "" };
    updateDraft(() => nextDraft);
    return true;
  }

  function saveQueuedNote(note: Note): string {
    if (uncertainIds.includes(note.id)) return "Check the pending submission before editing this note.";
    if (!sameRow(editingOriginal.current ?? undefined, notesRef.current.find(row => row.id === note.id))) {
      return "This banknote changed in another tab. Copy your edits before cancelling and reopening it.";
    }
    const duplicate = duplicateWarning(notesRef.current, note.serial, note.id);
    if (duplicate) return duplicate;
    const errors = noteErrors(note);
    if (errors.length) return errors.join(" ");
    if (!notesRef.current.some((queued) => queued.id === note.id)) return "This banknote is no longer queued. Cancel editing and review the list.";
    const updated = { ...note, serial: clean(note.serial), printerCode: clean(note.printerCode) };
    notesRef.current = notesRef.current.map(queued => queued.id === updated.id ? updated : queued);
    setNotes(notesRef.current);
    queuePhotoWrite(() => storePhotoCard(updated, {}));
    setEditingNote(null);
    setMessage("Banknote updated.");
    return "";
  }

  async function removeRows(rows: Note[], attempt?: string) {
    const ids = new Set(rows.map(row => row.id));
    await navigator.locks.request("ebt-web-local-state", () => {
      if (rows.some(row => !sameRow(row, notesRef.current.find(note => note.id === row.id)))) {
        throw new Error("A banknote changed while waiting. Review the saved queue.");
      }
      const cleanQueue = JSON.stringify(notesRef.current) === JSON.stringify(savedRef.current.notes);
      const remaining = removeSavedRows(window.localStorage, rows, attempt);
      // Do not discard new scans that have not yet made it to disk.
      savedRef.current = { ...savedRef.current, notes: cleanQueue ? remaining : savedRef.current.notes.filter(note => !ids.has(note.id)) };
      notesRef.current = cleanQueue ? remaining : notesRef.current.filter(note => !ids.has(note.id));
      for (const id of ids) delete pendingCardCropsRef.current[id];
      setUnsavedCards(current => current.filter(item => !ids.has(item.note.id)));
      setEditingNote(current => current && ids.has(current.id) ? null : current);
      setNotes(notesRef.current);
    });
    await retryPhotoCleanup();
  }

  async function removeNote(note: Note) {
    if (storageBlockedRef.current) return;
    try { await removeRows([note]); }
    catch { setMessage("The saved queue could not be updated. Check storage and pending submissions before retrying."); }
  }

  async function clearLocalQueue() {
    const cleared = notesRef.current;
    if (!cleared.length || isSubmitting || storageBlockedRef.current || pending.attempt) return;
    if (!window.confirm(`Clear ${cleared.length} queued note${cleared.length === 1 ? "" : "s"} and their saved code crops from this browser? This cannot be undone.`)) return;
    try {
      await navigator.locks.request("ebt-web-submission", { ifAvailable: true }, async lock => {
        if (!lock) { setMessage("Another tab is submitting notes. Wait for it to finish before clearing the queue."); return; }
        await removeRows(cleared);
        setMessage("Local queue cleared.");
      });
    } catch { setMessage("The local queue could not be cleared. Review the saved notes and retry."); }
  }

  function applyEbtDefaults(ebtAccount: EbtAccount) {
    updateDraft(current => current.country.trim() || current.city.trim() || current.postalCode.trim() ? current
      : { ...current, ...accountLocation(ebtAccount) });
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isLoggingIn) return;
    accountRequestRef.current += 1;
    setIsLoggingIn(true);
    setReceipts([]);
    setMessage("");
    try {
      const response = await fetch("/api/ebt/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, rememberMe }) });
      if (response.status === 429) throw new Error("Too many sign-in attempts from this connection. Wait up to 10 minutes, then try again.");
      const data = await response.json() as { account?: EbtAccount; sessionKey?: string; error?: string };
      if (!response.ok || !data.account) throw new Error(data.error || "Could not sign in to EBT.");
      setAccount(data.account);
      setAccountSessionKey(data.sessionKey ?? "");
      writePreference("ebt-web-sign-in-change", crypto.randomUUID());
      setLogoutNeedsConfirmation(false);
      applyEbtDefaults(data.account);
      setEmail("");
      setPassword("");
      setRememberMe(false);
      setMessage(`Signed in to EuroBillTracker as ${data.account.username}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not sign in to EBT.");
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function logout(localOnly = false) {
    if (isLoggingOut) return;
    accountRequestRef.current += 1;
    setIsLoggingOut(true);
    setMessages(current => ({ ...current, queue: "" }));
    try {
      const response = await fetch("/api/ebt/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ localOnly }) });
      if (!response.ok) throw new Error("Sign-out failed");
      const result = await response.json() as { upstreamInvalidated?: boolean; noSession?: boolean };
      setAccount(null);
      setAccountSessionKey("");
      writePreference("ebt-web-sign-in-change", crypto.randomUUID());
      setReceipts([]);
      setPassword("");
      setLogoutNeedsConfirmation(false);
      setMessage(result.noSession ? "No sign-in session remains on this device." : result.upstreamInvalidated === true
        ? "Signed out. EBT confirmed that this session is no longer valid."
        : "Signed out on this device only. EBT session invalidation was not confirmed. If you suspect account access, change your password through EBT and contact EBT about revoking sessions.");
    } catch {
      setLogoutNeedsConfirmation(true);
      setMessage("Could not sign out with confirmation from EBT. Your session may still be active. Retry Sign out, or choose Sign out on this device only; that removes the local cookie without confirming EBT invalidation.");
    } finally { setIsLoggingOut(false); }
  }

  const sessionGeneration = accountRequestRef.current;
  const expireAccount = useCallback(() => {
    if (accountRequestRef.current !== sessionGeneration) return;
    accountRequestRef.current++;
    setAccount(null);
    setAccountSessionKey("");
    setReceipts([]);
    setMessages(current => ({
      ...current, profile: "Your session expired. Sign in again.",
      queue: "Your session expired. Sign in again from Profile. Your queue is kept.",
    }));
  }, [sessionGeneration]);

  function recordPending(ids: string[], attempt: string) {
    const error = writePendingSubmission(window.localStorage, ids, attempt);
    if (error) { setStorageError(error); return false; }
    setPending({ attempt: ids.length ? attempt : "", pendingIds: ids });
    return true;
  }

  async function acknowledgeSubmission() {
    try {
      await navigator.locks.request("ebt-web-submission", { ifAvailable: true }, async lock => {
        if (!lock) { setMessage("A submission is still in progress."); return; }
        await navigator.locks.request("ebt-web-local-state", () => {
          const saved = readLocalState(window.localStorage);
          if (saved.error || !reviewAttempt || saved.attempt !== reviewAttempt) {
            setMessage("The submission changed. Review the current batch before retrying.");
            return;
          }
          if (recordPending([], "")) setMessage("Review the remaining notes before submitting.");
        });
      });
    } catch { setStorageError("Could not clear the pending submission. Keep this page open."); }
  }

  async function submitQueue() {
    try {
      await navigator.locks.request("ebt-web-submission", { ifAvailable: true }, async lock => {
        if (lock) await submitLockedQueue();
        else setMessage("Another tab is submitting notes. Wait for it to finish before retrying.");
      });
    } catch { setStorageError("Could not update submission status. Check EBT before retrying."); }
  }

  async function submitLockedQueue() {
    if (!account || isSubmitting || editingNote || !batch.length || pending.attempt || storageBlockedRef.current) return;
    const generation = sessionGeneration;
    const isCurrent = () => generation === accountRequestRef.current;
    const invalid = batch.flatMap(note => noteErrors(note));
    if (invalid.length) { setMessage(invalid[0]); return; }
    for (const note of batch) {
      const duplicate = duplicateWarning(notes, note.serial, note.id);
      if (duplicate) { setMessage(duplicate); return; }
    }

    const attempt = crypto.randomUUID();
    const started = await navigator.locks.request("ebt-web-local-state", () => {
      const latest = readLocalState(window.localStorage);
      if (!isCurrent() || latest.error || latest.pendingIds.length || JSON.stringify(latest.notes) !== JSON.stringify(notes)) {
        setMessage("The saved queue or submission status changed in another tab. Reload and review it before submitting.");
        return false;
      }
      return recordPending(batch.map(note => note.id), attempt);
    });
    if (!started) return;
    setReviewAttempt("");
    setReceipts([]);
    setIsSubmitting(true);
    setMessage(`Sending ${batch.length} note${batch.length === 1 ? "" : "s"} to EuroBillTracker…`);
    let unresolved = batch.map(note => note.id);
    try {
      const response = await fetch("/api/ebt/notes", { method: "POST", headers: { "Content-Type": "application/json", "X-EBT-Session": accountSessionKey }, body: JSON.stringify({ notes: batch }) });
      const data = await response.json();
      if (!response.ok) {
        if (knownNoInsertion(response.status, data)) unresolved = [];
        if (isCurrent() && (data.code === "session_changed" || response.status === 401)) {
          expireAccount();
          setMessage(data.error || "Your sign-in changed. Sign in again.");
          return;
        }
        throw new Error(data.error || "Could not submit the notes.");
      }
      const results = matchResults(batch, data.results);
      const accepted = batch.filter((_, index) => {
        const status = submissionStatus(results[index].result?.status);
        return status === 0 || status === 1;
      });
      // Reconcile the original rows even if the submitting user signed out.
      // Keep the entire batch guarded until confirmed removals are durable.
      if (accepted.length) await removeRows(accepted, attempt);
      unresolved = results.filter(row => !row.result).map(row => row.id);
      if (!isCurrent()) return;
      setReceipts(results);
      const hits = results.filter(row => row.result?.status === 1).length;
      const failed = batch.length - accepted.length;
      setMessage(`${accepted.length} note${accepted.length === 1 ? "" : "s"} submitted${hits ? `, including ${hits} hit${hits === 1 ? "" : "s"}` : ""}.${failed ? ` ${failed} stayed in the queue. ${unresolved.length ? "EBT did not confirm every result. Check EBT before retrying." : "Check the rejection details."}` : ""}`);
      void fetch("/api/ebt/session", { cache: "no-store" }).then(async response => response.ok ? response.json() : null)
        .then(session => {
          if (!isCurrent()) return;
          if (session?.account === null) expireAccount();
          else if (session?.account && (session.sessionKey ?? "") === accountSessionKey) setAccount(session.account);
        }).catch(() => undefined);
    } catch (error) {
      if (isCurrent()) setMessage(unresolved.length ? "Submission outcome unknown. EBT may have received the notes. Check EBT before retrying. Notes remain queued." : error instanceof Error ? error.message : "Could not submit the notes.");
    } finally {
      try {
        await navigator.locks.request("ebt-web-local-state", () => {
          const latest = readLocalState(window.localStorage);
          if (!latest.error && latest.attempt === attempt) recordPending(unresolved, attempt);
        });
      } finally { setIsSubmitting(false); }
    }
  }

  const shownCodes = previousScan ?? draft;
  const shownPhotos = previousScan?.photos ?? latestPhotos;
  const printerPhoto = shownPhotos.printerCode?.value === shownCodes.printerCode ? shownPhotos.printerCode : undefined;
  const serialPhoto = shownPhotos.serial?.value === shownCodes.serial ? shownPhotos.serial : undefined;
  const scanTitle = editingCodes ? "Enter banknote details" : reviewingNote ? "Review scanned banknote" : "Scan banknote with camera";

  return <AccountExpiry.Provider value={expireAccount}><main className={isIPhone ? "shell shell-iphone" : "shell"} style={isIPhone && keyboardViewport ? { height: keyboardViewport.height, top: keyboardViewport.top } : undefined}>
    <div className="shell-content">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">€</span><span>EBT <b>Scanner</b></span></div>
        <AppInformation version={version} />
      </header>

      {storageError && !cameraOpen && <div className="notice" role="alert">{storageError}
        {blocked && <div className="recovery-actions">
          <span>{unsavedCount} unsaved {unsavedCount === 1 ? "note" : "notes"}. Export includes private note details.</span>
          <button type="button" onClick={retryQueueSave}>Retry saving queue</button>
          <button type="button" onClick={exportRecovery}>Export recovery copy</button>
        </div>}
      </div>}
      {!cameraOpen && ocrStatus !== "ready" && <section className={`ocr-progress ${ocrStatus === "error" ? "ocr-progress-error" : ""}`} role="status" aria-live="polite">
        <div><strong>{ocrStatus === "error" ? "Scanner could not prepare" : "Preparing scanner"}</strong><span>{ocrStatus === "error" ? ocrError || "Check your connection, then try again." : "Loading on-device text recognition. Scanning will unlock when it is ready."}</span></div>
        {ocrStatus === "error" ? <button type="button" onClick={() => void getOcr().catch(() => undefined)}>Try again</button> : <i aria-hidden="true"><b /></i>}
        {tab === "entry" && scanLocationOk && <button type="button" onClick={() => enterCodesManually()}>Manual entry</button>}
      </section>}

      {cameraOpen && <dialog ref={cameraDialog} className="camera-sheet" onCancel={closeScanner} aria-label={scanTitle}>
        <div className="camera-toolbar">
          <span aria-live="polite">{reviewingNote ? scanTitle : cameraPreviewOnly ? `Camera preview for ${labelFor(scanTarget)}` : `Scanning ${labelFor(scanTarget)}`}</span>
          <button type="button" onClick={closeScanner} aria-label="Close camera">×</button>
        </div>
        {!cameraPreviewOnly && <>
          <div className="denominations camera-denominations" role="group" aria-label="Banknote denomination">
            {denominations.map((value) => <button type="button" key={value} className={draft.denomination === value ? "chosen" : ""} aria-pressed={draft.denomination === value} onClick={() => chooseDenomination(value)} disabled={cameraPending}>€{value}</button>)}
          </div>
          <div className="camera-captures">
            <ScanCapture capture={printerPhoto} value={shownCodes.printerCode} showPrevious={Boolean(previousScan)} emptyLabel={reviewingNote ? "Missing" : "Waiting"} label="Printer code" active={!reviewingNote && scanTarget === "printerCode"} field={editingCodes && <div className="camera-code-field">
              <input id="printer-code" aria-label="Printer code" value={draft.printerCode} onChange={(event) => update("printerCode", event.target.value)} placeholder="R001A1" autoCapitalize="characters" spellCheck={false} aria-invalid={Boolean(draft.printerCode) && !codeOk} />
              <BanknoteFlag serial={draft.serial} printerCode={draft.printerCode} />
            </div>} />
            <ScanCapture capture={serialPhoto} value={shownCodes.serial} showPrevious={Boolean(previousScan)} label="Serial number" active={!reviewingNote && scanTarget === "serial"} field={editingCodes && <div className="camera-code-field">
              <input id="serial-number" aria-label="Serial number" value={draft.serial} onChange={(event) => update("serial", event.target.value)} placeholder="S02896734778" autoCapitalize="characters" spellCheck={false} aria-invalid={Boolean(draft.serial) && !serialOk} />
              <BanknoteFlag serial={draft.serial} />
            </div>} />
          </div>
        </>}
        {!cameraPreviewOnly && storageError && <p className="camera-hint" role="alert">{storageError} New scans may only be in this open tab.</p>}
        {reviewingNote ? <>
          {scanMessage ? <p className="camera-hint" role="alert">{scanMessage}</p> : !denominationOk && <p className="camera-hint">Choose a denomination for this banknote.</p>}
          <div className="result-actions">
            <button type="button" className="redo-scan" onClick={() => redoLiveScan("printerCode")}>{codeOk ? "Rescan printer code" : "Scan printer code"}</button>
            <button type="button" className="redo-scan" onClick={() => redoLiveScan("serial")}>{serialOk ? "Rescan serial number" : "Scan serial number"}</button>
            {!editingCodes && <button type="button" className="edit-camera-codes" onClick={() => enterCodesManually()}>Edit codes</button>}
            <button type="button" className="edit-camera-codes camera-edit-comment" onClick={editScannerComment}>Edit comment</button>
            <button type="button" className="redo-scan" disabled={!storageReady} onClick={() => acceptScannedNote(false)}>Finish</button>
            <button type="button" className="continue-scan" disabled={!storageReady} onClick={() => acceptScannedNote(true)}>Next note</button>
          </div>
        </> : <>
          <div className="camera-preview" aria-busy={!previewReady}>
            <video ref={videoRef} autoPlay playsInline muted />
            <span className="live-label"><i /> LIVE CAMERA</span>
            {!previewReady && <div className="preview-loading" role={scanMessage ? "alert" : "status"}>
              {scanMessage ? <strong>{scanMessage}</strong> : <><span className="camera-spinner" aria-hidden="true" /><strong>Preparing camera...</strong><small>Your selected camera will appear when ready.</small></>}
            </div>}
            <div ref={cameraFrameRef} className="camera-frame" aria-hidden="true" />
          </div>
          {!cameraPreviewOnly && previousScan && <p className="camera-hint" role="status">{blocked ? "Note held in this tab. Retry saving before closing." : "Banknote queued. Scan the next banknote."}</p>}
          {!cameraPreviewOnly && carriedPrinterCodeRef.current && reusePrinterCode && scanTarget === "serial" &&
            <p className="camera-flip-hint">Reusing {draft.printerCode}. Scan only the next serial number.</p>}
          {!cameraPreviewOnly && scanTarget === "serial" && codeOk && !carriedPrinterCodeRef.current && <p className="camera-flip-hint">Turn the note over and centre the serial number in the guide.</p>}
          {!scanMessage && <p className="camera-hint" aria-live="polite">{previewReady && <i />} {previewReady ? cameraHint : cameraPending ? "Allow camera access if your browser asks." : "Getting the preview ready..."}</p>}
          {cameraPreviewOnly && <label className="camera-choice camera-preview-choice">
            Camera
            <select value={testCameraId} disabled={cameraPending} onChange={(event) => void openCamera(scanTarget, true, false, event.target.value)}>
              <CameraOptions cameras={cameras} deviceId={testCameraId} />
            </select>
          </label>}
          {!cameraPreviewOnly && <div className="live-camera-actions">
            <button type="button" className="edit-camera-codes" onClick={() => enterCodesManually()}>Enter codes manually</button>
            <button type="button" className="edit-camera-codes" onClick={editScannerComment} disabled={!previewReady}>Edit comment</button>
          </div>}
        </>}
      </dialog>}

      {scannerComment !== null && <dialog className="scanner-dialog" aria-labelledby="scanner-comment-title"
        ref={showScannerDialog}
        onClose={() => {
          editingCommentRef.current = false;
          setScannerComment(null);
          if (cameraActiveRef.current) startCodeDeadline(targetRef.current);
        }}>
        <h2 id="scanner-comment-title">Edit comment</h2>
        <form onSubmit={saveScannerComment}>
          <label htmlFor="scanner-comment">{previousScan ? "Comment for the next banknote" : "Comment"}</label>
          <textarea id="scanner-comment" rows={3} value={scannerComment} aria-invalid={Boolean(commentError(scannerComment))} onChange={(event) => setScannerComment(event.target.value)} />
          {commentError(scannerComment) && <p role="alert">{commentError(scannerComment)}</p>}
          <div className="scanner-dialog-actions">
            <button type="button" className="redo-scan" onClick={(event) => event.currentTarget.closest("dialog")?.close()}>Cancel</button>
            <button type="submit" className="continue-scan" disabled={Boolean(commentError(scannerComment))}>Save comment</button>
          </div>
        </form>
      </dialog>}

      {scanTimeout && <dialog className="scanner-dialog" aria-labelledby="scan-timeout-title" aria-describedby="scan-timeout-message"
        ref={showScannerDialog}
        onClose={() => { setScanTimeout(null); setPreviousScan(null); }}>
        <h2 id="scan-timeout-title">Scanning timed out</h2>
        <p id="scan-timeout-message">{scanTimeout.message}</p>
        <form method="dialog" className="scanner-dialog-actions">
          <button type="button" className="continue-scan" onClick={() => {
            setScanTimeout(null);
            void openCamera(scanTimeout.target, false, scanTimeout.reviewAfterPrinter);
          }}>Retry</button>
          <button type="submit" className="redo-scan">Close</button>
        </form>
      </dialog>}

      {cleanupNeeded && <p className="notice" role="alert">Some removed banknotes still have local records. <button type="button" onClick={() => void retryPhotoCleanup()}>Retry local cleanup</button></p>}
      {unsavedCards.length > 0 && <p className="notice" role="alert">Banknote records could not be saved. Keep this page open and free browser storage. Your queue is separate. <button type="button" onClick={() => {
        unsavedCards.forEach(({ note, photos }) => {
          const latest = notesRef.current.find(queued => queued.id === note.id);
          if (latest) queuePhotoWrite(() => storePhotoCard(latest, photos));
        });
      }}>Retry saving banknotes</button></p>}
      {tab === "entry" && <section className="entry-panel">
        <div className="section-heading"><span>Where did you get it?</span><button onClick={useLocation} disabled={isLocating}>{isLocating ? "Finding location…" : "Use my location"}</button></div>
        {locationMessage && <p className="notice location-notice" role="status">{locationMessage}</p>}
        {savedLocation && hasScanLocation(savedLocation) && <button className="text-button saved-location" type="button" disabled={isLocating} onClick={() => {
          updateDraft(current => ({ ...current, ...savedLocation }));
          setLocationMessage("");
        }}>Use EBT address · {savedLocation.postalCode} {savedLocation.city}, {savedLocation.country}</button>}
        <EntryLocationFields key={account?.username || "signed-out"} signedIn={Boolean(account)} location={draft} comment={draft.comment} onChange={update} onChoose={(location) => updateDraft((current) => ({ ...current, ...location }))} />

        {!cameraOpen && commentError(draft.comment) && <p className="notice" role="alert">{commentError(draft.comment)}</p>}
        <label className="batch-toggle">
          <input type="checkbox" checked={reusePrinterCode} onChange={(event) => toggleReuse(event.target.checked)} aria-describedby="batch-toggle-help" />
          <span>Use this printer code for multiple notes</span>
        </label>
        <p id="batch-toggle-help" className="batch-toggle-help">Scan the printer code once for banknotes of the same denomination.</p>
        <button className="entry-scan" type="button" onClick={() => void openCamera(reusePrinterCode && codeOk ? "serial" : "printerCode")} disabled={!canScan} aria-describedby={scanLocationOk ? undefined : "scan-location-hint"}>Scan</button>
        {!scanLocationOk && <p id="scan-location-hint" className="scan-requirements">{scanLocationHint}</p>}
        {message && <p className="notice" role="status">{message}</p>}
        <a className="location-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
      </section>}

      {tab === "queue" && <section className="queue-panel">
        <SubmissionReceipts key={account?.username || "signed-out"} username={account?.username} receipts={receipts} />
        <div className="queue-total"><div><span>{notes.length}</span><small>notes queued</small></div><div><span>€{total}</span><small>total value</small></div></div>
        {notes.length > 0 && <p className="queue-footnote">EBT accepts up to 25 notes with the same location per submission. Notes from other locations remain queued.</p>}
        {message && <p className="notice" role="status">{message}</p>}
        {pending.attempt && !isSubmitting && (reviewAttempt === pending.attempt
          ? <p className="notice" role="alert">Submission outcome unknown. Check your EBT entries before retrying to avoid duplicates. <button type="button" onClick={() => void acknowledgeSubmission()}>I checked EBT; allow retry</button></p>
          : <p className="notice" role="status">Submission in progress. Waiting for confirmation…</p>)}
        <div className="queue-submit">
          {account && batch.length > 0 && <>
            {locations.size > 1 && <label className="batch-location">Submission location
              <select value={locationKey(batch[0])} disabled={isSubmitting} onChange={event => setSelectedLocation(event.target.value)}>
                {[...locations.entries()].map(([key, group]) => <option key={key} value={key}>{[group[0].city, group[0].postalCode, group[0].country].filter(Boolean).join(" · ")} ({group.length})</option>)}
              </select>
            </label>}
            <p className="batch-details">€{batchValue} · {[batch[0].city, batch[0].postalCode, batch[0].country].filter(Boolean).join(" · ")}</p>
            {!batch[0].postalCode.trim() && <p className="batch-details">No postal code. Edit the location if EBT requires one.</p>}
          </>}
          {notes.length > 0 && (account ? <button className="submit" onClick={submitQueue} disabled={isSubmitting || blocked || Boolean(editingNote) || uncertainIds.length > 0}>{isSubmitting ? "Submitting to EBT…" : `Submit queue (${batch.length})`}</button> : <p className="notice">Sign in from Profile to submit this queue to EuroBillTracker.</p>)}
        </div>
        <BanknoteQueueList notes={notes} uncertainIds={uncertainIds} isSubmitting={isSubmitting} editingNote={editingNote} onEditingChange={setEditingNote} onSaveEdit={saveQueuedNote} onCancelEdit={() => setEditingNote(null)} onEdit={(note) => { editingOriginal.current = note; setEditingNote({ ...note }); setMessage(""); }} blocked={blocked} sending={Boolean(pending.attempt && reviewAttempt !== pending.attempt)} onRemove={id => {
          const note = notes.find(row => row.id === id);
          if (note) void removeNote(note);
        }} />
      </section>}

      {tab === "profile" && <section className="profile-panel"><p className="eyebrow">PROFILE</p><h2>Your EuroBillTracker profile.</h2><p>Your account and tracking statistics.</p>{account && <section className="stats-card" aria-label="My EuroBillTracker statistics"><span>MY EBT STATS</span><strong className="profile-name"><CountryFlag country={account.my_country} />{account.username}</strong><div><p><b>{account.totalbills}</b><small>notes</small></p><p><b>{account.totalhits}</b><small>hits</small></p><p><b>{notesPerHit}</b><small>notes / hit</small></p></div><PersonalProfile key={account.username} onTotals={updateTotals} /></section>}{account ? <div className="account-card"><span>Signed in to EuroBillTracker</span><strong className="profile-name"><CountryFlag country={account.my_country} />{account.username}</strong><small>{account.totalbills} notes · {account.totalhits} hits</small><button onClick={() => void logout()} disabled={isLoggingOut}>{isLoggingOut ? "Signing out..." : "Sign out"}</button>{logoutNeedsConfirmation && <button type="button" onClick={() => void logout(true)} disabled={isLoggingOut}>Sign out on this device only</button>}</div> : <form className="login-form" onSubmit={login}><label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required /></label><label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label><label className="remember-me"><input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} aria-describedby="remember-me-help" /><span>Remember me for up to 30 days</span></label><small id="remember-me-help">Checking this stores a sign-in cookie on this device for up to 30 days. EBT may ask you to sign in sooner.</small><button type="submit" disabled={isLoggingIn}>{isLoggingIn ? "Signing in…" : "Sign in to EuroBillTracker"}</button><aside className="privacy-summary" aria-label="Sign-in privacy"><p>Sign-in sends your EBT email and password through the app server on Vercel to EBT over HTTPS. The app does not save your password. An EBT session cookie keeps you signed in.</p><Link href="/about" target="_blank" rel="noopener noreferrer">Who maintains this app, password handling &amp; source status</Link></aside></form>}{message && <p className="notice" role="status">{message}</p>}</section>}

      {tab === "settings" && <section className="settings-panel" aria-labelledby="settings-heading">
        <h2 id="settings-heading">Settings</h2>
        <p>These preferences are saved in this browser.</p>
        {message && <p className="notice" role="status">{message}</p>}

        <section className="settings-group" aria-labelledby="scanning-settings-heading">
          <h3 id="scanning-settings-heading">Scanning</h3>
          <p>Both scans require at least {Math.round(minimumOcrConfidence * 100)}% recognition confidence. Format and serial checksum checks still apply.</p>
        </section>

        <section className="settings-group" aria-labelledby="camera-settings-heading">
          <h3 id="camera-settings-heading">Cameras</h3>
          <p>Find available cameras, then choose one for each code. Use the camera tests to check the view and focus.</p>
          <button type="button" className="camera-test" onClick={() => void discoverCameras()} disabled={cameraPending || cameraOpen}>{cameraPending ? "Opening camera…" : "Scan for cameras"}</button>
          {cameraListMessage && <p role="status">{cameraListMessage}</p>}
          <div className="settings-cameras">
            {(["printerCode", "serial"] as const).map((target) => <fieldset className="camera-setting" key={target}>
              <legend>{target === "printerCode" ? "Printer code" : "Serial number"}</legend>
              <label className="camera-choice">
                Camera
                <select value={cameraPreferences[target].deviceId} onChange={(event) => updateCameraPreference(target, { deviceId: event.target.value })}>
                  <CameraOptions cameras={cameras} deviceId={cameraPreferences[target].deviceId} />
                </select>
              </label>
              <button type="button" className="camera-test" onClick={() => void openCamera(target, true)} disabled={cameraPending || cameraOpen}>Test camera: {labelFor(target)} (no recognition)</button>
            </fieldset>)}
          </div>
        </section>

        {installPlatform && <section className="settings-group" aria-labelledby="install-settings-heading">
          <h3 id="install-settings-heading">{installPlatform === "ios" ? "Install on iPhone or iPad" : "Install on Android"}</h3>
          <p>{installPlatform === "ios" ? "In Safari: Share → Add to Home Screen" : "In Chrome: menu (⋮) → Add to Home screen → Install"}</p>
        </section>}

        <section className="settings-group" aria-labelledby="local-data-heading">
          <h3 id="local-data-heading">Local data</h3>
          <div className="settings-queue-row">
            <div>
              <strong>Clear local queue</strong>
              <p>Remove the queued banknotes and their saved code crops from this browser.</p>
            </div>
            <button type="button" disabled={notes.length === 0 || isSubmitting || blocked || Boolean(pending.attempt)} onClick={() => void clearLocalQueue()}>Clear</button>
          </div>
        </section>
      </section>}
    </div>

    <nav className="bottom-nav" aria-label="Main navigation" hidden={cameraOpen || keyboardViewport !== null}>
      {(["entry", "queue", "profile", "settings"] as const).map((item) => <button type="button" key={item} className={tab === item ? "active" : ""} aria-current={tab === item ? "page" : undefined} onClick={() => setTab(item)}>
        <span aria-hidden="true">
          {item === "profile" ? (
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <circle cx="12" cy="8" r="3.5" /><path d="M5 21v-2a7 7 0 0 1 14 0v2" />
            </svg>
          ) : item === "settings" ? (
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
              <path d="M10 2h4l.6 2.4 2.1.9 2.1-1.2 2.1 2.1-1.2 2.1.9 2.1L23 11v2l-2.4.6-.9 2.1 1.2 2.1-2.1 2.1-2.1-1.2-2.1.9L14 22h-4l-.6-2.4-2.1-.9-2.1 1.2-2.1-2.1 1.2-2.1-.9-2.1L1 13v-2l2.4-.6.9-2.1-1.2-2.1 2.1-2.1 2.1 1.2 2.1-.9Z" />
              <circle cx="12" cy="12" r="3.4" />
            </svg>
          ) : item === "entry" ? "+" : "\u2261"}
        </span>
        {{ entry: "Entry", queue: "Queue", profile: "Profile", settings: "Settings" }[item]}{item === "queue" && notes.length > 0 && <b>{notes.length}</b>}
      </button>)}
    </nav>
  </main></AccountExpiry.Provider>;
}

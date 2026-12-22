"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { EbtCity, EbtComment, EbtJourney, EbtProfile, Receipt, submissionMessage, submissionStatus } from "../lib/ebt";
import CountryFlag from "./country-flag";

export const AccountExpiry = createContext<(() => void) | null>(null);

function useEbtData<T>(url: string | null, cacheSuggestions = false) {
  const [state, setState] = useState<{ url: string | null; data?: T; error?: string; loading: boolean }>({ url: null, loading: false });
  const expire = useContext(AccountExpiry);
  const [attempt, setAttempt] = useState(0);
  // Private to this mounted account's fields; never shared across sign-ins.
  const cache = useRef(new Map<string, { data: T; expires: number }>());
  useEffect(() => {
    if (!url) return;
    const cached = cache.current.get(url);
    if (cacheSuggestions && cached && cached.expires > Date.now()) {
      setState({ url, data: cached.data, loading: false });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let active = true;
    setState({ url, loading: true });
    void fetch(url, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (response.status === 401 && active && !controller.signal.aborted) expire?.();
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "EBT could not be reached.");
      if (!controller.signal.aborted) {
        if (cacheSuggestions) {
          if (cache.current.size >= 40) cache.current.delete(cache.current.keys().next().value!);
          cache.current.set(url, { data: body, expires: Date.now() + 5 * 60 * 1000 });
        }
        setState({ url, data: body, loading: false });
      }
    }).catch((error) => {
      if (active) setState({ url, error: controller.signal.aborted ? "EBT took too long to respond. Keep entering manually or retry." : error instanceof Error ? error.message : "EBT could not be reached.", loading: false });
    }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [url, attempt, cacheSuggestions, expire]);
  // Never show a previous location's suggestions while the new request starts.
  const cached = url && cacheSuggestions ? cache.current.get(url) : undefined;
  return { ...(cached && cached.expires > Date.now() ? { data: cached.data, loading: false, error: undefined } : state.url === url ? state : { loading: Boolean(url), data: undefined as T | undefined, error: undefined as string | undefined }), retry: () => { if (url) cache.current.delete(url); setAttempt((value) => value + 1); } };
}

function LoadStatus({ loading, error, retry }: { loading: boolean; error?: string; retry: () => void }) {
  return <>{loading && <p className="api-status" role="status">Loading from EBT…</p>}{error && <p className="api-status" role="status">{error} <button type="button" onClick={retry}>Retry</button></p>}</>;
}

type Location = { city: string; country: string; postalCode: string };

type Suggestion = { value: string; label: string; detail?: string; choose: () => void };

function SuggestedField({ id, label, value, placeholder, autoComplete, multiline, activate, suggestions, loading, error, retry, onChange }: {
  id: string; label: string; value: string; placeholder: string; autoComplete?: string; multiline?: boolean; activate: () => void;
  suggestions: Suggestion[]; loading: boolean; error?: string; retry: () => void; onChange: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const pointerInteraction = useRef<{ id: number; button: HTMLButtonElement; touchId?: number } | null>(null);
  const matches = suggestions.filter((item) => !filtering || `${item.label} ${item.detail || ""}`.toLocaleLowerCase().includes(value.toLocaleLowerCase())).slice(0, 5);
  const listId = useId();
  const choose = (item: Suggestion) => { item.choose(); pointerInteraction.current = null; setFocused(false); };
  function releaseSuggestion(point: { clientX: number; clientY: number }, touchEnd?: React.TouchEvent) {
    const button = pointerInteraction.current?.button;
    pointerInteraction.current = null;
    if (!button?.isConnected || !button.hasAttribute("data-suggestion")) return;
    // A native touch can generate a second click on whatever moves under the
    // finger. Cancel that click before selecting and collapsing the list.
    if (touchEnd) {
      if (!touchEnd.cancelable) return; // Let the browser deliver the ordinary button click.
      touchEnd.preventDefault();
    }
    const bounds = button.getBoundingClientRect();
    if (point.clientX < bounds.left || point.clientX >= bounds.right
      || point.clientY < bounds.top || point.clientY >= bounds.bottom) return;
    button.click();
    if (touchEnd) document.getElementById(id)?.blur();
  }
  const shared = {
    id, value, placeholder, autoComplete: autoComplete || "off",
    onFocus: () => { activate(); setFocused(true); setFiltering(false); },
    onClick: () => { activate(); setFocused(true); setFiltering(false); },
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setFocused(true); setFiltering(true); onChange(event.target.value); },
    onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Escape") { setFocused(false); event.stopPropagation(); } },
    "aria-describedby": focused && (matches.length || loading || error) ? listId : undefined,
  };
  return <div className={multiline ? "comment suggested-field" : "suggested-field"} onBlur={(event) => {
    if (!pointerInteraction.current && !event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
  }}>
    <label htmlFor={id}>{label}{multiline && <> <span>optional</span></>}</label>
    {multiline ? <textarea {...shared} rows={2} /> : <input {...shared} />}
    {focused && <div id={listId} className="field-suggestions" onPointerDown={(event) => {
      const button = (event.target as HTMLElement).closest("button");
      if (!button || !event.isPrimary || event.button !== 0) return;
      // Keep the list open if the input blurs before the button activates.
      pointerInteraction.current = { id: event.pointerId, button };
      if (event.pointerType === "mouse") event.preventDefault();
    }} onTouchStart={(event) => {
      const pressed = pointerInteraction.current;
      if (event.touches.length !== 1) pointerInteraction.current = null;
      else if (pressed) pressed.touchId = event.touches[0].identifier;
    }} onTouchEnd={(event) => {
      const touch = event.changedTouches[0];
      if (touch && pointerInteraction.current?.touchId === touch.identifier) releaseSuggestion(touch, event);
    }} onTouchCancel={() => { pointerInteraction.current = null; }} onPointerUp={(event) => {
      const pressed = pointerInteraction.current;
      // Touchend follows pointerup. Keep the button mounted until then.
      // Pointer-only releases can reach the list after blur without a click.
      if (pressed?.id === event.pointerId && pressed.touchId === undefined) releaseSuggestion(event);
    }} onPointerCancel={(event) => {
      if (pointerInteraction.current?.id === event.pointerId) pointerInteraction.current = null;
    }}>
      {matches.length > 0 && <ul aria-label={`${label} suggestions`}>{matches.map((item) => <li key={item.value}><button type="button" data-suggestion onClick={() => choose(item)}><span>{item.label}</span>{item.detail && <small>{item.detail}</small>}</button></li>)}</ul>}
      <LoadStatus loading={loading} error={error} retry={retry} />
    </div>}
  </div>;
}

function useDebouncedQuery(value: string) {
  const [query, setQuery] = useState("");
  useEffect(() => { const timer = setTimeout(() => setQuery(value), 450); return () => clearTimeout(timer); }, [value]);
  return query === value ? query : "";
}

export function EntryLocationFields({ signedIn, location, comment, onChange, onChoose }: {
  signedIn: boolean; location: Location; comment: string;
  onChange: (field: "city" | "country" | "postalCode" | "comment", value: string) => void;
  onChoose: (location: Location) => void;
}) {
  const [activeField, setActiveField] = useState<"city" | "postalCode" | "comment" | null>(null);
  const cities = useEbtData<{ data: EbtCity[] }>(signedIn && activeField === "city" ? "/api/ebt/suggestions?kind=cities" : null, true);
  const ready = signedIn && Boolean(location.city.trim() && location.country.trim());
  const query = useDebouncedQuery(ready && activeField === "postalCode" ? new URLSearchParams({ city: location.city, country: location.country }).toString() : "");
  const commentQuery = useDebouncedQuery(ready && activeField === "comment" ? new URLSearchParams({ city: location.city, country: location.country, zip: location.postalCode }).toString() : "");
  const zips = useEbtData<{ data: string[] }>(query ? `/api/ebt/suggestions?kind=zipcodes&${query}` : null, true);
  const comments = useEbtData<{ data: EbtComment[] }>(commentQuery ? `/api/ebt/suggestions?kind=comments&${commentQuery}` : null, true);
  return <>
    <div className="location-card">
      <label>Country<span className="country-entry"><CountryFlag country={location.country} decorative /><input onFocus={() => setActiveField(null)} value={location.country} onChange={(event) => onChange("country", event.target.value)} placeholder="Slovakia" autoComplete="country-name" /></span></label>
      <div className="two-fields">
        <SuggestedField id="entry-city" activate={() => setActiveField("city")} label="City" value={location.city} placeholder="Bratislava" autoComplete="address-level2" onChange={(value) => onChange("city", value)} {...cities} suggestions={(cities.data?.data || []).map((city) => ({ value: `${city.country}/${city.city}`, label: city.city, detail: [city.country, city.top_zipcode].filter(Boolean).join(" · "), choose: () => onChoose({ city: city.city, country: city.country, postalCode: city.top_zipcode }) }))} />
        <SuggestedField id="entry-postcode" activate={() => setActiveField("postalCode")} label="Postal code" value={location.postalCode} placeholder="811 01" autoComplete="postal-code" onChange={(value) => onChange("postalCode", value)} {...zips} suggestions={(zips.data?.data || []).filter(Boolean).map((zip) => ({ value: zip, label: zip, choose: () => onChange("postalCode", zip) }))} />
      </div>
    </div>
    <SuggestedField id="entry-comment" activate={() => setActiveField("comment")} label="Comment" value={comment} placeholder="e.g. ATM, supermarket" multiline onChange={(value) => onChange("comment", value)} {...comments} suggestions={(comments.data?.data || []).filter((item) => item.comment).map((item) => ({ value: item.comment, label: item.comment, detail: `${item.amount} notes`, choose: () => onChange("comment", item.comment) }))} />
  </>;
}

function EbtMap({ url, label }: { url: string | null; label: string }) {
  if (!url) return null;
  return <figure className="ebt-map"><figcaption>{label}</figcaption><img src={url} alt={label} loading="lazy" referrerPolicy="no-referrer" /></figure>;
}

export function PersonalProfile({ onTotals }: { onTotals: (notes: number, hits: number) => void }) {
  const result = useEbtData<{ profile: EbtProfile }>("/api/ebt/profile");
  const profile = result.data?.profile;
  useEffect(() => { if (profile) onTotals(profile.total_notes, profile.total_hits); }, [profile, onTotals]);
  return <div className="personal-profile"><LoadStatus {...result} />{profile && <><p>Tracking since {profile.join_date || "an unknown date"}</p>
    <button type="button" className="text-button" onClick={result.retry}>Refresh my stats</button></>}</div>;
}

function distance(km: number | null) {
  return km == null ? "Distance unavailable" : `${km.toLocaleString()} km`;
}

function duration(days: number | null) {
  return days == null ? "Time unavailable" : `${days.toLocaleString()} ${days === 1 ? "day" : "days"}`;
}

function HitJourney({ id, example, onLoaded, username }: { id: string; username?: string; example?: EbtJourney; onLoaded: (id: string, journey: EbtJourney) => void }) {
  const result = useEbtData<{ journey: EbtJourney }>(example ? null : `/api/ebt/journey?id=${encodeURIComponent(id)}`);
  const journey = example ?? result.data?.journey;
  useEffect(() => {
    if (journey) onLoaded(id, journey);
  }, [id, journey, onLoaded]);
  return <div className="hit-journey"><LoadStatus {...result} />{journey && <>
    <p className="journey-totals">{duration(journey.total_days)} · {distance(journey.total_km)}</p>
    <ol>{journey.steps.map((step) => <li key={step.step_id}><strong>{step.location_name}, {step.country_name}</strong><span>{step.timestamp} · {step.user_name}</span>{step.step_id > 0 && <span>{distance(step.hit_km)} · {duration(step.hit_days)} since previous entry</span>}{step.comment && <p>{step.comment}</p>}</li>)}</ol>
    <EbtMap url={journey.img_url_europe} label="Journey in Europe" /><EbtMap url={journey.img_url_world} label="Journey worldwide" />
    {!example && (journey.total_days == null || journey.total_km == null || journey.steps.length < 2 ||
      (username && !journey.steps.some(step => step.user_name.trim() === username.trim()))) &&
      <p>EBT has only partial journey details. <button className="text-button" type="button" onClick={result.retry}>Refresh journey</button></p>}
  </>}</div>;
}

type ReceiptProps = { receipts: Receipt[]; exampleJourneys?: Record<string, EbtJourney>; username?: string };

export function SubmissionReceipts(props: ReceiptProps) {
  return <ReceiptList key={JSON.stringify(props.receipts.map(r => [r.id, r.result?.billId]))} {...props} />;
}

function ReceiptList({ receipts, exampleJourneys, username }: ReceiptProps) {
  const [journeys, setJourneys] = useState<Record<string, EbtJourney>>({});
  const onLoaded = useCallback((id: string, journey: EbtJourney) => {
    setJourneys(current => current[id] === journey ? current : { ...current, [id]: journey });
  }, []);
  if (!receipts.length) return null;
  const journeyFor = (receipt: Receipt) => journeys[String(receipt.result?.billId)];
  const hits = receipts.filter(r => submissionStatus(r.result?.status) === 1)
    .sort((a, b) => (journeyFor(b)?.total_days ?? -1) - (journeyFor(a)?.total_days ?? -1));
  const others = receipts.filter(r => ![0, 1].includes(submissionStatus(r.result?.status) ?? -1));
  const unknown = others.filter(row => submissionStatus(row.result?.status) === null).length;
  const names = [...new Set(hits.flatMap(hit => (journeyFor(hit)?.steps ?? [])
    .map(step => step.user_name.trim()).filter(name => name && name !== username?.trim())))];
  const partners = new Intl.ListFormat("en-GB").format(names);
  const title = hits.length === 1 ? "Hit" : "Hits";
  return <section className="submission-receipts" aria-label="Last submission results">
    <h2 aria-live="polite" className={hits.length ? "hit-title" : undefined}>
      {hits.length ? <><span aria-hidden="true">🎉 </span>{title}{partners && ` with ${partners}`}!</> : unknown ? "Submission not fully confirmed" : "Last submission: 0 hits"}
    </h2>
    {unknown > 0 && <p>{hits.length} confirmed {hits.length === 1 ? "hit" : "hits"} · {unknown} unconfirmed. Check EBT before retrying.</p>}
    {[...hits, ...others].map((receipt) => {
      const id = String(receipt.result?.billId ?? "");
      const hasId = /^\d{1,12}$/.test(id);
      const status = submissionStatus(receipt.result?.status);
      return <article key={receipt.id} className={status === 1 ? "receipt-hit" : ""}>
        <strong>€{receipt.denomination} · {receipt.serial}</strong>
        {status !== 1 ? <p>{submissionMessage(receipt.result)}</p> : hasId
          ? <HitJourney id={id} username={username} example={exampleJourneys?.[id]} onLoaded={onLoaded} />
          : <p>EBT did not provide a note ID, so journey details are unavailable.</p>}
      </article>;
    })}
  </section>;
}

"use client";

import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, CheckCircle2, Clock, CloudOff, Lock, LogIn, LogOut, MapPin, Wifi } from "lucide-react";
import { Modal } from "@/components/attendance/host/Modal";
import { useToast } from "@/components/attendance/host/Toast";
import type { TodayCard } from "@/lib/attendance/checkin";
import { applyEarlyDepartureAction, cancelRequestAction, checkInAction, checkOutAction } from "@/lib/attendance/actions/staff";
import { checkInOpen, checkoutGate, formatWait, LOCATION_REQUIRED } from "@/lib/attendance/checkin-rules";
import { formatClockDuration, formatDayCaps, formatHours, istClock12, istMinutes } from "@/lib/attendance/time";
import { Badge, IconBadge, PlaceBadge } from "../ui";
import { useAct } from "../use-act";
import { useOnline } from "../pwa/AttPwa";

// ── Location ──────────────────────────────────────────────────────────────

type Fix = { lat: number; lng: number; accuracy: number };
type Loc = { state: "unknown" | "prompt" | "granted" | "denied" | "unavailable"; accuracy?: number };

/**
 * The last good position, kept on this device for 5 minutes (localStorage "att_last_location": lat, lng, accuracy, timestamp), so a
 * check-out soon after opening the app, or a retry, does not ask the phone again. Only a reading good enough to place the punch is kept.
 */
const LAST_LOCATION = "att_last_location";
const FRESH_MS = 5 * 60_000;
const GOOD_ENOUGH_M = 50;
const KEEP_IF_BETTER_THAN_M = 200;

function cachedFix(): Fix | null {
  try {
    const c = JSON.parse(localStorage.getItem(LAST_LOCATION) ?? "null") as { lat: number; lng: number; accuracy: number; timestamp: number } | null;
    if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng) || Date.now() - c.timestamp > FRESH_MS || c.accuracy > KEEP_IF_BETTER_THAN_M) return null;
    return { lat: c.lat, lng: c.lng, accuracy: c.accuracy };
  } catch {
    return null;
  }
}
function keepFix(f: Fix) {
  try {
    if (f.accuracy <= KEEP_IF_BETTER_THAN_M) localStorage.setItem(LAST_LOCATION, JSON.stringify({ ...f, timestamp: Date.now() }));
  } catch {
    // private window: nothing kept
  }
}

/**
 * Where the phone is, for a punch (always from a tap, which iPhones need before they show the permission prompt). A position under 5
 * minutes old is reused. Otherwise the phone is watched for up to 10 seconds in high-accuracy mode: the first reading better than 50 m is
 * taken at once; else the best of up to three. A position is required to punch, except on the office network (the server decides).
 */
function locate(): Promise<{ fix: Fix | null; state: Loc["state"] }> {
  return new Promise((resolve) => {
    const cached = cachedFix();
    if (cached) return resolve({ fix: cached, state: "granted" });
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({ fix: null, state: "unavailable" });
    let best: Fix | null = null;
    let readings = 0;
    let done = false;
    let watch: number | null = null;
    const finish = (state: Loc["state"]) => {
      if (done) return;
      done = true;
      if (watch !== null) navigator.geolocation.clearWatch(watch);
      clearTimeout(timer);
      if (best) keepFix(best);
      resolve({ fix: best, state: best ? "granted" : state });
    };
    const timer = setTimeout(() => finish("unavailable"), 10_000);
    watch = navigator.geolocation.watchPosition(
      (p) => {
        const f = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
        readings += 1;
        if (!best || f.accuracy < best.accuracy) best = f;
        if (f.accuracy < GOOD_ENOUGH_M || readings >= 3) finish("granted");
      },
      (e) => {
        if (e.code === e.PERMISSION_DENIED) finish("denied");
        // a timed-out attempt: keep watching until our own 10 seconds are up
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

/** Asked once on this device before the phone's own location prompt, so people know why it is asked. */
const EXPLAINED = "att_location_explained";
const wasExplained = () => {
  try {
    return localStorage.getItem(EXPLAINED) === "1";
  } catch {
    return true;
  }
};
const isIos = () => typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);

/** What the accuracy of the last reading means, for the line under the button: green when good, amber when vague, and why it might be vague. */
function accuracyHint(acc: number): { text: string; tone: string } {
  if (acc > 500) {
    return isIos()
      ? { text: `GPS accuracy: ${acc} m. GPS accuracy is low. Make sure Location Services and Precise Location are on for this app, and that you are not in Low Power Mode.`, tone: "text-[#b45309]" }
      : { text: `GPS accuracy: ${acc} m. Please allow precise location for accurate check-in: Settings → Location → App permissions → Chrome → Use precise location.`, tone: "text-[#b45309]" };
  }
  if (acc > 300) return { text: `GPS accuracy: ${acc} m. GPS accuracy is low. Make sure location services are on and you are not in low power mode.`, tone: "text-[#b45309]" };
  if (acc > GOOD_ENOUGH_M) return { text: `GPS accuracy: ${acc} m. Near a window or outside it improves.`, tone: "text-[#b45309]" };
  return { text: `GPS accuracy: ${acc} m.`, tone: "text-[var(--att-primary-2)]" };
}

// ── Offline queue ─────────────────────────────────────────────────────────
// A check-in or check-out tapped with no connection is kept on this device and sent when it reconnects. The time recorded is the moment it
// reaches the server (the server never takes a time from the phone), and it must still pass the usual checks then (a position, or the office
// network).

type Queued = { kind: "in" | "out"; userId: string; savedAt: number };
const QUEUE = "att-punch-queue";
const QUEUE_EVENT = "att-queue-change";
const readRaw = () => {
  try {
    return localStorage.getItem(QUEUE);
  } catch {
    return null;
  }
};
const writeQueue = (q: Queued | null) => {
  try {
    if (q) localStorage.setItem(QUEUE, JSON.stringify(q));
    else localStorage.removeItem(QUEUE);
  } catch {
    // private window: nothing kept
  }
  window.dispatchEvent(new Event(QUEUE_EVENT));
};
function useQueued(userId: string): Queued | null {
  const raw = useSyncExternalStore(
    (cb) => {
      window.addEventListener(QUEUE_EVENT, cb);
      window.addEventListener("storage", cb);
      return () => {
        window.removeEventListener(QUEUE_EVENT, cb);
        window.removeEventListener("storage", cb);
      };
    },
    readRaw,
    () => null,
  );
  return useMemo(() => {
    try {
      const q = raw ? (JSON.parse(raw) as Queued) : null;
      return q && q.userId === userId ? q : null;
    } catch {
      return null;
    }
  }, [raw, userId]);
}

const METHOD: Record<string, { label: string; icon: typeof Wifi }> = {
  ip: { label: "Office network", icon: Wifi },
  manual: { label: "Regularized", icon: MapPin },
};

function Line({ label, value, tone = "text-(--att-text)" }: { label: string; value: string; tone?: string }) {
  return (
    <p className="flex items-baseline justify-between gap-4 text-sm">
      <span className="text-gray-500">{label}</span>
      <span className={`font-bold tabular-nums ${tone}`}>{value}</span>
    </p>
  );
}

/**
 * The check-in card: today and the shift; check-in time, time worked (large) and, until check-out opens, a countdown; then Check In or Check
 * Out. Check Out stays disabled until the day's hours are worked (7.5 by default) or a manager or HR approved an early check-out; the server
 * applies the same rules. A tap shows its result at once (it is saving); with no connection it is kept and sent on reconnecting.
 */
export function CheckInCard({ card, userId }: { card: TodayCard; userId: string }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const queued = useQueued(userId);
  const { act, pending: actPending } = useAct();
  const [saving, startSaving] = useTransition();
  const [locating, setLocating] = useState(false);
  const [asking, setAsking] = useState(false);
  /** The punch waiting for the one-time "why we ask for your location" note (before the phone's first prompt). */
  const [explain, setExplain] = useState<"in" | "out" | null>(null);
  const [loc, setLoc] = useState<Loc>({ state: "unknown" });
  /** What was just tapped, shown until the page's data catches up (optimistic). */
  const [local, setLocal] = useState<{ kind: "in" | "out"; at: number } | null>(null);
  // Starts at the server's time (so the first render matches the server's HTML), then follows the browser's clock every second.
  const [now, setNow] = useState(card.serverNow);

  const server = card.record;
  // The tap is shown only until the server's record has it.
  const showIn = local?.kind === "in" && !server?.checkIn;
  const showOut = local?.kind === "out" && !server?.checkOut;
  const checkIn = server?.checkIn ?? (showIn || queued?.kind === "in" ? new Date(local?.at ?? queued?.savedAt ?? now).toISOString() : null);
  const checkOut = server?.checkOut ?? (showOut ? new Date(local!.at).toISOString() : null);
  const open = !!checkIn && !checkOut;

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open]);

  // Check-in opens at 8:00 AM: before then the button is locked, and the clock is followed so it unlocks on time.
  const tooEarly = !checkIn && !checkInOpen(istMinutes(now));
  useEffect(() => {
    if (!tooEarly) return;
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, [tooEarly]);

  // Location permission, for the hint under the button (where the browser can tell without asking).
  useEffect(() => {
    let live = true;
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((p) => {
        if (!live) return;
        setLoc((l) => (l.state === "unknown" ? { state: p.state === "granted" ? "granted" : p.state === "denied" ? "denied" : "prompt" } : l));
        p.onchange = () => live && setLoc({ state: p.state === "granted" ? "granted" : p.state === "denied" ? "denied" : "prompt" });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  /** Sends one punch. Returns "ok", "refused" (the server said no: shown) or "offline" (no connection: keep it). */
  const send = async (kind: "in" | "out"): Promise<"ok" | "refused" | "offline"> => {
    setLocating(true);
    const { fix, state } = await locate();
    setLocating(false);
    setLoc(fix ? { state: "granted", accuracy: Math.round(fix.accuracy) } : { state });
    try {
      const r = await (kind === "in" ? checkInAction(fix) : checkOutAction(fix));
      if (!r.ok) {
        toast.error(r.error);
        return "refused";
      }
      toast.success(r.data.message);
      return "ok";
    } catch {
      return "offline";
    }
  };

  const punch = (kind: "in" | "out", explained = false) => {
    // The phone has not been asked yet on this device: say why first (its own prompt follows from this tap).
    if (!explained && loc.state === "prompt" && !wasExplained()) {
      setExplain(kind);
      return;
    }
    setLocal({ kind, at: Date.now() });
    if (!navigator.onLine) {
      writeQueue({ kind, userId, savedAt: Date.now() });
      return;
    }
    startSaving(async () => {
      const r = await send(kind);
      if (r === "offline") writeQueue({ kind, userId, savedAt: Date.now() });
      else if (r === "refused") setLocal(null);
      else router.refresh();
    });
  };

  // Back online with a kept punch: send it now.
  const flush = useEffectEvent((q: Queued) => {
    startSaving(async () => {
      const r = await send(q.kind);
      if (r === "offline") return;
      writeQueue(null);
      if (r === "refused") setLocal(null);
      router.refresh();
    });
  });
  useEffect(() => {
    if (!online || !queued) return;
    const t = setTimeout(() => flush(queued), 800);
    return () => clearTimeout(t);
  }, [online, queued]);

  const workedMs = checkIn ? (checkOut ? Date.parse(checkOut) : now) - Date.parse(checkIn) : 0;
  const gate = checkoutGate({ workedMs, requiredHours: card.requiredHours, isExtraWork: !!server?.isExtraWork, earlyApproved: card.early?.status === "approved" });
  const onLeave = card.leaveToday === "none";
  const done = !!checkOut;
  const busy = saving || locating || !!queued;
  const label = (idle: string) => (locating ? "Finding your location…" : saving ? "Saving…" : idle);

  const m = server?.method ? METHOD[server.method] : null;
  const marks = [
    card.kind !== "working" && <Badge key="k" tone="purple">{card.holidayName ?? "Weekly off"}</Badge>,
    card.wfhApproved && <Badge key="w" tone="teal">WFH approved</Badge>,
    card.leaveToday && <Badge key="l" tone="blue">{card.leaveToday === "none" ? "On leave" : `Leave: ${card.leaveToday} half`}</Badge>,
    server?.isLate && <Badge key="la" tone="amber">Late</Badge>,
    server?.isEarlyOut && <Badge key="e" tone="amber">Early out</Badge>,
    server?.isExtraWork && <Badge key="x" tone="purple">Extra work</Badge>,
  ].filter(Boolean);

  const accHint = loc.accuracy != null ? accuracyHint(loc.accuracy) : null;
  const locHint = done
    ? null
    : loc.state === "denied"
      ? `${LOCATION_REQUIRED} ${isIos() ? "On iPhone: Settings → Privacy & Security → Location Services → Safari Websites (or this app) → While Using." : "On Android: tap the lock icon by the address, or Settings → Apps → Chrome → Permissions → Location → Allow."}`
      : loc.state === "unavailable"
        ? "Your location could not be found. Turn on location (GPS) and try again. On the office Wi-Fi you can still check in."
        : accHint
          ? accHint.text
          : loc.state === "prompt"
            ? "You will be asked for your location: it is needed to check in and out, and recorded with each."
            : null;
  const hintTone = loc.state === "denied" || loc.state === "unavailable" ? "text-[#b45309]" : accHint ? accHint.tone : "text-gray-500";

  return (
    <section className="att-card att-checkin">
      <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[1.15fr_1.1fr_auto] lg:items-center lg:gap-6">
        <div className="flex items-start gap-4">
          <IconBadge icon={CalendarDays} tone="green" size={20} />
          <div className="min-w-0">
            <p className="text-lg font-extrabold tracking-wide text-[var(--att-primary)]">{formatDayCaps(card.today)}</p>
            <p className="text-sm text-gray-500">
              {card.shift.name} shift · {card.shift.startTime}–{card.shift.endTime} (grace {card.shift.graceMinutes} min)
            </p>
            {marks.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{marks}</div>}
          </div>
        </div>

        <div className="flex items-start gap-4 lg:border-l lg:border-[var(--att-line)] lg:pl-6">
          <span className="hidden lg:inline-grid">
            <IconBadge icon={Clock} tone="grey" size={20} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="text-center lg:text-left">
              <p className="text-[0.7rem] font-bold uppercase tracking-[0.12em] text-gray-500">Time worked</p>
              <p className="att-timer">{formatClockDuration(workedMs / 1000)}</p>
            </div>
            {checkIn && <Line label="Check In" value={istClock12(checkIn)} />}
            {checkOut && <Line label="Check Out" value={istClock12(checkOut)} />}
            {open && !gate.allowed && !queued && (
              <p className="flex items-baseline justify-between gap-4 text-sm" aria-live="polite">
                <span className="text-gray-500">Check out available in</span>
                <span className="font-bold tabular-nums text-[#b45309]">{formatClockDuration(gate.remainingMs / 1000)}</span>
              </p>
            )}
            {server?.checkOut && server.hoursWorked != null && <p className="text-xs text-gray-500">{formatHours(server.hoursWorked)} recorded</p>}
            {server?.place && (
              <p className="flex flex-wrap items-center gap-1.5" data-testid="checkin-place">
                <PlaceBadge place={server.place} area={server.area} distanceM={server.area ? null : server.distanceM} />
                {m && (
                  <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                    <m.icon size={12} aria-hidden /> {m.label}
                  </span>
                )}
              </p>
            )}
            {!server?.place && m && (
              <p className="inline-flex items-center gap-1 text-xs text-gray-500">
                <m.icon size={12} aria-hidden /> {m.label}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 lg:items-end">
          {queued ? (
            <span className="att-queued">
              <CloudOff size={18} aria-hidden /> {queued.kind === "in" ? "Check-in" : "Check-out"} saved: sent when you are back online
            </span>
          ) : done ? (
            <span className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--att-primary-tint)] px-5 py-3 text-sm font-bold text-[var(--att-primary-2)]">
              <CheckCircle2 size={18} aria-hidden /> Done for today
            </span>
          ) : open ? (
            <>
              <button type="button" onClick={() => punch("out")} disabled={busy || !gate.allowed} className={gate.allowed ? "att-btn-in" : "att-btn-out"}>
                {gate.allowed ? <LogOut size={18} aria-hidden /> : <Lock size={16} aria-hidden />} {label("Check Out")}
              </button>
              {!gate.allowed && (
                <p className="text-center text-xs text-gray-500 lg:text-right">
                  Opens after {formatHours(card.requiredHours)} worked (in {formatWait(gate.remainingMs)}).
                  {!card.early && (
                    <>
                      {" "}
                      <button type="button" className="att-link-btn" onClick={() => setAsking(true)}>
                        Need to leave early?
                      </button>
                    </>
                  )}
                </p>
              )}
              {card.early?.status === "pending" && (
                <p className="text-center text-xs text-[#b45309] lg:max-w-[16rem] lg:text-right">
                  Early check-out asked, waiting for {card.approver.replace(/ \(.*\)$/, "")}.{" "}
                  <button type="button" className="att-link-btn" disabled={actPending} onClick={() => act(() => cancelRequestAction("early", card.early!.id))}>
                    Withdraw
                  </button>
                </p>
              )}
              {card.early?.status === "approved" && <p className="text-center text-xs font-semibold text-[var(--att-primary-2)] lg:text-right">Early check-out approved.</p>}
              {card.early?.status === "rejected" && (
                <p className="text-center text-xs text-[var(--att-red)] lg:max-w-[16rem] lg:text-right">Early check-out not approved{card.early.remark ? `: “${card.early.remark}”` : "."}</p>
              )}
            </>
          ) : (
            <button type="button" onClick={() => punch("in")} disabled={busy || onLeave || tooEarly} className={tooEarly ? "att-btn-out" : "att-btn-in"}>
              {tooEarly ? <Lock size={18} aria-hidden /> : <LogIn size={18} aria-hidden />} {tooEarly ? "Check-in opens at 8:00 AM" : label("Check In")}
            </button>
          )}
          {locHint && !queued && (
            <p className={`flex items-start gap-1.5 text-xs lg:max-w-[16rem] lg:text-right ${hintTone}`} data-testid="location-hint">
              <MapPin size={13} className="mt-px shrink-0" aria-hidden /> {locHint}
            </p>
          )}
        </div>
      </div>
      <p className="rounded-b-2xl border-t border-[var(--att-line)] bg-(--att-bg) px-5 py-3 text-xs text-gray-500 sm:px-6">
        {onLeave
          ? "You are on leave today. Cancel the leave on the Leave page if you are working."
          : card.kind !== "working" && !server
            ? "Today is not a working day: checking in records extra work, which you can claim as a comp-off."
            : card.wfhApproved && !server
              ? "Work from home is approved for today. Allow your location when asked: it is recorded with each check-in and check-out."
              : card.officeSet
                ? `Check in from anywhere. Allow your location when asked: it is recorded, and within ${card.officeRadiusM} m of the office (or on the office Wi-Fi) counts as in office.`
                : "Check in from anywhere. Allow your location when asked: it is recorded. The office location has not been set yet, so only the office Wi-Fi counts as in office."}
      </p>
      {asking && <EarlyDialog approver={card.approver} onClose={() => setAsking(false)} />}
      {explain && (
        <Modal title="Allow your location" onClose={() => setExplain(null)}>
          <p className="text-sm text-gray-600">
            Attendance records where you check in and out: {card.officeSet ? `within ${card.officeRadiusM} m of the office (or on the office Wi-Fi) counts as in office.` : "the office location has not been set yet, so only the office Wi-Fi counts as in office."} Your
            phone will now ask for your location. Choose <b>Allow</b> (on iPhone: <b>Allow While Using App</b>; on Android: keep <b>Precise</b> on) so it does not
            ask every time.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExplain(null)}>Not now</button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                try {
                  localStorage.setItem(EXPLAINED, "1");
                } catch {
                  // private window
                }
                const kind = explain;
                setExplain(null);
                punch(kind, true);
              }}
            >
              Allow location and {explain === "in" ? "check in" : "check out"}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function EarlyDialog({ approver, onClose }: { approver: string; onClose: () => void }) {
  const { act, pending } = useAct();
  const [reason, setReason] = useState("");
  return (
    <Modal title="Ask to check out early" onClose={onClose}>
      <p className="text-sm text-gray-600">Goes to {approver}. Once approved, Check Out opens straight away.</p>
      <label className="mt-3 flex flex-col gap-1 text-xs font-semibold text-gray-500">
        Reason
        <textarea className="input" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </label>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={pending || reason.trim().length < 3}
          onClick={async () => {
            const r = await act(() => applyEarlyDepartureAction(reason));
            if (r.ok) onClose();
          }}
        >
          Send request
        </button>
      </div>
    </Modal>
  );
}

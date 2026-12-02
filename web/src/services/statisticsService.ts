// src/services/statisticsService.ts
import {
    collection,
    onSnapshot,
    Timestamp,
    type Unsubscribe,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import { ACTIVE_LISTENER_WINDOW_MS } from "./audienceService";
import type {
    ActiveListenerDevice,
    AppActivityType,
    AppPresenceRecord,
    Career,
    ListeningSessionRecord,
    ListeningSessionType,
    Podcast,
    Program,
    RegisteredAppUser,
    UserProfileType,
} from "../types";

export type StatsRange = "today" | "7d" | "30d" | "all";

export type ProgramDecisionKind =
    | "mantener"
    | "cambiar_horario"
    | "promocionar"
    | "evaluar_retiro"
    | "sin_datos";

export interface ProgramPerformanceRow {
    program: Program;
    liveUniqueUsers: number;
    liveSessions: number;
    liveMinutes: number;
    avgMinutesPerUser: number;
    appOnlyDuringSlotUsers: number;
    podcastPlays: number;
    podcastEpisodesCount: number;
    conversionRate: number | null; // live / (live + appOnlyDuringSlot)
    decision: ProgramDecisionKind;
    decisionLabel: string;
    decisionReason: string;
    suggestedHour: string | null;
}

export interface HourlyBucket {
    hour: number;
    label: string; // "00:00" ... "23:00"
    liveUniqueUsers: number;
    liveMinutes: number;
    appOnlyUniqueUsers: number;
    podcastUniqueUsers: number;
    conversionRate: number;
}

export interface ProfileConversionRow {
    profileType: UserProfileType;
    label: string;
    registeredCount: number;
    liveUsers: number;
    appOnlyUsers: number;
    podcastUsers: number;
    liveMinutes: number;
}

export const PROFILE_LABELS: Record<UserProfileType, string> = {
    estudiante: "Estudiantes",
    egresado: "Egresados",
    docente: "Docentes",
    administrativo: "Administrativos",
    invitado: "Invitados",
    externo: "Externos",
};

export const DAY_SHORT_LABELS: Record<number, string> = {
    1: "Lun",
    2: "Mar",
    3: "Mié",
    4: "Jue",
    5: "Vie",
    6: "Sáb",
    7: "Dom",
};

export const TAB_LABELS: Record<string, string> = {
    inicio: "Inicio",
    calendario: "Calendario",
    podcast: "Podcast",
    buscar: "Buscar",
};

function toDate(value: unknown): Date | null {
    if (value instanceof Timestamp) return value.toDate();
    if (value instanceof Date) return value;
    if (
        typeof value === "object" &&
        value !== null &&
        "seconds" in value &&
        typeof (value as { seconds: unknown }).seconds === "number"
    ) {
        return new Date((value as { seconds: number }).seconds * 1000);
    }
    return null;
}

function normalizeProfile(raw: unknown): UserProfileType | undefined {
    if (raw === "personal_ufps") return "docente";
    if (
        raw === "estudiante" ||
        raw === "egresado" ||
        raw === "docente" ||
        raw === "administrativo" ||
        raw === "invitado" ||
        raw === "externo"
    ) {
        return raw;
    }
    return undefined;
}

export function formatHour24(hour: number): string {
    const clamped = Math.max(0, Math.min(23, Math.floor(hour)));
    return `${String(clamped).padStart(2, "0")}:00`;
}

export function getColombiaTodayKey(date: Date = new Date()): string {
    const fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Bogota",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    });
    return fmt.format(date); // YYYY-MM-DD
}

export function isPresenceActive(record: AppPresenceRecord, nowMs: number = Date.now()): boolean {
    if (!record.lastSeen) return false;
    return nowMs - record.lastSeen.getTime() <= ACTIVE_LISTENER_WINDOW_MS;
}

export function subscribeToAppPresence(
    onData: (records: AppPresenceRecord[]) => void,
    onError?: (err: Error) => void,
): Unsubscribe {
    return onSnapshot(
        collection(db, "appPresence"),
        (snapshot) => {
            const list: AppPresenceRecord[] = snapshot.docs.map((d) => {
                const data = d.data();
                const rawActivity = String(data.activity ?? "browsing");
                const activity: AppActivityType =
                    rawActivity === "live" || rawActivity === "podcast" ? rawActivity : "browsing";
                return {
                    docId: d.id,
                    uid: String(data.uid ?? d.id.split("_")[0] ?? d.id),
                    platform: String(data.platform ?? "ios"),
                    activity,
                    activeTab: String(data.activeTab ?? "inicio"),
                    programId: String(data.programId ?? ""),
                    programName: String(data.programName ?? ""),
                    episodeId: typeof data.episodeId === "string" ? data.episodeId : undefined,
                    lastSeen: toDate(data.lastSeen),
                    name: typeof data.name === "string" ? data.name : undefined,
                    email: typeof data.email === "string" ? data.email : undefined,
                    profileType: normalizeProfile(data.profileType),
                    careerId: typeof data.careerId === "string" ? data.careerId : null,
                    departmentId: typeof data.departmentId === "string" ? data.departmentId : null,
                };
            });
            onData(list);
        },
        (err) => onError?.(err),
    );
}

export function subscribeToListeningSessions(
    onData: (records: ListeningSessionRecord[]) => void,
    onError?: (err: Error) => void,
): Unsubscribe {
    return onSnapshot(
        collection(db, "listeningSessions"),
        (snapshot) => {
            const list: ListeningSessionRecord[] = snapshot.docs.map((d) => {
                const data = d.data();
                const rawType = String(data.type ?? "live");
                const type: ListeningSessionType =
                    rawType === "live" || rawType === "podcast" ? rawType : "app_only";
                return {
                    id: d.id,
                    uid: String(data.uid ?? ""),
                    platform: String(data.platform ?? "ios"),
                    type,
                    activeTab: String(data.activeTab ?? "inicio"),
                    programId: String(data.programId ?? ""),
                    programName: String(data.programName ?? ""),
                    episodeId: typeof data.episodeId === "string" ? data.episodeId : undefined,
                    dateKey: String(data.dateKey ?? ""),
                    dayOfWeek: typeof data.dayOfWeek === "number" ? data.dayOfWeek : 1,
                    hour: typeof data.hour === "number" ? data.hour : 0,
                    startedAt: toDate(data.startedAt),
                    lastHeartbeatAt: toDate(data.lastHeartbeatAt),
                    durationSeconds:
                        typeof data.durationSeconds === "number" && data.durationSeconds > 0
                            ? data.durationSeconds
                            : 15,
                    profileType: normalizeProfile(data.profileType),
                    careerId: typeof data.careerId === "string" ? data.careerId : null,
                    departmentId: typeof data.departmentId === "string" ? data.departmentId : null,
                };
            });
            onData(list);
        },
        (err) => onError?.(err),
    );
}

export function filterSessionsByRange(
    sessions: ListeningSessionRecord[],
    range: StatsRange,
): ListeningSessionRecord[] {
    if (range === "all") return sessions;
    const now = new Date();
    const todayKey = getColombiaTodayKey(now);
    if (range === "today") {
        return sessions.filter((s) => s.dateKey === todayKey);
    }
    const daysBack = range === "7d" ? 7 : 30;
    const cutoff = new Date(now.getTime() - daysBack * 86_400_000);
    const cutoffKey = getColombiaTodayKey(cutoff);
    return sessions.filter((s) => s.dateKey >= cutoffKey);
}

export function buildHourlyBuckets(sessions: ListeningSessionRecord[]): HourlyBucket[] {
    const liveUsersByHour = Array.from({ length: 24 }, () => new Set<string>());
    const liveSecondsByHour = Array.from({ length: 24 }, () => 0);
    const appOnlyUsersByHour = Array.from({ length: 24 }, () => new Set<string>());
    const podcastUsersByHour = Array.from({ length: 24 }, () => new Set<string>());

    for (const s of sessions) {
        const h = Math.max(0, Math.min(23, Math.floor(s.hour)));
        if (s.type === "live") {
            if (s.uid) liveUsersByHour[h].add(s.uid);
            liveSecondsByHour[h] += s.durationSeconds;
        } else if (s.type === "podcast") {
            if (s.uid) podcastUsersByHour[h].add(s.uid);
        } else {
            if (s.uid) appOnlyUsersByHour[h].add(s.uid);
        }
    }

    return Array.from({ length: 24 }, (_, hour) => {
        const liveUniqueUsers = liveUsersByHour[hour].size;
        const appOnlyUniqueUsers = appOnlyUsersByHour[hour].size;
        const podcastUniqueUsers = podcastUsersByHour[hour].size;
        const total = liveUniqueUsers + appOnlyUniqueUsers + podcastUniqueUsers;
        return {
            hour,
            label: formatHour24(hour),
            liveUniqueUsers,
            liveMinutes: Math.round(liveSecondsByHour[hour] / 60),
            appOnlyUniqueUsers,
            podcastUniqueUsers,
            conversionRate: total > 0 ? Math.round((liveUniqueUsers / total) * 100) : 0,
        };
    });
}

/** 7 days (index 0 = Lunes ... 6 = Domingo) x 24 hours matrix of unique live listeners. */
export function buildWeeklyHeatmap(sessions: ListeningSessionRecord[]): number[][] {
    const sets = Array.from({ length: 7 }, () =>
        Array.from({ length: 24 }, () => new Set<string>()),
    );
    for (const s of sessions) {
        if (s.type !== "live" || !s.uid) continue;
        const dIdx = Math.max(0, Math.min(6, (s.dayOfWeek || 1) - 1));
        const hIdx = Math.max(0, Math.min(23, Math.floor(s.hour)));
        sets[dIdx][hIdx].add(s.uid);
    }
    return sets.map((row) => row.map((set) => set.size));
}

function programScheduledHours(program: Program): number[] {
    const [hh, mm] = (program.startTime || "00:00").split(":").map(Number);
    const startMin = (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0);
    const endMin = startMin + Math.max(program.durationMinutes || 60, 1);
    const hours = new Set<number>();
    for (let m = startMin; m < endMin; m += 30) {
        hours.add(Math.floor((m % 1440) / 60));
    }
    return Array.from(hours);
}

export function buildProgramPerformance(
    programs: Program[],
    sessions: ListeningSessionRecord[],
    podcasts: Podcast[],
    hourlyBuckets: HourlyBucket[],
): ProgramPerformanceRow[] {
    const activePrograms = programs.filter((p) => p.active);

    // Find top peak hour across the whole station for rescheduling suggestions
    const peakBucket = hourlyBuckets.reduce<HourlyBucket | null>(
        (best, curr) => (!best || curr.liveUniqueUsers > best.liveUniqueUsers ? curr : best),
        null,
    );
    const peakHourLabel =
        peakBucket && peakBucket.liveUniqueUsers > 0 ? peakBucket.label : null;

    // Pre-aggregate podcast plays per program
    const podcastStats = new Map<string, { plays: number; count: number }>();
    for (const ep of podcasts) {
        if (!ep.active) continue;
        const key = ep.programId || ep.programName;
        const prev = podcastStats.get(key) ?? { plays: 0, count: 0 };
        prev.plays += ep.playCount ?? 0;
        prev.count += 1;
        podcastStats.set(key, prev);
    }

    const totalLiveSessions = sessions.filter((s) => s.type === "live").length;

    const rawRows = activePrograms.map((program) => {
        const scheduledHours = new Set(programScheduledHours(program));
        const scheduledDays = new Set(program.days);

        const liveMatches = sessions.filter(
            (s) =>
                s.type === "live" &&
                (s.programId === program.id ||
                    (s.programName &&
                        s.programName.toLowerCase() === program.name.toLowerCase())),
        );

        const appOnlyInSlot = sessions.filter(
            (s) =>
                s.type !== "live" &&
                scheduledDays.has(s.dayOfWeek) &&
                scheduledHours.has(s.hour),
        );

        const liveUids = new Set(liveMatches.map((s) => s.uid).filter(Boolean));
        const appOnlyUids = new Set(appOnlyInSlot.map((s) => s.uid).filter(Boolean));
        const liveSeconds = liveMatches.reduce((acc, s) => acc + s.durationSeconds, 0);
        const liveMinutes = Math.round(liveSeconds / 60);
        const avgMinutesPerUser =
            liveUids.size > 0 ? Math.round((liveSeconds / 60 / liveUids.size) * 10) / 10 : 0;

        const pod = podcastStats.get(program.id) ?? podcastStats.get(program.name) ?? { plays: 0, count: 0 };
        const totalPotential = liveUids.size + appOnlyUids.size;
        const conversionRate =
            totalPotential > 0 ? Math.round((liveUids.size / totalPotential) * 100) : null;

        return {
            program,
            liveUniqueUsers: liveUids.size,
            liveSessions: liveMatches.length,
            liveMinutes,
            avgMinutesPerUser,
            appOnlyDuringSlotUsers: appOnlyUids.size,
            podcastPlays: pod.plays,
            podcastEpisodesCount: pod.count,
            conversionRate,
        };
    });

    const avgLiveUsers =
        rawRows.length > 0
            ? rawRows.reduce((acc, r) => acc + r.liveUniqueUsers, 0) / rawRows.length
            : 0;

    return rawRows
        .map((row): ProgramPerformanceRow => {
            if (totalLiveSessions === 0 && row.podcastPlays === 0 && row.appOnlyDuringSlotUsers === 0) {
                return {
                    ...row,
                    decision: "sin_datos",
                    decisionLabel: "Recopilando datos",
                    decisionReason:
                        "Aún no hay sesiones registradas en este período para emitir una recomendación.",
                    suggestedHour: null,
                };
            }

            // 1. High audience -> Keep & strengthen
            if (row.liveUniqueUsers >= Math.max(2, avgLiveUsers) && row.avgMinutesPerUser >= 3) {
                return {
                    ...row,
                    decision: "mantener",
                    decisionLabel: "Mantener / Potenciar",
                    decisionReason: `Buena respuesta en vivo (${row.liveUniqueUsers} oyentes, ${row.avgMinutesPerUser} min promedio). Horario consolidado.`,
                    suggestedHour: null,
                };
            }

            // 2. High app traffic during slot, low live conversion -> Promote in app
            if (
                row.appOnlyDuringSlotUsers >= 2 &&
                (row.conversionRate === null || row.conversionRate < 35)
            ) {
                return {
                    ...row,
                    decision: "promocionar",
                    decisionLabel: "Promocionar en app",
                    decisionReason: `Hubo ${row.appOnlyDuringSlotUsers} usuarios activos en la app durante su franja (${row.program.startTime}) sin sintonizar en vivo.`,
                    suggestedHour: null,
                };
            }

            // 3. Strong podcast interest but weak live audience -> Reschedule
            if (row.podcastPlays >= 3 && row.liveUniqueUsers < Math.max(2, avgLiveUsers * 0.7)) {
                return {
                    ...row,
                    decision: "cambiar_horario",
                    decisionLabel: "Cambiar de horario",
                    decisionReason: `Tiene ${row.podcastPlays} reproducciones en podcast pero baja escucha en vivo a las ${row.program.startTime}.${
                        peakHourLabel ? ` Considera moverlo hacia las ${peakHourLabel}.` : ""
                    }`,
                    suggestedHour: peakHourLabel,
                };
            }

            // 4. Very low live & podcast engagement while station has traffic -> Evaluate restructuring / removal
            if (row.liveUniqueUsers === 0 && row.podcastPlays <= 1 && totalLiveSessions >= 3) {
                return {
                    ...row,
                    decision: "evaluar_retiro",
                    decisionLabel: "Evaluar cambio o retiro",
                    decisionReason: `Sin oyentes en vivo ni tracción en podcast en este período. Revisa pertinencia del formato o franja (${row.program.startTime}).`,
                    suggestedHour: peakHourLabel,
                };
            }

            // 5. Below average live -> Suggest rescheduling
            if (row.liveUniqueUsers < avgLiveUsers) {
                return {
                    ...row,
                    decision: "cambiar_horario",
                    decisionLabel: "Evaluar horario",
                    decisionReason: `Audiencia por debajo del promedio de la emisora (${row.liveUniqueUsers} oyentes en vivo).${
                        peakHourLabel ? ` Franja pico actual: ${peakHourLabel}.` : ""
                    }`,
                    suggestedHour: peakHourLabel,
                };
            }

            return {
                ...row,
                decision: "mantener",
                decisionLabel: "Mantener",
                decisionReason: `Rendimiento estable dentro del promedio de la emisora (${row.liveUniqueUsers} oyentes en vivo).`,
                suggestedHour: null,
            };
        })
        .sort((a, b) => {
            if (b.liveUniqueUsers !== a.liveUniqueUsers) return b.liveUniqueUsers - a.liveUniqueUsers;
            if (b.liveMinutes !== a.liveMinutes) return b.liveMinutes - a.liveMinutes;
            return b.podcastPlays - a.podcastPlays;
        });
}

export function buildProfileConversion(
    users: RegisteredAppUser[],
    sessions: ListeningSessionRecord[],
): ProfileConversionRow[] {
    const profiles: UserProfileType[] = [
        "estudiante",
        "egresado",
        "docente",
        "administrativo",
        "invitado",
        "externo",
    ];
    const userProfileByUid = new Map<string, UserProfileType>();
    for (const u of users) {
        userProfileByUid.set(u.uid, u.profileType);
    }

    return profiles.map((pt) => {
        const registeredCount = users.filter((u) => u.profileType === pt).length;
        const liveUids = new Set<string>();
        const appOnlyUids = new Set<string>();
        const podcastUids = new Set<string>();
        let liveSeconds = 0;

        for (const s of sessions) {
            const resolved = s.profileType ?? userProfileByUid.get(s.uid) ?? "invitado";
            if (resolved !== pt) continue;
            if (s.type === "live") {
                if (s.uid) liveUids.add(s.uid);
                liveSeconds += s.durationSeconds;
            } else if (s.type === "podcast") {
                if (s.uid) podcastUids.add(s.uid);
            } else {
                if (s.uid) appOnlyUids.add(s.uid);
            }
        }

        return {
            profileType: pt,
            label: PROFILE_LABELS[pt],
            registeredCount,
            liveUsers: liveUids.size,
            appOnlyUsers: appOnlyUids.size,
            podcastUsers: podcastUids.size,
            liveMinutes: Math.round(liveSeconds / 60),
        };
    });
}

export function buildRealtimeSnapshot(
    presenceRecords: AppPresenceRecord[],
    legacyListeners: ActiveListenerDevice[],
    nowMs: number = Date.now(),
): {
    totalActiveUsers: number;
    liveUsers: number;
    podcastUsers: number;
    browsingOnlyUsers: number;
    nonLiveUsers: number;
    liveConversionPct: number;
    tabCounts: Record<string, number>;
    activeRecords: AppPresenceRecord[];
} {
    const activePresence = presenceRecords.filter((r) => isPresenceActive(r, nowMs));

    // Merge by uid (prefer live > podcast > browsing if user has multiple devices)
    const priority: Record<AppActivityType, number> = { live: 3, podcast: 2, browsing: 1 };
    const byUid = new Map<string, AppPresenceRecord>();

    for (const rec of activePresence) {
        const existing = byUid.get(rec.uid);
        if (!existing || priority[rec.activity] > priority[existing.activity]) {
            byUid.set(rec.uid, rec);
        }
    }

    // Also include any active legacy `listeners` doc whose uid isn't yet in `appPresence`
    for (const l of legacyListeners) {
        if (!l.lastSeen || nowMs - l.lastSeen.getTime() > ACTIVE_LISTENER_WINDOW_MS) continue;
        const platform = (l.platform || "ios").toLowerCase();
        if (platform !== "ios" && platform !== "app") continue;
        if (!byUid.has(l.uid)) {
            byUid.set(l.uid, {
                docId: l.docId,
                uid: l.uid,
                platform,
                activity: "live",
                activeTab: "inicio",
                programId: "",
                programName: "En vivo 95.2 FM",
                lastSeen: l.lastSeen,
                name: l.name,
                email: l.email,
                profileType: l.profileType,
                careerId: l.careerId,
                departmentId: l.departmentId,
            });
        }
    }

    const merged = Array.from(byUid.values());
    let liveUsers = 0;
    let podcastUsers = 0;
    let browsingOnlyUsers = 0;
    const tabCounts: Record<string, number> = {
        inicio: 0,
        calendario: 0,
        podcast: 0,
        buscar: 0,
    };

    for (const r of merged) {
        if (r.activity === "live") liveUsers += 1;
        else if (r.activity === "podcast") podcastUsers += 1;
        else browsingOnlyUsers += 1;

        if (r.activity !== "live") {
            const tab = r.activeTab in tabCounts ? r.activeTab : "inicio";
            tabCounts[tab] += 1;
        }
    }

    const totalActiveUsers = merged.length;
    const nonLiveUsers = podcastUsers + browsingOnlyUsers;
    const liveConversionPct =
        totalActiveUsers > 0 ? Math.round((liveUsers / totalActiveUsers) * 100) : 0;

    return {
        totalActiveUsers,
        liveUsers,
        podcastUsers,
        browsingOnlyUsers,
        nonLiveUsers,
        liveConversionPct,
        tabCounts,
        activeRecords: merged,
    };
}

export function buildFacultyBreakdown(
    sessions: ListeningSessionRecord[],
    users: RegisteredAppUser[],
    careers: Career[],
): { faculty: string; liveUsers: number; appOnlyUsers: number; liveMinutes: number }[] {
    const careerById = new Map(careers.map((c) => [c.id, c]));
    const userByUid = new Map(users.map((u) => [u.uid, u]));
    const map = new Map<
        string,
        { liveUids: Set<string>; appOnlyUids: Set<string>; liveSeconds: number }
    >();

    for (const s of sessions) {
        const user = userByUid.get(s.uid);
        const careerId = s.careerId ?? user?.careerId ?? null;
        const career = careerId ? careerById.get(careerId) : undefined;
        const faculty = career?.faculty || user?.faculty || "Sin facultad / Externos";

        const bucket = map.get(faculty) ?? {
            liveUids: new Set<string>(),
            appOnlyUids: new Set<string>(),
            liveSeconds: 0,
        };
        if (s.type === "live") {
            if (s.uid) bucket.liveUids.add(s.uid);
            bucket.liveSeconds += s.durationSeconds;
        } else {
            if (s.uid) bucket.appOnlyUids.add(s.uid);
        }
        map.set(faculty, bucket);
    }

    return Array.from(map.entries())
        .map(([faculty, data]) => ({
            faculty,
            liveUsers: data.liveUids.size,
            appOnlyUsers: data.appOnlyUids.size,
            liveMinutes: Math.round(data.liveSeconds / 60),
        }))
        .sort((a, b) => b.liveUsers + b.appOnlyUsers - (a.liveUsers + a.appOnlyUsers))
        .slice(0, 8);
}

export function exportProgramStatsCSV(rows: ProgramPerformanceRow[], rangeLabel: string): void {
    const header = [
        "Programa",
        "Días",
        "Horario (24h)",
        "Duración (min)",
        "Oyentes únicos en vivo",
        "Minutos en vivo",
        "Promedio min/oyente",
        "Usuarios en app sin en vivo (misma franja)",
        "Conversión en vivo (%)",
        "Reproducciones Podcast",
        "Decisión sugerida",
        "Justificación",
    ];

    const escape = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

    const lines = [
        header.map(escape).join(","),
        ...rows.map((r) =>
            [
                r.program.name,
                r.program.days.map((d) => DAY_SHORT_LABELS[d] ?? d).join(" "),
                r.program.startTime,
                r.program.durationMinutes,
                r.liveUniqueUsers,
                r.liveMinutes,
                r.avgMinutesPerUser,
                r.appOnlyDuringSlotUsers,
                r.conversionRate === null ? "N/A" : `${r.conversionRate}%`,
                r.podcastPlays,
                r.decisionLabel,
                r.decisionReason,
            ]
                .map(escape)
                .join(","),
        ),
    ];

    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `estadisticas-ufps-radio-${rangeLabel}-${getColombiaTodayKey()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

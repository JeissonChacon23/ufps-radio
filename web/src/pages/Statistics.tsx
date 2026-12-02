// src/pages/Statistics.tsx
import { useEffect, useMemo, useState } from "react";
import { subscribeToListeners, subscribeToRegisteredUsers } from "../services/audienceService";
import { listCareers } from "../services/careersService";
import { observePodcasts } from "../services/podcastsService";
import { listPrograms } from "../services/programsService";
import {
    buildFacultyBreakdown,
    buildHourlyBuckets,
    buildProfileConversion,
    buildProgramPerformance,
    buildRealtimeSnapshot,
    buildWeeklyHeatmap,
    DAY_SHORT_LABELS,
    exportProgramStatsCSV,
    filterSessionsByRange,
    subscribeToAppPresence,
    subscribeToListeningSessions,
    TAB_LABELS,
    type ProgramDecisionKind,
    type StatsRange,
} from "../services/statisticsService";
import type {
    ActiveListenerDevice,
    AppPresenceRecord,
    Career,
    ListeningSessionRecord,
    Podcast,
    Program,
    RegisteredAppUser,
} from "../types";

const RANGE_OPTIONS: { value: StatsRange; label: string }[] = [
    { value: "today", label: "Hoy" },
    { value: "7d", label: "Últimos 7 días" },
    { value: "30d", label: "Últimos 30 días" },
    { value: "all", label: "Histórico" },
];

const DECISION_STYLES: Record<
    ProgramDecisionKind,
    { bg: string; color: string; border: string }
> = {
    mantener: { bg: "#ecfdf3", color: "#15803d", border: "#bbf7d0" },
    cambiar_horario: { bg: "#fefce8", color: "#a16207", border: "#fde047" },
    promocionar: { bg: "#fff7ed", color: "#c2410c", border: "#fdba74" },
    evaluar_retiro: { bg: "#fef2f2", color: "#b91c1c", border: "#fecaca" },
    sin_datos: { bg: "#f4f4f6", color: "#6b6b70", border: "#e3e3e8" },
};

export default function Statistics() {
    const [range, setRange] = useState<StatsRange>("7d");
    const [nowMs, setNowMs] = useState<number>(() => Date.now());
    const [decisionFilter, setDecisionFilter] = useState<ProgramDecisionKind | "all">("all");

    const [presence, setPresence] = useState<AppPresenceRecord[]>([]);
    const [legacyListeners, setLegacyListeners] = useState<ActiveListenerDevice[]>([]);
    const [sessions, setSessions] = useState<ListeningSessionRecord[]>([]);
    const [programs, setPrograms] = useState<Program[]>([]);
    const [podcasts, setPodcasts] = useState<Podcast[]>([]);
    const [users, setUsers] = useState<RegisteredAppUser[]>([]);
    const [careers, setCareers] = useState<Career[]>([]);
    const [loading, setLoading] = useState(true);

    // Tick every 15s to keep active presence windows fresh
    useEffect(() => {
        const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
        return () => window.clearInterval(id);
    }, []);

    useEffect(() => {
        let mounted = true;
        Promise.all([listPrograms(), listCareers()])
            .then(([progs, cars]) => {
                if (!mounted) return;
                setPrograms(progs);
                setCareers(cars);
            })
            .catch((e) => console.error("Error cargando programas/carreras:", e))
            .finally(() => {
                if (mounted) setLoading(false);
            });

        const unsubPresence = subscribeToAppPresence(setPresence);
        const unsubListeners = subscribeToListeners(setLegacyListeners);
        const unsubSessions = subscribeToListeningSessions(setSessions);
        const unsubUsers = subscribeToRegisteredUsers(setUsers);
        const unsubPodcasts = observePodcasts(setPodcasts, () => {});

        return () => {
            mounted = false;
            unsubPresence();
            unsubListeners();
            unsubSessions();
            unsubUsers();
            unsubPodcasts();
        };
    }, []);

    const realtime = useMemo(
        () => buildRealtimeSnapshot(presence, legacyListeners, nowMs),
        [presence, legacyListeners, nowMs],
    );

    const filteredSessions = useMemo(
        () => filterSessionsByRange(sessions, range),
        [sessions, range],
    );

    const hourlyBuckets = useMemo(
        () => buildHourlyBuckets(filteredSessions),
        [filteredSessions],
    );

    const heatmap = useMemo(
        () => buildWeeklyHeatmap(filteredSessions),
        [filteredSessions],
    );

    const programRows = useMemo(
        () => buildProgramPerformance(programs, filteredSessions, podcasts, hourlyBuckets),
        [programs, filteredSessions, podcasts, hourlyBuckets],
    );

    const visibleProgramRows = useMemo(
        () =>
            decisionFilter === "all"
                ? programRows
                : programRows.filter((r) => r.decision === decisionFilter),
        [programRows, decisionFilter],
    );

    const profileRows = useMemo(
        () => buildProfileConversion(users, filteredSessions),
        [users, filteredSessions],
    );

    const facultyRows = useMemo(
        () => buildFacultyBreakdown(filteredSessions, users, careers),
        [filteredSessions, users, careers],
    );

    // Aggregate KPIs for selected range
    const kpis = useMemo(() => {
        const liveSessions = filteredSessions.filter((s) => s.type === "live");
        const appOnlySessions = filteredSessions.filter((s) => s.type === "app_only");
        const podcastSessions = filteredSessions.filter((s) => s.type === "podcast");

        const liveUniqueUids = new Set(liveSessions.map((s) => s.uid).filter(Boolean));
        const appOnlyUniqueUids = new Set(appOnlySessions.map((s) => s.uid).filter(Boolean));
        const allActiveUids = new Set(filteredSessions.map((s) => s.uid).filter(Boolean));

        const totalLiveMinutes = Math.round(
            liveSessions.reduce((acc, s) => acc + s.durationSeconds, 0) / 60,
        );
        const avgMinutesPerListener =
            liveUniqueUids.size > 0
                ? Math.round((totalLiveMinutes / liveUniqueUids.size) * 10) / 10
                : 0;

        const totalPodcastPlays = podcasts
            .filter((p) => p.active)
            .reduce((acc, p) => acc + (p.playCount ?? 0), 0);

        const peakHour = hourlyBuckets.reduce(
            (best, cur) => (cur.liveUniqueUsers > best.liveUniqueUsers ? cur : best),
            hourlyBuckets[0],
        );

        const dayTotals = heatmap.map((row, idx) => ({
            day: DAY_SHORT_LABELS[idx + 1],
            total: row.reduce((a, b) => a + b, 0),
        }));
        const peakDay = dayTotals.reduce(
            (best, cur) => (cur.total > best.total ? cur : best),
            dayTotals[0],
        );

        const liveConversion =
            allActiveUids.size > 0
                ? Math.round((liveUniqueUids.size / allActiveUids.size) * 100)
                : 0;

        return {
            liveUniqueCount: liveUniqueUids.size,
            appOnlyUniqueCount: appOnlyUniqueUids.size,
            podcastSessionsCount: podcastSessions.length,
            totalLiveMinutes,
            avgMinutesPerListener,
            totalPodcastPlays,
            peakHourLabel: peakHour && peakHour.liveUniqueUsers > 0 ? peakHour.label : "Sin datos",
            peakDayLabel: peakDay && peakDay.total > 0 ? peakDay.day : "Sin datos",
            liveConversion,
        };
    }, [filteredSessions, podcasts, hourlyBuckets, heatmap]);

    const maxHourlyUsers = useMemo(
        () =>
            Math.max(
                1,
                ...hourlyBuckets.map(
                    (b) => b.liveUniqueUsers + b.appOnlyUniqueUsers + b.podcastUniqueUsers,
                ),
            ),
        [hourlyBuckets],
    );

    const maxHeatmapValue = useMemo(
        () => Math.max(1, ...heatmap.flat()),
        [heatmap],
    );

    const decisionCounts = useMemo(() => {
        const counts: Record<ProgramDecisionKind, number> = {
            mantener: 0,
            cambiar_horario: 0,
            promocionar: 0,
            evaluar_retiro: 0,
            sin_datos: 0,
        };
        for (const r of programRows) counts[r.decision] += 1;
        return counts;
    }, [programRows]);

    const rangeLabel = RANGE_OPTIONS.find((o) => o.value === range)?.label ?? range;

    return (
        <>
            {/* Encabezado y selector de período */}
            <div
                className="section-head"
                style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                }}
            >
                <div>
                    <h1 style={{ margin: 0, fontSize: 26 }}>Estadísticas de Audiencia y Programación</h1>
                    <p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: 14 }}>
                        Monitoreo sincronizado con la app iOS para decidir cambios de horario, promoción o retiro de programas.
                    </p>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <div
                        style={{
                            display: "inline-flex",
                            background: "var(--surface)",
                            border: "1px solid var(--border)",
                            borderRadius: 10,
                            padding: 3,
                            gap: 2,
                        }}
                    >
                        {RANGE_OPTIONS.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                onClick={() => setRange(opt.value)}
                                style={{
                                    border: "none",
                                    borderRadius: 8,
                                    padding: "6px 12px",
                                    fontSize: 13,
                                    fontWeight: 600,
                                    cursor: "pointer",
                                    background: range === opt.value ? "var(--primary)" : "transparent",
                                    color: range === opt.value ? "#fff" : "var(--muted)",
                                }}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>

                    <button
                        type="button"
                        className="ghost"
                        onClick={() => exportProgramStatsCSV(programRows, range)}
                        disabled={programRows.length === 0}
                    >
                        Exportar CSV
                    </button>
                </div>
            </div>

            {/* BLOQUE 1: TIEMPO REAL (En vivo vs En la app SIN escuchar en vivo) */}
            <section
                className="card"
                style={{
                    gridColumn: "1 / -1",
                    borderLeft: "4px solid var(--primary)",
                }}
            >
                <div
                    style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 14,
                    }}
                >
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span className="brand-dot" aria-hidden="true" />
                        <h2 style={{ margin: 0, fontSize: 18 }}>Actividad en Tiempo Real (App iOS)</h2>
                    </div>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>
                        Ventana activa: últimos 2.5 min · Conversión a señal en vivo:{" "}
                        <strong style={{ color: "var(--text)" }}>{realtime.liveConversionPct}%</strong>
                    </span>
                </div>

                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                        gap: 12,
                    }}
                >
                    <StatBox
                        title="Total activos en la app"
                        value={realtime.totalActiveUsers}
                        subtitle="Dispositivos con la app abierta o reproduciendo"
                        accent="#1c1c1e"
                    />
                    <StatBox
                        title="Escuchando en vivo (95.2 FM)"
                        value={realtime.liveUsers}
                        subtitle={`${realtime.liveConversionPct}% de los usuarios activos ahora`}
                        accent="#d91023"
                    />
                    <StatBox
                        title="En la app SIN escuchar en vivo"
                        value={realtime.nonLiveUsers}
                        subtitle={`${realtime.browsingOnlyUsers} navegando · ${realtime.podcastUsers} en podcast`}
                        accent="#d97706"
                    />
                    <div
                        style={{
                            background: "var(--bg)",
                            borderRadius: 12,
                            padding: 14,
                            border: "1px solid var(--border)",
                        }}
                    >
                        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 8 }}>
                            Dónde están los que NO escuchan en vivo
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                            {Object.entries(realtime.tabCounts).map(([tab, count]) => (
                                <div
                                    key={tab}
                                    style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                        fontSize: 13,
                                        background: "var(--surface)",
                                        padding: "4px 8px",
                                        borderRadius: 6,
                                    }}
                                >
                                    <span>{TAB_LABELS[tab] ?? tab}</span>
                                    <strong>{count}</strong>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </section>

            {/* BLOQUE 2: KPIs DEL PERÍODO */}
            <section
                style={{
                    gridColumn: "1 / -1",
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                    gap: 12,
                }}
            >
                <KpiCard
                    label={`Oyentes únicos en vivo (${rangeLabel})`}
                    value={String(kpis.liveUniqueCount)}
                    detail={`${kpis.totalLiveMinutes} min acumulados · ${kpis.avgMinutesPerListener} min/oyente`}
                />
                <KpiCard
                    label="Usuarios en app sin en vivo"
                    value={String(kpis.appOnlyUniqueCount)}
                    detail={`Conversión histórica a en vivo: ${kpis.liveConversion}%`}
                />
                <KpiCard
                    label="Hora pico de escucha (24h)"
                    value={kpis.peakHourLabel}
                    detail={`Día con mayor audiencia: ${kpis.peakDayLabel}`}
                />
                <KpiCard
                    label="Demanda en Podcast"
                    value={String(kpis.totalPodcastPlays)}
                    detail={`${kpis.podcastSessionsCount} sesiones registradas en ${rangeLabel.toLowerCase()}`}
                />
            </section>

            {/* BLOQUE 3: GRÁFICA POR HORA (00:00 - 23:00) EN VIVO VS APP SIN EN VIVO */}
            <section className="card" style={{ gridColumn: "1 / -1" }}>
                <div
                    style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        marginBottom: 14,
                    }}
                >
                    <div>
                        <h2 style={{ margin: 0, fontSize: 18 }}>
                            Audiencia por Hora del Día (Formato 24h · Colombia)
                        </h2>
                        <p style={{ margin: "2px 0 0", fontSize: 13, color: "var(--muted)" }}>
                            Compara cuántos usuarios escuchan la señal en vivo frente a quienes usan la app sin sintonizar en vivo en cada franja horaria.
                        </p>
                    </div>
                    <div style={{ display: "flex", gap: 14, fontSize: 12, fontWeight: 600 }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <span style={{ width: 10, height: 10, borderRadius: 3, background: "#d91023" }} />
                            En vivo
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <span style={{ width: 10, height: 10, borderRadius: 3, background: "#f59e0b" }} />
                            En app sin en vivo
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <span style={{ width: 10, height: 10, borderRadius: 3, background: "#6366f1" }} />
                            Podcast
                        </span>
                    </div>
                </div>

                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(24, minmax(22px, 1fr))",
                        gap: 4,
                        alignItems: "end",
                        height: 190,
                        paddingTop: 12,
                        overflowX: "auto",
                    }}
                >
                    {hourlyBuckets.map((b) => {
                        const liveH = Math.round((b.liveUniqueUsers / maxHourlyUsers) * 140);
                        const appOnlyH = Math.round((b.appOnlyUniqueUsers / maxHourlyUsers) * 140);
                        const podH = Math.round((b.podcastUniqueUsers / maxHourlyUsers) * 140);
                        const total = b.liveUniqueUsers + b.appOnlyUniqueUsers + b.podcastUniqueUsers;
                        return (
                            <div
                                key={b.hour}
                                title={`${b.label} — En vivo: ${b.liveUniqueUsers} (${b.liveMinutes} min) · En app sin en vivo: ${b.appOnlyUniqueUsers} · Podcast: ${b.podcastUniqueUsers} · Conversión: ${b.conversionRate}%`}
                                style={{
                                    display: "flex",
                                    flexDirection: "column",
                                    alignItems: "center",
                                    gap: 4,
                                    height: "100%",
                                    justifyContent: "flex-end",
                                }}
                            >
                                <span style={{ fontSize: 10, color: "var(--muted)", fontWeight: 600 }}>
                                    {total > 0 ? total : ""}
                                </span>
                                <div
                                    style={{
                                        width: "100%",
                                        maxWidth: 24,
                                        display: "flex",
                                        flexDirection: "column-reverse",
                                        borderRadius: 5,
                                        overflow: "hidden",
                                        background: "var(--bg)",
                                        minHeight: 4,
                                    }}
                                >
                                    {b.liveUniqueUsers > 0 && (
                                        <div style={{ height: Math.max(liveH, 4), background: "#d91023" }} />
                                    )}
                                    {b.appOnlyUniqueUsers > 0 && (
                                        <div style={{ height: Math.max(appOnlyH, 4), background: "#f59e0b" }} />
                                    )}
                                    {b.podcastUniqueUsers > 0 && (
                                        <div style={{ height: Math.max(podH, 4), background: "#6366f1" }} />
                                    )}
                                </div>
                                <span style={{ fontSize: 10, color: "var(--muted)" }}>
                                    {String(b.hour).padStart(2, "0")}
                                </span>
                            </div>
                        );
                    })}
                </div>
            </section>

            {/* BLOQUE 4: RECOMENDACIONES PARA TOMA DE DECISIONES POR PROGRAMA */}
            <section className="card" style={{ gridColumn: "1 / -1" }}>
                <div
                    style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        marginBottom: 14,
                    }}
                >
                    <div>
                        <h2 style={{ margin: 0, fontSize: 18 }}>
                            Rendimiento de Programas y Decisiones Sugeridas
                        </h2>
                        <p style={{ margin: "2px 0 0", fontSize: 13, color: "var(--muted)" }}>
                            Evalúa qué programas mantener, mover a una franja con mayor audiencia, promocionar entre usuarios activos de la app o reestructurar.
                        </p>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {(
                            [
                                ["all", `Todos (${programRows.length})`],
                                ["mantener", `Mantener (${decisionCounts.mantener})`],
                                ["cambiar_horario", `Cambiar horario (${decisionCounts.cambiar_horario})`],
                                ["promocionar", `Promocionar (${decisionCounts.promocionar})`],
                                ["evaluar_retiro", `Evaluar retiro (${decisionCounts.evaluar_retiro})`],
                            ] as const
                        ).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => setDecisionFilter(key)}
                                style={{
                                    border: "1px solid var(--border)",
                                    borderRadius: 999,
                                    padding: "5px 11px",
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: "pointer",
                                    background:
                                        decisionFilter === key ? "var(--primary-soft)" : "var(--surface)",
                                    color: decisionFilter === key ? "var(--primary)" : "var(--muted)",
                                }}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>

                {loading ? (
                    <p style={{ color: "var(--muted)" }}>Cargando estadísticas…</p>
                ) : visibleProgramRows.length === 0 ? (
                    <p style={{ color: "var(--muted)" }}>No hay programas en esta categoría.</p>
                ) : (
                    <div style={{ overflowX: "auto" }}>
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                            <thead>
                                <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "left" }}>
                                    <th style={{ padding: "10px 8px" }}>Programa</th>
                                    <th style={{ padding: "10px 8px" }}>Horario (24h)</th>
                                    <th style={{ padding: "10px 8px" }}>Oyentes en vivo</th>
                                    <th style={{ padding: "10px 8px" }}>Min. escuchados</th>
                                    <th style={{ padding: "10px 8px" }}>En app sin en vivo</th>
                                    <th style={{ padding: "10px 8px" }}>Podcasts (plays)</th>
                                    <th style={{ padding: "10px 8px" }}>Decisión sugerida</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleProgramRows.map((row) => {
                                    const badge = DECISION_STYLES[row.decision];
                                    return (
                                        <tr
                                            key={row.program.id}
                                            style={{ borderBottom: "1px solid var(--border)" }}
                                        >
                                            <td style={{ padding: "10px 8px", fontWeight: 600 }}>
                                                <div>{row.program.name}</div>
                                                {row.program.collective && (
                                                    <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 400 }}>
                                                        {row.program.collective}
                                                    </div>
                                                )}
                                            </td>
                                            <td style={{ padding: "10px 8px", whiteSpace: "nowrap" }}>
                                                <div>
                                                    <strong>{row.program.startTime}</strong> · {row.program.durationMinutes} min
                                                </div>
                                                <div style={{ fontSize: 11, color: "var(--muted)" }}>
                                                    {row.program.days.map((d) => DAY_SHORT_LABELS[d]).join(", ")}
                                                </div>
                                            </td>
                                            <td style={{ padding: "10px 8px" }}>
                                                <strong>{row.liveUniqueUsers}</strong>
                                                {row.conversionRate !== null && (
                                                    <div style={{ fontSize: 11, color: "var(--muted)" }}>
                                                        Conv. {row.conversionRate}%
                                                    </div>
                                                )}
                                            </td>
                                            <td style={{ padding: "10px 8px" }}>
                                                <strong>{row.liveMinutes} min</strong>
                                                <div style={{ fontSize: 11, color: "var(--muted)" }}>
                                                    Prom. {row.avgMinutesPerUser} min/oyente
                                                </div>
                                            </td>
                                            <td style={{ padding: "10px 8px" }}>
                                                <strong>{row.appOnlyDuringSlotUsers}</strong>
                                                <div style={{ fontSize: 11, color: "var(--muted)" }}>
                                                    en su franja
                                                </div>
                                            </td>
                                            <td style={{ padding: "10px 8px" }}>
                                                <strong>{row.podcastPlays}</strong>
                                                <div style={{ fontSize: 11, color: "var(--muted)" }}>
                                                    {row.podcastEpisodesCount} ep.
                                                </div>
                                            </td>
                                            <td style={{ padding: "10px 8px", maxWidth: 320 }}>
                                                <span
                                                    style={{
                                                        display: "inline-block",
                                                        padding: "3px 9px",
                                                        borderRadius: 999,
                                                        fontSize: 11,
                                                        fontWeight: 700,
                                                        background: badge.bg,
                                                        color: badge.color,
                                                        border: `1px solid ${badge.border}`,
                                                        marginBottom: 4,
                                                    }}
                                                >
                                                    {row.decisionLabel}
                                                </span>
                                                <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.35 }}>
                                                    {row.decisionReason}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>

            {/* BLOQUE 5: MAPA DE CALOR SEMANAL (DÍA x HORA) */}
            <section className="card" style={{ gridColumn: "1 / -1" }}>
                <h2 style={{ margin: "0 0 4px", fontSize: 18 }}>
                    Mapa de Calor Semanal (Escucha en Vivo por Día y Hora)
                </h2>
                <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>
                    Identifica rápidamente las franjas con mayor concentración de oyentes para reubicar programas de baja sintonía.
                </p>

                <div style={{ overflowX: "auto" }}>
                    <div
                        style={{
                            display: "grid",
                            gridTemplateColumns: "48px repeat(24, minmax(22px, 1fr))",
                            gap: 3,
                            alignItems: "center",
                            minWidth: 640,
                        }}
                    >
                        <div />
                        {Array.from({ length: 24 }, (_, h) => (
                            <div
                                key={h}
                                style={{
                                    fontSize: 10,
                                    textAlign: "center",
                                    color: "var(--muted)",
                                    fontWeight: 600,
                                }}
                            >
                                {String(h).padStart(2, "0")}
                            </div>
                        ))}

                        {heatmap.map((row, dayIdx) => (
                            <div key={dayIdx} style={{ display: "contents" }}>
                                <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text)" }}>
                                    {DAY_SHORT_LABELS[dayIdx + 1]}
                                </div>
                                {row.map((val, hourIdx) => {
                                    const intensity = val > 0 ? 0.16 + (val / maxHeatmapValue) * 0.84 : 0;
                                    return (
                                        <div
                                            key={hourIdx}
                                            title={`${DAY_SHORT_LABELS[dayIdx + 1]} ${String(hourIdx).padStart(2, "0")}:00 — ${val} oyentes únicos en vivo`}
                                            style={{
                                                height: 24,
                                                borderRadius: 4,
                                                background:
                                                    val > 0
                                                        ? `rgba(217, 16, 35, ${intensity.toFixed(2)})`
                                                        : "var(--bg)",
                                                color: intensity > 0.55 ? "#fff" : "var(--text)",
                                                fontSize: 10,
                                                fontWeight: 700,
                                                display: "flex",
                                                alignItems: "center",
                                                justifyContent: "center",
                                            }}
                                        >
                                            {val > 0 ? val : ""}
                                        </div>
                                    );
                                })}
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* BLOQUE 6: PERFIL DE AUDIENCIA (VÍNCULOS UFPS) & FACULTADES */}
            <section className="card">
                <h2 style={{ margin: "0 0 4px", fontSize: 18 }}>Escucha por Vínculo UFPS</h2>
                <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--muted)" }}>
                    Compara usuarios registrados frente a oyentes en vivo y usuarios en app sin sintonizar.
                </p>

                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {profileRows.map((p) => {
                        const activeTotal = p.liveUsers + p.appOnlyUsers + p.podcastUsers;
                        const livePct = activeTotal > 0 ? Math.round((p.liveUsers / activeTotal) * 100) : 0;
                        return (
                            <div
                                key={p.profileType}
                                style={{
                                    padding: "10px 12px",
                                    borderRadius: 10,
                                    background: "var(--bg)",
                                }}
                            >
                                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                                    <strong>{p.label}</strong>
                                    <span style={{ color: "var(--muted)" }}>
                                        {p.registeredCount} reg. · <strong style={{ color: "#d91023" }}>{p.liveUsers} en vivo</strong> · {p.appOnlyUsers} sin en vivo
                                    </span>
                                </div>
                                <div
                                    style={{
                                        height: 6,
                                        borderRadius: 999,
                                        background: "var(--border)",
                                        overflow: "hidden",
                                    }}
                                >
                                    <div
                                        style={{
                                            width: `${livePct}%`,
                                            height: "100%",
                                            background: "var(--primary)",
                                        }}
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>
            </section>

            <section className="card">
                <h2 style={{ margin: "0 0 4px", fontSize: 18 }}>Actividad por Facultad</h2>
                <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--muted)" }}>
                    Facultades con mayor participación en vivo y navegación dentro de la aplicación.
                </p>

                {facultyRows.length === 0 ? (
                    <p style={{ color: "var(--muted)", fontSize: 13 }}>
                        Aún no hay sesiones asociadas a facultades en este período.
                    </p>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {facultyRows.map((f) => (
                            <div
                                key={f.faculty}
                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    gap: 12,
                                    padding: "9px 12px",
                                    borderRadius: 10,
                                    background: "var(--bg)",
                                    fontSize: 13,
                                }}
                            >
                                <span style={{ fontWeight: 600 }}>{f.faculty}</span>
                                <span style={{ whiteSpace: "nowrap", color: "var(--muted)" }}>
                                    <strong style={{ color: "#d91023" }}>{f.liveUsers}</strong> en vivo ·{" "}
                                    <strong>{f.appOnlyUsers}</strong> en app · {f.liveMinutes} min
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </section>
        </>
    );
}

function StatBox({
    title,
    value,
    subtitle,
    accent,
}: {
    title: string;
    value: number;
    subtitle: string;
    accent: string;
}) {
    return (
        <div
            style={{
                background: "var(--bg)",
                borderRadius: 12,
                padding: 14,
                border: "1px solid var(--border)",
            }}
        >
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>{title}</div>
            <div style={{ fontSize: 30, fontWeight: 800, color: accent, lineHeight: 1.15, margin: "4px 0" }}>
                {value}
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>{subtitle}</div>
        </div>
    );
}

function KpiCard({
    label,
    value,
    detail,
}: {
    label: string;
    value: string;
    detail: string;
}) {
    return (
        <div className="card" style={{ padding: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>{label}</div>
            <div style={{ fontSize: 26, fontWeight: 800, margin: "6px 0 4px", color: "var(--text)" }}>
                {value}
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>{detail}</div>
        </div>
    );
}

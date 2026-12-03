import type { PluginTheme } from "@getpaseo/plugin";

/** One spacing scale (4, 8, 12, 16, 24, 32) and the host theme's colours: nothing hard-coded. */
export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;

export function makeStyles(theme: PluginTheme, compact: boolean) {
  const c = theme.colors;
  return {
    screen: { flex: 1, backgroundColor: c.surface0 },
    columns: { flex: 1, flexDirection: "row" as const },
    list: compact ? { flex: 1 } : { width: 400, flexGrow: 0, flexShrink: 0, borderRightWidth: 1, borderColor: c.border },
    listContent: { padding: space.l, gap: space.m },
    detail: { flex: 1, minWidth: 0 },
    detailContent: { padding: compact ? space.l : space.xl, paddingHorizontal: compact ? space.l : space.xxl, gap: space.xl },
    group: { fontSize: 12, fontWeight: "600" as const, color: c.foregroundMuted, marginTop: space.s },
    card: { backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border, borderRadius: 12, padding: space.l, gap: space.m },
    cardSelected: { backgroundColor: c.surface2 },
    row: { flexDirection: "row" as const, justifyContent: "space-between" as const, gap: space.s },
    title: { color: c.foreground, fontWeight: "600" as const, fontSize: compact ? 15 : 14, flexShrink: 1 },
    bigTitle: { color: c.foreground, fontWeight: "600" as const, fontSize: 20 },
    muted: { color: c.foregroundMuted, fontSize: compact ? 13 : 12 },
    chip: { alignSelf: "flex-start" as const, paddingHorizontal: space.s, paddingVertical: space.xs, borderRadius: 6, backgroundColor: c.surface2 },
    chipOnSelected: { backgroundColor: c.surface0 },
    chipText: { color: c.foregroundMuted, fontSize: 12 },
    body: { color: c.foreground, fontSize: compact ? 15 : 14, lineHeight: compact ? 22 : 20 },
    question: { color: c.foreground, fontSize: compact ? 16 : 15, lineHeight: compact ? 24 : 22 },
    actions: { flexDirection: "row" as const, gap: space.s },
    primary: { height: compact ? 44 : 36, paddingHorizontal: space.l, borderRadius: 8, backgroundColor: c.accent, alignItems: "center" as const, justifyContent: "center" as const },
    grow: { flex: compact ? 1 : undefined },
    primaryText: { color: c.accentForeground, fontWeight: "600" as const },
    secondary: { height: compact ? 44 : 36, paddingHorizontal: space.l, borderRadius: 8, borderWidth: 1, borderColor: c.border, alignItems: "center" as const, justifyContent: "center" as const },
    secondaryText: { color: c.foreground },
    input: { flex: compact ? undefined : 1, minWidth: 0, height: compact ? 44 : 40, paddingHorizontal: space.m, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, color: c.foreground },
    answerRow: { flexDirection: compact ? ("column" as const) : ("row" as const), gap: space.s },
    error: { color: c.statusDanger },
    fileChips: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: space.s },
    fileChip: { height: 32, paddingHorizontal: space.m, borderRadius: 8, borderWidth: 1, borderColor: c.border, justifyContent: "center" as const },
    fileChipActive: { backgroundColor: c.surface2 },
    mono: { fontFamily: "monospace", fontSize: 12, lineHeight: 20, color: c.foreground },
    diffBox: { borderWidth: 1, borderColor: c.border, borderRadius: 12, overflow: "hidden" as const },
    diffHead: { paddingHorizontal: space.l, paddingVertical: space.s, backgroundColor: c.surface1, borderBottomWidth: 1, borderColor: c.border },
    added: { color: c.statusSuccess },
    removed: { color: c.statusDanger },
  };
}
export type Styles = ReturnType<typeof makeStyles>;

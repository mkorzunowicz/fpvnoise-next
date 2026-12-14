import { formatSpan, type VideoView } from "@fpvnoise/library-store";
import { useContext } from "react";
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { pickFolder, pickVideos } from "../../adapters/pick";
import { errorText } from "../../errors";
import { ProblemsContext } from "../../ui/problems";
import { useTheme, type Theme } from "../../ui/theme";
import { useLibrary, useStore } from "../../ui/useLibrary";

const keptMs = (v: VideoView): number => (v.timeline?.segments ?? []).reduce((n, s) => n + (s.endMs - s.startMs), 0);

function status(v: VideoView): { text: string; tone: "muted" | "kept" | "warn" | "cut" } {
  switch (v.state) {
    case "not-scanned":
      return { text: v.media ? `Not scanned · ${formatSpan(v.media.durationMs)}` : "Not scanned", tone: "muted" };
    case "scanning":
      return { text: `Scanning ${Math.round((v.progress ?? 0) * 100)}%`, tone: "muted" };
    case "scanned":
    case "edited": {
      const n = v.timeline?.segments.length ?? 0;
      const edited = v.state === "edited" ? " · edited" : "";
      const text = `${n} ${n === 1 ? "segment" : "segments"} · ${formatSpan(keptMs(v))} kept${edited}`;
      // LIB-13, LIB-14: the file or the detector changed since this scan
      if (v.rescanOffered) return { text: `${text} · worth scanning again`, tone: "warn" };
      return { text, tone: n > 0 ? "kept" : "muted" };
    }
    case "missing":
      return { text: "Not found, or cannot be read", tone: "warn" };
    case "error":
      return { text: v.error ?? "Could not be read", tone: "cut" };
    default: {
      const never: never = v.state;
      throw new Error(`unknown video state ${String(never)}`);
    }
  }
}

/** The kept ranges across the video: the timeline once scanned, what was found so far while scanning (DET-08). */
function MiniStrip({ video, theme }: { video: VideoView; theme: Theme }) {
  const durationMs = video.media?.durationMs ?? video.timeline?.durationMs ?? 0;
  const ranges = video.state === "scanning" ? (video.found ?? []) : (video.timeline?.segments ?? []);
  if (durationMs <= 0 || (video.state !== "scanning" && !video.timeline)) return null;
  return (
    <View style={[styles.mini, { backgroundColor: video.state === "scanning" ? theme.panel2 : theme.cutbg }]}>
      {ranges.map((r) => (
        <View key={r.startMs} style={[styles.miniSeg, { backgroundColor: theme.kept, left: `${(r.startMs / durationMs) * 100}%`, width: `${((r.endMs - r.startMs) / durationMs) * 100}%` }]} />
      ))}
      {video.state === "scanning" ? <View style={[styles.miniHead, { backgroundColor: theme.accent, left: `${(video.progress ?? 0) * 100}%` }]} /> : null}
    </View>
  );
}

function Button({ title, onPress, primary, disabled, theme }: { title: string; onPress: () => void; primary?: boolean; disabled?: boolean; theme: Theme }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, { backgroundColor: primary ? theme.accent : theme.panel2, borderColor: primary ? theme.accent : theme.line, opacity: disabled ? 0.45 : 1 }]}
    >
      <Text style={{ color: primary ? "#fff" : theme.ink, fontSize: 14, fontWeight: "600" }}>{title}</Text>
    </Pressable>
  );
}

// expo-router finds screens by their default export
export default function LibraryScreen() {
  const theme = useTheme();
  const store = useStore();
  const library = useLibrary();
  const problems = useContext(ProblemsContext);
  const busy = library.work.kind !== "idle";
  const scanned = library.videos.filter((v) => v.state === "scanned" || v.state === "edited");
  const totalKept = scanned.reduce((n, v) => n + keptMs(v), 0);

  const add = (): void => {
    const run = (pick: () => Promise<string[] | null>): void => {
      pick()
        .then((paths) => (paths && paths.length > 0 ? store.addVideos(paths) : undefined))
        .catch((e: unknown) => Alert.alert("Could not add", errorText(e)));
    };
    Alert.alert("Add videos", "A folder adds every video in it, as from an SD card.", [
      { text: "Folder", onPress: () => run(pickFolder) },
      { text: "Videos", onPress: () => run(pickVideos) },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  return (
    <View style={{ flex: 1 }}>
      {[...problems, ...(library.persistError ? [`The library could not be saved: ${library.persistError}`] : [])].map((p) => (
        <Text key={p} style={[styles.banner, { backgroundColor: theme.cutbg, color: theme.ink, borderColor: theme.cut }]}>
          {p}
        </Text>
      ))}
      <View style={[styles.toolbar, { backgroundColor: theme.panel, borderColor: theme.line }]}>
        <Text style={{ flex: 1, color: theme.muted, fontSize: 13 }}>
          {library.videos.length} videos · {scanned.length} scanned{totalKept > 0 ? ` · ${formatSpan(totalKept)} kept` : ""}
        </Text>
        <Button title="Add" onPress={add} disabled={busy} theme={theme} />
        {busy ? (
          <Button title="Cancel" onPress={() => store.cancel()} theme={theme} />
        ) : (
          <Button title="Scan all" primary disabled={library.toScan === 0} onPress={() => void store.scan("all").catch((e: unknown) => Alert.alert("Scan failed", errorText(e)))} theme={theme} />
        )}
      </View>
      <FlatList
        data={library.videos}
        keyExtractor={(v) => v.path}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={{ color: theme.ink, fontSize: 18, fontWeight: "600", marginBottom: 6 }}>No videos yet</Text>
            <Text style={{ color: theme.muted, textAlign: "center" }}>Add the DVR folder from your goggles' SD card. Videos stay where they are; nothing is uploaded.</Text>
          </View>
        }
        renderItem={({ item }) => {
          const s = status(item);
          const tone = { muted: theme.muted, kept: theme.kept, warn: theme.warn, cut: theme.cut }[s.tone];
          return (
            <Pressable
              accessibilityHint="Hold to remove it from the library"
              disabled={busy}
              onLongPress={() =>
                // LIB-10: only the library entry goes; the video file stays where it is
                Alert.alert(item.name, "Remove it from the library? The video file is not touched.", [
                  { text: "Cancel", style: "cancel" },
                  { text: "Remove", style: "destructive", onPress: () => store.remove([item.path]) },
                ])
              }
              style={[styles.item, { backgroundColor: theme.panel, borderColor: theme.line }]}
            >
              <Text numberOfLines={1} style={{ color: theme.ink, fontSize: 15, fontWeight: "600" }}>
                {item.name}
              </Text>
              <Text numberOfLines={2} style={{ color: tone, fontSize: 13, marginTop: 2 }}>
                {s.text}
              </Text>
              <MiniStrip video={item} theme={theme} />
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { padding: 10, fontSize: 13, borderBottomWidth: 1 },
  toolbar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  button: { minHeight: 40, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  empty: { padding: 32, alignItems: "center" },
  item: { paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  mini: { height: 6, borderRadius: 3, marginTop: 8, overflow: "hidden" },
  miniSeg: { position: "absolute", top: 0, bottom: 0 },
  miniHead: { position: "absolute", top: 0, bottom: 0, width: 2 },
});

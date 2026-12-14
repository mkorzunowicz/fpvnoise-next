import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { createFrameSource } from "../adapters/frameSource";
import { bundledDetector } from "../detector";
import { errorText } from "../errors";
import { useTheme } from "../ui/theme";
import { useLibrary } from "../ui/useLibrary";

/**
 * Development only: logs the frames and verdicts the phone gives a library video at some times, to
 * compare with the desktop's (adapter parity, CLS-12). Open `fpvnoise://debug?name=<file>&t=0,5000`.
 */
// expo-router finds screens by their default export
export default function DebugScreen() {
  const theme = useTheme();
  const { name, t } = useLocalSearchParams<{ name: string; t: string }>();
  const { videos } = useLibrary();
  const [lines, setLines] = useState<string[]>([]);
  const video = videos.find((v) => v.name === name);
  useEffect(() => {
    if (!__DEV__ || !video) return;
    const times = (t ?? "0").split(",").map(Number);
    void (async () => {
      const { detector } = await bundledDetector();
      const frames = await createFrameSource().framesAt(video.path, times.map((timeMs) => ({ timeMs, height: 480, count: 2 })));
      const out: string[] = [];
      for (const [i, pair] of frames.entries()) {
        const verdict = await detector.classify(pair);
        const line = JSON.stringify({ t: times[i], frames: pair.map((f) => ({ timeMs: f.timeMs, w: f.width, h: f.height, mean: f.data.reduce((a, b) => a + b, 0) / f.data.length })), verdict });
        console.log(`fpvnoise-debug ${line}`);
        out.push(line);
      }
      setLines(out);
    })().catch((e: unknown) => setLines([errorText(e)]));
  }, [video, t]);
  if (!__DEV__) return null;
  return (
    <View style={{ padding: 16, paddingTop: 48 }}>
      <Text style={{ color: theme.ink, fontWeight: "600" }}>{video ? video.name : `no video named ${String(name)}`}</Text>
      {lines.map((l) => (
        <Text key={l} style={{ color: theme.muted, fontSize: 11, marginTop: 6 }}>
          {l}
        </Text>
      ))}
    </View>
  );
}

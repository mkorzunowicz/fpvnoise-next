import { formatSpan } from "@fpvnoise/library-store";
import { Text, View } from "react-native";
import { useTheme } from "../../ui/theme";
import { useLibrary } from "../../ui/useLibrary";

// expo-router finds screens by their default export
export default function SettingsScreen() {
  const theme = useTheme();
  const { settings, detectorVersion } = useLibrary();
  const row = (label: string, value: string) => (
    <View key={label} style={{ flexDirection: "row", paddingHorizontal: 14, paddingVertical: 12, backgroundColor: theme.panel, borderBottomWidth: 1, borderColor: theme.line }}>
      <Text style={{ flex: 1, color: theme.ink, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: theme.muted, fontSize: 15 }}>{value}</Text>
    </View>
  );
  return (
    <View>
      {row("Scan step", formatSpan(settings.stepMs))}
      {row("Shortest flight", formatSpan(settings.postProcess.minSegmentMs))}
      {row("Detector", detectorVersion)}
    </View>
  );
}

import { Text, View } from "react-native";
import { useTheme } from "./theme";

/** A tab whose screen is not built yet says what it will hold. */
export function Placeholder({ title, text }: { title: string; text: string }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
      <Text style={{ color: theme.ink, fontSize: 18, fontWeight: "600", marginBottom: 6 }}>{title}</Text>
      <Text style={{ color: theme.muted, textAlign: "center" }}>{text}</Text>
    </View>
  );
}

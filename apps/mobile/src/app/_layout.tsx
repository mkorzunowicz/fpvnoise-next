import type { LibraryStore } from "@fpvnoise/library-store";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { errorText } from "../errors";
import { openStore } from "../store";
import { useTheme } from "../ui/theme";
import { ProblemsContext } from "../ui/problems";
import { StoreContext } from "../ui/useLibrary";

type Opened = { store: LibraryStore; problems: string[] } | { error: string } | null;

// expo-router finds screens by their default export
export default function RootLayout() {
  const theme = useTheme();
  const [opened, setOpened] = useState<Opened>(null);
  useEffect(() => {
    openStore().then(setOpened, (e: unknown) => setOpened({ error: errorText(e) }));
  }, []);

  if (!opened || "error" in opened) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.bg, padding: 24 }}>
        {opened ? <Text style={{ color: theme.cut }}>fpvnoise could not start: {opened.error}</Text> : <ActivityIndicator color={theme.accent} />}
      </View>
    );
  }
  return (
    <StoreContext.Provider value={opened.store}>
      <ProblemsContext.Provider value={opened.problems}>
        <StatusBar style="auto" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }} />
      </ProblemsContext.Provider>
    </StoreContext.Provider>
  );
}

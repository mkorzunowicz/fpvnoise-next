/** The desktop's tokens (apps/desktop/src/renderer/styles.css), following the phone's theme. */
import { useColorScheme } from "react-native";

const light = {
  bar: "#dfe2e7", bg: "#f6f7f9", panel: "#ffffff", panel2: "#eef0f3", ink: "#1b1f24", muted: "#5d6672", line: "#d5d9df",
  kept: "#1f9d6b", keptbg: "#d4f2e4", cut: "#d93f45", cutbg: "#fbe3e4", warn: "#b7791f", sel: "#dbe8ff", accent: "#2f6fde", video: "#0d0f12",
};
const dark: Theme = {
  bar: "#1c2026", bg: "#121519", panel: "#181c21", panel2: "#20252c", ink: "#e6e9ee", muted: "#8d96a3", line: "#2a3038",
  kept: "#3ccf8e", keptbg: "#143326", cut: "#f0646a", cutbg: "#3a1a1c", warn: "#f5a524", sel: "#1d2d4a", accent: "#5b93f5", video: "#050607",
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

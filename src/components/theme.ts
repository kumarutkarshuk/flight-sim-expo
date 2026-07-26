import { Platform } from "react-native";

export const HUD_GREEN = "#5dff9b";
export const HUD_DIM = "rgba(93, 255, 155, 0.45)";
export const HUD_AMBER = "#ffc14d";
export const HUD_RED = "#ff5d5d";
export const PANEL_BG = "rgba(6, 18, 12, 0.55)";
export const PANEL_BORDER = "rgba(93, 255, 155, 0.35)";

export const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

export const glow = {
  textShadowColor: "rgba(0, 0, 0, 0.85)",
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 3,
} as const;

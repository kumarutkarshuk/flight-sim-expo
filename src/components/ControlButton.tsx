import { useState } from "react";
import { Pressable, StyleSheet, Text, type ViewStyle } from "react-native";

import { HUD_GREEN, MONO, PANEL_BG, PANEL_BORDER, glow } from "./theme";

type Props = {
  label: string;
  /** Held buttons report press and release; tap buttons only fire on release. */
  onHoldChange?: (held: boolean) => void;
  onPress?: () => void;
  active?: boolean;
  style?: ViewStyle;
  wide?: boolean;
};

export function ControlButton({ label, onHoldChange, onPress, active, style, wide }: Props) {
  const [pressed, setPressed] = useState(false);
  const lit = pressed || active;
  return (
    <Pressable
      onPressIn={() => {
        setPressed(true);
        onHoldChange?.(true);
      }}
      onPressOut={() => {
        setPressed(false);
        onHoldChange?.(false);
      }}
      onPress={onPress}
      style={[styles.button, wide && styles.wide, lit && styles.pressed, style]}
    >
      <Text style={[styles.label, glow, lit && styles.labelPressed]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minWidth: 62,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: PANEL_BORDER,
    backgroundColor: PANEL_BG,
    alignItems: "center",
    justifyContent: "center",
  },
  wide: {
    minWidth: 96,
  },
  pressed: {
    backgroundColor: "rgba(93, 255, 155, 0.25)",
    borderColor: HUD_GREEN,
  },
  label: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 12,
    letterSpacing: 1,
  },
  labelPressed: {
    color: "#eafff2",
  },
});

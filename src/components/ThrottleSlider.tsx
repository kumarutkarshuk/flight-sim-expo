import { useCallback, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { HUD_DIM, HUD_GREEN, MONO, PANEL_BG, PANEL_BORDER, glow } from "./theme";

type Props = {
  height?: number;
  initialValue?: number;
  /** Called with 0 (idle) .. 1 (full power). */
  onChange: (throttle: number) => void;
};

/** Vertical throttle lever. Drag or tap anywhere on the track to set power. */
export function ThrottleSlider({ height = 190, initialValue = 0, onChange }: Props) {
  const width = 52;
  const value = useSharedValue(initialValue);

  const apply = useCallback(
    (y: number) => {
      const next = Math.max(0, Math.min(1, 1 - y / height));
      value.value = next;
      onChange(next);
    },
    [height, onChange, value]
  );

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onBegin((e) => apply(e.y))
        .onUpdate((e) => apply(e.y)),
    [apply]
  );

  const fillStyle = useAnimatedStyle(() => ({ height: `${value.value * 100}%` }));
  const knobStyle = useAnimatedStyle(() => ({ bottom: `${value.value * 100}%` }));

  return (
    <View style={styles.wrapper}>
      <Text style={[styles.caption, glow]}>THR</Text>
      <GestureDetector gesture={gesture}>
        <View style={[styles.track, { height, width }]}>
          <Animated.View style={[styles.fill, fillStyle]} />
          {[0.25, 0.5, 0.75].map((tick) => (
            <View key={tick} style={[styles.tick, { bottom: `${tick * 100}%` }]} />
          ))}
          <Animated.View style={[styles.knob, knobStyle]} />
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: "center",
  },
  caption: {
    color: HUD_DIM,
    fontFamily: MONO,
    fontSize: 10,
    letterSpacing: 2,
    marginBottom: 4,
  },
  track: {
    backgroundColor: PANEL_BG,
    borderWidth: 1,
    borderColor: PANEL_BORDER,
    borderRadius: 8,
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  fill: {
    width: "100%",
    backgroundColor: "rgba(93, 255, 155, 0.22)",
  },
  tick: {
    position: "absolute",
    right: 0,
    width: 10,
    height: 1,
    backgroundColor: HUD_DIM,
  },
  knob: {
    position: "absolute",
    left: 2,
    right: 2,
    height: 8,
    marginBottom: -4,
    borderRadius: 3,
    backgroundColor: HUD_GREEN,
  },
});

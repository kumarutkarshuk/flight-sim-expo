import { useCallback, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { HUD_DIM, HUD_GREEN, MONO, PANEL_BG, PANEL_BORDER } from "./theme";

type Props = {
  size?: number;
  /** Called with aileron (-1 left .. 1 right) and elevator (-1 nose down .. 1 nose up). */
  onChange: (aileron: number, elevator: number) => void;
};

/**
 * Self-centring pitch and roll stick. The knob is driven by shared values so
 * dragging it never re-renders React, and the control values are pushed
 * straight into the simulation's controls ref.
 */
export function Joystick({ size = 148, onChange }: Props) {
  const radius = size / 2;
  const knobSize = Math.round(size * 0.36);
  const travel = radius - knobSize / 2 - 4;

  const knobX = useSharedValue(0);
  const knobY = useSharedValue(0);

  const apply = useCallback(
    (dx: number, dy: number) => {
      const distance = Math.hypot(dx, dy);
      const scale = distance > travel ? travel / distance : 1;
      const x = dx * scale;
      const y = dy * scale;
      knobX.value = x;
      knobY.value = y;
      // Pulling the stick back (downward on screen) commands nose up.
      onChange(x / travel, y / travel);
    },
    [knobX, knobY, onChange, travel]
  );

  const release = useCallback(() => {
    knobX.value = withSpring(0, { damping: 18, stiffness: 260 });
    knobY.value = withSpring(0, { damping: 18, stiffness: 260 });
    onChange(0, 0);
  }, [knobX, knobY, onChange]);

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onBegin((e) => apply(e.x - radius, e.y - radius))
        .onUpdate((e) => apply(e.x - radius, e.y - radius))
        .onFinalize(release),
    [apply, radius, release]
  );

  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: knobX.value }, { translateY: knobY.value }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={[
          styles.base,
          { width: size, height: size, borderRadius: radius },
        ]}
      >
        <View style={[styles.crosshair, { width: size * 0.66, height: 1 }]} />
        <View style={[styles.crosshair, { width: 1, height: size * 0.66 }]} />
        <View style={[styles.innerRing, { width: size * 0.5, height: size * 0.5, borderRadius: size * 0.25 }]} />
        <Text style={[styles.label, { top: 6 }]}>NOSE DN</Text>
        <Text style={[styles.label, { bottom: 6 }]}>NOSE UP</Text>
        <Animated.View
          style={[
            styles.knob,
            { width: knobSize, height: knobSize, borderRadius: knobSize / 2 },
            knobStyle,
          ]}
        />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: PANEL_BG,
    borderWidth: 1,
    borderColor: PANEL_BORDER,
  },
  crosshair: {
    position: "absolute",
    backgroundColor: HUD_DIM,
  },
  innerRing: {
    position: "absolute",
    borderWidth: 1,
    borderColor: "rgba(93, 255, 155, 0.18)",
  },
  knob: {
    backgroundColor: "rgba(93, 255, 155, 0.22)",
    borderWidth: 2,
    borderColor: HUD_GREEN,
  },
  label: {
    position: "absolute",
    color: "rgba(93, 255, 155, 0.4)",
    fontFamily: MONO,
    fontSize: 8,
    letterSpacing: 1,
  },
});

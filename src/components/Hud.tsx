import { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import type { Telemetry } from "../sim/physics";
import { HUD_AMBER, HUD_DIM, HUD_GREEN, HUD_RED, MONO, PANEL_BG, PANEL_BORDER, glow } from "./theme";

/**
 * Continuous channels are written straight from the 60 Hz frame loop and
 * animate on the UI thread. The numeric readouts come from a slower React
 * snapshot, because re-rendering text sixty times a second is pointless.
 */
export type HudChannels = {
  pitch: SharedValue<number>;
  roll: SharedValue<number>;
  ias: SharedValue<number>;
  altitude: SharedValue<number>;
  heading: SharedValue<number>;
  verticalSpeed: SharedValue<number>;
  slip: SharedValue<number>;
};

export function useHudChannels(): HudChannels {
  return {
    pitch: useSharedValue(0),
    roll: useSharedValue(0),
    ias: useSharedValue(0),
    altitude: useSharedValue(0),
    heading: useSharedValue(0),
    verticalSpeed: useSharedValue(0),
    slip: useSharedValue(0),
  };
}

const LADDER_PX_PER_DEG = 3.4;
const IAS_PX_PER_KT = 3.0;
const ALT_PX_PER_FT = 0.09;
const HDG_PX_PER_DEG = 3.2;
const TAPE_HEIGHT = 130;
const HDG_WIDTH = 220;

/**
 * Scrolling strips are laid out at their full extent with positive offsets and
 * then translated. Android clips children that fall outside their parent's
 * bounds, so a zero-sized strip with negatively positioned children would
 * simply not draw.
 */
const LADDER_RANGE = 60;
const LADDER_HEIGHT = LADDER_RANGE * 2 * LADDER_PX_PER_DEG;
const IAS_MAX = 220;
const IAS_HEIGHT = IAS_MAX * IAS_PX_PER_KT;
const ALT_MAX = 14000;
const ALT_HEIGHT = ALT_MAX * ALT_PX_PER_FT;
const HDG_MIN = -90;
const HDG_RANGE = 540;

export function Hud({ channels, telemetry }: { channels: HudChannels; telemetry: Telemetry }) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <PitchLadder channels={channels} />
      <BankIndicator channels={channels} />
      <HeadingStrip channels={channels} heading={telemetry.headingDeg} />
      <AirspeedTape channels={channels} telemetry={telemetry} />
      <AltitudeTape channels={channels} telemetry={telemetry} />
      <SlipBall channels={channels} />
      <EngineReadout telemetry={telemetry} />
      <StatusBanner telemetry={telemetry} />
    </View>
  );
}

/* -------------------------------------------------------------------------- */

function PitchLadder({ channels }: { channels: HudChannels }) {
  const style = useAnimatedStyle(() => ({
    transform: [
      { rotate: `${-channels.roll.value}deg` },
      { translateY: channels.pitch.value * LADDER_PX_PER_DEG },
    ],
  }));

  const rungs: number[] = [];
  for (let d = -60; d <= 60; d += 10) rungs.push(d);

  return (
    <View style={styles.centerAnchor} pointerEvents="none">
      <Animated.View style={[styles.ladder, style]}>
        {rungs.map((deg) => {
          const top = (LADDER_RANGE - deg) * LADDER_PX_PER_DEG;
          if (deg === 0) {
            return (
              <View key={deg} style={[styles.rung, { top }]}>
                <View style={styles.horizonBar} />
              </View>
            );
          }
          const climbing = deg > 0;
          return (
            <View key={deg} style={[styles.rung, { top }]}>
              <Text style={[styles.rungLabel, glow]}>{Math.abs(deg)}</Text>
              <View style={styles.rungSegments}>
                <View style={[styles.rungBar, !climbing && styles.rungBarDashed]} />
                <View style={styles.rungGap} />
                <View style={[styles.rungBar, !climbing && styles.rungBarDashed]} />
              </View>
              <Text style={[styles.rungLabel, glow]}>{Math.abs(deg)}</Text>
            </View>
          );
        })}
      </Animated.View>
      <View style={styles.aircraftSymbol}>
        <View style={styles.symbolWingLeft} />
        <View style={styles.symbolCentre} />
        <View style={styles.symbolWingRight} />
      </View>
    </View>
  );
}

function BankIndicator({ channels }: { channels: HudChannels }) {
  const pointerStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${-channels.roll.value}deg` }],
  }));
  const ticks = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60];
  const radius = 96;

  return (
    <View style={styles.centerAnchor} pointerEvents="none">
      {ticks.map((deg) => (
        <View
          key={deg}
          style={[
            styles.bankTickHolder,
            { transform: [{ rotate: `${deg}deg` }, { translateY: -radius }] },
          ]}
        >
          <View style={[styles.bankTick, deg === 0 && styles.bankTickMajor, Math.abs(deg) === 30 && styles.bankTickMajor]} />
        </View>
      ))}
      <Animated.View style={[styles.bankPointerHolder, pointerStyle]}>
        <View style={[styles.bankPointer, { top: -radius + 6 }]} />
      </Animated.View>
    </View>
  );
}

function HeadingStrip({ channels, heading }: { channels: HudChannels; heading: number }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: -channels.heading.value * HDG_PX_PER_DEG }],
  }));

  const ticks: number[] = [];
  for (let d = -90; d <= 450; d += 5) ticks.push(d);
  const cardinal = (deg: number) => {
    const norm = ((deg % 360) + 360) % 360;
    if (norm === 0) return "N";
    if (norm === 90) return "E";
    if (norm === 180) return "S";
    if (norm === 270) return "W";
    return String(norm / 10).padStart(2, "0");
  };

  return (
    <View style={styles.headingHolder} pointerEvents="none">
      <View style={styles.headingWindow}>
        <Animated.View style={[styles.headingStrip, style]}>
          {ticks.map((deg) => (
            <View key={deg} style={[styles.headingTickHolder, { left: (deg - HDG_MIN) * HDG_PX_PER_DEG }]}>
              <View style={[styles.headingTick, deg % 10 === 0 && styles.headingTickMajor]} />
              {deg % 30 === 0 && <Text style={[styles.headingLabel, glow]}>{cardinal(deg)}</Text>}
            </View>
          ))}
        </Animated.View>
      </View>
      <View style={styles.headingCaret} />
      <View style={styles.headingBox}>
        <Text style={[styles.headingBoxText, glow]}>{String(Math.round(heading) % 360).padStart(3, "0")}</Text>
      </View>
    </View>
  );
}

function AirspeedTape({ channels, telemetry }: { channels: HudChannels; telemetry: Telemetry }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: channels.ias.value * IAS_PX_PER_KT }],
  }));

  const ticks: number[] = [];
  for (let v = 0; v <= 220; v += 5) ticks.push(v);

  return (
    <View style={[styles.tapeHolder, styles.tapeLeft]} pointerEvents="none">
      <Text style={[styles.tapeCaption, glow]}>IAS KT</Text>
      <View style={styles.tapeWindow}>
        <Animated.View
          style={[styles.tapeStrip, { top: TAPE_HEIGHT / 2 - IAS_HEIGHT, height: IAS_HEIGHT }, style]}
        >
          {ticks.map((v) => (
            <View key={v} style={[styles.tapeTickHolder, { top: (IAS_MAX - v) * IAS_PX_PER_KT }]}>
              <View style={[styles.tapeTick, v % 10 === 0 && styles.tapeTickMajor]} />
              {v % 20 === 0 && <Text style={[styles.tapeTickLabel, glow]}>{v}</Text>}
            </View>
          ))}
        </Animated.View>
        <View style={[styles.tapeBox, styles.tapeBoxLeft]}>
          <Text style={[styles.tapeValue, glow, telemetry.stallWarning && styles.valueWarning]}>
            {Math.max(0, Math.round(telemetry.airspeedKt))}
          </Text>
        </View>
      </View>
      <Text style={[styles.tapeFooter, glow]}>GS {Math.round(telemetry.groundSpeedKt)}</Text>
    </View>
  );
}

function AltitudeTape({ channels, telemetry }: { channels: HudChannels; telemetry: Telemetry }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: channels.altitude.value * ALT_PX_PER_FT }],
  }));
  const vsStyle = useAnimatedStyle(() => {
    const clamped = Math.max(-2000, Math.min(2000, channels.verticalSpeed.value));
    return { transform: [{ translateY: (-clamped / 2000) * (TAPE_HEIGHT / 2 - 6) }] };
  });

  const ticks: number[] = [];
  for (let v = 0; v <= 14000; v += 100) ticks.push(v);

  return (
    <View style={[styles.tapeHolder, styles.tapeRight]} pointerEvents="none">
      <Text style={[styles.tapeCaption, glow]}>ALT FT</Text>
      <View style={styles.altRow}>
        <View style={styles.tapeWindow}>
          <Animated.View
            style={[styles.tapeStrip, { top: TAPE_HEIGHT / 2 - ALT_HEIGHT, height: ALT_HEIGHT }, style]}
          >
            {ticks.map((v) => (
              <View
                key={v}
                style={[styles.tapeTickHolder, styles.tapeTickHolderRight, { top: (ALT_MAX - v) * ALT_PX_PER_FT }]}
              >
                {v % 500 === 0 && <Text style={[styles.tapeTickLabel, glow]}>{v}</Text>}
                <View style={[styles.tapeTick, v % 500 === 0 && styles.tapeTickMajor]} />
              </View>
            ))}
          </Animated.View>
          <View style={[styles.tapeBox, styles.tapeBoxRight]}>
            <Text style={[styles.tapeValue, glow]}>{Math.round(telemetry.altitudeFt)}</Text>
          </View>
        </View>
        <View style={styles.vsiTrack}>
          <View style={styles.vsiCentre} />
          <Animated.View style={[styles.vsiPointer, vsStyle]} />
        </View>
      </View>
      <Text style={[styles.tapeFooter, glow]}>
        VS {telemetry.verticalSpeedFpm >= 0 ? "+" : ""}
        {Math.round(telemetry.verticalSpeedFpm)}
      </Text>
    </View>
  );
}

function SlipBall({ channels }: { channels: HudChannels }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(-1, Math.min(1, channels.slip.value)) * 26 }],
  }));
  return (
    <View style={styles.slipHolder} pointerEvents="none">
      <View style={styles.slipTrack}>
        <View style={styles.slipCage} />
        <Animated.View style={[styles.slipBall, style]} />
      </View>
    </View>
  );
}

function EngineReadout({ telemetry }: { telemetry: Telemetry }) {
  return (
    <View style={styles.engineHolder} pointerEvents="none">
      <Text style={[styles.engineText, glow]}>PWR {Math.round(telemetry.throttlePct).toString().padStart(3)}%</Text>
      <Text style={[styles.engineText, glow]}>RPM {Math.round(telemetry.rpm)}</Text>
      <Text style={[styles.engineText, glow]}>
        AOA {telemetry.alphaDeg >= 0 ? " " : ""}
        {telemetry.alphaDeg.toFixed(1)}
      </Text>
      <Text style={[styles.engineText, glow]}>G {telemetry.gLoad.toFixed(2)}</Text>
    </View>
  );
}

function StatusBanner({ telemetry }: { telemetry: Telemetry }) {
  const flash = useSharedValue(1);
  const warning = telemetry.stallWarning && !telemetry.onGround;

  useEffect(() => {
    if (warning) {
      flash.value = withRepeat(withTiming(0.15, { duration: 320 }), -1, true);
    } else {
      cancelAnimation(flash);
      flash.value = 1;
    }
    return () => cancelAnimation(flash);
  }, [flash, warning]);

  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.value }));

  return (
    <View style={styles.bannerHolder} pointerEvents="none">
      {telemetry.crashed && (
        <View style={[styles.banner, styles.bannerCrash]}>
          <Text style={[styles.bannerText, styles.bannerTextCrash, glow]}>{telemetry.crashReason ?? "CRASHED"}</Text>
        </View>
      )}
      {!telemetry.crashed && warning && (
        <Animated.View style={[styles.banner, styles.bannerStall, flashStyle]}>
          <Text style={[styles.bannerText, styles.bannerTextStall, glow]}>STALL</Text>
        </Animated.View>
      )}
      {!telemetry.crashed && !warning && telemetry.landingGrade && (
        <View style={[styles.banner, styles.bannerGood]}>
          <Text style={[styles.bannerText, glow]}>{telemetry.landingGrade}</Text>
        </View>
      )}
    </View>
  );
}

/* -------------------------------------------------------------------------- */

const styles = StyleSheet.create({
  centerAnchor: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },

  ladder: {
    position: "absolute",
    width: 250,
    height: LADDER_HEIGHT,
    alignItems: "center",
  },
  rung: {
    position: "absolute",
    width: 250,
    height: 16,
    marginTop: -8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  rungSegments: {
    flexDirection: "row",
    alignItems: "center",
  },
  rungBar: {
    width: 46,
    height: 2,
    backgroundColor: HUD_GREEN,
  },
  rungBarDashed: {
    height: 2,
    opacity: 0.55,
    width: 20,
  },
  rungGap: {
    width: 74,
  },
  rungLabel: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 10,
    width: 22,
    textAlign: "center",
  },
  horizonBar: {
    width: 250,
    height: 2,
    backgroundColor: HUD_GREEN,
  },

  aircraftSymbol: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
  },
  symbolWingLeft: {
    width: 26,
    height: 3,
    backgroundColor: HUD_AMBER,
  },
  symbolWingRight: {
    width: 26,
    height: 3,
    backgroundColor: HUD_AMBER,
  },
  symbolCentre: {
    width: 10,
    height: 10,
    marginHorizontal: 5,
    borderWidth: 3,
    borderColor: HUD_AMBER,
    borderRadius: 5,
  },

  bankTickHolder: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  bankTick: {
    width: 2,
    height: 7,
    backgroundColor: HUD_DIM,
  },
  bankTickMajor: {
    height: 12,
    backgroundColor: HUD_GREEN,
  },
  bankPointerHolder: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  bankPointer: {
    position: "absolute",
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderBottomWidth: 10,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: HUD_AMBER,
  },

  headingHolder: {
    position: "absolute",
    top: 10,
    alignSelf: "center",
    alignItems: "center",
  },
  headingWindow: {
    width: HDG_WIDTH,
    height: 26,
    overflow: "hidden",
  },
  headingStrip: {
    position: "absolute",
    left: HDG_WIDTH / 2 + HDG_MIN * HDG_PX_PER_DEG,
    width: HDG_RANGE * HDG_PX_PER_DEG,
    height: 26,
  },
  headingTickHolder: {
    position: "absolute",
    alignItems: "center",
    width: 24,
    marginLeft: -12,
  },
  headingTick: {
    width: 1,
    height: 6,
    backgroundColor: HUD_DIM,
  },
  headingTickMajor: {
    height: 10,
    backgroundColor: HUD_GREEN,
  },
  headingLabel: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 11,
    marginTop: 1,
  },
  headingCaret: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 7,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: HUD_AMBER,
    marginTop: -1,
  },
  headingBox: {
    marginTop: 1,
    paddingHorizontal: 8,
    paddingVertical: 1,
    borderWidth: 1,
    borderColor: PANEL_BORDER,
    backgroundColor: PANEL_BG,
    borderRadius: 4,
  },
  headingBoxText: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 14,
    fontWeight: "600",
    letterSpacing: 1,
  },

  tapeHolder: {
    position: "absolute",
    top: "50%",
    // Sat above centre so the tapes clear the stick and throttle on short
    // landscape screens.
    marginTop: -(TAPE_HEIGHT / 2) - 60,
    alignItems: "center",
  },
  tapeLeft: {
    left: 84,
  },
  tapeRight: {
    right: 84,
  },
  tapeCaption: {
    color: HUD_DIM,
    fontFamily: MONO,
    fontSize: 9,
    letterSpacing: 1,
    marginBottom: 2,
  },
  altRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  tapeWindow: {
    width: 74,
    height: TAPE_HEIGHT,
    overflow: "hidden",
    justifyContent: "center",
  },
  tapeStrip: {
    position: "absolute",
    left: 0,
    right: 0,
  },
  tapeTickHolder: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 12,
    marginTop: -6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 4,
  },
  tapeTickHolderRight: {
    justifyContent: "flex-end",
  },
  tapeTick: {
    width: 7,
    height: 1,
    backgroundColor: HUD_DIM,
  },
  tapeTickMajor: {
    width: 12,
    height: 2,
    backgroundColor: HUD_GREEN,
  },
  tapeTickLabel: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 10,
  },
  tapeBox: {
    position: "absolute",
    top: "50%",
    marginTop: -13,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: HUD_GREEN,
    backgroundColor: "rgba(4, 14, 9, 0.82)",
    minWidth: 52,
  },
  tapeBoxLeft: {
    left: 0,
    alignItems: "flex-start",
  },
  tapeBoxRight: {
    right: 0,
    alignItems: "flex-end",
  },
  tapeValue: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 18,
    fontWeight: "700",
  },
  valueWarning: {
    color: HUD_AMBER,
  },
  tapeFooter: {
    color: HUD_DIM,
    fontFamily: MONO,
    fontSize: 10,
    marginTop: 2,
  },

  vsiTrack: {
    width: 14,
    height: TAPE_HEIGHT,
    marginLeft: 4,
    borderLeftWidth: 1,
    borderLeftColor: PANEL_BORDER,
    alignItems: "center",
    justifyContent: "center",
  },
  vsiCentre: {
    position: "absolute",
    width: 10,
    height: 1,
    backgroundColor: HUD_DIM,
  },
  vsiPointer: {
    width: 12,
    height: 3,
    backgroundColor: HUD_AMBER,
  },

  slipHolder: {
    position: "absolute",
    bottom: 118,
    alignSelf: "center",
    alignItems: "center",
  },
  slipTrack: {
    width: 76,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: PANEL_BORDER,
    backgroundColor: PANEL_BG,
    alignItems: "center",
    justifyContent: "center",
  },
  slipCage: {
    position: "absolute",
    width: 18,
    height: 14,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: HUD_DIM,
  },
  slipBall: {
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: HUD_GREEN,
  },

  engineHolder: {
    position: "absolute",
    left: 84,
    bottom: 14,
  },
  engineText: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 11,
    lineHeight: 15,
  },

  bannerHolder: {
    position: "absolute",
    top: "50%",
    marginTop: -96,
    alignSelf: "center",
    alignItems: "center",
  },
  banner: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderWidth: 2,
    borderRadius: 4,
  },
  bannerStall: {
    borderColor: HUD_AMBER,
    backgroundColor: "rgba(60, 34, 0, 0.6)",
  },
  bannerCrash: {
    borderColor: HUD_RED,
    backgroundColor: "rgba(60, 0, 0, 0.7)",
  },
  bannerGood: {
    borderColor: HUD_GREEN,
    backgroundColor: "rgba(4, 40, 20, 0.65)",
  },
  bannerText: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: 2,
  },
  bannerTextStall: {
    color: HUD_AMBER,
  },
  bannerTextCrash: {
    color: HUD_RED,
  },
});

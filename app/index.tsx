import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { useKeepAwake } from "expo-keep-awake";
import { useCallback, useEffect, useRef, useState } from "react";
import { PixelRatio, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import type * as THREE from "three";

import { ControlButton } from "@/src/components/ControlButton";
import { Hud, useHudChannels } from "@/src/components/Hud";
import { Joystick } from "@/src/components/Joystick";
import { ThrottleSlider } from "@/src/components/ThrottleSlider";
import { HUD_DIM, HUD_GREEN, MONO, PANEL_BG, PANEL_BORDER, glow } from "@/src/components/theme";
import { createRenderer } from "@/src/render/renderer";
import { createWorld, type ViewMode, type World } from "@/src/render/scene";
import { quatToEuler } from "@/src/sim/mathx";
import {
  advance,
  createControls,
  createFlightState,
  readTelemetry,
  resetToAir,
  resetToRunway,
  type Telemetry,
} from "@/src/sim/physics";

/** How often the numeric parts of the HUD are refreshed from the simulation. */
const TELEMETRY_HZ = 12;

/** How long the layout has to hold still before the GL surface is created. */
const LAYOUT_SETTLE_MS = 250;

/**
 * The iOS Simulator has no hardware OpenGL: it reports "Apple Software
 * Renderer" and rasterises every pixel on the CPU, which at full resolution
 * takes seconds per frame and leaves the view stuck on black. Dropping to a
 * small drawing buffer that is then stretched over the screen keeps the
 * simulator usable; real devices render at full resolution.
 */
const SOFTWARE_RENDER_SCALE = 0.25;

const PIXEL_SCALE = PixelRatio.get();

type Surface = { width: number; height: number };

function isSoftwareRenderer(gl: ExpoWebGLRenderingContext): boolean {
  try {
    return /software/i.test(String(gl.getParameter(gl.RENDERER)));
  } catch {
    return false;
  }
}

export default function FlightSimScreen() {
  useKeepAwake();

  const state = useRef(createFlightState()).current;
  const controls = useRef(createControls()).current;
  const worldRef = useRef<World | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const frameRef = useRef<number | null>(null);

  const channels = useHudChannels();
  const [telemetry, setTelemetry] = useState<Telemetry>(() => readTelemetry(state));
  const [viewMode, setViewMode] = useState<ViewMode>("cockpit");
  const viewModeRef = useRef<ViewMode>("cockpit");
  const [hasFlown, setHasFlown] = useState(false);
  const [throttleKey, setThrottleKey] = useState(0);
  const [surface, setSurface] = useState<Surface | null>(null);
  const surfaceRef = useRef<Surface | null>(null);
  // expo-gl sizes its drawing buffer when the context is created, so the GL view
  // waits for the startup rotation into landscape to settle first.
  const [glMounted, setGlMounted] = useState(false);
  const [renderScale, setRenderScale] = useState(1);
  const renderScaleRef = useRef(1);

  useEffect(() => {
    if (!surface || glMounted) return;
    const id = setTimeout(() => setGlMounted(true), LAYOUT_SETTLE_MS);
    return () => clearTimeout(id);
  }, [surface, glMounted]);

  useEffect(() => {
    if (!surface) return;
    surfaceRef.current = surface;
    const renderer = rendererRef.current;
    if (!renderer) return;
    const scale = PIXEL_SCALE * renderScaleRef.current;
    renderer.setSize(surface.width * scale, surface.height * scale, false);
    worldRef.current?.setAspect(surface.width / surface.height);
  }, [surface]);

  useEffect(() => {
    const id = setInterval(() => {
      const next = readTelemetry(state);
      setTelemetry(next);
      if (!next.onGround) setHasFlown(true);
    }, 1000 / TELEMETRY_HZ);
    return () => clearInterval(id);
  }, [state]);

  const disposeGraphics = useCallback(() => {
    // Tearing down a GL view destroys its native context, so the teardown calls
    // three makes here can fail harmlessly.
    try {
      worldRef.current?.dispose();
      rendererRef.current?.dispose();
    } catch {
      // ignored
    }
    worldRef.current = null;
    rendererRef.current = null;
  }, []);

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      disposeGraphics();
    },
    [disposeGraphics]
  );

  const onContextCreate = useCallback(
    (gl: ExpoWebGLRenderingContext) => {
      // Guard against a second frame loop if the context is ever recreated.
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      disposeGraphics();

      if (renderScaleRef.current === 1 && isSoftwareRenderer(gl)) {
        renderScaleRef.current = SOFTWARE_RENDER_SCALE;
        // Remounts the GL view at a smaller drawing buffer; this callback runs
        // again against the new context.
        setRenderScale(SOFTWARE_RENDER_SCALE);
        return;
      }

      // Size from the laid-out view rather than gl.drawingBuffer*, which expo-gl
      // captures once at context creation and never refreshes.
      const layout = surfaceRef.current;
      const scale = PIXEL_SCALE * renderScaleRef.current;
      const width = layout ? Math.round(layout.width * scale) : gl.drawingBufferWidth;
      const height = layout ? Math.round(layout.height * scale) : gl.drawingBufferHeight;

      const renderer = createRenderer(gl, width, height);
      const world = createWorld(width / height);
      world.setViewMode(viewModeRef.current);
      rendererRef.current = renderer;
      worldRef.current = world;

      let previous = Date.now();
      const loop = () => {
        frameRef.current = requestAnimationFrame(loop);
        const now = Date.now();
        const dt = Math.min(0.25, (now - previous) / 1000);
        previous = now;

        advance(state, controls, dt);
        world.update(state, dt);

        const attitude = quatToEuler(state.orientation);
        channels.pitch.value = (attitude.pitch * 180) / Math.PI;
        channels.roll.value = (attitude.roll * 180) / Math.PI;
        channels.heading.value = ((((attitude.yaw * 180) / Math.PI) % 360) + 360) % 360;
        channels.ias.value = state.airspeed * 1.943844;
        channels.altitude.value = Math.max(0, -state.position.z) * 3.28084;
        channels.verticalSpeed.value = -state.velocity.z * 196.8504;
        channels.slip.value = ((state.beta * 180) / Math.PI) / 8;

        renderer.render(world.scene, world.camera);
        gl.endFrameEXP();
      };
      loop();
    },
    [channels, controls, disposeGraphics, state]
  );

  const toggleView = useCallback(() => {
    setViewMode((current) => {
      const next: ViewMode = current === "cockpit" ? "chase" : "cockpit";
      viewModeRef.current = next;
      worldRef.current?.setViewMode(next);
      return next;
    });
  }, []);

  const reset = useCallback(
    (inAir: boolean) => {
      if (inAir) resetToAir(state);
      else resetToRunway(state);
      controls.elevator = 0;
      controls.aileron = 0;
      controls.rudder = 0;
      controls.throttle = inAir ? 0.7 : 0;
      controls.brakes = false;
      setThrottleKey((k) => k + 1);
      setHasFlown(inAir);
    },
    [controls, state]
  );

  const onStick = useCallback(
    (aileron: number, elevator: number) => {
      controls.aileron = aileron;
      controls.elevator = elevator;
    },
    [controls]
  );

  const onThrottle = useCallback(
    (value: number) => {
      controls.throttle = value;
    },
    [controls]
  );

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSurface((previous) =>
      previous && previous.width === width && previous.height === height ? previous : { width, height }
    );
  }, []);

  return (
    <View style={styles.root} onLayout={onLayout}>
      {glMounted && surface && (
        <View style={styles.glHolder} pointerEvents="none">
          <GLView
            key={renderScale}
            style={{
              width: surface.width * renderScale,
              height: surface.height * renderScale,
              transform: renderScale === 1 ? undefined : [{ scale: 1 / renderScale }],
            }}
            msaaSamples={renderScale === 1 ? 4 : 0}
            onContextCreate={onContextCreate}
          />
        </View>
      )}

      <Hud channels={channels} telemetry={telemetry} />

      <View style={styles.topRight}>
        <ControlButton label={viewMode === "cockpit" ? "COCKPIT" : "CHASE"} onPress={toggleView} wide />
        <ControlButton label="RUNWAY" onPress={() => reset(false)} wide style={styles.spaced} />
        <ControlButton label="IN AIR" onPress={() => reset(true)} wide style={styles.spaced} />
      </View>

      <View style={styles.throttleHolder}>
        <ThrottleSlider key={throttleKey} initialValue={controls.throttle} onChange={onThrottle} />
      </View>

      <View style={styles.bottomBar}>
        <ControlButton label="< RUD" onHoldChange={(held) => (controls.rudder = held ? -1 : 0)} />
        <ControlButton
          label="BRAKE"
          onHoldChange={(held) => (controls.brakes = held)}
          style={styles.spacedHorizontal}
        />
        <ControlButton label="RUD >" onHoldChange={(held) => (controls.rudder = held ? 1 : 0)} />
      </View>

      <View style={styles.stickHolder}>
        <Joystick size={132} onChange={onStick} />
      </View>

      {!hasFlown && !telemetry.crashed && (
        <View style={styles.hint} pointerEvents="none">
          <Text style={[styles.hintTitle, glow]}>RUNWAY 36 &middot; CLEARED FOR TAKEOFF</Text>
          <Text style={[styles.hintBody, glow]}>Throttle up, hold the centreline with the rudder,</Text>
          <Text style={[styles.hintBody, glow]}>then ease back on the stick around 55 kt.</Text>
        </View>
      )}

      {telemetry.crashed && (
        <View style={styles.crashHint} pointerEvents="none">
          <Text style={[styles.hintBody, glow]}>Use RUNWAY or IN AIR to try again</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#000",
  },
  glHolder: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  topRight: {
    position: "absolute",
    top: 12,
    right: 12,
    alignItems: "flex-end",
  },
  spaced: {
    marginTop: 6,
  },
  spacedHorizontal: {
    marginHorizontal: 8,
  },
  throttleHolder: {
    position: "absolute",
    left: 14,
    top: "50%",
    marginTop: -110,
  },
  bottomBar: {
    position: "absolute",
    bottom: 14,
    alignSelf: "center",
    flexDirection: "row",
  },
  stickHolder: {
    position: "absolute",
    right: 14,
    bottom: 14,
  },
  hint: {
    position: "absolute",
    bottom: 84,
    alignSelf: "center",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: PANEL_BORDER,
    backgroundColor: PANEL_BG,
  },
  crashHint: {
    position: "absolute",
    top: "50%",
    marginTop: -62,
    alignSelf: "center",
  },
  hintTitle: {
    color: HUD_GREEN,
    fontFamily: MONO,
    fontSize: 12,
    letterSpacing: 1,
    marginBottom: 4,
  },
  hintBody: {
    color: HUD_DIM,
    fontFamily: MONO,
    fontSize: 11,
    lineHeight: 15,
  },
});

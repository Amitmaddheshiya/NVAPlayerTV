import React, { useEffect, useMemo, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";

// Fixed brand — the splash always shows "NVAPlayer" on every device,
// online or offline, with zero network dependency.
const BRAND_TEXT = "NVAPlayer";

const ORB_SIZE = 110;
const LETTER_DURATION = 750;
const LETTER_STAGGER = 190;
const LETTER_START_DELAY = 400;
const ARROW_START_DELAY = 300;
const ARROW_DURATION_BASE = 320;
const ARROW_DURATION_PER_LETTER = 70;

// Dotted ">" arrow — exact geometry from the CMS BrandLogo SVG (viewBox 48x24),
// scaled up for TV viewing distance. [cx, cy, r] in SVG units.
const ARROW_DOTS: Array<[number, number, number]> = [
  // upper arm
  [27, 8.5, 3.8], [20, 6, 2.7], [13, 3.5, 1.9], [6, 1, 1.5],
  // lower arm
  [27, 15.5, 3.8], [20, 18, 2.7], [13, 20.5, 1.9], [6, 23, 1.5],
  // vertex — biggest dot
  [33, 12, 5.4],
];
const ARROW_SCALE = 1.9;
const ARROW_W = 48 * ARROW_SCALE;
const ARROW_H = 24 * ARROW_SCALE;

// Segmented ring — 12 dots in 3 colour groups matching the Indian-flag
// orb rows (saffron / white / green); the whole ring rotates slowly.
const RING_DOTS = 12;
const RING_COLORS = ["#ff9933", "#ff9933", "#ff9933", "#ff9933", "#f8fafc", "#f8fafc", "#f8fafc", "#f8fafc", "#138808", "#138808", "#138808", "#138808"];

// Ashoka Chakra — 24 spokes + hub in flag navy, drawn with plain Views
// (no react-native-svg in this project).
const CHAKRA_SPOKES = 24;
const CHAKRA_NAVY = "#000080";
// Real Ashoka Chakra proportions: thin rim, 24 spokes that stop at a
// small centre nave (~18% of diameter) — spokes do NOT converge to a
// single point. Sized to sit inside the orb's white middle row.
const CHAKRA_SIZE = ORB_SIZE * 0.3;
const CHAKRA_HUB = CHAKRA_SIZE * 0.18;

/**
 * TV boot splash — RN port of the CMS BrandLogo lockup with an
 * Indian-flag orb (saffron/white/green + Ashoka Chakra) + dotted arrow
 * leading a live-write brand text.
 * Plays once on mount with the fixed "NVAPlayer" brand — no network,
 * no branding fetch, identical on every device online or offline.
 */
export default function SplashScreen() {
  const brandText = BRAND_TEXT;
  const letters = useMemo(() => Array.from(brandText), [brandText]);
  const lastSpace = brandText.lastIndexOf(" ");

  const arrowX = useRef(new Animated.Value(0)).current;
  const arrowIn = useRef(new Animated.Value(0)).current;
  const arrowGlow = useRef(new Animated.Value(0)).current;
  const orbFloat = useRef(new Animated.Value(0)).current;
  const ringSpin = useRef(new Animated.Value(0)).current;
  const lettersWidth = useRef(0);

  // Letter animations are created in useMemo (not an effect) so the first
  // paint already has opacity 0 — otherwise letters flash visible for a
  // frame before the effect runs.
  const letterAnims = useMemo(
    () => letters.map(() => new Animated.Value(0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [brandText]
  );

  // Rebuild/start letter animations whenever the brand text changes.
  useEffect(() => {
    const anims = letterAnims.map((v, i) =>
      Animated.timing(v, {
        toValue: 1,
        duration: LETTER_DURATION,
        delay: LETTER_START_DELAY + i * LETTER_STAGGER,
        easing: Easing.bezier(0.16, 1, 0.3, 1),
        useNativeDriver: true,
      })
    );
    Animated.parallel(anims).start();
  }, [letterAnims]);

  // Arrow pops in, zips to just past the LAST letter, then waits there
  // glowing while the text writes itself left→right behind it.
  useEffect(() => {
    arrowX.setValue(0);
    const t = setTimeout(() => {
      const target = Math.max(lettersWidth.current - 20, 0);
      Animated.timing(arrowX, {
        toValue: target,
        duration: letters.length * 180 + 1000,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandText]);

  // Arrow entrance — pops in at ~150ms (CMS --brand-delay), before it moves.
  useEffect(() => {
    arrowIn.setValue(0);
    Animated.timing(arrowIn, {
      toValue: 1,
      duration: 500,
      delay: 150,
      easing: Easing.bezier(0.16, 1, 0.3, 1),
      useNativeDriver: true,
    }).start();
  }, [brandText, arrowIn]);

  // Ambient loops: orb float, arrow glow pulse, ring spin.
  useEffect(() => {
    const float = Animated.loop(
      Animated.sequence([
        Animated.timing(orbFloat, { toValue: 1, duration: 2000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(orbFloat, { toValue: 0, duration: 2000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])
    );
    const glow = Animated.loop(
      Animated.sequence([
        Animated.timing(arrowGlow, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(arrowGlow, { toValue: 0, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])
    );
    const spin = Animated.loop(
      Animated.timing(ringSpin, {
        toValue: 1,
        duration: 8000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    float.start();
    glow.start();
    spin.start();
    return () => {
      float.stop();
      glow.stop();
      spin.stop();
    };
  }, [orbFloat, arrowGlow, ringSpin]);

  const orbTranslateY = orbFloat.interpolate({ inputRange: [0, 1], outputRange: [0, -8] });
  const orbScale = orbFloat.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] });
  const glowScale = arrowGlow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });
  const arrowInOpacity = arrowIn.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const arrowInScale = arrowIn.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] });
  const ringRotate = ringSpin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });

  return (
    <View style={styles.root}>
      <View style={styles.lockup}>
        {/* Brand orb — Indian flag rows + ring + Ashoka Chakra */}
        <Animated.View
          style={[
            styles.orb,
            { transform: [{ translateY: orbTranslateY }, { scale: orbScale }] },
          ]}
        >
          {/* Indian flag rows — saffron / white / green */}
          <View style={styles.orbRowSaffron} />
          <View style={styles.orbRowWhite} />
          <View style={styles.orbRowGreen} />
          {/* segmented spinning ring */}
          <Animated.View style={[styles.ring, { transform: [{ rotate: ringRotate }] }]}>
            {Array.from({ length: RING_DOTS }).map((_, i) => {
              const angle = (i / RING_DOTS) * Math.PI * 2;
              const radius = ORB_SIZE / 2 + 7;
              return (
                <View
                  key={i}
                  style={[
                    styles.ringDot,
                    {
                      backgroundColor: RING_COLORS[i],
                      left: ORB_SIZE / 2 + Math.cos(angle) * radius - 3,
                      top: ORB_SIZE / 2 + Math.sin(angle) * radius - 3,
                    },
                  ]}
                />
              );
            })}
          </Animated.View>
          {/* Ashoka Chakra in flag navy instead of the brand letter */}
          <View style={styles.chakra}>
            <View style={styles.chakraRing} />
            {Array.from({ length: CHAKRA_SPOKES }).map((_, i) => (
              <View
                key={i}
                style={[styles.chakraSpokeWrap, { transform: [{ rotate: `${(i * 360) / CHAKRA_SPOKES}deg` }] }]}
              >
                <View style={styles.chakraSpoke} />
              </View>
            ))}
            <View style={styles.chakraHub} />
          </View>
        </Animated.View>

        {/* Arrow + live-write text */}
        <View style={styles.textWrap}>
          <Animated.View style={[styles.arrowMove, { transform: [{ translateX: arrowX }] }]}>
            <Animated.View style={{ opacity: arrowInOpacity, transform: [{ scale: arrowInScale }] }}>
              <Animated.View style={[styles.arrowGlow, { transform: [{ scale: glowScale }] }]}>
                <View style={styles.arrow}>
                {ARROW_DOTS.map(([cx, cy, r], i) => (
                  <View
                    key={i}
                    style={[
                      styles.arrowDot,
                      {
                        width: r * 2 * ARROW_SCALE,
                        height: r * 2 * ARROW_SCALE,
                        borderRadius: r * ARROW_SCALE,
                        left: cx * ARROW_SCALE - r * ARROW_SCALE,
                        top: cy * ARROW_SCALE - r * ARROW_SCALE,
                      },
                    ]}
                  />
                ))}
                </View>
              </Animated.View>
            </Animated.View>
          </Animated.View>
          <View
            style={styles.letters}
            onLayout={(e) => {
              lettersWidth.current = e.nativeEvent.layout.width;
            }}
          >
            {letters.map((ch, i) => {
              const anim = letterAnims[i];
              const color = lastSpace === -1 || i <= lastSpace ? "#fc0330" : "#3b82f6";
              return (
                <Animated.Text
                  key={`${i}-${ch}`}
                  style={[
                    styles.letter,
                    { color },
                    anim && {
                      opacity: anim,
                      transform: [
                        {
                          translateX: anim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [-46 * 2.2, 0],
                          }),
                        },
                        {
                          scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }),
                        },
                      ],
                    },
                  ]}
                >
                  {ch === " " ? "\u00A0" : ch}
                </Animated.Text>
              );
            })}
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#000000",
    justifyContent: "center",
    alignItems: "center",
  },
  lockup: {
    flexDirection: "row",
    alignItems: "center",
  },
  orb: {
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: ORB_SIZE / 2,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    // light base — the 3 colour rows cover it fully
    backgroundColor: "#ffffff",
  },
  orbRowSaffron: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: "33.4%",
    backgroundColor: "#ff9933",
  },
  orbRowWhite: {
    position: "absolute",
    top: "33.3%",
    left: 0,
    right: 0,
    height: "33.4%",
    backgroundColor: "#ffffff",
  },
  orbRowGreen: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: "33.4%",
    backgroundColor: "#138808",
  },
  ring: {
    position: "absolute",
    top: 0,
    left: 0,
    width: ORB_SIZE,
    height: ORB_SIZE,
  },
  ringDot: {
    position: "absolute",
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  chakra: {
    width: CHAKRA_SIZE,
    height: CHAKRA_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  chakraRing: {
    position: "absolute",
    width: CHAKRA_SIZE,
    height: CHAKRA_SIZE,
    borderRadius: CHAKRA_SIZE / 2,
    borderWidth: 2.5,
    borderColor: CHAKRA_NAVY,
  },
  chakraSpokeWrap: {
    position: "absolute",
    left: CHAKRA_SIZE / 2,
    top: CHAKRA_SIZE / 2,
    width: 0,
    height: 0,
  },
  chakraSpoke: {
    position: "absolute",
    left: -1,
    // Real chakra: spoke runs from just inside the rim to the hub edge —
    // it must NOT reach the centre, otherwise all 24 lines converge.
    top: -(CHAKRA_SIZE / 2) + 1.5,
    width: 2,
    height: CHAKRA_SIZE / 2 - 1.5 - CHAKRA_HUB / 2,
    backgroundColor: CHAKRA_NAVY,
  },
  chakraHub: {
    width: CHAKRA_HUB,
    height: CHAKRA_HUB,
    borderRadius: CHAKRA_HUB / 2,
    backgroundColor: CHAKRA_NAVY,
  },
  textWrap: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 6,
    position: "relative",
  },
  arrowMove: {
    // Absolutely positioned so the arrow NEVER pushes the letters — the
    // text sits flush against the orb and the arrow glides over/behind it.
    // top/bottom 0 + center keeps the arrow vertically centred on the text.
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    justifyContent: "center",
  },
  arrowGlow: {
    // glow approximated by a soft red halo behind the dots
  },
  arrow: {
    width: ARROW_W,
    height: ARROW_H,
  },
  arrowDot: {
    position: "absolute",
    backgroundColor: "#fc0330",
  },
  letters: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 0,
  },
  letter: {
    fontSize: 44,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
});

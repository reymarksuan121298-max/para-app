import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { WebView, WebViewMessageEvent, WebViewProps } from 'react-native-webview';
import { borderRadius, spacing, typography, Colors } from '../../theme';

// react-native-webview v14 class component JSX typing compatibility with React 18 @types/react
const TypedWebView = WebView as unknown as React.ComponentType<
  WebViewProps & { ref?: React.Ref<WebView> }
>;
import { useTheme } from '../../hooks/useTheme';
import { LocationItem } from '../../types';
import { Button } from '../common/Button';
import { getCurrentCoordinates, reverseGeocode } from '../../utils/location';
import { MAKILALA_COORDINATES } from '../../utils/constants';
import { isPointInsideRegion } from '../../utils/regions';

// Static HTML + source object reference so Android WebView NEVER reloads on React re-renders
const STATIC_DROP_PIN_HTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
    <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
    <style>
      html, body, #map { width: 100%; height: 100%; margin: 0; padding: 0; background: #F1F5F9; }
      .layer-toggle {
        position: absolute; top: 12px; right: 12px; z-index: 1000;
        background: #FFFFFF; border-radius: 8px; box-shadow: 0 2px 8px rgba(0,0,0,0.18);
        display: flex; overflow: hidden; border: 1px solid #E2E8F0;
      }
      .layer-btn {
        border: none; background: transparent; padding: 7px 12px;
        font-size: 12px; font-weight: 600; color: #475569; cursor: pointer;
      }
      .layer-btn.active { background: #0D9488; color: #FFFFFF; }
    </style>
  </head>
  <body>
    <div id="map"></div>
    <div class="layer-toggle">
      <button id="btnStreet" class="layer-btn active" onclick="switchLayer('street')">Street</button>
      <button id="btnSat" class="layer-btn" onclick="switchLayer('satellite')">Satellite</button>
    </div>
    <script>
      var map = L.map('map', {
        zoomControl: false,
        attributionControl: false,
        trackResize: false
      }).setView([${MAKILALA_COORDINATES.latitude}, ${MAKILALA_COORDINATES.longitude}], 16);

      var streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
      var satLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 });

      window.switchLayer = function(type) {
        if (type === 'street') {
          map.removeLayer(satLayer); streetLayer.addTo(map);
          document.getElementById('btnStreet').classList.add('active');
          document.getElementById('btnSat').classList.remove('active');
        } else {
          map.removeLayer(streetLayer); satLayer.addTo(map);
          document.getElementById('btnSat').classList.add('active');
          document.getElementById('btnStreet').classList.remove('active');
        }
      };

      function postPin(lat, lng) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'pin_moved',
            latitude: lat,
            longitude: lng
          }));
        }
      }

      map.on('dragstart', function() {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'drag_start' }));
        }
      });

      // Emit ONLY on explicit user gestures (dragend & click) — never on resize/programmatic moveend
      map.on('dragend', function() {
        var c = map.getCenter();
        postPin(c.lat, c.lng);
      });

      map.on('click', function(e) {
        map.panTo([e.latlng.lat, e.latlng.lng], { animate: true, duration: 0.25 });
        postPin(e.latlng.lat, e.latlng.lng);
      });

      window.setPinCenter = function(lat, lng, animate) {
        if (animate) {
          map.flyTo([lat, lng], Math.max(map.getZoom(), 16), { duration: 0.35 });
        } else {
          map.setView([lat, lng], 16, { animate: false });
        }
      };
    </script>
  </body>
  </html>
`;

const WEBVIEW_SOURCE = { html: STATIC_DROP_PIN_HTML };

interface DropPinMapModalProps {
  visible: boolean;
  mode: 'pickup' | 'dropoff';
  title: string;
  initialCoord?: { latitude: number; longitude: number } | null;
  onConfirm: (location: LocationItem) => void;
  onClose: () => void;
}

export const DropPinMapModal: React.FC<DropPinMapModalProps> = ({
  visible,
  mode,
  title,
  initialCoord,
  onConfirm,
  onClose,
}) => {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const webViewRef = useRef<WebView>(null);
  const geocodeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const geocodeSeqRef = useRef(0);
  const lastResolvedKeyRef = useRef<string | null>(null);
  const mapLoadedRef = useRef(false);
  const pendingCenterRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const wasVisibleRef = useRef(false);
  const isOpenRef = useRef(false);

  const initialLat = initialCoord?.latitude ?? null;
  const initialLng = initialCoord?.longitude ?? null;

  const [pinnedCoord, setPinnedCoord] = useState<{ latitude: number; longitude: number }>({
    latitude: initialLat ?? MAKILALA_COORDINATES.latitude,
    longitude: initialLng ?? MAKILALA_COORDINATES.longitude,
  });
  const [resolvedName, setResolvedName] = useState<string>('Makilala, North Cotabato');
  const [resolvedAddress, setResolvedAddress] = useState<string>('Drag map or tap to drop pin');
  const [isDragging, setIsDragging] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [outOfRegion, setOutOfRegion] = useState(false);

  const moveMapPin = useCallback((lat: number, lng: number, animate: boolean) => {
    pendingCenterRef.current = { latitude: lat, longitude: lng };
    if (mapLoadedRef.current) {
      const js = `if (window.setPinCenter) { window.setPinCenter(${lat}, ${lng}, ${animate ? 'true' : 'false'}); } true;`;
      webViewRef.current?.injectJavaScript(js);
    }
  }, []);

  const resolvePinAddress = useCallback((lat: number, lng: number, force = false) => {
    const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (!force && lastResolvedKeyRef.current === coordKey) {
      return;
    }

    if (geocodeTimerRef.current) {
      clearTimeout(geocodeTimerRef.current);
      geocodeTimerRef.current = null;
    }

    const inside = isPointInsideRegion(lat, lng);
    setOutOfRegion(!inside);
    if (!inside) {
      lastResolvedKeyRef.current = coordKey;
      setResolving(false);
      setResolvedName('Outside Service Area');
      setResolvedAddress('Please move the pin inside Region 12 (SOCCSKSARGEN).');
      return;
    }

    lastResolvedKeyRef.current = coordKey;
    const reqId = ++geocodeSeqRef.current;
    setResolving(true);

    geocodeTimerRef.current = setTimeout(async () => {
      try {
        const result = await reverseGeocode(lat, lng);
        if (!isOpenRef.current || geocodeSeqRef.current !== reqId) return;
        setResolvedName(result.name || 'Pinned Location');
        setResolvedAddress(result.fullAddress || `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      } catch {
        if (!isOpenRef.current || geocodeSeqRef.current !== reqId) return;
        setResolvedName('Pinned Location');
        setResolvedAddress(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      } finally {
        if (isOpenRef.current && geocodeSeqRef.current === reqId) {
          setResolving(false);
        }
      }
    }, 350);
  }, []);

  // Initialize strictly once when modal transitions from closed -> open
  useEffect(() => {
    isOpenRef.current = visible;
    if (!visible) {
      wasVisibleRef.current = false;
      mapLoadedRef.current = false;
      lastResolvedKeyRef.current = null;
      geocodeSeqRef.current += 1;
      if (geocodeTimerRef.current) {
        clearTimeout(geocodeTimerRef.current);
        geocodeTimerRef.current = null;
      }
      setResolving(false);
      setIsDragging(false);
      return;
    }

    if (wasVisibleRef.current) {
      return;
    }
    wasVisibleRef.current = true;

    const startLat = initialLat ?? MAKILALA_COORDINATES.latitude;
    const startLng = initialLng ?? MAKILALA_COORDINATES.longitude;
    setPinnedCoord({ latitude: startLat, longitude: startLng });
    moveMapPin(startLat, startLng, false);
    resolvePinAddress(startLat, startLng, true);

    let cancelled = false;
    if (initialLat === null || initialLng === null) {
      getCurrentCoordinates()
        .then((coords) => {
          if (cancelled || !coords) return;
          if (isPointInsideRegion(coords.latitude, coords.longitude)) {
            setPinnedCoord(coords);
            moveMapPin(coords.latitude, coords.longitude, true);
            resolvePinAddress(coords.latitude, coords.longitude, true);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [visible, initialLat, initialLng, moveMapPin, resolvePinAddress]);

  const handleMapLoadEnd = useCallback(() => {
    mapLoadedRef.current = true;
    const target = pendingCenterRef.current;
    if (target) {
      const js = `if (window.setPinCenter) { window.setPinCenter(${target.latitude}, ${target.longitude}, false); } true;`;
      webViewRef.current?.injectJavaScript(js);
    }
  }, []);

  const handleRecenterGps = async () => {
    try {
      setLocatingGps(true);
      const coords = await getCurrentCoordinates();
      if (!coords) {
        Alert.alert('GPS Unavailable', 'Could not read your current GPS location.');
        return;
      }
      if (!isPointInsideRegion(coords.latitude, coords.longitude)) {
        Alert.alert(
          'Outside Region 12',
          'Your GPS position is outside Region 12. Please drag the map pin manually inside Region 12.'
        );
        return;
      }
      setPinnedCoord(coords);
      moveMapPin(coords.latitude, coords.longitude, true);
      resolvePinAddress(coords.latitude, coords.longitude, true);
    } finally {
      setLocatingGps(false);
    }
  };

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const payload = JSON.parse(event.nativeEvent.data) as {
          type?: string;
          latitude?: number;
          longitude?: number;
        };
        if (payload.type === 'drag_start') {
          setIsDragging(true);
        } else if (
          payload.type === 'pin_moved' &&
          typeof payload.latitude === 'number' &&
          typeof payload.longitude === 'number'
        ) {
          setIsDragging(false);
          setPinnedCoord({ latitude: payload.latitude, longitude: payload.longitude });
          resolvePinAddress(payload.latitude, payload.longitude);
        }
      } catch {
        // ignore malformed messages
      }
    },
    [resolvePinAddress]
  );

  const handleConfirmPin = () => {
    if (outOfRegion) {
      Alert.alert(
        'Location Outside Service Area',
        'PARA Tricycle operates within Region 12 (SOCCSKSARGEN). Please drop the pin inside Region 12.'
      );
      return;
    }

    const pinIcon = mode === 'pickup' ? '🟢' : '🔴';
    const fallbackCoordLabel = `${pinnedCoord.latitude.toFixed(5)}, ${pinnedCoord.longitude.toFixed(5)}`;
    const selectedItem: LocationItem = {
      location_id: `pin-${mode}-${Date.now()}`,
      name: `${pinIcon} ${resolving ? 'Pinned Location' : resolvedName}`,
      address: resolving ? fallbackCoordLabel : resolvedAddress,
      latitude: pinnedCoord.latitude,
      longitude: pinnedCoord.longitude,
      is_popular: false,
      created_at: new Date().toISOString(),
    };

    onConfirm(selectedItem);
    onClose();
  };

  const isPickup = mode === 'pickup';

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safeArea}>
        {/* Top Bar */}
        <View style={styles.header}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>Drag map or tap anywhere to drop pin</Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeText}>✕</Text>
          </TouchableOpacity>
        </View>

        {/* Interactive Map + Fixed Center Pin */}
        <View style={styles.mapWrapper}>
          <TypedWebView
            ref={webViewRef}
            originWhitelist={['*']}
            source={WEBVIEW_SOURCE}
            style={styles.webview}
            javaScriptEnabled
            domStorageEnabled
            onLoadEnd={handleMapLoadEnd}
            onMessage={handleWebViewMessage}
          />

          {/* Center Crosshair Pin Overlay */}
          <View style={styles.centerPinOverlay} pointerEvents="none">
            <View
              style={[
                styles.pinCallout,
                { backgroundColor: isPickup ? '#0D9488' : '#DC2626' },
                isDragging && styles.pinCalloutLifted,
              ]}
            >
              <Text style={styles.pinCalloutText}>
                {isPickup ? 'PICKUP PIN' : 'DESTINATION PIN'}
              </Text>
            </View>
            <Text style={[styles.pinEmoji, isDragging && styles.pinEmojiLifted]}>
              {isPickup ? '📍' : '🏁'}
            </Text>
            <View style={styles.pinShadow} />
          </View>

          {/* Floating Recenter GPS Button */}
          <TouchableOpacity
            style={styles.gpsFab}
            onPress={handleRecenterGps}
            disabled={locatingGps}
            activeOpacity={0.85}
          >
            {locatingGps ? (
              <ActivityIndicator size="small" color={colors.primaryDark} />
            ) : (
              <Text style={styles.gpsFabIcon}>🎯</Text>
            )}
          </TouchableOpacity>
        </View>

        {/* Bottom Address Preview & Confirm Sheet */}
        <View style={styles.bottomCard}>
          <View style={styles.addressRow}>
            <View
              style={[
                styles.badgeDot,
                { backgroundColor: outOfRegion ? colors.danger : isPickup ? colors.success : colors.danger },
              ]}
            />
            <View style={styles.addressDetails}>
              <View style={styles.labelRow}>
                <Text style={styles.addressLabel}>
                  {isPickup ? 'PINNED PICKUP POINT' : 'PINNED DESTINATION'}
                </Text>
                {resolving && (
                  <View style={styles.resolvingBadge}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.resolvingText}>Updating...</Text>
                  </View>
                )}
              </View>
              <View style={styles.addressPreviewBox}>
                <Text
                  style={[styles.addressTitle, outOfRegion && { color: colors.danger }]}
                  numberOfLines={1}
                >
                  {resolvedName}
                </Text>
                <Text style={styles.addressSubtitle} numberOfLines={2}>
                  {resolvedAddress}
                </Text>
              </View>
              <Text style={styles.coordsText}>
                {pinnedCoord.latitude.toFixed(5)}, {pinnedCoord.longitude.toFixed(5)}
              </Text>
            </View>
          </View>

          <Button
            title={
              outOfRegion
                ? 'Pin Must Be Inside Region 12'
                : isPickup
                ? 'Confirm Pickup Pin 📍'
                : 'Confirm Destination Pin 🏁'
            }
            onPress={handleConfirmPin}
            disabled={outOfRegion}
            size="lg"
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
};

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headerTextWrap: {
      flex: 1,
      paddingRight: spacing.sm,
    },
    title: {
      ...typography.heading3,
      color: colors.textPrimary,
    },
    subtitle: {
      ...typography.caption,
      color: colors.textSecondary,
      marginTop: 2,
    },
    closeBtn: {
      padding: spacing.xs,
    },
    closeText: {
      fontSize: 20,
      fontWeight: '700',
      color: colors.textSecondary,
    },
    mapWrapper: {
      flex: 1,
      position: 'relative',
    },
    webview: {
      flex: 1,
    },
    centerPinOverlay: {
      position: 'absolute',
      top: '50%',
      left: '50%',
      marginLeft: -64,
      marginTop: -68,
      width: 128,
      alignItems: 'center',
    },
    pinCallout: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: borderRadius.full,
      marginBottom: 4,
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 4,
      elevation: 4,
    },
    pinCalloutLifted: {
      transform: [{ translateY: -8 }],
    },
    pinCalloutText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.5,
    },
    pinEmoji: {
      fontSize: 34,
      lineHeight: 38,
    },
    pinEmojiLifted: {
      transform: [{ translateY: -8 }],
    },
    pinShadow: {
      width: 12,
      height: 5,
      borderRadius: 6,
      backgroundColor: 'rgba(15, 23, 42, 0.35)',
      marginTop: -2,
    },
    gpsFab: {
      position: 'absolute',
      right: spacing.md,
      bottom: spacing.md,
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border,
      shadowColor: '#0F172A',
      shadowOpacity: 0.2,
      shadowRadius: 6,
      elevation: 6,
    },
    gpsFabIcon: {
      fontSize: 20,
    },
    bottomCard: {
      backgroundColor: colors.surface,
      padding: spacing.md,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      shadowColor: '#0F172A',
      shadowOpacity: 0.12,
      shadowRadius: 10,
      elevation: 8,
    },
    addressRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      marginBottom: spacing.md,
    },
    badgeDot: {
      width: 12,
      height: 12,
      borderRadius: 6,
      marginTop: 5,
      marginRight: spacing.sm,
    },
    addressDetails: {
      flex: 1,
    },
    labelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      height: 18,
    },
    addressLabel: {
      ...typography.captionBold,
      fontSize: 11,
      color: colors.textMuted,
      letterSpacing: 0.4,
    },
    resolvingBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    addressPreviewBox: {
      height: 58,
      justifyContent: 'center',
    },
    addressTitle: {
      ...typography.bodyBold,
      color: colors.textPrimary,
      marginTop: 2,
    },
    addressSubtitle: {
      ...typography.caption,
      color: colors.textSecondary,
      marginTop: 2,
    },
    coordsText: {
      ...typography.caption,
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 4,
    },
    resolvingText: {
      ...typography.caption,
      fontSize: 11,
      color: colors.primary,
    },
  });

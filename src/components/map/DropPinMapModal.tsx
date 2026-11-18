import React, { useEffect, useMemo, useRef, useState } from 'react';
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

  const defaultLat = initialCoord?.latitude ?? MAKILALA_COORDINATES.latitude;
  const defaultLng = initialCoord?.longitude ?? MAKILALA_COORDINATES.longitude;

  const [pinnedCoord, setPinnedCoord] = useState<{ latitude: number; longitude: number }>({
    latitude: defaultLat,
    longitude: defaultLng,
  });
  const [resolvedName, setResolvedName] = useState<string>('Move map to place pin');
  const [resolvedAddress, setResolvedAddress] = useState<string>('Makilala, North Cotabato');
  const [isDragging, setIsDragging] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [outOfRegion, setOutOfRegion] = useState(false);

  const resolvePinAddress = (lat: number, lng: number) => {
    if (geocodeTimerRef.current) {
      clearTimeout(geocodeTimerRef.current);
    }

    const inside = isPointInsideRegion(lat, lng);
    setOutOfRegion(!inside);
    if (!inside) {
      setResolving(false);
      setResolvedName('Outside Service Area');
      setResolvedAddress('Please move the pin inside Region 12 (SOCCSKSARGEN).');
      return;
    }

    setResolving(true);
    geocodeTimerRef.current = setTimeout(async () => {
      try {
        const result = await reverseGeocode(lat, lng);
        setResolvedName(result.name || 'Pinned Location');
        setResolvedAddress(result.fullAddress || `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      } catch {
        setResolvedName('Pinned Location');
        setResolvedAddress(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      } finally {
        setResolving(false);
      }
    }, 350);
  };

  useEffect(() => {
    if (!visible) {
      if (geocodeTimerRef.current) {
        clearTimeout(geocodeTimerRef.current);
      }
      return;
    }

    const startLat = initialCoord?.latitude ?? MAKILALA_COORDINATES.latitude;
    const startLng = initialCoord?.longitude ?? MAKILALA_COORDINATES.longitude;
    setPinnedCoord({ latitude: startLat, longitude: startLng });
    resolvePinAddress(startLat, startLng);

    if (!initialCoord) {
      getCurrentCoordinates()
        .then((coords) => {
          if (coords && isPointInsideRegion(coords.latitude, coords.longitude)) {
            setPinnedCoord(coords);
            resolvePinAddress(coords.latitude, coords.longitude);
            const js = `if (window.flyToPin) { window.flyToPin(${coords.latitude}, ${coords.longitude}); }`;
            webViewRef.current?.injectJavaScript(js);
          }
        })
        .catch(() => {});
    }

    return () => {
      if (geocodeTimerRef.current) {
        clearTimeout(geocodeTimerRef.current);
      }
    };
  }, [visible, initialCoord]);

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
      resolvePinAddress(coords.latitude, coords.longitude);
      const js = `if (window.flyToPin) { window.flyToPin(${coords.latitude}, ${coords.longitude}); }`;
      webViewRef.current?.injectJavaScript(js);
    } finally {
      setLocatingGps(false);
    }
  };

  const handleWebViewMessage = (event: WebViewMessageEvent) => {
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
  };

  const handleConfirmPin = () => {
    if (outOfRegion) {
      Alert.alert(
        'Location Outside Service Area',
        'PARA Tricycle operates within Region 12 (SOCCSKSARGEN). Please drop the pin inside Region 12.'
      );
      return;
    }

    const pinIcon = mode === 'pickup' ? '🟢' : '🔴';
    const selectedItem: LocationItem = {
      location_id: `pin-${mode}-${Date.now()}`,
      name: `${pinIcon} ${resolvedName}`,
      address: resolvedAddress,
      latitude: pinnedCoord.latitude,
      longitude: pinnedCoord.longitude,
      is_popular: false,
      created_at: new Date().toISOString(),
    };

    onConfirm(selectedItem);
    onClose();
  };

  const mapHtml = useMemo(
    () => `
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
          var map = L.map('map', { zoomControl: false, attributionControl: false })
            .setView([${defaultLat}, ${defaultLng}], 17);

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

          function postCenter() {
            var c = map.getCenter();
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'pin_moved',
              latitude: c.lat,
              longitude: c.lng
            }));
          }

          map.on('movestart', function() {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'drag_start' }));
          });

          map.on('moveend', postCenter);

          map.on('click', function(e) {
            map.flyTo([e.latlng.lat, e.latlng.lng], Math.max(map.getZoom(), 17), { duration: 0.35 });
          });

          window.flyToPin = function(lat, lng) {
            map.flyTo([lat, lng], 17, { duration: 0.4 });
          };
        </script>
      </body>
      </html>
    `,
    [defaultLat, defaultLng]
  );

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
            source={{ html: mapHtml }}
            style={styles.webview}
            javaScriptEnabled
            domStorageEnabled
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
              <Text style={styles.addressLabel}>
                {isPickup ? 'PINNED PICKUP POINT' : 'PINNED DESTINATION'}
              </Text>
              {resolving ? (
                <View style={styles.resolvingRow}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={styles.resolvingText}>Finding address...</Text>
                </View>
              ) : (
                <>
                  <Text
                    style={[styles.addressTitle, outOfRegion && { color: colors.danger }]}
                    numberOfLines={1}
                  >
                    {resolvedName}
                  </Text>
                  <Text style={styles.addressSubtitle} numberOfLines={2}>
                    {resolvedAddress}
                  </Text>
                </>
              )}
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
            disabled={outOfRegion || resolving}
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
    addressLabel: {
      ...typography.captionBold,
      fontSize: 11,
      color: colors.textMuted,
      letterSpacing: 0.4,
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
    resolvingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      marginTop: 4,
    },
    resolvingText: {
      ...typography.caption,
      color: colors.primary,
    },
  });

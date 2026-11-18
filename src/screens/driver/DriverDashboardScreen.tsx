import React, { useMemo, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  Switch,
  ScrollView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { CompositeScreenProps } from '@react-navigation/native';
import { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  DriverStackParamList,
  DriverTabParamList,
  Ride,
} from '../../types';
import { typography, spacing, borderRadius, Colors } from '../../theme';
import { Header } from '../../components/common/Header';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { MapViewContainer } from '../../components/map/MapViewContainer';
import { IncomingRequestModal } from '../../components/driver/IncomingRequestModal';
import { formatCurrency } from '../../utils/fareCalculator';
import { useAuthStore } from '../../store/authStore';
import { useDriverStore } from '../../store/driverStore';
import { useDriverLocation } from '../../hooks/useDriverLocation';
import { acceptRide, subscribeToPendingRides, getPendingRides } from '../../api/rides';
import { getDriverEarningsSummary } from '../../api/drivers';
import { supabase } from '../../api/supabaseClient';
import { DISPATCH_RADIUS_KM } from '../../utils/constants';
import {
  getVehicleTypeDisplay,
  isDriverEligibleForBooking,
  resolveDriverVehicleType,
} from '../../utils/vehicleSelection';

type Props = CompositeScreenProps<
  BottomTabScreenProps<DriverTabParamList, 'DriverDashboard'>,
  NativeStackScreenProps<DriverStackParamList>
>;

import { LocationPickerModal } from '../../components/map/LocationPickerModal';
import { LocationItem } from '../../types';
import { SidebarDrawer } from '../../components/common/SidebarDrawer';
import { getErrorMessage } from '../../utils/errors';
import { useTheme } from '../../hooks/useTheme';
import { useFareSettings } from '../../hooks/useFareSettings';
import { getCurrentCoordinates } from '../../utils/location';

export const DriverDashboardScreen: React.FC<any> = ({ navigation }) => {
  const user = useAuthStore((s) => s.user);
  const driver = useAuthStore((s) => s.driver);
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { settings: fareSettings } = useFareSettings();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showAreaPicker, setShowAreaPicker] = useState(false);
  const [customAreaName, setCustomAreaName] = useState<string | null>(null);

  const {
    status,
    currentLat,
    currentLng,
    incomingRequest,
    declinedRideIds,
    toggleOnline,
    setIncomingRequest,
    declineRequest,
    isLoading,
  } = useDriverStore();

  const [earningsSummary, setEarningsSummary] = useState({
    todayTotal: 0,
    todayTrips: 0,
    weekTotal: 0,
  });
  const [activeOngoingTrip, setActiveOngoingTrip] = useState<Ride | null>(null);

  const isOnline = status === 'online';

  // Inspect if driver currently has an active trip and auto-heal orphaned 'on_trip' status
  useEffect(() => {
    if (!driver?.driver_id) return;

    const checkOngoingTrip = async () => {
      try {
        const { data: ongoing } = await supabase
          .from('rides')
          .select('*, passenger:passengers(*, user:users(*))')
          .eq('driver_id', driver.driver_id)
          .in('status', ['accepted', 'en_route_to_pickup', 'in_progress'])
          .order('requested_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (ongoing) {
          setActiveOngoingTrip(ongoing as Ride);
          useDriverStore.getState().setStatus('on_trip');
        } else {
          setActiveOngoingTrip(null);
          // Auto-heal orphaned 'on_trip' status if no actual active ride exists
          if (useDriverStore.getState().status === 'on_trip' || driver.status === 'on_trip') {
            useDriverStore.getState().setStatus('online');
            await supabase
              .from('drivers')
              .update({ status: 'online', updated_at: new Date().toISOString() })
              .eq('driver_id', driver.driver_id);
          }
        }
      } catch {}
    };

    checkOngoingTrip();

    const sub = supabase
      .channel(`driver_ongoing_rides_${driver.driver_id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'rides',
          filter: `driver_id=eq.${driver.driver_id}`,
        },
        () => {
          checkOngoingTrip();
        }
      )
      .subscribe();

    return () => {
      sub.unsubscribe();
    };
  }, [driver?.driver_id]);

  // Broadcast driver GPS coordinates while online
  useDriverLocation(driver?.driver_id, isOnline);

  // Fetch earnings summary & listen to real-time completions/payments
  useEffect(() => {
    if (!driver?.driver_id) return;

    const refreshEarnings = () => {
      getDriverEarningsSummary(driver.driver_id).then(setEarningsSummary).catch(() => {});
    };

    refreshEarnings();

    // Realtime channel for rides & payments update
    const channel = supabase
      .channel(`driver_earnings_${driver.driver_id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'rides',
          filter: `driver_id=eq.${driver.driver_id}`,
        },
        () => {
          refreshEarnings();
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'payments',
        },
        () => {
          refreshEarnings();
        }
      )
      .subscribe();

    return () => {
      channel.unsubscribe();
    };
  }, [driver?.driver_id, status]);

  // Realtime subscription + active polling for incoming pending rides in driver's nearby area
  useEffect(() => {
    if (!isOnline || !driver?.driver_id) return;

    const checkRideEligibility = (ride: Ride) => {
      if (!ride || ride.status !== 'pending') return;

      // Read the live driver snapshot instead of closing over render values:
      // GPS ticks change currentLat/currentLng constantly, and having them in
      // the effect deps tore down (and re-created) the realtime channel and
      // polling interval on every tick.
      const { currentLat, currentLng, declinedRideIds } = useDriverStore.getState();

      // 1. Check if driver has already declined this ride
      if (declinedRideIds.includes(ride.ride_id)) return;

      // 2. Enforce 300m radius, vehicle kind (Turtle Cab vs Standard Tricycle), and seat capacity
      const driverLat = currentLat ?? (driver.current_lat ? Number(driver.current_lat) : null);
      const driverLng = currentLng ?? (driver.current_lng ? Number(driver.current_lng) : null);
      const matchRadius = Number(fareSettings?.match_radius_km) || DISPATCH_RADIUS_KM;

      const eligibility = isDriverEligibleForBooking({
        driverLat,
        driverLng,
        driverSeatCapacity: driver.seat_capacity || 6,
        driverVehicleType: driver.vehicle_type,
        pickupLat: Number(ride.pickup_lat),
        pickupLng: Number(ride.pickup_lng),
        passengerCount: ride.passenger_count || 1,
        requestedVehicleType: ride.requested_vehicle_type,
        radiusKm: matchRadius,
      });

      if (!eligibility.eligible) {
        return; // Skip booking outside 300m radius, wrong vehicle kind, or over capacity
      }

      // Display incoming ride alert
      setIncomingRequest(ride);
    };

    const handleRideCancelledOrTaken = (cancelledRideId: string, rideStatus?: string) => {
      const currentReq = useDriverStore.getState().incomingRequest;
      if (currentReq && currentReq.ride_id === cancelledRideId) {
        setIncomingRequest(null);
        if (rideStatus === 'cancelled') {
          Alert.alert(
            'Passenger Cancelled',
            'The passenger has cancelled this booking request.'
          );
        }
      }
    };

    const channel = subscribeToPendingRides(checkRideEligibility, handleRideCancelledOrTaken);

    // Backup polling check every 3 seconds so cancellations and new requests are synced instantly
    const pollTimer = setInterval(async () => {
      try {
        const currentReq = useDriverStore.getState().incomingRequest;
        if (currentReq) {
          const { data: checkStillPending } = await supabase
            .from('rides')
            .select('status')
            .eq('ride_id', currentReq.ride_id)
            .maybeSingle();

          if (checkStillPending && checkStillPending.status !== 'pending') {
            setIncomingRequest(null);
            if (checkStillPending.status === 'cancelled') {
              Alert.alert(
                'Passenger Cancelled',
                'The passenger has cancelled this booking request.'
              );
            }
            return;
          }
        }

        const pending = await getPendingRides();
        const { declinedRideIds } = useDriverStore.getState();
        for (const r of pending) {
          if (!declinedRideIds.includes(r.ride_id)) {
            checkRideEligibility(r);
            break;
          }
        }
      } catch {}
    }, 3000);

    return () => {
      channel.unsubscribe();
      clearInterval(pollTimer);
    };
  }, [isOnline, driver?.driver_id, driver?.seat_capacity, fareSettings?.match_radius_km, setIncomingRequest]);

  const handleToggleOnline = async () => {
    if (!driver?.driver_id) {
      Alert.alert(
        'Driver Profile Missing',
        'Could not locate your driver account record. Please sign out and sign back in.'
      );
      return;
    }
    const targetStatus = !isOnline;
    await toggleOnline(driver.driver_id);
    const storeError = useDriverStore.getState().error;
    if (storeError) {
      Alert.alert('Status Update Failed', storeError);
      return;
    }
    if (targetStatus) {
      const coords = await getCurrentCoordinates();
      if (coords) {
        await useDriverStore.getState().broadcastLocation(driver.driver_id, coords.latitude, coords.longitude);
      }
    }
  };

  const handleAcceptRide = async (ride: Ride) => {
    if (!driver?.driver_id) return;
    try {
      await acceptRide(ride.ride_id, driver.driver_id);
      setIncomingRequest(null);
      navigation.navigate('ActiveTrip', { rideId: ride.ride_id });
    } catch (err) {
      Alert.alert('Booking Error', getErrorMessage(err, 'Unable to accept this ride.'));
      // Critical fix: register in declinedRideIds so the 3s polling timer does not repeatedly pop up
      declineRequest(ride.ride_id);
    }
  };

  const handleSelectArea = async (loc: LocationItem) => {
    setShowAreaPicker(false);
    const areaTitle = loc.name || loc.address;
    setCustomAreaName(areaTitle);
    if (driver?.driver_id) {
      await useDriverStore.getState().broadcastLocation(driver.driver_id, loc.latitude, loc.longitude);
      Alert.alert('Coverage Area Updated', `Driver location relocated to: ${areaTitle}`);
    }
  };

  const handleResetToGps = async () => {
    setCustomAreaName(null);
    if (driver?.driver_id) {
      const coords = await getCurrentCoordinates();
      if (coords) {
        await useDriverStore.getState().broadcastLocation(driver.driver_id, coords.latitude, coords.longitude);
        Alert.alert('GPS Restored', 'Driver position synchronized with real device GPS.');
      }
    }
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <Header
        title="Driver Dashboard"
        subtitle={`Plate: ${driver?.vehicle_number || 'N/A'} • ${driver?.seat_capacity || 6} Seats`}
        onMenu={() => setSidebarOpen(true)}
        rightElement={
          <TouchableOpacity
            style={[
              styles.headerToggleBadge,
              {
                backgroundColor: isOnline ? (colors.primarySubtle || '#DCFCE7') : colors.surface,
                borderColor: isOnline ? colors.primary : colors.border,
                opacity: isLoading ? 0.6 : 1,
              },
            ]}
            onPress={handleToggleOnline}
            disabled={isLoading}
            activeOpacity={0.7}
          >
            <View
              style={[
                styles.headerStatusDot,
                { backgroundColor: isOnline ? colors.success : colors.textMuted },
              ]}
            />
            <Text
              style={[
                styles.headerToggleText,
                { color: isOnline ? colors.primaryDark : colors.textSecondary },
              ]}
            >
              {isOnline ? 'ONLINE' : 'OFFLINE'}
            </Text>
            <Switch
              value={isOnline}
              onValueChange={handleToggleOnline}
              disabled={isLoading}
              trackColor={{ false: colors.border, true: colors.primaryLight }}
              thumbColor={isOnline ? colors.primaryDark : colors.textMuted}
              style={styles.headerSwitch}
            />
          </TouchableOpacity>
        }
      />

      <SidebarDrawer
        visible={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <View style={styles.mainContainer}>
        {/* Ongoing Active Trip Resume Banner */}
        {activeOngoingTrip && (
          <TouchableOpacity
            style={[styles.ongoingTripBanner, { backgroundColor: colors.primaryDark }]}
            activeOpacity={0.85}
            onPress={() => navigation.navigate('ActiveTrip', { rideId: activeOngoingTrip.ride_id })}
          >
            <View style={styles.ongoingTripLeft}>
              <View style={styles.ongoingTripPulse} />
              <View style={{ flex: 1 }}>
                <Text style={styles.ongoingTripTitle}>Active Ongoing Trip</Text>
                <Text style={styles.ongoingTripSub} numberOfLines={1}>
                  Pickup: {activeOngoingTrip.pickup_address}
                </Text>
              </View>
            </View>
            <Text style={styles.ongoingTripAction}>Resume Trip →</Text>
          </TouchableOpacity>
        )}

        {/* Real-Time Live Cash Counter Banner */}
        <Card style={styles.cashCounterHeroCard}>
          <View style={styles.cashCounterHeader}>
            <View style={styles.cashCounterLabelRow}>
              <View style={styles.livePulseDot} />
              <Text style={styles.cashCounterHeroLabel}>REAL-TIME CASH COLLECTED</Text>
            </View>
            <Text style={styles.cashCounterLiveBadge}>● LIVE SYNC</Text>
          </View>

          <Text style={styles.cashCounterHeroValue}>
            {formatCurrency(earningsSummary.todayTotal)}
          </Text>

          <View style={styles.cashCounterDivider} />

          <View style={styles.cashCounterStatsRow}>
            <View style={styles.cashCounterStatItem}>
              <Text style={styles.cashCounterStatNumber}>{earningsSummary.todayTrips}</Text>
              <Text style={styles.cashCounterStatSub}>Trips Completed</Text>
            </View>
            <View style={styles.cashCounterStatSeparator} />
            <View style={styles.cashCounterStatItem}>
              <Text style={styles.cashCounterStatNumber}>{formatCurrency(earningsSummary.weekTotal)}</Text>
              <Text style={styles.cashCounterStatSub}>This Week</Text>
            </View>
          </View>
        </Card>

        {/* Live Map View showing current driver presence */}
        <View style={styles.mapHeaderRow}>
          <View style={styles.mapHeaderLeft}>
            <Text style={[styles.sectionHeader, { color: colors.textSecondary }]}>
              Live Area Coverage • {Math.round((Number(fareSettings?.match_radius_km) || DISPATCH_RADIUS_KM) * 1000)}m Radius
            </Text>
            {customAreaName ? (
              <Text style={[styles.customAreaSub, { color: colors.primaryDark }]} numberOfLines={1}>
                📍 {customAreaName} • {getVehicleTypeDisplay(resolveDriverVehicleType(driver?.vehicle_type, driver?.seat_capacity)).fullText}
              </Text>
            ) : (
              <Text style={[styles.mapStatusBadge, { color: isOnline ? colors.success : colors.textMuted }]}>
                {isOnline
                  ? `🟢 ONLINE • ${getVehicleTypeDisplay(resolveDriverVehicleType(driver?.vehicle_type, driver?.seat_capacity)).fullText}`
                  : '⚪ OFFLINE'}
              </Text>
            )}
          </View>
          <View style={styles.mapHeaderRight}>
            <TouchableOpacity
              style={[styles.relocateBtn, { backgroundColor: colors.primarySubtle, borderColor: colors.primary }]}
              onPress={() => setShowAreaPicker(true)}
              activeOpacity={0.8}
            >
              <Text style={[styles.relocateBtnText, { color: colors.primaryDark }]}>📍 Change Area</Text>
            </TouchableOpacity>
            {customAreaName && (
              <TouchableOpacity
                style={styles.resetGpsBtn}
                onPress={handleResetToGps}
                activeOpacity={0.7}
              >
                <Text style={styles.resetGpsText}>🔄 GPS</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <View style={[styles.mapBox, { borderColor: colors.border }]}>
          <MapViewContainer
            showsUserLocation={isOnline}
            driverCoord={currentLat && currentLng ? { latitude: currentLat, longitude: currentLng } : undefined}
          />
        </View>
      </View>

      {/* Manual Area Relocation Modal */}
      <LocationPickerModal
        visible={showAreaPicker}
        title="Select Active Driver Hub / Area"
        onSelect={handleSelectArea}
        onClose={() => setShowAreaPicker(false)}
      />

      {/* Incoming Ride Alert Modal */}
      <IncomingRequestModal
        visible={incomingRequest !== null}
        ride={incomingRequest}
        onAccept={handleAcceptRide}
        onDecline={(r) => declineRequest(r.ride_id)}
      />
    </SafeAreaView>
  );
};

const makeStyles = (colors: Colors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: spacing.md,
  },
  statusCard: {
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  statusCardOnline: {
    borderLeftWidth: 4,
    borderLeftColor: colors.success,
  },
  statusCardOffline: {
    borderLeftWidth: 4,
    borderLeftColor: colors.textMuted,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusBadge: {
    ...typography.captionBold,
    color: colors.textPrimary,
    letterSpacing: 0.5,
  },
  statusDescription: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
    maxWidth: 220,
  },
  mainContainer: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  cashCounterHeroCard: {
    backgroundColor: '#0F172A',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.lg,
    marginBottom: spacing.xs,
    shadowColor: '#0F172A',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 5,
  },
  cashCounterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  cashCounterLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  livePulseDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
    marginRight: 6,
  },
  cashCounterHeroLabel: {
    ...typography.captionBold,
    color: '#94A3B8',
    letterSpacing: 0.8,
    fontSize: 10,
  },
  cashCounterLiveBadge: {
    ...typography.captionBold,
    color: '#10B981',
    fontSize: 9,
  },
  cashCounterHeroValue: {
    fontSize: 26,
    fontWeight: '800',
    color: '#F8FAFC',
    marginVertical: 2,
  },
  cashCounterDivider: {
    height: 1,
    backgroundColor: '#334155',
    marginVertical: 4,
  },
  cashCounterStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: 2,
  },
  cashCounterStatItem: {
    alignItems: 'center',
    flex: 1,
  },
  cashCounterStatNumber: {
    ...typography.bodyBold,
    color: '#F1F5F9',
    fontSize: 14,
  },
  cashCounterStatSub: {
    ...typography.caption,
    color: '#94A3B8',
    fontSize: 10,
    marginTop: 1,
  },
  cashCounterStatSeparator: {
    width: 1,
    height: 20,
    backgroundColor: '#334155',
  },
  mapHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: 4,
    paddingHorizontal: 2,
  },
  mapHeaderLeft: {
    flex: 1,
    marginRight: spacing.sm,
  },
  mapHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionHeader: {
    ...typography.captionBold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontSize: 11,
  },
  customAreaSub: {
    ...typography.captionBold,
    fontSize: 10,
    marginTop: 1,
  },
  mapStatusBadge: {
    ...typography.captionBold,
    fontSize: 9,
    letterSpacing: 0.5,
  },
  relocateBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: borderRadius.md,
    borderWidth: 1,
  },
  relocateBtnText: {
    ...typography.captionBold,
    fontSize: 10,
  },
  resetGpsBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: borderRadius.md,
  },
  resetGpsText: {
    ...typography.captionBold,
    fontSize: 10,
    color: '#F8FAFC',
  },
  mapBox: {
    flex: 1,
    borderRadius: borderRadius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.xs,
  },
  headerToggleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: borderRadius.full,
    borderWidth: 1,
    gap: 4,
  },
  headerStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  headerToggleText: {
    ...typography.captionBold,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  headerSwitch: {
    transform: [{ scaleX: 0.68 }, { scaleY: 0.68 }],
    marginLeft: -4,
    marginRight: -6,
  },
  ongoingTripBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.md,
    marginBottom: spacing.xs,
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  ongoingTripLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: spacing.sm,
  },
  ongoingTripPulse: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#38BDF8',
    marginRight: spacing.sm,
  },
  ongoingTripTitle: {
    ...typography.captionBold,
    color: '#F8FAFC',
    fontSize: 12,
  },
  ongoingTripSub: {
    ...typography.caption,
    color: '#94A3B8',
    fontSize: 10,
    marginTop: 1,
  },
  ongoingTripAction: {
    ...typography.captionBold,
    color: '#38BDF8',
    fontSize: 12,
  },
});

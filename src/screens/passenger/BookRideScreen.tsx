import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { PassengerStackParamList, LocationItem, VehicleType } from '../../types';
import { typography, spacing, borderRadius, Colors } from '../../theme';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { ErrorBanner } from '../../components/common/ErrorBanner';
import { LocationPickerModal } from '../../components/map/LocationPickerModal';
import { DropPinMapModal } from '../../components/map/DropPinMapModal';
import { FareBreakdownCard } from '../../components/ride/FareBreakdownCard';
import { calculateFareEstimateClient } from '../../utils/fareCalculator';
import { calculateDistanceKm } from '../../utils/distance';
import { requestRide } from '../../api/rides';
import { getNearbyDrivers } from '../../api/drivers';
import { useAuthStore } from '../../store/authStore';
import { useRideStore } from '../../store/rideStore';
import { useFareSettings } from '../../hooks/useFareSettings';
import { isInsideRegion12 } from '../../utils/regions';
import { phMobileNumberSchema } from '../../utils/validators';
import { supabase } from '../../api/supabaseClient';
import {
  DISPATCH_RADIUS_KM,
  DISPATCH_RADIUS_METERS,
  VEHICLE_TYPE_OPTIONS,
} from '../../utils/constants';
import {
  getAvailableVehicleTypes,
  resolveVehicleTypeForPassengerCount,
} from '../../utils/vehicleSelection';

import { Input } from '../../components/common/Input';
import { useTheme } from '../../hooks/useTheme';
import { getErrorMessage } from '../../utils/errors';

type Props = NativeStackScreenProps<PassengerStackParamList, 'BookRide'>;

export const BookRideScreen: React.FC<Props> = ({ navigation }) => {
  const user = useAuthStore((s) => s.user);
  const passenger = useAuthStore((s) => s.passenger);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const setActiveRide = useRideStore((s) => s.setActiveRide);
  const { settings: fareSettings } = useFareSettings();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const [pickup, setPickup] = useState<LocationItem | null>(null);
  const [dropoff, setDropoff] = useState<LocationItem | null>(null);
  const [pickupLandmark, setPickupLandmark] = useState<string>('');
  const [passengerCount, setPassengerCount] = useState<number>(1);
  // Auto-select Turtle Cab when passenger count is 1-5; auto-select Standard Tricycle when 6-7
  const [vehicleType, setVehicleType] = useState<VehicleType>('turtle_cab');

  const [pickerMode, setPickerMode] = useState<'pickup' | 'dropoff' | null>(null);
  const [dropPinMode, setDropPinMode] = useState<'pickup' | 'dropoff' | null>(null);
  const [nearbyCount, setNearbyCount] = useState<number | null>(null);
  const [checkingDrivers, setCheckingDrivers] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Phone requirement modal state
  const [showPhoneModal, setShowPhoneModal] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);

  const availableVehicleTypes = useMemo(
    () => getAvailableVehicleTypes(passengerCount),
    [passengerCount]
  );

  const dropPinInitialCoord = useMemo(() => {
    if (dropPinMode === 'pickup' && pickup) {
      return { latitude: Number(pickup.latitude), longitude: Number(pickup.longitude) };
    }
    if (dropPinMode === 'dropoff' && dropoff) {
      return { latitude: Number(dropoff.latitude), longitude: Number(dropoff.longitude) };
    }
    return null;
  }, [dropPinMode, pickup?.latitude, pickup?.longitude, dropoff?.latitude, dropoff?.longitude]);

  const handlePassengerCountChange = (nextCount: number) => {
    const clamped = Math.max(1, Math.min(7, nextCount));
    setVehicleType((prevType) =>
      resolveVehicleTypeForPassengerCount(clamped, passengerCount, prevType)
    );
    setPassengerCount(clamped);
  };

  // Query nearby eligible drivers within 300m whenever pickup, count, or vehicle kind changes
  useEffect(() => {
    if (!pickup) {
      setNearbyCount(null);
      return;
    }

    let cancelled = false;
    const radiusKm = Number(fareSettings?.match_radius_km) || DISPATCH_RADIUS_KM;

    setCheckingDrivers(true);
    getNearbyDrivers(
      Number(pickup.latitude),
      Number(pickup.longitude),
      passengerCount,
      radiusKm,
      vehicleType
    )
      .then((drivers) => {
        if (!cancelled) {
          setNearbyCount(drivers.length);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNearbyCount(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCheckingDrivers(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pickup, passengerCount, vehicleType, fareSettings?.match_radius_km]);

  // Compute live fare estimate
  const fareEstimate =
    pickup && dropoff
      ? calculateFareEstimateClient(
          Number(pickup.latitude),
          Number(pickup.longitude),
          Number(dropoff.latitude),
          Number(dropoff.longitude),
          passengerCount,
          fareSettings
        )
      : null;

  const submitBooking = async () => {
    if (!pickup || !dropoff) {
      setError('Please select both pickup point and destination');
      return;
    }

    if (!passenger?.passenger_id) {
      setError('Passenger profile not found. Please sign in again.');
      return;
    }

    try {
      setLoading(true);
      setError(null);

      // Append landmark note to pickup address for the driver if provided
      const finalPickupAddress = pickupLandmark.trim()
        ? `${pickup.name || pickup.address} (Landmark: ${pickupLandmark.trim()})`
        : pickup.name || pickup.address;

      const newRide = await requestRide({
        passenger_id: passenger.passenger_id,
        pickup_lat: Number(pickup.latitude),
        pickup_lng: Number(pickup.longitude),
        pickup_address: finalPickupAddress,
        dropoff_lat: Number(dropoff.latitude),
        dropoff_lng: Number(dropoff.longitude),
        dropoff_address: dropoff.name || dropoff.address,
        passenger_count: passengerCount,
        requested_vehicle_type: vehicleType,
        pickup_location_id: pickup.location_id,
        dropoff_location_id: dropoff.location_id,
      });

      setActiveRide(newRide);
      navigation.replace('TrackRide', { rideId: newRide.ride_id });
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to submit ride request'));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmBooking = async () => {
    if (!pickup || !dropoff) {
      setError('Please select both pickup point and destination');
      return;
    }

    // 1. Geographic validation: Must be strictly within Region 12
    if (!isInsideRegion12(Number(pickup.latitude), Number(pickup.longitude))) {
      setError('Pickup location must be within Region 12 (SOCCSKSARGEN).');
      return;
    }

    if (!isInsideRegion12(Number(dropoff.latitude), Number(dropoff.longitude))) {
      setError('Destination must be within Region 12 (SOCCSKSARGEN).');
      return;
    }

    // 2. Regional trip distance restriction (max 30 km for tricycle service)
    const tripDistKm = calculateDistanceKm(
      Number(pickup.latitude),
      Number(pickup.longitude),
      Number(dropoff.latitude),
      Number(dropoff.longitude)
    );

    if (tripDistKm > 30.0) {
      setError('Selected trip exceeds the local tricycle service region (Max 30 km). Please pick local points.');
      return;
    }

    // 3. Required Phone Number check (so driver can call/SMS passenger)
    const hasValidPhone = user?.phone && phMobileNumberSchema.safeParse(user.phone).success;
    if (!hasValidPhone) {
      setPhoneInput(user?.phone || '');
      setPhoneError(null);
      setShowPhoneModal(true);
      return;
    }

    await submitBooking();
  };

  const handleSavePhoneAndProceed = async () => {
    const parseResult = phMobileNumberSchema.safeParse(phoneInput.trim());
    if (!parseResult.success) {
      setPhoneError('Please enter a valid 11-digit mobile number (e.g. 09171234567)');
      return;
    }

    const validatedPhone = parseResult.data;
    if (!user?.user_id) return;

    try {
      setSavingPhone(true);
      setPhoneError(null);

      const { error: updateErr } = await supabase
        .from('users')
        .update({
          phone: validatedPhone,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', user.user_id);

      if (updateErr) throw updateErr;

      await refreshProfile();
      setShowPhoneModal(false);
      await submitBooking();
    } catch (err) {
      setPhoneError(getErrorMessage(err, 'Failed to update phone number'));
    } finally {
      setSavingPhone(false);
    }
  };

  const radiusMeters = Math.round(
    (Number(fareSettings?.match_radius_km) || DISPATCH_RADIUS_KM) * 1000
  );

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <Header title="Book a Tricycle" onBack={() => navigation.goBack()} />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <ErrorBanner message={error} />

        {/* Route Selector Card with Drop Pin Shortcuts */}
        <View style={[styles.routeCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {/* Pickup Selector */}
          <View style={styles.locationRow}>
            <TouchableOpacity
              style={styles.locationSelector}
              onPress={() => setPickerMode('pickup')}
            >
              <Text style={styles.pointDot}>🟢</Text>
              <View style={styles.selectorDetails}>
                <Text style={styles.selectorLabel}>PICKUP LOCATION (REGION 12)</Text>
                <Text style={[styles.selectorValue, { color: pickup ? colors.textPrimary : colors.textMuted }]}>
                  {pickup ? pickup.name || pickup.address : 'Search or drop pickup pin...'}
                </Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.dropPinPill}
              onPress={() => setDropPinMode('pickup')}
            >
              <Text style={styles.dropPinPillText}>📍 Pin</Text>
            </TouchableOpacity>
          </View>

          {/* Pickup Landmark / Note Field */}
          {pickup && (
            <View style={styles.landmarkBox}>
              <Text style={styles.landmarkIcon}>📌</Text>
              <Input
                placeholder="Add Landmark (e.g. In front of 7-Eleven, beside blue gate)"
                value={pickupLandmark}
                onChangeText={setPickupLandmark}
                containerStyle={styles.landmarkInput}
              />
            </View>
          )}

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          {/* Dropoff Selector */}
          <View style={styles.locationRow}>
            <TouchableOpacity
              style={styles.locationSelector}
              onPress={() => setPickerMode('dropoff')}
            >
              <Text style={styles.pointDot}>🔴</Text>
              <View style={styles.selectorDetails}>
                <Text style={styles.selectorLabel}>DESTINATION (REGION 12)</Text>
                <Text style={[styles.selectorValue, { color: dropoff ? colors.textPrimary : colors.textMuted }]}>
                  {dropoff ? dropoff.name || dropoff.address : 'Search or drop destination pin...'}
                </Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.dropPinPill, styles.dropPinPillDest]}
              onPress={() => setDropPinMode('dropoff')}
            >
              <Text style={[styles.dropPinPillText, styles.dropPinPillDestText]}>🏁 Pin</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Passenger Count Selector (1-7) */}
        <View style={styles.passengerCountCard}>
          <View>
            <Text style={styles.passengerCountTitle}>Number of Passengers</Text>
            <Text style={styles.passengerCountSubtitle}>
              1–5 seats: Turtle Cab • 6–7 seats: Standard Tricycle
            </Text>
          </View>

          <View style={styles.counterRow}>
            <TouchableOpacity
              style={[styles.countBtn, passengerCount <= 1 && styles.countBtnDisabled]}
              onPress={() => handlePassengerCountChange(passengerCount - 1)}
              disabled={passengerCount <= 1}
            >
              <Text style={styles.countBtnText}>−</Text>
            </TouchableOpacity>

            <Text style={styles.countNumber}>{passengerCount}</Text>

            <TouchableOpacity
              style={[styles.countBtn, passengerCount >= 7 && styles.countBtnDisabled]}
              onPress={() => handlePassengerCountChange(passengerCount + 1)}
              disabled={passengerCount >= 7}
            >
              <Text style={styles.countBtnText}>+</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Kind of Tricycle Selector (Turtle Cab hidden when > 5 seats) */}
        <View style={styles.vehicleCard}>
          <View style={styles.vehicleHeaderRow}>
            <Text style={styles.vehicleSectionTitle}>Select Kind of Tricycle</Text>
            <Text style={styles.vehicleAutoTag}>
              {passengerCount > 5
                ? 'Auto-selected for 6–7 seats'
                : vehicleType === 'turtle_cab'
                ? 'Auto-selected (Max 5)'
                : 'Selected'}
            </Text>
          </View>

          <View style={styles.vehicleOptionsRow}>
            {availableVehicleTypes.map((typeKey) => {
              const option = VEHICLE_TYPE_OPTIONS[typeKey];
              const isSelected = vehicleType === typeKey;
              return (
                <TouchableOpacity
                  key={option.id}
                  style={[
                    styles.vehicleOptionCard,
                    isSelected && styles.vehicleOptionCardActive,
                  ]}
                  onPress={() => setVehicleType(option.id)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.vehicleIcon}>{option.icon}</Text>
                  <Text
                    style={[
                      styles.vehicleLabel,
                      isSelected && styles.vehicleLabelActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                  <Text style={styles.vehicleSeats}>Max {option.maxSeats} seats</Text>
                  {isSelected && (
                    <View style={styles.selectedCheckBadge}>
                      <Text style={styles.selectedCheckText}>✓ Selected</Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>

          {/* 300m Radius Availability Indicator */}
          {pickup && (
            <View style={styles.radiusStatusRow}>
              {checkingDrivers ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text style={styles.radiusStatusIcon}>📡</Text>
              )}
              <Text style={styles.radiusStatusText}>
                {checkingDrivers
                  ? `Checking ${VEHICLE_TYPE_OPTIONS[vehicleType].label}s within ${radiusMeters || DISPATCH_RADIUS_METERS}m...`
                  : nearbyCount !== null
                  ? `${nearbyCount} ${VEHICLE_TYPE_OPTIONS[vehicleType].label}(s) online within ${radiusMeters || DISPATCH_RADIUS_METERS}m of pickup`
                  : `Dispatching to drivers within ${radiusMeters || DISPATCH_RADIUS_METERS}m radius`}
              </Text>
            </View>
          )}
        </View>

        {/* Fare Breakdown */}
        {fareEstimate && <FareBreakdownCard estimate={fareEstimate} />}

        {/* No-Cancel Policy Notice */}
        <View style={styles.policyNoteBox}>
          <Text style={styles.policyNoteText}>
            ℹ️ Please double-check your pickup pin and destination. Bookings cannot be cancelled once confirmed.
          </Text>
        </View>

        {/* Submit Booking Button */}
        <Button
          title={
            fareEstimate
              ? `Confirm ${VEHICLE_TYPE_OPTIONS[vehicleType].shortLabel} • ₱${fareEstimate.total_fare.toFixed(2)}`
              : 'Select Route to View Fare'
          }
          onPress={handleConfirmBooking}
          disabled={!pickup || !dropoff}
          loading={loading}
          size="lg"
          style={styles.confirmBtn}
        />
      </ScrollView>

      {/* Search / Saved Places / GPS Location Picker Modal */}
      <LocationPickerModal
        visible={pickerMode !== null}
        pinMode={pickerMode || 'pickup'}
        title={pickerMode === 'pickup' ? 'Select Pickup Point (Region 12)' : 'Select Destination (Region 12)'}
        onSelect={(loc) => {
          if (pickerMode === 'pickup') setPickup(loc);
          else setDropoff(loc);
        }}
        onClose={() => setPickerMode(null)}
      />

      {/* Direct Drop Pin on Map Modal */}
      <DropPinMapModal
        visible={dropPinMode !== null}
        mode={dropPinMode || 'pickup'}
        title={dropPinMode === 'pickup' ? 'Drop Pickup Pin' : 'Drop Destination Pin'}
        initialCoord={dropPinInitialCoord}
        onConfirm={(loc) => {
          if (dropPinMode === 'pickup') setPickup(loc);
          else setDropoff(loc);
        }}
        onClose={() => setDropPinMode(null)}
      />

      {/* Required Phone Number Modal */}
      <Modal visible={showPhoneModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
            <Text style={styles.modalEmoji}>📱</Text>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              Mobile Number Required
            </Text>
            <Text style={[styles.modalSubtitle, { color: colors.textSecondary }]}>
              Please enter your 11-digit mobile phone number so your tricycle driver can contact or SMS you when arriving at your pickup point.
            </Text>

            <Input
              label="Mobile Number"
              placeholder="e.g. 09171234567"
              value={phoneInput}
              onChangeText={(text) => {
                setPhoneInput(text);
                setPhoneError(null);
              }}
              keyboardType="phone-pad"
              error={phoneError || undefined}
              containerStyle={styles.phoneInputBox}
            />

            <View style={styles.modalActions}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setShowPhoneModal(false)}
                style={styles.modalCancelBtn}
              />
              <Button
                title="Save & Book"
                variant="primary"
                onPress={handleSavePhoneAndProceed}
                loading={savingPhone}
                style={styles.modalSaveBtn}
              />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: colors.background,
    },
    scrollContent: {
      padding: spacing.md,
    },
    routeCard: {
      backgroundColor: colors.surface,
      borderRadius: borderRadius.lg,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: spacing.md,
    },
    locationRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    locationSelector: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: spacing.xs,
    },
    pointDot: {
      fontSize: 16,
      marginRight: spacing.md,
    },
    selectorDetails: {
      flex: 1,
    },
    selectorLabel: {
      ...typography.captionBold,
      color: colors.textMuted,
      fontSize: 10,
    },
    selectorValue: {
      ...typography.bodyBold,
      color: colors.textPrimary,
      marginTop: 2,
    },
    dropPinPill: {
      backgroundColor: colors.primarySubtle,
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      borderRadius: borderRadius.md,
      borderWidth: 1,
      borderColor: colors.primary,
      marginLeft: spacing.xs,
    },
    dropPinPillText: {
      ...typography.captionBold,
      color: colors.primaryDark,
      fontSize: 11,
    },
    dropPinPillDest: {
      backgroundColor: '#FEF2F2',
      borderColor: '#FCA5A5',
    },
    dropPinPillDestText: {
      color: '#B91C1C',
    },
    landmarkBox: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: spacing.xs,
      marginLeft: 28,
      marginRight: 4,
    },
    landmarkIcon: {
      fontSize: 16,
      marginRight: 6,
    },
    landmarkInput: {
      flex: 1,
      marginBottom: 0,
    },
    divider: {
      height: 1,
      marginVertical: spacing.sm,
      marginLeft: 28,
    },
    passengerCountCard: {
      backgroundColor: colors.surface,
      borderRadius: borderRadius.lg,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: spacing.md,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    passengerCountTitle: {
      ...typography.bodyBold,
      color: colors.textPrimary,
    },
    passengerCountSubtitle: {
      ...typography.caption,
      color: colors.textSecondary,
      marginTop: 2,
      maxWidth: 190,
    },
    counterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.borderSubtle,
      borderRadius: borderRadius.md,
      padding: 4,
    },
    countBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    countBtnDisabled: {
      opacity: 0.4,
    },
    countBtnText: {
      fontSize: 18,
      fontWeight: 'bold',
      color: colors.textPrimary,
    },
    countNumber: {
      ...typography.heading3,
      color: colors.textPrimary,
      marginHorizontal: spacing.md,
    },
    vehicleCard: {
      backgroundColor: colors.surface,
      borderRadius: borderRadius.lg,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: spacing.md,
    },
    vehicleHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing.sm,
    },
    vehicleSectionTitle: {
      ...typography.bodyBold,
      color: colors.textPrimary,
    },
    vehicleAutoTag: {
      ...typography.captionBold,
      fontSize: 11,
      color: colors.primaryDark,
      backgroundColor: colors.primarySubtle,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: borderRadius.full,
    },
    vehicleOptionsRow: {
      flexDirection: 'row',
      gap: spacing.sm,
    },
    vehicleOptionCard: {
      flex: 1,
      backgroundColor: colors.background,
      borderRadius: borderRadius.md,
      padding: spacing.sm,
      borderWidth: 1.5,
      borderColor: colors.border,
      alignItems: 'center',
    },
    vehicleOptionCardActive: {
      borderColor: colors.primary,
      backgroundColor: colors.primarySubtle,
    },
    vehicleIcon: {
      fontSize: 28,
      marginBottom: 4,
    },
    vehicleLabel: {
      ...typography.bodyBold,
      color: colors.textPrimary,
      textAlign: 'center',
    },
    vehicleLabelActive: {
      color: colors.primaryDark,
    },
    vehicleSeats: {
      ...typography.caption,
      color: colors.textSecondary,
      marginTop: 2,
    },
    selectedCheckBadge: {
      marginTop: 6,
      backgroundColor: colors.primary,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: borderRadius.full,
    },
    selectedCheckText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '700',
    },
    radiusStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      marginTop: spacing.sm,
      paddingTop: spacing.sm,
      borderTopWidth: 1,
      borderTopColor: colors.borderSubtle,
    },
    radiusStatusIcon: {
      fontSize: 14,
    },
    radiusStatusText: {
      ...typography.caption,
      color: colors.textSecondary,
      flex: 1,
    },
    policyNoteBox: {
      backgroundColor: colors.surface,
      borderRadius: borderRadius.md,
      padding: spacing.sm,
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      marginTop: spacing.sm,
    },
    policyNoteText: {
      ...typography.caption,
      color: colors.textSecondary,
      lineHeight: 18,
    },
    confirmBtn: {
      marginTop: spacing.md,
      marginBottom: spacing.xl,
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.65)',
      justifyContent: 'center',
      padding: spacing.lg,
    },
    modalCard: {
      borderRadius: borderRadius.lg,
      padding: spacing.lg,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.25,
      shadowRadius: 12,
      elevation: 8,
      alignItems: 'center',
    },
    modalEmoji: {
      fontSize: 38,
      marginBottom: spacing.xs,
    },
    modalTitle: {
      ...typography.heading3,
      textAlign: 'center',
      marginBottom: spacing.xs,
    },
    modalSubtitle: {
      ...typography.body,
      fontSize: 13,
      textAlign: 'center',
      marginBottom: spacing.md,
      lineHeight: 18,
    },
    phoneInputBox: {
      width: '100%',
      marginBottom: spacing.md,
    },
    modalActions: {
      flexDirection: 'row',
      gap: spacing.sm,
      width: '100%',
    },
    modalCancelBtn: {
      flex: 1,
    },
    modalSaveBtn: {
      flex: 2,
    },
  });

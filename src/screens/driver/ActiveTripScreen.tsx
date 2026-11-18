import React, { useMemo, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { DriverStackParamList } from '../../types';
import { typography, spacing, borderRadius, Colors } from '../../theme';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { MapViewContainer } from '../../components/map/MapViewContainer';
import { RideStatusCard } from '../../components/ride/RideStatusCard';
import { LoadingScreen } from '../../components/common/LoadingScreen';
import { RideChatModal } from '../../components/chat/RideChatModal';
import { useRealtimeRide } from '../../hooks/useRealtimeRide';
import { completeTrip, updateRideStatus, cancelRide } from '../../api/rides';
import {
  getRideMessages,
  sendRideMessage,
  subscribeToRideMessages,
} from '../../api/messages';
import { useAuthStore } from '../../store/authStore';
import { useDriverStore } from '../../store/driverStore';
import { formatCurrency } from '../../utils/fareCalculator';
import { useTheme } from '../../hooks/useTheme';
import { getErrorMessage } from '../../utils/errors';
import { openPhoneDialer, openSmsComposer } from '../../utils/sms';

type Props = NativeStackScreenProps<DriverStackParamList, 'ActiveTrip'>;

export const ActiveTripScreen: React.FC<Props> = ({ route, navigation }) => {
  const { rideId } = route.params;
  const user = useAuthStore((s) => s.user);
  const driver = useAuthStore((s) => s.driver);
  const { broadcastLocation } = useDriverStore();
  const { ride, loading } = useRealtimeRide(rideId);
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [updating, setUpdating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [showChatModal, setShowChatModal] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  // Track unread incoming messages from passenger while chat modal is closed
  useEffect(() => {
    if (!rideId || !user?.user_id) return;

    let mounted = true;
    getRideMessages(rideId)
      .then((msgs) => {
        if (!mounted) return;
        const unread = msgs.filter(
          (m) => m.sender_id !== user.user_id && !m.is_read
        ).length;
        setUnreadCount(unread);
      })
      .catch(() => {});

    const channel = subscribeToRideMessages(rideId, (msg) => {
      if (msg.sender_id !== user.user_id && !showChatModal) {
        setUnreadCount((c) => c + 1);
      }
    });

    return () => {
      mounted = false;
      channel.unsubscribe();
    };
  }, [rideId, user?.user_id, showChatModal]);

  // High-frequency 1000ms GPS location broadcast during active incoming & ongoing trip
  useEffect(() => {
    if (!driver?.driver_id) return;
    const activeDriverId = driver.driver_id;

    const onPos = (pos: any) => {
      broadcastLocation(activeDriverId, pos.coords.latitude, pos.coords.longitude);
    };

    const watchId = Geolocation.watchPosition(onPos, () => {}, {
      enableHighAccuracy: true,
      distanceFilter: 1, // trigger on every 1 meter movement
      interval: 1000,    // 1000ms high-precision GPS broadcast to passenger
      fastestInterval: 1000,
    });

    return () => {
      Geolocation.clearWatch(watchId);
    };
  }, [driver?.driver_id, broadcastLocation]);

  // Listen for passenger cancellation
  useEffect(() => {
    if (ride?.status === 'cancelled') {
      Alert.alert(
        'Trip Cancelled',
        ride.cancel_reason
          ? `The passenger cancelled this trip: "${ride.cancel_reason}"`
          : 'The passenger has cancelled this booking request.',
        [
          {
            text: 'Return to Dashboard',
            onPress: () => navigation.navigate('DriverDashboard'),
          },
        ]
      );
    }
  }, [ride?.status, ride?.cancel_reason, navigation]);

  if (loading && !ride) {
    return <LoadingScreen message="Loading trip details..." />;
  }

  if (!ride) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <Header title="Active Trip" onBack={() => navigation.goBack()} />
        <View style={styles.emptyContainer}>
          <Text style={[styles.emptyText, { color: colors.textPrimary }]}>Trip data not found.</Text>
          <Button title="Back to Dashboard" onPress={() => navigation.navigate('DriverDashboard')} />
        </View>
      </SafeAreaView>
    );
  }

  const pickupCoords = {
    latitude: Number(ride.pickup_lat),
    longitude: Number(ride.pickup_lng),
  };

  const dropoffCoords = {
    latitude: Number(ride.dropoff_lat),
    longitude: Number(ride.dropoff_lng),
  };

  const passengerPhone = ride.passenger?.user?.phone;
  const passengerName = ride.passenger?.user?.name || 'Passenger';

  const handleCallPassenger = () => {
    openPhoneDialer(passengerPhone, 'passenger');
  };

  const handleSmsPassenger = () => {
    openSmsComposer(
      passengerPhone,
      `Hi ${passengerName}! I am your PARA driver${driver?.vehicle_number ? ` (Plate: ${driver.vehicle_number})` : ''} and I am on my way to your pickup location.`,
      'passenger'
    );
  };

  const handleDriverCancelRide = () => {
    Alert.alert(
      'Cancel Active Trip',
      'Select a reason to cancel this trip request:',
      [
        { text: 'Keep Trip', style: 'cancel' },
        {
          text: 'Passenger No-Show',
          style: 'destructive',
          onPress: () => executeDriverCancel('Passenger did not show up at pickup point'),
        },
        {
          text: 'Tricycle Issue / Flat Tire',
          style: 'destructive',
          onPress: () => executeDriverCancel('Tricycle breakdown / flat tire'),
        },
        {
          text: 'Other Reason',
          style: 'destructive',
          onPress: () => executeDriverCancel('Cancelled by driver'),
        },
      ]
    );
  };

  const executeDriverCancel = async (reason: string) => {
    try {
      setCancelling(true);
      await cancelRide(ride.ride_id, reason, 'driver');
      Alert.alert('Trip Cancelled', 'The trip was cancelled and your status is restored to Online.', [
        {
          text: 'OK',
          onPress: () => navigation.navigate('DriverDashboard'),
        },
      ]);
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err, 'Failed to cancel trip'));
    } finally {
      setCancelling(false);
    }
  };

  const handleNextStatus = async () => {
    if (!driver?.driver_id) return;

    try {
      setUpdating(true);

      if (ride.status === 'accepted') {
        // Driver marks "On My Way" and notifies passenger in real-time chat
        await updateRideStatus(ride.ride_id, 'en_route_to_pickup');
        if (user?.user_id) {
          sendRideMessage({
            ride_id: ride.ride_id,
            sender_id: user.user_id,
            sender_role: 'driver',
            content: `I'm on my way to your pickup location! 🛺${driver.vehicle_number ? ` (Plate: ${driver.vehicle_number})` : ''}`,
          }).catch(() => {});
        }
      } else if (ride.status === 'en_route_to_pickup') {
        // Driver confirms passenger has boarded and starts the trip
        Alert.alert(
          'Start Trip with Passenger',
          'Has the passenger boarded your tricycle? Tap OK to start the trip to the destination.',
          [
            { text: 'Not Yet', style: 'cancel' },
            {
              text: 'Start Trip 🛺',
              onPress: async () => {
                try {
                  setUpdating(true);
                  await updateRideStatus(ride.ride_id, 'in_progress');
                } catch (err) {
                  Alert.alert('Error', getErrorMessage(err, 'Failed to start trip'));
                } finally {
                  setUpdating(false);
                }
              },
            },
          ]
        );
      } else if (ride.status === 'in_progress') {
        // Driver completes the trip and collects cash fare
        Alert.alert(
          'Complete Trip & Collect Fare',
          `Confirm collection of ${formatCurrency(Number(ride.fare))} cash fare from passenger?`,
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: `Collect ${formatCurrency(Number(ride.fare))}`,
              onPress: async () => {
                try {
                  setUpdating(true);
                  await completeTrip(ride.ride_id, driver.driver_id);
                  Alert.alert(
                    'Trip Completed! 🎉',
                    `Collected cash fare of ${formatCurrency(Number(ride.fare))} from passenger.`,
                    [
                      {
                        text: 'OK',
                        onPress: () => navigation.navigate('DriverDashboard'),
                      },
                    ]
                  );
                } catch (err) {
                  Alert.alert('Error', getErrorMessage(err, 'Failed to complete trip'));
                } finally {
                  setUpdating(false);
                }
              },
            },
          ]
        );
      }
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err, 'Failed to update trip status'));
    } finally {
      setUpdating(false);
    }
  };

  const getActionButtonConfig = () => {
    switch (ride.status) {
      case 'accepted':
        return {
          title: 'On My Way 🛺',
          variant: 'primary' as const,
        };
      case 'en_route_to_pickup':
        return {
          title: 'Start Trip with Passenger 🛺',
          variant: 'primary' as const,
        };
      case 'in_progress':
        return {
          title: `Complete Trip • Collect ${formatCurrency(Number(ride.fare))}`,
          variant: 'success' as const,
        };
      default:
        return {
          title: 'Trip Ended',
          variant: 'ghost' as const,
        };
    }
  };

  const actionConfig = getActionButtonConfig();

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <Header
        title="Active Passenger Trip"
        onBack={() => navigation.navigate('DriverDashboard')}
      />

      <View style={styles.mapContainer}>
        <MapViewContainer
          pickupCoord={pickupCoords}
          dropoffCoord={dropoffCoords}
        />

        {/* Bottom Control Drawer */}
        <View style={[styles.bottomDrawer, { backgroundColor: colors.surface }]}>
          {/* Real-time Trip Earning Banner */}
          <View style={styles.earningsHeroBanner}>
            <View>
              <Text style={styles.earningsHeroLabel}>TRIP FARE / EARNING</Text>
              <Text style={styles.earningsHeroValue}>{formatCurrency(Number(ride.fare))}</Text>
            </View>
            <View style={styles.passengersPill}>
              <Text style={styles.passengersPillText}>👥 {ride.passenger_count} Passenger(s)</Text>
            </View>
          </View>

          {/* Passenger Contact Card */}
          <View style={[styles.passengerContactCard, { borderColor: colors.border }]}>
            <View style={styles.passengerAvatar}>
              <Text style={styles.passengerAvatarIcon}>👤</Text>
            </View>
            <View style={styles.passengerInfo}>
              <Text style={[styles.passengerNameText, { color: colors.textPrimary }]}>{passengerName}</Text>
              <Text style={[styles.passengerPhoneText, { color: passengerPhone ? colors.textSecondary : colors.danger }]}>
                {passengerPhone || 'No phone number provided'}
              </Text>
            </View>
            <View style={styles.contactActions}>
              <TouchableOpacity
                style={[styles.contactBtn, styles.chatBtn]}
                onPress={() => {
                  setShowChatModal(true);
                  setUnreadCount(0);
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.contactBtnIcon}>💬</Text>
                <Text style={styles.contactBtnLabel}>Chat</Text>
                {unreadCount > 0 && (
                  <View style={styles.unreadBadge}>
                    <Text style={styles.unreadBadgeText}>
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.contactBtn, styles.smsBtn]}
                onPress={handleSmsPassenger}
                activeOpacity={0.8}
              >
                <Text style={styles.contactBtnIcon}>📱</Text>
                <Text style={styles.contactBtnLabel}>SMS</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.contactBtn, styles.callBtn]}
                onPress={handleCallPassenger}
                activeOpacity={0.8}
              >
                <Text style={styles.contactBtnIcon}>📞</Text>
                <Text style={styles.contactBtnLabel}>Call</Text>
              </TouchableOpacity>
            </View>
          </View>

          <RideStatusCard ride={ride} showDriverDetails={false} />

          {ride.status !== 'completed' && ride.status !== 'cancelled' && (
            <View style={styles.actionsContainer}>
              <Button
                title={actionConfig.title}
                onPress={handleNextStatus}
                loading={updating}
                size="lg"
                variant={actionConfig.variant}
                style={styles.actionBtn}
              />
              <TouchableOpacity
                style={styles.driverCancelBtn}
                onPress={handleDriverCancelRide}
                disabled={cancelling || updating}
                activeOpacity={0.7}
              >
                <Text style={styles.driverCancelText}>✕ Cancel Trip</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>

      {/* In-App Real-time Chat with Passenger */}
      {user?.user_id && (
        <RideChatModal
          visible={showChatModal}
          rideId={ride.ride_id}
          currentUserId={user.user_id}
          currentUserRole="driver"
          peerName={passengerName}
          peerPhone={passengerPhone}
          vehicleNumber={driver?.vehicle_number}
          onClose={() => setShowChatModal(false)}
          onMessagesRead={() => setUnreadCount(0)}
        />
      )}
    </SafeAreaView>
  );
};

const makeStyles = (colors: Colors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  mapContainer: {
    flex: 1,
    position: 'relative',
  },
  bottomDrawer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.md,
    shadowColor: '#0F172A',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  earningsHeroBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0F172A',
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    marginBottom: spacing.xs,
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  earningsHeroLabel: {
    ...typography.captionBold,
    color: '#94A3B8',
    fontSize: 9,
    letterSpacing: 0.8,
  },
  earningsHeroValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#38BDF8',
  },
  passengersPill: {
    backgroundColor: '#1E293B',
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    borderWidth: 1,
    borderColor: '#334155',
  },
  passengersPillText: {
    ...typography.captionBold,
    color: '#F8FAFC',
    fontSize: 11,
  },
  passengerContactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    marginBottom: spacing.xs,
  },
  passengerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(2, 132, 199, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  passengerAvatarIcon: {
    fontSize: 18,
  },
  passengerInfo: {
    flex: 1,
  },
  passengerNameText: {
    ...typography.bodyBold,
    fontSize: 14,
  },
  passengerPhoneText: {
    ...typography.caption,
    fontSize: 11,
    marginTop: 1,
  },
  contactActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  contactBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: borderRadius.sm,
  },
  callBtn: {
    backgroundColor: '#0284C7',
  },
  smsBtn: {
    backgroundColor: '#0F766E',
  },
  chatBtn: {
    backgroundColor: '#4F46E5',
  },
  unreadBadge: {
    backgroundColor: '#EF4444',
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    marginLeft: 4,
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  contactBtnIcon: {
    fontSize: 12,
    marginRight: 4,
  },
  contactBtnLabel: {
    ...typography.captionBold,
    color: '#FFFFFF',
    fontSize: 11,
  },
  actionsContainer: {
    marginTop: spacing.xs,
  },
  actionBtn: {
    marginBottom: 4,
  },
  driverCancelBtn: {
    paddingVertical: 6,
    alignItems: 'center',
  },
  driverCancelText: {
    ...typography.captionBold,
    color: colors.danger,
    fontSize: 12,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  emptyText: {
    ...typography.body,
    marginBottom: spacing.md,
  },
});

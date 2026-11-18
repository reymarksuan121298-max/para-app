import React, { useMemo, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  Alert,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { PassengerStackParamList } from '../../types';
import { typography, spacing, borderRadius, Colors } from '../../theme';
import { useTheme } from '../../hooks/useTheme';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { MapViewContainer } from '../../components/map/MapViewContainer';
import { RideStatusCard } from '../../components/ride/RideStatusCard';
import { RatingModal } from '../../components/common/RatingModal';
import { LoadingScreen } from '../../components/common/LoadingScreen';
import { RideChatModal } from '../../components/chat/RideChatModal';
import { useRealtimeRide } from '../../hooks/useRealtimeRide';
import { rateRide } from '../../api/rides';
import { getRideMessages, subscribeToRideMessages } from '../../api/messages';
import { useRideStore } from '../../store/rideStore';
import { useAuthStore } from '../../store/authStore';
import { openPhoneDialer, openSmsComposer } from '../../utils/sms';

type Props = NativeStackScreenProps<PassengerStackParamList, 'TrackRide'>;

export const TrackRideScreen: React.FC<Props> = ({ route, navigation }) => {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { rideId } = route.params;
  const user = useAuthStore((s) => s.user);
  const { ride, loading } = useRealtimeRide(rideId);
  const setActiveRide = useRideStore((s) => s.setActiveRide);

  const [showRatingModal, setShowRatingModal] = useState(false);
  const [showChatModal, setShowChatModal] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  // Track unread incoming messages from driver while chat modal is closed
  useEffect(() => {
    if (!rideId || !user?.user_id || !ride?.driver_id) return;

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
  }, [rideId, user?.user_id, ride?.driver_id, showChatModal]);

  useEffect(() => {
    if (ride?.status === 'completed') {
      setShowRatingModal(true);
      setActiveRide(null);
    } else if (ride?.status === 'cancelled') {
      setActiveRide(null);
      Alert.alert(
        'Ride Cancelled',
        ride.cancel_reason
          ? `This trip was cancelled: "${ride.cancel_reason}"`
          : 'This trip booking has been cancelled.',
        [
          {
            text: 'Return Home',
            onPress: () => navigation.navigate('PassengerHome'),
          },
        ]
      );
    } else if (ride?.status === 'expired') {
      setActiveRide(null);
      Alert.alert(
        'Booking Expired',
        'No nearby driver within 300m was able to accept your booking request in time. Please try booking again.',
        [
          {
            text: 'Return Home',
            onPress: () => navigation.navigate('PassengerHome'),
          },
        ]
      );
    }
  }, [ride?.status, ride?.cancel_reason, setActiveRide, navigation]);

  const handleRatingSubmit = async (stars: number, comment?: string) => {
    try {
      await rateRide(rideId, stars, comment);
    } catch {
      // ignore
    } finally {
      setShowRatingModal(false);
      navigation.navigate('PassengerHome');
    }
  };

  if (loading && !ride) {
    return <LoadingScreen message="Locating your ride..." />;
  }

  if (!ride) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <Header title="Ride Tracking" onBack={() => navigation.goBack()} />
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>Ride details not found.</Text>
          <Button
            title="Back to Home"
            onPress={() => navigation.navigate('PassengerHome')}
            style={styles.backHomeBtn}
          />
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

  const driverCoords =
    ride.driver?.current_lat && ride.driver?.current_lng
      ? {
          latitude: Number(ride.driver.current_lat),
          longitude: Number(ride.driver.current_lng),
        }
      : null;

  const driverName = ride.driver?.user?.name || 'Your Driver';
  const driverPhone = ride.driver?.user?.phone;

  const handleOpenSmsDriver = () => {
    openSmsComposer(
      driverPhone,
      `Hi ${driverName}, I am your PARA passenger waiting at ${ride.pickup_address}.`,
      'driver'
    );
  };

  const handleCallDriver = () => {
    openPhoneDialer(driverPhone, 'driver');
  };

  const isDriverOnTheWay = ride.status === 'en_route_to_pickup';

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title="Live Tricycle Tracking"
        onBack={() => navigation.navigate('PassengerHome')}
      />

      <View style={styles.mapContainer}>
        <MapViewContainer
          pickupCoord={pickupCoords}
          dropoffCoord={dropoffCoords}
          driverCoord={driverCoords}
        />

        {/* Prominent "Driver is On The Way!" Floating Banner */}
        {isDriverOnTheWay && (
          <View style={styles.onTheWayBanner}>
            <Text style={styles.onTheWayEmoji}>🛺💨</Text>
            <View style={styles.onTheWayTextWrap}>
              <Text style={styles.onTheWayTitle}>Driver is On The Way!</Text>
              <Text style={styles.onTheWaySub}>
                {driverName} is heading to your pickup pin now.
              </Text>
            </View>
          </View>
        )}

        {/* Bottom Status & Driver Details Sheet (Cancellation disabled for passengers) */}
        <View style={styles.bottomSheet}>
          <RideStatusCard
            ride={ride}
            showDriverDetails={true}
            unreadMessagesCount={unreadCount}
            onChatDriver={
              ride.driver
                ? () => {
                    setShowChatModal(true);
                    setUnreadCount(0);
                  }
                : undefined
            }
            onSmsDriver={ride.driver ? handleOpenSmsDriver : undefined}
            onCallDriver={ride.driver ? handleCallDriver : undefined}
          />

          <View style={styles.noCancelNotice}>
            <Text style={styles.noCancelText}>
              🔒 Active bookings cannot be cancelled by passengers. Use Chat or SMS to coordinate with your driver.
            </Text>
          </View>
        </View>
      </View>

      {/* In-App Real-time Messaging Modal */}
      {ride.driver && user?.user_id && (
        <RideChatModal
          visible={showChatModal}
          rideId={ride.ride_id}
          currentUserId={user.user_id}
          currentUserRole="passenger"
          peerName={driverName}
          peerPhone={driverPhone}
          vehicleNumber={ride.driver.vehicle_number}
          onClose={() => setShowChatModal(false)}
          onMessagesRead={() => setUnreadCount(0)}
        />
      )}

      {/* Rating Modal on completion */}
      <RatingModal
        visible={showRatingModal}
        driverName={driverName}
        onSubmit={handleRatingSubmit}
        onClose={() => {
          setShowRatingModal(false);
          navigation.navigate('PassengerHome');
        }}
      />
    </SafeAreaView>
  );
};

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: colors.background,
    },
    mapContainer: {
      flex: 1,
      position: 'relative',
    },
    onTheWayBanner: {
      position: 'absolute',
      top: spacing.md,
      left: spacing.md,
      right: spacing.md,
      backgroundColor: '#4F46E5',
      borderRadius: borderRadius.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      flexDirection: 'row',
      alignItems: 'center',
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 8,
      elevation: 6,
    },
    onTheWayEmoji: {
      fontSize: 26,
      marginRight: spacing.sm,
    },
    onTheWayTextWrap: {
      flex: 1,
    },
    onTheWayTitle: {
      ...typography.bodyBold,
      color: '#FFFFFF',
    },
    onTheWaySub: {
      ...typography.caption,
      color: '#E0E7FF',
      marginTop: 1,
    },
    bottomSheet: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: colors.surface,
      borderTopLeftRadius: borderRadius.xl,
      borderTopRightRadius: borderRadius.xl,
      padding: spacing.md,
      shadowColor: '#0F172A',
      shadowOpacity: 0.15,
      shadowRadius: 12,
      elevation: 8,
    },
    noCancelNotice: {
      marginTop: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      borderRadius: borderRadius.md,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.borderSubtle,
    },
    noCancelText: {
      ...typography.caption,
      fontSize: 11,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    emptyContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.xl,
    },
    emptyText: {
      ...typography.body,
      color: colors.textSecondary,
      marginBottom: spacing.md,
    },
    backHomeBtn: {
      minWidth: 160,
    },
  });

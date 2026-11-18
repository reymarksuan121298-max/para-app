import React, { useMemo } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { borderRadius, typography, spacing, Colors } from '../../theme';
import { useTheme } from '../../hooks/useTheme';
import { Ride } from '../../types';
import { RIDE_STATUS_COLORS, RIDE_STATUS_LABELS } from '../../utils/constants';
import { formatCurrency } from '../../utils/fareCalculator';
import { getVehicleTypeDisplay, resolveDriverVehicleType } from '../../utils/vehicleSelection';
import { Card } from '../common/Card';
import { ProfileAvatar } from '../common/ProfileAvatar';

interface RideStatusCardProps {
  ride: Ride;
  showDriverDetails?: boolean;
  unreadMessagesCount?: number;
  onChatDriver?: () => void;
  onSmsDriver?: () => void;
  onCallDriver?: () => void;
}

export const RideStatusCard: React.FC<RideStatusCardProps> = ({
  ride,
  showDriverDetails = true,
  unreadMessagesCount = 0,
  onChatDriver,
  onSmsDriver,
  onCallDriver,
}) => {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const statusColor = RIDE_STATUS_COLORS[ride.status] || colors.primary;
  const statusLabel = RIDE_STATUS_LABELS[ride.status] || ride.status;

  const requestedVehicle = getVehicleTypeDisplay(ride.requested_vehicle_type);
  const driverVehicle = ride.driver
    ? getVehicleTypeDisplay(
        resolveDriverVehicleType(ride.driver.vehicle_type, ride.driver.seat_capacity)
      )
    : null;

  return (
    <Card style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.statusIndicator}>
          <View style={[styles.dot, { backgroundColor: statusColor }]} />
          <Text style={[styles.statusText, { color: statusColor }]}>{statusLabel}</Text>
        </View>
        <Text style={styles.fare}>{formatCurrency(Number(ride.fare))}</Text>
      </View>

      <View style={styles.routeContainer}>
        <View style={styles.routePoint}>
          <Text style={styles.pointDot}>🟢</Text>
          <View style={styles.pointDetails}>
            <Text style={styles.pointLabel}>Pickup</Text>
            <Text style={styles.pointText} numberOfLines={1}>
              {ride.pickup_address}
            </Text>
          </View>
        </View>

        <View style={styles.routeLine} />

        <View style={styles.routePoint}>
          <Text style={styles.pointDot}>🔴</Text>
          <View style={styles.pointDetails}>
            <Text style={styles.pointLabel}>Destination</Text>
            <Text style={styles.pointText} numberOfLines={1}>
              {ride.dropoff_address}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.footerRow}>
        <Text style={styles.passengersText}>
          👥 {ride.passenger_count} Passenger(s) • {requestedVehicle.fullText}
        </Text>
        {ride.estimated_distance_km ? (
          <Text style={styles.distanceText}>📍 {ride.estimated_distance_km} km</Text>
        ) : null}
      </View>

      {/* Detailed Driver Card (visible to passenger once a driver accepts) */}
      {showDriverDetails && ride.driver && (
        <View style={styles.driverWrapper}>
          <View style={styles.driverSection}>
            <View style={styles.driverAvatarWrap}>
              <ProfileAvatar
                userId={ride.driver.user_id}
                avatarUrl={ride.driver.user?.avatar_url}
                role="driver"
                size={48}
                editable={false}
              />
            </View>

            <View style={styles.driverInfo}>
              <Text style={styles.driverName} numberOfLines={1}>
                {ride.driver.user?.name || 'Tricycle Driver'}
              </Text>
              <View style={styles.vehiclePillRow}>
                {driverVehicle && (
                  <View style={styles.vehicleTypeBadge}>
                    <Text style={styles.vehicleTypeBadgeText}>{driverVehicle.fullText}</Text>
                  </View>
                )}
                <Text style={styles.tripsCountText}>
                  {ride.driver.total_trips ?? 0} trips
                </Text>
              </View>
            </View>

            <View style={styles.ratingBadge}>
              <Text style={styles.ratingText}>
                ★ {Number(ride.driver.rating_avg || 5).toFixed(1)}
              </Text>
            </View>
          </View>

          {/* Structured Driver & Vehicle Metadata */}
          <View style={styles.driverMetaGrid}>
            <View style={styles.metaItem}>
              <Text style={styles.metaLabel}>PLATE / BODY NO.</Text>
              <Text style={styles.metaValue}>{ride.driver.vehicle_number}</Text>
            </View>
            <View style={styles.metaItem}>
              <Text style={styles.metaLabel}>LICENSE NO.</Text>
              <Text style={styles.metaValue}>{ride.driver.license_number}</Text>
            </View>
            <View style={styles.metaItem}>
              <Text style={styles.metaLabel}>CAPACITY</Text>
              <Text style={styles.metaValue}>{ride.driver.seat_capacity} Seats</Text>
            </View>
            <View style={styles.metaItem}>
              <Text style={styles.metaLabel}>MOBILE</Text>
              <Text style={styles.metaValue} numberOfLines={1}>
                {ride.driver.user?.phone || 'N/A'}
              </Text>
            </View>
          </View>

          {/* Passenger-to-Driver Contact Bar (Chat, SMS, Call) */}
          {(onChatDriver || onSmsDriver || onCallDriver) && (
            <View style={styles.contactActionsRow}>
              {onChatDriver && (
                <TouchableOpacity
                  style={[styles.contactActionBtn, styles.chatActionBtn]}
                  onPress={onChatDriver}
                  activeOpacity={0.8}
                >
                  <Text style={styles.chatActionText}>💬 Chat</Text>
                  {unreadMessagesCount > 0 && (
                    <View style={styles.unreadBadge}>
                      <Text style={styles.unreadBadgeText}>
                        {unreadMessagesCount > 9 ? '9+' : unreadMessagesCount}
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              )}

              {onSmsDriver && (
                <TouchableOpacity
                  style={[styles.contactActionBtn, styles.smsActionBtn]}
                  onPress={onSmsDriver}
                  activeOpacity={0.8}
                >
                  <Text style={styles.smsActionText}>📱 SMS</Text>
                </TouchableOpacity>
              )}

              {onCallDriver && (
                <TouchableOpacity
                  style={[styles.contactActionBtn, styles.callActionBtn]}
                  onPress={onCallDriver}
                  activeOpacity={0.8}
                >
                  <Text style={styles.callActionText}>📞 Call</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      )}
    </Card>
  );
};

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: {
      padding: spacing.md,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing.sm,
    },
    statusIndicator: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
    },
    dot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      marginRight: spacing.xs,
    },
    statusText: {
      ...typography.captionBold,
      flex: 1,
    },
    fare: {
      ...typography.heading3,
      color: colors.primaryDark,
    },
    routeContainer: {
      marginVertical: spacing.xs,
    },
    routePoint: {
      flexDirection: 'row',
      alignItems: 'flex-start',
    },
    pointDot: {
      fontSize: 12,
      marginRight: spacing.sm,
      marginTop: 2,
    },
    pointDetails: {
      flex: 1,
    },
    pointLabel: {
      ...typography.caption,
      color: colors.textMuted,
    },
    pointText: {
      ...typography.bodyBold,
      color: colors.textPrimary,
    },
    routeLine: {
      width: 2,
      height: 14,
      backgroundColor: colors.border,
      marginLeft: 6,
      marginVertical: 2,
    },
    footerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: spacing.sm,
      paddingTop: spacing.sm,
      borderTopWidth: 1,
      borderTopColor: colors.borderSubtle,
    },
    passengersText: {
      ...typography.captionBold,
      color: colors.textSecondary,
      flex: 1,
    },
    distanceText: {
      ...typography.captionBold,
      color: colors.textSecondary,
    },
    driverWrapper: {
      marginTop: spacing.sm,
      paddingTop: spacing.sm,
      borderTopWidth: 1,
      borderTopColor: colors.borderSubtle,
    },
    driverSection: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    driverAvatarWrap: {
      marginRight: spacing.sm,
    },
    driverInfo: {
      flex: 1,
    },
    driverName: {
      ...typography.bodyBold,
      color: colors.textPrimary,
    },
    vehiclePillRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      marginTop: 2,
    },
    vehicleTypeBadge: {
      backgroundColor: colors.primarySubtle,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: borderRadius.full,
    },
    vehicleTypeBadgeText: {
      ...typography.captionBold,
      fontSize: 11,
      color: colors.primaryDark,
    },
    tripsCountText: {
      ...typography.caption,
      color: colors.textMuted,
    },
    ratingBadge: {
      backgroundColor: colors.warningBg,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: borderRadius.sm,
    },
    ratingText: {
      ...typography.captionBold,
      color: colors.secondaryDark,
    },
    driverMetaGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      backgroundColor: colors.background,
      borderRadius: borderRadius.md,
      padding: spacing.sm,
      marginTop: spacing.sm,
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      rowGap: spacing.xs,
    },
    metaItem: {
      width: '50%',
      paddingRight: spacing.xs,
    },
    metaLabel: {
      fontSize: 10,
      fontWeight: '700',
      color: colors.textMuted,
      letterSpacing: 0.4,
    },
    metaValue: {
      ...typography.captionBold,
      color: colors.textPrimary,
      marginTop: 1,
    },
    contactActionsRow: {
      flexDirection: 'row',
      gap: spacing.xs,
      marginTop: spacing.sm,
    },
    contactActionBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 9,
      borderRadius: borderRadius.md,
      borderWidth: 1,
      gap: 4,
    },
    chatActionBtn: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    chatActionText: {
      ...typography.captionBold,
      color: '#FFFFFF',
    },
    smsActionBtn: {
      backgroundColor: '#E0F2FE',
      borderColor: '#7DD3FC',
    },
    smsActionText: {
      ...typography.captionBold,
      color: '#0369A1',
    },
    callActionBtn: {
      backgroundColor: '#DCFCE7',
      borderColor: '#86EFAC',
    },
    callActionText: {
      ...typography.captionBold,
      color: '#15803D',
    },
    unreadBadge: {
      backgroundColor: '#EF4444',
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 4,
    },
    unreadBadgeText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '800',
    },
  });

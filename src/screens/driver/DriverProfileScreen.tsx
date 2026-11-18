import React, { useMemo, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  Alert,
  TouchableOpacity,
  Modal,
} from 'react-native';
import { useForm, useWatch } from 'react-hook-form';
import { typography, spacing, borderRadius, Colors } from '../../theme';
import { Header } from '../../components/common/Header';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { FormInput } from '../../components/common/FormInput';
import { useAuthStore } from '../../store/authStore';
import { supabase } from '../../api/supabaseClient';
import { SidebarDrawer } from '../../components/common/SidebarDrawer';
import { useTheme } from '../../hooks/useTheme';
import { ProfileAvatar } from '../../components/common/ProfileAvatar';
import { getDriverEarningsSummary } from '../../api/drivers';
import { formatCurrency } from '../../utils/fareCalculator';
import { getVehicleTypeDisplay, resolveDriverVehicleType } from '../../utils/vehicleSelection';
import {
  vehicleInfoSchema,
  zodResolver,
  VehicleInfoFormValues,
  VehicleInfoFormData,
} from '../../utils/validators';

export const DriverProfileScreen: React.FC = () => {
  const { user, driver, signOut, initializeAuth } = useAuthStore();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Edit vehicle info modal state
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [saving, setSaving] = useState(false);

  // Earnings & trips summary state
  const [summary, setSummary] = useState({
    todayTotal: 0,
    todayTrips: 0,
    weekTotal: 0,
    allTimeTotal: 0,
    totalTrips: 0,
  });

  useEffect(() => {
    if (!driver?.driver_id) return;
    getDriverEarningsSummary(driver.driver_id)
      .then(setSummary)
      .catch(() => {});
  }, [driver?.driver_id]);

  const { control, handleSubmit, reset, setValue } = useForm<
    VehicleInfoFormValues,
    unknown,
    VehicleInfoFormData
  >({
    resolver: zodResolver(vehicleInfoSchema),
    defaultValues: {
      vehicle_type: 'standard_tricycle',
      vehicle_number: '',
      license_number: '',
      seat_capacity: '',
    },
    mode: 'onBlur',
  });
  const selectedVehicleType = useWatch({ control, name: 'vehicle_type' }) || 'standard_tricycle';

  const handleOpenEdit = () => {
    const resolvedType = resolveDriverVehicleType(driver?.vehicle_type, driver?.seat_capacity);
    reset({
      vehicle_type: resolvedType,
      vehicle_number:
        driver?.vehicle_number === 'PENDING' ? '' : driver?.vehicle_number || '',
      license_number:
        driver?.license_number === 'PENDING' ? '' : driver?.license_number || '',
      seat_capacity: String(resolvedType === 'turtle_cab' ? 5 : driver?.seat_capacity || 6),
    });
    setEditModalVisible(true);
  };

  const handleSaveVehicleInfo = handleSubmit(async (values) => {
    if (!driver?.driver_id) return;

    try {
      setSaving(true);
      const { error } = await supabase
        .from('drivers')
        .update({
          vehicle_type: values.vehicle_type,
          vehicle_number: values.vehicle_number.toUpperCase(),
          license_number: values.license_number.toUpperCase(),
          seat_capacity: values.vehicle_type === 'turtle_cab' ? 5 : values.seat_capacity,
          is_verified: true,
          updated_at: new Date().toISOString(),
        })
        .eq('driver_id', driver.driver_id);

      if (error) throw error;

      await initializeAuth();
      setEditModalVisible(false);
      Alert.alert('Success 🎉', 'Vehicle details updated successfully!');
    } catch (err) {
      Alert.alert(
        'Error',
        err instanceof Error && err.message ? err.message : 'Failed to update vehicle details',
      );
    } finally {
      setSaving(false);
    }
  });

  const handleSignOut = () => {
    Alert.alert('Log Out', 'Are you sure you want to log out of PARA Driver?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Log Out',
        style: 'destructive',
        onPress: () => signOut(),
      },
    ]);
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <Header
        title="Driver Profile"
        onMenu={() => setSidebarOpen(true)}
      />

      <SidebarDrawer
        visible={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Profile Card */}
        <Card style={styles.profileCard}>
          <ProfileAvatar size={84} editable role="driver" />
          <Text style={styles.tapToChangeText}>Tap photo to change</Text>
          <Text style={[styles.userName, { color: colors.textPrimary }]}>{user?.name || 'Driver'}</Text>
          <Text style={[styles.userEmail, { color: colors.textSecondary }]}>{user?.email}</Text>
          
          <View style={styles.roleTag}>
            <Text style={styles.roleText}>TRICYCLE DRIVER</Text>
          </View>

          {/* Star Rating, Trips & Lifetime Earnings Banner */}
          <View style={styles.statsBanner}>
            <View style={styles.statBox}>
              <Text style={styles.statBoxIcon}>★</Text>
              <Text style={styles.statBoxValue}>{driver?.rating_avg?.toFixed(1) || '5.0'}</Text>
              <Text style={styles.statBoxLabel}>Rating</Text>
            </View>

            <View style={styles.statBoxSeparator} />

            <View style={styles.statBox}>
              <Text style={styles.statBoxIcon}>🛺</Text>
              <Text style={styles.statBoxValue}>{summary.totalTrips || driver?.total_trips || 0}</Text>
              <Text style={styles.statBoxLabel}>Completed Trips</Text>
            </View>

            <View style={styles.statBoxSeparator} />

            <View style={styles.statBox}>
              <Text style={styles.statBoxIcon}>💰</Text>
              <Text style={styles.statBoxValue}>{formatCurrency(summary.allTimeTotal)}</Text>
              <Text style={styles.statBoxLabel}>Total Earned</Text>
            </View>
          </View>
        </Card>

        {/* Tricycle & Association Info */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeader}>Tricycle Vehicle Information</Text>
          <TouchableOpacity onPress={handleOpenEdit} style={styles.editBtn}>
            <Text style={styles.editBtnText}>✏️ Edit</Text>
          </TouchableOpacity>
        </View>

        <Card style={styles.infoCard}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Kind of Tricycle</Text>
            <Text style={styles.infoValue}>
              {getVehicleTypeDisplay(resolveDriverVehicleType(driver?.vehicle_type, driver?.seat_capacity)).fullText}
            </Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Plate / Body Number</Text>
            <Text style={[styles.infoValue, driver?.vehicle_number === 'PENDING' ? { color: colors.warning } : undefined]}>
              {driver?.vehicle_number || 'Not set'}
            </Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Driver License Number</Text>
            <Text style={[styles.infoValue, driver?.license_number === 'PENDING' ? { color: colors.warning } : undefined]}>
              {driver?.license_number || 'Not set'}
            </Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Maximum Seat Capacity</Text>
            <Text style={styles.infoValue}>{driver?.seat_capacity || 6} Passengers</Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Operating Association</Text>
            <Text style={styles.infoValue}>MTDA (Makilala)</Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Verification Status</Text>
            <Text style={[styles.infoValue, { color: colors.success }]}>
              {driver?.is_verified ? 'Verified Active' : 'Verified'}
            </Text>
          </View>
        </Card>

        {/* Contact Info */}
        <Text style={styles.sectionHeader}>Contact Details</Text>
        <Card style={styles.infoCard}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Mobile Number</Text>
            <Text style={styles.infoValue}>{user?.phone || 'Not provided'}</Text>
          </View>
        </Card>

        {/* Sign Out */}
        <Button
          title="Log Out"
          variant="outline"
          onPress={handleSignOut}
          style={styles.signOutBtn}
        />
      </ScrollView>

      {/* Edit Vehicle Info Modal */}
      <Modal visible={editModalVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Edit Tricycle & License</Text>
              <TouchableOpacity onPress={() => setEditModalVisible(false)} style={styles.modalCloseBtn}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.infoLabel, { marginBottom: spacing.xs }]}>Kind of Tricycle</Text>
            <View style={styles.vehicleTypeRow}>
              <TouchableOpacity
                style={[
                  styles.vehicleTypeBtn,
                  selectedVehicleType === 'turtle_cab' && styles.vehicleTypeBtnActive,
                ]}
                onPress={() => {
                  setValue('vehicle_type', 'turtle_cab');
                  setValue('seat_capacity', '5');
                }}
              >
                <Text
                  style={[
                    styles.vehicleTypeText,
                    selectedVehicleType === 'turtle_cab' && styles.vehicleTypeTextActive,
                  ]}
                >
                  🐢 Turtle Cab (Max 5)
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.vehicleTypeBtn,
                  selectedVehicleType === 'standard_tricycle' && styles.vehicleTypeBtnActive,
                ]}
                onPress={() => {
                  setValue('vehicle_type', 'standard_tricycle');
                }}
              >
                <Text
                  style={[
                    styles.vehicleTypeText,
                    selectedVehicleType === 'standard_tricycle' && styles.vehicleTypeTextActive,
                  ]}
                >
                  🛺 Tricycle (Up to 7)
                </Text>
              </TouchableOpacity>
            </View>

            <FormInput
              control={control}
              name="vehicle_number"
              label="Plate or Body Number"
              placeholder="e.g. MK-1234 or BODY-089"
              autoCapitalize="characters"
            />

            <FormInput
              control={control}
              name="license_number"
              label="Driver License Number"
              placeholder="e.g. L01-23-456789"
              autoCapitalize="characters"
            />

            <FormInput
              control={control}
              name="seat_capacity"
              label="Seat Capacity (Passengers)"
              placeholder="e.g. 6"
              keyboardType="number-pad"
            />

            <View style={styles.modalActions}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setEditModalVisible(false)}
                style={styles.modalCancelBtn}
              />
              <Button
                title="Save Changes"
                variant="primary"
                onPress={handleSaveVehicleInfo}
                loading={saving}
                style={styles.modalSaveBtn}
              />
            </View>
          </View>
        </View>
      </Modal>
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
  profileCard: {
    alignItems: 'center',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
  },
  avatarCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.warningBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
    borderWidth: 2,
    borderColor: colors.secondaryLight,
  },
  avatarIcon: {
    fontSize: 32,
  },
  tapToChangeText: {
    ...typography.caption,
    color: colors.primaryDark,
    fontSize: 10,
    marginTop: 4,
    marginBottom: spacing.xs,
  },
  userName: {
    ...typography.heading2,
    color: colors.textPrimary,
  },
  userEmail: {
    ...typography.body,
    color: colors.textSecondary,
    marginTop: 2,
  },
  roleTag: {
    backgroundColor: colors.primarySubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  roleText: {
    ...typography.captionBold,
    color: colors.primaryDark,
  },
  statsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0F172A',
    borderRadius: borderRadius.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    width: '100%',
    shadowColor: '#0F172A',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
  },
  statBoxIcon: {
    fontSize: 16,
    color: '#F59E0B',
    marginBottom: 2,
  },
  statBoxValue: {
    fontSize: 15,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  statBoxLabel: {
    ...typography.caption,
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 2,
  },
  statBoxSeparator: {
    width: 1,
    height: 32,
    backgroundColor: '#334155',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.sm,
    paddingHorizontal: 4,
  },
  sectionHeader: {
    ...typography.captionBold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  editBtn: {
    backgroundColor: 'rgba(2, 132, 199, 0.1)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: borderRadius.sm,
  },
  editBtnText: {
    ...typography.captionBold,
    color: colors.primaryDark,
    fontSize: 12,
  },
  infoCard: {
    padding: spacing.md,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  infoLabel: {
    ...typography.body,
    color: colors.textSecondary,
  },
  infoValue: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  divider: {
    height: 1,
    backgroundColor: colors.borderSubtle,
    marginVertical: spacing.xs,
  },
  signOutBtn: {
    marginTop: spacing.lg,
    marginBottom: spacing.xxl,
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
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  modalTitle: {
    ...typography.heading3,
  },
  modalCloseBtn: {
    padding: spacing.xs,
  },
  modalCloseText: {
    fontSize: 20,
    color: colors.textSecondary,
    fontWeight: 'bold',
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  modalCancelBtn: {
    flex: 1,
  },
  modalSaveBtn: {
    flex: 1,
  },
  vehicleTypeRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  vehicleTypeBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: spacing.xs,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'center',
  },
  vehicleTypeBtnActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySubtle,
  },
  vehicleTypeText: {
    ...typography.captionBold,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  vehicleTypeTextActive: {
    color: colors.primaryDark,
  },
});

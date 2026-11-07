import React, { useMemo, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Alert,
  Modal,
} from 'react-native';
import { useForm } from 'react-hook-form';
import { typography, spacing, borderRadius, Colors } from '../../theme';
import { Header } from '../../components/common/Header';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { FormInput } from '../../components/common/FormInput';
import { useAuthStore } from '../../store/authStore';
import { supabase } from '../../api/supabaseClient';
import {
  passengerProfileEditSchema,
  PassengerProfileEditFormData,
  zodResolver,
} from '../../utils/validators';
import { formatFullName } from '../../utils/formatters';

import { SidebarDrawer } from '../../components/common/SidebarDrawer';
import { useTheme } from '../../hooks/useTheme';

import { getSavedPlaces, savePlace, removeSavedPlace, SavedPlace } from '../../utils/savedLocations';
import { LocationPickerModal } from '../../components/map/LocationPickerModal';
import { LocationItem } from '../../types';
import { ProfileAvatar } from '../../components/common/ProfileAvatar';
import { getErrorMessage } from '../../utils/errors';

export const PassengerProfileScreen: React.FC = () => {
  const { user, passenger, signOut, refreshProfile } = useAuthStore();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [editingType, setEditingType] = useState<'home' | 'work' | 'school' | 'custom'>('home');

  // Edit contact info modal
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const { control, handleSubmit, reset } = useForm<PassengerProfileEditFormData>({
    resolver: zodResolver(passengerProfileEditSchema),
    defaultValues: {
      first_name: '',
      middle_name: '',
      last_name: '',
      phone: '',
    },
    mode: 'onBlur',
  });

  const handleOpenEdit = () => {
    const existingName = user?.name?.trim() || '';
    const spaceIndex = existingName.indexOf(' ');
    const fallbackFirst = spaceIndex > 0 ? existingName.substring(0, spaceIndex) : existingName;
    const fallbackLast = spaceIndex > 0 ? existingName.substring(spaceIndex + 1) : '';

    reset({
      first_name: user?.first_name || fallbackFirst,
      middle_name: user?.middle_name || '',
      last_name: user?.last_name || fallbackLast,
      phone: user?.phone || '',
    });
    setEditModalVisible(true);
  };

  const handleSaveProfile = handleSubmit(async (values) => {
    if (!user?.user_id) return;

    try {
      setSavingProfile(true);
      const fullName = formatFullName(values.first_name, values.middle_name, values.last_name);
      const { error } = await supabase
        .from('users')
        .update({
          first_name: values.first_name.trim(),
          middle_name: values.middle_name?.trim() || null,
          last_name: values.last_name.trim(),
          name: fullName,
          phone: values.phone.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', user.user_id);

      if (error) throw error;

      await refreshProfile();
      setEditModalVisible(false);
      Alert.alert('Success 🎉', 'Profile details updated successfully!');
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err, 'Failed to update contact info'));
    } finally {
      setSavingProfile(false);
    }
  });

  useEffect(() => {
    loadSavedPlaces();
  }, []);

  const loadSavedPlaces = async () => {
    const places = await getSavedPlaces();
    setSavedPlaces(places);
  };

  const handleSelectLocation = async (loc: LocationItem) => {
    setPickerVisible(false);
    let label = 'Favorite Place';
    let icon = '📍';
    if (editingType === 'home') {
      label = 'Home';
      icon = '🏠';
    } else if (editingType === 'work') {
      label = 'Work';
      icon = '💼';
    }

    await savePlace({
      type: editingType,
      label,
      address: loc.address || loc.name || 'Saved Address',
      latitude: loc.latitude,
      longitude: loc.longitude,
      icon,
    });

    await loadSavedPlaces();
    Alert.alert('Success', `${label} location saved successfully!`);
  };

  const handleDeleteSaved = async (id: string, label: string) => {
    Alert.alert('Remove Location', `Are you sure you want to remove "${label}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const updated = await removeSavedPlace(id);
          setSavedPlaces(updated);
        },
      },
    ]);
  };

  const handleSignOut = () => {
    Alert.alert('Log Out', 'Are you sure you want to log out of PARA?', [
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
        title="My Profile"
        onMenu={() => setSidebarOpen(true)}
      />

      <SidebarDrawer
        visible={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* User Card */}
        <Card style={styles.profileCard}>
          <ProfileAvatar size={84} editable role="passenger" />
          <Text style={styles.tapToChangeText}>Tap photo to change</Text>
          <Text style={[styles.userName, { color: colors.textPrimary }]}>{user?.name || 'Passenger'}</Text>
          <Text style={[styles.userEmail, { color: colors.textSecondary }]}>{user?.email}</Text>
          <View style={styles.roleTag}>
            <Text style={styles.roleText}>PASSENGER</Text>
          </View>
        </Card>

        {/* Saved Places Management */}
        <View style={styles.savedPlacesHeaderRow}>
          <Text style={[styles.sectionHeader, { color: colors.textSecondary, marginBottom: 0 }]}>
            SAVED LOCATIONS
          </Text>
          <TouchableOpacity
            style={styles.addSavedPlaceBtn}
            onPress={() => {
              setEditingType('custom');
              setPickerVisible(true);
            }}
          >
            <Text style={styles.addSavedPlaceText}>+ Add Place</Text>
          </TouchableOpacity>
        </View>

        <Card style={styles.infoCard}>
          {savedPlaces.length === 0 ? (
            <TouchableOpacity
              style={styles.emptySavedPlacesBox}
              onPress={() => {
                setEditingType('home');
                setPickerVisible(true);
              }}
            >
              <Text style={styles.emptySavedPlacesIcon}>📍</Text>
              <Text style={[styles.emptySavedPlacesText, { color: colors.textPrimary }]}>
                No saved places yet
              </Text>
              <Text style={[styles.emptySavedPlacesSub, { color: colors.textSecondary }]}>
                Tap to save Home, Work, or favorite spots across Region 12
              </Text>
            </TouchableOpacity>
          ) : (
            savedPlaces.map((place, idx) => (
              <React.Fragment key={place.id || idx}>
                <View style={styles.savedPlaceRow}>
                  <View style={styles.savedPlaceIconBox}>
                    <Text style={styles.savedPlaceIcon}>{place.icon}</Text>
                  </View>
                  <View style={styles.savedPlaceInfo}>
                    <Text style={[styles.savedPlaceLabel, { color: colors.textPrimary }]}>{place.label}</Text>
                    <Text style={[styles.savedPlaceAddress, { color: colors.textSecondary }]} numberOfLines={1}>
                      {place.address}
                    </Text>
                  </View>
                  <View style={styles.savedPlaceActions}>
                    <TouchableOpacity
                      style={styles.actionIconBtn}
                      onPress={() => {
                        setEditingType(place.type);
                        setPickerVisible(true);
                      }}
                    >
                      <Text style={styles.actionIconText}>✏️</Text>
                    </TouchableOpacity>
                    {place.type === 'custom' && (
                      <TouchableOpacity
                        style={styles.actionIconBtn}
                        onPress={() => handleDeleteSaved(place.id, place.label)}
                      >
                        <Text style={styles.actionIconText}>🗑️</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
                {idx < savedPlaces.length - 1 && <View style={[styles.divider, { backgroundColor: colors.border }]} />}
              </React.Fragment>
            ))
          )}
        </Card>

        {/* Account Details Header with Edit Action */}
        <View style={styles.accountHeaderRow}>
          <Text style={[styles.sectionHeader, { color: colors.textSecondary, marginBottom: 0 }]}>
            Account Information
          </Text>
          <TouchableOpacity onPress={handleOpenEdit} style={styles.editBtn}>
            <Text style={styles.editBtnText}>✏️ Edit</Text>
          </TouchableOpacity>
        </View>

        <Card style={styles.infoCard}>
          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>Mobile Phone Number</Text>
            <Text style={[styles.infoValue, { color: user?.phone ? colors.textPrimary : colors.danger }]}>
              {user?.phone || 'Not provided (Required to book)'}
            </Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>Total Rides Taken</Text>
            <Text style={[styles.infoValue, { color: colors.textPrimary }]}>{passenger?.total_rides || 0}</Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>Preferred Payment</Text>
            <Text style={[styles.infoValue, { color: colors.textPrimary }]}>Cash (Direct to Driver)</Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>Location Service Area</Text>
            <Text style={[styles.infoValue, { color: colors.textPrimary }]}>Region XII — SOCCSKSARGEN</Text>
          </View>
        </Card>

        {/* Sign Out Button */}
        <Button
          title="Log Out"
          variant="outline"
          onPress={handleSignOut}
          style={styles.signOutBtn}
        />
      </ScrollView>

      {/* Edit Profile / Phone Modal */}
      <Modal visible={editModalVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Edit Contact Info</Text>
              <TouchableOpacity onPress={() => setEditModalVisible(false)} style={styles.modalCloseBtn}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <FormInput
              control={control}
              name="first_name"
              label="First Name"
              placeholder="e.g. Maria"
              autoCapitalize="words"
            />

            <FormInput
              control={control}
              name="middle_name"
              label="Middle Name (Optional)"
              placeholder="e.g. Santos (optional)"
              autoCapitalize="words"
            />

            <FormInput
              control={control}
              name="last_name"
              label="Last Name"
              placeholder="e.g. Dela Cruz"
              autoCapitalize="words"
            />

            <FormInput
              control={control}
              name="phone"
              label="Mobile Phone Number"
              placeholder="e.g. 09171234567"
              keyboardType="phone-pad"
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
                onPress={handleSaveProfile}
                loading={savingProfile}
                style={styles.modalSaveBtn}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Location Picker for Saved Places */}
      <LocationPickerModal
        visible={pickerVisible}
        title={`Set ${editingType === 'home' ? 'Home' : editingType === 'work' ? 'Work' : 'Favorite'} Location`}
        onSelect={handleSelectLocation}
        onClose={() => setPickerVisible(false)}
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
  profileCard: {
    alignItems: 'center',
    paddingVertical: spacing.lg,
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
    marginTop: spacing.sm,
  },
  roleText: {
    ...typography.captionBold,
    color: colors.primaryDark,
  },
  sectionHeader: {
    ...typography.captionBold,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginVertical: spacing.sm,
    marginLeft: 4,
  },
  savedPlacesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    paddingHorizontal: 4,
  },
  addSavedPlaceBtn: {
    paddingVertical: 2,
    paddingHorizontal: 8,
  },
  addSavedPlaceText: {
    ...typography.captionBold,
    color: '#0284C7',
  },
  emptySavedPlacesBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
  },
  emptySavedPlacesIcon: {
    fontSize: 24,
    marginBottom: 4,
  },
  emptySavedPlacesText: {
    ...typography.bodyBold,
    fontSize: 14,
  },
  emptySavedPlacesSub: {
    ...typography.caption,
    textAlign: 'center',
    marginTop: 2,
    maxWidth: 240,
  },
  savedPlaceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.xs,
  },
  savedPlaceIconBox: {
    width: 38,
    height: 38,
    borderRadius: borderRadius.md,
    backgroundColor: 'rgba(2, 132, 199, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  savedPlaceIcon: {
    fontSize: 20,
  },
  savedPlaceInfo: {
    flex: 1,
  },
  savedPlaceLabel: {
    ...typography.bodyBold,
  },
  savedPlaceAddress: {
    ...typography.caption,
    marginTop: 2,
  },
  savedPlaceActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionIconBtn: {
    padding: 6,
  },
  actionIconText: {
    fontSize: 16,
  },
  accountHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    marginBottom: spacing.xs,
    paddingHorizontal: 4,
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
  },
  infoValue: {
    ...typography.bodyBold,
  },
  divider: {
    height: 1,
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
    shadowOpacity: 0.25,
    shadowRadius: 12,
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
});

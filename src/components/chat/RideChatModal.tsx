import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  FlatList,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { borderRadius, spacing, typography, Colors } from '../../theme';
import { useTheme } from '../../hooks/useTheme';
import { RideMessage, UserRole } from '../../types';
import {
  getRideMessages,
  markRideMessagesRead,
  sendRideMessage,
  subscribeToRideMessages,
} from '../../api/messages';
import { formatTime } from '../../utils/formatters';
import { openSmsComposer } from '../../utils/sms';
import { getErrorMessage } from '../../utils/errors';

interface RideChatModalProps {
  visible: boolean;
  rideId: string;
  currentUserId: string;
  currentUserRole: UserRole;
  peerName: string;
  peerPhone?: string | null;
  vehicleNumber?: string | null;
  onClose: () => void;
  onMessagesRead?: () => void;
}

const PASSENGER_QUICK_REPLIES = [
  "I'm waiting at the pickup pin 📍",
  'Where are you now?',
  'Please wait 2 minutes',
  'I see you! Coming out now',
];

const DRIVER_QUICK_REPLIES = [
  "I'm on my way! 🛺",
  'I have arrived at the pickup point 📍',
  'Arriving in 2-3 minutes',
  'Please watch for my vehicle',
];

export const RideChatModal: React.FC<RideChatModalProps> = ({
  visible,
  rideId,
  currentUserId,
  currentUserRole,
  peerName,
  peerPhone,
  vehicleNumber,
  onClose,
  onMessagesRead,
}) => {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const listRef = useRef<FlatList<RideMessage>>(null);

  const [messages, setMessages] = useState<RideMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const quickReplies =
    currentUserRole === 'driver'
      ? [
          ...DRIVER_QUICK_REPLIES.slice(0, 3),
          vehicleNumber ? `Look for plate ${vehicleNumber} 🛺` : DRIVER_QUICK_REPLIES[3],
        ]
      : PASSENGER_QUICK_REPLIES;

  const loadHistory = useCallback(async () => {
    if (!rideId) return;
    try {
      setLoading(true);
      setError(null);
      const data = await getRideMessages(rideId);
      setMessages(data);
      if (currentUserId) {
        await markRideMessagesRead(rideId, currentUserId);
        onMessagesRead?.();
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load messages'));
    } finally {
      setLoading(false);
    }
  }, [rideId, currentUserId, onMessagesRead]);

  useEffect(() => {
    if (!visible || !rideId) return;

    loadHistory();

    const channel = subscribeToRideMessages(rideId, (incoming) => {
      setMessages((prev) => {
        if (prev.some((m) => m.message_id === incoming.message_id)) {
          return prev;
        }
        return [...prev, incoming];
      });
      if (incoming.sender_id !== currentUserId) {
        markRideMessagesRead(rideId, currentUserId).catch(() => {});
        onMessagesRead?.();
      }
    });

    return () => {
      channel.unsubscribe();
    };
  }, [visible, rideId, currentUserId, loadHistory, onMessagesRead]);

  const handleSend = async (textToSend?: string) => {
    const content = (textToSend ?? draft).trim();
    if (!content || sending || !currentUserId) return;

    try {
      setSending(true);
      setError(null);
      const created = await sendRideMessage({
        ride_id: rideId,
        sender_id: currentUserId,
        sender_role: currentUserRole,
        content,
      });
      if (!textToSend) {
        setDraft('');
      }
      setMessages((prev) => {
        if (prev.some((m) => m.message_id === created.message_id)) {
          return prev;
        }
        return [...prev, created];
      });
    } catch (err) {
      setError(getErrorMessage(err, 'Could not send message. Try SMS instead.'));
    } finally {
      setSending(false);
    }
  };

  const handleOpenSms = () => {
    const defaultBody =
      currentUserRole === 'driver'
        ? `Hi ${peerName}! I am your PARA driver${vehicleNumber ? ` (Plate: ${vehicleNumber})` : ''} and I'm on my way to your pickup location.`
        : `Hi ${peerName}, I am your PARA passenger waiting at the pickup location.`;

    openSmsComposer(
      peerPhone,
      draft.trim() || defaultBody,
      currentUserRole === 'driver' ? 'passenger' : 'driver'
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safeArea}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.backBtn}>
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <View style={styles.headerInfo}>
            <Text style={styles.peerName} numberOfLines={1}>
              {peerName}
            </Text>
            <Text style={styles.peerRole}>
              {currentUserRole === 'driver' ? 'Passenger • In-App Chat' : 'Assigned Driver • In-App Chat'}
            </Text>
          </View>
          <TouchableOpacity style={styles.smsHeaderBtn} onPress={handleOpenSms}>
            <Text style={styles.smsHeaderBtnText}>📱 SMS</Text>
          </TouchableOpacity>
        </View>

        {error && (
          <View style={styles.errorStrip}>
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity onPress={loadHistory}>
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {loading && messages.length === 0 ? (
            <View style={styles.centeredBox}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.loadingText}>Loading conversation...</Text>
            </View>
          ) : (
            <FlatList
              ref={listRef}
              data={messages}
              keyExtractor={(item) => item.message_id}
              contentContainerStyle={styles.messageList}
              onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyIcon}>💬</Text>
                  <Text style={styles.emptyTitle}>No messages yet</Text>
                  <Text style={styles.emptySub}>
                    Send a quick message below or tap SMS to message via mobile network.
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const isMine = item.sender_id === currentUserId;
                return (
                  <View
                    style={[
                      styles.bubbleRow,
                      isMine ? styles.bubbleRowMine : styles.bubbleRowPeer,
                    ]}
                  >
                    <View
                      style={[
                        styles.bubble,
                        isMine ? styles.bubbleMine : styles.bubblePeer,
                      ]}
                    >
                      <Text
                        style={[
                          styles.bubbleText,
                          isMine ? styles.bubbleTextMine : styles.bubbleTextPeer,
                        ]}
                      >
                        {item.content}
                      </Text>
                      <Text
                        style={[
                          styles.bubbleTime,
                          isMine ? styles.bubbleTimeMine : styles.bubbleTimePeer,
                        ]}
                      >
                        {formatTime(item.created_at)}
                      </Text>
                    </View>
                  </View>
                );
              }}
            />
          )}

          {/* Quick Reply Chips */}
          <View style={styles.quickReplyBar}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.quickReplyScroll}
            >
              {quickReplies.map((reply) => (
                <TouchableOpacity
                  key={reply}
                  style={styles.quickChip}
                  onPress={() => handleSend(reply)}
                  disabled={sending}
                >
                  <Text style={styles.quickChipText}>{reply}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          {/* Message Composer */}
          <View style={styles.composerRow}>
            <TextInput
              style={styles.input}
              placeholder="Type a message..."
              placeholderTextColor={colors.textMuted}
              value={draft}
              onChangeText={setDraft}
              multiline
              maxLength={1000}
            />
            <TouchableOpacity
              style={[
                styles.sendBtn,
                (!draft.trim() || sending) && styles.sendBtnDisabled,
              ]}
              onPress={() => handleSend()}
              disabled={!draft.trim() || sending}
            >
              {sending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.sendBtnText}>Send</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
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
    flex: {
      flex: 1,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    backBtn: {
      padding: spacing.xs,
      marginRight: spacing.xs,
    },
    backText: {
      fontSize: 22,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    headerInfo: {
      flex: 1,
    },
    peerName: {
      ...typography.bodyBold,
      color: colors.textPrimary,
    },
    peerRole: {
      ...typography.caption,
      color: colors.textSecondary,
    },
    smsHeaderBtn: {
      backgroundColor: '#E0F2FE',
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      borderRadius: borderRadius.md,
      borderWidth: 1,
      borderColor: '#7DD3FC',
    },
    smsHeaderBtnText: {
      ...typography.captionBold,
      color: '#0369A1',
    },
    errorStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: '#FEF2F2',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
      borderBottomWidth: 1,
      borderBottomColor: '#FECACA',
    },
    errorText: {
      ...typography.caption,
      color: '#B91C1C',
      flex: 1,
    },
    retryText: {
      ...typography.captionBold,
      color: '#B91C1C',
      marginLeft: spacing.sm,
    },
    centeredBox: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    loadingText: {
      ...typography.caption,
      color: colors.textSecondary,
      marginTop: spacing.sm,
    },
    messageList: {
      padding: spacing.md,
      flexGrow: 1,
    },
    emptyBox: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: spacing.xxl,
      paddingHorizontal: spacing.lg,
    },
    emptyIcon: {
      fontSize: 38,
      marginBottom: spacing.sm,
    },
    emptyTitle: {
      ...typography.heading3,
      color: colors.textPrimary,
    },
    emptySub: {
      ...typography.caption,
      color: colors.textSecondary,
      textAlign: 'center',
      marginTop: 4,
    },
    bubbleRow: {
      marginBottom: spacing.sm,
      flexDirection: 'row',
    },
    bubbleRowMine: {
      justifyContent: 'flex-end',
    },
    bubbleRowPeer: {
      justifyContent: 'flex-start',
    },
    bubble: {
      maxWidth: '80%',
      borderRadius: borderRadius.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    bubbleMine: {
      backgroundColor: colors.primary,
      borderBottomRightRadius: 4,
    },
    bubblePeer: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderBottomLeftRadius: 4,
    },
    bubbleText: {
      ...typography.body,
    },
    bubbleTextMine: {
      color: '#FFFFFF',
    },
    bubbleTextPeer: {
      color: colors.textPrimary,
    },
    bubbleTime: {
      fontSize: 10,
      marginTop: 4,
      alignSelf: 'flex-end',
    },
    bubbleTimeMine: {
      color: 'rgba(255, 255, 255, 0.8)',
    },
    bubbleTimePeer: {
      color: colors.textMuted,
    },
    quickReplyBar: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
      backgroundColor: colors.surface,
      paddingVertical: spacing.xs,
    },
    quickReplyScroll: {
      paddingHorizontal: spacing.md,
      gap: spacing.xs,
    },
    quickChip: {
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: borderRadius.full,
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      marginRight: spacing.xs,
    },
    quickChipText: {
      ...typography.caption,
      color: colors.textPrimary,
    },
    composerRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      padding: spacing.sm,
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      gap: spacing.xs,
    },
    input: {
      flex: 1,
      minHeight: 42,
      maxHeight: 100,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: borderRadius.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
      backgroundColor: colors.background,
      color: colors.textPrimary,
      ...typography.body,
    },
    sendBtn: {
      backgroundColor: colors.primary,
      borderRadius: borderRadius.lg,
      paddingHorizontal: spacing.md,
      height: 42,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendBtnDisabled: {
      opacity: 0.5,
    },
    sendBtnText: {
      ...typography.bodyBold,
      color: '#FFFFFF',
    },
  });

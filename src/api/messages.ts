import { supabase } from './supabaseClient';
import { RideMessage, UserRole } from '../types';

export interface SendMessageParams {
  ride_id: string;
  sender_id: string;
  sender_role: UserRole;
  content: string;
}

/**
 * Fetches chronological in-app chat history for a ride.
 */
export async function getRideMessages(rideId: string): Promise<RideMessage[]> {
  const { data, error } = await supabase
    .from('ride_messages')
    .select('*')
    .eq('ride_id', rideId)
    .order('created_at', { ascending: true });

  if (error) {
    throw new Error(error.message || 'Failed to load chat messages');
  }

  return (data || []) as RideMessage[];
}

/**
 * Sends a new in-app message for an active ride.
 */
export async function sendRideMessage(params: SendMessageParams): Promise<RideMessage> {
  const trimmed = params.content.trim();
  if (!trimmed) {
    throw new Error('Message cannot be empty');
  }

  const { data, error } = await supabase
    .from('ride_messages')
    .insert({
      ride_id: params.ride_id,
      sender_id: params.sender_id,
      sender_role: params.sender_role,
      content: trimmed.slice(0, 1000),
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Failed to send message');
  }

  return data as RideMessage;
}

/**
 * Marks messages from the other participant as read.
 */
export async function markRideMessagesRead(rideId: string, readerUserId: string): Promise<void> {
  await supabase
    .from('ride_messages')
    .update({ is_read: true })
    .eq('ride_id', rideId)
    .neq('sender_id', readerUserId)
    .eq('is_read', false);
}

/**
 * Subscribes to live incoming chat messages for a ride via Supabase Realtime.
 * Caller MUST call `channel.unsubscribe()` on unmount to prevent memory leaks.
 */
export function subscribeToRideMessages(
  rideId: string,
  onNewMessage: (message: RideMessage) => void
) {
  return supabase
    .channel(`ride_messages_${rideId}_${Date.now()}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'ride_messages',
        filter: `ride_id=eq.${rideId}`,
      },
      (payload) => {
        const record = payload.new as unknown as RideMessage | undefined;
        if (record && record.message_id) {
          onNewMessage(record);
        }
      }
    )
    .subscribe();
}

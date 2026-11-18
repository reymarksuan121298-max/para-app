import { Alert, Linking, Platform } from 'react-native';

/**
 * Builds a cross-platform SMS URI with an optional pre-filled message body.
 * Android uses `?body=`, whereas iOS uses `&body=`.
 */
export function buildSmsUrl(
  phone: string,
  body?: string,
  platformOs: string = Platform.OS
): string {
  const sanitizedPhone = phone.replace(/[^\d+]/g, '');
  if (!body || !body.trim()) {
    return `sms:${sanitizedPhone}`;
  }
  const separator = platformOs === 'ios' ? '&' : '?';
  return `sms:${sanitizedPhone}${separator}body=${encodeURIComponent(body.trim())}`;
}

/**
 * Opens the device's native SMS composer pre-addressed to `phone`.
 * Gracefully alerts the user if no phone number is available or SMS cannot be launched.
 */
export async function openSmsComposer(
  phone: string | undefined | null,
  body?: string,
  recipientLabel = 'user'
): Promise<boolean> {
  if (!phone || !phone.trim()) {
    Alert.alert(
      'SMS Unavailable',
      `Mobile phone number for this ${recipientLabel} is not available.`
    );
    return false;
  }

  const smsUrl = buildSmsUrl(phone, body);
  try {
    await Linking.openURL(smsUrl);
    return true;
  } catch {
    Alert.alert(
      'SMS App Unavailable',
      `Unable to open the SMS app for ${phone}. You can use In-App Chat instead.`
    );
    return false;
  }
}

/**
 * Opens the phone dialer for the given number.
 */
export async function openPhoneDialer(
  phone: string | undefined | null,
  recipientLabel = 'user'
): Promise<boolean> {
  if (!phone || !phone.trim()) {
    Alert.alert(
      'Call Unavailable',
      `Mobile phone number for this ${recipientLabel} is not available.`
    );
    return false;
  }

  const sanitizedPhone = phone.replace(/[^\d+]/g, '');
  try {
    await Linking.openURL(`tel:${sanitizedPhone}`);
    return true;
  } catch {
    Alert.alert('Phone Call', `Unable to open dialer for ${phone}.`);
    return false;
  }
}

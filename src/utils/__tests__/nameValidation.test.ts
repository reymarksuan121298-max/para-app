import { describe, it, expect } from '@jest/globals';
import { formatFullName } from '../formatters';
import {
  registerPassengerSchema,
  registerDriverSchema,
  passengerProfileEditSchema,
} from '../validators';

describe('formatFullName', () => {
  it('combines first, middle, and last names cleanly', () => {
    expect(formatFullName('Juan', 'Bautista', 'Dela Cruz')).toBe('Juan Bautista Dela Cruz');
  });

  it('omits empty or whitespace middle names cleanly', () => {
    expect(formatFullName('Maria', '', 'Santos')).toBe('Maria Santos');
    expect(formatFullName('Maria', '   ', 'Santos')).toBe('Maria Santos');
    expect(formatFullName('Maria', undefined, 'Santos')).toBe('Maria Santos');
    expect(formatFullName('Maria', null, 'Santos')).toBe('Maria Santos');
  });

  it('handles fallback when all parts are empty', () => {
    expect(formatFullName('', '', '')).toBe('User');
    expect(formatFullName(null, null, null, 'Passenger')).toBe('Passenger');
  });
});

describe('Name Validation in Registration Schemas', () => {
  it('validates passenger registration with middle name', () => {
    const validData = {
      first_name: 'Juan',
      middle_name: 'Bautista',
      last_name: 'Dela Cruz',
      email: 'juan@example.com',
      phone: '09171234567',
      password: 'password123',
    };
    const result = registerPassengerSchema.safeParse(validData);
    expect(result.success).toBe(true);
  });

  it('validates passenger registration without middle name (blank)', () => {
    const validData = {
      first_name: 'Maria',
      middle_name: '',
      last_name: 'Santos',
      email: 'maria@example.com',
      phone: '09171234567',
      password: 'password123',
    };
    const result = registerPassengerSchema.safeParse(validData);
    expect(result.success).toBe(true);
  });

  it('rejects passenger registration when first name is too short', () => {
    const invalidData = {
      first_name: 'J',
      middle_name: '',
      last_name: 'Santos',
      email: 'j@example.com',
      phone: '09171234567',
      password: 'password123',
    };
    const result = registerPassengerSchema.safeParse(invalidData);
    expect(result.success).toBe(false);
  });

  it('rejects passenger registration when last name is too short', () => {
    const invalidData = {
      first_name: 'Juan',
      middle_name: '',
      last_name: 'D',
      email: 'juan@example.com',
      phone: '09171234567',
      password: 'password123',
    };
    const result = registerPassengerSchema.safeParse(invalidData);
    expect(result.success).toBe(false);
  });

  it('validates driver registration with first, middle, and last name', () => {
    const validDriver = {
      first_name: 'Rodrigo',
      middle_name: 'Roa',
      last_name: 'Duterte',
      email: 'driver@example.com',
      phone: '09181234567',
      password: 'password123',
      license_number: 'N01-23-456789',
      vehicle_number: 'MKL-123',
      vehicle_type: 'standard_tricycle',
      seat_capacity: 6,
    };
    const result = registerDriverSchema.safeParse(validDriver);
    expect(result.success).toBe(true);
  });

  it('validates passenger profile edit with first, middle, and last name', () => {
    const validEdit = {
      first_name: 'Ana',
      middle_name: 'Lim',
      last_name: 'Reyes',
      phone: '09201234567',
    };
    const result = passengerProfileEditSchema.safeParse(validEdit);
    expect(result.success).toBe(true);
  });
});


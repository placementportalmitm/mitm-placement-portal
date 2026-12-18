-- Commit the new enum value before using it in policies, triggers and functions.
ALTER TYPE public.application_status ADD VALUE IF NOT EXISTS 'offer_expired';

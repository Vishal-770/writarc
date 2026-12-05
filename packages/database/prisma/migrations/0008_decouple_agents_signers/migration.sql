-- Additive migration to decouple off-chain Agents from Ethereum wallets and support independent SignerProfiles
ALTER TABLE "agents" ALTER COLUMN "role" SET DEFAULT 'GENERAL';
ALTER TABLE "agents" ALTER COLUMN "intent_address" DROP NOT NULL;
ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "signer_profile_id" UUID;

ALTER TABLE "signer_profiles" ADD COLUMN IF NOT EXISTS "workspace_id" UUID;
ALTER TABLE "signer_profiles" ALTER COLUMN "agent_id" DROP NOT NULL;
ALTER TABLE "signer_profiles" ADD COLUMN IF NOT EXISTS "label" TEXT;
ALTER TABLE "signer_profiles" ADD COLUMN IF NOT EXISTS "native_address" TEXT;
ALTER TABLE "signer_profiles" ALTER COLUMN "ceremony_id" DROP NOT NULL;
ALTER TABLE "signer_profiles" ADD COLUMN IF NOT EXISTS "challenge_nonce" TEXT;

-- Backfill workspace_id on existing signer_profiles from their linked agent
UPDATE "signer_profiles" sp
SET "workspace_id" = a."workspace_id"
FROM "agents" a
WHERE sp."agent_id" = a."id" AND sp."workspace_id" IS NULL;

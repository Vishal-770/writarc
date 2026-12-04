-- CreateTable
CREATE TABLE "signer_profiles" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "public_address" TEXT NOT NULL,
    "scheme" TEXT NOT NULL,
    "key_epoch" INTEGER NOT NULL DEFAULT 1,
    "library_release" TEXT NOT NULL,
    "public_key_fingerprint" TEXT NOT NULL,
    "ceremony_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "signer_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signer_participants" (
    "id" UUID NOT NULL,
    "signer_profile_id" UUID NOT NULL,
    "participant_index" INTEGER NOT NULL,
    "public_peer_identity" TEXT NOT NULL,
    "installation_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'PAIRED',
    "last_seen" TIMESTAMPTZ(6),

    CONSTRAINT "signer_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_ceremonies" (
    "id" UUID NOT NULL,
    "signer_profile_id" UUID NOT NULL,
    "protocol_release" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "participant_public_refs" JSONB NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "public_result_hash" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_ceremonies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signing_sessions" (
    "id" UUID NOT NULL,
    "signer_profile_id" UUID NOT NULL,
    "intent_id" UUID,
    "digest" TEXT NOT NULL,
    "key_epoch" INTEGER NOT NULL,
    "participant_refs" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "deadline" TIMESTAMPTZ(6) NOT NULL,
    "final_signature_ref" TEXT,
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signing_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "signer_profiles_agent_id_key_epoch_key" ON "signer_profiles"("agent_id", "key_epoch");

-- CreateIndex
CREATE UNIQUE INDEX "signer_participants_signer_profile_id_participant_index_key" ON "signer_participants"("signer_profile_id", "participant_index");

-- AddForeignKey
ALTER TABLE "signer_participants" ADD CONSTRAINT "signer_participants_signer_profile_id_fkey" FOREIGN KEY ("signer_profile_id") REFERENCES "signer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_ceremonies" ADD CONSTRAINT "key_ceremonies_signer_profile_id_fkey" FOREIGN KEY ("signer_profile_id") REFERENCES "signer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_sessions" ADD CONSTRAINT "signing_sessions_signer_profile_id_fkey" FOREIGN KEY ("signer_profile_id") REFERENCES "signer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


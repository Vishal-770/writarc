-- Stage C: Contract Hub, Approved HTTP Connections, Durable Event Poller

CREATE TABLE "contract_connections" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "current_revision_id" UUID,
  "archived_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "contract_connections_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "contract_connections"
  ADD CONSTRAINT "contract_connections_workspace_id_fkey"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "contract_revisions" (
  "id" UUID NOT NULL,
  "connection_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "chain_id" INTEGER NOT NULL DEFAULT 84532,
  "address" TEXT NOT NULL,
  "abi" JSONB NOT NULL,
  "abi_hash" TEXT NOT NULL,
  "observed_code_hash" TEXT NOT NULL,
  "observed_block" BIGINT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'user-json',
  "functions" JSONB NOT NULL,
  "events" JSONB NOT NULL,
  "verification" TEXT NOT NULL DEFAULT 'CODE_PRESENT',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "contract_revisions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "contract_revisions_connection_id_revision_key"
  ON "contract_revisions"("connection_id", "revision");

ALTER TABLE "contract_revisions"
  ADD CONSTRAINT "contract_revisions_connection_id_fkey"
  FOREIGN KEY ("connection_id") REFERENCES "contract_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "api_connections" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "origin" TEXT NOT NULL,
  "auth_type" TEXT NOT NULL DEFAULT 'NONE',
  "credential_ciphertext" TEXT,
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "api_connections_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "api_connections"
  ADD CONSTRAINT "api_connections_workspace_id_fkey"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "event_checkpoints" (
  "id" UUID NOT NULL,
  "activation_id" UUID NOT NULL,
  "block_number" BIGINT NOT NULL,
  "block_hash" TEXT NOT NULL,
  "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "event_checkpoints_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_checkpoints_activation_id_block_number_key"
  ON "event_checkpoints"("activation_id", "block_number");

CREATE TABLE "event_inbox" (
  "id" UUID NOT NULL,
  "activation_id" UUID NOT NULL,
  "chain_id" INTEGER NOT NULL,
  "tx_hash" TEXT NOT NULL,
  "log_index" INTEGER NOT NULL,
  "block_number" BIGINT NOT NULL,
  "block_hash" TEXT NOT NULL,
  "decoded" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PROCESSED',
  "run_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "event_inbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_inbox_activation_id_chain_id_tx_hash_log_index_key"
  ON "event_inbox"("activation_id", "chain_id", "tx_hash", "log_index");

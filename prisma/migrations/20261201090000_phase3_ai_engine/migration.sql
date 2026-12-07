-- Phase 3: AI engine, RAG knowledge base and test-console sandbox fields.
-- The Phase 1 schema did not yet carry the fields promised by docs 08/09
-- (response mode, fallback provider, knowledge type/active state, indexing
-- metadata, or test-sandbox flags). They are explicit columns, not JSON hacks.

ALTER TABLE `Contact`
  ADD COLUMN `isTest` BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX `Contact_businessId_isTest_idx` ON `Contact`(`businessId`, `isTest`);

ALTER TABLE `Conversation`
  ADD COLUMN `aiStatus` ENUM('ACTIVE', 'PAUSED', 'FAILED') NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN `aiError` TEXT NULL,
  ADD COLUMN `isTest` BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX `Conversation_businessId_isTest_lastMessageAt_idx`
  ON `Conversation`(`businessId`, `isTest`, `lastMessageAt`);

ALTER TABLE `Lead`
  ADD COLUMN `isTest` BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX `Lead_businessId_isTest_createdAt_idx`
  ON `Lead`(`businessId`, `isTest`, `createdAt`);

ALTER TABLE `KnowledgeDocument`
  ADD COLUMN `type` ENUM('COMPANY', 'SERVICE', 'PRICING', 'FAQ', 'POLICY', 'PORTFOLIO', 'OTHER')
    NOT NULL DEFAULT 'OTHER',
  ADD COLUMN `isActive` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `embeddingProvider` VARCHAR(191) NULL,
  ADD COLUMN `embeddingModel` VARCHAR(191) NULL,
  ADD COLUMN `indexedAt` DATETIME(3) NULL,
  MODIFY `sourceType` VARCHAR(191) NOT NULL DEFAULT 'manual';

CREATE INDEX `KnowledgeDocument_businessId_isActive_type_idx`
  ON `KnowledgeDocument`(`businessId`, `isActive`, `type`);

ALTER TABLE `AIConfiguration`
  ADD COLUMN `fallbackProviderId` VARCHAR(191) NULL,
  ADD COLUMN `embeddingProviderId` VARCHAR(191) NULL,
  ADD COLUMN `responseMode` ENUM('AUTO', 'DRAFT') NOT NULL DEFAULT 'AUTO',
  ADD COLUMN `providerModels` JSON NULL,
  ADD COLUMN `handoverConfidenceThreshold` DOUBLE NOT NULL DEFAULT 0.45;

CREATE INDEX `AIConfiguration_fallbackProviderId_idx`
  ON `AIConfiguration`(`fallbackProviderId`);
CREATE INDEX `AIConfiguration_embeddingProviderId_idx`
  ON `AIConfiguration`(`embeddingProviderId`);

-- Phase 3 pipeline events. `ConversationEventType` in the Phase 1 schema had
-- no lead-update, handover or AI-failure members; these are real state changes
-- the engine must audit rather than hide in free-text payloads.
ALTER TABLE `ConversationEvent`
  MODIFY `type` ENUM(
    'CREATED', 'MESSAGE_RECEIVED', 'AI_REPLIED', 'TAKEOVER_REQUESTED',
    'TAKEN_OVER', 'RELEASED_TO_AI', 'ASSIGNED', 'UNASSIGNED', 'STATUS_CHANGED',
    'LEAD_CREATED', 'LEAD_UPDATED', 'LEAD_QUALIFIED', 'HANDOVER_REQUESTED',
    'AI_ERROR', 'NOTE_ADDED'
  ) NOT NULL;

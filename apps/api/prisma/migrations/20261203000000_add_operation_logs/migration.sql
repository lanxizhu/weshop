-- CreateTable
CREATE TABLE `operation_logs` (
  `id` CHAR(36) NOT NULL,
  `actor_type` VARCHAR(16) NOT NULL,
  `actor_id` BIGINT NULL,
  `actor_name` VARCHAR(255) NOT NULL DEFAULT '',
  `module` VARCHAR(32) NOT NULL,
  `action` VARCHAR(64) NOT NULL,
  `target_type` VARCHAR(32) NULL,
  `target_id` VARCHAR(255) NULL,
  `target_name` VARCHAR(255) NOT NULL DEFAULT '',
  `result` VARCHAR(16) NOT NULL,
  `request_id` CHAR(36) NULL,
  `http_method` VARCHAR(10) NULL,
  `route` VARCHAR(255) NULL,
  `error_code` VARCHAR(64) NOT NULL DEFAULT '',
  `error_message` VARCHAR(500) NOT NULL DEFAULT '',
  `changes` JSON NULL,
  `metadata` JSON NULL,
  `ip` VARCHAR(45) NULL,
  `user_agent` VARCHAR(512) NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `idx_operation_logs_created` ON `operation_logs`(`created_at` DESC, `id` DESC);
CREATE INDEX `idx_operation_logs_actor` ON `operation_logs`(`actor_type`, `actor_id`, `created_at` DESC, `id` DESC);
CREATE INDEX `idx_operation_logs_action` ON `operation_logs`(`module`, `action`, `created_at` DESC, `id` DESC);
CREATE INDEX `idx_operation_logs_target` ON `operation_logs`(`target_type`, `target_id`, `created_at` DESC, `id` DESC);
CREATE INDEX `idx_operation_logs_request` ON `operation_logs`(`request_id`);

-- AlterTable
ALTER TABLE `stock_logs` ADD COLUMN `operation_id` CHAR(36) NULL;
CREATE INDEX `idx_stock_logs_operation` ON `stock_logs`(`operation_id`);

ALTER TABLE `operation_logs`
  ADD CHECK (`actor_type` IN ('admin', 'user', 'system', 'anonymous')),
  ADD CHECK (`result` IN ('success', 'failure', 'partial'));

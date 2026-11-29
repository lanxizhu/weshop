-- AlterTable
ALTER TABLE `shipments`
  ADD COLUMN `track_state` VARCHAR(20) NOT NULL DEFAULT '',
  ADD COLUMN `track_queried_at` DATETIME(0) NULL,
  ADD COLUMN `track_synced_at` DATETIME(0) NULL,
  ADD COLUMN `track_error` VARCHAR(500) NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE `shipment_tracks` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `shipment_id` BIGINT NOT NULL,
    `time` VARCHAR(50) NOT NULL DEFAULT '',
    `ftime` VARCHAR(50) NOT NULL DEFAULT '',
    `context` TEXT NOT NULL,
    `status` VARCHAR(100) NOT NULL DEFAULT '',
    `status_code` VARCHAR(20) NOT NULL DEFAULT '',
    `location` VARCHAR(500) NOT NULL DEFAULT '',
    `sort_order` INTEGER NOT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_shipment_tracks_order`(`shipment_id`, `sort_order`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shipping_integrations` (
    `provider` VARCHAR(50) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `cache_seconds` INTEGER NOT NULL DEFAULT 1800,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`provider`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `shipment_tracks` ADD CONSTRAINT `fk_shipment_tracks_shipment` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `shipping_integrations`
  ADD CHECK (`cache_seconds` >= 1800),
  ADD CHECK (`cache_seconds` <= 86400);

-- AlterTable
ALTER TABLE `admins`
  ADD COLUMN `nick_name` VARCHAR(24) NOT NULL DEFAULT '',
  ADD COLUMN `avatar_url` TEXT NOT NULL,
  ADD INDEX `idx_admins_avatar_url`(`avatar_url`(255));

-- 已有账号默认使用登录名作为显示昵称
UPDATE `admins` SET `nick_name` = `username` WHERE `nick_name` = '';

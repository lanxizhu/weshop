-- AlterTable
ALTER TABLE `admins`
  ADD COLUMN `status` VARCHAR(20) NOT NULL DEFAULT 'normal',
  ADD COLUMN `is_super_admin` BOOLEAN NOT NULL DEFAULT false;

-- 已有库优先提升 admin；自定义初始用户名时提升最早创建的账号
UPDATE `admins`
SET `is_super_admin` = true
WHERE `id` = (
  SELECT `id` FROM (
    SELECT `id` FROM `admins` ORDER BY (`username` = 'admin') DESC, `id` ASC LIMIT 1
  ) AS `primary_admin`
);

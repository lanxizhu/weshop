/*
 Navicat Premium Dump SQL

 Source Server         : weshop
 Source Server Type    : SQLite
 Source Server Version : 3045000 (3.45.0)
 Source Schema         : main

 Target Server Type    : SQLite
 Target Server Version : 3045000 (3.45.0)
 File Encoding         : 65001

 Date: 24/11/2026 16:28:30
*/

PRAGMA foreign_keys = false;

-- ----------------------------
-- Table structure for addresses
-- ----------------------------
DROP TABLE IF EXISTS "addresses";
CREATE TABLE addresses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver TEXT NOT NULL,
    phone TEXT NOT NULL,
    province TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    district TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

-- ----------------------------
-- Records of addresses
-- ----------------------------
BEGIN;
INSERT INTO "addresses" ("id", "user_id", "receiver", "phone", "province", "city", "district", "detail", "is_default", "created_at", "updated_at") VALUES (1, 1, '测试收件人', '13800001111', '上海市', '上海市', '浦东新区', '世纪大道 1 号', 1, '2026-10-20 16:20:13', '2026-10-20 16:20:13');
INSERT INTO "addresses" ("id", "user_id", "receiver", "phone", "province", "city", "district", "detail", "is_default", "created_at", "updated_at") VALUES (2, 2, '张三', '13800138000', '广东省', '深圳市', '南山区', '科技园 1 号', 1, '2026-10-20 17:35:37', '2026-10-20 17:35:37');
INSERT INTO "addresses" ("id", "user_id", "receiver", "phone", "province", "city", "district", "detail", "is_default", "created_at", "updated_at") VALUES (28, 8, 'AAA王总', '15233794177', '广东省', '广州市', '天河区', '棠东', 1, '2026-10-21 11:08:29', '2026-10-21 11:08:29');
COMMIT;

-- ----------------------------
-- Table structure for admins
-- ----------------------------
DROP TABLE IF EXISTS "admins";
CREATE TABLE admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  , token_version INTEGER NOT NULL DEFAULT 0);

-- ----------------------------
-- Records of admins
-- ----------------------------
BEGIN;
INSERT INTO "admins" ("id", "username", "password_hash", "created_at", "updated_at", "token_version") VALUES (1, 'admin', 'scrypt:1xC6Q7iFtmZFAZHMsc-LsA:HcC3M_o6vylJHUbl3u8tS3CE6ToKOWrE4tJG358AZMxFtvs202S8tP66st0EvWTPXoYKZBfk2DXtlzlor2VHDQ', '2026-10-20 19:27:58', '2026-10-20 19:27:58', 0);
COMMIT;

-- ----------------------------
-- Table structure for cart_items
-- ----------------------------
DROP TABLE IF EXISTS "cart_items";
CREATE TABLE "cart_items" (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        sku_id INTEGER NOT NULL REFERENCES product_skus(id) ON DELETE CASCADE,
        quantity INTEGER NOT NULL CHECK(quantity > 0),
        created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        UNIQUE(user_id, sku_id)
      );

-- ----------------------------
-- Records of cart_items
-- ----------------------------
BEGIN;
COMMIT;

-- ----------------------------
-- Table structure for categories
-- ----------------------------
DROP TABLE IF EXISTS "categories";
CREATE TABLE categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  , sort_order INTEGER NOT NULL DEFAULT 0);

-- ----------------------------
-- Records of categories
-- ----------------------------
BEGIN;
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (1, '数码配件', '2026-10-13 21:14:45', 7);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (2, '家用电器', '2026-10-13 21:14:45', 6);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (3, '智能穿戴', '2026-10-13 21:14:45', 8);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (4, '生活日用', '2026-10-13 21:14:45', 9);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (5, '运动户外', '2026-10-13 21:14:45', 10);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (34, '食品饮料', '2026-10-21 11:21:52', 5);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (35, '美妆个护', '2026-10-21 11:21:52', 4);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (36, '母婴用品', '2026-10-21 11:21:52', 3);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (37, '图书文创', '2026-10-21 11:21:52', 2);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (38, '家居家装', '2026-10-21 11:21:52', 1);
INSERT INTO "categories" ("id", "name", "created_at", "sort_order") VALUES (39, '宠物用品', '2026-10-21 11:21:52', 0);
COMMIT;

-- ----------------------------
-- Table structure for order_items
-- ----------------------------
DROP TABLE IF EXISTS "order_items";
CREATE TABLE order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    product_image TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL CHECK(price >= 0),
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  , sku_id INTEGER NOT NULL DEFAULT 0, sku_name TEXT NOT NULL DEFAULT '');

-- ----------------------------
-- Records of order_items
-- ----------------------------
BEGIN;
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (1, 1, 1, '无线降噪耳机 Pro', '', 1299.0, 1, '2026-10-20 16:20:13', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (2, 2, 2, '机械键盘 87 键', '', 499.0, 2, '2026-10-20 16:20:13', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (3, 3, 1, '无线降噪耳机 Pro', '', 1299.0, 2, '2026-10-20 17:35:52', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (4, 4, 23, '下单测试', '', 10.0, 3, '2026-10-20 17:38:46', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (5, 5, 24, '取消测试', '', 5.0, 2, '2026-10-20 17:38:46', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (6, 6, 31, '下单测试', '', 10.0, 3, '2026-10-20 17:38:55', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (7, 7, 32, '取消测试', '', 5.0, 2, '2026-10-20 17:38:55', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (8, 8, 39, '下单测试', '', 10.0, 3, '2026-10-20 17:54:58', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (9, 9, 40, '取消测试', '', 5.0, 2, '2026-10-20 17:54:58', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (10, 10, 47, '下单测试', '', 10.0, 3, '2026-10-20 17:55:04', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (11, 11, 48, '取消测试', '', 5.0, 2, '2026-10-20 17:55:04', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (12, 12, 55, '下单测试', '', 10.0, 3, '2026-10-20 19:41:29', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (13, 13, 56, '取消测试', '', 5.0, 2, '2026-10-20 19:41:29', 0, '');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (14, 14, 1, '无线降噪耳机 Pro', '', 1299.0, 2, '2026-10-21 09:23:31', 1, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (15, 15, 2, '机械键盘 87 键', '', 499.0, 1, '2026-10-21 09:23:57', 2, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (16, 16, 72, '下单测试', '', 10.0, 3, '2026-10-21 09:53:39', 21, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (17, 17, 73, '取消测试', '', 5.0, 2, '2026-10-21 09:53:39', 22, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (18, 18, 81, '下单测试', '', 10.0, 3, '2026-10-21 09:56:21', 32, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (19, 19, 82, '取消测试', '', 5.0, 2, '2026-10-21 09:56:21', 33, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (20, 20, 90, '下单测试', '', 10.0, 3, '2026-10-21 09:56:30', 43, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (21, 21, 91, '取消测试', '', 5.0, 2, '2026-10-21 09:56:30', 44, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (22, 22, 3, '便携咖啡机', '', 899.0, 1, '2026-10-21 11:08:43', 3, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (23, 23, 121, '下单测试', '', 10.0, 3, '2026-10-21 11:24:14', 102, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (24, 24, 122, '取消测试', '', 5.0, 2, '2026-10-21 11:24:14', 103, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (25, 25, 130, '下单测试', '', 10.0, 3, '2026-10-21 11:24:29', 113, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (26, 26, 131, '取消测试', '', 5.0, 2, '2026-10-21 11:24:29', 114, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (27, 27, 139, '下单测试', '', 10.0, 3, '2026-10-21 11:28:20', 124, '默认规格');
INSERT INTO "order_items" ("id", "order_id", "product_id", "product_name", "product_image", "price", "quantity", "created_at", "sku_id", "sku_name") VALUES (28, 28, 140, '取消测试', '', 5.0, 2, '2026-10-21 11:28:20', 125, '默认规格');
COMMIT;

-- ----------------------------
-- Table structure for orders
-- ----------------------------
DROP TABLE IF EXISTS "orders";
CREATE TABLE orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','shipped','completed','cancelled')),
    total_amount REAL NOT NULL DEFAULT 0 CHECK(total_amount >= 0),
    receiver TEXT NOT NULL,
    phone TEXT NOT NULL,
    province TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    district TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL,
    remark TEXT NOT NULL DEFAULT '',
    paid_at TEXT,
    shipped_at TEXT,
    completed_at TEXT,
    cancelled_at TEXT,
    cancel_reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

-- ----------------------------
-- Records of orders
-- ----------------------------
BEGIN;
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (1, 'WS20261020162013627360', 1, 'cancelled', 1299.0, '测试收件人', '13800001111', '上海市', '上海市', '浦东新区', '世纪大道 1 号', 'E2E 测试订单', NULL, NULL, NULL, '2026-10-20 16:23:42', '商家取消', '2026-10-20 16:20:13', '2026-10-20 16:23:42');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (2, 'WS20261020162013593802', 1, 'shipped', 998.0, '测试收件人', '13800001111', '上海市', '上海市', '浦东新区', '世纪大道 1 号', '', '2026-10-20 16:20:13', '2026-10-20 16:21:55', NULL, NULL, '', '2026-10-20 16:20:13', '2026-10-20 16:21:55');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (3, 'WS20261020173552933298', 2, 'paid', 2598.0, '张三', '13800138000', '广东省', '深圳市', '南山区', '科技园 1 号', '冒烟单', '2026-10-20 17:35:52', NULL, NULL, NULL, '', '2026-10-20 17:35:52', '2026-10-20 17:35:52');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (4, 'WS20261020173846529079', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-20 17:38:46', '2026-10-20 17:38:46', '2026-10-20 17:38:46', NULL, '', '2026-10-20 17:38:46', '2026-10-20 17:38:46');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (5, 'WS20261020173846120107', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-20 17:38:46', '用户取消', '2026-10-20 17:38:46', '2026-10-20 17:38:46');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (6, 'WS20261020173855552805', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-20 17:38:55', '2026-10-20 17:38:55', '2026-10-20 17:38:55', NULL, '', '2026-10-20 17:38:55', '2026-10-20 17:38:55');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (7, 'WS20261020173855094336', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-20 17:38:55', '用户取消', '2026-10-20 17:38:55', '2026-10-20 17:38:55');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (8, 'WS20261020175458243504', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-20 17:54:58', '2026-10-20 17:54:58', '2026-10-20 17:54:58', NULL, '', '2026-10-20 17:54:58', '2026-10-20 17:54:58');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (9, 'WS20261020175458606368', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-20 17:54:58', '用户取消', '2026-10-20 17:54:58', '2026-10-20 17:54:58');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (10, 'WS20261020175504332854', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-20 17:55:04', '2026-10-20 17:55:04', '2026-10-20 17:55:04', NULL, '', '2026-10-20 17:55:04', '2026-10-20 17:55:04');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (11, 'WS20261020175504644957', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-20 17:55:04', '用户取消', '2026-10-20 17:55:04', '2026-10-20 17:55:04');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (12, 'WS20261020194129921224', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-20 19:41:29', '2026-10-20 19:41:29', '2026-10-20 19:41:29', NULL, '', '2026-10-20 19:41:29', '2026-10-20 19:41:29');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (13, 'WS20261020194129554759', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-20 19:41:29', '用户取消', '2026-10-20 19:41:29', '2026-10-20 19:41:29');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (14, 'WS20261021092331188928', 2, 'cancelled', 2598.0, '张三', '13800138000', '浙江省', '杭州市', '西湖区', '测试路 1 号', '冒烟测试', NULL, NULL, NULL, '2026-10-21 09:23:31', '不想要了', '2026-10-21 09:23:31', '2026-10-21 09:23:31');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (15, 'WS20261021092357693558', 2, 'cancelled', 499.0, '张三', '13800138000', '浙江省', '杭州市', '西湖区', '测试路 1 号', '', NULL, NULL, NULL, '2026-10-21 09:23:57', '用户取消', '2026-10-21 09:23:57', '2026-10-21 09:23:57');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (16, 'WS20261021095339838967', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-21 09:53:39', '2026-10-21 09:53:39', '2026-10-21 09:53:39', NULL, '', '2026-10-21 09:53:39', '2026-10-21 09:53:39');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (17, 'WS20261021095339427864', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-21 09:53:39', '用户取消', '2026-10-21 09:53:39', '2026-10-21 09:53:39');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (18, 'WS20261021095621031561', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-21 09:56:21', '2026-10-21 09:56:21', '2026-10-21 09:56:21', NULL, '', '2026-10-21 09:56:21', '2026-10-21 09:56:21');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (19, 'WS20261021095621476792', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-21 09:56:21', '用户取消', '2026-10-21 09:56:21', '2026-10-21 09:56:21');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (20, 'WS20261021095630520580', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-21 09:56:30', '2026-10-21 09:56:30', '2026-10-21 09:56:30', NULL, '', '2026-10-21 09:56:30', '2026-10-21 09:56:30');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (21, 'WS20261021095630716999', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-21 09:56:30', '用户取消', '2026-10-21 09:56:30', '2026-10-21 09:56:30');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (22, 'WS20261021110843383889', 8, 'paid', 899.0, 'AAA王总', '15233794177', '广东省', '广州市', '天河区', '棠东', '', '2026-10-21 11:08:45', NULL, NULL, NULL, '', '2026-10-21 11:08:43', '2026-10-21 11:08:45');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (23, 'WS20261021112414989838', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-21 11:24:14', '2026-10-21 11:24:14', '2026-10-21 11:24:14', NULL, '', '2026-10-21 11:24:14', '2026-10-21 11:24:14');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (24, 'WS20261021112414995750', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-21 11:24:14', '用户取消', '2026-10-21 11:24:14', '2026-10-21 11:24:14');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (25, 'WS20261021112429694584', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-21 11:24:29', '2026-10-21 11:24:29', '2026-10-21 11:24:29', NULL, '', '2026-10-21 11:24:29', '2026-10-21 11:24:29');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (26, 'WS20261021112429396020', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-21 11:24:29', '用户取消', '2026-10-21 11:24:29', '2026-10-21 11:24:29');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (27, 'WS20261021112820768430', 4, 'completed', 30.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '尽快发货', '2026-10-21 11:28:20', '2026-10-21 11:28:20', '2026-10-21 11:28:20', NULL, '', '2026-10-21 11:28:20', '2026-10-21 11:28:20');
INSERT INTO "orders" ("id", "order_no", "user_id", "status", "total_amount", "receiver", "phone", "province", "city", "district", "detail", "remark", "paid_at", "shipped_at", "completed_at", "cancelled_at", "cancel_reason", "created_at", "updated_at") VALUES (28, 'WS20261021112820865501', 4, 'cancelled', 10.0, '王五', '13700137000', '浙江省', '杭州市', '西湖区', '文三路 100 号', '', NULL, NULL, NULL, '2026-10-21 11:28:20', '用户取消', '2026-10-21 11:28:20', '2026-10-21 11:28:20');
COMMIT;

-- ----------------------------
-- Table structure for product_images
-- ----------------------------
DROP TABLE IF EXISTS "product_images";
CREATE TABLE product_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

-- ----------------------------
-- Records of product_images
-- ----------------------------
BEGIN;
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (5, 5, '/uploads/1791898098410-pwe6io.jpg', 0, '2026-10-14 09:21:39');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (16, 93, 'https://picsum.photos/seed/weshop-mouse-m3-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (17, 93, 'https://picsum.photos/seed/weshop-mouse-m3-2/600/600', 1, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (18, 94, 'https://picsum.photos/seed/weshop-charger-c-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (19, 95, 'https://picsum.photos/seed/weshop-phone-stand-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (20, 96, 'https://picsum.photos/seed/weshop-air-fryer-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (21, 96, 'https://picsum.photos/seed/weshop-air-fryer-2/600/600', 1, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (22, 97, 'https://picsum.photos/seed/weshop-humidifier-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (23, 98, 'https://picsum.photos/seed/weshop-kettle-cup-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (24, 99, 'https://picsum.photos/seed/weshop-watch-gt5-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (25, 99, 'https://picsum.photos/seed/weshop-watch-gt5-2/600/600', 1, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (26, 100, 'https://picsum.photos/seed/weshop-buds-air-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (27, 101, 'https://picsum.photos/seed/weshop-coffee-beans-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (28, 101, 'https://picsum.photos/seed/weshop-coffee-beans-2/600/600', 1, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (29, 102, 'https://picsum.photos/seed/weshop-cold-brew-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (30, 103, 'https://picsum.photos/seed/weshop-daily-nuts-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (31, 104, 'https://picsum.photos/seed/weshop-cleanser-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (32, 105, 'https://picsum.photos/seed/weshop-cream-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (33, 106, 'https://picsum.photos/seed/weshop-baby-wipes-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (34, 107, 'https://picsum.photos/seed/weshop-kids-cup-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (35, 107, 'https://picsum.photos/seed/weshop-kids-cup-2/600/600', 1, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (36, 108, 'https://picsum.photos/seed/weshop-planner-a5-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (37, 109, 'https://picsum.photos/seed/weshop-pen-set-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (38, 110, 'https://picsum.photos/seed/weshop-bedding-set-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (39, 110, 'https://picsum.photos/seed/weshop-bedding-set-2/600/600', 1, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (40, 111, 'https://picsum.photos/seed/weshop-candle-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (41, 112, 'https://picsum.photos/seed/weshop-jump-rope-1/600/600', 0, '2026-10-21 11:21:52');
INSERT INTO "product_images" ("id", "product_id", "url", "sort_order", "created_at") VALUES (42, 113, 'https://picsum.photos/seed/weshop-cat-food-1/600/600', 0, '2026-10-21 11:21:52');
COMMIT;

-- ----------------------------
-- Table structure for product_skus
-- ----------------------------
DROP TABLE IF EXISTS "product_skus";
CREATE TABLE product_skus (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    price REAL NOT NULL DEFAULT 0 CHECK(price >= 0),
    stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
    image TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

-- ----------------------------
-- Records of product_skus
-- ----------------------------
BEGIN;
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (1, 1, '深空灰', 1299.0, 84, '', 0, '2026-10-21 09:13:25', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (2, 2, '红轴', 499.0, 118, '', 0, '2026-10-21 09:13:25', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (3, 3, '默认规格', 899.0, 33, '', 0, '2026-10-21 09:13:25', '2026-10-21 11:08:43');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (4, 4, '默认规格', 349.0, 1, '', 0, '2026-10-21 09:13:25', '2026-10-21 09:13:25');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (5, 5, '500ml 标准款', 129.0, 260, '/uploads/1791898098410-pwe6io.jpg', 0, '2026-10-21 09:13:25', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (6, 6, '默认规格', 159.0, 75, '', 0, '2026-10-21 09:13:25', '2026-10-21 09:13:25');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (7, 7, '默认规格', 199.0, 41, '', 0, '2026-10-21 09:13:25', '2026-10-21 09:13:25');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (8, 8, '默认规格', 259.0, 58, '', 0, '2026-10-21 09:13:25', '2026-10-21 09:13:25');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (47, 93, '静音版', 99.0, 150, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (48, 93, '蓝牙双模版', 129.0, 86, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (49, 94, '65W 单口', 79.0, 200, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (50, 94, '100W 双口', 129.0, 120, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (51, 95, '标准款', 29.9, 500, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (52, 96, '米白', 299.0, 45, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (53, 96, '曜石黑', 299.0, 38, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (54, 97, '标准款', 159.0, 0, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (55, 98, '300ml', 99.0, 80, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (56, 98, '500ml', 129.0, 66, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (57, 98, '700ml', 159.0, 0, '', 2, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (58, 99, '42mm 氟橡胶表带', 899.0, 25, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (59, 99, '46mm 米兰尼斯表带', 1099.0, 18, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (60, 99, '46mm 钛合金', 1499.0, 9, '', 2, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (61, 100, '标准版', 199.0, 130, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (62, 100, '降噪版', 299.0, 95, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (63, 101, '中度烘焙', 68.0, 210, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (64, 101, '深度烘焙', 68.0, 180, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (65, 101, '浅度烘焙', 72.0, 96, '', 2, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (66, 102, '标准装', 45.0, 300, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (67, 103, '原味', 89.0, 140, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (68, 103, '酸奶味', 95.0, 88, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (69, 104, '100g', 59.0, 220, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (70, 104, '150g', 79.0, 160, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (71, 105, '标准装', 139.0, 74, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (72, 106, '标准装', 39.9, 320, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (73, 107, '恐龙款', 89.0, 54, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (74, 107, '独角兽款', 89.0, 47, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (75, 108, '方格内页', 25.0, 190, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (76, 108, '空白内页', 25.0, 150, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (77, 108, '周计划内页', 29.0, 120, '', 2, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (78, 109, '标准装', 129.0, 40, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (79, 110, '雾灰', 269.0, 33, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (80, 110, '奶白', 269.0, 28, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (81, 110, '雾蓝', 279.0, 21, '', 2, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (82, 111, '鼠尾草海盐', 69.0, 88, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (83, 111, '无花果', 69.0, 76, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (84, 112, '标准款', 35.0, 210, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (85, 113, '鸡肉味', 119.0, 95, '', 0, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (86, 113, '鱼肉味', 119.0, 82, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (87, 1, '皓月白', 1299.0, 40, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (88, 1, '曜岩黑', 1329.0, 22, '', 2, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (89, 2, '茶轴', 499.0, 60, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (90, 2, '青轴', 489.0, 45, '', 2, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (91, 5, '350ml 便携款', 109.0, 120, '', 1, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "product_skus" ("id", "product_id", "name", "price", "stock", "image", "sort_order", "created_at", "updated_at") VALUES (92, 5, '750ml 大容量', 149.0, 90, '', 2, '2026-10-21 11:21:52', '2026-10-21 11:21:52');
COMMIT;

-- ----------------------------
-- Table structure for products
-- ----------------------------
DROP TABLE IF EXISTS "products";
CREATE TABLE products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL DEFAULT 0 CHECK(price >= 0),
    stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'on' CHECK(status IN ('on','off')),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

-- ----------------------------
-- Records of products
-- ----------------------------
BEGIN;
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (1, '无线降噪耳机 Pro', '数码配件', 1299.0, 146, '主动降噪 45dB，续航 40 小时，支持双设备连接。', 'on', '2026-10-13 20:58:22', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (2, '机械键盘 87 键', '数码配件', 489.0, 223, 'Gasket 结构，全键热插拔，PBT 键帽。', 'on', '2026-10-13 20:58:22', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (3, '便携咖啡机', '家用电器', 899.0, 33, '意式浓缩 19Bar 萃取，办公室与户外两用。', 'on', '2026-10-13 20:58:22', '2026-10-21 11:08:43');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (4, '智能手环 9', '智能穿戴', 349.0, 1, '血氧 / 心率 / 睡眠监测，14 天长续航。（库存补货中）', 'off', '2026-10-13 20:58:22', '2026-10-15 15:43:21');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (5, '不锈钢保温杯 500ml', '运动户外', 109.0, 470, '316 不锈钢内胆，24 小时保温。', 'on', '2026-10-13 20:58:22', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (6, '瑜伽垫加厚 8mm', '运动户外', 159.0, 75, 'TPE 环保材质，防滑纹路，附背带。', 'on', '2026-10-13 20:58:22', '2026-10-13 20:58:22');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (7, '桌面氛围灯', '生活日用', 199.0, 41, 'RGB 全彩，APP 控制，声控律动模式。', 'on', '2026-10-13 20:58:22', '2026-10-13 21:01:15');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (8, '蓝牙音箱 Mini', '数码配件', 259.0, 58, 'IPX7 防水，20 小时续航，TWS 互联。', 'on', '2026-10-13 20:58:22', '2026-10-13 21:01:14');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (93, '无线鼠标 M3', '数码配件', 99.0, 236, '2.4G/蓝牙双模，静音微动，人体工学握感。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (94, 'Type-C 快充套装', '数码配件', 79.0, 320, '氮化镓方案，含 1.5m C-C 数据线。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (95, '手机支架', '数码配件', 29.9, 500, '铝合金折叠支架，桌面床头两用。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (96, '空气炸锅 4.5L', '家用电器', 299.0, 83, '360° 热风循环，免翻面，低脂无油烹饪。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (97, '加湿器 3L', '家用电器', 159.0, 0, '上加水设计，恒湿模式，26dB 轻音。（补货中）', 'off', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (98, '电热水杯', '家用电器', 99.0, 146, '便携式烧水杯，45℃/85℃/100℃ 三档调温。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (99, '运动手表 GT5', '智能穿戴', 899.0, 52, '双频 GPS，150+ 运动模式，两周续航。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (100, '真无线耳机 Air', '智能穿戴', 199.0, 225, '半入耳舒适佩戴，通话降噪，28 小时续航。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (101, '精品咖啡豆 500g', '食品饮料', 68.0, 486, '埃塞俄比亚 耶加雪菲 G1，下单后新鲜烘焙。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (102, '冷萃咖啡液 10 条装', '食品饮料', 45.0, 300, '0 糖 0 脂，冷水即溶，独立条装。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (103, '每日坚果 30 包', '食品饮料', 89.0, 228, '6 种坚果果干科学配比，独立小包。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (104, '氨基酸洁面乳', '美妆个护', 59.0, 380, '温和氨基酸表活，洗后不紧绷，敏感肌适用。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (105, '保湿面霜 50g', '美妆个护', 139.0, 74, '神经酰胺 + 角鲨烷，48 小时长效保湿。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (106, '婴儿湿巾 80抽×5包', '母婴用品', 39.9, 320, 'EDI 纯化水，加厚无纺布，手口可用。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (107, '儿童保温吸管杯', '母婴用品', 89.0, 101, '316 不锈钢，一杯双盖，防漏防呛。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (108, '手账本 A5', '图书文创', 25.0, 460, '100g 米色道林纸，180° 平摊书写。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (109, '钢笔礼盒', '图书文创', 129.0, 40, '铱金笔尖，含墨囊与礼盒包装。（暂时下架）', 'off', '2026-10-21 11:21:52', '2026-11-05 09:32:18');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (110, '全棉四件套 1.8m 床', '家居家装', 269.0, 82, '100 支长绒棉，A 类母婴级面料。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (111, '香薰蜡烛 200g', '家居家装', 69.0, 164, '天然大豆蜡，约 45 小时燃烧时长。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (112, '轴承竞速跳绳', '运动户外', 35.0, 210, '双轴承顺滑不绕绳，绳长可调。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
INSERT INTO "products" ("id", "name", "category", "price", "stock", "description", "status", "created_at", "updated_at") VALUES (113, '全价猫粮 1.5kg', '宠物用品', 119.0, 177, '86% 动物原料，无谷低敏配方。', 'on', '2026-10-21 11:21:52', '2026-10-21 11:21:52');
COMMIT;

-- ----------------------------
-- Table structure for stock_logs
-- ----------------------------
DROP TABLE IF EXISTS "stock_logs";
CREATE TABLE stock_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    sku_id INTEGER NOT NULL DEFAULT 0,
    sku_name TEXT NOT NULL DEFAULT '',
    delta INTEGER NOT NULL,
    stock_after INTEGER NOT NULL,
    reason TEXT NOT NULL CHECK(reason IN ('init','order','cancel','adjust')),
    ref TEXT NOT NULL DEFAULT '',
    operator TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

-- ----------------------------
-- Records of stock_logs
-- ----------------------------
BEGIN;
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (1, 1, 1, '默认规格', -2, 82, 'order', 'WS20261021092331188928', 'user:2', '2026-10-21 09:23:31');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (2, 1, 1, '默认规格', 2, 84, 'cancel', 'WS20261021092331188928', 'user:2', '2026-10-21 09:23:31');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (3, 2, 2, '默认规格', -1, 117, 'order', 'WS20261021092357693558', 'user:2', '2026-10-21 09:23:57');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (4, 2, 2, '默认规格', 1, 118, 'cancel', 'WS20261021092357693558', 'user:2', '2026-10-21 09:23:57');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (5, 63, 9, '红色', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:24:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (6, 63, 10, '蓝色', 3, 3, 'init', '', 'admin:1', '2026-10-21 09:24:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (7, 63, 9, '红色', -2, 3, 'adjust', '', 'admin:1', '2026-10-21 09:24:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (8, 64, 11, '规格A', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:25:13');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (9, 2, 2, '默认规格', 1, 119, 'adjust', '', 'admin:1', '2026-10-21 09:42:41');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (10, 2, 2, '默认规格', -1, 118, 'adjust', '', 'admin:1', '2026-10-21 09:42:41');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (11, 65, 12, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (12, 66, 14, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (13, 66, 14, '默认规格', 5, 10, 'adjust', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (14, 68, 16, '红色', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (15, 68, 17, '蓝色', 7, 7, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (16, 68, 16, '红色', 3, 8, 'adjust', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (17, 69, 18, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (18, 70, 19, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (19, 71, 20, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (20, 72, 21, '默认规格', 3, 3, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (21, 72, 21, '默认规格', -3, 0, 'order', 'WS20261021095339838967', 'user:4', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (22, 73, 22, '默认规格', 2, 2, 'init', '', 'admin:1', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (23, 73, 22, '默认规格', -2, 0, 'order', 'WS20261021095339427864', 'user:4', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (24, 73, 22, '默认规格', 2, 2, 'cancel', 'WS20261021095339427864', 'user:4', '2026-10-21 09:53:39');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (25, 74, 23, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (26, 75, 25, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (27, 75, 25, '默认规格', 5, 10, 'adjust', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (28, 77, 27, '红色', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (29, 77, 28, '蓝色', 7, 7, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (30, 77, 27, '红色', 3, 8, 'adjust', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (31, 78, 29, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (32, 79, 30, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (33, 80, 31, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (34, 81, 32, '默认规格', 3, 3, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (35, 81, 32, '默认规格', -3, 0, 'order', 'WS20261021095621031561', 'user:4', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (36, 82, 33, '默认规格', 2, 2, 'init', '', 'admin:1', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (37, 82, 33, '默认规格', -2, 0, 'order', 'WS20261021095621476792', 'user:4', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (38, 82, 33, '默认规格', 2, 2, 'cancel', 'WS20261021095621476792', 'user:4', '2026-10-21 09:56:21');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (39, 83, 34, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:56:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (40, 84, 36, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (41, 84, 36, '默认规格', 5, 10, 'adjust', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (42, 86, 38, '红色', 5, 5, 'init', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (43, 86, 39, '蓝色', 7, 7, 'init', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (44, 86, 38, '红色', 3, 8, 'adjust', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (45, 87, 40, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (46, 88, 41, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (47, 89, 42, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (48, 90, 43, '默认规格', 3, 3, 'init', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (49, 90, 43, '默认规格', -3, 0, 'order', 'WS20261021095630520580', 'user:4', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (50, 91, 44, '默认规格', 2, 2, 'init', '', 'admin:1', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (51, 91, 44, '默认规格', -2, 0, 'order', 'WS20261021095630716999', 'user:4', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (52, 91, 44, '默认规格', 2, 2, 'cancel', 'WS20261021095630716999', 'user:4', '2026-10-21 09:56:30');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (53, 92, 45, '标准版', 5, 5, 'init', '', 'admin:1', '2026-10-21 10:05:35');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (54, 92, 46, '豪华版', 3, 3, 'init', '', 'admin:1', '2026-10-21 10:05:35');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (55, 3, 3, '默认规格', -1, 33, 'order', 'WS20261021110843383889', 'user:8', '2026-10-21 11:08:43');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (56, 93, 47, '静音版', 150, 150, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (57, 93, 48, '蓝牙双模版', 86, 86, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (58, 94, 49, '65W 单口', 200, 200, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (59, 94, 50, '100W 双口', 120, 120, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (60, 95, 51, '标准款', 500, 500, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (61, 96, 52, '米白', 45, 45, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (62, 96, 53, '曜石黑', 38, 38, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (63, 98, 55, '300ml', 80, 80, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (64, 98, 56, '500ml', 66, 66, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (65, 99, 58, '42mm 氟橡胶表带', 25, 25, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (66, 99, 59, '46mm 米兰尼斯表带', 18, 18, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (67, 99, 60, '46mm 钛合金', 9, 9, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (68, 100, 61, '标准版', 130, 130, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (69, 100, 62, '降噪版', 95, 95, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (70, 101, 63, '中度烘焙', 210, 210, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (71, 101, 64, '深度烘焙', 180, 180, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (72, 101, 65, '浅度烘焙', 96, 96, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (73, 102, 66, '标准装', 300, 300, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (74, 103, 67, '原味', 140, 140, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (75, 103, 68, '酸奶味', 88, 88, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (76, 104, 69, '100g', 220, 220, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (77, 104, 70, '150g', 160, 160, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (78, 105, 71, '标准装', 74, 74, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (79, 106, 72, '标准装', 320, 320, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (80, 107, 73, '恐龙款', 54, 54, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (81, 107, 74, '独角兽款', 47, 47, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (82, 108, 75, '方格内页', 190, 190, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (83, 108, 76, '空白内页', 150, 150, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (84, 108, 77, '周计划内页', 120, 120, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (85, 109, 78, '标准装', 40, 40, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (86, 110, 79, '雾灰', 33, 33, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (87, 110, 80, '奶白', 28, 28, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (88, 110, 81, '雾蓝', 21, 21, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (89, 111, 82, '鼠尾草海盐', 88, 88, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (90, 111, 83, '无花果', 76, 76, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (91, 112, 84, '标准款', 210, 210, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (92, 113, 85, '鸡肉味', 95, 95, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (93, 113, 86, '鱼肉味', 82, 82, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (94, 1, 87, '皓月白', 40, 40, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (95, 1, 88, '曜岩黑', 22, 22, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (96, 2, 89, '茶轴', 60, 60, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (97, 2, 90, '青轴', 45, 45, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (98, 5, 91, '350ml 便携款', 120, 120, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (99, 5, 92, '750ml 大容量', 90, 90, 'init', '演示数据', 'system:seed', '2026-10-21 11:21:52');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (100, 114, 93, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (101, 115, 95, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (102, 115, 95, '默认规格', 5, 10, 'adjust', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (103, 117, 97, '红色', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (104, 117, 98, '蓝色', 7, 7, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (105, 117, 97, '红色', 3, 8, 'adjust', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (106, 118, 99, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (107, 119, 100, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (108, 120, 101, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (109, 121, 102, '默认规格', 3, 3, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (110, 121, 102, '默认规格', -3, 0, 'order', 'WS20261021112414989838', 'user:4', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (111, 122, 103, '默认规格', 2, 2, 'init', '', 'admin:1', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (112, 122, 103, '默认规格', -2, 0, 'order', 'WS20261021112414995750', 'user:4', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (113, 122, 103, '默认规格', 2, 2, 'cancel', 'WS20261021112414995750', 'user:4', '2026-10-21 11:24:14');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (114, 123, 104, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (115, 124, 106, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (116, 124, 106, '默认规格', 5, 10, 'adjust', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (117, 126, 108, '红色', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (118, 126, 109, '蓝色', 7, 7, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (119, 126, 108, '红色', 3, 8, 'adjust', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (120, 127, 110, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (121, 128, 111, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (122, 129, 112, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (123, 130, 113, '默认规格', 3, 3, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (124, 130, 113, '默认规格', -3, 0, 'order', 'WS20261021112429694584', 'user:4', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (125, 131, 114, '默认规格', 2, 2, 'init', '', 'admin:1', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (126, 131, 114, '默认规格', -2, 0, 'order', 'WS20261021112429396020', 'user:4', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (127, 131, 114, '默认规格', 2, 2, 'cancel', 'WS20261021112429396020', 'user:4', '2026-10-21 11:24:29');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (128, 132, 115, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (129, 133, 117, '默认规格', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (130, 133, 117, '默认规格', 5, 10, 'adjust', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (131, 135, 119, '红色', 5, 5, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (132, 135, 120, '蓝色', 7, 7, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (133, 135, 119, '红色', 3, 8, 'adjust', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (134, 136, 121, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (135, 137, 122, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (136, 138, 123, '默认规格', 1, 1, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (137, 139, 124, '默认规格', 3, 3, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (138, 139, 124, '默认规格', -3, 0, 'order', 'WS20261021112820768430', 'user:4', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (139, 140, 125, '默认规格', 2, 2, 'init', '', 'admin:1', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (140, 140, 125, '默认规格', -2, 0, 'order', 'WS20261021112820865501', 'user:4', '2026-10-21 11:28:20');
INSERT INTO "stock_logs" ("id", "product_id", "sku_id", "sku_name", "delta", "stock_after", "reason", "ref", "operator", "created_at") VALUES (141, 140, 125, '默认规格', 2, 2, 'cancel', 'WS20261021112820865501', 'user:4', '2026-10-21 11:28:20');
COMMIT;

-- ----------------------------
-- Table structure for system_setting_defaults
-- ----------------------------
DROP TABLE IF EXISTS "system_setting_defaults";
CREATE TABLE system_setting_defaults (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

-- ----------------------------
-- Records of system_setting_defaults
-- ----------------------------
BEGIN;
COMMIT;

-- ----------------------------
-- Table structure for system_settings
-- ----------------------------
DROP TABLE IF EXISTS "system_settings";
CREATE TABLE system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

-- ----------------------------
-- Records of system_settings
-- ----------------------------
BEGIN;
INSERT INTO "system_settings" ("key", "value", "updated_at") VALUES ('site_name', 'WeShop', '2026-11-24 11:53:34');
INSERT INTO "system_settings" ("key", "value", "updated_at") VALUES ('site_description', '', '2026-11-24 11:53:34');
INSERT INTO "system_settings" ("key", "value", "updated_at") VALUES ('site_logo_url', '', '2026-11-24 11:53:34');
INSERT INTO "system_settings" ("key", "value", "updated_at") VALUES ('site_favicon_url', '', '2026-11-24 11:53:34');
COMMIT;

-- ----------------------------
-- Table structure for users
-- ----------------------------
DROP TABLE IF EXISTS "users";
CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    openid TEXT NOT NULL UNIQUE,
    nick_name TEXT NOT NULL DEFAULT '微信用户',
    avatar_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  , status TEXT NOT NULL DEFAULT 'normal');

-- ----------------------------
-- Records of users
-- ----------------------------
BEGIN;
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (1, 'dev_e2e-admin', '微信用户', '', '2026-10-20 16:20:13', '2026-10-20 16:20:13', 'normal');
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (2, 'dev_smoke1', '冒烟用户', '', '2026-10-20 17:35:37', '2026-10-21 09:23:58', 'normal');
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (3, 'dev_smoke-user-1', '冒烟用户', '', '2026-10-20 17:38:46', '2026-10-21 11:28:20', 'normal');
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (4, 'dev_smoke-user-2', '微信用户', '', '2026-10-20 17:38:46', '2026-10-20 17:38:46', 'normal');
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (5, 'dev_smoke-user-3', '微信用户', '', '2026-10-20 17:38:46', '2026-10-20 17:38:46', 'normal');
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (6, 'dev_smoke-user-ban', '微信用户', '', '2026-10-21 09:53:39', '2026-10-21 11:28:20', 'normal');
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (7, 'dev_0c1O2zFa10edEM0bQ1Ja1eUpm03O2zFk', '微信用户', '', '2026-10-21 11:06:18', '2026-10-21 11:06:18', 'normal');
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (8, 'dev_0c1A6QFa12iuEM08w2Ia14KSCB0A6QFn', '澜汐', '', '2026-10-21 11:06:30', '2026-10-21 11:06:50', 'normal');
INSERT INTO "users" ("id", "openid", "nick_name", "avatar_url", "created_at", "updated_at", "status") VALUES (9, 'dev_the code is a mock one', '微信用户', '', '2026-10-21 21:08:12', '2026-10-21 21:08:12', 'normal');
COMMIT;

-- ----------------------------
-- Auto increment value for addresses
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 37 WHERE name = 'addresses';

-- ----------------------------
-- Indexes structure for table addresses
-- ----------------------------
CREATE INDEX "main"."idx_addresses_user"
ON "addresses" (
  "user_id" ASC
);

-- ----------------------------
-- Auto increment value for admins
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 1 WHERE name = 'admins';

-- ----------------------------
-- Auto increment value for cart_items
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 8 WHERE name = 'cart_items';

-- ----------------------------
-- Indexes structure for table cart_items
-- ----------------------------
CREATE INDEX "main"."idx_cart_items_user"
ON "cart_items" (
  "user_id" ASC
);

-- ----------------------------
-- Auto increment value for categories
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 48 WHERE name = 'categories';

-- ----------------------------
-- Auto increment value for order_items
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 28 WHERE name = 'order_items';

-- ----------------------------
-- Indexes structure for table order_items
-- ----------------------------
CREATE INDEX "main"."idx_order_items_order"
ON "order_items" (
  "order_id" ASC
);
CREATE INDEX "main"."idx_order_items_product_image"
ON "order_items" (
  "product_image" ASC
);

-- ----------------------------
-- Auto increment value for orders
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 28 WHERE name = 'orders';

-- ----------------------------
-- Indexes structure for table orders
-- ----------------------------
CREATE INDEX "main"."idx_orders_status"
ON "orders" (
  "status" ASC
);
CREATE INDEX "main"."idx_orders_status_created"
ON "orders" (
  "status" ASC,
  "created_at" ASC
);
CREATE INDEX "main"."idx_orders_user"
ON "orders" (
  "user_id" ASC
);

-- ----------------------------
-- Auto increment value for product_images
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 45 WHERE name = 'product_images';

-- ----------------------------
-- Indexes structure for table product_images
-- ----------------------------
CREATE INDEX "main"."idx_product_images_product"
ON "product_images" (
  "product_id" ASC
);
CREATE INDEX "main"."idx_product_images_url"
ON "product_images" (
  "url" ASC
);

-- ----------------------------
-- Auto increment value for product_skus
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 125 WHERE name = 'product_skus';

-- ----------------------------
-- Indexes structure for table product_skus
-- ----------------------------
CREATE INDEX "main"."idx_product_skus_image"
ON "product_skus" (
  "image" ASC
);
CREATE INDEX "main"."idx_product_skus_product"
ON "product_skus" (
  "product_id" ASC
);

-- ----------------------------
-- Auto increment value for products
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 140 WHERE name = 'products';

-- ----------------------------
-- Indexes structure for table products
-- ----------------------------
CREATE INDEX "main"."idx_products_category"
ON "products" (
  "category" ASC
);
CREATE INDEX "main"."idx_products_status_updated"
ON "products" (
  "status" ASC,
  "updated_at" DESC,
  "id" DESC
);
CREATE INDEX "main"."idx_products_updated_at"
ON "products" (
  "updated_at" DESC,
  "id" DESC
);

-- ----------------------------
-- Auto increment value for stock_logs
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 141 WHERE name = 'stock_logs';

-- ----------------------------
-- Indexes structure for table stock_logs
-- ----------------------------
CREATE INDEX "main"."idx_stock_logs_product"
ON "stock_logs" (
  "product_id" ASC
);

-- ----------------------------
-- Auto increment value for users
-- ----------------------------
UPDATE "main"."sqlite_sequence" SET seq = 9 WHERE name = 'users';

-- ----------------------------
-- Indexes structure for table users
-- ----------------------------
CREATE INDEX "main"."idx_users_avatar_url"
ON "users" (
  "avatar_url" ASC
);

PRAGMA foreign_keys = true;

CREATE TABLE `board` (
	`id` text PRIMARY KEY,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`seq` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_board_owner_id_user_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `change` (
	`board_id` text NOT NULL,
	`seq` integer NOT NULL,
	`batch` text NOT NULL,
	`visitor_id` text NOT NULL,
	`patches` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `change_pk` PRIMARY KEY(`board_id`, `seq`),
	CONSTRAINT `fk_change_board_id_board_id_fk` FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `email_day` (
	`day` text PRIMARY KEY,
	`sent` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invitation` (
	`id` text PRIMARY KEY,
	`board_id` text NOT NULL,
	`link_id` text NOT NULL,
	`email` text NOT NULL,
	`day` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_invitation_board_id_board_id_fk` FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_invitation_link_id_link_id_fk` FOREIGN KEY (`link_id`) REFERENCES `link`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `item` (
	`board_id` text NOT NULL,
	`id` text NOT NULL,
	`data` text NOT NULL,
	`versions` text NOT NULL,
	`seq` integer NOT NULL,
	CONSTRAINT `item_pk` PRIMARY KEY(`board_id`, `id`),
	CONSTRAINT `fk_item_board_id_board_id_fk` FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `link` (
	`id` text PRIMARY KEY,
	`board_id` text NOT NULL,
	`role` text NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	`off_at` integer,
	CONSTRAINT `fk_link_board_id_board_id_fk` FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `photo` (
	`id` text PRIMARY KEY,
	`board_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`content_type` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_photo_board_id_board_id_fk` FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_photo_owner_id_user_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `visitor` (
	`board_id` text NOT NULL,
	`id` text NOT NULL,
	`secret` text NOT NULL,
	`link_id` text,
	`name` text NOT NULL,
	`ink` text NOT NULL,
	`trail` text DEFAULT '[]' NOT NULL,
	`seen_at` integer NOT NULL,
	CONSTRAINT `visitor_pk` PRIMARY KEY(`board_id`, `id`),
	CONSTRAINT `fk_visitor_board_id_board_id_fk` FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_visitor_link_id_link_id_fk` FOREIGN KEY (`link_id`) REFERENCES `link`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `board_owner_idx` ON `board` (`owner_id`,`updated_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `change_batch_idx` ON `change` (`board_id`,`batch`);--> statement-breakpoint
CREATE INDEX `invitation_board_idx` ON `invitation` (`board_id`,`day`);--> statement-breakpoint
CREATE UNIQUE INDEX `link_token_idx` ON `link` (`token`);--> statement-breakpoint
CREATE INDEX `link_board_idx` ON `link` (`board_id`);--> statement-breakpoint
CREATE INDEX `photo_board_idx` ON `photo` (`board_id`);--> statement-breakpoint
CREATE INDEX `visitor_seen_idx` ON `visitor` (`board_id`,`seen_at`);
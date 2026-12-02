ALTER TABLE `projects` ADD `dev_snapshot_id` text;--> statement-breakpoint
ALTER TABLE `snapshots` ADD `channel` text DEFAULT 'public' NOT NULL;
ALTER TABLE `projects` ADD `kind` text DEFAULT 'project' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `origin_path` text;
ALTER TABLE `ai_tasks` ADD `submission_key` text;--> statement-breakpoint
ALTER TABLE `ai_tasks` ADD `gateway_order` text;--> statement-breakpoint
CREATE UNIQUE INDEX `ai_tasks_submission_key` ON `ai_tasks` (`submission_key`);
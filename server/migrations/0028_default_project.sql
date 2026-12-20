-- Only a workspace-created placeholder can be named from its first question.
ALTER TABLE swartz.projects ADD COLUMN auto_name boolean NOT NULL DEFAULT false;

ALTER TABLE employee_tool_levels ADD COLUMN previous_level TEXT;
ALTER TABLE employee_tool_levels ADD COLUMN undo_token TEXT;
ALTER TABLE employee_tool_levels ADD COLUMN undo_expires_at INTEGER;
